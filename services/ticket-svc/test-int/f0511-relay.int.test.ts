// F-05-11 trade.tickets Outbox → Kafka 릴레이 동작 시험(계획 §1-2·§6, IR-01 남은 위험).
// 코드는 이미 있다(src/relay.ts·src/relay-app.ts). 이 파일은 가짜 발행기·가짜 Lease(memoryLeaseApi)로 실제 PostgreSQL의
// outbox 행을 보내고 sent_at을 적는지, 발행기가 실패하면 행을 남기고 다음 묶음에서 다시 보내는지를 본다.
// 실제 Kafka 브로커는 쓰지 않는다(동결 로컬 무대에 브로커가 없다). 토픽·키·값은 T8(transfer-f0511.int.test.ts)이 본다.
import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import {
  createDatabase,
  ensureOutboxPartitions,
  fakeClock,
  memoryLeaseApi,
  systemClock,
  writeOutbox,
  type Database,
  type OutboxPublisher,
  type OutboxRecord,
  type OutboxRelayProcess,
} from '@peaket/platform';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migrateTicket } from '../scripts/migrate.mjs';
import { startTicketRelay, type TicketRelayOptions } from '../src/relay-app.js';
import { startPostgres, type PostgresContainer } from './postgres.js';

const quiet = new Writable({ write: (_chunk, _enc, cb) => cb() });
const ENV = {
  PEAKET_ENV: 'ci',
  PEAKET_POD: 'ticket-relay-int',
  PEAKET_MANAGEMENT_PORT: '0',
  // 보내기는 대역이라 브로커에 닿지 않는다(설정 검사용 주소)
  PEAKET_KAFKA_BROKERS: '127.0.0.1:9',
};

let pg: PostgresContainer;
let database: Database;
let maintenance: Database;
const started: OutboxRelayProcess[] = [];

beforeAll(async () => {
  pg = await startPostgres();
  await migrateTicket(pg.url);
  database = createDatabase({ url: pg.url, applicationName: 'ticket-f0511-relay', max: 4 });
  maintenance = createDatabase({ url: pg.url, applicationName: 'ticket-f0511-relay-maint', max: 2 });
  await ensureOutboxPartitions(database, systemClock, { daysAhead: 3 });
}, 180_000);

afterAll(async () => {
  for (const p of started.splice(0)) await p.stop().catch(() => undefined);
  await Promise.allSettled([database?.close(), maintenance?.close()]);
  pg?.stop();
});

beforeEach(async () => {
  await database.db.execute('delete from outbox');
});

/** 받은 묶음을 적는 발행기. failFirst이면 첫 묶음을 게이트가 열릴 때까지 붙잡았다가 던진다 */
function recorder(o: { failFirst?: boolean } = {}) {
  const batches: OutboxRecord[][] = [];
  let attempts = 0;
  let release = (): void => undefined;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  const publisher: OutboxPublisher = {
    async publish(records) {
      attempts += 1;
      if (o.failFirst && attempts === 1) {
        await gate;
        throw new Error('브로커 없음');
      }
      batches.push([...records]);
    },
  };
  return { publisher, batches, attempts: () => attempts, release };
}

const writeTicketEvent = async (key: string): Promise<string> => {
  const clock = fakeClock({ now: Date.now() });
  const [id] = await database.transaction((tx) =>
    writeOutbox(tx, clock, [{ topic: 'trade.tickets', key, payload: Buffer.from(`trade-ticket-${key}`), headers: { traceparent: `00-${'1'.repeat(32)}-${'2'.repeat(16)}-01` } }]),
  );
  return id!;
};
const sentAtOf = async (id: string): Promise<Date | string | null> =>
  (await database.pool.query<{ sent_at: Date | string | null }>('select sent_at from outbox where id = $1', [id])).rows[0]!.sent_at;

const start = async (publisher: OutboxPublisher): Promise<OutboxRelayProcess> => {
  const options: TicketRelayOptions = {
    env: { ...ENV, PEAKET_OUTBOX_DATABASE_URL: pg.url, PEAKET_MAINTENANCE_DATABASE_URL: pg.url },
    database,
    maintenanceDatabase: maintenance,
    publisher,
    leaseApi: memoryLeaseApi(),
    clock: systemClock,
    stopTimeoutMs: 3_000,
    logDestination: quiet,
  };
  const process = await startTicketRelay(options);
  started.push(process);
  return process;
};

describe('F-05-11 IR-01 trade.tickets Outbox 릴레이(PostgreSQL·가짜 발행기·가짜 Lease)', () => {
  test('F-05-11 IR-01 ① startTicketRelay가 리더일 때 trade.tickets 행을 발행기로 보내고 sent_at을 적는다', async () => {
    const eventId = randomUUID();
    const id = await writeTicketEvent(eventId);
    const r = recorder();
    const process = await start(r.publisher);
    try {
      await expect.poll(() => process.isLeader(), { timeout: 5_000 }).toBe(true);
      await expect.poll(() => r.batches.length, { timeout: 5_000 }).toBeGreaterThan(0);
      const records = r.batches.flat();
      expect(records.map((x) => x.topic)).toEqual(['trade.tickets']);
      expect(records.map((x) => x.key)).toEqual([eventId]);
      expect(records[0]!.payload.length).toBeGreaterThan(0);
      await expect.poll(() => sentAtOf(id), { timeout: 5_000 }).not.toBeNull();
    } finally {
      // 다음 시험이 같은 표를 쓰므로 이 시험의 반복을 먼저 멈춘다
      await process.stop();
    }
  });

  test('F-05-11 IR-01 ② 발행기가 던지면 행을 남기고 sent_at을 쓰지 않으며 다음 묶음에서 다시 보낸다 (CIFIXQL ⑥)', async () => {
    const eventId = randomUUID();
    const id = await writeTicketEvent(eventId);
    const r = recorder({ failFirst: true });
    const process = await start(r.publisher);
    try {
      await expect.poll(() => r.attempts(), { timeout: 5_000 }).toBe(1);
      // 첫 보내기가 끝나지 않았으므로 트랜잭션이 열려 있고 sent_at도 비어 있다
      expect(await sentAtOf(id)).toBeNull();
      expect(r.batches).toEqual([]);

      r.release();
      await expect.poll(() => r.batches.length, { timeout: 5_000 }).toBeGreaterThan(0);
      expect(r.batches.flat().map((x) => x.key)).toEqual([eventId]);
      // 발행기 기록은 릴레이 트랜잭션 안의 publish에서 쌓이고 sent_at은 그 뒤 같은 트랜잭션의 update·커밋에서 보인다. 커밋까지 기다린다(CIFIXQL ⑥)
      await expect.poll(() => sentAtOf(id), { timeout: 5_000 }).not.toBeNull();
    } finally {
      await process.stop();
    }
  });
});
