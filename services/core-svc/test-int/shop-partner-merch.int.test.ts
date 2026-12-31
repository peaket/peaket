// 파트너 배송·반품 8경로의 실제 PostgreSQL 시험(SCR-023, FR-024·064, BAT-610 잔여).
// AppModule DB 조립(core_app·core_partner 로그인) + 실제 PostgreSQL 18. 주문·항목은 시험이 SQL로 심는다(팬 결제 흐름을 다시 밟지 않는다).
// 확인하는 것: xmin 판(If-Match)·행 잠금 전이·멱등 기록·송장 CSV·배송 명단 파일. 메모리 HTTP 시험과 같은 9가지를 DB에서 다시 본다.
import 'reflect-metadata';
import { createDatabase, createService, ensureOutboxPartitions, fakeClock, systemClock, type Database } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import { event as eventTable, place, production, promoter } from '../src/modules/catalog/adapters/db/schema.js';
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
const sentTracking: { text: string; values: unknown[] }[] = [];

beforeAll(async () => {
  pg = await startPostgres();
  await migrateCore(pg.url);
  admin = createDatabase({ url: pg.url, applicationName: 'core-svc-merch-partner-int', max: 4 });
  await ensureOutboxPartitions(admin, systemClock);
  await ensureOutboxPartitions(admin, clock); // 서비스가 쓰는 시각(NOW)의 날 파티션
  appDb = await loginFor(admin, pg, 'core_app_login', 'core_app', 8);
  // 다른 주문에 쓴 송장을 찾는 문장을 적어 둔다(ADR-0649 ③이 그대로 EXPLAIN한다)
  appDb.pool.on('connect', (client) => {
    const send = client.query.bind(client) as (...a: unknown[]) => unknown;
    // type-escape: pg의 query는 겹쳐 적은 꼴이 많아 감싼 함수의 타입을 맞출 수 없다(merch-settlement-chain과 같은 꼴) FEAT-docker-tests-commerce-2026-12-31
    (client as unknown as { query: unknown }).query = (...a: unknown[]) => {
      const first = a[0] as string | { text?: string; values?: unknown[] };
      const text = typeof first === 'string' ? first : (first.text ?? '');
      const values = typeof first === 'string' ? a[1] : (first.values ?? a[1]);
      if (text.includes('i.tracking_no = $')) sentTracking.push({ text, values: Array.isArray(values) ? values : [] });
      return send(...a);
    };
  });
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

  test('ADR-0649 ① 송장 하나를 주문의 상품 모두에 한 트랜잭션으로 쓰고, 다른 주문에 쓴 송장은 그 주문 번호와 함께 409다', async () => {
    const h = identity.partner(SELLER);
    const first = await seedDelivery(SELLER, [{}, {}]);
    const second = await seedDelivery(SELLER, [{}]);
    const number = `M261105${String(Date.now() % 1_000_000).padStart(6, '0')}`;
    await admin.pool.query(`update merch_order set order_number = $2, escrow_next_at = now() + interval '1 hour' where id = $1`, [first.orderId, number]);
    const list = await svc.http.inject({ method: 'GET', url: `/v1/partner/merch-order-items?orderNumber=${number}`, headers: h });
    const items = (JSON.parse(list.payload).items as { itemId: string; version: number }[]).map(({ itemId, version }) => ({ itemId, version }));
    expect(items.map((i) => i.itemId).sort()).toEqual([...first.itemIds].sort());
    const ship = (orderId: string, body: unknown) => svc.http.inject({ method: 'PUT', url: `/v1/partner/merch-orders/${orderId}/shipment`, headers: headers(h), payload: JSON.stringify(body) });

    const done = await ship(first.orderId, { carrier: 'CJ', trackingNo: '688000009001', items });
    expect(done.statusCode, done.payload).toBe(200);
    for (const id of first.itemIds) expect(await rowOf(id)).toMatchObject({ status: 'SHIPPED', tracking_no: 'CJ:688000009001' });
    expect((await admin.pool.query('select escrow_next_at from merch_order where id = $1', [first.orderId])).rows[0].escrow_next_at).toBeNull();

    // 답을 잃고 옛 판으로 다시 보내면 쓰지 않고 성공이다
    const written = await rowOf(first.itemIds[0]!);
    expect((await ship(first.orderId, { carrier: 'CJ', trackingNo: '688000009001', items })).statusCode).toBe(200);
    expect((await rowOf(first.itemIds[0]!)).xmin).toBe(written.xmin);
    expect((await ship(first.orderId, { carrier: 'CJ', trackingNo: '688000009002', items })).statusCode).toBe(412);

    const other = [{ itemId: second.itemIds[0]!, version: Number((await rowOf(second.itemIds[0]!)).xmin) }];
    const used = await ship(second.orderId, { carrier: 'CJ', trackingNo: '688000009001', items: other });
    expect(used.statusCode).toBe(409);
    expect(JSON.parse(used.payload)).toMatchObject({ usedByOrderNumber: number });
    expect((await ship(second.orderId, { carrier: 'CJ', trackingNo: '688000009001', items: other, sharedBox: true })).statusCode).toBe(200);
  });

  test('ADR-0649 ③ 다른 주문에 쓴 송장 찾기는 판매자의 송장이 많아도 송장 인덱스로 읽는다', async () => {
    const seller = randomUUID();
    await admin.db.insert(promoter).values({ id: seller, legalName: '(주)송장많음' });
    await admin.pool.query(
      `with o as (
         insert into merch_order (id, account_id, promoter_id, fulfillment, status, amount, stock_reserved_until, pg, pg_store, escrow, shipping_fee, ordered_at)
         select gen_random_uuid(), gen_random_uuid(), $1, 'DELIVERY', 'PAID', 10000, $2, 'SIMULATOR', 'ESCROW', true, 0, $2 from generate_series(1, 5000) returning id)
       insert into merch_order_item (id, order_id, promoter_id, product_id, product_name, quantity, unit_amount, commission_rate_bp, status, fulfillment, ticket_linked, option_snapshot, tracking_no, shipped_at)
       select gen_random_uuid(), o.id, $1, gen_random_uuid(), '응원봉', 1, 10000, 1000, 'SHIPPED', 'DELIVERY', false, '{"options":{},"name":"응원봉","type":"MERCH","schemaVersion":1}'::jsonb,
         'CJ:7' || lpad((row_number() over ())::text, 11, '0'), $2 from o`,
      [seller, new Date(NOW - 60_000)],
    );
    await admin.pool.query('analyze merch_order_item; analyze merch_order');
    const target = await seedDelivery(seller, [{}]);
    sentTracking.length = 0;
    const res = await svc.http.inject({
      method: 'PUT',
      url: `/v1/partner/merch-orders/${target.orderId}/shipment`,
      headers: headers(identity.partner(seller)),
      payload: JSON.stringify({ carrier: 'CJ', trackingNo: '700000000777', items: [{ itemId: target.itemIds[0], version: Number((await rowOf(target.itemIds[0]!)).xmin) }] }),
    });
    expect(res.statusCode, res.payload).toBe(409);
    // 서비스가 실제로 보낸 문장을 그대로 EXPLAIN한다
    const sent = [...sentTracking];
    expect(sent).toHaveLength(1);
    const plan = JSON.stringify((await admin.pool.query(`explain (format json) ${sent[0]!.text}`, sent[0]!.values)).rows);
    expect(plan).toContain('merch_order_item_tracking_idx');
    expect(plan).not.toContain('"Node Type":"Seq Scan"');
  });

  test('ADR-0649 ② 주문 번호 파일은 미리 보기가 행을 바꾸지 않고, 등록이 같은 답을 준다', async () => {
    const h = identity.partner(SELLER);
    const seeded = await seedDelivery(SELLER, [{}, {}]);
    const number = `M261104${String(Date.now() % 1_000_000).padStart(6, '0')}`;
    await admin.pool.query('update merch_order set order_number = $2 where id = $1', [seeded.orderId, number]);
    const send = async (path: string, extra: Record<string, string> = {}) => {
      const form = new FormData();
      form.append('file', new Blob([`orderNumber,carrier,trackingNo\n${number},CJ,688000009101\nM261104999999,CJ,688000009102\n`], { type: 'text/csv' }), 'shipments.csv');
      const req = new Request('http://local/upload', { method: 'POST', body: form });
      const res = await svc.http.inject({ method: 'POST', url: `/v1/partner/${path}`, headers: { ...h, ...extra, 'content-type': req.headers.get('content-type')! }, payload: Buffer.from(await req.arrayBuffer()) });
      expect(res.statusCode, res.payload).toBe(200);
      return JSON.parse(res.payload);
    };
    const answer = { totalRows: 2, appliedCount: 1, failedRows: [{ row: 3, orderNumber: 'M261104999999', reason: 'NOT_FOUND' }] };
    const before = await rowOf(seeded.itemIds[0]!);
    expect(await send('merch-shipment-import-previews')).toEqual(answer);
    expect(await rowOf(seeded.itemIds[0]!)).toEqual(before);
    expect(await send('merch-shipment-imports', { 'idempotency-key': randomUUID() })).toEqual(answer);
    for (const id of seeded.itemIds) expect(await rowOf(id)).toMatchObject({ status: 'SHIPPED', tracking_no: 'CJ:688000009101' });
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

  test('FR-064 J-T26 같은 시각의 주문이 1,000건을 넘어도 배송 명단에 모든 항목이 꼭 한 번씩 든다', async () => {
    const seller = randomUUID();
    await admin.db.insert(promoter).values({ id: seller, legalName: '(주)큰명단' });
    const total = 2_001; // 1,000건씩 세 쪽
    const orderedAt = new Date(NOW - 60_000);
    await admin.pool.query(
      `with o as (
         insert into merch_order (id, account_id, promoter_id, fulfillment, status, amount, stock_reserved_until, pg, pg_store, escrow, shipping_fee, recipient_name, recipient_phone, delivery_address, ordered_at)
         select gen_random_uuid(), gen_random_uuid(), $1, 'DELIVERY', 'PAID', 10000, $2, 'SIMULATOR', 'ESCROW', true, 0, '김민수', '010-1234-5678', '서울특별시 마포구 와우산로 1', $2
         from generate_series(1, $3::int) returning id)
       insert into merch_order_item (id, order_id, promoter_id, product_id, product_name, quantity, unit_amount, commission_rate_bp, status, fulfillment, ticket_linked, option_snapshot)
       select gen_random_uuid(), o.id, $1, gen_random_uuid(), '응원봉', 1, 10000, 1000, 'READY', 'DELIVERY', false, '{"options":{},"name":"응원봉","type":"MERCH","schemaVersion":1}'::jsonb from o`,
      [seller, orderedAt, total],
    );
    const res = await svc.http.inject({
      method: 'POST',
      url: '/v1/partner/merch-delivery-exports',
      headers: { ...headers(identity.partner(seller)), 'x-reauth-token': 'reauth-ok' },
      payload: JSON.stringify({ reason: '배송 준비', format: 'CSV' }),
    });
    expect(res.statusCode).toBe(200);
    const written = res.payload.trimEnd().split('\r\n').slice(1).map((line) => line.split(',').at(-1)!.replaceAll('"', ''));
    expect(written).toHaveLength(total);
    const stored = (await admin.pool.query<{ id: string }>('select id from merch_order_item where promoter_id = $1', [seller])).rows.map((r) => r.id);
    expect(written.sort()).toEqual(stored.sort());
  });

  // ADR-0531: 접속기록과 배송지를 한 트랜잭션으로 묶는 일은 실제 Outbox 표로만 볼 수 있다
  describe('주문별 배송지와 접속기록', () => {
    const deliveryOf = (h: Record<string, string>, orderId: string) => svc.http.inject({ method: 'GET', url: `/v1/partner/merch-orders/${orderId}/delivery`, headers: h });
    const accessesBy = async (h: Record<string, string>) =>
      (await admin.pool.query<{ payload: Buffer }>(`select payload from outbox where topic = 'audit.data-accessed' and msg_key = $1 order by seq`, [h['x-user-id']])).rows.map(
        (r) => JSON.parse(r.payload.toString('utf8')) as Record<string, unknown>,
      );

    test('FR-064 ⑥ 배송지를 주면 Outbox에 사건 하나가 남고, 남의 주문과 끝난 주문은 남지 않는다', async () => {
      const mine = await seedDelivery(SELLER, [{}, { status: 'DELIVERED', deliveredAt: new Date('2026-01-01T00:00:00Z') }]);
      const over = await seedDelivery(SELLER, [{ status: 'DELIVERED', deliveredAt: new Date('2026-01-01T00:00:00Z') }]);
      const theirs = await seedDelivery(OTHER);
      const h = identity.partner(SELLER, 'partner_member');

      const res = await deliveryOf(h, mine.orderId);
      expect(res.statusCode, res.payload).toBe(200);
      expect(JSON.parse(res.payload)).toEqual({ orderId: mine.orderId, recipientName: '김민수', recipientPhone: '010-1234-5678', address: '서울특별시 마포구 와우산로 1', retentionEndsAt: null });
      expect((await deliveryOf(h, theirs.orderId)).statusCode).toBe(404);
      expect((await deliveryOf(h, over.orderId)).statusCode).toBe(410);

      const events = await accessesBy(h);
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ action: 'VIEW_UNMASKED', targetKind: 'SHIPPING_LIST', orderId: mine.orderId, promoterId: SELLER, actorRole: 'partner_member', targetCount: 1 });
      expect(JSON.stringify(events)).not.toMatch(/김민수|010-1234-5678|와우산로/);
    });

    test('FR-064 ⑦ Outbox에 쓰지 못하면 배송지도 배송 명단도 주지 않는다', async () => {
      const mine = await seedDelivery(SELLER);
      const h = identity.partner(SELLER);
      await admin.pool.query('revoke insert on outbox from core_app');
      try {
        const view = await deliveryOf(h, mine.orderId);
        expect(view.statusCode).toBe(500);
        expect(view.payload).not.toMatch(/김민수|와우산로/);
        const file = await svc.http.inject({
          method: 'POST',
          url: '/v1/partner/merch-delivery-exports',
          headers: { ...headers(h), 'x-reauth-token': 'reauth-ok' },
          payload: JSON.stringify({ reason: '배송 준비' }),
        });
        expect(file.statusCode).toBe(500);
        expect(file.payload).not.toMatch(/김민수|와우산로/);
      } finally {
        await admin.pool.query('grant insert on outbox to core_app');
      }
      expect(await accessesBy(h)).toEqual([]);

      expect((await deliveryOf(h, mine.orderId)).statusCode).toBe(200);
      expect(await accessesBy(h)).toHaveLength(1);
    });
  });

  // 계획 FEAT-partner-merch-money-2026-12-23 MV-09(ADR-0525 결정 6). 옛 코드는 공연 ID를 회차 ID와 견줘 늘 0건이었다.
  // 주문에는 회차 ID만 있어 공연과 잇는 일은 실제 event 표로 본다. 메모리 저장소에는 그 표가 없다
  describe('MV-09 공연으로 거른 주문 현황', () => {
    /** 판매자 하나의 공연 둘과 주문. 공연 가에는 회차가 둘이다 */
    async function shows() {
      const seller = randomUUID();
      await admin.db.insert(promoter).values({ id: seller, legalName: '(주)공연별굿즈' });
      const venue = randomUUID();
      await admin.db.insert(place).values({ id: venue, name: '피켓홀', address: '서울 어딘가 1', region: '서울', createdBy: seller });
      const show = async () => {
        const id = randomUUID();
        await admin.db.insert(production).values({ id, promoterId: seller, placeId: venue, title: '겨울 공연', genre: '콘서트', saleReview: 'DRAFT' });
        return id;
      };
      const round = async (productionId: string) => {
        const id = randomUUID();
        await admin.db.insert(eventTable).values({ id, productionId, promoterId: seller, venueId: null, openAt: new Date('2027-01-01T00:00:00Z'), startsAt: new Date('2027-02-01T10:00:00Z'), endsAt: new Date('2027-02-01T12:00:00Z') });
        return id;
      };
      const [light, stick] = [randomUUID(), randomUUID()];
      const order = async (o: { fulfillment: 'DELIVERY' | 'PICKUP' | 'WALLET'; eventId: string | null; at: string; items: { productId: string; quantity: number; status?: string }[] }) => {
        const orderId = randomUUID();
        let slotId: string | null = null;
        if (o.fulfillment === 'PICKUP') {
          const productId = randomUUID();
          await admin.pool.query("insert into product (id, promoter_id, type, name, status, price, fulfillments, updated_at) values ($1, $2, 'MERCH', '자리', 'DRAFT', 10000, array['PICKUP'], now())", [productId, seller]);
          slotId = randomUUID();
          await admin.pool.query('insert into pickup_slot (id, product_id, event_id, starts_at, ends_at, ticket_holders_only) values ($1, $2, $3, $4, $5, false)', [slotId, productId, o.eventId, new Date(NOW), new Date(NOW + 3_600_000)]);
        }
        await admin.pool.query(
          `insert into merch_order (id, account_id, promoter_id, event_id, fulfillment, status, amount, stock_reserved_until, pg, pg_store, escrow, shipping_fee, pickup_slot_id, ordered_at)
           values ($1, $2, $3, $4, $5, 'PAID', 10000, now(), 'SIMULATOR', 'STANDARD', false, 0, $6, $7)`,
          [orderId, randomUUID(), seller, o.eventId, o.fulfillment, slotId, new Date(o.at)],
        );
        for (const i of o.items)
          await admin.pool.query(
            `insert into merch_order_item (id, order_id, promoter_id, event_id, product_id, product_name, quantity, unit_amount, commission_rate_bp, status, fulfillment, ticket_linked)
             values ($1, $2, $3, $4, $5, '굿즈', $6, 10000, 1000, $7, $8, $9)`,
            [randomUUID(), orderId, seller, o.eventId, i.productId, i.quantity, i.status ?? 'READY', o.fulfillment, o.fulfillment === 'WALLET'],
          );
      };
      const [a, b] = [await show(), await show()];
      const [a1, a2, b1] = [await round(a), await round(a), await round(b)];
      await order({ fulfillment: 'PICKUP', eventId: a1, at: '2026-11-01T01:00:00Z', items: [{ productId: light, quantity: 2 }, { productId: stick, quantity: 1, status: 'CANCELLED' }] });
      await order({ fulfillment: 'PICKUP', eventId: a2, at: '2026-11-02T01:00:00Z', items: [{ productId: light, quantity: 3 }] });
      await order({ fulfillment: 'PICKUP', eventId: b1, at: '2026-11-02T02:00:00Z', items: [{ productId: stick, quantity: 40 }] });
      await order({ fulfillment: 'DELIVERY', eventId: null, at: '2026-11-03T01:00:00Z', items: [{ productId: light, quantity: 500 }] });
      await order({ fulfillment: 'WALLET', eventId: a1, at: '2026-11-03T02:00:00Z', items: [{ productId: randomUUID(), quantity: 6000 }] });
      return { seller, a, b, a1, light, stick, order, h: identity.partner(seller) };
    }
    const stats = async (h: Record<string, string>, query = '') => {
      const res = await svc.http.inject({ method: 'GET', url: `/v1/partner/merch-order-stats?from=2026-11-01&to=2026-11-05${query}`, headers: h });
      expect(res.statusCode, res.payload).toBe(200);
      return JSON.parse(res.payload) as { totals: Record<string, number>; daily: { date: string; orderCount: number }[]; items: { productId: string; orderCount: number; quantity: number }[]; nextCursor: string | null };
    };
    const NONE = { totals: { orderCount: 0, quantity: 0, deliveryOrderCount: 0, pickupOrderCount: 0, cancelReturnCount: 0 }, daily: [], items: [], nextCursor: null };

    test('MV-09 ① 고른 공연의 모든 회차에 이어진 현장 수령 주문만, 합계·날짜별·상품별에서 같은 조건으로 센다', async () => {
      const s = await shows();
      const seen = await stats(s.h, `&linkedProductionId=${s.a.toUpperCase()}`);
      expect(seen.totals).toEqual({ orderCount: 2, quantity: 5, deliveryOrderCount: 0, pickupOrderCount: 2, cancelReturnCount: 1 });
      expect(seen.daily).toEqual([{ date: '2026-11-01', orderCount: 1 }, { date: '2026-11-02', orderCount: 1 }]);
      expect(seen.items.map((i) => [i.productId, i.orderCount, i.quantity])).toEqual([[s.light, 2, 5], [s.stick, 1, 0]]);
      const first = await stats(s.h, `&linkedProductionId=${s.a}&limit=1`);
      const next = await stats(s.h, `&linkedProductionId=${s.a}&limit=1&cursor=${encodeURIComponent(first.nextCursor!)}`);
      expect([next.items.map((i) => i.productId), next.totals]).toEqual([[s.stick], seen.totals]);
      // 거르지 않은 값은 지금과 같다
      expect((await stats(s.h)).totals).toEqual({ orderCount: 4, quantity: 545, deliveryOrderCount: 1, pickupOrderCount: 3, cancelReturnCount: 1 });
    });

    test('[ASVS v5.0.0-8.2.2] MV-09 ② 남의 공연, 없는 공연, 회차 ID는 모두 같은 0건이다', async () => {
      const [mine, other] = [await shows(), await shows()];
      // 남의 공연에서 내 굿즈를 나눠 준 주문이 있어도 그 공연으로는 거르지 못한다
      await mine.order({ fulfillment: 'PICKUP', eventId: other.a1, at: '2026-11-04T01:00:00Z', items: [{ productId: mine.light, quantity: 1 }] });
      for (const id of [other.a, randomUUID(), mine.a1]) expect(await stats(mine.h, `&linkedProductionId=${id}`)).toEqual(NONE);
    });
  });
});
