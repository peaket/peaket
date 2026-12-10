// 파트너 배송·반품 8경로의 실제 PostgreSQL 시험(SCR-023, FR-024·064, BAT-610 잔여).
// AppModule DB 조립(core_app·core_partner 로그인) + 실제 PostgreSQL 18. 주문·항목은 시험이 SQL로 심는다(팬 결제 흐름을 다시 밟지 않는다).
// 확인하는 것: xmin 판(If-Match)·행 잠금 전이·멱등 기록·송장 CSV·배송 명단 파일. 메모리 HTTP 시험과 같은 9가지를 DB에서 다시 본다.
import 'reflect-metadata';
import { createDatabase, createService, ensureOutboxPartitions, fakeClock, systemClock, type Database } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import { promoter } from '../src/modules/catalog/adapters/db/schema.js';
import { MemoryHeldTickets, MemoryMerchPayments, MemoryMerchStock, merchVoucherToken } from '../src/modules/shop/index.js';
import { FakeIdentity, quiet, testMedia } from '../test/support.js';
import { startPostgres, type PostgresContainer } from './postgres.js';
import { loginFor } from './roles.js';

const NOW = Date.parse('2026-11-05T00:00:00.000Z');
const clock = fakeClock({ now: NOW });
const identity = new FakeIdentity();
const SELLER = randomUUID();
const OTHER = randomUUID();
const VOUCHER = 'int-merch-voucher-key';
const reauth = { verify: async (token: string | undefined) => token === 'reauth-ok' };

let pg: PostgresContainer;
let admin: Database;
let appDb: Database;
let partnerDb: Database;
let svc: Awaited<ReturnType<typeof createService>>;

beforeAll(async () => {
  pg = await startPostgres();
  await migrateCore(pg.url);
  admin = createDatabase({ url: pg.url, applicationName: 'core-svc-merch-partner-int', max: 4 });
  await ensureOutboxPartitions(admin, systemClock);
  appDb = await loginFor(admin, pg, 'core_app_login', 'core_app', 8);
  partnerDb = await loginFor(admin, pg, 'core_partner_login', 'core_partner', 4);
  await admin.db.insert(promoter).values([{ id: SELLER, legalName: '(주)시험굿즈' }, { id: OTHER, legalName: '(주)다른굿즈' }]);
  svc = await createService({
    name: 'core-svc',
    module: AppModule.register({
      database: appDb,
      notifyDatabase: appDb,
      partnerDatabase: partnerDb,
      media: testMedia(),
      shop: { stock: new MemoryMerchStock(), payments: new MemoryMerchPayments(), held: new MemoryHeldTickets(), voucherKey: VOUCHER, exportReauth: reauth },
    }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: quiet(),
    adminAuthz: identity,
  });
});
afterAll(async () => {
  await svc?.close();
  await partnerDb?.close();
  await appDb?.close();
  await admin?.close();
  pg?.stop();
});

interface Seeded {
  orderId: string;
  itemIds: string[];
}

/** 택배 주문 하나와 항목들(시험 데이터). statuses·quantities로 상태를 고른다 */
async function seedDelivery(promoterId: string, rows: { status?: string; quantity?: number; deliveredAt?: Date | null; trackingNo?: string | null }[] = [{}]): Promise<Seeded> {
  const orderId = randomUUID();
  await admin.pool.query(
    `insert into merch_order (id, account_id, promoter_id, fulfillment, status, amount, stock_reserved_until, pg, pg_store, escrow, shipping_fee,
       recipient_name, recipient_phone, delivery_address, ordered_at)
     values ($1, $2, $3, 'DELIVERY', 'PAID', 10000, now(), 'SIMULATOR', 'ESCROW', true, 0, '김민수', '010-1234-5678', '서울특별시 마포구 와우산로 1', $4)`,
    [orderId, randomUUID(), promoterId, new Date(NOW)],
  );
  const itemIds: string[] = [];
  for (const r of rows) {
    const itemId = randomUUID();
    itemIds.push(itemId);
    await admin.pool.query(
      `insert into merch_order_item (id, order_id, promoter_id, product_id, product_name, quantity, unit_amount, commission_rate_bp, status, fulfillment,
         ticket_linked, option_snapshot, delivered_at, tracking_no)
       values ($1, $2, $3, $4, '응원봉', $5, 10000, 1000, $6, 'DELIVERY', false, $7::jsonb, $8, $9)`,
      [itemId, orderId, promoterId, randomUUID(), r.quantity ?? 1, r.status ?? 'READY', JSON.stringify({ options: { 색상: '인디고' }, name: '응원봉', type: 'MERCH', schemaVersion: 1 }), r.deliveredAt ?? null, r.trackingNo ?? null],
    );
  }
  return { orderId, itemIds };
}

/** 현장 수령 주문 하나(상품·시간대 행이 필요하다) */
async function seedPickup(): Promise<Seeded> {
  const productId = randomUUID();
  await admin.pool.query(`insert into product (id, promoter_id, type, name, status, price, fulfillments, updated_at) values ($1, $2, 'MERCH', '현장 굿즈', 'PUBLISHED', 10000, array['PICKUP'], now())`, [
    productId,
    SELLER,
  ]);
  const slotId = randomUUID();
  await admin.pool.query('insert into pickup_slot (id, product_id, event_id, starts_at, ends_at, ticket_holders_only) values ($1, $2, $3, $4, $5, false)', [
    slotId,
    productId,
    randomUUID(),
    new Date(NOW),
    new Date(NOW + 3_600_000),
  ]);
  const orderId = randomUUID();
  await admin.pool.query(
    `insert into merch_order (id, account_id, promoter_id, fulfillment, status, amount, stock_reserved_until, pg, pg_store, escrow, shipping_fee, pickup_slot_id, ordered_at)
     values ($1, $2, $3, 'PICKUP', 'PAID', 20000, now(), 'SIMULATOR', 'STANDARD', false, 0, $4, $5)`,
    [orderId, randomUUID(), SELLER, slotId, new Date(NOW)],
  );
  const itemIds: string[] = [];
  for (const name of ['응원봉', '키링']) {
    const itemId = randomUUID();
    itemIds.push(itemId);
    await admin.pool.query(
      `insert into merch_order_item (id, order_id, promoter_id, product_id, product_name, quantity, unit_amount, commission_rate_bp, status, fulfillment,
         ticket_linked, option_snapshot)
       values ($1, $2, $3, $4, $5, 1, 10000, 1000, 'READY', 'PICKUP', false, $6::jsonb)`,
      [itemId, orderId, SELLER, productId, name, JSON.stringify({ options: {}, name, type: 'MERCH', schemaVersion: 1 })],
    );
  }
  return { orderId, itemIds };
}

const headers = (h: Record<string, string>, extra: Record<string, string> = {}) => ({ ...h, 'content-type': 'application/json', ...extra });
const itemsOf = (h: Record<string, string>, qs = '') => svc.http.inject({ method: 'GET', url: `/v1/partner/merch-order-items${qs}`, headers: h });
const rowOf = async (itemId: string) =>
  (await admin.pool.query('select status, tracking_no, return_received_at, reject_reason, picked_up_at, xmin::text as xmin from merch_order_item where id = $1', [itemId])).rows[0] as Record<string, unknown>;

describe('파트너 굿즈 배송·반품(실제 PostgreSQL)', () => {
  test('목록·통계와 송장 등록: xmin 판으로 If-Match를 보고 조건부로 SHIPPED로 바꾼다', async () => {
    const seeded = await seedDelivery(SELLER, [{ quantity: 2 }, { quantity: 1, status: 'CANCELLED' }]);
    const h = identity.partner(SELLER);
    const list = await itemsOf(h, `?productId=${randomUUID()}`); // 다른 상품으로 빈 페이지
    expect(list.statusCode).toBe(200);
    expect(JSON.parse(list.payload).items).toHaveLength(0);

    const all = JSON.parse((await itemsOf(h)).payload);
    const row = all.items.find((x: { itemId: string }) => x.itemId === seeded.itemIds[0]);
    expect(row).toMatchObject({ status: 'READY', recipient: { nameMasked: '김*수', phoneMasked: '010-****-5678' } });
    expect(row).not.toHaveProperty('address');
    expect(row.version).toBeGreaterThan(0);

    const stats = await svc.http.inject({ method: 'GET', url: '/v1/partner/merch-order-stats?from=2026-11-05&to=2026-11-05', headers: h });
    expect(stats.statusCode).toBe(200);
    expect(JSON.parse(stats.payload).totals).toMatchObject({ orderCount: 1, quantity: 2, deliveryOrderCount: 1, cancelReturnCount: 1 });

    const put = (version: number) =>
      svc.http.inject({
        method: 'PUT',
        url: `/v1/partner/merch-order-items/${seeded.itemIds[0]}/shipment`,
        headers: headers(h, { 'if-match': `"${version}"` }),
        payload: JSON.stringify({ carrier: 'CJ', trackingNo: '1234567890' }),
      });
    const shipped = await put(row.version);
    expect(shipped.statusCode, shipped.payload).toBe(200);
    expect(JSON.parse(shipped.payload)).toMatchObject({ status: 'SHIPPED', trackingCarrier: 'CJ', trackingNo: '1234567890' });
    expect(shipped.headers.etag).toMatch(/^"\d+"$/);
    expect(await rowOf(seeded.itemIds[0])).toMatchObject({ status: 'SHIPPED', tracking_no: 'CJ:1234567890' });

    // 같은 옛 판으로 다시 보내면 412이고 값은 그대로다
    expect((await put(row.version)).statusCode).toBe(412);
    expect(await rowOf(seeded.itemIds[0])).toMatchObject({ status: 'SHIPPED', tracking_no: 'CJ:1234567890' });

    // 다른 테넌트는 404
    const other = identity.partner(OTHER);
    expect((await put(row.version)).statusCode).toBe(412);
    const foreign = await svc.http.inject({
      method: 'PUT',
      url: `/v1/partner/merch-order-items/${seeded.itemIds[0]}/shipment`,
      headers: headers(other, { 'if-match': `"${row.version}"` }),
      payload: JSON.stringify({ carrier: 'CJ', trackingNo: '1234567890' }),
    });
    expect(foreign.statusCode).toBe(404);
  });

  test('도착 확인·거절: 상태 전이를 행 잠금으로 다시 보고 같은 멱등 키는 다시 쓰지 않는다', async () => {
    const seeded = await seedDelivery(SELLER, [{ status: 'RETURN_REQUESTED' }]);
    const h = identity.partner(SELLER);
    const key = randomUUID();
    const confirm = () =>
      svc.http.inject({ method: 'POST', url: `/v1/partner/merch-order-items/${seeded.itemIds[0]}/arrival-confirmation`, headers: headers(h, { 'idempotency-key': key }) });
    const first = await confirm();
    expect(first.statusCode, first.payload).toBe(200);
    const receivedAt = (await rowOf(seeded.itemIds[0])).return_received_at;
    expect(receivedAt).toBeInstanceOf(Date);

    const replay = await confirm();
    expect(replay.statusCode).toBe(200);
    expect(JSON.parse(replay.payload)).toEqual(JSON.parse(first.payload));
    expect((await rowOf(seeded.itemIds[0])).return_received_at).toEqual(receivedAt);

    const newKey = await svc.http.inject({
      method: 'POST',
      url: `/v1/partner/merch-order-items/${seeded.itemIds[0]}/arrival-confirmation`,
      headers: headers(h, { 'idempotency-key': randomUUID() }),
    });
    expect(newKey.statusCode).toBe(409);

    const rejectSeeded = await seedDelivery(SELLER, [{ status: 'RETURN_REQUESTED' }]);
    const rejected = await svc.http.inject({
      method: 'POST',
      url: `/v1/partner/merch-order-items/${rejectSeeded.itemIds[0]}/arrival-rejection`,
      headers: headers(h, { 'idempotency-key': randomUUID() }),
      payload: JSON.stringify({ reasonCode: 'VALUE_LOST_BY_USE', evidence: '한 번 사용한 흔적' }),
    });
    expect(rejected.statusCode, rejected.payload).toBe(200);
    expect(JSON.parse(rejected.payload)).toMatchObject({ status: 'DISPUTED', returnReceivedAt: expect.any(String) });
    expect(String((await rowOf(rejectSeeded.itemIds[0])).reject_reason)).toContain('VALUE_LOST_BY_USE');
  });

  test('현장 수령: 교환권으로 그 주문의 READY 항목을 모두 PICKED_UP으로 바꾸고 반복은 같은 응답이다', async () => {
    const seeded = await seedPickup();
    const h = identity.partner(SELLER);
    const key = randomUUID();
    const token = merchVoucherToken(seeded.orderId, VOUCHER);
    const pickup = () => svc.http.inject({ method: 'POST', url: '/v1/partner/merch-pickups', headers: headers(h, { 'idempotency-key': key }), payload: JSON.stringify({ voucherToken: token }) });
    const first = await pickup();
    expect(first.statusCode, first.payload).toBe(200);
    expect(JSON.parse(first.payload).items).toHaveLength(2);
    const picked = await admin.pool.query("select status, picked_up_at from merch_order_item where order_id = $1", [seeded.orderId]);
    expect(picked.rows.every((r) => r.status === 'PICKED_UP' && r.picked_up_at !== null)).toBe(true);

    const replay = await pickup();
    expect(replay.statusCode).toBe(200);
    expect(JSON.parse(replay.payload)).toEqual(JSON.parse(first.payload));

    expect((await svc.http.inject({ method: 'POST', url: '/v1/partner/merch-pickups', headers: headers(h, { 'idempotency-key': randomUUID() }), payload: JSON.stringify({ voucherToken: token }) })).statusCode).toBe(409);
  });

  test('송장 CSV 묶음과 배송 명단: 행별 결과·같은 키 재생·파일 형식이 계약과 같다', async () => {
    const seeded = await seedDelivery(SELLER, [{}, {}]);
    const h = identity.partner(SELLER);
    const csv = ['itemId,carrier,trackingNo', `${seeded.itemIds[0]},CJ,1234567890`, `${seeded.itemIds[1]},cj,1234567890`, `${seeded.itemIds[0]},HANJIN,99999999`].join('\r\n');
    const key = randomUUID();
    const upload = async () => {
      const fd = new FormData();
      fd.append('file', new Blob([csv], { type: 'text/csv' }), 'shipments.csv');
      const req = new Request('http://local/upload', { method: 'POST', body: fd });
      return svc.http.inject({
        method: 'POST',
        url: '/v1/partner/merch-shipment-imports',
        headers: { ...h, 'content-type': req.headers.get('content-type')!, 'idempotency-key': key },
        payload: Buffer.from(await req.arrayBuffer()),
      });
    };
    const first = await upload();
    expect(first.statusCode, first.payload).toBe(200);
    expect(JSON.parse(first.payload)).toEqual({
      totalRows: 3,
      appliedCount: 1,
      failedRows: [
        { row: 3, itemId: seeded.itemIds[1], reason: 'INVALID_FORMAT' },
        { row: 4, itemId: seeded.itemIds[0], reason: 'DUPLICATE_IN_FILE' },
      ],
    });
    const appliedRow = await rowOf(seeded.itemIds[0]);
    expect(appliedRow).toMatchObject({ status: 'SHIPPED', tracking_no: 'CJ:1234567890' });

    const replay = await upload();
    expect(replay.statusCode).toBe(200);
    expect(JSON.parse(replay.payload)).toEqual(JSON.parse(first.payload));
    expect((await rowOf(seeded.itemIds[0])).xmin).toBe(appliedRow.xmin); // 재생은 행을 다시 쓰지 않는다

    const exported = await svc.http.inject({
      method: 'POST',
      url: '/v1/partner/merch-delivery-exports',
      headers: { ...headers(h), 'x-reauth-token': 'reauth-ok' },
      payload: JSON.stringify({ reason: '배송 준비', format: 'CSV', status: ['READY', 'SHIPPED'] }),
    });
    expect(exported.statusCode, exported.payload).toBe(200);
    expect(exported.headers['content-type']).toContain('text/csv');
    expect(exported.headers['content-disposition']).toContain('attachment');
    expect(exported.payload).toContain('김민수');
    expect(exported.payload).toContain(seeded.itemIds[0]);

    const noReauth = await svc.http.inject({
      method: 'POST',
      url: '/v1/partner/merch-delivery-exports',
      headers: headers(h),
      payload: JSON.stringify({ reason: '배송 준비', format: 'CSV' }),
    });
    expect(noReauth.statusCode).toBe(403);
  });
});
