// 좌석 판매 사건(trade.seats SeatEvent)이 실제 PostgreSQL의 Outbox에 업무와 한 트랜잭션으로 남는지 본다(ADR-0645, FR-026, F-04-2).
// 정본: ADR-0645 결정 1·2(좌석 사건이 주문 사건 앞), docs/streaming.md §4.2. 보낸 문장의 모양은 test/seat-sale-events.test.ts가 본다.
// 코덱과 저장소는 운영 조립(start.ts)과 같은 것이고, 값은 제품 인코더가 아닌 시험 도구(produced-avro)로 푼다.
import { randomUUID } from 'node:crypto';
import { avroSchemas, localSchemaIds } from '@peaket/contracts/avro';
import { createDatabase, type Database, ensureOutboxPartitions, fakeClock, requestFingerprint, uuidv7 } from '@peaket/platform';
import { createAvroEncoder } from '@peaket/platform/avro';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { decodeProduced } from '../../../packages/platform/test/produced-avro.js';
import { migratePurchase } from '../scripts/migrate.mjs';
import { DrizzleOrderAccepts, DrizzleOrderStore, DrizzlePaymentResults, DrizzleSaga, type NewOrder, type TransitionId } from '../src/modules/booking/index.js';
import { avroTradeEventCodec, DrizzleSeatSales, OutboxSeatSaleEvents, SEAT_EVENT_RECORD, SEAT_TOPIC_PRODUCES } from '../src/modules/inventory/index.js';
import { accountActor, BASE_MS, newOrderInput, SAGA } from './order-fixtures.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const PAYMENT_ACTOR = 'system:payment-result';
const codec = avroTradeEventCodec(createAvroEncoder({ schemaIds: localSchemaIds, schemas: avroSchemas, produces: SEAT_TOPIC_PRODUCES }));

let server: PostgresContainer;
/** 저장소가 쓰는 풀(앱 역할) */
let database: Database;
/** 준비와 읽기용 풀 */
let admin: Database;

beforeAll(async () => {
  server = await startPostgres();
  await migratePurchase(server.url);
  database = createDatabase({ url: server.url, profile: 'general', max: 6, applicationName: 'seat-sale-outbox-test' });
  admin = createDatabase({ url: server.url, profile: 'general', max: 2, applicationName: 'seat-sale-outbox-admin' });
  await ensureOutboxPartitions(admin, fakeClock({ now: BASE_MS }));
});
afterAll(async () => {
  await Promise.allSettled([database?.close(), admin?.close()]);
  server?.stop();
});

/** 접수까지 끝난 주문 하나와 운영 저장소들. 좌석 둘은 등급과 구역이 서로 다르다 */
async function acceptedOrder() {
  const clock = fakeClock({ now: BASE_MS });
  const seatEvents = new OutboxSeatSaleEvents({ clock, codec });
  const store = new DrizzleOrderStore({ clock, seatEvents });
  const sales = new DrizzleSeatSales(database, seatEvents);
  const items = [
    { seatId: randomUUID(), tierId: 'R', sectionId: 'SEC-B', unitPrice: 99_000 },
    { seatId: randomUUID(), tierId: 'VIP', sectionId: 'SEC-A', unitPrice: 154_000 },
  ];
  const order: NewOrder = newOrderInput(clock, { items });
  await database.transaction((tx) => store.createOrder(tx, order));
  const attemptId = uuidv7(clock);
  await admin.pool.query("insert into payment_attempt (id, order_id, pg, pg_order_ref, status, created_at) values ($1, $2, 'TOSS', $3, 'READY', $4)", [attemptId, order.id, order.id, new Date(clock.now())]);
  const once = { accountRef: order.accountId, operation: 'ACCEPT_PAYMENT' as const, key: randomUUID(), requestHash: requestFingerprint('POST', `/v1/orders/${order.id}/payment-acceptance`, Buffer.from('{}', 'utf8')) };
  expect(
    await new DrizzleOrderAccepts({ database, store, clock }).accept(once, { orderId: order.id, attemptId, eventId: order.eventId, refs: { pg: 'TOSS', paymentKey: `tgen_${order.id}` }, seatGen: 1, actor: accountActor(order.accountId) }),
  ).toEqual({ status: 'ACCEPTED' });

  const seatIds = items.map((i) => i.seatId);
  const { id: orderId, eventId, accountId } = order;
  const release = { orderId, eventId, accountId, seatIds };
  const results = new DrizzlePaymentResults({ database, store, sales, clock });
  const byPayment = { orderId, eventId, actor: PAYMENT_ACTOR };
  return {
    clock,
    items,
    seatIds,
    release,
    sales,
    results,
    reserve: () => new DrizzleSaga({ database, store, sales, clock }).reserve({ ...release, limit: 4, orderGen: 1, actor: SAGA }),
    approve: (transition: 'T9' | 'T16', paymentEventSeq: number, over: { seatIds?: string[] } = {}) => results.approve({ ...byPayment, transition, paymentEventSeq, seatIds, issueDueAtMs: clock.now() + 1_800_000, ...over }),
    fail: (paymentEventSeq: number) => results.fail({ ...byPayment, transition: 'T11', paymentEventSeq, failureReason: 'CARD_DECLINED', release }),
    reverse: (paymentEventSeq: number) => results.reverse({ ...byPayment, transition: 'T21', paymentEventSeq, seatIds, pendingUntilMs: clock.now() + 86_400_000 }),
    move: async (transition: TransitionId, paymentEventSeq?: number) => {
      const r = await database.transaction((tx) => store.transition(tx, { orderId, transition, actor: SAGA, ...(paymentEventSeq === undefined ? {} : { paymentEventSeq }) }));
      expect(r.status, transition).toBe('APPLIED');
    },
    /** 앞서 읽은 뒤로 이 회차에 새로 생긴 Outbox 행. 좌석 사건은 풀고 주문 사건은 종류만 준다 */
    published: publishedReader(eventId),
  };
}

function publishedReader(eventId: string) {
  let after = '0';
  return async () => {
    const { rows } = await admin.pool.query<{ seq: string; topic: string; payload: Buffer }>('select seq::text as seq, topic, payload from outbox where msg_key = $1 and seq > $2::bigint order by outbox.seq', [eventId, after]);
    after = rows.at(-1)?.seq ?? after;
    return rows.map(({ topic, payload }) => {
      if (topic === 'trade.orders') return { topic, type: (JSON.parse(payload.toString('utf8')) as { type: string }).type };
      const decoded = decodeProduced(Buffer.from(payload), SEAT_EVENT_RECORD);
      expect(decoded.violations).toEqual([]);
      expect(decoded.schemaId).toBe(localSchemaIds['trade.seats-peaket.trade.SeatEvent']);
      expect(decoded.value.eventId).toBe(eventId);
      const { seatId, tierId, sectionId, type, eventKey } = decoded.value as Record<string, string>;
      return { topic, type, seatId, tierId, sectionId, eventKey };
    });
  };
}
const eventKeysOf = (rows: Awaited<ReturnType<ReturnType<typeof publishedReader>>>) => rows.flatMap((r) => ('eventKey' in r ? [r.eventKey] : []));

/** 좌석마다 사건 하나씩, 그 뒤에 주문 사건 하나 */
const seatsThenOrder = (items: readonly { seatId: string; tierId: string; sectionId: string }[], seatType: string, orderType: string) => [
  ...items.map(({ seatId, tierId, sectionId }) => ({ topic: 'trade.seats', type: seatType, seatId, tierId, sectionId, eventKey: expect.any(String) })),
  { topic: 'trade.orders', type: orderType },
];

describe('ADR-0645 F-04-2 판매 행을 바꾼 트랜잭션이 Outbox에 남기는 좌석 사건', () => {
  test('F-04-2 판매 사건 ⑧ 예약·승인·입금 되돌림·재승인마다 좌석 사건이 바른 등급·구역으로 한 번씩, 주문 사건 앞에 남고, 다시 온 결과는 남기지 않는다', async () => {
    const o = await acceptedOrder();
    await o.published(); // 주문을 만들고 접수한 사건
    expect(await o.reserve()).toMatchObject({ status: 'RESERVED' });
    const pending = await o.published();
    expect(pending).toEqual(seatsThenOrder(o.items, 'PENDING', 'RESERVED'));

    await o.move('T10', 1);
    expect((await o.published()).map((r) => r.topic)).toEqual(['trade.orders']); // 입금 대기는 판매 행이 PENDING 그대로다
    expect(await o.approve('T16', 2)).toEqual({ status: 'APPLIED' });
    const sold = await o.published();
    expect(sold).toEqual(seatsThenOrder(o.items, 'SOLD', 'APPROVED'));
    expect((await o.approve('T16', 2)).status).toBe('STALE');
    expect(await o.published()).toEqual([]);

    await o.move('T18');
    await o.published();
    expect(await o.reverse(3)).toEqual({ status: 'APPLIED' });
    const again = await o.published();
    expect(again).toEqual(seatsThenOrder(o.items, 'PENDING', 'DEPOSIT_REVERSED'));
    expect(await o.approve('T16', 4)).toEqual({ status: 'APPLIED' });
    const soldAgain = await o.published();
    expect(soldAgain).toEqual(seatsThenOrder(o.items, 'SOLD', 'APPROVED'));
    // 같은 좌석의 같은 종류가 되풀이돼도 서로 다른 사건이다(결정 3)
    const keys = [pending, sold, again, soldAgain].flatMap(eventKeysOf);
    expect(new Set(keys).size).toBe(8);
  });

  test('F-04-2 판매 사건 ⑨ 결제 실패는 AVAILABLE을 남기고, 되돌린 트랜잭션은 좌석 사건도 주문 사건도 남기지 않는다', async () => {
    const o = await acceptedOrder();
    await o.reserve();
    await o.published();
    // 판매 행 하나가 없어진 승인은 SOLD로 바꾼 뒤 되돌린다
    await admin.pool.query('delete from seat_sale where seat_id = $1', [o.seatIds[0]]);
    expect(await o.approve('T9', 1)).toEqual({ status: 'SOLD_MISMATCH' });
    expect(await o.published()).toEqual([]);

    const failed = await acceptedOrder();
    await failed.reserve();
    await failed.published();
    expect(await failed.fail(1)).toEqual({ status: 'APPLIED' });
    expect(await failed.published()).toEqual(seatsThenOrder(failed.items, 'AVAILABLE', 'FAILED'));
    expect((await failed.fail(1)).status).toBe('STALE');
    expect(await failed.published()).toEqual([]);
  });

  test('F-04-2 판매 사건 ⑩ 취소로 돌아온 좌석은 RETURNED 하나만 남기고, 겹친 두 호출도 한 번이며, Outbox에 쓰지 못하면 좌석도 돌아오지 않는다', async () => {
    const o = await acceptedOrder();
    await o.reserve();
    await o.approve('T9', 1);
    await o.published();
    const [first] = o.items;
    const back = () => o.sales.returnSold({ ...o.release, seatIds: [first!.seatId], places: [first!] });
    const statusOfSeat = async () => (await admin.pool.query<{ status: string }>('select status from seat_sale where seat_id = $1', [first!.seatId])).rows[0]!.status;

    await admin.pool.query("alter table outbox add constraint outbox_test_block check (topic <> 'trade.seats') not valid");
    try {
      await expect(back()).rejects.toThrow();
    } finally {
      await admin.pool.query('alter table outbox drop constraint outbox_test_block');
    }
    expect(await statusOfSeat()).toBe('SOLD');
    expect(await o.published()).toEqual([]);

    expect((await Promise.all([back(), back()])).sort()).toEqual([0, 1]);
    expect(await statusOfSeat()).toBe('RETURNED');
    expect(await o.published()).toEqual([expect.objectContaining({ topic: 'trade.seats', type: 'RETURNED', seatId: first!.seatId, tierId: 'R', sectionId: 'SEC-B' })]);
  });
});
