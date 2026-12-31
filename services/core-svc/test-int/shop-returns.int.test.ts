// 반품의 뒷일이 실제 PostgreSQL에서도 맞는지(P-T86, ADR-0628): 환급 만들기·늦은 반품 넘기기·CS 판단·주문 상세의 이력.
// 현장 수령 상품의 수거지, 반품 송장, 늦은 환급(P-T89·P-T90, ADR-0630)도 여기서 본다.
// 규칙과 금액은 test/merch-returns.test.ts가 본다. 여기서는 SQL, 권한(core_app), 겹친 실행만 본다.
import 'reflect-metadata';
import { createDatabase, createService, ensureOutboxPartitions, fakeClock, type Database } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import { closedShopReauthGate, DrizzleShopOrderStore, MemoryHeldTickets, MemoryMerchStock, MerchReturns, type MerchPayments } from '../src/modules/shop/index.js';
import { DrizzleMerchReturnStore } from '../src/modules/shop/adapters/db/drizzle-merch-returns.js';
import { FakeIdentity, fan, quiet, returnPickup, testMedia } from '../test/support.js';
import { startPostgres, type PostgresContainer } from './postgres.js';
import { loginFor } from './roles.js';

const DAY = 86_400_000;
const T0 = Date.parse('2027-01-20T01:05:00.000Z');
const clock = fakeClock({ now: T0 });
const SELLER = randomUUID();
const CONSENT = 'v-int-returns';
const identity = new FakeIdentity();
const refuse = async (): Promise<never> => {
  throw new Error('이 시험은 결제사를 부르지 않는다');
};
const payments: MerchPayments = { prepareCheckout: refuse, confirm: refuse, batchGet: refuse, getPayment: refuse, cancel: refuse };

let pg: PostgresContainer;
let admin: Database;
let appDb: Database;
let svc: Awaited<ReturnType<typeof createService>>;
let returns: MerchReturns;

beforeAll(async () => {
  pg = await startPostgres();
  await migrateCore(pg.url);
  admin = createDatabase({ url: pg.url, applicationName: 'core-svc-shop-returns-int', max: 6 });
  await ensureOutboxPartitions(admin, clock); // 서비스가 쓰는 시각(T0)의 날 파티션
  appDb = await loginFor(admin, pg, 'core_app_login', 'core_app', 8);
  await admin.pool.query('insert into promoter (id, legal_name) values ($1, $2)', [SELLER, '(주)시험굿즈']);
  svc = await createService({
    name: 'core-svc',
    module: AppModule.register({
      database: appDb,
      notifyDatabase: appDb,
      partnerDatabase: appDb,
      media: testMedia(),
      shop: { stock: new MemoryMerchStock(), payments, held: new MemoryHeldTickets(), reauth: closedShopReauthGate, consentVersion: CONSENT },
    }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: quiet(),
    adminAuthz: identity,
  });
  returns = svc.app.get(MerchReturns);
});
afterAll(async () => {
  await svc?.close();
  await appDb?.close();
  await admin?.close();
  pg?.stop();
});
beforeEach(() => admin.pool.query('delete from merch_refund_item; delete from merch_refund; delete from merch_order_item; delete from merch_order; delete from pickup_slot; delete from product; delete from outbox'));

/** 반품을 요청한 택배 주문 하나(20,000원, 배송비 3,000원, 뺄 반품 배송비 3,500원) */
async function seedReturn(status: 'RETURN_REQUESTED' | 'RETURN_RECEIVED', askedAtMs = T0 - DAY) {
  const [productId, orderId, itemId, accountId] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  await admin.pool.query(
    `insert into product (id, promoter_id, type, schema_version, name, status, price, shipping_fee, return_shipping_fee, limited_qty, transferable, ticket_linked, fulfillments, commission_rate_bp, attributes, version, published_at, updated_at)
     values ($1, $2, 'MERCH', 1, '시험 굿즈', 'PUBLISHED', 20000, 3000, 3500, null, false, false, '{DELIVERY}', 1000, '{}'::jsonb, 1, $3, $3)`,
    [productId, SELLER, new Date(T0 - 10 * DAY)],
  );
  await admin.pool.query(
    `insert into merch_order (id, account_id, promoter_id, status, pg, fulfillment, amount, shipping_fee, pg_store, payment_id, ordered_at, paid_at, stock_reserved_until, consent_version, recipient_name, recipient_phone, delivery_address, escrow)
     values ($1, $2, $3, 'PAID', 'SIMULATOR', 'DELIVERY', 23000, 3000, 'STANDARD', $4, $5, $5, $5, 'v-int-returns', '김배송', '01098765432', '서울특별시 중구 세종대로 1', false)`,
    [orderId, accountId, SELLER, randomUUID(), new Date(T0 - 9 * DAY)],
  );
  await admin.pool.query(
    `insert into merch_order_item (id, order_id, promoter_id, product_id, product_name, quantity, unit_amount, commission_rate_bp, option_snapshot, status, fulfillment, ticket_linked, delivered_at, return_reason, return_requested_at, return_received_at, return_fee)
     values ($1, $2, $8, $3, '시험 굿즈', 1, 20000, 1000, '{"options":{},"name":"시험 굿즈","type":"MERCH","schemaVersion":1}'::jsonb, $4, 'DELIVERY', false, $5, 'CHANGE_OF_MIND', $6, $7, 3500)`,
    [itemId, orderId, productId, status, new Date(T0 - 8 * DAY), new Date(askedAtMs), status === 'RETURN_RECEIVED' ? new Date(T0) : null, SELLER],
  );
  return { orderId, itemId, accountId };
}
const rows = async (q: string, v: unknown[] = []) => (await admin.pool.query(q, v)).rows as Record<string, unknown>[];

describe('P-T86 반품의 뒷일(PostgreSQL)', () => {
  test('P-T86 ① 두 파드가 함께 돌아도 확인된 반품의 환급은 하나이고, 주문 상세의 이력에 뺀 배송비가 보인다', async () => {
    const { orderId, itemId, accountId } = await seedReturn('RETURN_RECEIVED');
    await Promise.all([returns.tick(), returns.tick()]);
    expect(await rows('select amount, return_fee, kind, status, item_ids from merch_refund where order_id = $1', [orderId])).toEqual([{ amount: 19_500, return_fee: 3_500, kind: 'RETURN', status: 'REQUESTED', item_ids: [itemId] }]);
    const res = await svc.app.inject({ method: 'GET', url: `/v1/shop/orders/${orderId}`, headers: fan(accountId) });
    expect(res.statusCode, res.payload).toBe(200);
    expect(JSON.parse(res.payload).refunds).toMatchObject([{ refundAmount: 19_500, deductedShippingFee: 3_500, status: 'REFUND_PENDING', refundAccountRequired: false }]);
  });

  test('P-T86 ⑨ 7일이 지난 반품만 CS에 한 번 넘기고, 인정하면 환급이 만들어진다', async () => {
    const late = await seedReturn('RETURN_REQUESTED', T0 - 7 * DAY);
    const fresh = await seedReturn('RETURN_REQUESTED', T0 - 6 * DAY);
    await Promise.all([returns.tick(), returns.tick()]);
    const sent = await rows('select id from outbox');
    expect(sent).toHaveLength(1);
    expect(await rows('select id from merch_order_item where return_case_at is not null')).toEqual([{ id: late.itemId }]);
    expect(await returns.find(late.itemId)).toMatchObject({ status: 'RETURN_REQUESTED', returnFee: 3_500 });
    expect(await returns.decide(late.itemId, 'ACCEPT')).toBe('OK');
    await returns.tick();
    expect(await rows('select order_id from merch_refund')).toEqual([{ order_id: late.orderId }]);
    expect(await returns.find(fresh.itemId)).toMatchObject({ status: 'RETURN_REQUESTED' });
  });
});

/** 현장에서 받은 상품 둘의 주문. 각 10,000원, 뺄 반품 배송비 3,500원 */
async function seedPickedUp() {
  const [productId, slotId, orderId, accountId] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  const itemIds = [randomUUID(), randomUUID()].sort();
  await admin.pool.query(
    `insert into product (id, promoter_id, type, schema_version, name, status, price, return_shipping_fee, limited_qty, transferable, ticket_linked, fulfillments, commission_rate_bp, attributes, version, published_at, updated_at)
     values ($1, $2, 'MERCH', 1, '현장 굿즈', 'PUBLISHED', 10000, 3500, null, false, false, '{PICKUP}', 1000, '{}'::jsonb, 1, $3, $3)`,
    [productId, SELLER, new Date(T0 - 10 * DAY)],
  );
  await admin.pool.query('insert into pickup_slot (id, product_id, event_id, starts_at, ends_at, ticket_holders_only) values ($1, $2, $3, $4, $5, false)', [slotId, productId, randomUUID(), new Date(T0 - 2 * DAY), new Date(T0 - DAY)]);
  await admin.pool.query(
    `insert into merch_order (id, account_id, promoter_id, status, pg, fulfillment, amount, shipping_fee, pg_store, payment_id, pickup_slot_id, ordered_at, paid_at, stock_reserved_until, escrow)
     values ($1, $2, $3, 'PAID', 'SIMULATOR', 'PICKUP', 20000, 0, 'STANDARD', $4, $5, $6, $6, $6, false)`,
    [orderId, accountId, SELLER, randomUUID(), slotId, new Date(T0 - 9 * DAY)],
  );
  for (const id of itemIds) {
    await admin.pool.query(
      `insert into merch_order_item (id, order_id, promoter_id, product_id, product_name, quantity, unit_amount, commission_rate_bp, option_snapshot, status, fulfillment, ticket_linked, picked_up_at)
       values ($1, $2, $3, $4, '현장 굿즈', 1, 10000, 1000, '{"options":{},"name":"현장 굿즈","type":"MERCH","schemaVersion":1}'::jsonb, 'PICKED_UP', 'PICKUP', false, $5)`,
      [id, orderId, SELLER, productId, new Date(T0 - DAY)],
    );
  }
  return { orderId, itemIds, accountId };
}
type PickedUp = Awaited<ReturnType<typeof seedPickedUp>>;
const askReturn = (o: PickedUp, itemIds: readonly string[], pickup = returnPickup(CONSENT).pickup) =>
  svc.http.inject({
    method: 'POST',
    url: `/v1/shop/orders/${o.orderId}/returns`,
    headers: { ...fan(o.accountId), 'content-type': 'application/json', 'idempotency-key': randomUUID() },
    payload: JSON.stringify({ ...returnPickup(CONSENT), itemIds, reason: 'CHANGE_OF_MIND', pickup }),
  });
const recipientOf = (orderId: string) => rows('select recipient_name, delivery_address from merch_order where id = $1', [orderId]);
const itemsOf = (orderId: string) => rows('select id, status, return_tracking_no from merch_order_item where order_id = $1 order by id', [orderId]);

describe('P-T89 현장에서 받은 상품의 수거지와 반품 송장(PostgreSQL)', () => {
  test('P-T86 ⑩ 거절 사유가 JSON이 아닌 옛 줄이 하나 섞여도 다른 사람의 반품 소식을 읽는다', async () => {
    const [old, rejected] = [await seedReturn('RETURN_RECEIVED'), await seedReturn('RETURN_RECEIVED')];
    const refuse = (itemId: string, reason: string) => admin.pool.query("update merch_order_item set status = 'DISPUTED', reject_reason = $2, return_received_at = $3 where id = $1", [itemId, reason, new Date(T0)]);
    await refuse(old.itemId, '사용한 흔적이 있습니다');
    await refuse(rejected.itemId, JSON.stringify({ reasonCode: 'DAMAGED_BY_BUYER', evidence: '사용한 흔적', rejectedAt: new Date(T0).toISOString() }));
    const updates = await new DrizzleMerchReturnStore(appDb, clock).updatesSince(T0 - DAY, 10);
    expect(updates.map((u) => [u.targetId, u.result])).toEqual([[rejected.itemId, 'REJECTED']]);
  });

  test('P-T89 ① 수거지를 적지 못하면 반품 접수도 남지 않고, 겹친 두 접수는 하나만 되어 그 수거지가 남는다', async () => {
    const o = await seedPickedUp();
    await admin.pool.query(`
      create function int_refuse_pickup() returns trigger language plpgsql as $$ begin raise exception 'int-refused'; end $$;
      create trigger int_refuse_pickup before update of delivery_address on merch_order for each row execute function int_refuse_pickup()`);
    try {
      expect((await askReturn(o, o.itemIds)).statusCode).toBe(500);
    } finally {
      await admin.pool.query('drop trigger int_refuse_pickup on merch_order; drop function int_refuse_pickup()');
    }
    expect(await itemsOf(o.orderId)).toEqual(o.itemIds.map((id) => ({ id, status: 'PICKED_UP', return_tracking_no: null })));
    expect(await recipientOf(o.orderId)).toEqual([{ recipient_name: null, delivery_address: null }]);

    const { pickup } = returnPickup(CONSENT);
    const names = ['김하나', '이둘'];
    const answers = await Promise.all(names.map((recipientName) => askReturn(o, o.itemIds, { ...pickup, recipientName })));
    expect(answers.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect(await recipientOf(o.orderId)).toEqual([{ recipient_name: names[answers.findIndex((r) => r.statusCode === 200)], delivery_address: '04524 서울특별시 중구 세종대로 110 3층' }]);
  });

  test('P-T89 ②④ 판매자는 반품이 끝나기 전까지만 수거지를 보고, 반품 송장은 함께 요청한 상품에 적히며 옛 판은 412, 도착 뒤는 409다', async () => {
    const o = await seedPickedUp();
    const seller = identity.partner(SELLER);
    const pickupPlace = () => svc.http.inject({ method: 'GET', url: `/v1/partner/merch-orders/${o.orderId}/delivery`, headers: seller });
    const [asked, other] = o.itemIds as [string, string];
    const versionOf = async (id: string) => Number((await rows('select xmin::text as v from merch_order_item where id = $1', [id]))[0]!.v);
    const putTracking = async (trackingNo: string, version: number) =>
      svc.http.inject({ method: 'PUT', url: `/v1/partner/merch-order-items/${asked}/inbound-shipment`, headers: { ...seller, 'content-type': 'application/json', 'if-match': `"${version}"` }, payload: JSON.stringify({ carrier: 'CJ', trackingNo }) });

    expect((await pickupPlace()).statusCode).toBe(404); // 반품을 요청하기 전
    expect((await askReturn(o, o.itemIds)).statusCode).toBe(200);
    const seen = await pickupPlace();
    expect(seen.statusCode, seen.payload).toBe(200);
    expect(JSON.parse(seen.payload)).toEqual({ orderId: o.orderId, recipientName: '박수거', recipientPhone: '01023456789', address: '04524 서울특별시 중구 세종대로 110 3층', retentionEndsAt: null });

    const old = await versionOf(asked);
    expect((await putTracking('688000007001', old)).statusCode).toBe(200);
    expect(await itemsOf(o.orderId)).toEqual([asked, other].map((id) => ({ id, status: 'RETURN_REQUESTED', return_tracking_no: 'CJ:688000007001' })));
    expect((await putTracking('688000007002', old)).statusCode).toBe(412);

    for (const id of o.itemIds) {
      const arrived = await svc.http.inject({ method: 'POST', url: `/v1/partner/merch-order-items/${id}/arrival-confirmation`, headers: { ...seller, 'idempotency-key': randomUUID() } });
      expect(arrived.statusCode, arrived.payload).toBe(200);
    }
    expect((await putTracking('688000007003', await versionOf(asked))).statusCode).toBe(409);
    expect((await pickupPlace()).statusCode).toBe(200); // 환급하기 전까지는 본다

    // 환급이 만들어지면 목록이 환급의 모습을 싣고 더는 거절하지 못한다(ADR-0647)
    const listed = async () => {
      const list = await svc.http.inject({ method: 'GET', url: '/v1/partner/merch-order-items', headers: seller });
      const { items } = JSON.parse(list.payload) as { items: { itemId: string; returnRejectable: boolean; returnRefund: unknown }[] };
      const row = items.find((i) => i.itemId === asked)!;
      return [row.returnRejectable, row.returnRefund];
    };
    expect(await listed()).toEqual([true, null]);
    await returns.tick();
    expect(await listed()).toEqual([false, 'IN_PROGRESS']);
    const rejected = await svc.http.inject({
      method: 'POST',
      url: `/v1/partner/merch-order-items/${asked}/arrival-rejection`,
      headers: { ...seller, 'content-type': 'application/json', 'idempotency-key': randomUUID() },
      payload: JSON.stringify({ reasonCode: 'DAMAGED_BY_BUYER', evidence: '포장을 뜯고 쓴 흔적이 있습니다' }),
    });
    expect([rejected.statusCode, String(JSON.parse(rejected.payload).type).split('/').pop()]).toEqual([409, 'merch-return-refund-started']);
    const [refund] = await rows('select id, amount, return_fee from merch_refund where order_id = $1', [o.orderId]);
    expect(refund).toMatchObject({ amount: 16_500, return_fee: 3_500 });
    await new DrizzleShopOrderStore(appDb, clock).refundResult(String(refund!.id), 'CANCELLED', T0, { attempts: 1 });
    expect((await itemsOf(o.orderId)).map((i) => i.status)).toEqual(['REFUNDED', 'REFUNDED']);
    expect((await pickupPlace()).statusCode).toBe(404);
  });
});

describe('P-T90 기한을 넘긴 반품 환급(PostgreSQL)', () => {
  test('P-T90 ① 두 파드가 함께 돌아도 3영업일을 넘긴 환급만 배상 대기 건을 한 번 열고, 다음 바퀴에는 열지 않는다', async () => {
    // T0는 2027-01-20 수요일이다. 13일(수)에 받았으면 기한은 18일(월), 15일(금)에 받았으면 20일(수)이다
    const late = await seedReturn('RETURN_RECEIVED');
    const onTime = await seedReturn('RETURN_RECEIVED');
    await admin.pool.query('update merch_order_item set return_received_at = $2 where id = $1', [late.itemId, new Date(T0 - 7 * DAY)]);
    await admin.pool.query('update merch_order_item set return_received_at = $2 where id = $1', [onTime.itemId, new Date(T0 - 5 * DAY)]);
    expect(await returns.tick()).toEqual({ refunds: 2, cases: 0 });
    const refunds = (await rows('select id from merch_refund order by id')).map((r) => String(r.id));
    for (const id of refunds) await new DrizzleShopOrderStore(appDb, clock).refundResult(id, 'CANCELLED', T0, { attempts: 1 });
    expect(await rows('select id from outbox')).toEqual([]);

    const ticks = await Promise.all([returns.tick(), returns.tick()]);
    expect(ticks.reduce((sum, t) => sum + t.cases, 0)).toBe(1);
    const opened = await rows('select payload from outbox');
    expect(opened.map((r) => JSON.parse((r.payload as Buffer).toString('utf8')) as unknown)).toEqual([expect.objectContaining({ kind: 'COMPENSATION_PENDING', sourceId: late.itemId, category: 'MERCH_RETURN' })]);
    expect((await rows('select id from merch_refund where late_checked_at is not null order by id')).map((r) => r.id)).toEqual(refunds);

    expect(await returns.tick()).toEqual({ refunds: 0, cases: 0 });
    expect(await rows('select id from outbox')).toHaveLength(1);
  });
});
