// 좌석 판매 사건(trade.seats SeatEvent PENDING·SOLD·AVAILABLE·RETURNED)과 같은 토픽의 회차 판매 상태(ADR-0645, docs/streaming.md §4.2·§7).
// - 값: 운영 코덱이 만든 바이트를 제품 인코더가 아닌 시험 도구(produced-avro.ts, avsc + 계약 판)로 풀어 공통 판정을 본다
// - 쓰기: 주문 전이와 returnSold가 판매 사건을 그 트랜잭션의 마지막 문장 하나로 넣는지 본다. DB는 보낸 문장을 적는 대역이고, 진짜 표의 행과
//   차례는 test-int(payment-results·saga-db·seat-sales)와 docs/review/docker-checklist.md가 맡는다
import { readFileSync } from 'node:fs';
import { avroSchemas, localSchemaIds } from '@peaket/contracts/avro';
import type { Clock, Database, DbTransaction } from '@peaket/platform';
import { createAvroEncoder } from '@peaket/platform/avro';
import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, test } from 'vitest';
import { decodeProduced } from '../../../packages/platform/test/produced-avro.js';
import { DrizzleOrderStore } from '../src/modules/booking/index.js';
import { DrizzleWalkupSaleStore } from '../src/modules/box-office/index.js';
import { avroTradeEventCodec, DrizzleSeatSales, EVENT_SALE_RECORD, OutboxSeatSaleEvents, SEAT_EVENT_RECORD, SEAT_TOPIC_PRODUCES, seatEventsReaderFromEnv, SeatHoldLedgerHandler, toSeatEvent } from '../src/modules/inventory/index.js';

const EVENT = '0190f3a1-7c2e-7a00-8000-0000000000e1';
const ORDER = '0190f3a1-7c2e-7a00-8000-0000000000d1';
const ACCOUNT = '0190f3a1-7c2e-7a00-8000-0000000acc01';
const SEAT_A = '0190f3a1-7c2e-7a00-8000-00000000a001';
const SEAT_B = '0190f3a1-7c2e-7a00-8000-00000000a002';
const ACTOR = 'system:payment-result';
const AT = Date.UTC(2026, 11, 28, 3, 0, 0);
const clock: Clock = { now: () => AT, monotonicMs: () => 0 };
const codec = avroTradeEventCodec(createAvroEncoder({ schemaIds: localSchemaIds, schemas: avroSchemas, produces: SEAT_TOPIC_PRODUCES }));
const seatEvents = new OutboxSeatSaleEvents({ clock, codec });
const PLACES = [
  { seatId: SEAT_A, tierId: 'R', sectionId: 'A' },
  { seatId: SEAT_B, tierId: 'S', sectionId: 'B' },
];

/** 계약을 어기지 않은 SeatEvent의 값 */
function seatEventOf(payload: Uint8Array): Record<string, unknown> {
  const p = decodeProduced(payload, SEAT_EVENT_RECORD);
  expect(p.violations).toEqual([]);
  expect(p.schemaId).toBe(localSchemaIds['trade.seats-peaket.trade.SeatEvent']);
  return p.value;
}

interface OutboxRow {
  topic: string;
  key: string;
  payload: Buffer;
}

/** 보낸 문장을 적고 answer가 준 행을 돌려주는 트랜잭션 대역 */
function recordingTx(answer: (text: string) => Record<string, unknown>[]) {
  const sent: { text: string; params: unknown[] }[] = [];
  const tx = {
    execute: async (q: SQL) => {
      const { sql: text, params } = new PgDialect().sqlToQuery(q);
      sent.push({ text: text.replace(/\s+/g, ' ').trim(), params });
      return { rows: answer(text) };
    },
  } as unknown as DbTransaction;
  /** Outbox INSERT의 행(칸 다섯: id·topic·msg_key·payload·headers) */
  const outbox = (): OutboxRow[] =>
    sent
      .filter((s) => s.text.startsWith('insert into "outbox"'))
      .flatMap((s) => Array.from({ length: s.params.length / 5 }, (_, i) => ({ topic: s.params[i * 5 + 1] as string, key: s.params[i * 5 + 2] as string, payload: s.params[i * 5 + 3] as Buffer })));
  return { tx, sent, outbox };
}

describe('F-04-2 좌석 판매 사건의 값', () => {
  test.each(['PENDING', 'SOLD', 'AVAILABLE', 'RETURNED'] as const)('F-04-2 판매 사건 ① %s: 좌석마다 하나, 키는 회차이고 등급·구역을 싣는다. 홀드 전용 칸은 비운다', (type) => {
    const messages = seatEvents.messages({ type, eventId: EVENT, seats: PLACES, occurredAtMs: AT });
    expect(messages.map((m) => [m.topic, m.key])).toEqual([['trade.seats', EVENT], ['trade.seats', EVENT]]);
    const values = messages.map((m) => seatEventOf(m.payload));
    expect(values).toMatchObject(PLACES.map((p) => ({ ...p, eventId: EVENT, type, occurredAt: AT, accountId: null, holdId: null })));
    // 서로 다른 사건은 키가 다르다(같으면 실시간 표가 하나로 센다)
    expect(new Set(values.map((v) => v.eventKey)).size).toBe(2);
  });

  test('F-04-2 판매 사건 ② 같은 좌석이 SOLD → PENDING → SOLD로 되풀이돼도 세 사건의 키가 모두 다르다', () => {
    const keys = (['SOLD', 'PENDING', 'SOLD'] as const).map((type) => seatEventOf(seatEvents.messages({ type, eventId: EVENT, seats: [PLACES[0]!], occurredAtMs: AT })[0]!.payload).eventKey);
    expect(new Set(keys).size).toBe(3);
  });

  test('F-04-2 회차 판매 상태도 같은 토픽에 Avro로 나간다', () => {
    const payload = codec.encode('trade.seats', { eventId: EVENT, status: 'ON_SALE', available: 1, held: 0, paying: 0, soldOutTiers: [], version: 1, changedAt: new Date(AT).toISOString(), countedAt: new Date(AT).toISOString(), eventKey: ORDER });
    expect(decodeProduced(payload, EVENT_SALE_RECORD)).toMatchObject({ violations: [], value: { status: 'ON_SALE', version: 1 } });
  });

  test('F-04-2 한도 글이 없는 옛 홀드 항목도 버리지 않고 낸다(버리면 원장에 홀드가 남지 않는다)', () => {
    const hold = toSeatEvent(EVENT, { type: 'HELD', holdKind: 'FAN', holdId: 'h-1', seatId: SEAT_A, tierId: 'R', sectionId: 'A', fencingToken: '1', sectionVersion: '1', seatEpoch: '1', accountId: ACCOUNT, expiresAtMs: String(AT + 1), occurredAtMs: String(AT), purchaseSessionId: 'jti-1' });
    expect(seatEventOf(codec.encode('trade.seats', hold))).toMatchObject({ type: 'HELD', holdLimit: null });
  });

  test('F-04-2 원장 소비자는 판매 사건과 판매 상태를 건너뛰고 홀드 사건만 원장에 쓴다', async () => {
    const applied: unknown[] = [];
    const handler = new SeatHoldLedgerHandler({ apply: async (e) => void applied.push(e) }, seatEventsReaderFromEnv({ PEAKET_ENV: 'local' }));
    const deliver = async (value: Buffer) => handler.handle(await handler.decode({ topic: 'trade.seats', partition: 0, offset: 0n, key: EVENT, value, headers: {}, timestamp: AT }));
    await deliver(Buffer.from(seatEvents.messages({ type: 'SOLD', eventId: EVENT, seats: [PLACES[0]!], occurredAtMs: AT })[0]!.payload));
    expect(applied).toEqual([]);
    const hold = toSeatEvent(EVENT, { type: 'HELD', holdKind: 'FAN', holdId: 'h-1', seatId: SEAT_A, tierId: 'R', sectionId: 'A', fencingToken: '7', sectionVersion: '1', seatEpoch: '1', accountId: ACCOUNT, expiresAtMs: String(AT + 60_000), occurredAtMs: String(AT), purchaseSessionId: 'jti-1', holdLimit: '4' });
    await deliver(codec.encode('trade.seats', hold));
    expect(applied).toMatchObject([{ seatId: SEAT_A, fencingToken: 7, holdLimit: 4, occurredAtMs: AT, expiresAtMs: AT + 60_000 }]);
  });
});

describe('F-04-2 판매 행을 바꾼 트랜잭션에 함께 쓴다', () => {
  const orderRow = { id: ORDER, account_id: ACCOUNT, event_id: EVENT, status: 'APPROVED', amount: 154_000, event_seq: 5, payment_event_seq: 3, seat_assignment: 'PICK' };
  const orderTx = () =>
    recordingTx((text) => {
      if (text.includes('update purchase_order')) return [orderRow];
      if (text.includes('from order_item')) return PLACES.map((p) => ({ seat_id: p.seatId, tier: p.tierId, section_id: p.sectionId, unit_price: 77_000 }));
      if (text.includes('as reached')) return [{ reached: false }];
      return [];
    });

  test('F-04-2 판매 사건 ③ 주문 전이는 좌석 사건과 주문 사건을 마지막 문장 하나로 넣고, 좌석 사건을 앞에 둔다', async () => {
    const { tx, sent, outbox } = orderTx();
    const r = await new DrizzleOrderStore({ clock, seatEvents }).transition(tx, { orderId: ORDER, transition: 'T9', actor: ACTOR, paymentEventSeq: 3, seatSale: { type: 'SOLD', seatIds: [SEAT_B, SEAT_A] } });
    expect(sent.filter((s) => s.text.startsWith('insert into "outbox"'))).toHaveLength(1);
    expect(sent.at(-1)!.text).toMatch(/^insert into "outbox"/);
    const rows = outbox();
    expect(rows.map((x) => [x.topic, x.key])).toEqual([['trade.seats', EVENT], ['trade.seats', EVENT], ['trade.orders', EVENT]]);
    expect(rows.slice(0, 2).map((x) => seatEventOf(x.payload))).toMatchObject([{ seatId: SEAT_B, tierId: 'S', sectionId: 'B', type: 'SOLD' }, { seatId: SEAT_A, tierId: 'R', sectionId: 'A', type: 'SOLD' }]);
    // 돌려주는 Outbox ID는 주문 사건의 것이다(부르는 쪽이 주문 사건 ID로 쓴다)
    expect(r).toMatchObject({ status: 'APPLIED', outboxId: sent.at(-1)!.params.at(-5) });
  });

  test('F-04-2 판매 사건 ④ 전이하지 못한 주문(STALE)은 좌석 사건도 내지 않는다', async () => {
    const { tx, outbox } = recordingTx((text) => (text.includes('select status') ? [{ status: 'APPROVED', payment_event_seq: 3 }] : []));
    const r = await new DrizzleOrderStore({ clock, seatEvents }).transition(tx, { orderId: ORDER, transition: 'T9', actor: ACTOR, paymentEventSeq: 3, seatSale: { type: 'SOLD', seatIds: [SEAT_A] } });
    expect(r.status).toBe('STALE');
    expect(outbox()).toEqual([]);
  });

  test('F-04-2 판매 사건 ⑤ 주문에 없는 좌석이나 사건이 없는 전이에 좌석 사건을 주면 던진다(트랜잭션째 되돌린다)', async () => {
    const store = new DrizzleOrderStore({ clock, seatEvents });
    await expect(store.transition(orderTx().tx, { orderId: ORDER, transition: 'T9', actor: ACTOR, paymentEventSeq: 3, seatSale: { type: 'SOLD', seatIds: [ACCOUNT] } })).rejects.toThrow('주문 항목에 없다');
    const silent = orderTx();
    await expect(store.transition(silent.tx, { orderId: ORDER, transition: 'T12', actor: ACTOR, paymentEventSeq: 3, seatSale: { type: 'SOLD', seatIds: [SEAT_A] } })).rejects.toThrow(RangeError);
    expect(silent.sent).toEqual([]);
  });

  const release = { eventId: EVENT, orderId: ORDER, accountId: ACCOUNT, seatIds: [SEAT_A] };
  const salesOver = (changed: boolean) => {
    const rec = recordingTx((text) => (changed && text.includes("set status = 'RETURNED'") ? [{ seat_id: SEAT_A }] : []));
    const database = { transaction: (fn: (tx: DbTransaction) => Promise<unknown>) => fn(rec.tx) } as unknown as Database;
    return { ...rec, sales: new DrizzleSeatSales(database, seatEvents) };
  };

  test('F-04-2 취소로 돌아온 좌석은 RETURNED 사건을 마지막 문장으로 내고, 두 번째 호출(바뀐 행 0)은 내지 않는다', async () => {
    const first = salesOver(true);
    expect(await first.sales.returnSold({ ...release, places: [PLACES[0]!] })).toBe(1);
    expect(first.sent.at(-1)!.text).toMatch(/^insert into "outbox"/);
    expect(first.outbox().map((x) => seatEventOf(x.payload))).toMatchObject([{ ...PLACES[0]!, type: 'RETURNED' }]);
    const again = salesOver(false);
    expect(await again.sales.returnSold({ ...release, places: [PLACES[0]!] })).toBe(0);
    expect(again.outbox()).toEqual([]);
  });

  test('F-04-2 돌아온 좌석의 등급·구역을 받지 못하면 던진다(사건 없이 좌석만 돌아오지 않게)', async () => {
    await expect(salesOver(true).sales.returnSold(release)).rejects.toThrow('RETURNED 사건');
  });
});

describe('F-04-2 운영 조립', () => {
  const source = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');

  // 사건을 빠뜨린 조립도 형 검사를 지나고 표는 팔린다. 그래서 조립 글을 본다
  test.each(['start.ts', 'relay-app.ts'])('F-04-2 판매 사건 ⑥ %s: 주문 저장소와 좌석을 되돌리는 저장소가 모두 판매 사건을 받는다', (file) => {
    const text = source(file);
    expect(text).toMatch(/orderStoreOptions = \{[^\n]*seatEvents/);
    const stores = text.match(/new DrizzleOrderStore\([^\n]*/g) ?? [];
    expect(stores.length).toBeGreaterThan(0);
    for (const s of stores) expect(s).toContain('orderStoreOptions');
    const returns = text.match(/new DrizzleSeatReturns\([^\n]*/g) ?? [];
    expect(returns.length).toBeGreaterThan(0);
    for (const s of returns) expect(s).toMatch(/new DrizzleSeatSales\([\w.]+, seatEvents\)/);
  });

  test('F-04-2 회차 판매 상태 저장소와 좌석 Stream 릴레이도 운영 코덱을 받는다', () => {
    const sales = source('start.ts').match(/new DrizzleEventSale\([^\n]*/g) ?? [];
    expect(sales).toHaveLength(2);
    for (const s of sales) expect(s).toContain('codec: tradeCodec');
    expect(source('relay.ts')).toContain('tradeEventCodec: avroTradeEventCodec(avroEncoder)');
  });
});

describe('F-04-23 매표소 판매를 웨어하우스가 셀 수 있게 알린다(ADR-0670)', () => {
  const SALE = '0190f3a1-7c2e-7a00-8000-0000000000b1';
  const seats = PLACES.map((p, i) => ({ ...p, index: i, sectionIndex: 0, seatOffset: i, tierName: `${p.tierId}석`, label: `${i + 1}번`, gateZone: '동문', price: 50_000 + i * 10_000, ticketId: null }));
  const saleRow = { id: SALE, event_id: EVENT, seller_account_id: ACCOUNT, device_id: 'device-1', status: 'SOLD', amount: 110_000, hold_expires_at: new Date(AT), created_at: new Date(AT), collecting_at: null, stop_requested_at: null, card_declined_at: null, sold_at: new Date(AT), printed_at: null, issue_generation: 1, check_attempts: 0, cancellation_id: null, cancel_reason: null, refund_amount: null, refund_status: null, seats };
  const storeOver = () => {
    const rec = recordingTx((text) => {
      if (text.includes('from walkup_sale s')) return [saleRow];
      if (text.includes('update walkup_sale')) return [{ id: SALE }];
      if (text.includes('update seat_sale')) return PLACES.map((p) => ({ seat_id: p.seatId }));
      return [];
    });
    const database = { transaction: (fn: (tx: DbTransaction) => Promise<unknown>) => fn(rec.tx) } as unknown as Database;
    return { ...rec, store: new DrizzleWalkupSaleStore({ database, clock, seatEvents }) };
  };

  test('F-04-23 매표소 ① 팔리면 좌석마다 판매 경로·판매 번호·가격을 싣고, 매표 담당과 기기는 싣지 않는다', async () => {
    const { store, sent, outbox } = storeOver();
    expect(await store.markSold({ saleId: SALE, nowMs: AT })).toBe(true);
    expect(sent.at(-1)!.text).toMatch(/^insert into "outbox"/);
    const values = outbox().map((x) => seatEventOf(x.payload));
    expect(values).toMatchObject([
      { seatId: SEAT_A, type: 'SOLD', saleChannel: 'WALKUP', orderId: SALE, price: 50_000, refundAmount: null, accountId: null },
      { seatId: SEAT_B, type: 'SOLD', saleChannel: 'WALKUP', orderId: SALE, price: 60_000, refundAmount: null, accountId: null },
    ]);
    expect(JSON.stringify(values)).not.toMatch(new RegExp(`${ACCOUNT}|device-1`));
  });

  test('F-04-23 매표소 ② 취소하면 좌석마다 돌려줄 금액을 싣고, 더하면 저장한 환불액과 같다', async () => {
    const { store, sent, outbox } = storeOver();
    const refunds = new Map([[SEAT_A, 5_000], [SEAT_B, 6_000]]);
    expect(await store.cancel({ saleId: SALE, cancellationId: ORDER, reason: 'CUSTOMER', refunds, actor: {}, nowMs: AT })).toBe(true);
    expect(outbox().map((x) => seatEventOf(x.payload))).toMatchObject([
      { seatId: SEAT_A, type: 'RETURNED', saleChannel: 'WALKUP', orderId: SALE, price: 50_000, refundAmount: 5_000 },
      { seatId: SEAT_B, type: 'RETURNED', saleChannel: 'WALKUP', orderId: SALE, price: 60_000, refundAmount: 6_000 },
    ]);
    expect(sent.find((s) => s.text.startsWith('update walkup_sale'))!.params).toContain(11_000);
  });

  test('F-04-23 매표소 ③ 온라인 판매 사건은 네 칸을 비운다(비어 있으면 온라인이다)', () => {
    const [message] = seatEvents.messages({ type: 'RETURNED', eventId: EVENT, seats: [PLACES[0]!], occurredAtMs: AT });
    expect(seatEventOf(message!.payload)).toMatchObject({ saleChannel: null, orderId: null, price: null, refundAmount: null });
  });
});
