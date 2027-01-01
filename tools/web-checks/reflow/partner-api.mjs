// 파트너 콘솔의 운영 빌드를 여는 검사(reflow.spec·keyboard.spec·partner-mobile.spec)가 함께 쓰는 세션과 partner-api 대역.
// - 운영 빌드의 proxy.ts는 세션 쿠키가 없으면 모든 화면을 /login으로 넘긴다. 쿠키 없이 열면 로그인 화면을 재고도 통과한다
// - 시안 공연 ID(evt-…)는 운영 빌드에서 404다(ADR-0520 결정 7, ET-19). 공연 화면은 실제 공연 ID(UUID)와 대역의 답으로 연다
// - 답은 있는 상태(줄이 있는 목록, 채워진 칸)이고, 이름 하나는 길게 두어 밀리는 화면을 잡는다(RV-27)
// 답의 꼴은 docs/api/openapi.yaml이고 partner-pages.test.mjs가 계약 스키마로 읽는다(RV-28). apps/partner의 render.test.event.mjs는 그리기 도우미(React 실행부)를 함께 불러와 여기서 가져오지 않는다.
import { http, HttpResponse } from 'msw';
import { routeToMsw, unavailable } from '../mocks/msw-route.mjs';
import { HOST, APPS, portOf, sessionHeaders } from '../seed-css/apps.mjs';

export const PARTNER_API = 'https://partner-api.peaket.example';
const PARTNER_BASE = `http://${HOST}:${portOf(APPS.find((a) => a.name === 'partner'), 'prod')}`;
/** 대역이 답하는 실제 공연 */
export const LIVE_PRODUCTION = '0190f3a1-7c2e-7a00-8000-000000000401';
/** 대역이 답하는 고칠 상품 */
export const LIVE_PRODUCT = '0190f3a1-7c2e-7a00-8000-000000000a01';
/** 좁은 폭에서 밀리기 쉬운 이름 */
const LONG_NAME = 'LUMEN 투어 티셔츠(블랙) — 이름이 길어도 표와 카드에서 잘리거나 화면을 밀지 않는지 보는 값';

export const LIVE_EVENT = {
  eventId: '0190f3a1-7c2e-7a00-8000-000000000402',
  version: 1,
  pending: false,
  openAt: '2026-10-14T11:00:00.000Z',
  lobbyMinutes: 10,
  entryOpensAt: '2026-10-25T07:30:00.000Z',
  startsAt: '2026-10-25T09:00:00.000Z',
  endsAt: '2026-10-25T11:00:00.000Z',
  reentryAllowed: false,
  lobbyShuffle: true,
  openBatch: true,
  seatAssignment: 'PICK',
  perPersonLimit: 4,
  status: 'SCHEDULED',
  saleStatus: 'ON_SALE',
  soldPercent: 50,
  entryClosedAt: null,
};

export const liveDetail = (events) => ({
  productionId: LIVE_PRODUCTION,
  version: 1,
  title: 'LUMEN 라이브 공연',
  genre: '콘서트',
  ageRating: null,
  runningMinutes: null,
  place: null,
  requestedPlace: null,
  artists: [],
  aliases: [],
  saleReview: 'APPROVED',
  hasApprovalHistory: true,
  saleApprovedAt: '2026-10-08T05:00:00.000Z',
  rejectionReason: null,
  suspensionReasonCode: null,
  hasPendingRevision: false,
  pendingRevisionFields: [],
  progressStage: 'SALE',
  images: [],
  events,
});

export const LIVE_SELLER = {
  seller: {
    legalName: '(주)피켓공연',
    representative: '대표자',
    address: '서울 어딘가 1',
    phone: '02-0000-0000',
    email: 'seller@example.test',
    businessRegNo: '123-45-67890',
    mailOrderReportNo: '2026-서울-0001',
  },
  verifiedAt: '2026-10-01T00:00:00.000Z',
  pendingChange: null,
};

/** 배치본(openapi SeatMapLayout). 등급 R 하나와 두 좌석 */
export const layoutOf = () => ({
  layoutVersion: 1,
  priceTiers: [{ tierId: 'R', name: 'R석', price: 150_000 }],
  geometryLocked: false,
  warnings: [],
  canvas: { width: 4000, height: 3000 },
  stage: [{ kind: 'RECT', points: [[1000, 100], [3000, 100], [3000, 500], [1000, 500]], name: '무대' }],
  sections: [
    {
      sectionId: 'r1',
      name: 'R1',
      level: '1층',
      shape: { kind: 'RECT', points: [[1000, 800], [3000, 800], [3000, 2000], [1000, 2000]] },
      tierId: 'R',
      seats: [{ seatId: 'r1-1-1', row: '1', number: 1, x: 1200, y: 1000 }, { seatId: 'r1-1-2', row: '1', number: 2, x: 1260, y: 1000 }],
    },
  ],
});

const PRODUCTION_PATH = `/v1/partner/productions/${LIVE_PRODUCTION}`;
const EVENT_PATH = `/v1/partner/events/${LIVE_EVENT.eventId}`;
/** 날짜별 판매표의 하루와 합계(자릿수가 많은 값으로 표의 폭을 본다) */
const DAILY_COUNTS = { soldCount: 1204, soldAmount: 180_600_000, canceledCount: 21, canceledAmount: 3_150_000, invitationIssuedCount: 12, invitationEndedCount: 1 };
const id = (n) => `0190f3a1-7c2e-7a00-8000-000000000${n}`;

const production = (over) => ({ productionId: LIVE_PRODUCTION, title: 'LUMEN 라이브 공연', eventCount: 1, saleReview: 'APPROVED', hasApprovalHistory: true, rejectionReason: null, suspensionReasonCode: null, firstOpenAt: '2026-10-14T11:00:00.000Z', saleStatus: 'ON_SALE', pgPrimary: 'TOSS', payoutHoldReason: null, ...over });
const product = (over) => ({ productId: LIVE_PRODUCT, name: 'LUMEN 공식 응원봉', type: 'MERCH', ticketLinked: false, status: 'ON_SALE', price: 45_000, shippingFee: 3000, fulfillments: ['DELIVERY', 'PICKUP'], stockRemaining: 120, stockTotal: 680, saleStartsAt: '2026-10-01T03:00:00.000Z', saleEndsAt: null, linkedProductionId: null, linkedProductionTitle: null, ...over });
const statRow = (over) => ({ productId: LIVE_PRODUCT, productName: 'LUMEN 공식 응원봉', orderCount: 804, quantity: 1204, deliveryQuantity: 804, pickupQuantity: 400, cancelCount: 21, returnCount: 3, ...over });
const merchItem = (over) => ({ itemId: id('b01'), orderId: '0194a2b3-1c2d-7a11-8e01-5f3a9c0d1e22', orderNumber: 'M261014000001', version: 3, status: 'READY', fulfillment: 'DELIVERY', productId: LIVE_PRODUCT, productName: 'LUMEN 공식 응원봉', ticketLinked: false, optionSummary: '색상: 인디고 / 사이즈: 한 가지', quantity: 2, orderedAt: '2026-10-14T03:00:00.000Z', escrow: true, recipient: { nameMasked: '김*민', phoneMasked: '010-****-1234' }, trackingCarrier: null, trackingNo: null, deliveredAt: null, pickedUpAt: null, returnReason: null, returnTrackingNo: null, returnReceivedAt: null, returnRejectable: false, returnRefund: null, ...over });
const statement = (over) => ({ statementId: id('c01'), kind: 'PRODUCT', pg: 'TOSS', pgStore: 'ESCROW', periodStart: '2026-10-05', periodEnd: '2026-10-11', grossAmount: 312_884_000, refundAmount: 1_200_000, commissionAmount: 15_644_200, commissionVat: 1_564_420, offsetAmount: 0, payoutAmount: 294_475_380, revision: 1, supersedesId: null, status: 'NOTIFIED', disputeDueAt: '2099-01-01T00:00:00.000Z', payoutDate: '2026-10-16', kycNotice: false, ...over });
const team = (over) => ({ displayName: '한하늘', emailMasked: 'ha***@example.test', role: 'partner_admin', status: 'ACTIVE', locked: false, lastLoginAt: '2026-10-20T01:00:00.000Z', ...over });
const WEBHOOK = id(910);
const webhook = (over) => ({ endpointId: WEBHOOK, url: 'https://hooks.example.test/peaket/a/very/long/path/that/should/not/push/the/page', eventTypes: ['order.confirmed', 'order.cancelled', 'event.sold_out'], status: 'ACTIVE', disabledReason: null, secretIssuedAt: '2026-10-01T00:00:00.000Z', previousSecretValidUntil: null, version: 1, ...over });
const draft = (over) => ({ draftId: id(950), title: '', step: 1, productionId: null, hasSeatmap: false, version: 1, updatedAt: '2026-10-20T01:00:00.000Z', expiresAt: '2027-01-18T01:00:00.000Z', ...over });

/** 공연이 아닌 화면(목록·상품·설정)이 읽는 답 */
const listRoutes = {
  '/v1/partner/productions': { items: [production(), production({ productionId: id(403), title: '가을 뮤지컬 — 이름이 길어도 표와 카드에서 잘리지 않는지 보는 값', eventCount: 12, saleReview: 'REJECTED', hasApprovalHistory: false, rejectionReason: '통신판매업 신고번호 누락', firstOpenAt: '2026-11-02T11:00:00.000Z', saleStatus: null, pgPrimary: null })], nextCursor: null },
  // 공연명을 쓰기 전의 새 공연과 이름이 긴 좌석맵 초안
  '/v1/partner/drafts': { items: [draft({ title: '' }), draft({ draftId: id(403), productionId: id(403), title: '가을 뮤지컬 — 이름이 길어도 표와 카드에서 잘리지 않는지 보는 값', step: 3, hasSeatmap: true })] },
  '/v1/partner/todo-summary': { asOf: '2026-12-02T00:00:00.000Z', rejectedSaleReviewCount: 1, settlementDisputeDueCount: 1, settlementDisputeEarliestDueAt: '2026-12-03T09:00:00.000Z', openGateFlagCount: 2, pendingStaffInvitationCount: 3 },
  '/v1/partner/products': { items: [product(), product({ productId: id('a02'), name: LONG_NAME, status: 'SOLD_OUT', stockRemaining: 0, fulfillments: ['DELIVERY'], linkedProductionId: LIVE_PRODUCTION, linkedProductionTitle: 'LUMEN 라이브 공연' })], nextCursor: null },
  [`/v1/partner/products/${LIVE_PRODUCT}`]: { ...product(), version: 3, linkedEventId: null, returnShippingFee: 3000, returnAddress: '서울 마포구 어딘가로 1, 12층 반품 담당 앞(이름이 긴 주소)', limitedQty: 680, transferable: false, pickupSlots: [{ pickupSlotId: id('a11'), eventId: LIVE_EVENT.eventId, productionId: LIVE_PRODUCTION, productionTitle: 'LUMEN 라이브 공연', startsAt: '2026-10-25T06:00:00.000Z', endsAt: '2026-10-25T09:00:00.000Z', ticketHoldersOnly: false, hasOrders: true }], attributes: { description: '공식 응원봉입니다', options: '색상: 인디고, 화이트' } },
  '/v1/partner/merch-order-stats': { totals: { orderCount: 1204, quantity: 1890, deliveryOrderCount: 804, pickupOrderCount: 400, cancelReturnCount: 41 }, daily: [{ date: '2026-10-13', orderCount: 640 }, { date: '2026-10-14', orderCount: 564 }], items: [statRow(), statRow({ productId: id('a02'), productName: LONG_NAME, orderCount: 400, quantity: 686 })], nextCursor: null },
  // 송장 등록·반품 확인·거절 버튼이 모두 나오게 한다
  '/v1/partner/merch-order-items': {
    items: [
      merchItem(),
      merchItem({ itemId: id('b02'), orderId: '0194a2b3-6f7e-7b34-9f52-77bb01aa42c9', orderNumber: 'M261014000002', productName: LONG_NAME, status: 'RETURN_REQUESTED', trackingCarrier: 'HANJIN', trackingNo: '6880-0000-0123-4567', deliveredAt: '2026-10-16T03:00:00.000Z', returnReason: 'DEFECT_OR_MISMATCH', returnTrackingNo: '6880-0000-0999-4567', returnRejectable: true }),
      merchItem({ itemId: id('b03'), orderId: '0194a2b4-0a1b-7c55-8a11-11aa22bb33cc', orderNumber: 'M261014000003', fulfillment: 'PICKUP', escrow: false, recipient: null }),
    ],
    nextCursor: null,
  },
  '/v1/partner/product-settlements': { items: [statement(), statement({ statementId: id('c02'), pgStore: 'STANDARD', status: 'HELD', holdReason: 'ACCOUNT_CHANGE' })], nextCursor: null, awaitingSettlementAmount: 45_000_000 },
  '/v1/partner/auth/security-settings': { totpRegistered: true, recoveryCodesRemaining: 9, passkeyCount: 1, sessionLimit: 2 },
  '/v1/partner/auth/sessions': { items: [{ sessionId: id(920), deviceName: 'Windows의 Chrome', lastActiveAt: '2026-10-20T01:00:00.000Z', current: true, otherSessions: 0 }] },
  '/v1/partner/auth/passkeys': { items: [{ passkeyId: id(930), name: '사무실 노트북', createdAt: '2026-10-01T15:30:00.000Z', lastUsedAt: null, backedUp: true, deviceType: 'multiDevice', transports: ['internal'] }] },
  '/v1/partner/payout-account': { bankCode: '20', payoutAccountLast4: '1234', holderVerified: true, holdUntil: null, agencySyncPending: false, version: 1 },
  '/v1/partner/team-accounts': { items: [team(), team({ displayName: '매표 담당 이름이 아주 긴 사람', emailMasked: 'ti***@a-very-long-company-name.example.test', role: 'partner_member', status: 'INVITED' })], nextCursor: null },
  // 둘 이상이어야 주소를 고르는 칸이 생긴다. 긴 주소가 그 칸을 넓혀 화면을 민다(계획 FEAT-partner-merch-screens-2026-12-23 Q-14)
  '/v1/partner/webhooks': { items: [webhook(), webhook({ endpointId: id(911), url: 'https://hooks.example.test/settlement', eventTypes: ['statement.notified'], status: 'DISABLED', disabledReason: 'PARTNER' })], nextCursor: null },
  [`/v1/partner/webhooks/${WEBHOOK}/deliveries`]: { items: [{ deliveryId: id(940), webhookId: 'evt_order_confirmed_0001', eventType: 'order.confirmed', status: 'RETRYING', attemptCount: 3, lastHttpStatus: 500, lastError: null, nextAttemptAt: '2026-10-20T02:00:00.000Z', createdAt: '2026-10-20T01:00:00.000Z', finishedAt: null }], nextCursor: null },
};

/** 파트너 스물한 화면(과 상품의 두 탭)이 읽는 답. 표에 없는 경로는 503이고, 그런 읽기가 있으면 openReflowPage가 실패한다 */
export const partnerRoutes = {
  ...listRoutes,
  '/v1/partner/auth/sessions/me': { displayName: '한하늘', emailMasked: 'ha***@example.test', role: 'partner_admin', accountKey: 'W'.repeat(22) },
  '/v1/partner/notification-unread-count': { count: 0, capped: false },
  '/v1/partner/seller-profile': LIVE_SELLER,
  [PRODUCTION_PATH]: liveDetail([LIVE_EVENT]),
  [`${PRODUCTION_PATH}/sale-review`]: { title: 'LUMEN 라이브 공연', saleReview: 'APPROVED', rejectionReason: null, hasApprovalHistory: true, submittedAt: '2026-10-07T05:00:00.000Z', seller: LIVE_SELLER.seller, events: [{ eventId: LIVE_EVENT.eventId, openAt: LIVE_EVENT.openAt, startsAt: LIVE_EVENT.startsAt, scale: 'MEDIUM' }] },
  [`${PRODUCTION_PATH}/seatmap`]: layoutOf(),
  [`${PRODUCTION_PATH}/sale-policy`]: {
    version: 3,
    pending: false,
    rules: [
      { version: 1, name: '팬클럽 선예매', rounds: 'ALL', rule: { if: { fact: 'buyer.lists', has: 'fanclub' }, then: { limitPerPerson: 2 }, else: { deny: 'PRESALE_ONLY' } } },
      { version: 1, name: 'R등급 판매 중지', rounds: 'ALL', rule: { if: { fact: 'grade', eq: 'R' }, then: { deny: 'GRADE_NOT_ON_SALE' } } },
    ],
  },
  [`${PRODUCTION_PATH}/sale-eligibility-lists`]: { items: [{ key: 'fanclub', name: 'LUMEN 팬클럽 2026', memberCount: 12_345, lockedAt: '2026-10-13T11:00:00.000Z', destroyDueAt: '2026-10-25T09:00:00.000Z', uploadedAt: '2026-10-10T01:00:00.000Z', version: 1 }] },
  [`${EVENT_PATH}/reserved-seats`]: {
    eventId: LIVE_EVENT.eventId,
    items: [
      { reservationId: id('d01'), seatId: id('d11'), seatLabel: 'R구역 1열 1번', tierId: 'R', tierName: 'R석', reason: 'PROMOTER', note: '협찬사 자리. 공연 전날까지 답이 없으면 푼다', releaseAt: '2026-10-24T03:00:00.000Z', invited: false, createdAt: '2026-10-08T01:00:00.000Z' },
      { reservationId: id('d02'), seatId: id('d12'), seatLabel: 'R구역 1열 2번', tierId: 'R', tierName: 'R석', reason: 'GUEST', invited: true, createdAt: '2026-10-08T01:00:00.000Z' },
    ],
    tiers: [{ tierId: 'R', tierName: 'R석', totalSeats: 1200, reservedSeats: 900, salePercent: 25, belowGuide: true }, { tierId: 'S', tierName: 'S석', totalSeats: 1200, reservedSeats: 0, salePercent: 100, belowGuide: false }],
    sections: [{ sectionId: 'R1', name: 'R구역' }],
    invitationCount: 1,
    invitationLimit: 240,
    onlineSaleEndsAt: '2026-10-25T08:00:00.000Z',
    startsAt: LIVE_EVENT.startsAt,
  },
  [`${EVENT_PATH}/extra-opens`]: { items: [] },
  [`${EVENT_PATH}/daily-sales`]: () => ({ eventId: LIVE_EVENT.eventId, asOf: new Date().toISOString(), days: [{ date: '2026-10-14', ...DAILY_COUNTS }], total: DAILY_COUNTS, allTime: DAILY_COUNTS }),
  [`${EVENT_PATH}/live-snapshot`]: () => ({ asOf: new Date().toISOString(), nextUpdateAt: new Date(Date.now() + 60_000).toISOString(), sold: 1204, remaining: 1196, projectedSoldOutAt: null, waiting: 9214, queueEntries: 48_000, sections: [{ sectionId: 'R1', remaining: 700 }, { sectionId: 'S1', remaining: 496 }], soldPerMinute: [{ minute: '2026-10-14T11:00:00.000Z', sold: 120 }, { minute: '2026-10-14T11:01:00.000Z', sold: 84 }] }),
  [`${EVENT_PATH}/staff`]: { items: [{ assignmentId: '0190f3a1-7c2e-7a00-8000-000000000501', eventId: LIVE_EVENT.eventId, nickname: '도윤', role: 'gate_lead', status: 'ASSIGNED' }], nextCursor: null },
  [`${EVENT_PATH}/gate-status`]: { devices: [{ deviceId: '0190f3a1-7c2e-7a00-8000-000000000801', name: '동문-04', placement: { gateZone: '동문', mode: 'IN', version: 1 }, ready: true, packageSeq: 3, lastSyncAt: '2026-10-25T08:59:00.000Z', pendingUploads: 0, staffLoggedIn: true }, { deviceId: '0190f3a1-7c2e-7a00-8000-000000000802', name: '예비-01', ready: false, pendingUploads: 0 }], ticketsByZone: { 동문: 1200, 서문: 1088 }, entriesByZone: { 동문: 812 }, rejectsByReason: {}, openFlags: 0, boothCount: 2, overrideCount: 1 },
  [`${EVENT_PATH}/box-office`]: { eventId: LIVE_EVENT.eventId, enabled: true, status: 'OPEN', soldCount: 41, soldAmount: 5_412_000, canceledCount: 2 },
  [`${EVENT_PATH}/flags`]: { items: [], nextCursor: null },
  [`${EVENT_PATH}/settlement-compensation`]: { count: 0, totalAmount: 0, offsetAmount: 0, guaranteeAmount: 0, collectedAmount: 0, billedAmount: 0, remainingAmount: 0 },
  [`${EVENT_PATH}/settlements`]: [{ statementId: '0190f3a1-7c2e-7a00-8000-000000000601', kind: 'EVENT', eventId: LIVE_EVENT.eventId, pg: 'TOSS', pgStore: 'STANDARD', grossAmount: 312_884_000, refundAmount: 0, commissionAmount: 15_644_200, commissionVat: 1_564_420, offsetAmount: 0, payoutAmount: 295_675_380, revision: 1, status: 'CONFIRMED', payoutDate: '2026-11-04' }],
  [`${EVENT_PATH}/cancellation`]: { requestId: '0190f3a1-7c2e-7a00-8000-000000000701', eventId: LIVE_EVENT.eventId, kind: 'CANCEL', status: 'REQUESTED', requestedAt: '2026-10-20T01:00:00.000Z', reason: '출연진 부상', evidenceRef: null, faultOpinion: null, newStartsAt: null, judgementDueAt: '2026-10-21T01:00:00.000Z', fault: null, judgementSummary: null, rejectionReason: null, refundProgress: null, pausedBy: null, postponement: null, compensation: null },
};

/** 화면이 대역의 답으로 다 그려졌을 때만 있는 글. 이 글이 없으면 오류·404·로그인 화면을 잰 것이다. 360과 768 두 폭에서 모두 보이는 글이어야 한다 */
export const PARTNER_SHOWS = {
  ...Object.fromEntries(
    [
      ['', '10/25(일) 18:00 KST'],
      ['/edit', '바꾼 칸이 없습니다'],
      ['/sale-review', /판매 승인이 끝났습니다/],
      ['/seatmap', '예상 매출'],
      ['/policy', '팬클럽 선예매'],
      ['/reserved-seats', '일반 판매 25%'],
      ['/live', '1,204석'],
      ['/staff', '동문'],
      ['/settlement', '토스페이먼츠'],
      ['/cancellation', '판정 대기'],
    ].map(([tab, text]) => [`/events/${LIVE_PRODUCTION}${tab}`, text]),
  ),
  '/events': 'LUMEN 라이브 공연',
  // 읽는 것이 없는 화면이다. 제목만 본다
  '/events/new': '새 공연 등록',
  '/products': 'LUMEN 공식 응원봉',
  // 휴대폰 폭에서는 주문 카드의 글이다(MS-21). 고르기 칸의 선택지는 보이는 글로 세지 않는다
  '/products?tab=ship': 'LUMEN 공식 응원봉',
  '/products?tab=settle': '토스페이먼츠 에스크로',
  '/products/new': '새 상품',
  '/products/orders': '1,204건',
  // 앞의 글은 휴대폰, 뒤의 글은 그 밖의 폭이다. 둘 다 상품을 읽은 뒤에만 있다
  [`/products/${LIVE_PRODUCT}`]: /상품 만들기·게시는 태블릿이나 데스크톱에서 합니다|칸을 채워야 게시할 수 있습니다/,
  '/settings/account': '사무실 노트북',
  '/settings/seller': '(주)피켓공연',
  '/settings/payout': /\*{4}\s?1234/,
  '/settings/team': '매표 담당 이름이 아주 긴 사람',
  '/settings/webhooks': 'order.confirmed',
};

/** 좌석맵 편집기는 내 계정에 임시저장한 초안부터 찾는다(ADR-0607). 이 공연에는 없으므로 서버처럼 404로 답한다(openapi getPartnerDraft) */
const noDraft = http.get(`${PARTNER_API}/v1/partner/drafts/${LIVE_PRODUCTION}`, () =>
  HttpResponse.json({ type: 'https://peaket.example/problems/not-found', title: '찾을 수 없습니다', status: 404 }, { status: 404, headers: { 'content-type': 'application/problem+json' } }),
);

/** 이미 대역을 건 화면. openReflowPage가 시험의 대역을 덮지 않게 한다 */
const stubbed = new WeakSet();
export const hasPartnerApi = (page) => stubbed.has(page);
/** 화면이 읽었는데 대역에 답이 없던 경로(503으로 닫았다) */
const unanswered = new WeakMap();
export const unansweredReads = (page) => unanswered.get(page) ?? [];

/**
 * partner-api 대역. 시험이 정한 경로와 '초안 없음'만 답하고 나머지는 503으로 닫는다.
 * @param {Record<string, object | ((request: Request) => object)>} routes 경로 → 200 본문. 메서드를 가리지 않는다
 */
export async function stubPartnerApi(page, routes = {}) {
  stubbed.add(page);
  unanswered.set(page, []);
  const handlers = Object.entries(routes).map(([path, body]) => http.all(`${PARTNER_API}${path}`, ({ request }) => HttpResponse.json(typeof body === 'function' ? body(request) : body)));
  await mockPartnerApi(page, [...handlers, noDraft], {
    unhandled(request) {
      if (request.method === 'GET') unanswered.get(page).push(new URL(request.url).pathname);
      return unavailable();
    },
  });
}
/** 처리기로 답하는 partner-api 대역. 쓰기 흐름처럼 답이 바뀌는 시험이 쓴다 */
export const mockPartnerApi = (page, handlers, o) => routeToMsw(page, `${PARTNER_API}/**`, handlers, o);

/**
 * 문서 요청에 세션 쿠키를 실어 보낸다. `__Secure-` 쿠키는 http 주소에서 엔진마다 다르게 다뤄(WebKit은 보내지 않는다)
 * 브라우저의 쿠키 저장소에 넣지 않고, 시험이 대신 요청해 답을 그대로 돌려준다
 */
export async function signInPartner(page) {
  await page.route((url) => url.origin === PARTNER_BASE && !url.pathname.startsWith('/_next/'), async (route) => {
    // 링크 미리 받기는 잴 화면과 상관없고 시험이 끝난 뒤까지 이어질 수 있어 그대로 보낸다(쿠키가 없어 proxy.ts가 401로 답하고 화면은 바뀌지 않는다)
    if (route.request().resourceType() !== 'document') return route.continue();
    const response = await route.fetch({ headers: { ...route.request().headers(), ...sessionHeaders('partner') }, maxRedirects: 0 });
    await route.fulfill({ response });
  });
}
