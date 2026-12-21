// 시연 목록의 굿즈(로컬 전용, openapi shop): 목록·상세, 주문 → 결제 시도 → 접수 → 결과, 주문 내역·상세.
// 굿즈 결제는 티켓과 달리 구매 세션 서명이 없어 purchase.mjs의 길을 쓰지 않고 같은 계약 모양으로 짧게 둔다(ADR-0107 결정 4).
// 장바구니는 브라우저 저장소에만 있고 서버 경로가 없다. 굿즈 찜은 계약에 없다.
import { randomUUID } from 'node:crypto';
import { GOODS_LIST } from './demo-catalog.mjs';
import { DAY, HOUR, iso, kstDate, representative, uuidOf } from './demo-model.mjs';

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

export function createDemoShop({ model, now, seller, webOrigin, ownsEvent, accountPhone = () => '01012341234' }) {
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

  function listProducts({ url, send, paged }) {
    const type = url.searchParams.get('type');
    const eventId = url.searchParams.get('linkedEventId');
    const linked = eventId === null ? undefined : model.find(eventId)?.p;
    const shown = goods.filter((g) => (type === null || type === 'MERCH') && (eventId === null || g.p === linked));
    return send(200, paged(shown, 20, summary));
  }

  /** 주문할 수 없는 까닭([상태 코드, 오류 이름, 제목]). 없으면 null */
  function refusalOf(body, lines) {
    const pickup = body.fulfillment === 'PICKUP';
    if (lines.some((l) => !l.g || !l.g.ways.includes(body.fulfillment))) return [422, 'merch-product-unavailable', '주문할 수 없는 상품이 있습니다'];
    if (lines.some((l) => l.quantity > l.g.limit)) return [422, 'merch-quantity-limit-exceeded', '계정당 살 수 있는 수량을 넘었습니다'];
    if (lines.some((l) => l.quantity > l.g.left)) return [409, 'merch-sold-out', '남은 수량이 모자랍니다'];
    if (lines.some((l) => l.g.holders && !ownsEvent(l.g.p))) return [422, 'merch-product-unavailable', '티켓이 있어야 살 수 있는 상품입니다'];
    if (lines.some((l) => SIZED.has(l.g.shape) && !l.options?.['사이즈'])) return [422, 'merch-options-invalid', '사이즈를 골라 주세요'];
    if (!pickup && body.consents?.provisionToSeller !== true) return [422, 'consent-required', '배송 정보 제공 동의가 필요합니다'];
    if (!pickup && body.consents.consentVersion !== CONSENT_VERSION) return [422, 'consent-version-outdated', '동의 문안이 바뀌었습니다'];
    const slot = pickup ? pickupSlotOf(body.pickupSlotId, lines) : undefined;
    if (pickup && (!slot || (slot.ticketHoldersOnly && !ownsEvent(lines[0].g.p)))) return [422, 'pickup-slot-unavailable', '고를 수 없는 수령 시간대입니다'];
    return null;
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

  function createOrder({ req, send, problem, badRequest, readJson }) {
    void readJson(req).then((b) => {
      const key = String(req.headers['idempotency-key'] ?? '');
      const created = (o) => ({ orderId: o.orderId, fulfillment: o.fulfillment, paymentStore: o.paymentStore, stockReservedUntil: o.stockReservedUntil });
      if (orderKeys.has(key)) return send(201, created(orders.get(orderKeys.get(key))));
      if (!b || !Array.isArray(b.items) || b.items.length === 0 || !['DELIVERY', 'PICKUP'].includes(b.fulfillment)) return badRequest();
      const lines = b.items.map((it) => ({ g: byId.get(it?.productId), quantity: Number(it?.quantity), options: it?.options }));
      if (lines.some((l) => !Number.isInteger(l.quantity) || l.quantity < 1)) return badRequest();
      const refusal = refusalOf(b, lines);
      if (refusal) return problem(...refusal);
      const d = b.delivery;
      // 받는 분 연락처는 계정 등록 번호다(본문 번호는 쓰지 않는다, ADR-0503)
      const phone = accountPhone();
      if (b.fulfillment === 'DELIVERY' && !phone) return problem(422, 'contact-required', '연락처를 등록해 주세요');
      const delivery = b.fulfillment === 'DELIVERY' ? { recipientName: String(d?.recipientName ?? ''), recipientPhoneMasked: `${phone.slice(0, 3)}-****-${phone.slice(-4)}`, address: [d?.postalCode, d?.address, d?.addressDetail].filter(Boolean).join(' ') } : null;
      const order = addOrder({ fulfillment: b.fulfillment, lines, slot: b.fulfillment === 'PICKUP' ? pickupSlotOf(b.pickupSlotId, lines) : undefined, delivery, at: now() });
      for (const l of lines) l.g.left -= l.quantity;
      if (key) orderKeys.set(key, order.orderId);
      return send(201, created(order));
    });
  }

  /** 주문을 찾아 넘긴다. 없으면 404 */
  const withOrder = (handler) => (ctx) => {
    const order = orders.get(ctx.params[0]);
    return order ? handler(ctx, order) : ctx.problem(404, 'not-found', '찾을 수 없습니다');
  };

  function startPayment({ send, problem }, order) {
    if (order.status !== 'CREATED') return problem(409, 'payment-already-accepted', '이미 접수했습니다');
    if (Date.parse(order.stockReservedUntil) <= now()) return problem(409, 'order-expired', '주문이 끝났습니다');
    const attemptId = randomUUID();
    order.attempts.push(attemptId);
    const back = `${webOrigin}/shop/checkout/return?order=${encodeURIComponent(order.orderId)}&pg=SIMULATOR`;
    const [first] = order.items;
    const orderName = order.items.length > 1 ? `${first.name} 외 ${order.items.length - 1}건` : first.name;
    return send(201, { attemptId, pg: 'SIMULATOR', switched: false, allowedPayMethods: ['CARD'], checkout: { clientKey: 'sim_ck_mock', customerKey: 'mock-customer', orderId: order.orderId, orderName, amount: order.totalAmount, successUrl: back, failUrl: back } });
  }

  function acceptPayment({ req, send, problem, readJson }, order) {
    void readJson(req).then((b) => {
      if (order.status !== 'CREATED' || order.accepted) return problem(409, 'payment-already-accepted', '이미 접수했습니다');
      if (b?.attemptId !== undefined && b.attemptId !== order.attempts.at(-1)) return problem(409, 'payment-attempt-mismatch', '결제 시도가 맞지 않습니다');
      if (b?.amount !== order.totalAmount) return problem(400, 'invalid-request', '금액이 맞지 않습니다');
      order.accepted = true;
      return send(202, { orderId: order.orderId, status: 'ACCEPTED' });
    });
  }

  /** 첫 조회는 확인 중, 다음 조회부터 결제 완료(purchase.mjs와 같은 흉내) */
  function paymentStatus({ send, problem }, order) {
    if (order.status === 'PAID') return send(200, { status: 'PAID', pg: 'SIMULATOR' });
    if (!order.accepted) return problem(409, 'payment-not-accepted', '결제를 접수하지 않았습니다');
    order.polls += 1;
    if (order.polls > 1) order.status = 'PAID';
    return send(200, { status: order.polls > 1 ? 'PAID' : 'ACCEPTED', pg: 'SIMULATOR' });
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

  return {
    goods,
    seedOrders,
    routes: [
      ['GET', /^\/v1\/shop\/products$/, listProducts],
      ['GET', /^\/v1\/shop\/products\/([^/]+)$/, ({ params, send, problem }) => {
        const g = byId.get(params[0]);
        return g ? send(200, detail(g)) : problem(404, 'not-found', '찾을 수 없습니다');
      }],
      ['GET', /^\/v1\/shop\/orders$/, ({ send, paged }) => {
        const shown = [...orders.values()].filter((o) => o.status === 'PAID').sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
        return send(200, paged(shown, 20, orderSummary));
      }, 'fan'],
      ['POST', /^\/v1\/shop\/orders$/, createOrder, 'fan'],
      ['GET', /^\/v1\/shop\/orders\/([^/]+)$/, withOrder(({ send }, o) => send(200, orderDetail(o))), 'fan'],
      ['POST', /^\/v1\/shop\/orders\/([^/]+)\/payments$/, withOrder(startPayment), 'fan'],
      ['POST', /^\/v1\/shop\/orders\/([^/]+)\/payment-acceptance$/, withOrder(acceptPayment), 'fan'],
      ['GET', /^\/v1\/shop\/orders\/([^/]+)\/payment-status$/, withOrder(paymentStatus), 'fan'],
    ],
  };
}
