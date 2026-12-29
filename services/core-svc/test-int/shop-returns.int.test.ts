// 반품의 뒷일이 실제 PostgreSQL에서도 맞는지(P-T86, ADR-0628): 환급 만들기·늦은 반품 넘기기·CS 판단·주문 상세의 이력.
// 규칙과 금액은 test/merch-returns.test.ts가 본다. 여기서는 SQL, 권한(core_app), 겹친 실행만 본다.
import 'reflect-metadata';
import { createDatabase, createService, ensureOutboxPartitions, fakeClock, type Database } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import { closedShopReauthGate, MemoryHeldTickets, MemoryMerchStock, MerchReturns, type MerchPayments } from '../src/modules/shop/index.js';
import { FakeIdentity, fan, quiet, testMedia } from '../test/support.js';
import { startPostgres, type PostgresContainer } from './postgres.js';
import { loginFor } from './roles.js';

const DAY = 86_400_000;
const T0 = Date.parse('2027-01-20T01:05:00.000Z');
const clock = fakeClock({ now: T0 });
const SELLER = randomUUID();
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
      shop: { stock: new MemoryMerchStock(), payments, held: new MemoryHeldTickets(), reauth: closedShopReauthGate, consentVersion: 'v-int-returns' },
    }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: quiet(),
    adminAuthz: new FakeIdentity(),
  });
  returns = svc.app.get(MerchReturns);
});
afterAll(async () => {
  await svc?.close();
  await appDb?.close();
  await admin?.close();
  pg?.stop();
});
beforeEach(() => admin.pool.query('delete from merch_refund_item; delete from merch_refund; delete from merch_order_item; delete from merch_order; delete from product; delete from outbox'));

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
