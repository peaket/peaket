// 시연 목록의 굿즈(로컬 전용, openapi shop): 목록·상세, 주문 → 결제 시도 → 접수 → 결과, 주문 내역·상세.
// 굿즈 결제는 티켓과 달리 구매 세션 서명이 없어 purchase/의 길을 쓰지 않고 같은 계약 모양으로 짧게 둔다(ADR-0107 결정 4).
// 장바구니는 브라우저 저장소에만 있고 서버 경로가 없다. 굿즈 찜은 계약에 없다.
import { randomUUID } from 'node:crypto';
import { http } from 'msw';
import { pageOf, respond } from './demo-http.mjs';
import { GOODS_LIST } from './demo-catalog.mjs';
import { DAY, HOUR, iso, kstDate, representative, uuidOf } from './demo-model.mjs';
import { badRequest } from './shared/problem.ts';
import { reject } from './shared/rejection.ts';
import { readJson } from './shared/request.ts';

const SHIPPING_FEE = 3000;
const RESERVE_MS = 15 * 60_000;
const CONSENT_VERSION = '2026-10-30';
/** 이 수보다 적게 남은 상품만 한정 수량으로 보인다 */
const LIMITED_BELOW = 100;
const SIZED = new Set(['hoodie', 'tshirt']);

/** 연결 공연 첫 회차의 현장 수령 시간대 셋(마지막은 티켓 소지자 전용) */
function slotsOf(key, round) {
  const slot = (n, from, to, holders) => ({ pickupSlotId: uuidOf(`slot:${key}:${n}`), eventId: round.eventId, startsAt: iso(round.startsAt - from * HOUR), endsAt: iso(round.startsAt - to * HOUR), ticketHoldersOnly: holders });
  return [slot(1, 4, 3, false), slot(2, 3, 2, false), slot(3, 2, 1, true)];
}

export function createDemoShop({ model, now, seller, webOrigin, ownsEvent, accountOf, signedIn }) {
  const goods = GOODS_LIST.map((g) => ({ ...g, productId: uuidOf(`goods:${g.key}`), p: model.byKey.get(g.link), left: g.stock, limited: g.stock < LIMITED_BELOW }));
  const byId = new Map(goods.map((g) => [g.productId, g]));
  /** 주문 ID → 주문(내역·결제 진행) */
  const orders = new Map();
  /** 멱등 키 → 주문 ID */
  const orderKeys = new Map();
  let serial = 41;

  /** 목록 카드(계약 ShopProductSummary) */
  function summary(g) {
    const round = representative(g.p, now());
    return {
      productId: g.productId,
      type: 'MERCH',
      name: g.name,
      imageUrl: `{MOCK}/img/goods-${g.key}`,
      imageAlt: `${g.name} 상품 사진`,
      price: g.price,
      shippingFee: g.ways.includes('DELIVERY') ? SHIPPING_FEE : null,
      fulfillments: g.ways,
      sellerName: seller.legalName,
      saleStatus: g.left > 0 ? 'ON_SALE' : 'SOLD_OUT',
      limitedQuantity: g.limited ? Math.max(LIMITED_BELOW, g.stock) : null,
      remainingQuantity: g.limited ? g.left : null,
      perAccountLimit: g.limit,
      ticketHoldersOnly: g.holders,
      linkedEventId: round.eventId,
      linkedEventStartsAt: iso(round.startsAt),
      queueRequired: false,
    };
  }

  /** 상세(계약 ShopProduct) */
  function detail(g) {
    const round = representative(g.p, now());
    return {
      ...summary(g),
      descriptionText: `${g.text}\n\n${g.p.title} 공식 상품입니다.`,
      schemaVersion: 1,
      attributes: {},
      options: SIZED.has(g.shape) ? [{ name: '사이즈', values: ['S', 'M', 'L', 'XL'] }] : [],
      saleStartsAt: iso(model.at(-30, 12)),
      saleEndsAt: iso(g.p.rounds.at(-1).startsAt),
      returnShippingFee: g.ways.includes('DELIVERY') ? SHIPPING_FEE : null,
      transferable: false,
      pickupSlots: g.ways.includes('PICKUP') ? slotsOf(g.key, round) : [],
      seller,
    };
  }

  function productsOf(query) {
    const type = query.get('type');
    const eventId = query.get('linkedEventId');
    const linked = eventId === null ? undefined : model.find(eventId)?.p;
    return goods.filter((g) => (type === null || type === 'MERCH') && (eventId === null || g.p === linked));
  }

  /** 주문할 수 없으면 거절한다 */
  function assertOrderable(body, lines) {
    const pickup = body.fulfillment === 'PICKUP';
    if (lines.some((l) => !l.g || !l.g.ways.includes(body.fulfillment))) reject('merch-product-unavailable');
    if (lines.some((l) => l.quantity > l.g.limit)) reject('merch-quantity-limit-exceeded');
    if (lines.some((l) => l.quantity > l.g.left)) reject('merch-sold-out');
    if (lines.some((l) => l.g.holders && !ownsEvent(l.g.p))) reject('merch-product-unavailable');
    if (lines.some((l) => SIZED.has(l.g.shape) && !l.options?.['사이즈'])) reject('merch-options-invalid');
    if (!pickup && body.consents?.provisionToSeller !== true) reject('consent-required');
    if (!pickup && body.consents.consentVersion !== CONSENT_VERSION) reject('consent-version-outdated');
    const slot = pickup ? pickupSlotOf(body.pickupSlotId, lines) : undefined;
    if (pickup && (!slot || (slot.ticketHoldersOnly && !ownsEvent(lines[0].g.p)))) reject('pickup-slot-unavailable');
  }
  const pickupSlotOf = (id, lines) => detail(lines[0].g).pickupSlots.find((s) => s.pickupSlotId === id);

  /** 주문 한 건을 만들어 둔다 */
  function addOrder({ orderId = randomUUID(), fulfillment, lines, slot, delivery, at, status = 'CREATED', itemStatus = 'READY', shipment = null }) {
    serial += 1;
    const items = lines.map((l, i) => ({ itemId: uuidOf(`${orderId}:${i}`), productId: l.g.productId, name: l.g.name, quantity: l.quantity, status: itemStatus, unitPrice: l.g.price, options: l.options ?? {}, shipment, pickedUpAt: null, cancellable: itemStatus === 'READY', returnable: itemStatus === 'DELIVERED', returnDueAt: null }));
    const shippingFee = fulfillment === 'DELIVERY' ? SHIPPING_FEE : 0;
    const order = {
      orderId,
      orderNumber: `M${kstDate(at).slice(2).replaceAll('-', '')}${String(serial).padStart(6, '0')}`,
      fulfillment,
      status,
      paymentStore: fulfillment === 'DELIVERY' ? 'ESCROW' : 'STANDARD',
      escrow: false,
      totalAmount: lines.reduce((n, l) => n + l.g.price * l.quantity, shippingFee),
      shippingFee,
      items,
      pickupWindow: slot ? { startsAt: slot.startsAt, endsAt: slot.endsAt } : null,
      pickupVoucher: slot ? { code: `PK-${orderId.slice(0, 8).toUpperCase()}` } : null,
      delivery,
      createdAt: iso(at),
      stockReservedUntil: iso(at + RESERVE_MS),
      attempts: [],
      polls: 0,
    };
    orders.set(orderId, order);
    return order;
  }

  const receiptOf = (o) => ({ orderId: o.orderId, fulfillment: o.fulfillment, paymentStore: o.paymentStore, stockReservedUntil: o.stockReservedUntil });
  const orderOf = (orderId) => orders.get(orderId) ?? reject('not-found');

  /** 주문 본문의 상품 줄. 꼴이 틀리면 undefined */
  function linesOf(b) {
    if (!b || !Array.isArray(b.items) || b.items.length === 0 || !['DELIVERY', 'PICKUP'].includes(b.fulfillment)) return undefined;
    const lines = b.items.map((it) => ({ g: byId.get(it?.productId), quantity: Number(it?.quantity), options: it?.options }));
    return lines.every((l) => Number.isInteger(l.quantity) && l.quantity >= 1) ? lines : undefined;
  }

  /** 받는 분 연락처는 계정 등록 번호다(본문 번호는 쓰지 않는다, ADR-0503) */
  function deliveryOf(d, phone) {
    if (!phone) reject('contact-required');
    return { recipientName: String(d?.recipientName ?? ''), recipientPhoneMasked: `${phone.slice(0, 3)}-****-${phone.slice(-4)}`, address: [d?.postalCode, d?.address, d?.addressDetail].filter(Boolean).join(' ') };
  }

  function createOrder({ body, lines, idempotencyKey, phone }) {
    assertOrderable(body, lines);
    const pickup = body.fulfillment === 'PICKUP';
    const order = addOrder({ fulfillment: body.fulfillment, lines, slot: pickup ? pickupSlotOf(body.pickupSlotId, lines) : undefined, delivery: pickup ? null : deliveryOf(body.delivery, phone), at: now() });
    for (const l of lines) l.g.left -= l.quantity;
    if (idempotencyKey) orderKeys.set(idempotencyKey, order.orderId);
    return receiptOf(order);
  }

  function startPayment(order) {
    if (order.status !== 'CREATED') reject('payment-already-accepted');
    if (Date.parse(order.stockReservedUntil) <= now()) reject('order-expired');
    const attemptId = randomUUID();
    order.attempts.push(attemptId);
    const back = `${webOrigin}/shop/checkout/return?order=${encodeURIComponent(order.orderId)}&pg=SIMULATOR`;
    const [first] = order.items;
    const orderName = order.items.length > 1 ? `${first.name} 외 ${order.items.length - 1}건` : first.name;
    return { attemptId, pg: 'SIMULATOR', switched: false, allowedPayMethods: ['CARD'], checkout: { clientKey: 'sim_ck_mock', customerKey: 'mock-customer', orderId: order.orderId, orderName, amount: order.totalAmount, successUrl: back, failUrl: back } };
  }

  function acceptPayment(order, payment) {
    if (order.status !== 'CREATED' || order.accepted) reject('payment-already-accepted');
    if (payment?.attemptId !== undefined && payment.attemptId !== order.attempts.at(-1)) reject('payment-attempt-mismatch');
    if (payment?.amount !== order.totalAmount) reject('invalid-request');
    order.accepted = true;
    return { orderId: order.orderId, status: 'ACCEPTED' };
  }

  /** 첫 조회는 확인 중, 다음 조회부터 결제 완료(티켓 결제와 같은 흉내) */
  function paymentStatus(order) {
    if (order.status === 'PAID') return { status: 'PAID', pg: 'SIMULATOR' };
    if (!order.accepted) reject('payment-not-accepted');
    order.polls += 1;
    if (order.polls > 1) order.status = 'PAID';
    return { status: order.polls > 1 ? 'PAID' : 'ACCEPTED', pg: 'SIMULATOR' };
  }

  const brief = ({ itemId, productId, name, quantity, status }) => ({ itemId, productId, name, quantity, status });
  const orderSummary = (o) => ({ orderId: o.orderId, orderNumber: o.orderNumber, fulfillment: o.fulfillment, status: o.status, paymentStore: o.paymentStore, escrow: o.escrow, totalAmount: o.totalAmount, items: o.items.map(brief), pickupWindow: o.pickupWindow, createdAt: o.createdAt });
  const orderDetail = (o) => ({
    ...orderSummary(o),
    items: o.items,
    shippingFee: o.shippingFee,
    stockReservedUntil: o.status === 'CREATED' ? o.stockReservedUntil : null,
    purchaseConfirmedAt: null,
    delivery: o.delivery,
    pickupVoucher: o.status === 'PAID' ? o.pickupVoucher : null,
    returnPolicy: { returnShippingFee: SHIPPING_FEE, returnAddress: seller.address },
    refunds: [],
    seller,
  });

  /** 처음부터 있는 주문 둘: 택배로 온 티셔츠, 현장에서 받을 프로그램북 */
  function seedOrders(orderIds) {
    const line = (key, quantity, options) => ({ g: goods.find((g) => g.key === key), quantity, options });
    const program = line('garden-program', 2);
    const at = now();
    addOrder({ orderId: orderIds['redzone-tshirt'], fulfillment: 'DELIVERY', lines: [line('redzone-tshirt', 1, { 사이즈: 'L' })], delivery: { recipientName: '지민', recipientPhoneMasked: '010-****-1234', address: '04000 서울 어딘가 1, 3층' }, at: at - 4 * DAY, status: 'PAID', itemStatus: 'SHIPPED', shipment: { carrier: '피켓택배', trackingNo: '6402-1188-0235', deliveredAt: null } });
    addOrder({ orderId: orderIds['garden-program'], fulfillment: 'PICKUP', lines: [program], slot: detail(program.g).pickupSlots[0], delivery: null, at: at - 10 * DAY, status: 'PAID' });
  }

  const paidOrders = () => [...orders.values()].filter((o) => o.status === 'PAID').sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

  return {
    goods,
    seedOrders,
    handlers: [
      http.get('/v1/shop/products', respond(({ request }) => pageOf(request, productsOf(new URL(request.url).searchParams), 20, summary))),
      http.get('/v1/shop/products/:productId', respond(({ params }) => detail(byId.get(params.productId) ?? reject('not-found')))),
      http.get('/v1/shop/orders', signedIn(respond(({ request }) => pageOf(request, paidOrders(), 20, orderSummary)))),
      http.post('/v1/shop/orders', signedIn(respond(async ({ request }) => {
        const idempotencyKey = request.headers.get('idempotency-key') ?? '';
        const body = await readJson(request);
        if (orderKeys.has(idempotencyKey)) return receiptOf(orders.get(orderKeys.get(idempotencyKey)));
        const lines = linesOf(body);
        return lines ? createOrder({ body, lines, idempotencyKey, phone: accountOf(request).accountPhone }) : badRequest();
      }, 201))),
      http.get('/v1/shop/orders/:orderId', signedIn(respond(({ params }) => orderDetail(orderOf(params.orderId))))),
      http.post('/v1/shop/orders/:orderId/payments', signedIn(respond(({ params }) => startPayment(orderOf(params.orderId)), 201))),
      http.post('/v1/shop/orders/:orderId/payment-acceptance', signedIn(respond(async ({ request, params }) => acceptPayment(orderOf(params.orderId), await readJson(request)), 202))),
      http.get('/v1/shop/orders/:orderId/payment-status', signedIn(respond(({ params }) => paymentStatus(orderOf(params.orderId))))),
    ],
  };
}
