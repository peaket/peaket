// 주문마다 좌석 수만큼 늘어난 Outbox 행을 릴레이가 따라가는지 잰다(ADR-0645 '결과와 남는 것', P-T48, ST-T17, docs/features/payment.md §12).
// 승인 초당 300건은 주문마다 좌석 둘이면 초당 900행이다(좌석 사건 둘 + 주문 사건 하나). 실제 승인 경로로 만든 행을 본으로 삼아,
// 정해진 시각마다 같은 모양의 행을 넣고 릴레이가 보내는 데 걸린 시간을 잰다. 늦어져도 넣는 속도를 줄이지 않는다.
// PostgreSQL 18과 Kafka, 릴레이는 실제다. 승인 처리 자체의 속도는 파드 여럿과 DB 크기에 달려 여기서 재지 않는다(측정 무대의 P-T48 몫).
import { randomUUID } from 'node:crypto';
import { avroSchemas, localSchemaIds } from '@peaket/contracts/avro';
import { createDatabase, type Database, ensureOutboxPartitions, OutboxRelay, OutboxRelayMetrics, PlatformMetrics, requestFingerprint, systemClock, uuidv7 } from '@peaket/platform';
import { createAvroEncoder } from '@peaket/platform/avro';
import { createKafkaProducer, kafkaOutboxPublisher, type KafkaProducer } from '@peaket/platform/stream-worker';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { migratePurchase } from '../scripts/migrate.mjs';
import { DrizzleOrderAccepts, DrizzleOrderStore, DrizzlePaymentResults, DrizzleSaga, type NewOrder } from '../src/modules/booking/index.js';
import { avroTradeEventCodec, DrizzleSeatSales, OutboxSeatSaleEvents, SEAT_TOPIC_PRODUCES } from '../src/modules/inventory/index.js';
import { type KafkaContainer, startKafka } from './kafka.js';
import { accountActor, newOrderInput, SAGA } from './order-fixtures.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const APPROVALS_PER_SECOND = 300;
const ROWS_PER_APPROVAL = 3;
const SECONDS = 10;
const TICKS_PER_SECOND = 10;
const ROWS_PER_TICK = (APPROVALS_PER_SECOND * ROWS_PER_APPROVAL) / TICKS_PER_SECOND;
/** 본이 되는 승인 수. 한 번에 넣을 행 수와 같은 만큼 만든다 */
const SAMPLE_ORDERS = ROWS_PER_TICK / ROWS_PER_APPROVAL;
const P99_LIMIT_MS = 3_000;
const clock = systemClock;

let pgc: PostgresContainer;
let kafka: KafkaContainer;
let producer: KafkaProducer;
let app: Database;
let relayDb: Database;
/** 준비 단계의 정리와 통계 모으기 */
let admin: Database;

beforeAll(async () => {
  [pgc, kafka] = await Promise.all([startPostgres(), startKafka()]);
  await migratePurchase(pgc.url);
  for (const topic of ['trade.orders', 'trade.seats']) await kafka.createTopic(topic, 3);
  app = createDatabase({ url: pgc.url, max: 8, applicationName: 'outbox-throughput-app' });
  relayDb = createDatabase({ url: pgc.url, max: 2, applicationName: 'outbox-throughput-relay' });
  admin = createDatabase({ url: pgc.url, max: 4, applicationName: 'outbox-throughput-admin' });
  await ensureOutboxPartitions(admin, clock);
  producer = createKafkaProducer({ brokers: kafka.brokers, clientId: 'outbox-throughput', kind: 'default' });
  await producer.connect();
}, 240_000);

afterAll(async () => {
  await producer?.disconnect().catch(() => undefined);
  await Promise.allSettled([app?.close(), relayDb?.close(), admin?.close()]);
  kafka?.stop();
  pgc?.stop();
});

/** limit개씩 함께 돈다(준비 단계가 DB 연결보다 많이 겹치지 않게) */
async function eachOf<T>(items: readonly T[], limit: number, run: (item: T) => Promise<void>): Promise<void> {
  const queue = items.values();
  await Promise.all(Array.from({ length: limit }, async () => { for (const item of queue) await run(item); }));
}

test('P-T48 ST-T17 ADR-0645 승인 초당 300건이 남기는 만큼 한 회차의 Outbox 행이 들어와도 릴레이 지연의 p99가 3초 안이고 밀린 행이 남지 않는다', async () => {
  const codec = avroTradeEventCodec(createAvroEncoder({ schemaIds: localSchemaIds, schemas: avroSchemas, produces: SEAT_TOPIC_PRODUCES }));
  const seatEvents = new OutboxSeatSaleEvents({ clock, codec });
  const store = new DrizzleOrderStore({ clock, seatEvents });
  const sales = new DrizzleSeatSales(app, seatEvents);
  const [accepts, saga, results] = [new DrizzleOrderAccepts({ database: app, store, clock }), new DrizzleSaga({ database: app, store, sales, clock }), new DrizzlePaymentResults({ database: app, store, sales, clock })];
  const eventId = randomUUID();
  const orders: NewOrder[] = Array.from({ length: SAMPLE_ORDERS }, () =>
    newOrderInput(clock, {
      eventId,
      items: ['VIP', 'R'].map((tierId) => ({ seatId: randomUUID(), tierId, sectionId: 'SEC-A', unitPrice: 99_000 })),
    }),
  );
  // 준비: 주문을 만들고 접수해 좌석을 예약한 상태까지 간다
  await eachOf(orders, 8, async (order) => {
    await app.transaction((tx) => store.createOrder(tx, order));
    const attemptId = uuidv7(clock);
    await app.pool.query("insert into payment_attempt (id, order_id, pg, pg_order_ref, status, created_at) values ($1, $2, 'TOSS', $3, 'READY', now())", [attemptId, order.id, order.id]);
    const once = { accountRef: order.accountId, operation: 'ACCEPT_PAYMENT' as const, key: randomUUID(), requestHash: requestFingerprint('POST', `/v1/orders/${order.id}/payment-acceptance`, Buffer.from('{}')) };
    expect(await accepts.accept(once, { orderId: order.id, attemptId, eventId, refs: { pg: 'TOSS', paymentKey: `tgen_${order.id}` }, seatGen: 1, actor: accountActor(order.accountId) })).toEqual({ status: 'ACCEPTED' });
    const seatIds = order.items.map((i) => i.seatId);
    expect(await saga.reserve({ orderId: order.id, eventId, accountId: order.accountId, seatIds, limit: 4, orderGen: 1, actor: SAGA })).toMatchObject({ status: 'RESERVED' });
  });
  await admin.pool.query('update outbox set sent_at = now() where sent_at is null');
  for (const order of orders) {
    const approved = await results.approve({ orderId: order.id, eventId, actor: 'system:payment-result', transition: 'T9', paymentEventSeq: 1, seatIds: order.items.map((x) => x.seatId), issueDueAtMs: clock.now() + 1_800_000 });
    expect(approved).toEqual({ status: 'APPLIED' });
  }
  const sample = (await admin.pool.query<{ id: string }>('select id from outbox where sent_at is null order by id')).rows.map((r) => r.id);
  expect(sample).toHaveLength(ROWS_PER_TICK);
  const columns = (await admin.pool.query<{ name: string }>("select attname as name from pg_attribute where attrelid = 'outbox'::regclass and attnum > 0 and not attisdropped and attgenerated = '' and attname not in ('id', 'sent_at') order by attnum")).rows.map((r) => `"${r.name}"`).join(', ');
  await admin.pool.query('update outbox set sent_at = now() where sent_at is null');
  await admin.pool.query('analyze');

  const relay = new OutboxRelay({ database: relayDb, publisher: kafkaOutboxPublisher(producer), leader: { isLeader: () => true }, clock, metrics: new OutboxRelayMetrics(new PlatformMetrics('purchase-svc').registry, 'purchase-svc') });
  relay.start();
  const startedAt = clock.now();
  const startedMono = performance.now();
  await Promise.all(
    Array.from({ length: SECONDS * TICKS_PER_SECOND }, async (_, tick) => {
      const due = startedMono + (tick * 1_000) / TICKS_PER_SECOND;
      await new Promise((r) => setTimeout(r, Math.max(0, due - performance.now())));
      await admin.pool.query(`insert into outbox (id, ${columns}) select uuidv7(), ${columns} from outbox where id = any($1::uuid[]) order by id`, [sample]);
    }),
  );
  const offeredSeconds = (performance.now() - startedMono) / 1_000;
  const unsent = async () => (await admin.pool.query<{ n: number }>('select count(*)::int as n from outbox where sent_at is null')).rows[0]!.n;
  const backlogAtEnd = await unsent();
  await expect.poll(unsent, { timeout: P99_LIMIT_MS, interval: 50 }).toBe(0);
  await relay.stop();
  const lag = (await admin.pool.query<{ rows: number; p99: number; max: number }>(
    `select count(*)::int as rows, percentile_cont(0.99) within group (order by ms)::float as p99, max(ms)::float as max
     from (select extract(epoch from sent_at - uuid_extract_timestamp(id)) * 1000 as ms from outbox where uuid_extract_timestamp(id) >= $1) s`,
    [new Date(startedAt)],
  )).rows[0]!;
  const rows = SECONDS * TICKS_PER_SECOND * ROWS_PER_TICK;
  console.info(JSON.stringify({ rowsPerSecond: Math.round(rows / offeredSeconds), rows: lag.rows, lagP99Ms: Math.round(lag.p99), lagMaxMs: Math.round(lag.max), backlogAtEnd }));
  expect(lag.rows).toBe(rows);
  // 넣는 쪽이 늦어 덜 몰렸으면 릴레이를 잰 것이 아니다
  expect(offeredSeconds).toBeLessThan(SECONDS * 1.2);
  expect(lag.p99).toBeLessThan(P99_LIMIT_MS);
}, 300_000);
