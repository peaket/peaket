// 우리가 시작하는 굿즈 환급과 게시 조건의 실제 PostgreSQL 시험(ADR-0674, P-T58·P-T61·V-T35·POL-037).
// 마이그레이션 0171·0172, core_app 역할, 주문 행 잠금과 조건부 쓰기를 본다. 결제사와 payment-svc만 대역이다.
import { createDatabase, ensureOutboxPartitions, fakeClock, systemClock, type Database } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { ticketEventCodecFromEnv } from '../../ticket-svc/src/modules/ticket/adapters/ticket-event-codec.js';
import { TicketEventOutbox } from '../../ticket-svc/src/modules/ticket/domain/ticket-event-outbox.js';
import { migrateCore } from '../scripts/migrate.mjs';
import { ticketsEventReaderFromEnv } from '../src/consumers/tickets-event-reader.js';
import { event, place, production, promoter } from '../src/modules/catalog/adapters/db/schema.js';
import { DrizzleSellerReadiness } from '../src/modules/shop/adapters/db/drizzle-seller-readiness.js';
import { TicketEndedHandler } from '../src/modules/shop/inbound/ticket-ended.handler.js';
import { DrizzleShopOrderStore, MemoryMerchPayments, MerchLinkedCancel, MerchSellerCancel, SystemRefunds } from '../src/modules/shop/index.js';
import { startPostgres, type PostgresContainer } from './postgres.js';
import { loginFor } from './roles.js';

let pgc: PostgresContainer;
let admin: Database;
let appDb: Database;

const PROMOTER = randomUUID();
const PLACE = randomUUID();
const PRODUCTION = randomUUID();
const EVENT = randomUUID();
const NOW = Date.parse('2027-03-01T03:00:00.000Z');
const STARTS = new Date('2027-03-20T10:00:00.000Z');
const TICKET = randomUUID();

beforeAll(async () => {
  pgc = await startPostgres();
  await migrateCore(pgc.url);
  admin = createDatabase({ url: pgc.url, applicationName: 'core-svc-shop-linked-int', max: 4 });
  await ensureOutboxPartitions(admin, systemClock);
  appDb = await loginFor(admin, pgc, 'core_app_login', 'core_app', 4);
  await admin.db.insert(promoter).values({ id: PROMOTER, legalName: '(주)피켓공연', representative: '김대표', address: '서울', phone: '02-0000-0000', email: 'seller@example.test', businessRegNo: '123-45-67890', mailOrderReportNo: '2026-서울-0001' });
  await admin.db.insert(place).values({ id: PLACE, name: '피켓홀', address: '서울', region: '서울', createdBy: PROMOTER });
  await admin.db.insert(production).values({ id: PRODUCTION, promoterId: PROMOTER, placeId: PLACE, title: '연결 공연', genre: '콘서트', saleReview: 'APPROVED', saleApprovedAt: new Date(NOW) });
  await admin.db.insert(event).values({ id: EVENT, productionId: PRODUCTION, promoterId: PROMOTER, venueId: null, startsAt: STARTS, endsAt: new Date(STARTS.getTime() + 7_200_000), openAt: new Date(NOW - 86_400_000), status: 'SCHEDULED' });
}, 180_000);
afterAll(async () => {
  await appDb?.close();
  await admin?.close();
  pgc?.stop();
});
beforeEach(async () => {
  await admin.pool.query("delete from merch_refund; delete from merch_order_item; delete from merch_order; update event set status = 'SCHEDULED'");
});

interface Item {
  quantity?: number;
  unitAmount?: number;
  ticketId?: string;
}
async function paidOrder(o: { fulfillment?: 'WALLET' | 'DELIVERY'; shippingFee?: number; items?: Item[] } = {}) {
  const { fulfillment = 'WALLET', shippingFee = 0, items = [{}] } = o;
  const [orderId, paymentId] = [randomUUID(), randomUUID()];
  const rows = items.map((i) => ({ itemId: randomUUID(), quantity: 1, unitAmount: 20_000, ticketId: null as string | null, ...i }));
  const amount = rows.reduce((sum, i) => sum + i.quantity * i.unitAmount, 0) + shippingFee;
  const eventId = fulfillment === 'WALLET' ? EVENT : null;
  await admin.pool.query(
    `insert into merch_order (id, promoter_id, event_id, status, pg, pg_store, shipping_fee, ordered_at, account_id, fulfillment, amount, stock_reserved_until, payment_id, paid_at)
     values ($1, $2, $3, 'PAID', 'SIMULATOR', 'STANDARD', $4, $5, $6, $7, $8, $5, $9, $5)`,
    [orderId, PROMOTER, eventId, shippingFee, new Date(NOW - 86_400_000), randomUUID(), fulfillment, amount, paymentId],
  );
  for (const i of rows) {
    await admin.pool.query(
      `insert into merch_order_item (id, order_id, promoter_id, event_id, product_id, product_name, quantity, unit_amount, commission_rate_bp, status, fulfillment, ticket_linked, linked_ticket_id)
       values ($1, $2, $3, $4, $5, '상품', $6, $7, 1000, 'READY', $8, $9, $10)`,
      [i.itemId, orderId, PROMOTER, eventId, randomUUID(), i.quantity, i.unitAmount, fulfillment, fulfillment === 'WALLET', i.ticketId],
    );
  }
  return { orderId, paymentId, itemIds: rows.map((i) => i.itemId) };
}
const items = async (orderId: string) => (await admin.pool.query('select status, cancel_reason, refunded_amount::int as refunded from merch_order_item where order_id = $1 order by unit_amount', [orderId])).rows;
const refundRows = async (orderId: string) => (await admin.pool.query('select kind, reason, status, amount::int as amount from merch_refund where order_id = $1 order by created_at', [orderId])).rows;
const pod = (payments = new MemoryMerchPayments()) => {
  const clock = fakeClock({ now: NOW });
  const store = new DrizzleShopOrderStore(appDb, clock);
  const refunds = new SystemRefunds({ store, payments, clock });
  return { clock, store, payments, refunds, linked: new MerchLinkedCancel({ store, refunds }), seller: new MerchSellerCancel({ store, refunds }) };
};

describe('회차·표 취소에 딸린 환급', () => {
  test('P-T58 ADR-0674 취소된 회차의 부가 상품만 찾아 환급하고, 두 파드가 함께 돌아도 결제사 취소는 한 번이다', async () => {
    const mine = await paidOrder();
    const [a, b] = [pod(), pod()];
    expect(await a.linked.cancelledEvents()).toEqual({ orders: 0 });
    await admin.pool.query("update event set status = 'CANCELLED' where id = $1", [EVENT]);
    await Promise.all([a.linked.cancelledEvents(), b.linked.cancelledEvents()]);
    expect(a.payments.calls.cancel.length + b.payments.calls.cancel.length).toBe(1);
    expect(await items(mine.orderId)).toEqual([{ status: 'REFUNDED', cancel_reason: 'EVENT_CANCELLED', refunded: 20_000 }]);
    expect(await refundRows(mine.orderId)).toEqual([{ kind: 'SYSTEM', reason: 'EVENT_CANCELLED', status: 'CANCELLED', amount: 20_000 }]);
  });

  test('V-T35 ADR-0674 표가 취소되면 그 표의 상품만 환급하고, 답을 모르면 다시 부르는 목록에 남는다', async () => {
    const o = await paidOrder({ items: [{ unitAmount: 10_000, ticketId: TICKET }, { unitAmount: 30_000, ticketId: randomUUID() }] });
    const p = pod();
    p.payments.cancelOutcomes.push('UNKNOWN');
    await p.linked.ticketCancelled(TICKET, NOW);
    expect(await items(o.orderId)).toEqual([
      { status: 'CANCELLED', cancel_reason: 'TICKET_CANCELLED', refunded: 0 },
      { status: 'READY', cancel_reason: null, refunded: 0 },
    ]);
    p.clock.advance(10 * 60_000);
    expect(await p.refunds.retry()).toEqual({ retried: 1 });
    expect((await items(o.orderId))[0]).toEqual({ status: 'REFUNDED', cancel_reason: 'TICKET_CANCELLED', refunded: 10_000 });
  });

  test('V-T35 ADR-0674 티켓 서버가 낸 취소 사건을 소비자가 풀어 그 표의 상품만 환급하고, 발권 사건은 건너뛴다', async () => {
    const o = await paidOrder({ items: [{ unitAmount: 10_000, ticketId: TICKET }, { unitAmount: 30_000, ticketId: randomUUID() }] });
    const p = pod();
    // 티켓 서버의 운영 인코더로 만든 바이트를 core-svc의 운영 읽개로 읽는다(사이의 Kafka 나르기는 소비자 시험이 본다)
    const outbox = new TicketEventOutbox({ codec: ticketEventCodecFromEnv({ PEAKET_ENV: 'local' }) });
    const handler = new TicketEndedHandler(p.linked, ticketsEventReaderFromEnv({ PEAKET_ENV: 'local' }));
    const ticket = { ticketId: TICKET, eventId: EVENT, orderId: randomUUID(), accountId: randomUUID() };
    const receive = async (type: 'ISSUED' | 'REFUNDED') => {
      for (const m of outbox.lifecycle(type, [ticket], NOW)) {
        await handler.handle(await handler.decode({ topic: 'trade.tickets', partition: 0, offset: 0n, key: EVENT, value: Buffer.from(m.payload), headers: {}, timestamp: NOW }));
      }
    };
    await receive('ISSUED');
    expect(p.payments.calls.cancel).toHaveLength(0);
    for (let i = 0; i < 2; i++) await receive('REFUNDED');
    expect(p.payments.calls.cancel).toHaveLength(1);
    expect(await items(o.orderId)).toEqual([
      { status: 'REFUNDED', cancel_reason: 'TICKET_CANCELLED', refunded: 10_000 },
      { status: 'READY', cancel_reason: null, refunded: 0 },
    ]);
  });

  test('V-T35 P-T58 ADR-0674 표를 취소한 뒤에 입금된 주문은 두 파드가 함께 돌아도 한 번 환급한다', async () => {
    const waiting = await paidOrder({ items: [{ ticketId: TICKET }] });
    const late = await paidOrder({ items: [{ ticketId: randomUUID() }] });
    await admin.pool.query("update merch_order set status = 'AWAITING_DEPOSIT', paid_at = null where id = any($1::uuid[])", [[waiting.orderId, late.orderId]]);
    const [a, b] = [pod(), pod()];
    await a.linked.ticketCancelled(TICKET, NOW);
    expect(await a.linked.endedTickets()).toEqual({ orders: 0 });

    for (const o of [waiting, late]) await a.store.applyPaid(o.orderId, { paymentId: o.paymentId, pg: 'SIMULATOR', approvedAtMs: NOW + 1 });
    await Promise.all([a.linked.endedTickets(), b.linked.endedTickets()]);
    expect(a.payments.calls.cancel.length + b.payments.calls.cancel.length).toBe(1);
    expect(await items(waiting.orderId)).toEqual([{ status: 'REFUNDED', cancel_reason: 'TICKET_CANCELLED', refunded: 20_000 }]);
    expect(await items(late.orderId)).toEqual([{ status: 'READY', cancel_reason: null, refunded: 0 }]);
  });

  test('V-T35 ADR-0674 입장이 시작된 뒤 취소한 표의 주문은 나중에 입금돼도 그대로 둔다', async () => {
    const o = await paidOrder({ items: [{ ticketId: TICKET }] });
    await admin.pool.query("update merch_order set status = 'AWAITING_DEPOSIT', paid_at = null where id = $1", [o.orderId]);
    const p = pod();
    await p.linked.ticketCancelled(TICKET, STARTS.getTime());
    await p.store.applyPaid(o.orderId, { paymentId: o.paymentId, pg: 'SIMULATOR', approvedAtMs: STARTS.getTime() + 1 });
    expect(await p.linked.endedTickets()).toEqual({ orders: 0 });
    expect((await items(o.orderId))[0]).toMatchObject({ status: 'READY' });
  });

  test('P-T61 ADR-0674 판매자가 주문을 모두 취소하면 배송비까지 돌려주고, 송장 등록과 겹치면 하나만 된다', async () => {
    const whole = await paidOrder({ fulfillment: 'DELIVERY', shippingFee: 3_000 });
    expect(await pod().seller.run(PROMOTER, whole.orderId)).toMatchObject({ refundAmount: 23_000, status: 'REFUNDED' });

    const raced = await paidOrder({ fulfillment: 'DELIVERY', shippingFee: 3_000 });
    const [shipped, cancelled] = await Promise.allSettled([
      admin.pool.query("update merch_order_item set status = 'SHIPPED' where id = $1 and status = 'READY'", [raced.itemIds[0]]),
      pod().seller.run(PROMOTER, raced.orderId),
    ]);
    const isShipped = shipped.status === 'fulfilled' && shipped.value.rowCount === 1;
    expect(cancelled.status).toBe(isShipped ? 'rejected' : 'fulfilled');
    expect((await refundRows(raced.orderId)).length).toBe(isShipped ? 0 : 1);
  });
});

describe('게시 조건(POL-037, ADR-0674 결정 1·2)', () => {
  const REGISTERED = { payoutAccount: null, agencySyncPending: false, tossEnabled: true, portoneEnabled: true, tossSellers: [], portonePartnerRegistered: true, complete: true };
  const readiness = (view = REGISTERED) => {
    const verified: unknown[] = [];
    return { verified, sellers: new DrizzleSellerReadiness(appDb, { read: async () => view, verifySeller: async (id, input) => void verified.push([id, input]) }) };
  };

  test('V-T46 ADR-0674 core_app 역할로 그 파트너의 행을 읽어 없는 것을 알리고, 다 갖추면 정산 쪽에 판매자 확인을 한 번 적는다', async () => {
    const r = readiness();
    expect(await r.sellers.prepareToSell(PROMOTER)).toEqual(['BUSINESS_VERIFICATION']);
    expect(await r.sellers.prepareToSell(randomUUID())).toEqual(['SELLER_INFO', 'BUSINESS_VERIFICATION']);
    const verifiedAt = new Date('2027-02-01T00:00:00.000Z');
    await admin.pool.query('update promoter set verified_at = $2 where id = $1', [PROMOTER, verifiedAt]);
    expect(await readiness({ ...REGISTERED, complete: false }).sellers.prepareToSell(PROMOTER)).toEqual(['PAYOUT_ACCOUNT']);
    expect(r.verified).toEqual([]);
    expect(await r.sellers.prepareToSell(PROMOTER)).toEqual([]);
    expect(r.verified).toEqual([[PROMOTER, { legalName: '(주)피켓공연', representative: '김대표', verifiedAt }]]);
  });

  test('V-T46 ADR-0674 예금주를 조회할 수 없어 계좌를 등록할 길이 없는 환경에서는 정산 계좌를 요구하지 않는다', async () => {
    await admin.pool.query('update promoter set verified_at = now() where id = $1', [PROMOTER]);
    for (const tossEnabled of [false, true]) expect(await readiness({ ...REGISTERED, tossEnabled, portoneEnabled: false, complete: false }).sellers.prepareToSell(PROMOTER)).toEqual([]);
  });
});
