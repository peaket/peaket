// CIFIXF025: Outbox 트리거 DDL과 릴레이 청구 트랜잭션의 잠금 차례 회귀 시험.
// 릴레이의 relayOnce는 한 트랜잭션에서 부모 outbox와 모든 일 파티션에 ROW SHARE를 잡고(FOR UPDATE), Kafka 발행 동안 그 잠금을 쥔다.
// 시험용 트리거를 거두는 DROP TRIGGER는 파티션마다 ACCESS EXCLUSIVE를 잡는다. 두 차례가 엇갈리면 40P01이 난다.
// ①은 DROP TRIGGER가 기다리는 첫 잠금이 파티션이 아니라 부모 outbox인지로 그 차례를 결정적으로 본다.
// ②는 릴레이 청구와 트리거 거두기를 동시에 10번 되풀이해 실제 40P01이 없는지 본다.
import {
  createDatabase,
  ensureOutboxPartitions,
  outboxPartitionOf,
  OutboxRelay,
  OutboxRelayMetrics,
  PlatformMetrics,
  systemClock,
  type Database,
} from '@peaket/platform';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import { failOutbox, healOutbox } from './outbox-trigger.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const TRIGGER = 'f025_fail_outbox';
const DAY = 86_400_000;
const KST_OFFSET = 9 * 3_600_000;
const KST_DAY_START = (ms: number): number => Math.floor((ms + KST_OFFSET) / DAY) * DAY - KST_OFFSET;

let pgc: PostgresContainer | undefined;
let admin: pg.Client;
let inspect: pg.Client;
let database: Database;
let metrics: OutboxRelayMetrics;
let seq = 0;

/** 하루 파티션 안의 UUID 하나(파티션 경계의 아래쪽에서 6자리만 바꾼다) */
function idAt(n: number): string {
  const partition = outboxPartitionOf(KST_DAY_START(Date.now()));
  return `${partition.from.slice(0, -6)}${String(n % 0xffffff).padStart(6, '0')}`;
}

async function insertUnsent(): Promise<void> {
  seq += 1;
  await admin.query("insert into outbox (id, topic, msg_key, payload) values ($1::uuid, 'control.settings', 'PLATFORM:CIFIXF025', $2::bytea)", [
    idAt(seq),
    JSON.stringify({ commandId: 'cifixf025', seq }),
  ]);
}

function makeRelay(publish: () => Promise<void>): OutboxRelay {
  return new OutboxRelay({
    database,
    publisher: { publish },
    leader: { isLeader: () => true },
    clock: systemClock,
    metrics,
  });
}

interface Gate {
  readonly promise: Promise<void>;
  resolve(): void;
}
function gate(): Gate {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

async function until(cond: () => boolean | Promise<boolean>, what: string, ms = 10_000): Promise<void> {
  const deadline = Date.now() + ms;
  for (;;) {
    if (await cond()) return;
    if (Date.now() > deadline) throw new Error(`기다림 초과: ${what}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

/** DDL 세션이 지금 기다리는 잠금 하나(없으면 undefined) */
async function waitingDdlLock(): Promise<{ relname: string | null; mode: string } | undefined> {
  const { rows } = await inspect.query<{ relname: string | null; mode: string }>(
    `select c.relname, l.mode
       from pg_locks l
       join pg_stat_activity a on a.pid = l.pid
       left join pg_class c on c.oid = l.relation
      where a.application_name = 'cifixf025-ddl' and not l.granted
      order by c.relname nulls last
      limit 1`,
  );
  return rows[0];
}

async function triggerOnParent(): Promise<boolean> {
  const { rows } = await admin.query("select 1 from pg_trigger where tgrelid = 'outbox'::regclass and tgname = $1 and not tgisinternal", [TRIGGER]);
  return rows.length > 0;
}

beforeAll(async () => {
  pgc = await startPostgres();
  await migrateOps(pgc.url);
  admin = new pg.Client({ connectionString: pgc.url, application_name: 'cifixf025-ddl' });
  inspect = new pg.Client({ connectionString: pgc.url, application_name: 'cifixf025-inspect' });
  await admin.connect();
  await inspect.connect();
  database = createDatabase({ url: pgc.url, applicationName: 'cifixf025-relay' });
  await ensureOutboxPartitions(database, systemClock);
  // 지표 이름은 레지스트리마다 하나여야 한다(릴레이를 여러 번 만들어도 같은 지표를 쓴다)
  metrics = new OutboxRelayMetrics(new PlatformMetrics('cifixf025-test').registry, 'cifixf025-test');
}, 120_000);

beforeEach(async () => {
  // 앞 시험이 실패해 트리거를 남겼어도 다음 시험이 그 탓으로 깨지지 않게 거둔다
  await healOutbox(admin).catch(() => undefined);
});

afterAll(async () => {
  await database?.close().catch(() => undefined);
  await inspect?.end().catch(() => undefined);
  await admin?.end().catch(() => undefined);
  pgc?.stop();
});

describe('CIFIXF025 Outbox 트리거 DDL과 릴레이 잠금 차례', () => {
  test('CIFIXF025 ① Outbox 트리거 거두기는 릴레이 청구 트랜잭션이 쥔 부모 표 잠금 뒤에 시작한다', async () => {
    await insertUnsent();
    await failOutbox(admin);
    const publishing = gate();
    let published = false;
    const relay = makeRelay(async () => {
      published = true;
      await publishing.promise;
    });
    const run = relay.relayOnce();
    let ddl: Promise<void> | undefined;
    try {
      // 발행이 시작됐다 = 릴레이 트랜잭션이 부모·모든 파티션 ROW SHARE와 행 잠금을 쥐었다
      await until(() => published, '릴레이 발행 시작');
      // 그 뒤에 DDL을 시작해야 잠금 대기가 결정적이다
      ddl = healOutbox(admin);
      // DROP TRIGGER는 부모 잠금에서 기다려야 한다. 파티션에서 기다리면 잠금 차례가 엇갈린 것이고,
      // 그 틈에 릴레이가 UPDATE를 하면 40P01이다
      let waiting: { relname: string | null; mode: string } | undefined;
      await until(async () => ((waiting = await waitingDdlLock()), waiting !== undefined), 'DDL 잠금 대기');
      expect(waiting, 'DDL이 기다리는 잠금').toMatchObject({ relname: 'outbox', mode: 'AccessExclusiveLock' });
    } finally {
      publishing.resolve();
      await run.catch(() => undefined);
      await ddl?.catch(() => undefined);
      await healOutbox(admin).catch(() => undefined);
    }
    expect(await triggerOnParent()).toBe(false);
  }, 60_000);

  test('CIFIXF025 ② 릴레이 청구와 트리거 거두기를 동시에 10번 해도 40P01이 없다', async () => {
    for (let i = 0; i < 10; i += 1) {
      await insertUnsent();
      await failOutbox(admin);
      const publishing = gate();
      const relay = makeRelay(async () => {
        await publishing.promise;
      });
      // 청구와 거두기를 같은 때 시작한다. 옛 헬퍼는 파티션 잠금 차례가 엇갈려 40P01이 날 수 있다
      const run = relay.relayOnce();
      const ddl = healOutbox(admin);
      await new Promise((r) => setTimeout(r, 10));
      publishing.resolve();
      try {
        await Promise.all([run, ddl]);
      } catch (e) {
        // 40P01이면 PostgreSQL 메시지 그대로 드러낸다
        throw new Error(`묶음 ${i}: ${e instanceof Error ? e.message : String(e)}`);
      }
      expect(await triggerOnParent(), `묶음 ${i} 뒤 트리거`).toBe(false);
    }
  }, 50_000);
});
