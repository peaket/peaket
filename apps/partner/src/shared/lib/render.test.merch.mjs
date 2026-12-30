// 상품 화면(/products…)을 그려 보는 시험의 도우미(시험 전용, 계획 FEAT-partner-merch-screens-2026-12-23 §5).
// 서버 대역은 상태를 들고 있다. 거절의 차례·이름·멱등 키의 답은 아래 서버 코드에서 옮겼고, 받은 본문과 주는 답은 계약 스키마로 읽는다.
//   배송·반품·수령·송장 묶음: core-svc modules/shop(inbound/partner-merch.controller.ts, domain/merch-partner.ts, adapters/memory-merch-partner.ts)
//   상품: core-svc modules/shop(inbound/partner-product.controller.ts, application/products.ts, domain/product.ts)
//   상품 정산: payment-svc modules/settlement(inbound/partner-settlement.controller.ts, application/settlements.ts)
//   멱등 키: packages/platform idempotency.ts. 같은 키·같은 본문이면 처음 답, 본문이 다르면 422, 처리 중이면 409
import assert from 'node:assert/strict';
import { crc32, deflateRawSync } from 'node:zlib';
import { flat, isHidden, isOff, nameOf, ok, shownTextOf, status, textOf } from './render.test.harness.mjs';
import { MEMBER, SESSION } from './render.test.console.mjs';
import { alertsShown, button, buttons, contractOf, dialogs, field, fields, squash } from './render.test.auth.mjs';
import { inMain, openPage } from './render.test.event.mjs';

/* ---------- 경로 ---------- */

export const ITEMS = 'GET /v1/partner/merch-order-items';
export const ADDRESS = (orderId) => `GET /v1/partner/merch-orders/${orderId}/delivery`;
export const SHIP = (itemId) => `PUT /v1/partner/merch-order-items/${itemId}/shipment`;
export const SHIP_ORDER = (orderId) => `PUT /v1/partner/merch-orders/${orderId}/shipment`;
export const ARRIVE = (itemId) => `POST /v1/partner/merch-order-items/${itemId}/arrival-confirmation`;
export const REJECT = (itemId) => `POST /v1/partner/merch-order-items/${itemId}/arrival-rejection`;
export const IMPORT = 'POST /v1/partner/merch-shipment-imports';
export const PREVIEW = 'POST /v1/partner/merch-shipment-import-previews';
export const PICKUP = 'POST /v1/partner/merch-pickups';
export const STATS = 'GET /v1/partner/merch-order-stats';
export const PRODUCTS = 'GET /v1/partner/products';
export const CREATE = 'POST /v1/partner/products';
export const PRODUCT = (id) => `GET /v1/partner/products/${id}`;
/** 가짜 서버가 받은 multipart 본문 */
export const formOf = (req) => new Response(req.body, { headers: { 'content-type': req.headers['content-type'] } }).formData();
export const UPDATE = (id) => `PATCH /v1/partner/products/${id}`;
export const PUT_PICTURE = (id) => `PUT /v1/partner/products/${id}/image`;
export const DELETE_PICTURE = (id) => `DELETE /v1/partner/products/${id}/image`;
export const PRODUCTIONS = 'GET /v1/partner/productions';
export const PRODUCTION = (id) => `GET /v1/partner/productions/${id}`;
export const STATEMENTS = 'GET /v1/partner/product-settlements';
export const DISPUTE = (id) => `POST /v1/partner/settlements/${id}/disputes`;

/** 번호마다 앞 여덟 글자가 다른 UUID. 화면이 앞자리만 보여도 어느 것인지 가릴 수 있다 */
export const uuid = (n, kind = 'a') => `${String(n).padStart(8, '0')}-7c2e-7a00-8000-${kind.repeat(4)}${String(n).padStart(8, '0')}`;
export const itemId = (n) => uuid(n, 'a');
export const orderId = (n) => uuid(n, 'b');
export const productId = (n) => uuid(n, 'c');
export const productionId = (n) => uuid(n, 'd');
export const eventId = (n) => uuid(n, 'e');
export const statementId = (n) => uuid(n, 'f');

/* ---------- 자료 ---------- */

/** 상품 이름의 번호가 줄의 번호다 */
export const thing = (n) => `기념품 ${n}호`;
/** 사람이 읽는 주문 번호 */
export const orderNumber = (n) => `M261220${String(n).padStart(6, '0')}`;
const rejectable = ({ status: now, ticketLinked = false }) => !ticketLinked && ['RETURN_REQUESTED', 'RETURN_RECEIVED'].includes(now);
export const itemOf = (n, over = {}) => ({
  itemId: itemId(n), orderId: orderId(n), orderNumber: orderNumber(n), version: 3, status: 'READY', fulfillment: 'DELIVERY', productId: productId(n), productName: thing(n), ticketLinked: false, optionSummary: null, quantity: 1,
  orderedAt: new Date(Date.parse('2026-12-20T00:00:00.000Z') - n * 60_000).toISOString(), escrow: false, recipient: { nameMasked: '김*민', phoneMasked: '010-****-1234' },
  trackingCarrier: null, trackingNo: null, deliveredAt: null, pickedUpAt: null, returnReason: null, returnTrackingNo: null, returnReceivedAt: null, returnRefund: null, returnRejectable: rejectable(over), ...over,
});
export const returning = (n, over = {}) => itemOf(n, { status: 'RETURN_REQUESTED', trackingCarrier: 'CJ', trackingNo: `77000000${n}`, deliveredAt: '2026-12-18T00:00:00.000Z', returnReason: 'CHANGE_OF_MIND', ...over });
/** 주문 n의 배송지 원문. 주문마다 다르다 */
export const addressOf = (n, over = {}) => ({ orderId: orderId(n), recipientName: `김강민${n}`, recipientPhone: `010-2345-${1000 + n}`, address: `04524 서울특별시 중구 세종대로 ${n} 3층`, retentionEndsAt: null, ...over });
export const pickupItem = (n, over = {}) => itemOf(n, { fulfillment: 'PICKUP', recipient: null, ...over });
export const range = (n, make, from = 1) => Array.from({ length: n }, (_, i) => make(from + i));

export const productOf = (n, over = {}) => ({
  productId: productId(n), name: thing(n), type: 'MERCH', ticketLinked: false, status: 'ON_SALE', price: 10_000 + n, shippingFee: 3000, fulfillments: ['DELIVERY'], stockRemaining: null, stockTotal: null,
  saleStartsAt: null, saleEndsAt: null, linkedProductionId: null, linkedProductionTitle: null, version: 3, linkedEventId: null, returnShippingFee: 3000, returnAddress: '강가로 1', limitedQty: null, transferable: false, pickupSlots: [], attributes: {}, ...over,
});
export const summaryOf = ({ version: _v, linkedEventId: _e, returnShippingFee: _f, returnAddress: _a, limitedQty: _l, transferable: _t, pickupSlots: _s, attributes: _x, ...rest }) => rest;

export const productionOf = (n, over = {}) => ({ productionId: productionId(n), title: `공연 ${n}호`, eventCount: 2, saleReview: 'APPROVED', hasApprovalHistory: true, rejectionReason: null, suspensionReasonCode: null, firstOpenAt: '2027-01-10T11:00:00.000Z', saleStatus: 'UPCOMING', pgPrimary: 'TOSS', payoutHoldReason: null, ...over });

export const statementOf = (n, over = {}) => ({
  statementId: statementId(n), kind: 'PRODUCT', pg: 'TOSS', pgStore: 'ESCROW', periodStart: '2026-12-07', periodEnd: '2026-12-13', grossAmount: 1_000_000 + n, refundAmount: 0, commissionAmount: 100_000, commissionVat: 10_000, offsetAmount: 0, payoutAmount: 890_000 + n,
  revision: 1, supersedesId: null, status: 'NOTIFIED', disputeDueAt: '2099-01-01T00:00:00.000Z', payoutDate: '2026-12-24', kycNotice: false, ...over,
});

export const statRow = (n, over = {}) => ({ productId: productId(n), productName: thing(n), orderCount: 500 - n, quantity: 600 - n, deliveryQuantity: 400 - n, pickupQuantity: 200, cancelCount: 0, returnCount: 0, ...over });
export const statsOf = (over = {}) => ({ totals: { orderCount: 1234, quantity: 2345, deliveryOrderCount: 900, pickupOrderCount: 334, cancelReturnCount: 41 }, daily: [{ date: '2026-12-22', orderCount: 77 }], items: [statRow(1)], nextCursor: null, ...over });

/* ---------- 서버 대역 ---------- */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ORDER_NUMBER = /^M[0-9A-F]{12}$/;
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
/** 서버는 Retry-After 1초를 준다. 클라이언트가 그만큼 기다렸다 다시 보내므로 시험에서는 기다림만 0으로 줄였다 */
const SOON = { 'retry-after': '0' };
export const NO_ITEM = status(404, 'not-found');
export const STATE_CONFLICT = status(409, 'merch-item-state-conflict');
export const IN_PROGRESS = status(409, 'idempotency-request-in-progress', SOON);
export const REUSED = status(422, 'idempotency-key-reused');
export const STALE = status(412, 'precondition-failed');
export const NO_VOUCHER_KEY = status(503, 'voucher-unavailable', SOON);
export const badFile = (detail) => status(422, 'merch-shipment-import-invalid', {}, { detail });
export const TOO_LARGE = status(413, 'payload-too-large');
/** 공용 가드의 역할 거절에는 이름이 없다(packages/platform auth.ts) */
export const FORBIDDEN = status(403);

/** 서버는 처리했는데 답이 오다 끊긴 때 */
export const lost = (answer) => async (req) => {
  await answer(req);
  throw new TypeError('Failed to fetch');
};
/** 서버는 처리했는데 앞단이 502를 준 때 */
export const lostAs502 = (answer) => async (req) => {
  await answer(req);
  return status(502)();
};

/** 서버는 처리했는데 클라이언트가 기다리다 그만둔 때. api-client는 TypeError가 아니라 이 오류를 던진다(client.ts attempts의 timeout) */
export const lostByTimeout = (answer) => async (req) => {
  await answer(req);
  throw new DOMException('시간 초과', 'TimeoutError');
};
/** 답을 잃는 세 길 */
export const LOSSES = [['연결이 끊겨', lost], ['502가 와', lostAs502], ['시간이 지나', lostByTimeout]];

/** 계약 스키마를 미리 읽어 둔다. 첫 요청에서 읽으면 느린 컴퓨터에서 답이 늦게 온 것처럼 보인다 */
const SCHEMAS = ['PartnerMerchShipmentInput', 'PartnerMerchOrderShipmentInput', 'PartnerMerchOrderShipment', 'PartnerMerchItemState', 'PartnerMerchReturnRejection', 'PartnerMerchShipmentImportResult', 'PartnerMerchPickupCreate', 'PartnerMerchPickupResult', 'PartnerMerchOrderItemPage', 'PartnerMerchDeliveryAddress', 'PartnerMerchOrderStatsPage', 'PartnerProductCreate', 'PartnerProductUpdate', 'PartnerProductDetail', 'PartnerProductPage', 'PartnerProductionPage', 'ListPartnerProductSettlements200', 'CreatePartnerSettlementDisputeBody'];
const checked = async (name, body) => ((await contractOf(name)).parse(body), ok(body)());
const digest = async (bytes) => Buffer.from(await crypto.subtle.digest('SHA-256', bytes)).toString('hex');

/** 쪽 나누기: 커서는 앞 쪽 마지막 줄의 번호다. limit는 계약대로 1~100이고 없으면 서버의 기본값이다 */
function paged(rows, query, idOf, byDefault) {
  const limit = Number(query.get('limit') ?? byDefault);
  assert.ok(Number.isInteger(limit) && limit >= 1 && limit <= 100, `limit가 계약 밖이다: ${limit}`);
  const cursor = query.get('cursor');
  const from = cursor === null ? 0 : rows.findIndex((r) => idOf(r) === cursor.slice(2)) + 1;
  const items = rows.slice(from, from + limit);
  return { items, nextCursor: rows.length > from + limit ? `c:${idOf(items.at(-1))}` : null };
}
function queryOf(req) {
  const query = new URLSearchParams(req.query);
  assert.equal(new Set(query.keys()).size, [...query.keys()].length, `같은 이름이 두 번 갔다(서버는 400): ${req.query}`);
  return query;
}

/** 송장 파일의 줄마다의 판정(domain/merch-partner.ts parseShipmentCsv와 같은 규칙) */
function parseShipments(bytes) {
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return { refused: badFile('UTF-8이 아닙니다') };
  }
  const lines = text.replace(/^\uFEFF/, '').split('\n').map((l) => l.replace(/\r$/, ''));
  const head = lines[0].split(',').map((c) => c.trim()).join();
  const isTemplate = head === 'itemId,carrier,trackingNo,orderNumber';
  const byOrder = head === 'orderNumber,carrier,trackingNo';
  if (!isTemplate && !byOrder && head !== 'itemId,carrier,trackingNo') return { refused: badFile('머리 줄이 orderNumber,carrier,trackingNo가 아닙니다') };
  const seen = new Set();
  const rows = [];
  for (const [i, line] of lines.entries()) {
    if (i === 0 || line.trim() === '') continue;
    const [id = '', carrier = '', trackingNo = '', ...more] = line.split(',').map((c) => c.trim());
    if (isTemplate && more.length === 1 && carrier === '' && trackingNo === '') continue;
    const item = byOrder ? (ORDER_NUMBER.test(id) ? id : null) : UUID.test(id) ? id.toLowerCase() : null;
    const wrong = more.length !== (isTemplate ? 1 : 0) || item === null || !/^[A-Z0-9_]{2,30}$/.test(carrier) || !/^[0-9A-Za-z-]{8,30}$/.test(trackingNo) || ORDER_NUMBER.test(trackingNo);
    const reason = wrong ? 'INVALID_FORMAT' : seen.has(item) ? 'DUPLICATE_IN_FILE' : undefined;
    if (!wrong) seen.add(item);
    rows.push({ row: i + 1, itemId: item, carrier, trackingNo, reason });
  }
  return rows.length > 5000 ? { refused: badFile('5000행을 넘습니다') } : { rows, byOrder };
}

/**
 * 상태를 든 서버. db의 자료를 시험이 바꾸면 다음 답부터 바뀐다. real은 제 경로의 답이라, 잠시 다른 답으로 바꿨다가 되돌릴 때 쓴다.
 * addresses: 주문 ID → 배송지에서 다르게 할 칸
 * vouchers: 교환권 값 → 주문 번호. linked: 회차 ID → 그 회차의 공연 { productionId, title }(서버는 연결 회차로 공연을 찾아 싣는다, products.ts #view). stats: (쿼리) → 답
 */
export function merchServer({ items = [], products = [], productions = range(2, productionOf), rounds = {}, statements = [], awaiting = 0, addresses = {}, vouchers = {}, linked = {}, stats = () => statsOf(), member = false, routes = {} } = {}) {
  const db = { items: structuredClone(items), products: structuredClone(products), productions, statements: structuredClone(statements), keys: new Map(), disputes: 0, imports: [], pickedUpAt: '2027-02-06T15:30:00.000Z' };
  const find = (id) => db.items.find((x) => x.itemId === id);

  /** 멱등 키가 있어야 하는 쓰기. handler가 { refused }를 주면 되돌린 것이라 키를 남기지 않는다 */
  const once = (scope, name, handler, fingerprint = (req) => String(req.body ?? '')) => async (req) => {
    const key = req.headers['idempotency-key'];
    if (!UUID_V4.test(key ?? '')) return status(400)();
    const print = `${req.path} ${await fingerprint(req)}`;
    const seen = db.keys.get(`${scope} ${key}`);
    if (seen) return seen.print === print ? checked(name, seen.answer) : REUSED();
    const out = await handler(req);
    if (out.refused) return out.refused();
    db.keys.set(`${scope} ${key}`, { print, answer: structuredClone(out.answer) });
    return checked(name, out.answer);
  };
  const stateOf = ({ itemId: id, orderId: order, version, status: now, trackingCarrier, trackingNo, returnReceivedAt }) => ({ itemId: id, orderId: order, version, status: now, trackingCarrier, trackingNo, returnReceivedAt });
  const move = (item, over) => stateOf(Object.assign(item, over, { version: item.version + 1, returnRejectable: rejectable({ ...item, ...over }) }));

  const writesOf = (item) => {
    const id = item.itemId;
    return {
      [SHIP(id)]: async (req) => {
        const body = (await contractOf('PartnerMerchShipmentInput')).parse(JSON.parse(req.body));
        const now = find(id);
        if (!now) return NO_ITEM();
        if (now.fulfillment !== 'DELIVERY' || !['READY', 'SHIPPED'].includes(now.status)) return STATE_CONFLICT();
        if (req.headers['if-match'] !== `"${now.version}"`) return STALE();
        return checked('PartnerMerchItemState', move(now, { trackingCarrier: body.carrier, trackingNo: body.trackingNo, status: 'SHIPPED' }));
      },
      [ARRIVE(id)]: once('arrive', 'PartnerMerchItemState', () => {
        const now = find(id);
        if (!now) return { refused: NO_ITEM };
        if (now.ticketLinked || now.status !== 'RETURN_REQUESTED') return { refused: STATE_CONFLICT };
        return { answer: move(now, { status: 'RETURN_RECEIVED', returnReceivedAt: '2026-12-23T00:00:00.000Z' }) };
      }),
      [REJECT(id)]: once('reject', 'PartnerMerchItemState', async (req) => {
        (await contractOf('PartnerMerchReturnRejection')).parse(JSON.parse(req.body));
        const now = find(id);
        if (!now) return { refused: NO_ITEM };
        if (now.ticketLinked || !['RETURN_REQUESTED', 'RETURN_RECEIVED'].includes(now.status)) return { refused: STATE_CONFLICT };
        return { answer: move(now, { status: 'DISPUTED', returnReceivedAt: now.returnReceivedAt ?? '2026-12-23T00:00:00.000Z' }) };
      }),
    };
  };

  const fileOf = async (req) => {
    assert.ok(req.headers['x-requested-with'], 'X-Requested-With이 없다');
    const form = await formOf(req);
    assert.deepEqual([...form.keys()], ['file']);
    return new Uint8Array(await form.get('file').arrayBuffer());
  };
  const canShip = (x) => x.fulfillment === 'DELIVERY' && ['READY', 'SHIPPED'].includes(x.status);
  const isShippedWith = (x, { carrier, trackingNo }) => x.status === 'SHIPPED' && x.trackingCarrier === carrier && x.trackingNo === trackingNo;
  /** 줄마다 송장을 붙일 항목이나 안 되는 까닭(domain/merch-partner.ts judgeImportRow) */
  const judge = (row, byOrder) => {
    if (row.reason) return row.reason;
    if (!byOrder) return !find(row.itemId) ? 'NOT_FOUND' : canShip(find(row.itemId)) ? [find(row.itemId)] : 'STATE_CONFLICT';
    const ordered = db.items.filter((x) => x.orderNumber === row.itemId);
    if (ordered.length === 0) return 'NOT_FOUND';
    const waiting = ordered.filter((x) => x.fulfillment === 'DELIVERY' && x.status === 'READY');
    if (waiting.length > 0) return waiting;
    const sent = ordered.filter((x) => x.fulfillment === 'DELIVERY' && x.trackingNo !== null);
    if (sent.length === 0) return 'STATE_CONFLICT';
    return sent.every((x) => isShippedWith(x, row)) ? sent : 'ALREADY_SHIPPED';
  };
  const planFile = async (req) => {
    const { refused, rows, byOrder } = parseShipments(await fileOf(req));
    if (refused) return { refused };
    const judged = rows.map((row) => ({ row, to: judge(row, byOrder) }));
    const failedRows = judged.filter(({ to }) => typeof to === 'string').map(({ row, to }) => ({ row: row.row, [byOrder ? 'orderNumber' : 'itemId']: row.itemId, reason: to }));
    return { answer: { totalRows: rows.length, appliedCount: rows.length - failedRows.length, failedRows }, judged };
  };
  const importFile = once('import', 'PartnerMerchShipmentImportResult', async (req) => {
    const { refused, answer, judged } = await planFile(req);
    if (refused) return { refused };
    for (const { row, to } of judged) if (Array.isArray(to)) for (const x of to) move(x, { trackingCarrier: row.carrier, trackingNo: row.trackingNo, status: 'SHIPPED' });
    return { answer };
  }, async (req) => digest(await fileOf(req)));
  const previewFile = async (req) => {
    const { refused, answer } = await planFile(req);
    return refused ? refused() : checked('PartnerMerchShipmentImportResult', answer);
  };

  /** 한 상자의 송장(domain/merch-partner.ts judgeOrderShipment). 90일은 보지 않는다 */
  const shipOrder = (order) => async (req) => {
    const body = (await contractOf('PartnerMerchOrderShipmentInput')).parse(JSON.parse(req.body));
    const chosen = db.items.filter((x) => x.orderId === order && body.items.some((i) => i.itemId === x.itemId));
    if (chosen.length !== body.items.length) return NO_ITEM();
    if (!chosen.every(canShip)) return STATE_CONFLICT();
    if (!chosen.every((x) => isShippedWith(x, body))) {
      if (!chosen.every((x) => body.items.find((i) => i.itemId === x.itemId).version === x.version)) return STALE();
      const used = db.items.find((x) => x.orderId !== order && x.trackingCarrier === body.carrier && x.trackingNo === body.trackingNo);
      if (used && !body.sharedBox) return status(409, 'merch-tracking-number-in-use', {}, { usedByOrderNumber: used.orderNumber })();
      for (const x of chosen) move(x, { trackingCarrier: body.carrier, trackingNo: body.trackingNo, status: 'SHIPPED' });
    }
    return checked('PartnerMerchOrderShipment', { orderId: order, items: chosen.map(stateOf) });
  };

  const pickup = once('pickup', 'PartnerMerchPickupResult', async (req) => {
    const { voucherToken } = (await contractOf('PartnerMerchPickupCreate')).parse(JSON.parse(req.body));
    const order = vouchers[voucherToken];
    const mine = db.items.filter((x) => x.orderId === order && x.fulfillment === 'PICKUP');
    if (order === undefined || mine.length === 0) return { refused: NO_ITEM };
    const left = mine.filter((x) => !['CANCELLED', 'REFUNDED'].includes(x.status));
    if (!left.some((x) => x.status === 'READY') || left.some((x) => !['READY', 'PICKED_UP'].includes(x.status))) return { refused: STATE_CONFLICT };
    for (const x of left) if (x.status === 'READY') move(x, { status: 'PICKED_UP', pickedUpAt: db.pickedUpAt });
    return { answer: { orderId: order, pickedUpAt: db.pickedUpAt, items: left.map((x) => ({ itemId: x.itemId, productName: x.productName, optionSummary: x.optionSummary, quantity: x.quantity, status: 'PICKED_UP' })) } };
  });

  /**
   * 만들기: 같은 키와 같은 본문이면 처음 답(201, 같은 ID와 ETag), 본문이 다르면 422다(계획 FEAT-partner-merch-money-2026-12-23 MV-11).
   * 서버는 키가 없으면 400이다. 여기서는 받아 두고 두 번 오면 둘을 만든다. 키를 실었는지는 MV-12 ①이 본다
   */
  const create = async (req) => {
    const key = req.headers['idempotency-key'];
    const seen = key === undefined ? undefined : db.keys.get(`create ${key}`);
    if (seen && seen.print !== String(req.body)) return REUSED();
    const made = seen?.answer ?? (await make(JSON.parse(req.body)));
    if (key !== undefined) db.keys.set(`create ${key}`, { print: String(req.body), answer: structuredClone(made) });
    return new Response(JSON.stringify(made), { status: 201, headers: { 'content-type': 'application/json', etag: '"1"' } });
  };
  const make = async (sent) => {
    const body = (await contractOf('PartnerProductCreate')).parse(sent);
    const made = productOf(900 + db.products.length, { ...body, status: body.status === 'DRAFT' ? 'DRAFT' : 'ON_SALE', version: 1, ...linkOf(body.ticketLinked ? body.linkedEventId : null), attributes: body.attributes ?? {}, stockTotal: body.limitedQty ?? null, stockRemaining: body.limitedQty ?? null });
    (await contractOf('PartnerProductDetail')).parse(made);
    db.products.push(made);
    addProduct(made);
    return made;
  };
  /** 연결 회차의 공연. 모르는 회차면 null이다 */
  const linkOf = (event) => ({ linkedProductionId: linked[event]?.productionId ?? null, linkedProductionTitle: linked[event]?.title ?? null });
  const table = {};
  const addProduct = (p) => {
    const now = () => db.products.find((x) => x.productId === p.productId);
    table[PRODUCT(p.productId)] = () => checked('PartnerProductDetail', now());
    // 사진 주소는 파생본 묶음의 기준 주소다(application/product-picture.ts)
    const picture = (next) => async (req) => {
      if (req.headers['if-match'] !== `"${now().version}"`) return STALE();
      const { imageUrl: _url, imageAlt: _alt, ...others } = now().attributes ?? {};
      const added = await next(req);
      Object.assign(now(), { attributes: { ...others, ...added }, imageUrl: added.imageUrl ?? null, version: now().version + 1 });
      return checked('PartnerProductDetail', now());
    };
    table[PUT_PICTURE(p.productId)] = picture(async (req) => ({ imageUrl: `https://img.peaket.example/production/picture-${now().version}`, imageAlt: (await formOf(req)).get('alt') }));
    table[DELETE_PICTURE(p.productId)] = picture(() => ({}));
    table[UPDATE(p.productId)] = async (req) => {
      const patch = (await contractOf('PartnerProductUpdate')).parse(JSON.parse(req.body));
      if (req.headers['if-match'] !== `"${now().version}"`) return STALE();
      const moved = 'linkedEventId' in patch && patch.linkedEventId !== now().linkedEventId;
      Object.assign(now(), patch, moved ? linkOf(patch.linkedEventId) : {}, { status: patch.status === 'PUBLISHED' ? (now().saleStartsAt && Date.parse(now().saleStartsAt) > Date.now() ? 'NOT_STARTED' : 'ON_SALE') : (patch.status ?? now().status), version: now().version + 1 });
      return checked('PartnerProductDetail', now());
    };
  };

  Object.assign(table, {
    ...(member ? { [SESSION]: ok(MEMBER) } : {}),
    [ITEMS]: (req) => {
      const q = queryOf(req);
      const wanted = q.get('status')?.split(',');
      const rows = db.items.filter((x) => (!wanted || wanted.includes(x.status)) && (!q.has('fulfillment') || q.get('fulfillment') === x.fulfillment) && (!q.has('orderNumber') || q.get('orderNumber') === x.orderNumber));
      return checked('PartnerMerchOrderItemPage', paged(rows, q, (x) => x.itemId, 50));
    },
    ...Object.assign({}, ...db.items.map(writesOf)),
    ...Object.fromEntries(db.items.filter((x) => x.fulfillment === 'DELIVERY').map((x) => [ADDRESS(x.orderId), () => checked('PartnerMerchDeliveryAddress', addressOf(Number(x.orderId.slice(0, 8)), { orderId: x.orderId, ...addresses[x.orderId] }))])),
    ...Object.fromEntries([...new Set(db.items.map((x) => x.orderId))].map((order) => [SHIP_ORDER(order), shipOrder(order)])),
    [IMPORT]: importFile,
    [PREVIEW]: previewFile,
    [PICKUP]: pickup,
    [STATS]: (req) => checked('PartnerMerchOrderStatsPage', stats(queryOf(req))),
    // 서버는 쪽을 나눈 뒤에 상태로 거른다(application/products.ts list). 그래서 한 줄도 없는 쪽에 다음 커서가 있을 수 있다
    [PRODUCTS]: (req) => {
      const q = queryOf(req);
      const rows = db.products.filter((p) => (!q.has('ticketLinked') || String(p.ticketLinked) === q.get('ticketLinked')) && (!q.has('q') || p.name.includes(q.get('q'))));
      const { items: page, nextCursor } = paged(rows, q, (p) => p.productId, 20);
      const wanted = q.get('status')?.split(',');
      return checked('PartnerProductPage', { items: page.filter((p) => !wanted || wanted.includes(p.status)).map(summaryOf), nextCursor });
    },
    [CREATE]: create,
    [PRODUCTIONS]: (req) => checked('PartnerProductionPage', paged(db.productions, queryOf(req), (p) => p.productionId, 20)),
    ...Object.fromEntries(Object.entries(rounds).map(([id, answer]) => [PRODUCTION(id), answer])),
    [STATEMENTS]: (req) => checked('ListPartnerProductSettlements200', { ...paged(db.statements, queryOf(req), (x) => x.statementId, 20), ...(awaiting === undefined ? {} : { awaitingSettlementAmount: awaiting }) }),
    // 이의는 멱등 키의 꼴만 보고 처음 답을 되풀이하지 않는다. 두 번째는 409 settlement-not-disputable다(settlements.ts dispute)
    ...Object.fromEntries(db.statements.map((x) => [DISPUTE(x.statementId), async (req) => {
      if (!UUID_V4.test(req.headers['idempotency-key'] ?? '')) return status(400)();
      const { reasonCode, detail } = (await contractOf('CreatePartnerSettlementDisputeBody')).parse(JSON.parse(req.body));
      if (reasonCode === 'OTHER' && !detail) return status(422, 'settlement-dispute-invalid')();
      if (x.status !== 'NOTIFIED') return status(409, 'settlement-not-disputable')();
      if (Date.parse(x.disputeDueAt) <= Date.now()) return status(409, 'settlement-dispute-window-closed')();
      x.status = 'DISPUTED';
      db.disputes += 1;
      return new Response(null, { status: 202 });
    }])),
  });
  db.products.forEach(addProduct);
  return { db, table, real: { ...table }, routes: { ...table, ...routes } };
}

const PAGES = {
  list: ['/products', '', 'products/page.tsx'],
  ship: ['/products', '?tab=ship', 'products/page.tsx'],
  settle: ['/products', '?tab=settle', 'products/page.tsx'],
  new: ['/products/new', '', 'products/new/page.tsx'],
  orders: ['/products/orders', '', 'products/orders/page.tsx'],
};
/**
 * 콘솔 안에서 상품 화면을 연다. page는 PAGES의 이름이거나 고칠 상품의 번호다.
 * 폭은 데스크톱(1280)이고, 휴대폰은 rest에 PHONE을 준다. 표와 카드를 함께 그려 클래스로 숨기든 폭을 보고 하나만 그리든 그 폭에 보이는 것만 찾는다.
 * 다시 보내기 사이의 무작위 기다림은 0으로 만든다(packages/api-client retry.ts의 지터)
 */
export const PHONE = { width: 375 };
export const TABLET = { width: 768 };
export async function openMerch(t, page, options = {}, rest = {}) {
  await Promise.all(SCHEMAS.map(contractOf));
  t.mock.method(Math, 'random', () => 0);
  const { db, table, real, routes } = merchServer(options);
  const [pathname, search, file, params = {}] = PAGES[page] ?? [`/products/${page}`, '', 'products/[id]/page.tsx', { id: page }];
  const s = await openPage(t, { pathname, search, file, params, routes, width: 1280, ...rest });
  /** 만든 상품의 경로는 만들고 나서 생긴다 */
  const known = new Set(Object.keys(table));
  const sync = () => {
    for (const [k, v] of Object.entries(table)) if (!known.has(k)) (known.add(k), (s.server.routes[k] = v), (s.real[k] = v));
  };
  return Object.assign(s, { db, real, sync });
}

/* ---------- 보낸 요청 ---------- */

export const callsOf = (s, route) => s.server.calls.filter((c) => `${c.method} ${c.path}` === route);
export const keysOf = (s, route) => callsOf(s, route).map((c) => c.headers['idempotency-key']);
/** 한 번 누른 일은 자동으로 다시 보낸 것까지 키가 하나다. 누른 일마다의 키를 차례로 준다 */
export const distinctKeys = (s, route) => [...new Set(keysOf(s, route))];
export const queries = (s, route) => callsOf(s, route).map((c) => Object.fromEntries(new URLSearchParams(c.query)));

/* ---------- 화면에서 찾기 ---------- */

export const MORE = /더 보기/;
export const AGAIN = /다시/;
export const LOADING = /불러오는 중|불러오고 있습니다|읽는 중/;
/** 사람이 보는 글에 그대로 나오면 안 되는 것: 서비스 이름, 계약의 코드, 빈 값 */
export const RAW = /[a-z]+-svc|\b(MERCH|PARKING|FAST_LANE|INVALID_FORMAT|NOT_FOUND|STATE_CONFLICT|DUPLICATE_IN_FILE|READY|SHIPPED|PICKED_UP|RETURN_REQUESTED|DISPUTED|NOTIFIED|ON_SALE|NOT_STARTED|GROSS_AMOUNT|ESCROW)\b|undefined|null|NaN|Invalid Date/;

/** 본문의 요소. 폭 때문에 숨은 것도 센다(표와 카드를 함께 그리면 둘 다) */
export const inMainAnyWidth = (s, pick) => s.all((n) => pick(n) && n.closest('main') !== null && !isHidden(n, null));
/** 표나 카드에 있는 '기념품 n호'의 번호. 표와 카드를 함께 그리면 둘이 같아야 한다 */
export function listed(s) {
  const groups = inMainAnyWidth(s, (n) => ['tbody', 'ul'].includes(n.tag) && !n.closest('[role="dialog"]') && /기념품 \d+호/.test(textOf(n))).map((box) => flat(box).filter((n) => ['tr', 'li'].includes(n.tag) && n.closest('tbody,ul') === box).map((n) => Number(/기념품 (\d+)호/.exec(textOf(n))?.[1])));
  const [first = [], ...others] = groups;
  for (const other of others) assert.deepEqual(other, first, '표와 카드 목록이 다르다');
  return first;
}
/** 한 그림(frame)에서 '기념품 n호'가 하나라도 표나 카드에 있는가 */
export const frameHasList = (frame) => flat(frame).some((n) => ['tbody', 'ul'].includes(n.tag) && /기념품 \d+호/.test(textOf(n)));
export const ready = (s, what = '목록') => s.until(() => listed(s).length > 0, what);
/** [ 더 보기 ]가 없어질 때까지 이어 읽는다 */
export async function readAll(s) {
  for (let i = 0; buttons(s, MORE).length > 0; i += 1) {
    assert.ok(i < 20, '[ 더 보기 ]가 끝나지 않는다');
    const before = s.server.calls.length;
    await s.click(button(s, MORE));
    await s.until(() => s.server.calls.length > before, '더 읽기');
    await s.settle();
  }
}

/** 이 상품의 줄에 있는 버튼 */
export function rowButton(s, n, name) {
  const [row] = inMain(s, (x) => ['tr', 'li'].includes(x.tag) && textOf(x).includes(thing(n)) && flat(x).some((b) => b.tag === 'button' && name.test(nameOf(b))));
  assert.ok(row, `${thing(n)}의 줄에 ${name} 버튼이 없다: ${s.shownText()}`);
  return flat(row).find((b) => b.tag === 'button' && name.test(nameOf(b)));
}

/** 끝까지 읽지 않았는데 읽은 수를 전체처럼 적은 곳. 수 앞뒤에 '지금까지·불러온·읽은·보이는·이상·+' 가운데 하나가 있으면 된다 */
export function claims(s, count) {
  const texts = inMainAnyWidth(s, () => true).flatMap((n) => [n.getAttribute('aria-label') ?? '', n.children.every((c) => typeof c === 'string') ? textOf(n) : '', ['p', 'span', 'caption', 'h2', 'h3'].includes(n.tag) ? textOf(n) : '']);
  const number = new RegExp(`.{0,16}(?<![\\d,])${count}\\s?(개|곳|건).{0,10}`);
  return [...new Set(texts.map(squash).map((x) => number.exec(x)?.[0]).filter((x) => x && !/지금까지|불러온|읽은|보이는|보고 있는|이상|\+/.test(x)))];
}

/** 지금 폭에 보이는 휴대폰 안내 카드(d5 §3.9): 두 글과 [링크 복사]를 함께 담은 가장 작은 자리 */
export const bigScreenNotices = (s) => {
  const found = inMain(s, (n) => /태블릿이나 데스크톱에서 합니다/.test(shownTextOf(n)) && /휴대폰에서는 (볼 수만|주문과 배송지를 보고 반품 도착을 확인할 수) 있습니다/.test(shownTextOf(n)) && flat(n).some((b) => b.tag === 'button' && /링크 복사/.test(nameOf(b)) && !isHidden(b)));
  return found.filter((n) => !found.some((x) => x !== n && n.contains(x)));
};

/** 꺼져 있으면 까닭을 본다: 버튼이나 그 칸이 aria-describedby로 보이는 글을 가리켜야 한다 */
export function offWithReason(s, words, ...nodes) {
  if (!isOff(nodes[0])) return false;
  assert.match(squash(nodes.map((n) => s.described(n)).join(' ')), words, `[${nameOf(nodes[0])}]을(를) 말없이 꺼 두었다`);
  return true;
}
/** 사람이 알아볼 오류: 알림이나, 칸이 가리키는 글 */
export const complaint = (s) => squash([alertsShown(s), ...s.shown((n) => /(^|\s)error-msg(\s|$)/.test(n.getAttribute('class') ?? '')).map(textOf), ...s.shown((n) => n.getAttribute('aria-invalid') === 'true').map((n) => s.described(n))].join(' '));

/** 성공을 알리는 글(role="status"). 읽는 중이라는 글은 뺀다 */
export const doneSaid = (s) => squash(s.shown((n) => n.getAttribute('role') === 'status' && !LOADING.test(textOf(n))).map(textOf).join(' | '));

/* ---------- 파일 ---------- */

export const HEAD = 'itemId,carrier,trackingNo';
export const csv = (...rows) => [HEAD, ...rows].join('\n');
export const fileOf = (bytes, name = '송장.csv') => new File([bytes], name, { type: 'text/csv', lastModified: 1 });
/** 엑셀 통합 문서(xlsx). 글자는 글자로, 수는 수로 저장한다 */
export function xlsx(...sheets) {
  const cell = (v) => (typeof v === 'number' ? `<c><v>${v}</v></c>` : `<c t="inlineStr"><is><t>${String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;')}</t></is></c>`);
  const NS = 'http://schemas.openxmlformats.org';
  const files = {
    '[Content_Types].xml': `<Types xmlns="${NS}/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>`,
    'xl/workbook.xml': `<workbook xmlns="${NS}/spreadsheetml/2006/main" xmlns:r="${NS}/officeDocument/2006/relationships"><sheets>${sheets.map((_, i) => `<sheet name="표${i + 1}" sheetId="${i + 1}" r:id="r${i + 1}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${NS}/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="r${i + 1}" Type="${NS}/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`,
    ...Object.fromEntries(sheets.map((rows, i) => [`xl/worksheets/sheet${i + 1}.xml`, `<worksheet xmlns="${NS}/spreadsheetml/2006/main"><sheetData>${rows.map((r, y) => `<row r="${y + 1}">${r.map((v, x) => cell(v).replace('<c', `<c r="${String.fromCharCode(65 + x)}${y + 1}"`)).join('')}</row>`).join('')}</sheetData></worksheet>`])),
  };
  const [parts, index] = [[], []];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const [path, raw] = [Buffer.from(name), Buffer.from(text)];
    const packed = deflateRawSync(raw);
    const common = Buffer.alloc(26);
    for (const [value, offset, size] of [[20, 0, 2], [8, 4, 2], [crc32(raw), 10, 4], [packed.length, 14, 4], [raw.length, 18, 4], [path.length, 22, 2]]) common.writeUIntLE(value, offset, size);
    const place = Buffer.alloc(14);
    place.writeUInt32LE(at, 10);
    parts.push(Buffer.from('PK\x03\x04', 'latin1'), common, path, packed);
    index.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), common, place, path);
    at += 30 + path.length + packed.length;
  }
  const end = Buffer.alloc(18);
  const size = index.reduce((sum, b) => sum + b.length, 0);
  for (const [value, offset, bytes] of [[Object.keys(files).length, 4, 2], [Object.keys(files).length, 6, 2], [size, 8, 4], [at, 12, 4]]) end.writeUIntLE(value, offset, bytes);
  return new File([Buffer.concat([...parts, ...index, Buffer.from('PK\x05\x06', 'latin1'), end])], '송장.xlsx');
}
let hangul;
/** 엑셀이 한글 윈도우에서 저장하는 글자 표(CP949). Node의 읽기는 완성형 2,350자까지만 안다 */
export function cp949(text) {
  if (!hangul) {
    hangul = new Map();
    const decoder = new TextDecoder('euc-kr');
    for (let a = 0xb0; a <= 0xc8; a += 1) for (let b = 0xa1; b <= 0xfe; b += 1) hangul.set(decoder.decode(new Uint8Array([a, b])), [a, b]);
  }
  return new Uint8Array([...text].flatMap((c) => (c.charCodeAt(0) < 0x80 ? [c.charCodeAt(0)] : (hangul.get(c) ?? assert.fail(`CP949 표에 없는 글자: ${c}`)))));
}
/** 보낸 송장 파일들의 글(UTF-8로 읽지 못하면 실패) */
export async function sentFiles(s) {
  return Promise.all(callsOf(s, IMPORT).map(async (c) => new TextDecoder('utf-8', { fatal: true }).decode(await (await new Response(c.body, { headers: { 'content-type': c.headers['content-type'] } }).formData()).get('file').arrayBuffer())));
}

export { alertsShown, button, buttons, dialogs, field, fields, isOff, nameOf, squash, textOf };
