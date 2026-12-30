// 파트너 굿즈 주문 현황·배송·반품·현장 수령·송장 묶음·배송 명단 HTTP 시험(SCR-023, FR-024·064, BAT-610 잔여).
// ① 통계 ② 목록·필터·커서 ③ 송장 등록→배송 중 ④ 도착 확인·거절 ⑤ 픽업 ⑥ 가져오기·내보내기 형식
// ⑩ 주문별 배송지 보기 ⑪ 접속기록(ADR-0531)
// ⑦ 다른 테넌트 404 ⑧ 잘못된 전이 409 ⑨ 같은 멱등 키의 반복 요청은 한 번만 반영한다.
import 'reflect-metadata';
import { createService, fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MEMORY_MERCH_VOUCHER_KEY, MemoryMerchPartnerStore, MemoryProductStore, MemoryShopOrderStore, merchVoucherToken, type ShopOrder, type ShopOrderItem } from '../src/modules/shop/index.js';
import { FakeIdentity, NOW_MS, quiet } from './support.js';

const productStore = new MemoryProductStore();
const orders = new MemoryShopOrderStore(productStore);
const partnerStore = new MemoryMerchPartnerStore(orders);
const identity = new FakeIdentity();
const reauth = { verify: async (token: string | undefined) => token === 'reauth-ok' };
let svc: Awaited<ReturnType<typeof createService>>;

beforeAll(async () => {
  svc = await createService({
    name: 'core-svc',
    module: AppModule.register({
      memory: true,
      shop: { store: productStore, orders, merchPartner: partnerStore, exportReauth: reauth, voucherKey: MEMORY_MERCH_VOUCHER_KEY },
    }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW_MS }),
    logDestination: quiet(),
    adminAuthz: identity,
  });
});
afterAll(async () => {
  await svc?.close();
});

/** 시험마다 다른 테넌트를 써서 다른 시험의 주문이 집계에 섞이지 않게 한다 */
function tenant() {
  const id = randomUUID();
  return { id, h: identity.partner(id), member: identity.partner(id, 'partner_member') };
}

const headers = (h: Record<string, string>, extra: Record<string, string> = {}) => ({ ...h, 'content-type': 'application/json', ...extra });

interface SeedItem extends Partial<ShopOrderItem> {}
function seed(over: Partial<ShopOrder> = {}, items: SeedItem[] = [{}]) {
  const orderId = over.orderId ?? randomUUID();
  const promoterId = over.promoterId ?? randomUUID();
  const fulfillment = over.fulfillment ?? 'DELIVERY';
  const orderedAt = over.orderedAt ?? new Date(NOW_MS);
  const order: ShopOrder = {
    orderId,
    orderNumber: 'M261119000005',
    accountId: randomUUID(),
    promoterId,
    eventId: null,
    fulfillment,
    status: 'PAID',
    amount: 0,
    shippingFee: 0,
    pgStore: fulfillment === 'DELIVERY' ? 'ESCROW' : 'STANDARD',
    pg: 'SIMULATOR',
    paymentId: null,
    stockReservedUntil: new Date(0),
    consentVersion: null,
    recipientName: fulfillment === 'DELIVERY' ? '김민수' : null,
    recipientPhone: fulfillment === 'DELIVERY' ? '010-1234-5678' : null,
    deliveryAddress: fulfillment === 'DELIVERY' ? '서울특별시 마포구 와우산로 1' : null,
    pickupSlotId: null,
    escrow: fulfillment === 'DELIVERY',
    orderedAt,
    paidAt: orderedAt,
    purchaseConfirmedAt: null,
    ...over,
  };
  orders.orders.set(orderId, order);
  const rows = items.map((it) => ({
    itemId: randomUUID(),
    orderId,
    promoterId,
    eventId: null,
    productId: randomUUID(),
    productName: '응원봉',
    quantity: 1,
    unitAmount: 10000,
    commissionRateBp: 1000,
    status: 'READY' as const,
    fulfillment,
    ticketLinked: false,
    limited: false,
    optionSnapshot: { options: { 색상: '인디고' }, name: '응원봉', type: 'MERCH', schemaVersion: 1 },
    linkedTicketId: null,
    cancelReason: null,
    refundedAmount: 0,
    pickedUpAt: null,
    eventEndsAt: null,
    trackingNo: null,
    shippedAt: null,
    deliveredAt: null,
    returnReason: null,
    returnTrackingNo: null,
    returnReceivedAt: null,
    ...it,
  }));
  for (const r of rows) orders.items.set(r.itemId, r);
  return { order, items: rows };
}

const idem = () => randomUUID();
const statsOf = (t: ReturnType<typeof tenant>, qs: string) => svc.http.inject({ method: 'GET', url: `/v1/partner/merch-order-stats${qs}`, headers: t.h });
const itemsOf = (t: ReturnType<typeof tenant>, qs = '') => svc.http.inject({ method: 'GET', url: `/v1/partner/merch-order-items${qs}`, headers: t.h });

describe('SCR-023 파트너 굿즈 주문', () => {
  test('[ASVS v5.0.0-8.2.1] P-T61 ADR-0674 [보낼 수 없음]은 파트너 관리자만 하고, 남의 주문은 404, 보낸 상품은 409다', async () => {
    const t = tenant();
    const { order, items } = seed({ promoterId: t.id, amount: 13000, shippingFee: 3000, escrow: false, pgStore: 'STANDARD', paymentId: randomUUID() });
    const cancel = (h: Record<string, string>, orderId = order.orderId) => svc.http.inject({ method: 'POST', url: `/v1/partner/merch-orders/${orderId}/cancellations`, headers: headers(h), payload: '{}' });
    expect((await cancel(t.member)).statusCode).toBe(403);
    expect((await cancel(tenant().h)).statusCode).toBe(404);
    expect(orders.items.get(items[0]!.itemId)!.status).toBe('READY');

    const done = await cancel(t.h);
    expect(done.statusCode, done.payload).toBe(200);
    expect(JSON.parse(done.payload)).toMatchObject({ itemIds: [items[0]!.itemId], refundAmount: 13000 });
    // 다시 눌러도 두 번 환급하지 않는다
    expect(JSON.parse((await cancel(t.h)).payload)).toMatchObject({ itemIds: [items[0]!.itemId], refundAmount: 0 });

    const shipped = seed({ promoterId: t.id }, [{ status: 'SHIPPED' }]);
    expect((await cancel(t.h, shipped.order.orderId)).statusCode).toBe(409);
  });

  test('① 통계는 기간·상품·수령 방식별 주문 수·수량·취소·반품을 개인정보 없이 센다', async () => {
    const t = tenant();
    const p1 = randomUUID();
    const p2 = randomUUID();
    seed(
      { promoterId: t.id, fulfillment: 'DELIVERY', orderedAt: new Date('2026-11-04T12:00:00Z') },
      [
        { productId: p1, productName: '응원봉', quantity: 2 },
        { productId: p2, productName: '키링', quantity: 5, status: 'CANCELLED' },
      ],
    );
    seed({ promoterId: t.id, fulfillment: 'PICKUP', orderedAt: new Date('2026-11-05T01:00:00Z') }, [{ productId: p1, productName: '응원봉', quantity: 3 }]);
    seed({ promoterId: t.id, fulfillment: 'DELIVERY', orderedAt: new Date('2026-10-01T00:00:00Z') }, [{ productId: p1, productName: '응원봉', quantity: 9 }]);
    seed({ promoterId: t.id, fulfillment: 'WALLET' }, [{ productId: p1, productName: '응원봉', quantity: 7, ticketLinked: true }]);

    const res = await statsOf(t, '?from=2026-11-01&to=2026-11-05');
    expect(res.statusCode).toBe(200);
    const page = JSON.parse(res.payload);
    expect(page.totals).toEqual({ orderCount: 2, quantity: 5, deliveryOrderCount: 1, pickupOrderCount: 1, cancelReturnCount: 1 });
    expect(page.daily).toEqual([
      { date: '2026-11-04', orderCount: 1 },
      { date: '2026-11-05', orderCount: 1 },
    ]);
    expect(page.items).toHaveLength(2);
    expect(page.items[0]).toMatchObject({ productId: p1, orderCount: 2, quantity: 5, deliveryQuantity: 2, pickupQuantity: 3, cancelCount: 0, returnCount: 0 });
    expect(page.items[1]).toMatchObject({ productId: p2, orderCount: 1, quantity: 0, cancelCount: 1 });
    expect(JSON.stringify(page)).not.toContain('김민수');
    expect(JSON.stringify(page)).not.toContain('010-1234-5678');

    const paged = JSON.parse((await statsOf(t, '?from=2026-11-01&to=2026-11-05&limit=1')).payload);
    expect(paged.items).toHaveLength(1);
    expect(paged.nextCursor).toEqual(expect.any(String));
    const next = JSON.parse((await statsOf(t, `?from=2026-11-01&to=2026-11-05&limit=1&cursor=${encodeURIComponent(paged.nextCursor)}`)).payload);
    expect(next.items[0].productId).toBe(p2);
  });

  test('① 기간이 뒤집히거나 92일을 넘으면 400이고, 없으면 최근 30일이다', async () => {
    const t = tenant();
    expect((await statsOf(t, '?from=2026-11-05&to=2026-11-01')).statusCode).toBe(400);
    expect((await statsOf(t, '?from=2026-07-01&to=2026-11-05')).statusCode).toBe(400);
    const res = await statsOf(t, '');
    expect(res.statusCode).toBe(200);
  });

  test('② 목록은 커서 페이지·상태·수령 방식·상품·기간으로 거르고 받는 분은 가린 값만 준다', async () => {
    const t = tenant();
    const p1 = randomUUID();
    const p2 = randomUUID();
    const a = seed({ promoterId: t.id, fulfillment: 'DELIVERY', orderedAt: new Date('2026-11-04T01:00:00Z') }, [{ productId: p1, quantity: 2 }]);
    seed({ promoterId: t.id, fulfillment: 'DELIVERY', orderedAt: new Date('2026-11-03T01:00:00Z') }, [{ productId: p2, quantity: 1 }]);
    seed({ promoterId: t.id, fulfillment: 'PICKUP', orderedAt: new Date('2026-11-02T01:00:00Z') }, [{ productId: p1, quantity: 3 }]);

    const first = JSON.parse((await itemsOf(t, '?limit=2')).payload);
    expect(first.items).toHaveLength(2);
    expect(first.nextCursor).toEqual(expect.any(String));
    const second = JSON.parse((await itemsOf(t, `?limit=2&cursor=${encodeURIComponent(first.nextCursor)}`)).payload);
    expect(second.items).toHaveLength(1);
    const seenIds = [...first.items, ...second.items].map((x: { itemId: string }) => x.itemId);
    expect(new Set(seenIds).size).toBe(seenIds.length);

    const row = first.items.find((x: { itemId: string }) => x.itemId === a.items[0]!.itemId);
    expect(row).toMatchObject({
      version: 1,
      status: 'READY',
      fulfillment: 'DELIVERY',
      recipient: { nameMasked: '김*수', phoneMasked: '010-****-5678' },
      optionSummary: '색상: 인디고',
      orderNumber: 'M261119000005',
    });
    expect(row).not.toHaveProperty('address');
    expect(row).not.toHaveProperty('recipientName');

    expect(JSON.parse((await itemsOf(t, `?fulfillment=PICKUP`)).payload).items).toHaveLength(1);
    expect(JSON.parse((await itemsOf(t, `?productId=${p1}`)).payload).items).toHaveLength(2);
    const readyRes = await itemsOf(t, `?status=READY`);
    expect(readyRes.statusCode, readyRes.payload).toBe(200);
    expect(JSON.parse(readyRes.payload).items).toHaveLength(3);
    expect(JSON.parse((await itemsOf(t, `?status=READY,SHIPPED`)).payload).items).toHaveLength(3); // 쉼표로 여러 상태
    expect(JSON.parse((await itemsOf(t, `?status=SHIPPED`)).payload).items).toHaveLength(0);
    expect(JSON.parse((await itemsOf(t, `?from=2026-11-04&to=2026-11-04`)).payload).items).toHaveLength(1);

    // 배송 완료 뒤 3개월이 지나면 받는 분은 null이다(POL-023)
    seed(
      { promoterId: t.id, fulfillment: 'DELIVERY', orderedAt: new Date('2026-06-01T00:00:00Z') },
      [{ productId: p1, status: 'DELIVERED', deliveredAt: new Date('2026-06-02T00:00:00Z') }],
    );
    const old = JSON.parse((await itemsOf(t, `?productId=${p1}&from=2026-06-01&to=2026-06-01`)).payload).items[0];
    expect(old.recipient).toBeNull();

    // 저장된 번호가 없는 옛 주문은 옛 번호를 보인다(ADR-0396 결정 3·4)
    const legacy = seed({ orderId: '0194f065-abcd-7000-8000-0000000000e1', orderNumber: '', promoterId: t.id, orderedAt: new Date('2026-05-01T00:00:00Z') });
    const legacyRow = JSON.parse((await itemsOf(t, '?from=2026-05-01&to=2026-05-01')).payload).items[0];
    expect(legacyRow).toMatchObject({ orderId: legacy.order.orderId, orderNumber: 'M0194F065ABCD' });
  });

  test('③ 송장 등록은 READY→SHIPPED이고 다시 보내 고칠 수 있다(ETag). 판이 다르면 412, 없으면 428', async () => {
    const t = tenant();
    const other = tenant();
    const s = seed({ promoterId: t.id, fulfillment: 'DELIVERY' }, [{ productName: '응원봉' }]);
    const itemId = s.items[0]!.itemId;
    const put = (ifMatch: string | undefined, carrier = 'CJ', trackingNo = '1234567890', tenantHeader = t.h) =>
      svc.http.inject({
        method: 'PUT',
        url: `/v1/partner/merch-order-items/${itemId}/shipment`,
        headers: headers(tenantHeader, ifMatch === undefined ? {} : { 'if-match': ifMatch }),
        payload: JSON.stringify({ carrier, trackingNo }),
      });

    expect((await put(undefined)).statusCode).toBe(428);
    expect((await put('"9"')).statusCode).toBe(412);
    const first = await put('"1"');
    expect(first.statusCode).toBe(200);
    expect(first.headers.etag).toBe('"2"');
    expect(JSON.parse(first.payload)).toMatchObject({ itemId, version: 2, status: 'SHIPPED', trackingCarrier: 'CJ', trackingNo: '1234567890' });

    const fixed = await put('"2"', 'HANJIN', '99999999');
    expect(fixed.statusCode).toBe(200);
    expect(fixed.headers.etag).toBe('"3"');
    expect(JSON.parse(fixed.payload)).toMatchObject({ version: 3, status: 'SHIPPED', trackingCarrier: 'HANJIN', trackingNo: '99999999' });

    expect((await put('"1"')).statusCode).toBe(412);
    expect((await put('"3"', 'CJ', '12345678', other.h)).statusCode).toBe(404);
    expect((await put('"3"', 'cj', '1234567890')).statusCode).toBe(400); // 택배사 코드 소문자는 계약 위반

    const pickup = seed({ promoterId: t.id, fulfillment: 'PICKUP' }, [{}]);
    const wrong = await svc.http.inject({
      method: 'PUT',
      url: `/v1/partner/merch-order-items/${pickup.items[0]!.itemId}/shipment`,
      headers: headers(t.h, { 'if-match': '"1"' }),
      payload: JSON.stringify({ carrier: 'CJ', trackingNo: '1234567890' }),
    });
    expect(wrong.statusCode).toBe(409);
    expect(JSON.parse(wrong.payload).type).toContain('merch-item-state-conflict');
  });

  test('④ 도착 확인·거절은 반품 요청·도착 확인 상태에서만 되고, 부가 상품은 CS 몫이라 409다', async () => {
    const t = tenant();
    const other = tenant();
    const target = seed({ promoterId: t.id, fulfillment: 'DELIVERY' }, [{ status: 'RETURN_REQUESTED', returnRequestedAt: new Date(NOW_MS) }]);
    const confirm = (itemId: string, h = t.h, key = idem()) =>
      svc.http.inject({ method: 'POST', url: `/v1/partner/merch-order-items/${itemId}/arrival-confirmation`, headers: headers(h, { 'idempotency-key': key }) });

    const confirmed = await confirm(target.items[0]!.itemId);
    expect(confirmed.statusCode).toBe(200);
    expect(JSON.parse(confirmed.payload)).toMatchObject({ status: 'RETURN_RECEIVED', version: 2, returnReceivedAt: expect.any(String) });

    const rejectBody = { reasonCode: 'DAMAGED_BY_BUYER', evidence: '포장을 뜯고 사용한 흔적이 있습니다' };
    const rejected = await svc.http.inject({
      method: 'POST',
      url: `/v1/partner/merch-order-items/${target.items[0]!.itemId}/arrival-rejection`,
      headers: headers(t.h, { 'idempotency-key': idem() }),
      payload: JSON.stringify(rejectBody),
    });
    expect(rejected.statusCode).toBe(200);
    expect(JSON.parse(rejected.payload)).toMatchObject({ status: 'DISPUTED', version: 3 });

    // 현장 수령 반품도 도착 확인을 받는다(계약의 409는 상태·부가 상품만 본다)
    const pickupReturn = seed({ promoterId: t.id, fulfillment: 'PICKUP' }, [{ status: 'RETURN_REQUESTED' }]);
    expect((await confirm(pickupReturn.items[0]!.itemId)).statusCode).toBe(200);

    const ready = seed({ promoterId: t.id, fulfillment: 'DELIVERY' }, [{ status: 'READY' }]);
    expect((await confirm(ready.items[0]!.itemId)).statusCode).toBe(409);

    const addon = seed({ promoterId: t.id, fulfillment: 'DELIVERY' }, [{ status: 'RETURN_REQUESTED', ticketLinked: true }]);
    expect((await confirm(addon.items[0]!.itemId)).statusCode).toBe(409);

    const foreign = seed({ promoterId: other.id, fulfillment: 'DELIVERY' }, [{ status: 'RETURN_REQUESTED' }]);
    expect((await confirm(foreign.items[0]!.itemId)).statusCode).toBe(404);
    const foreignReject = await svc.http.inject({
      method: 'POST',
      url: `/v1/partner/merch-order-items/${foreign.items[0]!.itemId}/arrival-rejection`,
      headers: headers(t.h, { 'idempotency-key': idem() }),
      payload: JSON.stringify(rejectBody),
    });
    expect(foreignReject.statusCode).toBe(404);

    expect(
      (
        await svc.http.inject({
          method: 'POST',
          url: `/v1/partner/merch-order-items/${ready.items[0]!.itemId}/arrival-confirmation`,
          headers: headers(t.h),
        })
      ).statusCode,
    ).toBe(400); // Idempotency-Key 없음
  });

  test('⑤ 현장 수령은 교환권 하나로 그 주문의 READY 항목을 모두 PICKED_UP으로 바꾼다', async () => {
    const t = tenant();
    const other = tenant();
    const s = seed({ promoterId: t.id, fulfillment: 'PICKUP' }, [{ productName: '응원봉', quantity: 2 }, { productName: '키링', quantity: 1 }]);
    const token = merchVoucherToken(s.order.orderId, MEMORY_MERCH_VOUCHER_KEY);
    const key = idem();
    const pickup = (voucherToken: string, h = t.h, idemKey = key) =>
      svc.http.inject({
        method: 'POST',
        url: '/v1/partner/merch-pickups',
        headers: headers(h, { 'idempotency-key': idemKey }),
        payload: JSON.stringify({ voucherToken }),
      });

    const first = await pickup(token);
    expect(first.statusCode).toBe(200);
    const body = JSON.parse(first.payload);
    expect(body).toMatchObject({ orderId: s.order.orderId, pickedUpAt: expect.any(String) });
    expect(body.items).toHaveLength(2);
    expect(body.items.every((x: { status: string }) => x.status === 'PICKED_UP')).toBe(true);
    expect(JSON.stringify(body)).not.toContain('김민수');
    expect(s.items.every((x) => x.status === 'PICKED_UP' && x.pickedUpAt !== null)).toBe(true);

    // 같은 키 반복: 같은 응답이고 항목은 다시 쓰지 않는다
    const before = s.items.map((x) => x.pickedUpAt!.toISOString());
    const replay = await pickup(token);
    expect(replay.statusCode).toBe(200);
    expect(JSON.parse(replay.payload)).toEqual(body);
    expect(s.items.map((x) => x.pickedUpAt!.toISOString())).toEqual(before);

    expect((await pickup(token, t.h, idem())).statusCode).toBe(409); // 새 키 = 이미 수령
    expect((await pickup('v1.위조.값', t.h, idem())).statusCode).toBe(404);
    const foreign = seed({ promoterId: other.id, fulfillment: 'PICKUP' }, [{}]);
    expect((await pickup(merchVoucherToken(foreign.order.orderId, MEMORY_MERCH_VOUCHER_KEY), t.h, idem())).statusCode).toBe(404);
    const delivery = seed({ promoterId: t.id, fulfillment: 'DELIVERY' }, [{}]);
    expect((await pickup(merchVoucherToken(delivery.order.orderId, MEMORY_MERCH_VOUCHER_KEY), t.h, idem())).statusCode).toBe(404);
  });

  test('⑥ 송장 CSV 묶음은 행별 결과를 주고, 같은 키·같은 파일은 다시 반영하지 않는다', async () => {
    const t = tenant();
    const s = seed({ promoterId: t.id, fulfillment: 'DELIVERY' }, [{}, {}, {}]);
    const [ok, badCarrier, badId] = s.items;
    const csv = [
      'itemId,carrier,trackingNo',
      `${ok!.itemId},CJ,1234567890`,
      `${badCarrier!.itemId},cj,1234567890`,
      `not-a-uuid,POST,12345678`,
      `${ok!.itemId},HANJIN,99999999`,
    ].join('\r\n');
    const key = idem();
    const upload = async (idemKey = key) => {
      const fd = new FormData();
      fd.append('file', new Blob([csv], { type: 'text/csv' }), 'shipments.csv');
      const req = new Request('http://local/upload', { method: 'POST', body: fd });
      const payload = Buffer.from(await req.arrayBuffer());
      return svc.http.inject({
        method: 'POST',
        url: '/v1/partner/merch-shipment-imports',
        headers: { ...t.h, 'content-type': req.headers.get('content-type')!, 'idempotency-key': idemKey },
        payload,
      });
    };

    const first = await upload();
    expect(first.statusCode).toBe(200);
    const result = JSON.parse(first.payload);
    expect(result).toEqual({
      totalRows: 4,
      appliedCount: 1,
      failedRows: [
        { row: 3, itemId: badCarrier!.itemId, reason: 'INVALID_FORMAT' },
        { row: 4, itemId: null, reason: 'INVALID_FORMAT' },
        { row: 5, itemId: ok!.itemId, reason: 'DUPLICATE_IN_FILE' },
      ],
    });
    expect(ok).toMatchObject({ status: 'SHIPPED', trackingNo: 'CJ:1234567890', version: 2 });
    expect(badId!.status).toBe('READY');

    const version = ok!.version;
    const replay = await upload();
    expect(replay.statusCode).toBe(200);
    expect(JSON.parse(replay.payload)).toEqual(result);
    expect(ok!.version).toBe(version);

    // 같은 키에 다른 파일이면 422 idempotency-key-reused(지문이 파일 바이트를 포함한다)
    const different = new FormData();
    different.append('file', new Blob(['itemId,carrier,trackingNo\n'], { type: 'text/csv' }), 'other.csv');
    const dreq = new Request('http://local/upload', { method: 'POST', body: different });
    const reused = await svc.http.inject({
      method: 'POST',
      url: '/v1/partner/merch-shipment-imports',
      headers: { ...t.h, 'content-type': dreq.headers.get('content-type')!, 'idempotency-key': key },
      payload: Buffer.from(await dreq.arrayBuffer()),
    });
    expect(reused.statusCode).toBe(422);
    expect(JSON.parse(reused.payload).type).toContain('idempotency-key-reused');

    const badHeader = new FormData();
    badHeader.append('file', new Blob(['item,carrier,trackingNo\n'], { type: 'text/csv' }), 'bad.csv');
    const req = new Request('http://local/upload', { method: 'POST', body: badHeader });
    const broken = await svc.http.inject({
      method: 'POST',
      url: '/v1/partner/merch-shipment-imports',
      headers: { ...t.h, 'content-type': req.headers.get('content-type')!, 'idempotency-key': idem() },
      payload: Buffer.from(await req.arrayBuffer()),
    });
    expect(broken.statusCode).toBe(422);
    expect(JSON.parse(broken.payload).detail).toContain('머리 줄');
  });

  test('⑥ 배송 명단은 재인증·관리자만 받고, CSV·XLSX·PDF와 수식 주입 방지를 지킨다', async () => {
    const t = tenant();
    const s = seed(
      { promoterId: t.id, fulfillment: 'DELIVERY', deliveryAddress: '=HYPERLINK("http://evil")' },
      [{ productName: '응원봉' }],
    );
    seed({ promoterId: t.id, fulfillment: 'DELIVERY' }, [{ status: 'DELIVERED', deliveredAt: new Date('2026-05-01T00:00:00Z') }]);

    const exportWith = (format: string, h = t.h, token: string | null = 'reauth-ok') =>
      svc.http.inject({
        method: 'POST',
        url: '/v1/partner/merch-delivery-exports',
        headers: { ...headers(h), ...(token === null ? {} : { 'x-reauth-token': token }) },
        payload: JSON.stringify({ reason: '배송 준비', format }),
      });

    const noToken = await exportWith('CSV', t.h, null);
    expect(noToken.statusCode).toBe(403);
    expect(JSON.parse(noToken.payload).type).toContain('reauth-required');
    expect((await exportWith('CSV', t.member)).statusCode).toBe(403); // 파트너 관리자만

    const csv = await exportWith('CSV');
    expect(csv.statusCode).toBe(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.headers['content-disposition']).toContain('attachment');
    const text = csv.payload;
    expect(text.charCodeAt(0)).toBe(0xfeff);
    expect(text).toContain('김민수');
    expect(text).toContain('010-1234-5678');
    expect(text).toContain(s.items[0]!.itemId);
    expect(text).toContain('"M261119000005"');
    expect(text).not.toContain(s.order.orderId);
    expect(text).toContain(`'=HYPERLINK(""http://evil"")`);
    // 머리 줄 + 살아 있는 한 건만 온다(배송 완료 뒤 3개월이 지난 두 번째 건은 빠진다)
    expect(text.replace(/^\uFEFF/, '').trimEnd().split('\r\n')).toHaveLength(2);

    const xlsx = await exportWith('XLSX');
    expect(xlsx.statusCode).toBe(200);
    expect(xlsx.headers['content-type']).toContain('spreadsheetml');
    expect(Buffer.from(xlsx.rawPayload).subarray(0, 2).toString('latin1')).toBe('PK');

    const pdf = await exportWith('PDF');
    expect(pdf.statusCode).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(Buffer.from(pdf.rawPayload).subarray(0, 4).toString('latin1')).toBe('%PDF');
  });

  test('⑥ 배송 명단은 1,000건씩 끝까지 읽어 빠짐없이 싣고, 접속기록의 건수와 같다', async () => {
    const t = tenant();
    const items = seed({ promoterId: t.id, fulfillment: 'DELIVERY' }, Array.from({ length: 2_001 }, () => ({}))).items;
    const res = await svc.http.inject({
      method: 'POST',
      url: '/v1/partner/merch-delivery-exports',
      headers: headers(t.h, { 'x-reauth-token': 'reauth-ok' }),
      payload: JSON.stringify({ reason: '배송 준비', format: 'CSV' }),
    });
    expect(res.statusCode, res.payload.slice(0, 300)).toBe(200);
    expect(Number(res.headers['content-length'])).toBe(res.rawPayload.length);
    const lines = res.payload.trimEnd().split('\r\n').slice(1);
    expect(lines).toHaveLength(2_001);
    expect(new Set(lines.map((l) => l.split(',').at(-1)))).toEqual(new Set(items.map((i) => `"${i.itemId}"`)));
    expect(partnerStore.accesses.filter((e) => e.promoterId === t.id)).toEqual([expect.objectContaining({ targetCount: 2_001 })]);
  });

  const deliveryOf = (h: Record<string, string>, orderId: string) => svc.http.inject({ method: 'GET', url: `/v1/partner/merch-orders/${orderId}/delivery`, headers: h });
  const accessesOf = (t: ReturnType<typeof tenant>) => partnerStore.accesses.filter((e) => e.promoterId === t.id);

  test('⑩ 배송지는 관리자와 실무자가 보고, 볼 때마다 누가 어느 주문을 봤는지 남는다(FR-064, POL-023)', async () => {
    const t = tenant();
    const s = seed({ promoterId: t.id, deliveryAddress: '04524 서울특별시 중구 세종대로 110 3층' });

    const res = await deliveryOf({ ...t.member, 'x-forwarded-for': '203.0.113.7' }, s.order.orderId.toUpperCase());
    expect(res.statusCode, res.payload).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(JSON.parse(res.payload)).toEqual({
      orderId: s.order.orderId,
      recipientName: '김민수',
      recipientPhone: '010-1234-5678',
      address: '04524 서울특별시 중구 세종대로 110 3층',
      retentionEndsAt: null,
    });
    expect((await deliveryOf(t.h, s.order.orderId)).statusCode).toBe(200);

    const [byMember, byAdmin, ...rest] = accessesOf(t);
    expect(rest).toEqual([]);
    expect(byMember).toEqual({
      eventKey: expect.stringMatching(/^[0-9a-f-]{36}$/),
      sourceService: 'core-svc',
      actorAccountId: t.member['x-user-id'],
      actorRole: 'partner_member',
      action: 'VIEW_UNMASKED',
      targetKind: 'SHIPPING_LIST',
      promoterId: t.id,
      orderId: s.order.orderId,
      targetCount: 1,
      sourceIp: '203.0.113.7',
      occurredAt: new Date(NOW_MS).toISOString(),
    });
    expect(byAdmin).toMatchObject({ actorAccountId: t.h['x-user-id'], actorRole: 'partner_admin' });
    expect(byAdmin!.eventKey).not.toBe(byMember!.eventKey);
  });

  test('[ASVS v5.0.0-8.2.2] ⑩ AZ-T2 남의 주문, 없는 주문, 볼 배송지가 없는 주문은 똑같은 404이고 기록하지 않는다', async () => {
    const t = tenant();
    const other = tenant();
    const cases: [string, string][] = [
      ['남의 주문', seed({ promoterId: other.id }).order.orderId],
      ['없는 주문', randomUUID()],
      ['현장 수령', seed({ promoterId: t.id, fulfillment: 'PICKUP' }).order.orderId],
      ['입금 전', seed({ promoterId: t.id, status: 'AWAITING_DEPOSIT' }).order.orderId],
      ['보내기 전에 모두 취소', seed({ promoterId: t.id }, [{ status: 'CANCELLED' }]).order.orderId],
      ['주소가 남아 있지 않음', seed({ promoterId: t.id, recipientName: null, recipientPhone: null, deliveryAddress: null }).order.orderId],
    ];
    // 요청마다 다른 추적 번호와 경로는 뺀다
    const problemOf = (payload: string) => {
      const { type, title, status, detail } = JSON.parse(payload) as Record<string, unknown>;
      return { type, title, status, detail };
    };
    const missing = problemOf((await deliveryOf(t.h, randomUUID())).payload);
    expect(missing.type).toContain('not-found');
    for (const [what, orderId] of cases) {
      const res = await deliveryOf(t.h, orderId);
      expect(res.statusCode, what).toBe(404);
      expect(problemOf(res.payload), what).toEqual(missing);
      expect(res.payload, what).not.toContain('김민수');
    }
    expect(accessesOf(t)).toEqual([]);
    expect(accessesOf(other)).toEqual([]);
  });

  test('⑩ 볼 수 있는 기간이 끝나면 410이고 기록하지 않는다(POL-023)', async () => {
    const t = tenant();
    const over = seed({ promoterId: t.id }, [{ status: 'DELIVERED', deliveredAt: new Date('2026-08-01T00:00:00Z') }]);
    const res = await deliveryOf(t.h, over.order.orderId);
    expect(res.statusCode).toBe(410);
    expect(JSON.parse(res.payload).type).toContain('retention-ended');
    expect(res.payload).not.toContain('김민수');
    expect(accessesOf(t)).toEqual([]);

    const open = seed({ promoterId: t.id }, [{ status: 'DELIVERED', deliveredAt: new Date('2026-09-01T00:00:00Z') }]);
    expect(JSON.parse((await deliveryOf(t.h, open.order.orderId)).payload).retentionEndsAt).toBe('2026-11-30T15:00:00.000Z');
  });

  test('⑪ 접속기록을 남기지 못하면 배송지도 배송 명단도 주지 않는다(FR-064)', async () => {
    const t = tenant();
    const s = seed({ promoterId: t.id });
    partnerStore.failNextAccess = new Error('outbox 실패');
    const view = await deliveryOf(t.h, s.order.orderId);
    expect(view.statusCode).toBe(500);
    expect(view.payload).not.toContain('김민수');

    partnerStore.failNextAccess = new Error('outbox 실패');
    const file = await svc.http.inject({
      method: 'POST',
      url: '/v1/partner/merch-delivery-exports',
      headers: headers(t.h, { 'x-reauth-token': 'reauth-ok' }),
      payload: JSON.stringify({ reason: '배송 준비' }),
    });
    expect(file.statusCode).toBe(500);
    expect(file.payload).not.toContain('김민수');
    expect(accessesOf(t)).toEqual([]);
  });

  test('⑪ 배송 명단은 사유·건수·거른 조건을 한 번 남긴다(FR-064)', async () => {
    const t = tenant();
    const productId = randomUUID();
    seed({ promoterId: t.id }, [{ productId }, { productId }]);
    const res = await svc.http.inject({
      method: 'POST',
      url: '/v1/partner/merch-delivery-exports',
      headers: headers(t.h, { 'x-reauth-token': 'reauth-ok', 'x-forwarded-for': '2001:db8::9' }),
      payload: JSON.stringify({ reason: '11/5 발송분 송장 출력', format: 'XLSX', status: ['SHIPPED', 'READY'], productId, from: '2026-11-01', to: '2026-11-05' }),
    });
    expect(res.statusCode, res.payload).toBe(200);
    expect(accessesOf(t)).toEqual([
      {
        eventKey: expect.stringMatching(/^[0-9a-f-]{36}$/),
        sourceService: 'core-svc',
        actorAccountId: t.h['x-user-id'],
        actorRole: 'partner_admin',
        action: 'DOWNLOAD',
        targetKind: 'SHIPPING_LIST',
        promoterId: t.id,
        reason: '11/5 발송분 송장 출력',
        format: 'XLSX',
        targetCount: 2,
        itemStatuses: ['READY', 'SHIPPED'],
        productId,
        orderedFrom: '2026-11-01',
        orderedTo: '2026-11-05',
        sourceIp: '2001:db8::9',
        occurredAt: new Date(NOW_MS).toISOString(),
      },
    ]);
  });
});

describe('SCR-023 송장을 주문 번호로 등록한다(ADR-0649)', () => {
  /** 시험마다 다른 주문 번호. 번호는 저장소 전체에서 하나뿐이다 */
  let sequence = 0;
  const nextNumber = () => `M261228${String(++sequence).padStart(6, '0')}`;
  const order = (t: ReturnType<typeof tenant>, items: SeedItem[] = [{}], over: Partial<ShopOrder> = {}) => seed({ promoterId: t.id, orderNumber: nextNumber(), ...over }, items);
  type Order = ReturnType<typeof order>;

  const boxOf = (o: Order, trackingNo: string, over: Record<string, unknown> = {}) => ({ carrier: 'CJ', trackingNo, items: o.items.map((i) => ({ itemId: i.itemId, version: 1 })), ...over });
  const ship = (t: ReturnType<typeof tenant>, orderId: string, body: unknown, h = t.h) =>
    svc.http.inject({ method: 'PUT', url: `/v1/partner/merch-orders/${orderId}/shipment`, headers: headers(h), payload: JSON.stringify(body) });
  const typeOf = (res: { payload: string }) => String(JSON.parse(res.payload).type).split('/').pop();
  const statesOf = (o: Order) => o.items.map((i) => [i.status, i.trackingNo]);

  const upload = async (t: ReturnType<typeof tenant>, path: 'merch-shipment-imports' | 'merch-shipment-import-previews', csv: string) => {
    const form = new FormData();
    form.append('file', new Blob([csv], { type: 'text/csv' }), 'shipments.csv');
    const req = new Request('http://local/upload', { method: 'POST', body: form });
    return svc.http.inject({
      method: 'POST',
      url: `/v1/partner/${path}`,
      headers: { ...t.h, 'content-type': req.headers.get('content-type')!, ...(path === 'merch-shipment-imports' ? { 'idempotency-key': idem() } : {}) },
      payload: Buffer.from(await req.arrayBuffer()),
    });
  };

  test('⑫ 주문 번호로 목록을 거르면 그 주문의 항목만 오고, 남의 주문과 없는 주문은 똑같이 빈 목록이다', async () => {
    const t = tenant();
    const mine = order(t, [{}, {}]);
    order(t);
    const others = order(tenant());
    const found = JSON.parse((await itemsOf(t, `?orderNumber=${mine.order.orderNumber}`)).payload);
    expect(found.items.map((i: { itemId: string }) => i.itemId).sort()).toEqual(mine.items.map((i) => i.itemId).sort());
    for (const missing of [others.order.orderNumber, 'M261228999999']) {
      const res = await itemsOf(t, `?orderNumber=${missing}`);
      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.payload)).toEqual({ items: [], nextCursor: null });
    }
    expect((await itemsOf(t, '?orderNumber=688012345678')).statusCode).toBe(400);
  });

  test('⑬ 송장 하나를 주문의 상품 모두에 한 번에 등록한다. 실무자도 할 수 있다', async () => {
    const t = tenant();
    const o = order(t, [{}, {}]);
    const res = await ship(t, o.order.orderId, boxOf(o, '688000000001'), t.member);
    expect(res.statusCode, res.payload).toBe(200);
    const body = JSON.parse(res.payload);
    expect(body.orderId).toBe(o.order.orderId);
    expect(body.items).toHaveLength(2);
    for (const i of body.items) expect(i).toMatchObject({ version: 2, status: 'SHIPPED', trackingCarrier: 'CJ', trackingNo: '688000000001' });
    expect(statesOf(o)).toEqual([['SHIPPED', 'CJ:688000000001'], ['SHIPPED', 'CJ:688000000001']]);
  });

  test('⑬-2 나눠 보내면 고른 상품에만 붙고, 남은 상품은 다른 송장으로 따로 보낸다', async () => {
    const t = tenant();
    const o = order(t, [{}, {}]);
    const box = (n: number, trackingNo: string) => boxOf(o, trackingNo, { items: [{ itemId: o.items[n]!.itemId, version: 1 }] });
    expect((await ship(t, o.order.orderId, box(0, '688000000011'))).statusCode).toBe(200);
    expect(statesOf(o)).toEqual([['SHIPPED', 'CJ:688000000011'], ['READY', null]]);
    expect((await ship(t, o.order.orderId, box(1, '688000000012'))).statusCode).toBe(200);
    expect(statesOf(o)).toEqual([['SHIPPED', 'CJ:688000000011'], ['SHIPPED', 'CJ:688000000012']]);
  });

  test('⑬-3 답을 잃고 같은 송장을 옛 판으로 다시 보내면 쓰지 않고 성공이다. 다른 송장이면 412다', async () => {
    const t = tenant();
    const o = order(t);
    await ship(t, o.order.orderId, boxOf(o, '688000000021'));
    const again = await ship(t, o.order.orderId, boxOf(o, '688000000021'));
    expect(again.statusCode).toBe(200);
    expect(JSON.parse(again.payload).items[0].version).toBe(2);
    const stale = await ship(t, o.order.orderId, boxOf(o, '688000000022'));
    expect(stale.statusCode).toBe(412);
    expect(o.items[0]!.trackingNo).toBe('CJ:688000000021');
    // 새로 읽은 판이면 고친다
    const fixed = await ship(t, o.order.orderId, boxOf(o, '688000000022', { items: [{ itemId: o.items[0]!.itemId, version: 2 }] }));
    expect(fixed.statusCode).toBe(200);
    expect(o.items[0]!.trackingNo).toBe('CJ:688000000022');
  });

  test('⑬-4 하나라도 보낼 수 없으면 아무것도 바꾸지 않는다', async () => {
    const t = tenant();
    const o = order(t, [{}, { status: 'CANCELLED' }]);
    const res = await ship(t, o.order.orderId, boxOf(o, '688000000031'));
    expect([res.statusCode, typeOf(res)]).toEqual([409, 'merch-item-state-conflict']);
    expect(statesOf(o)).toEqual([['READY', null], ['CANCELLED', null]]);
    const pickup = order(t, [{}], { fulfillment: 'PICKUP' });
    expect((await ship(t, pickup.order.orderId, boxOf(pickup, '688000000032'))).statusCode).toBe(409);
  });

  test('⑬-5 남의 주문, 결제 전 주문, 다른 주문의 항목은 모두 같은 404다', async () => {
    const t = tenant();
    const others = order(tenant());
    const unpaid = order(t, [{}], { status: 'CREATED' });
    const mine = order(t);
    const stranger = order(t);
    for (const [target, body] of [
      [others, boxOf(others, '688000000041')],
      [unpaid, boxOf(unpaid, '688000000042')],
      [mine, boxOf(mine, '688000000043', { items: [mine, stranger].map((o) => ({ itemId: o.items[0]!.itemId, version: 1 })) })],
    ] as const) {
      const res = await ship(t, target.order.orderId, body);
      expect([res.statusCode, typeOf(res)]).toEqual([404, 'not-found']);
    }
    for (const o of [others, unpaid, mine, stranger]) expect(o.items[0]!.status).toBe('READY');
  });

  test('⑬-6 송장 자리에 주문 번호를 보내거나 상품을 고르지 않으면 400이다', async () => {
    const t = tenant();
    const o = order(t);
    expect((await ship(t, o.order.orderId, boxOf(o, o.order.orderNumber))).statusCode).toBe(400);
    expect((await ship(t, o.order.orderId, boxOf(o, '688000000051', { items: [] }))).statusCode).toBe(400);
    expect(o.items[0]!.status).toBe('READY');
  });

  test('⑭ 다른 주문에 쓴 송장이면 409와 그 주문 번호를 주고, 한 상자로 보냈다고 하면 받는다', async () => {
    const t = tenant();
    const first = order(t);
    const second = order(t);
    await ship(t, first.order.orderId, boxOf(first, '688000000061'));
    const res = await ship(t, second.order.orderId, boxOf(second, '688000000061'));
    expect([res.statusCode, typeOf(res)]).toEqual([409, 'merch-tracking-number-in-use']);
    expect(JSON.parse(res.payload).usedByOrderNumber).toBe(first.order.orderNumber);
    expect(second.items[0]!.status).toBe('READY');
    expect((await ship(t, second.order.orderId, boxOf(second, '688000000061', { sharedBox: true }))).statusCode).toBe(200);
    expect(second.items[0]!.trackingNo).toBe('CJ:688000000061');
  });

  test('⑭-2 다른 판매자가 쓴 송장과 90일이 지난 송장은 막지 않는다', async () => {
    const t = tenant();
    const day = 24 * 60 * 60 * 1000;
    const shipped = (trackingNo: string, daysAgo: number): SeedItem => ({ status: 'SHIPPED', trackingNo: `CJ:${trackingNo}`, shippedAt: new Date(NOW_MS - daysAgo * day) });
    order(tenant(), [shipped('688000000071', 1)]);
    order(t, [shipped('688000000071', 91)]);
    order(t, [shipped('688000000072', 89)]);
    const o = order(t);
    expect((await ship(t, o.order.orderId, boxOf(o, '688000000072'))).statusCode).toBe(409);
    expect((await ship(t, o.order.orderId, boxOf(o, '688000000071'))).statusCode).toBe(200);
  });

  test('⑮ 주문 번호로 적은 파일은 아직 보내지 않은 상품 모두에 붙이고, 안 되는 줄은 까닭을 준다', async () => {
    const t = tenant();
    const whole = order(t, [{}, {}]);
    const partly = order(t, [{ status: 'SHIPPED', trackingNo: 'CJ:688000000080', shippedAt: new Date(NOW_MS) }, {}, { status: 'CANCELLED' }]);
    const same = order(t, [{ status: 'SHIPPED', trackingNo: 'CJ:688000000083', shippedAt: new Date(NOW_MS) }]);
    const already = order(t, [{ status: 'SHIPPED', trackingNo: 'CJ:688000000084', shippedAt: new Date(NOW_MS) }]);
    const cancelled = order(t, [{ status: 'CANCELLED' }]);
    const others = order(tenant());
    const line = (o: Order, trackingNo: string) => `${o.order.orderNumber},CJ,${trackingNo}`;
    const csv = [
      'orderNumber,carrier,trackingNo',
      line(whole, '688000000081'),
      line(partly, '688000000082'),
      line(same, '688000000083'),
      line(already, '688000000085'),
      line(cancelled, '688000000086'),
      line(others, '688000000087'),
      line(whole, '688000000088'),
      `688000000089,CJ,${whole.order.orderNumber}`,
    ].join('\r\n');
    const answer = {
      totalRows: 8,
      appliedCount: 3,
      failedRows: [
        { row: 5, orderNumber: already.order.orderNumber, reason: 'ALREADY_SHIPPED' },
        { row: 6, orderNumber: cancelled.order.orderNumber, reason: 'STATE_CONFLICT' },
        { row: 7, orderNumber: others.order.orderNumber, reason: 'NOT_FOUND' },
        { row: 8, orderNumber: whole.order.orderNumber, reason: 'DUPLICATE_IN_FILE' },
        { row: 9, orderNumber: null, reason: 'INVALID_FORMAT' },
      ],
    };

    // 미리 보기는 같은 답을 주고 아무것도 바꾸지 않는다
    const before = [whole, partly, same, already, cancelled].map(statesOf);
    const writes = partnerStore.writes;
    const preview = await upload(t, 'merch-shipment-import-previews', csv);
    expect(preview.statusCode, preview.payload).toBe(200);
    expect(JSON.parse(preview.payload)).toEqual(answer);
    expect([whole, partly, same, already, cancelled].map(statesOf)).toEqual(before);
    expect(partnerStore.writes).toBe(writes);

    const res = await upload(t, 'merch-shipment-imports', csv);
    expect(JSON.parse(res.payload)).toEqual(answer);
    expect(statesOf(whole)).toEqual([['SHIPPED', 'CJ:688000000081'], ['SHIPPED', 'CJ:688000000081']]);
    expect(statesOf(partly)).toEqual([['SHIPPED', 'CJ:688000000080'], ['SHIPPED', 'CJ:688000000082'], ['CANCELLED', null]]);
    expect(statesOf(already)).toEqual([['SHIPPED', 'CJ:688000000084']]);
    expect(same.items[0]!.version).toBeUndefined(); // 같은 송장은 다시 쓰지 않는다
    expect(others.items[0]!.status).toBe('READY');
  });

  test('⑮-2 미리 보기도 읽을 수 없는 파일은 422다', async () => {
    const res = await upload(tenant(), 'merch-shipment-import-previews', '주문번호,택배사,운송장번호\n');
    expect([res.statusCode, typeOf(res)]).toEqual([422, 'merch-shipment-import-invalid']);
    expect(JSON.parse(res.payload).detail).toContain('머리 줄');
  });
});
