// 가짜 API의 구매 세션 경로(ADR-0225·0228~0230·0254): 홀드·주문·결제·내 티켓.
// 서명이 필요한 경로는 서명 확인이 강제 실패보다 먼저다(ADR-0632 결정 2)
import { http, HttpResponse, type PathParams } from 'msw';
import type { Feature } from '../shared/feature.ts';
import { answeringRejections, problemsFrom, unauthorized } from '../shared/problem.ts';
import { createHolds, type PriceOf } from './holds.ts';
import { createOrders, type Payment, type PurchasedOrder } from './orders.ts';
import type { PurchaseSessions } from './signature.ts';

export type PurchaseOptions = {
  /** 홀드: normal | race | recent | limit | paused | ended | down | no-match | auto-unsupported | AUTH_FAILURES */
  hold: string;
  /** 해제·연장·좌석 변경: normal | gone | in-payment | down | already | AUTH_FAILURES */
  holdAction: string;
  /** 주문: normal | no-id | restricted | hold-gone | other-tab | lost-response | paused | sale-ended | consent-outdated | down | AUTH_FAILURES */
  order: string;
  /** 결제 시도: normal | paused | down | exceeded | accepted | expired */
  payments: string;
  /** 결제 접수: normal | mismatch | already | attempt | expired | down */
  accept: string;
  /** 결제 결과: normal | gone | expired | unauthorized | PAYMENT_RESULTS */
  pay: string;
  /** 내 티켓에 보일 회차 ID */
  ticketEvent: string;
};
export const PURCHASE_DEFAULTS: PurchaseOptions = { hold: 'normal', holdAction: 'normal', order: 'normal', payments: 'normal', accept: 'normal', pay: 'normal', ticketEvent: '' };

const MINUTE = 60_000;
/** 결제 일시 정지로 멈춘 홀드의 남은 시간(초) */
const FROZEN_LEFT_S = 240;
const CONSENT_VERSION = '2026-10-30';

const problem = problemsFrom({
  'admission-token-invalid': [401, '입장 토큰이 유효하지 않습니다'],
  'auto-assign-not-supported': [400, '자동 배정을 아직 쓸 수 없습니다'],
  'booking-restricted': [403, '예매가 제한되어 있습니다'],
  'consent-required': [422, '동의가 필요합니다'],
  'consent-version-outdated': [422, '동의 문안이 바뀌었습니다'],
  'contact-required': [422, '연락처를 등록해 주세요'],
  'hold-already-extended': [409, '이미 연장한 홀드입니다'],
  'hold-already-ordered': [409, '이미 주문을 만들었습니다'],
  'hold-in-payment': [409, '결제가 진행 중인 홀드입니다'],
  'hold-not-found': [404, '홀드를 찾을 수 없습니다'],
  'idempotency-key-reused': [422, '같은 키로 다른 요청을 보냈습니다'],
  'identity-verification-required': [403, '본인확인이 필요합니다'],
  internal: [503, '잠시 후 다시 시도해 주세요', 1],
  'invalid-request': [400, '요청 값이 맞지 않습니다'],
  'manual-selection-required': [409, '희망 조건에 맞는 좌석이 없습니다'],
  'new-payment-paused': [503, '새 결제를 잠시 멈췄습니다', 5],
  'not-found': [404, '찾을 수 없습니다'],
  'order-expired': [409, '주문이 끝났습니다'],
  'payment-already-accepted': [409, '이미 접수했습니다'],
  'payment-attempt-mismatch': [409, '결제 시도가 맞지 않습니다'],
  'payment-attempts-exceeded': [409, '결제 시도 횟수를 넘었습니다'],
  'payment-not-accepted': [409, '결제를 접수하지 않았습니다'],
  'pg-unavailable': [503, '잠시 후 다시 시도해 주세요', 2],
  'purchase-limit-exceeded': [422, '구매 한도를 넘었습니다'],
  'purchase-seq-reused': [401, '이미 쓴 요청 번호입니다'],
  'purchase-session-ended': [401, '예매 시간이 끝났습니다'],
  'purchase-signature-invalid': [401, '요청 서명을 확인하지 못했습니다'],
  'sale-ended': [410, '판매가 끝났습니다'],
  'sale-paused': [423, '판매가 잠시 멈췄습니다'],
  'seat-already-held': [409, '이미 선택된 좌석입니다'],
  'seat-recently-released': [409, '방금 놓은 좌석입니다'],
  'seat-store-unavailable': [503, '잠시 후 다시 시도해 주세요', 1],
});

/** 화면 상태를 보려고 일부러 내는 실패(옵션 값 → 오류 이름) */
type Failures = Record<string, string | undefined>;
/** 구매 세션 401 넷(docs/frontend.md §5.3 '401', HOT-361). seq-reused는 다시 보내도 같아 화면이 끝을 본다 */
const AUTH_FAILURES: Failures = { 'session-ended': 'purchase-session-ended', 'signature-invalid': 'purchase-signature-invalid', 'admission-invalid': 'admission-token-invalid', 'seq-reused': 'purchase-seq-reused' };
const HOLD_FAILURES: Failures = { ...AUTH_FAILURES, limit: 'purchase-limit-exceeded', paused: 'sale-paused', ended: 'sale-ended', down: 'seat-store-unavailable' };
const HOLD_ACTION_FAILURES: Failures = { ...AUTH_FAILURES, gone: 'hold-not-found', 'in-payment': 'hold-in-payment', down: 'seat-store-unavailable' };
const ORDER_FAILURES: Failures = { ...AUTH_FAILURES, restricted: 'booking-restricted', 'other-tab': 'hold-already-ordered', paused: 'sale-paused', 'sale-ended': 'sale-ended', down: 'internal' };
const PAYMENT_FAILURES: Failures = { expired: 'order-expired', down: 'pg-unavailable', exceeded: 'payment-attempts-exceeded', accepted: 'payment-already-accepted' };
const ACCEPTANCE_FAILURES: Failures = { mismatch: 'invalid-request', already: 'payment-already-accepted', attempt: 'payment-attempt-mismatch', expired: 'order-expired', down: 'internal' };

/** 접수 뒤 보일 결제 결과(옵션 pay의 값) */
const PAYMENT_RESULTS: Record<string, ((now: number) => object) | undefined> = {
  checking: () => ({ status: 'RESERVED' }),
  issuing: () => ({ status: 'APPROVED', issueDelayed: true }),
  unknown: () => ({ status: 'UNKNOWN' }),
  compensated: () => ({ status: 'COMPENSATED' }),
  declined: () => ({ status: 'FAILED', reason: 'CARD_DECLINED' }),
  taken: () => ({ status: 'FAILED', reason: 'SEAT_TAKEN' }),
  deposit: (now) => ({ status: 'AWAITING_DEPOSIT', virtualAccount: { bank: '피켓은행', accountNumber: '123-45-678', dueAt: new Date(now + 60 * MINUTE).toISOString() } }),
};

type Deps = {
  now: () => number;
  options: PurchaseOptions;
  sessions: PurchaseSessions;
  webOrigin: string;
  /** 주문 연락처. 등록하지 않았으면 null */
  accountPhoneOf: (request: Request) => string | null;
  priceOf?: PriceOf;
  orderNameOf?: (eventId: string) => string;
  /** 있으면 자동 배정 공연의 첫 홀드를 받아 이 함수가 고른 좌석을 잡는다 */
  autoSeats?: (wish: object) => string[];
};
type SignedCall<Params> = { params: Params; request: Request; body: any; rawBody: string; idempotencyKey: string };

export function createPurchaseMock({ now, options, sessions, webOrigin, accountPhoneOf, priceOf = () => 110_000, orderNameOf = () => '데모 공연', autoSeats }: Deps): Feature & { purchased: () => PurchasedOrder[] } {
  const holds = createHolds({ now, priceOf });
  const orders = createOrders({ now });

  /** 서명을 확인한 뒤 넘긴다. 자동 배정의 첫 홀드는 본문에 실은 임시 공개키로 구매 세션을 연다(스냅샷을 받지 않는다) */
  function signed<Params extends PathParams>(run: (call: SignedCall<Params>) => Response) {
    return answeringRejections<Params>(problem, async ({ request, params }) => {
      const { pathname, search } = new URL(request.url);
      const bytes = new Uint8Array(await request.arrayBuffer());
      const rawBody = new TextDecoder().decode(bytes);
      const body = parsed(rawBody);
      const token = request.headers.get('x-admission-token');
      if (token && body?.auto) sessions.open(token, body.clientEphemeralPublicKey);

      const failure = sessions.verify({ token, seq: Number(request.headers.get('x-purchase-seq')), mac: request.headers.get('x-purchase-mac') ?? '', method: request.method, pathAndQuery: pathname + search, body: bytes });
      if (failure) return problem(failure);
      if (body === undefined) return problem('invalid-request');
      return run({ params, request, body, rawBody, idempotencyKey: request.headers.get('idempotency-key') ?? '' });
    });
  }

  const holdHandlers = [
    http.post<{ eventId: string }>('/v1/events/:eventId/holds', signed(({ params, body }) => {
      const auto = body?.auto;
      const failure = autoFailure(auto) ?? holdFailure(body?.seatIds);
      if (failure) return failure;
      const seatIds = auto ? (autoSeats?.(auto) ?? ['B-1-3', 'B-1-4']) : (body?.seatIds ?? []);
      return HttpResponse.json(holds.create(params.eventId, seatIds, { assigned: Boolean(auto) }), { status: 201 });
    })),

    http.get<{ holdId: string }>('/v1/holds/:holdId', answeringRejections(problem, ({ request, params }) => {
      if (!sessions.isOpen(request.headers.get('x-admission-token'))) return problem('purchase-session-ended');
      const frozen = options.payments === 'paused';
      const hold = holds.read(params.holdId, { frozen });
      return HttpResponse.json(frozen ? { ...hold, expiresAt: new Date(now() + FROZEN_LEFT_S * 1000).toISOString(), frozen: true } : hold);
    })),

    http.delete<{ holdId: string }>('/v1/holds/:holdId', signed(({ params }) => {
      const failure = HOLD_ACTION_FAILURES[options.holdAction];
      if (failure) return problem(failure);
      holds.release(params.holdId);
      return new HttpResponse(null, { status: 204 });
    })),

    http.post<{ holdId: string }>('/v1/holds/:holdId/extension', signed(({ params }) => {
      const failure = options.holdAction === 'already' ? 'hold-already-extended' : HOLD_ACTION_FAILURES[options.holdAction];
      return failure ? problem(failure) : HttpResponse.json(holds.extend(params.holdId));
    })),

    http.patch<{ holdId: string }>('/v1/holds/:holdId/seats', signed(({ params, body }) => {
      const failure = options.holdAction === 'already' ? 'hold-in-payment' : HOLD_ACTION_FAILURES[options.holdAction];
      if (failure) return problem(failure);
      const add = listOf(body?.add);
      const remove = listOf(body?.remove);
      if (add.length + remove.length === 0 || add.some((seatId) => remove.includes(seatId))) return problem('invalid-request');
      const hold = holds.changeSeats(params.holdId, { add, remove });
      return hold ? HttpResponse.json(hold) : new HttpResponse(null, { status: 204 });
    })),

    http.delete('/v1/events/:eventId/purchase-session', signed(() => new HttpResponse(null, { status: 204 }))),
  ];

  function autoFailure(auto: object | undefined) {
    if (!auto) return undefined;
    if (options.hold === 'auto-unsupported' || (options.hold === 'normal' && !autoSeats)) return problem('auto-assign-not-supported');
    return options.hold === 'no-match' ? problem('manual-selection-required') : undefined;
  }

  function holdFailure(seatIds: string[] = []) {
    if (options.hold === 'race') return problem('seat-already-held', { suggestedSeats: ['A-5-5', 'A-5-6'] });
    if (options.hold === 'recent') return problem('seat-recently-released', { recentlyReleasedSeats: seatIds, reholdAvailableAt: new Date(now() + MINUTE / 2).toISOString() });
    const failure = HOLD_FAILURES[options.hold];
    return failure ? problem(failure) : undefined;
  }

  const orderHandlers = [
    http.post('/v1/orders', signed(({ request, body, rawBody, idempotencyKey }) => {
      if (!idempotencyKey) return problem('invalid-request');
      const replayed = orders.replay(idempotencyKey, rawBody);
      if (replayed) return HttpResponse.json(replayed, { status: 201 });

      const holdId = String(body?.holdId);
      const eventId = holds.eventIdOf(holdId);
      if (options.order === 'hold-gone' || eventId === undefined) return problem('not-found');
      const refusal = orderRefusal(body.consents, accountPhoneOf(request));
      if (refusal) return problem(refusal);
      // 응답을 잃은 뒤 새 키로 다시 온 주문: 앞서 만든 주문을 알려 준다
      const madeBefore = options.order === 'lost-response' ? orders.orderIdOfHold(holdId) : undefined;
      if (madeBefore) return problem('hold-already-ordered', { orderId: madeBefore });
      return HttpResponse.json(orders.create({ key: idempotencyKey, fingerprint: rawBody, hold: holds.read(holdId, { frozen: true }), eventId }), { status: 201 });
    })),

    http.post<{ orderId: string }>('/v1/orders/:orderId/payments', signed(({ params: { orderId }, request, rawBody, idempotencyKey }) => {
      const { order, holdId, eventId } = orders.recordOf(orderId);
      if (options.payments === 'paused') return problem('new-payment-paused', { holdRemainingSeconds: FROZEN_LEFT_S });
      const failure = PAYMENT_FAILURES[options.payments];
      if (failure) return problem(failure);

      const attemptId = orders.startAttempt(orderId, idempotencyKey, rawBody);
      const returnTo = new URL(request.url).searchParams.get('webOrigin') ?? webOrigin;
      const back = `${returnTo}/booking/${encodeURIComponent(eventId)}/checkout/return?order=${encodeURIComponent(orderId)}&pg=SIMULATOR`;
      return HttpResponse.json(
        {
          attemptId,
          pg: 'SIMULATOR',
          switched: false,
          holdExpiresAt: holds.eventIdOf(holdId) && holds.read(holdId, { frozen: true }).expiresAt,
          allowedPayMethods: ['CARD', 'EASY_PAY', 'TRANSFER', 'MOBILE'],
          checkout: { clientKey: 'sim_ck_mock', customerKey: 'mock-customer', orderId, orderName: orderNameOf(eventId), amount: order.amount, successUrl: back, failUrl: back },
        },
        { status: 201 },
      );
    })),

    http.post<{ orderId: string }>('/v1/orders/:orderId/payment-acceptance', signed(({ params: { orderId }, body }) => {
      const payment: Payment = body ?? {};
      orders.assertAcceptable(orderId, payment);
      const failure = ACCEPTANCE_FAILURES[options.accept];
      if (failure) return problem(failure);
      orders.accept(orderId, payment);
      return HttpResponse.json({ orderId, status: 'ACCEPTED' }, { status: 202 });
    })),

    http.get<{ orderId: string }>('/v1/orders/:orderId/payment-status', answeringRejections(problem, ({ params: { orderId } }) => {
      if (options.pay === 'gone') return problem('not-found');
      orders.recordOf(orderId);
      if (options.pay === 'expired') return problem('order-expired');
      const status = orders.paymentStatus(orderId);
      if (options.pay === 'unauthorized') return unauthorized();
      return HttpResponse.json(PAYMENT_RESULTS[options.pay]?.(now()) ?? status);
    })),

    http.get('/v1/tickets', () =>
      HttpResponse.json({ items: orders.purchased().map(({ orderId }) => ({ ticketId: `t-${orderId}`, eventId: options.ticketEvent || 'e', seatLabel: 'A구역 1열 1번', gateZone: '동문', status: 'ISSUED' })) })),
  ];

  /** 주문할 수 없는 까닭의 오류 이름 */
  function orderRefusal(consents: any, accountPhone: string | null): string | undefined {
    if (consents?.provisionToSeller !== true || consents.salesTerms !== true) return 'consent-required';
    if (options.order === 'consent-outdated' || consents.consentVersion !== CONSENT_VERSION) return 'consent-version-outdated';
    if (options.order === 'no-id') return 'identity-verification-required';
    // 예매자 휴대폰은 계정 등록 번호다(ADR-0503)
    if (accountPhone === null) return 'contact-required';
    return ORDER_FAILURES[options.order];
  }

  return { handlers: [...holdHandlers, ...orderHandlers], purchased: orders.purchased };
}

const listOf = (value: unknown): string[] => (Array.isArray(value) ? value : []);

/** 빈 본문은 null, 깨진 JSON은 undefined */
function parsed(rawBody: string): any {
  if (rawBody === '') return null;
  try {
    return JSON.parse(rawBody);
  } catch {
    return undefined;
  }
}
