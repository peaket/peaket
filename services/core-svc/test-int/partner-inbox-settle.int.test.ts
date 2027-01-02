// 정산·회차 취소 판정 알림(PS-01~PS-06·PS-09·PS-11·PS-12·PS-15·PS-16, ADR-0517, SCR-062)을 실제 PostgreSQL 18과 운영과 같은 DB 역할로 본다.
// 계획 docs/review/plans/FEAT-partner-inbox-settle-2026-12-22.md §2·§5·§6. 공용 계약 사례(test/partner-inbox-settle-contract.ts)를 메모리와 똑같이 돌고,
// 메모리로 볼 수 없는 것을 더 본다: 일시 장애, 동시 처리, 커밋 뒤의 지표, 마이그레이션, 실제 Kafka로 이은 운영 시작 파일(main.ts).
// 실패는 표에 거는 시험용 트리거로 낸다(제품 코드를 가짜로 바꾸지 않는다). 가짜는 시계·메일 대행·identity 판정과 처리 줄의 쉬기뿐이다.
import 'reflect-metadata';
import { type ChildProcess, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cpSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDatabase, createService, type Database, ensureOutboxPartitions, fakeClock, systemClock } from '@peaket/platform';
import { runMigrations } from '@peaket/platform/migrations';
import { createKafkaProducer, type KafkaProducer } from '@peaket/platform/stream-worker';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import { FakeMailTransport } from '../src/modules/notify/index.js';
import { OPTOUT_KEY } from '../test/fan-notify-support.js';
import { settleCases } from '../test/partner-inbox-settle-contract.js';
import { payoutCompleted, settleDriverOf, type SettleDriver, settlementEvent, TOPIC, tokenHeader } from '../test/partner-inbox-settle-support.js';
import { bodyOf, DAY, INTERNAL_TOKEN, SEC, type Seeds, START } from '../test/partner-inbox-support.js';
import { FakeIdentity, quiet, testMedia } from '../test/support.js';
import { type KafkaContainer, startKafka } from './kafka.js';
import { buildDist, freePort, SERVICE_DIR } from './media-support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { ensureSearchLogin, loginFor } from './roles.js';

const ROLES = ['core_app', 'core_partner', 'core_ops', 'core_notify'] as const;
type Role = (typeof ROLES)[number];

let container: PostgresContainer | undefined;
let admin: Database;
const role = {} as Record<Role, Database>;
let d: SettleDriver;
const placeId = randomUUID();
const closing: (() => Promise<unknown>)[] = [];
/** 커밋된 뒤에 센 새 알림의 종류(PartnerInboxSignals) */
const counted: string[] = [];

const q = async <T extends Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> => (await admin.pool.query(text, params)).rows as T[];
const unused = async (): Promise<never> => {
  throw new Error('이 시험은 웹훅 배달을 심지 않는다');
};
const seeds: Seeds = {
  placeId,
  seller: async (id, email) => {
    await q("insert into promoter (id, legal_name, email) values ($1, '해오름컴퍼니', $2)", [id, email]);
  },
  submitted: async (r, approvedAt) => {
    await q("insert into production (id, promoter_id, place_id, title, genre, sale_review, sale_approved_at, sale_submitted_at) values ($1, $2, $3, $4, '콘서트', 'SUBMITTED', $5, $6)", [r.productionId, r.sellerId, placeId, r.title, approvedAt, new Date(START)]);
    await q("insert into event (id, production_id, promoter_id, open_at, starts_at, ends_at) values ($1, $2, $3, '2027-01-20T11:00:00Z', '2027-02-24T10:00:00Z', '2027-02-24T12:00:00Z')", [r.eventId, r.productionId, r.sellerId]);
  },
  resubmit: unused,
  dead: unused,
  lastTry: unused,
};

beforeAll(async () => {
  container = await startPostgres();
  await migrateCore(container.url);
  admin = createDatabase({ url: container.url, applicationName: 'core-partner-inbox-settle-admin', max: 6 });
  await ensureOutboxPartitions(admin, systemClock);
  for (const name of ROLES) role[name] = await loginFor(admin, container, `${name}_login`, name, 6);
  await q("insert into place (id, name, address, region, created_by) values ($1, '피켓홀', '서울 어딘가 1', '서울', $2)", [placeId, randomUUID()]);
  const env = { PEAKET_ENV: 'ci', PEAKET_INTERNAL_TOKEN: INTERNAL_TOKEN };
  const identity = new FakeIdentity();
  const clock = fakeClock({ now: START });
  const mail = new FakeMailTransport();
  const svc = await createService({
    name: 'core-svc',
    module: AppModule.register({
      database: role.core_app,
      notifyDatabase: role.core_notify,
      partnerDatabase: role.core_partner,
      opsDatabase: role.core_ops,
      partnerInboxSignals: { created: (kind) => void counted.push(kind) },
      media: testMedia(),
      notify: { env, fanNotify: { mail, optOutKey: OPTOUT_KEY } },
    }),
    env,
    clock,
    logDestination: quiet(),
    adminAuthz: identity,
  });
  closing.push(() => svc.close());
  d = settleDriverOf({ svc, identity, clock, mail, seeds });
}, 240_000);
afterAll(async () => {
  for (const close of closing.reverse()) await close().catch(() => undefined);
  await Promise.allSettled([...Object.values(role).map((x) => x.close()), admin?.close()]);
  container?.stop();
});

/** 그 판매자의 알림 넣기를 errcode로 실패시킨다. deferred면 커밋하는 순간에 실패한다. 떼는 함수를 준다 */
async function broken(sellerId: string, errcode: string, deferred = false): Promise<() => Promise<unknown>> {
  await q(`create or replace function test_settle_fail() returns trigger language plpgsql as $$ begin raise exception using errcode = '${errcode}', message = '시험이 일부러 낸 실패'; end $$`);
  await q(`create ${deferred ? 'constraint ' : ''}trigger test_settle_broken ${deferred ? 'after' : 'before'} insert on partner_inbox ${deferred ? 'deferrable initially deferred ' : ''}for each row when (new.promoter_id = '${sellerId}') execute function test_settle_fail()`);
  return () => q('drop trigger if exists test_settle_broken on partner_inbox');
}

describe('정산·회차 취소 판정 알림 공용 계약(실제 PostgreSQL)', () => {
  test.each(settleCases)('$name', async ({ run }) => {
    // 사례마다 새 처리 줄을 쓴다(보류 기록이 사례를 넘지 않게)
    const lane = d.newLane();
    await run({ ...d, lane: () => lane });
  }, 60_000);
});

describe('정산 사건의 장애와 동시 처리', () => {
  test('PS-05 ④ DB가 끊기면(57P01) 다섯 번을 넘겨도 보류하지 않고 다시 해, 돌아오면 한 줄이 생긴다 [ASVS v5.0.0-16.5.2]', async () => {
    const r = await d.round();
    const repair = await broken(r.sellerId, '57P01');
    let sleeps = 0;
    const lane = d.newLane(async () => {
      sleeps += 1;
      if (sleeps === 8) await repair();
    });
    try {
      await lane.take(settlementEvent(r, d.now()));
    } finally {
      await repair();
    }
    expect(sleeps).toBe(8);
    expect(lane.held).toEqual([]);
    expect(await d.kinds(r.sellerId)).toEqual(['SETTLEMENT_NOTIFIED']);
  });

  test('PS-01 ⑤ 같은 사건을 두 파드가 함께 처리해도 한 줄이고 어느 쪽도 보류하지 않는다 [ASVS v5.0.0-2.3.4]', async () => {
    const r = await d.round();
    const event = settlementEvent(r, d.now());
    const lanes = Array.from({ length: 5 }, () => d.newLane());
    await Promise.all(lanes.map((lane) => lane.take(event)));
    expect(await d.kinds(r.sellerId)).toEqual(['SETTLEMENT_NOTIFIED']);
    expect(lanes.flatMap((lane) => lane.held)).toEqual([]);
  });

  test('PS-09 ① 같은 판정 열이 함께 와도 모두 202이고 한 줄이다 [ASVS v5.0.0-2.3.4]', async () => {
    const r = await d.round();
    const body = d.decision(r);
    const replies = await Promise.all(Array.from({ length: 10 }, () => d.decided(body)));
    expect(replies.map((x) => x.statusCode)).toEqual(Array.from({ length: 10 }, () => 202));
    expect(replies.map((x) => bodyOf<{ created: number }>(x).created).sort()).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
    expect(await d.kinds(r.sellerId)).toEqual(['EVENT_CANCELLATION_DECIDED']);
  });

  test('PS-09 ② 판정을 적지 못하면 5xx로 답해 보내는 쪽이 다시 보낼 수 있고, 다시 보내면 한 줄이 생긴다', async () => {
    const r = await d.round();
    const body = d.decision(r);
    const repair = await broken(r.sellerId, '57P01');
    try {
      expect((await d.decided(body)).statusCode).toBeGreaterThanOrEqual(500);
    } finally {
      await repair();
    }
    expect(await d.inbox(r.sellerId)).toEqual([]);
    expect((await d.decided(body)).statusCode).toBe(202);
    expect(await d.kinds(r.sellerId)).toEqual(['EVENT_CANCELLATION_DECIDED']);
  });

  test('PS-15 ① 새 종류도 커밋된 새 줄만 센다: 다시 온 것과 커밋되지 못한 것은 세지 않는다', async () => {
    const r = await d.round();
    counted.length = 0;
    const [notified, paid, decision] = [settlementEvent(r, d.now()), payoutCompleted(r, d.now()), d.decision(r)];
    const repair = await broken(r.sellerId, 'P0001', true);
    const failing = d.newLane();
    try {
      await failing.take(settlementEvent(r, d.now()));
      expect((await d.decided(decision)).statusCode).toBeGreaterThanOrEqual(500);
    } finally {
      await repair();
    }
    expect(failing.held).toHaveLength(1);
    expect(counted).toEqual([]);
    const lane = d.newLane();
    for (const e of [notified, notified, paid, paid]) await lane.take(e);
    for (let i = 0; i < 2; i += 1) expect((await d.decided(decision)).statusCode).toBe(202);
    expect(counted).toEqual(['SETTLEMENT_NOTIFIED', 'PAYOUT_COMPLETED', 'EVENT_CANCELLATION_DECIDED']);
  });

  test('PS-04 ④ PS-12 ④ 알림 줄의 어느 칸에도 금액·결제사·정산서 ID가 없다 [ASVS v5.0.0-14.2.6]', async () => {
    const r = await d.round();
    const [notified, paid] = [settlementEvent(r, d.now()), payoutCompleted(r, d.now())];
    const lane = d.newLane();
    for (const e of [notified, paid]) await lane.take(e);
    const rows = await q<{ whole: string }>('select partner_inbox::text as whole from partner_inbox where promoter_id = $1', [r.sellerId]);
    expect(rows).toHaveLength(2);
    for (const { whole } of rows) for (const leaked of ['30000000', '24920000', '2800000', 'TOSS', 'STANDARD', String(notified['statementId']), String(paid['statementId'])]) expect(whole).not.toContain(leaked);
  });

  test('PS-12 ⑤ 새 시각이 회차에 먼저 반영된 뒤(확정의 실제 차례)에도 연기 확정 알림이 생기고 새 시각이 맞다', async () => {
    const r = await d.round();
    const postponedTo = '2027-03-05T10:00:00.000Z';
    const body = d.decision(r, { kind: 'POSTPONE', newStartsAt: postponedTo });
    const applied = await d.call('POST', `/internal/v1/events/${r.eventId}/cancellation-status`, tokenHeader, { requestId: body['requestId'], kind: 'POSTPONE', postponedTo });
    expect(applied.statusCode, applied.payload).toBe(204);
    expect((await d.decided(body)).statusCode).toBe(202);
    expect((await d.inbox(r.sellerId)).map((i) => [i.vars['newStartsAt'], i.targetId])).toEqual([[postponedTo, r.productionId]]);
  });
});

describe('마이그레이션(0088 뒤)', () => {
  /** 이 묶음 앞의 마지막 파일. 그 뒤의 파일을 빼고 올리면 옛 core-svc의 DB다 */
  const BEFORE = '0088';
  const INSERT = "insert into partner_inbox (id, promoter_id, logical_key, kind, vars, target_id, created_at) values (gen_random_uuid(), $1, $2, $3, '{}', null, now())";

  test('PS-16 ① 종류 검사를 넓혀도 옛 줄이 남고, 옛 종류와 새 종류를 모두 넣을 수 있으며, 모르는 종류는 여전히 거절한다', async () => {
    const old = await startPostgres();
    const dir = mkdtempSync(join(tmpdir(), 'core-settle-mig-'));
    const db = new pg.Client({ connectionString: old.url });
    try {
      cpSync(fileURLToPath(new URL('../migrations', import.meta.url)), dir, { recursive: true });
      // 일지는 모든 파일을 적고 있어 뺀다(실행기는 일지가 있으면 파일 이름과 견준다)
      rmSync(join(dir, 'meta'), { recursive: true });
      for (const f of readdirSync(dir)) if (f.endsWith('.sql') && f.slice(0, 4) > BEFORE) rmSync(join(dir, f));
      await db.connect();
      await runMigrations({ client: db, dir, legacy: { table: 'drizzle.__drizzle_migrations', kind: 'drizzle' }, log: () => undefined });
      const seller = randomUUID();
      await db.query("insert into promoter (id, legal_name) values ($1, '해오름컴퍼니')", [seller]);
      await db.query(INSERT, [seller, 'old:1', 'PAYOUT_POSTPONED']);
      const code = (kind: string) => db.query(INSERT, [seller, `new:${kind}`, kind]).then(() => 'ok', (e: { code?: string }) => e.code);
      expect(await code('SETTLEMENT_NOTIFIED')).toBe('23514');

      await migrateCore(old.url);
      // 옛 파드는 배포가 끝날 때까지 옛 종류를 넣는다
      const kinds = ['WEBHOOK_DISABLED', 'SETTLEMENT_NOTIFIED', 'PAYOUT_COMPLETED', 'EVENT_CANCELLATION_DECIDED', 'NOT_A_KIND'];
      expect(Object.fromEntries(await Promise.all(kinds.map(async (k) => [k, await code(k)])))).toEqual({ WEBHOOK_DISABLED: 'ok', SETTLEMENT_NOTIFIED: 'ok', PAYOUT_COMPLETED: 'ok', EVENT_CANCELLATION_DECIDED: 'ok', NOT_A_KIND: '23514' });
      expect((await db.query('select kind from partner_inbox where logical_key = $1', ['old:1'])).rows).toEqual([{ kind: 'PAYOUT_POSTPONED' }]);
    } finally {
      await db.end().catch(() => undefined);
      old.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 240_000);
});

describe('운영 시작 파일의 조립(실제 Kafka)', () => {
  let kafka: KafkaContainer | undefined;
  let producer: KafkaProducer | undefined;
  let child: ChildProcess | undefined;
  let dir: string;
  let output = '';
  let exited: Promise<void> = Promise.resolve();
  let port: number;
  let managementPort: number;
  /** 기다리는 조건이 되기 전에 프로세스가 끝나면 그 출력으로 바로 실패한다 */
  const alive = <T>(work: Promise<T>): Promise<T> => Promise.race([work, exited.then(() => Promise.reject(new Error(`dist/main.js가 끝났다: ${output.slice(-1_000)}`)))]);
  const created = async (kind: string): Promise<number | undefined> => {
    const text = await (await fetch(`http://127.0.0.1:${managementPort}/metrics`)).text();
    const line = text.split('\n').find((l) => l.startsWith('partner_inbox_created_total{') && l.includes(`kind="${kind}"`));
    return line === undefined ? undefined : Number(line.split(' ').at(-1));
  };

  beforeAll(async () => {
    buildDist();
    kafka = await startKafka();
    for (const topic of ['identity.accounts-withdrawn', 'identity.accounts-merged', 'trade.seats', 'identity.login-methods-changed', 'identity.new-device-logins', 'identity.ad-consents-changed', 'identity.verifications-expiring', 'trade.orders', TOPIC]) await kafka.createTopic(topic, 1);
    producer = createKafkaProducer({ brokers: kafka.brokers, clientId: 'it-settlements', kind: 'default' });
    await producer.connect();
    dir = await mkdtemp(join(tmpdir(), 'peaket-inbox-settle-'));
    [port, managementPort] = [await freePort(), await freePort()];
    const base: Record<string, string> = {};
    for (const k of ['PATH', 'Path', 'SystemRoot', 'TEMP', 'TMP', 'HOME', 'USERPROFILE']) if (process.env[k]) base[k] = process.env[k]!;
    const url = (name: Role) => container!.urlFor(`${name}_login`, 'peaket-test');
    child = spawn(process.execPath, ['dist/main.js'], {
      cwd: SERVICE_DIR,
      env: {
        ...base,
        PEAKET_ENV: 'local',
        PORT: String(port),
        PEAKET_MANAGEMENT_PORT: String(managementPort),
        PEAKET_GRPC_PORT: '0',
        PEAKET_INTERNAL_TOKEN: INTERNAL_TOKEN,
        PEAKET_NOTIFY_WORKER: 'off',
        PEAKET_KAFKA_BROKERS: kafka.brokers.join(','),
        PEAKET_KAFKA_AUTH: 'plaintext',
        PEAKET_DATABASE_URL: url('core_app'),
        PEAKET_PARTNER_DATABASE_URL: url('core_partner'),
        PEAKET_OPS_DATABASE_URL: url('core_ops'),
        PEAKET_NOTIFY_DATABASE_URL: url('core_notify'),
        PEAKET_SEARCH_DATABASE_URL: await ensureSearchLogin(admin, container!),
        PEAKET_IDENTITY_GRPC_URL: '127.0.0.1:1',
        PEAKET_IMAGE_GRPC_URL: '127.0.0.1:1',
        PEAKET_SEATMAP_GRPC_URL: '127.0.0.1:1',
        PEAKET_IMAGE_BASE_URL: 'http://127.0.0.1:1',
        PEAKET_IMAGE_STORE_DIR: dir,
        PEAKET_PUBLIC_FILE_DIR: join(dir, 'public-files'),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout!.on('data', (x) => (output += String(x)));
    child.stderr!.on('data', (x) => (output += String(x)));
    exited = new Promise<void>((resolve) => child!.once('exit', () => resolve()));
    await alive(vi.waitFor(() => expect(output).toContain('업무 gRPC 포트를 열었다'), { timeout: 120_000, interval: 250 }));
  }, 420_000);
  afterAll(async () => {
    child?.kill();
    await exited;
    await producer?.disconnect().catch(() => undefined);
    kafka?.stop();
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  test('PS-01 ⑥ PS-05 ⑤ PS-15 ② dist/main.js가 trade.settlements를 읽어 알림을 적고, 틀린 사건은 held_event에 남기며, 지표는 새 줄만 센다', async () => {
    const r = await d.round('겨울 콘서트');
    const at = new Date(Date.now() - DAY);
    const send = (value: unknown) => producer!.send({ topic: TOPIC, messages: [{ key: r.sellerId, value: JSON.stringify(value) }] });
    const [notified, bad, paid] = [settlementEvent(r, at), settlementEvent(r, at, { eventId: randomUUID() }), payoutCompleted(r, new Date(at.getTime() + SEC))];
    // 같은 사건, 틀린 사건, 모르는 종류를 앞에 두고 마지막에 바른 사건을 보낸다. 파티션이 하나라 이것이 처리됐으면 앞은 모두 끝났거나 보류됐다
    for (const value of [notified, notified, bad, { ...paid, type: 'STATEMENT_REOPENED_LATER', eventKey: randomUUID() }, paid]) await send(value);
    const rows = () => q<{ kind: string; created_at: Date }>('select kind, created_at from partner_inbox where promoter_id = $1 order by created_at', [r.sellerId]);
    const held = () => q<{ event_key: string | null }>("select event_key::text as event_key from held_event where topic = 'trade.settlements'");
    await alive(vi.waitFor(async () => expect([(await rows()).map((x) => x.kind), (await held()).length]).toEqual([['SETTLEMENT_NOTIFIED', 'PAYOUT_COMPLETED'], 1]), { timeout: 90_000, interval: 250 }));
    expect((await rows())[0]!.created_at).toEqual(at);
    expect(await held()).toEqual([{ event_key: bad['eventKey'] }]);
    expect([await created('SETTLEMENT_NOTIFIED'), await created('PAYOUT_COMPLETED')]).toEqual([1, 1]);
  }, 150_000);

  test('N-T52 ① 지급 실패 사건이 Kafka를 지나 판매자의 알림함 한 줄과 보낼 이메일 한 통이 되고, 금액은 싣지 않는다', async () => {
    const r = await d.round('지급 실패 콘서트');
    const at = new Date(Date.now() - DAY);
    const failed = payoutCompleted(r, at, { type: 'PAYOUT_FAILED' });
    for (let i = 0; i < 2; i++) await producer!.send({ topic: TOPIC, messages: [{ key: r.sellerId, value: JSON.stringify(failed) }] });
    // 파티션이 하나라 뒤에 보낸 이것이 처리됐으면 앞의 둘은 끝났다
    await producer!.send({ topic: TOPIC, messages: [{ key: r.sellerId, value: JSON.stringify(payoutCompleted(r, new Date(at.getTime() + SEC))) }] });
    const inbox = () => q<{ kind: string; vars: unknown }>('select kind, vars from partner_inbox where promoter_id = $1 order by created_at', [r.sellerId]);
    await alive(vi.waitFor(async () => expect((await inbox()).map((x) => x.kind)).toEqual(['PAYOUT_FAILED', 'PAYOUT_COMPLETED']), { timeout: 90_000, interval: 250 }));
    const mails = await q<{ kind: string; status: string; vars: { what: string } }>('select kind, status, vars from partner_notification where promoter_id = $1', [r.sellerId]);
    expect(mails).toEqual([{ kind: 'PAYOUT_FAILED', status: 'PENDING', vars: { what: expect.stringContaining('지급 실패 콘서트') } }]);
    expect(JSON.stringify([await inbox(), mails])).not.toContain(String(failed['amount']));
  }, 120_000);

  test('PS-11 ⑤ PS-15 ③ dist/main.js의 내부 입구가 판정을 받고, 다시 온 것은 지표에 세지 않는다', async () => {
    const r = await d.round();
    const body = JSON.stringify(d.decision(r));
    const post = async (headers: Record<string, string>) => (await fetch(`http://127.0.0.1:${port}/internal/v1/notify/event-cancellation-decisions`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body })).status;
    expect(await alive(post({}))).toBe(401);
    expect([await alive(post(tokenHeader)), await alive(post(tokenHeader))]).toEqual([202, 202]);
    expect(await created('EVENT_CANCELLATION_DECIDED')).toBe(1);
  }, 60_000);
});
