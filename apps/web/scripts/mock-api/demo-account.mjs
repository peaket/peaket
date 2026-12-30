// 시연 목록의 로그인 뒤 화면 자료(로컬 전용): 내 티켓 4장, 예매 주문 3건(굿즈 2건은 demo-shop.mjs), 문의 4건, 계정 설정.
// 가짜 결제를 마친 주문(purchase/)은 티켓·주문 내역에 이어 붙인다. 취소·새 문의·동의 변경은 메모리에만 남는다.
import { randomUUID } from 'node:crypto';
import { http } from 'msw';
import { pageOf, respond } from './demo-http.mjs';
import { DAY, HOUR, iso, kstDate, representative, timeText, uuidOf } from './demo-model.mjs';
import { badRequest } from './shared/problem.ts';
import { reject } from './shared/rejection.ts';
import { readJson } from './shared/request.ts';

const REFUND_DAYS = 3;
const INQUIRY_CATEGORIES = new Set(['BOOKING_PAYMENT', 'CANCEL_REFUND', 'TRANSFER', 'ENTRY', 'ACCOUNT', 'AUTOMATED_DECISION', 'SELLER_DISPUTE', 'MINOR_CONTRACT_CANCEL', 'MERCH', 'MODERATION_APPEAL', 'RESALE_POST_REPORT', 'OTHER']);
const graphemes = (v) => [...new Intl.Segmenter('ko', { granularity: 'grapheme' }).segment(String(v ?? '').normalize('NFC').trim())].length;

/** 처음부터 있는 티켓·주문·문의의 고정 ID(알림의 주소도 이 값을 쓴다) */
export const SEED_IDS = {
  ticketIds: Object.fromEntries(['redzone-tour', 'swan', 'ferris'].map((k) => [k, uuidOf(`ticket:${k}`)])),
  orderIds: Object.fromEntries(['redzone-tour', 'jazz-night', 'ferris', 'redzone-tshirt', 'garden-program'].map((k) => [k, uuidOf(`order:${k}`)])),
  inquiryIds: Object.fromEntries(['parking', 'exchange', 'receipt', 'wheelchair'].map((k) => [k, uuidOf(`inquiry:${k}`)])),
};

const bookingNumber = (at, n) => `${kstDate(at).replaceAll('-', '')}${String(n).padStart(5, '0')}`;

/** 취소 공제율(POL-032 기본 공제표의 줄인 꼴): 공연일까지 남은 달력일로 고른다 */
function deductionOf(daysBefore) {
  if (daysBefore >= 10) return [0, '공연일 10일 전까지 취소'];
  if (daysBefore >= 7) return [0.1, '공연일 9일~7일 전 취소'];
  if (daysBefore >= 3) return [0.2, '공연일 6일~3일 전 취소'];
  if (daysBefore >= 1) return [0.3, '공연일 2일~1일 전 취소'];
  return [0.9, '공연 당일 취소'];
}

/** 예매(주문 + 티켓). seats의 값: { seatLabel, tierName, unitPrice, gateZone, ticketId } */
function createBookings({ model, now, seller, purchased, signedIn }) {
  const { ticketIds, orderIds } = SEED_IDS;
  const roundOf = (key, i = 0) => {
    const p = model.byKey.get(key);
    return { p, round: p.rounds[i] };
  };
  const seat = (ticketId, seatLabel, tier, gateZone) => ({ ticketId, seatLabel, tierName: tier.name, unitPrice: tier.price, gateZone });
  const redzone = roundOf('redzone-tour');
  const ferris = roundOf('ferris', 1);
  const jazz = roundOf('jazz-night');
  const swan = roundOf('swan');
  const seeds = [
    { orderId: orderIds['redzone-tour'], ...redzone, at: model.at(-2, 10, 12), number: 218, seats: [seat(ticketIds['redzone-tour'], 'A구역 7열 12번', redzone.p.tiers[1], '동문'), seat(uuidOf('ticket:redzone-tour:2'), 'A구역 7열 13번', redzone.p.tiers[1], '동문')] },
    { orderId: orderIds['jazz-night'], ...jazz, at: model.at(-12, 21, 5), number: 64, seats: [seat(uuidOf('ticket:jazz-night'), 'D구역 2열 5번', jazz.p.tiers[2], '정문')] },
    { orderId: orderIds.ferris, ...ferris, at: model.at(-33, 14, 3), number: 31, seats: [seat(ticketIds.ferris, 'D구역 4열 9번', ferris.p.tiers[2], '남문')], enteredAt: model.at(-19, 16, 20) },
  ];
  /** 받은 티켓(주문은 보낸 사람에게 있다) */
  const received = { orderId: null, ...swan, at: model.at(-1, 9), number: null, from: '하늘', seats: [seat(ticketIds.swan, 'B구역 3열 8번', swan.p.tiers[0], '정문')] };

  /** 가짜 결제를 마친 주문 → 같은 모양 */
  const fromPurchase = (o) => {
    const hit = model.find(o.eventId);
    if (!hit) return [];
    const tierName = (id) => hit.p.tiers.find((t) => t.tierId === id)?.name ?? '좌석';
    return [{ orderId: o.orderId, ...hit, at: o.at, number: 900 + Math.floor(o.at / 1000) % 9000, seats: o.seats.map((s, i) => ({ ticketId: uuidOf(`ticket:${o.orderId}:${i + 1}`), seatLabel: s.label, tierName: tierName(s.tierId), unitPrice: s.price, gateZone: '동문' })) }];
  };
  /** 취소한 티켓 ID → 취소한 시각. 처음부터 있는 재즈의 밤은 이미 취소한 예매다 */
  const cancelled = new Map([[uuidOf('ticket:jazz-night'), model.at(-7, 9, 40)]]);
  const isCancelled = (s) => cancelled.has(s.ticketId);
  const statusOf = (b) => (b.seats.every(isCancelled) ? 'REFUNDED' : b.seats.some(isCancelled) ? 'PARTIALLY_REFUNDED' : 'CONFIRMED');
  const bookings = () => [...purchased().flatMap(fromPurchase), ...seeds].sort((a, b) => b.at - a.at);
  const amountOf = (b) => b.seats.reduce((n, s) => n + s.unitPrice, 0);

  function quoteOf(b, s) {
    const daysBefore = Math.max(0, Math.round((Date.parse(kstDate(b.round.startsAt)) - Date.parse(kstDate(now()))) / DAY));
    const within24h = now() - b.at < DAY && daysBefore >= 1;
    const [rate, text] = within24h ? [0, '예매 후 24시간 안 취소'] : deductionOf(daysBefore);
    const deductionAmount = Math.floor(s.unitPrice * rate);
    return { ticketId: s.ticketId, daysBefore, within24h, deductionRate: rate, basis: text, ticketPrice: s.unitPrice, deductionAmount, refundAmount: s.unitPrice - deductionAmount, refundAfterEntryClose: false, refundAccountRequired: false };
  }

  /** 계약 Ticket */
  function ticketOf(b, s) {
    const entryOpensAt = b.round.startsAt - HOUR;
    return {
      ticketId: s.ticketId,
      eventId: b.round.eventId,
      seatLabel: s.seatLabel,
      gateZone: s.gateZone,
      status: isCancelled(s) ? 'REFUNDED' : 'ISSUED',
      transferable: !isCancelled(s) && !b.from && now() < entryOpensAt - HOUR,
      transferLocked: false,
      transferLockExpiresAt: null,
      transferDeadline: iso(entryOpensAt - HOUR),
      cancelDeadline: iso(b.round.startsAt),
      eventTitle: b.p.title,
      placeName: b.p.place.name,
      eventStartsAt: iso(b.round.startsAt),
      entryOpensAt: iso(entryOpensAt),
      receivedFromNickname: b.from ?? null,
      bookingNumber: b.number === null ? null : bookingNumber(b.at, b.number),
      pendingTransfer: null,
      enteredAt: b.enteredAt ? iso(b.enteredAt) : null,
    };
  }
  /** 쓸 수 있거나 지난 티켓(취소한 티켓은 주문 내역에만 남는다). 공연이 가까운 차례 */
  const tickets = () => [received, ...bookings()].flatMap((b) => b.seats.filter((s) => !isCancelled(s)).map((s) => ({ b, s })));

  const tiersOf = (b) => [...new Set(b.seats.map((s) => s.tierName))].map((tierName) => ({ tierName, quantity: b.seats.filter((s) => s.tierName === tierName).length }));
  /** 계약 OrderSummary */
  const orderSummary = (b) => ({
    orderId: b.orderId,
    bookingNumber: bookingNumber(b.at, b.number),
    eventId: b.round.eventId,
    eventTitle: b.p.title,
    eventStartsAt: iso(b.round.startsAt),
    tiers: tiersOf(b),
    amount: amountOf(b),
    status: statusOf(b),
    issueDelayed: false,
    failureReason: null,
    refundPending: false,
    virtualAccount: null,
    createdAt: iso(b.at),
  });
  const cancellationsOf = (b) => b.seats.filter(isCancelled).map((s) => ({ cancellationId: uuidOf(`cancellation:${s.ticketId}`), ticketId: s.ticketId, requestedAt: iso(cancelled.get(s.ticketId)), deductionAmount: 0, refundAmount: s.unitPrice, refundDueAt: iso(cancelled.get(s.ticketId) + REFUND_DAYS * DAY), status: 'REFUNDED', refundAccountRequired: false }));
  /** 계약 OrderDetail */
  const orderDetail = (b) => ({
    ...orderSummary(b),
    placeName: b.p.place.name,
    entryOpensAt: iso(b.round.startsAt - HOUR),
    seats: b.seats.map((s) => ({ seatLabel: s.seatLabel, tierName: s.tierName, unitPrice: s.unitPrice, gateZone: s.gateZone, ticketId: s.ticketId })),
    payment: { method: '카드', cardLast4: '4242', pg: 'SIMULATOR' },
    cancellations: cancellationsOf(b),
    compensation: null,
    seller,
  });

  const ticketById = (ticketId) => tickets().find((t) => t.s.ticketId === ticketId) ?? reject('not-found');
  const bookingById = (orderId) => bookings().find((b) => b.orderId === orderId) ?? reject('not-found');

  function cancelTicket(ticketId) {
    const { b, s } = ticketById(ticketId);
    // 받은 티켓은 결제한 사람만 취소할 수 있다
    if (b.from) reject('forbidden');
    if (b.round.startsAt <= now()) reject('cancel-deadline-passed');
    const { refundAmount } = quoteOf(b, s);
    cancelled.set(s.ticketId, now());
    return { cancellationId: uuidOf(`cancellation:${s.ticketId}`), status: 'REFUNDED', refundAmount, refundAccountRequired: false };
  }

  /** 표마다 결과를 준다. 한 장이 거절돼도 나머지는 이어 간다(ADR-0672) */
  function cancelTickets({ tickets: asked }) {
    if (!Array.isArray(asked) || asked.length === 0) return badRequest();
    return {
      results: asked.map(({ ticketId }) => {
        try {
          return { ticketId, cancellation: cancelTicket(ticketId) };
        } catch (e) {
          return { ticketId, problem: e.reason };
        }
      }),
    };
  }

  return {
    ownsEvent: (p) => tickets().some((t) => t.b.p === p),
    handlers: [
      http.get('/v1/tickets', signedIn(respond(({ request }) => pageOf(request, tickets(), 20, ({ b, s }) => ticketOf(b, s))))),
      http.get('/v1/tickets/:ticketId', signedIn(respond(({ params }) => {
        const { b, s } = ticketById(params.ticketId);
        return { ...ticketOf(b, s), seller };
      }))),
      http.get('/v1/tickets/:ticketId/cancellation-quote', signedIn(respond(({ params }) => {
        const { b, s } = ticketById(params.ticketId);
        return quoteOf(b, s);
      }))),
      http.post('/v1/tickets/:ticketId/cancellation', signedIn(respond(({ params }) => cancelTicket(params.ticketId), 202))),
      http.post('/v1/ticket-cancellations', signedIn(respond(async ({ request }) => cancelTickets(await readJson(request)), 202))),
      http.get('/v1/tickets/:ticketId/addons', signedIn(respond(({ params }) => {
        ticketById(params.ticketId);
        return { items: [], nextCursor: null };
      }))),
      http.get('/v1/orders', signedIn(respond(({ request }) => pageOf(request, bookings(), 20, orderSummary)))),
      http.get('/v1/orders/:orderId', signedIn(respond(({ params }) => orderDetail(bookingById(params.orderId))))),
    ],
  };
}

/** 문의(계약 Inquiry). 최근 순 */
function inquiryHandlers({ model, now, signedIn }) {
  const { inquiryIds } = SEED_IDS;
  const said = (kind, at, body) => ({ messageId: randomUUID(), authorKind: kind === 'MESSAGE' ? 'FAN' : 'AGENT', authorDisplay: kind === 'MESSAGE' ? '팬' : '피켓 고객센터', kind, body, createdAt: iso(at) });
  /** 접수 번호 Q-YYMM-NNNN(계약 Inquiry.number) */
  const numberOf = (at, n) => `Q-${kstDate(at).slice(2, 7).replace('-', '')}-${String(n).padStart(4, '0')}`;
  const redzone = representative(model.byKey.get('redzone-tour'), now());
  const items = [
    {
      inquiryId: inquiryIds.parking, number: numberOf(now(), 118), category: 'ENTRY', title: '공연 당일 주차 할인을 받을 수 있나요?', status: 'ANSWERED', hasNewAnswer: true,
      orderRef: bookingNumber(model.at(-2, 10, 12), 218), orderSummary: `레드존 전국 투어 - 서울 · ${timeText(redzone.startsAt)} · S석 1매`, createdAt: iso(model.at(-1, 13, 20)), answeredAt: iso(now() - 3 * HOUR),
      messages: [said('MESSAGE', model.at(-1, 13, 20), '차를 가지고 가려고 합니다. 공연장 주차장에서 관객 할인이 되는지, 된다면 어디에서 받는지 궁금합니다.'), said('ANSWER', now() - 3 * HOUR, '공연 당일 로비 안내소에 티켓을 보여 주시면 4시간까지 30% 할인을 받을 수 있습니다. 공연 1시간 전부터는 주차장이 붐비니 조금 일찍 오시길 권합니다.')],
    },
    {
      inquiryId: inquiryIds.exchange, number: numberOf(model.at(-3), 87), category: 'MERCH', title: '투어 티셔츠 사이즈를 바꾸고 싶어요', status: 'IN_PROGRESS', hasNewAnswer: false, createdAt: iso(model.at(-3, 19, 4)), resultDueAt: iso(model.at(2, 18)),
      messages: [said('MESSAGE', model.at(-3, 19, 4), 'L 사이즈로 주문했는데 XL로 바꿀 수 있을까요? 아직 받기 전입니다.'), said('PROGRESS', model.at(-2, 11, 30), '판매자에게 XL 재고와 교환 방법을 확인하고 있습니다. 3영업일 안에 다시 알려 드리겠습니다.')],
    },
    {
      inquiryId: inquiryIds.wheelchair, number: numberOf(now(), 203), category: 'BOOKING_PAYMENT', title: '휠체어석은 동반 한 명까지 같이 예매되나요?', status: 'RECEIVED', hasNewAnswer: false, createdAt: iso(now() - 5 * HOUR), resultDueAt: iso(model.at(4, 18)),
      messages: [said('MESSAGE', now() - 5 * HOUR, '어머니와 함께 가려고 합니다. 휠체어석을 고르면 옆자리 동반석도 한 번에 예매할 수 있는지 알려 주세요.')],
    },
    {
      inquiryId: inquiryIds.receipt, number: numberOf(model.at(-28), 412), category: 'BOOKING_PAYMENT', title: '지난 공연의 예매 확인서를 다시 받고 싶습니다', status: 'CLOSED', hasNewAnswer: false, createdAt: iso(model.at(-28, 10, 15)), answeredAt: iso(model.at(-27, 15, 2)), closedAt: iso(model.at(-13, 15, 2)),
      messages: [said('MESSAGE', model.at(-28, 10, 15), '회사에 낼 예매 확인서가 필요합니다. 어디에서 다시 내려받을 수 있나요?'), said('ANSWER', model.at(-27, 15, 2), '마이 > 예매·주문 내역에서 주문을 열면 예매 확인서를 볼 수 있고, 인쇄 버튼으로 PDF로 저장할 수 있습니다.')],
    },
  ];
  const inquiryOf = (inquiryId) => items.find((q) => q.inquiryId === inquiryId) ?? reject('not-found');
  const summary = ({ messages: _messages, ...rest }) => rest;
  const textBetween = (text, min, max) => graphemes(text) >= min && graphemes(text) <= max;

  function list(query) {
    const statuses = query.getAll('status').flatMap((s) => s.split(',')).filter(Boolean);
    const shown = items.filter((q) => statuses.length === 0 || statuses.includes(q.status)).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    const page = Math.max(1, Number(query.get('page')) || 1);
    const limit = Math.min(50, Math.max(1, Number(query.get('limit')) || 20));
    return { items: shown.slice((page - 1) * limit, page * limit).map(summary), total: shown.length, page, limit };
  }

  /** 문의를 열면 새 답변 표시가 사라진다 */
  function open(inquiryId) {
    const q = inquiryOf(inquiryId);
    const shown = { ...q };
    q.hasNewAnswer = false;
    return shown;
  }

  function create(b) {
    if (!INQUIRY_CATEGORIES.has(b?.category) || !textBetween(b?.title, 5, 50) || !textBetween(b?.body, 10, 2000)) reject('inquiry-body-invalid');
    const at = now();
    const q = { inquiryId: randomUUID(), number: numberOf(at, 300 + items.length), category: b.category, ...(b.orderRef ? { orderRef: b.orderRef } : {}), title: b.title.trim(), status: 'RECEIVED', hasNewAnswer: false, createdAt: iso(at), resultDueAt: iso(at + REFUND_DAYS * DAY), messages: [said('MESSAGE', at, b.body.trim())] };
    items.push(q);
    return { inquiryId: q.inquiryId, number: q.number, dueAt: q.resultDueAt };
  }

  function addMessage(inquiryId, b) {
    const q = inquiryOf(inquiryId);
    if (q.status === 'CLOSED') reject('inquiry-closed');
    if (!textBetween(b?.body, 10, 2000)) reject('inquiry-body-invalid');
    const message = said('MESSAGE', now(), b.body.trim());
    q.messages.push(message);
    if (q.status === 'ANSWERED') q.status = 'IN_PROGRESS';
    return message;
  }

  return [
    http.get('/v1/inquiries', signedIn(respond(({ request }) => list(new URL(request.url).searchParams)))),
    http.post('/v1/inquiries', signedIn(respond(async ({ request }) => create(await readJson(request)), 201))),
    http.get('/v1/inquiries/:inquiryId', signedIn(respond(({ params }) => open(params.inquiryId)))),
    http.post('/v1/inquiries/:inquiryId/messages', signedIn(respond(async ({ request, params }) => addMessage(params.inquiryId, await readJson(request)), 201))),
  ];
}

/** 계정 설정: 프로필·선택 동의·로그인 수단·로그인한 기기 */
function profileHandlers({ model, now, accountOf, signedIn }) {
  const consent = (kind, at, channels) => ({ kind, noticeVersion: '2026-10-30', ...(channels ? { channels } : {}), agreedAt: iso(at) });
  const joined = model.at(-120, 21, 8);
  /** 휴대폰 번호 수집(PRIVACY_PHONE)은 필수라 켜고 끌 수 없다(ADR-0631) */
  const OPTIONAL = ['MARKETING', 'MARKETING_USE', 'CI_LINKAGE'];
  const consents = new Map(['TERMS', 'PRIVACY_REQUIRED', 'PRIVACY_PHONE'].map((k) => [k, consent(k, joined)]));
  const maskedPhone = (phone) => `${phone.slice(0, 3)}-${'*'.repeat(phone.length - 7)}-${phone.slice(-4)}`;
  function profile(account) {
    const verified = account.fan === 'member';
    return {
      nickname: account.nickname ?? '지민',
      memberCode: 'PK7-42Q9',
      verified,
      verifiedAt: verified ? iso(joined + 6 * 60_000) : null,
      verificationExpiresAt: verified && account.verifiedUntil !== null ? iso(account.verifiedUntil) : null,
      phoneMasked: account.accountPhone ? maskedPhone(account.accountPhone) : null,
      savedBookerName: null,
      savedBookerPhone: null,
      consents: [...consents.values()],
    };
  }
  const providers = [{ provider: 'kakao', linkedAt: iso(joined), lastLoginAt: iso(now() - 2 * HOUR) }, { provider: 'google', linkedAt: iso(now() - 21 * HOUR), lastLoginAt: null }];
  const sessions = [
    { sessionId: uuidOf('session:here'), deviceName: 'Chrome · Windows', lastActiveAt: iso(now()), current: true, otherSessions: 0 },
    { sessionId: uuidOf('session:phone'), deviceName: 'Safari · iPhone', lastActiveAt: iso(now() - 9 * HOUR), current: false, otherSessions: 0 },
  ];
  const onlyOptional = (run) => (info) => (OPTIONAL.includes(info.params.kind) ? run(info) : badRequest());
  return [
    http.get('/v1/identity/profile', signedIn(respond(({ request }) => profile(accountOf(request))))),
    http.put('/v1/identity/consents/:kind', signedIn(respond(onlyOptional(async ({ request, params: { kind } }) => {
      const channels = (await readJson(request))?.channels ?? 'EMAIL,WEB_PUSH';
      consents.set(kind, consent(kind, now(), kind === 'MARKETING' ? channels : undefined));
      return consents.get(kind);
    })))),
    http.delete('/v1/identity/consents/:kind', signedIn(respond(onlyOptional(({ params }) => void consents.delete(params.kind))))),
    http.get('/v1/identity/providers', signedIn(respond(() => ({ providers })))),
    http.get('/v1/identity/sessions', signedIn(respond(() => ({ items: sessions })))),
  ];
}

/** 자료가 없는 것이 자연스러운 목록(빈 목록 200) */
const EMPTY_LISTS = ['transfers', 'compensations', 'appeals', 'fraud-appeal-requests', 'reclaim-appeal-requests', 'staff-assignments'];
const emptyListHandlers = ({ signedIn }) => EMPTY_LISTS.map((name) => http.get(`/v1/${name}`, signedIn(respond(() => ({ items: [], nextCursor: null })))));

/**
 * @param {{ model: ReturnType<typeof import('./demo-model.mjs').createDemoModel>, now: () => number, accountOf: (request: Request) => import('./identity/accounts.ts').Account, signedIn: Function, seller: object, purchased: () => { orderId: string, eventId: string, at: number, seats: { label: string, tierId: string, price: number }[] }[] }} o
 */
export function createDemoAccount(o) {
  const bookings = createBookings(o);
  return { ownsEvent: bookings.ownsEvent, handlers: [...bookings.handlers, ...inquiryHandlers(o), ...profileHandlers(o), ...emptyListHandlers(o)] };
}
