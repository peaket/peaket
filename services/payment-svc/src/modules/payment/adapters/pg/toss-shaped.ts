// 토스 모양 결제사의 공통 어댑터(docs/features/payment.md §2.1, BUILD_ORDER PRF-184). 토스 어댑터와, 토스와 같은 모양의 시뮬레이터 어댑터가 함께 쓴다.
// - 플랫폼 외부 호출 클라이언트로 부른다: 추적 머리 없음, 리디렉트 안 따름, 남은 시간 안의 시간 초과(docs/observability.md §6).
// - 읽기 시간 초과는 60초 [가정](payment §2.1 '읽기 시간 초과 권장'). 끊김·시간 초과·5xx는 결과 모름(UNKNOWN)이다.
// - 결과 코드는 payment §2.1 '공통 결과 코드 정규화'와 '분석용 실패 범주'로 바꾼다. 대응표는 이 파일과 계약 시험이 정본이다.
// - 승인 답의 읽기(PRF-181 코드 리뷰): 거절로 읽는 것은 JSON code가 있는 4xx뿐이다. 200이 아닌 2xx·3xx·408·JSON code가 없는 4xx와 그 밖은
//   결제사가 무엇을 했는지 모르므로 UNKNOWN이다. 200 답은 주문 ID를 대조해 다르면 UNKNOWN이다. 다만 429는 code와 상관없이 한도 초과다(PRF-183 코드 리뷰, 조회와 같다. 처리되지 않은 요청이라 재전송으로 넘긴다).
//   일시 오류 코드와 대응표에 없는 코드도 UNKNOWN이다. 취소 답도 같은 규칙으로 읽는다(PRF-184 코드 리뷰).
// - 연결 묶음(PRF-183 코드 리뷰): 승인·취소는 fetch, 조회(GET)는 queryFetch로 나간다(승인 호출이 연결을 다 쥐어도 조회가 막히지 않게). queryFetch가 없으면 fetch 하나다.
// - 조회 답의 읽기(PRF-182 코드 리뷰): NOT_FOUND는 JSON code가 NOT_FOUND_PAYMENT인 404뿐이다. 그 밖의 404·JSON이 아닌 답은 UNKNOWN이다.
// - 시크릿 키는 #authorization(비공개 칸)에만 둔다. 객체를 로그로 찍거나 JSON으로 바꿔도 실리지 않는다([ASVS v5.0.0-16.2.5]).
// - 이 파일은 v0 이미지(build:lib)에도 들어간다. 서버 전용 부품(undici, pg-http.ts)을 가져오지 않는다.
import { createExternalHttpClient, systemClock, type Clock, type ExternalHttpClient } from '@peaket/platform';
import {
  CANCEL_IDEM_KEY,
  CONFIRM_CALL_BUDGET_MS,
  confirmIdemKey,
  type CancelResult,
  type CheckoutAttempt,
  type CheckoutOrder,
  type CheckoutValues,
  type ConfirmResult,
  type FailureCategory,
  type HeaderBag,
  type ListTransactionsRequest,
  type ListTransactionsResult,
  type PaymentGatewayPort,
  type PgTransaction,
  type PgUnreadableRow,
  type PayMethodCategory,
  type PgCapabilities,
  type PgName,
  type PgRawCancelSummary,
  type PgRawLookupResult,
  type QueryOptions,
  type QueryResult,
  type QueryStatus,
  type RawQueryOptions,
  type RefundAccount,
  type WebhookParseResult,
} from '../../domain/payment-gateway.js';
import type { EscrowPort } from '../../domain/escrow.js';
import { TossEscrow } from './toss-escrow.js';
import { tossCardOf } from './card-fields.js';
import { num, pgRequest, str, unreadableRowOf, type PgReply } from './pg-reply.js';
import { tossVirtualAccountOf } from './virtual-account-fields.js';

export interface TossShapedOptions {
  /** 결제사 주소 */
  baseUrl: string;
  /** 시크릿 키. Basic 인증 머리로만 나간다 */
  secretKey: string;
  /** 읽기 시간 초과 상한(ms). 기본 60초 [가정] */
  readTimeoutMs?: number;
  /** 승인 호출 + 뒤따르는 조회의 시간 합 상한(ms). 기본 CONFIRM_CALL_BUDGET_MS 70초 [가정] */
  confirmBudgetMs?: number;
  clock?: Clock;
  fetch?: typeof fetch;
  /** 조회(GET) 전용 연결 묶음의 fetch. 없으면 fetch를 쓴다 */
  queryFetch?: typeof fetch;
}

const TRANSMISSION_ID = 'tosspayments-webhook-transmission-id';
/** 결제사가 준 값을 키로 찾으므로 Map이다(객체면 constructor 같은 내장 이름이 상태로 읽힌다, PRF-184 코드 리뷰) */
const STATUS: ReadonlyMap<string, QueryStatus> = new Map<string, QueryStatus>([
  ['READY', 'READY'],
  ['IN_PROGRESS', 'IN_PROGRESS'],
  ['WAITING_FOR_DEPOSIT', 'WAITING_FOR_DEPOSIT'],
  ['DONE', 'APPROVED'],
  ['PARTIAL_CANCELED', 'PARTIAL_CANCELED'],
  ['CANCELED', 'CANCELED'],
  ['ABORTED', 'FAILED'],
  ['EXPIRED', 'EXPIRED'],
]);
/** 응답 method(토스와 시뮬레이터가 같은 글) → 결제 수단 분류. 표에 없는 값은 비운다 */
const METHOD_CATEGORY: ReadonlyMap<string, PayMethodCategory> = new Map<string, PayMethodCategory>([
  ['카드', 'CARD'],
  ['간편결제', 'EASY_PAY'],
  ['계좌이체', 'TRANSFER'],
  ['가상계좌', 'OTHER'],
  ['휴대폰', 'OTHER'],
  ['문화상품권', 'OTHER'],
  ['도서문화상품권', 'OTHER'],
  ['게임문화상품권', 'OTHER'],
]);
const DEFAULT_READ_TIMEOUT_MS = 60_000;
/** 조회의 404가 '결제 없음'이라고 결제사가 답한 것임을 뜻하는 코드 */
const NOT_FOUND_PAYMENT = 'NOT_FOUND_PAYMENT';
const USER_ABORTED = new Set(['PAY_PROCESS_CANCELED', 'PAY_PROCESS_ABORTED']);
const VALIDATION = new Set(['INVALID_REQUEST', 'NOT_FOUND_PAYMENT', 'DUPLICATED_ORDER_ID', 'IDEMPOTENCY_KEY_REUSED']);
/** 토스 오류 코드 문서가 일시 오류·재시도로 적은 코드(2026-11-09 확인). 처리됐는지 알 수 없어 승인·취소 모두 단독 조회가 정한다(PRF-184 코드 리뷰) */
const TRANSIENT_CODES = new Set([
  'PROVIDER_ERROR',
  'CARD_PROCESSING_ERROR',
  'FAILED_INTERNAL_SYSTEM_PROCESSING',
  'FAILED_PAYMENT_INTERNAL_SYSTEM_PROCESSING',
  'FAILED_CARD_COMPANY_RESPONSE',
  'UNKNOWN_PAYMENT_ERROR',
  'COMMON_ERROR',
  'FORBIDDEN_CONSECUTIVE_REQUEST',
  'FAILED_METHOD_HANDLING_CANCEL',
  'FAILED_REFUND_PROCESS',
]);
/**
 * 취소 답의 멱등키 재사용(같은 멱등키에 다른 본문). 업무 거절이 아니라 결과 모름이다(앞 본문이 처리됐는지 모른다, docs/features/payment.md §6 '구현에서 정한 것' ⑥,
 * BAT-420-rest 리뷰 반영 RV-02). 토스 공식 글(멱등성 설명, 2026-11-19 확인)은 같은 키·다른 본문을 422로 답한다고만 적고 코드 이름은 적지 않아,
 * 코드 IDEMPOTENCY_KEY_REUSED(시뮬레이터와 같은 이름)는 [가정]이다. 422이고 이 코드면 UNKNOWN이다
 */
const CANCEL_IDEM_REUSED = 'IDEMPOTENCY_KEY_REUSED';
/**
 * 취소 답의 환불 계좌 확인 실패 코드(토스 오류 코드 문서 '결제 취소', 2026-11-19 확인): 계좌번호·예금주 불일치, 틀린 계좌번호, 틀린 은행, 입금이 안 되는 계좌, 해약 계좌.
 * 계좌를 실어 보낸 취소에서만 계좌 거절로 읽는다(docs/features/payment.md §6 '구현에서 정한 것' ③)
 */
const REFUND_ACCOUNT_REJECTED = new Set(['INVALID_REFUND_ACCOUNT_INFO', 'INVALID_REFUND_ACCOUNT_NUMBER', 'INVALID_BANK', 'FORBIDDEN_BANK_REFUND_REQUEST', 'FAILED_CLOSED_ACCOUNT_REFUND']);
/** 토스 거래 조회의 시각 모양(KST, 초까지, 2026-11-09 공식 문서 확인. 오프셋을 받지 않는다) */
const kstDateTime = (ms: number): string => new Date(ms + 9 * 3_600_000).toISOString().slice(0, 19);
/** 웹훅의 결제 키·주문 ID 모양: 공백·제어 문자가 없는 ASCII 1~200자 */
const WEBHOOK_REF = /^[\x21-\x7e]{1,200}$/;
/** 전송 ID는 저장하는 키라 글자와 길이만 묶는다: 공백·제어 문자가 없는 ASCII 1~128자 [가정]. 토스 문서가 불투명한 글이라고 적어 그 안의 형식은 보지 않는다 */
const TRANSMISSION_ID_SHAPE = /^[\x21-\x7e]{1,128}$/;

const rawUnavailable = (): PgRawLookupResult => ({ outcome: 'UNAVAILABLE', cancelSummary: { known: false, successfulAmounts: [], pending: true } });
const rawNotFound = (): PgRawLookupResult => ({ outcome: 'NOT_FOUND', cancelSummary: { known: false, successfulAmounts: [], pending: true } });
const plainObjectOf = (v: unknown): Record<string, unknown> | undefined => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);

/** 매표소 단말기가 마지막으로 카드를 거절한 시각(흉내 단말기의 onsite.lastDeclinedAt, ADR-0648). 없거나 시각이 아니면 undefined */
function lastDeclinedAtMsOf(json: Record<string, unknown> | undefined): number | undefined {
  const at = Date.parse(str(plainObjectOf(json?.onsite)?.lastDeclinedAt) ?? '');
  return Number.isNaN(at) ? undefined : at;
}

/**
 * 토스 모양 취소 요약(ADR-0477 결정 2). cancels 배열이 있으면 각 항목의 cancelAmount가 유한 수이고 cancelStatus가 글이어야 한다.
 * DONE만 성공 합에 세고 DONE이 아닌 항목이 있으면 pending이다. cancels가 없거나 null이면 DONE이고 totalAmount === balanceAmount일 때만 빈 성공 목록이다
 */
function tossCancelSummaryOf(raw: Record<string, unknown>): PgRawCancelSummary {
  const unknown: PgRawCancelSummary = { known: false, successfulAmounts: [], pending: true };
  // 취소한 적이 없는 결제의 cancels는 null로 온다
  if (raw.cancels !== undefined && raw.cancels !== null) {
    if (!Array.isArray(raw.cancels)) return unknown;
    const successfulAmounts: number[] = [];
    let pending = false;
    for (const item of raw.cancels) {
      const row = plainObjectOf(item);
      if (row === undefined) return unknown;
      const cancelAmount = num(row.cancelAmount);
      const cancelStatus = str(row.cancelStatus);
      if (cancelAmount === undefined || cancelStatus === undefined) return unknown;
      if (cancelStatus === 'DONE') successfulAmounts.push(cancelAmount);
      else pending = true;
    }
    return { known: true, successfulAmounts, pending };
  }
  const status = str(raw.status);
  const totalAmount = num(raw.totalAmount);
  const balanceAmount = num(raw.balanceAmount);
  if (status === 'DONE' && totalAmount !== undefined && balanceAmount !== undefined && totalAmount === balanceAmount) {
    return { known: true, successfulAmounts: [], pending: false };
  }
  return unknown;
}

/**
 * 거절로 읽을 수 있는 답의 결제사 코드. 결제사가 JSON code로 답한 4xx만이고, 나머지(200이 아닌 2xx·3xx·408·JSON code가 없는 4xx)는 중간 장비의 답일 수 있어
 * undefined다(결과를 가정하지 않는다). 승인과 취소가 같은 규칙으로 읽는다(PRF-184 코드 리뷰)
 */
const rejectionCodeOf = (r: Exclude<PgReply, 'NO_ANSWER'>): string | undefined => {
  const code = str(r.json?.code);
  return r.status < 400 || r.status === 408 || !code ? undefined : code;
};

/** 거래 조회의 한 줄. 칸이 비었거나 모르는 상태면 undefined(못 읽는 줄)다 */
function tossTransactionOf(raw: unknown): PgTransaction | undefined {
  const row = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const status = STATUS.get(str(row.status) ?? '');
  const amount = num(row.amount);
  const paymentRef = str(row.paymentKey);
  const orderRef = str(row.orderId);
  const atMs = Date.parse(str(row.transactionAt) ?? '');
  if (!status || amount === undefined || !paymentRef || !orderRef || Number.isNaN(atMs)) return undefined;
  return { paymentRef, orderRef, status, amount, atMs };
}

interface TossWebhookBody {
  readonly eventType?: unknown;
  readonly data?: { readonly paymentKey?: unknown; readonly orderId?: unknown };
  readonly secret?: unknown;
  readonly orderId?: unknown;
  readonly transactionKey?: unknown;
  readonly status?: unknown;
  readonly createdAt?: unknown;
}

/** 웹훅 본문의 참조 값. 글이 아니거나 모양(WEBHOOK_REF)이 틀리면 undefined다 */
const webhookRefOf = (v: unknown): string | undefined => {
  const ref = str(v);
  return ref !== undefined && WEBHOOK_REF.test(ref) ? ref : undefined;
};

/** 웹훅 전송 ID 머리(이름의 대소문자를 가리지 않는다). 없거나 모양이 틀리면 undefined다 */
function transmissionIdOf(headers: HeaderBag): string | undefined {
  let id: string | undefined;
  for (const [k, v] of Object.entries(headers)) if (k.toLowerCase() === TRANSMISSION_ID) id = typeof v === 'string' ? v : undefined;
  return id !== undefined && TRANSMISSION_ID_SHAPE.test(id) ? id : undefined;
}

export abstract class TossShapedGateway implements PaymentGatewayPort {
  abstract readonly pg: PgName;
  readonly #http: ExternalHttpClient;
  readonly #queryHttp: ExternalHttpClient;
  readonly #authorization: string;
  readonly #clock: Clock;
  readonly #readTimeoutMs: number;
  readonly #confirmBudgetMs: number;
  readonly escrow: EscrowPort;

  /** @param provider 외부 호출 클라이언트의 제공자 이름(span·정규 로그 줄) */
  protected constructor(provider: string, o: TossShapedOptions) {
    this.#clock = o.clock ?? systemClock;
    this.#readTimeoutMs = o.readTimeoutMs ?? DEFAULT_READ_TIMEOUT_MS;
    this.#confirmBudgetMs = o.confirmBudgetMs ?? CONFIRM_CALL_BUDGET_MS;
    const client = (f: typeof fetch | undefined) => createExternalHttpClient({ provider, baseUrl: o.baseUrl, timeoutCapMs: this.#readTimeoutMs, clock: o.clock, fetch: f });
    this.#http = client(o.fetch);
    this.#queryHttp = o.queryFetch === undefined ? this.#http : client(o.queryFetch);
    this.escrow = new TossEscrow((...args) => this.#call(...args));
    this.#authorization = `Basic ${Buffer.from(`${o.secretKey}:`).toString('base64')}`;
  }

  abstract capabilities(): PgCapabilities;
  abstract checkout(order: CheckoutOrder, attempt: CheckoutAttempt, payMethod: string): CheckoutValues;

  /**
   * 결제사가 코드로 거절한 승인의 실패 범주. 결제사마다 다른 코드는 어댑터가 덧붙인다(payment §2.1 '분석용 실패 범주').
   * undefined는 대응표에 없는 코드다. 돈이 잡혔을 수 있어 실패로 쓰지 않고 UNKNOWN으로 둔다(단독 조회가 정한다, PRF-184 코드 리뷰)
   */
  protected failureCategoryOf(status: number, code: string): FailureCategory | undefined {
    if (status === 401 || status === 403) return 'PG_ERROR';
    if (code === 'NOT_FOUND_PAYMENT_SESSION') return 'EXPIRED';
    if (USER_ABORTED.has(code)) return 'USER_ABORTED';
    if (VALIDATION.has(code)) return 'VALIDATION';
    return undefined;
  }

  async confirm(c: { orderId: string; paymentRef: string; amount: number; idemKey: string }): Promise<ConfirmResult> {
    if (c.idemKey !== confirmIdemKey(c.orderId)) throw new TypeError(`승인 멱등키는 confirm-{주문 ID}여야 한다: ${c.idemKey}`);
    const startedMs = this.#clock.monotonicMs();
    const r = await this.#call('POST', '/v1/payments/confirm', {}, { paymentKey: c.paymentRef, orderId: c.orderId, amount: c.amount }, c.idemKey);
    const unknown: ConfirmResult = { outcome: 'UNKNOWN', paymentRef: c.paymentRef };
    if (r === 'NO_ANSWER' || r.status >= 500) return { ...unknown, outage: true };
    if (r.status === 200) return this.#confirmAnswerOf(c, r.json);
    const answeredCode = str(r.json?.code);
    // 429는 어디서 왔든 결제사까지 처리되지 않은 요청이다. 재전송 다음 시도만 늦춘다(조회의 429와 같다)
    if (r.status === 429) return { outcome: 'DECLINED', paymentRef: c.paymentRef, failureCategory: 'THROTTLED', ...(answeredCode ? { pgCode: answeredCode } : {}) };
    const code = rejectionCodeOf(r);
    if (code === undefined) return unknown;
    if (r.status === 409 || code === 'ALREADY_PROCESSING_REQUEST') return { outcome: 'IN_PROGRESS', paymentRef: c.paymentRef, pgCode: code };
    if (code === 'ALREADY_PROCESSED_PAYMENT') return this.#confirmProcessed(c, startedMs);
    if (TRANSIENT_CODES.has(code)) return unknown;
    const failureCategory = this.failureCategoryOf(r.status, code);
    if (failureCategory === undefined) return unknown;
    return { outcome: 'DECLINED', paymentRef: c.paymentRef, failureCategory, pgCode: code };
  }

  /** 승인 요청의 200 답을 읽는다. 승인도 입금 대기도 아니면 결과 모름이다 */
  #confirmAnswerOf(c: { orderId: string; paymentRef: string }, json: Record<string, unknown> | undefined): ConfirmResult {
    const unknown: ConfirmResult = { outcome: 'UNKNOWN', paymentRef: c.paymentRef };
    // 다른 주문의 답을 이 주문의 결과로 쓰지 않는다
    if (json === undefined || str(json.orderId) !== c.orderId) return unknown;
    const status = str(json.status);
    if (status === 'WAITING_FOR_DEPOSIT') {
      const virtualAccount = tossVirtualAccountOf(json);
      return { outcome: 'WAITING_FOR_DEPOSIT', paymentRef: c.paymentRef, amount: num(json.totalAmount), ...(virtualAccount ? { virtualAccount } : {}) };
    }
    if (status !== 'DONE') return unknown;
    return { outcome: 'APPROVED', ...this.#approvedFields(c.paymentRef, json) };
  }

  /** 결제사가 이미 처리한 결제라고 답했다. 단건 조회로 이 주문의 승인인지 확인한다 */
  async #confirmProcessed(c: { orderId: string; paymentRef: string }, startedMs: number): Promise<ConfirmResult> {
    const unknown: ConfirmResult = { outcome: 'UNKNOWN', paymentRef: c.paymentRef };
    // 승인 + 조회의 합이 임대를 넘지 않게 남은 몫만 기다리고, 몫을 다 썼으면 부르지 않는다
    const leftMs = this.#confirmBudgetMs - (this.#clock.monotonicMs() - startedMs);
    if (leftMs < 1) return unknown;
    const q = await this.#call('GET', '/v1/payments/{paymentKey}', { paymentKey: c.paymentRef }, undefined, undefined, Math.min(leftMs, this.#readTimeoutMs));
    if (q === 'NO_ANSWER' || q.status >= 500) return { ...unknown, outage: true };
    if (q.status !== 200 || q.json === undefined) return unknown;
    // 결제사가 이 주문을 승인한 것을 확인했을 때만 ALREADY_APPROVED다. 금액은 조회 값을 그대로 실어, 다르면 실행기가 UNKNOWN + SEV1을 쓴다(승인된 결제를 FAILED로 쓰지 않는다, payment §2.1 ALREADY_APPROVED)
    const status = str(q.json.status);
    const isApproved = status === 'DONE' || status === 'PARTIAL_CANCELED';
    if (!isApproved || str(q.json.orderId) !== c.orderId) return unknown;
    return { outcome: 'ALREADY_APPROVED', ...this.#approvedFields(c.paymentRef, q.json) };
  }

  async query(paymentRef: string, options?: QueryOptions): Promise<QueryResult> {
    const timeoutCapMs = options?.timeoutMs === undefined ? undefined : Math.min(options.timeoutMs, this.#readTimeoutMs);
    const r = await this.#call('GET', '/v1/payments/{paymentKey}', { paymentKey: paymentRef }, undefined, undefined, timeoutCapMs);
    if (r === 'NO_ANSWER' || r.status >= 500) return { kind: 'UNKNOWN', outage: true };
    // 조회의 429는 다음 시도만 늦춘다. 표시만 실어 지표에 세게 한다(BUILD_ORDER PRF-183)
    if (r.status === 429) return { kind: 'UNKNOWN', throttled: true };
    // 결제사의 정해진 코드일 때만 없음이다. 그 밖의 404는 중간 장비의 답일 수 있다(PRF-182 코드 리뷰)
    if (r.status === 404) return str(r.json?.code) === NOT_FOUND_PAYMENT ? { kind: 'NOT_FOUND' } : { kind: 'UNKNOWN' };
    const status = STATUS.get(str(r.json?.status) ?? '');
    const amount = num(r.json?.totalAmount);
    const balanceAmount = num(r.json?.balanceAmount);
    const orderRef = str(r.json?.orderId);
    if (r.status !== 200 || !status || amount === undefined || balanceAmount === undefined || !orderRef) return { kind: 'UNKNOWN' };
    const approvedAt = str(r.json?.approvedAt);
    const method = METHOD_CATEGORY.get(str(r.json?.method) ?? '');
    const card = tossCardOf(r.json?.card);
    const currency = str(r.json?.currency);
    const virtualAccount = status === 'WAITING_FOR_DEPOSIT' ? tossVirtualAccountOf(r.json) : undefined;
    const cardDeclinedAtMs = lastDeclinedAtMsOf(r.json);
    return { kind: 'FOUND', paymentRef, orderRef, status, amount, balanceAmount, ...(currency ? { currency } : {}), ...(approvedAt ? { approvedAt } : {}), ...(method ? { method } : {}), ...(card ? { card } : {}), ...(virtualAccount ? { virtualAccount } : {}), ...(cardDeclinedAtMs === undefined ? {} : { cardDeclinedAtMs }) };
  }

  /**
   * 운영 결제 도구의 원문 단건 조회(ADR-0477 결정 2). 200 JSON 객체이고 paymentKey가 요청 참조와 같을 때만 원문을 보존한다.
   * 정의된 코드의 404만 NOT_FOUND이고, 그 밖의 실패·비JSON·배열·스칼라·다른 결제 참조는 raw 없이 UNAVAILABLE이다
   */
  async rawQuery(paymentRef: string, options?: RawQueryOptions): Promise<PgRawLookupResult> {
    const timeoutCapMs = options?.timeoutMs === undefined ? undefined : Math.min(options.timeoutMs, this.#readTimeoutMs);
    const r = await this.#call('GET', '/v1/payments/{paymentKey}', { paymentKey: paymentRef }, undefined, undefined, timeoutCapMs);
    if (r === 'NO_ANSWER' || r.status >= 500 || r.status === 429) return rawUnavailable();
    if (r.status === 404) return str(r.json?.code) === NOT_FOUND_PAYMENT ? rawNotFound() : rawUnavailable();
    if (r.status !== 200) return rawUnavailable();
    const raw = plainObjectOf(r.value);
    if (raw === undefined || str(raw.paymentKey) !== paymentRef) return rawUnavailable();
    const rawStatus = str(raw.status) ?? '';
    const statusNormalized = STATUS.get(rawStatus) ?? (rawStatus === 'PARTIALLY_CANCELED' ? 'PARTIAL_CANCELED' : undefined);
    const totalAmount = num(raw.totalAmount);
    const balanceAmount = num(raw.balanceAmount);
    return {
      outcome: 'FOUND',
      raw,
      ...(statusNormalized === undefined ? {} : { statusNormalized }),
      ...(totalAmount === undefined ? {} : { totalAmount }),
      ...(balanceAmount === undefined ? {} : { balanceAmount }),
      cancelSummary: tossCancelSummaryOf(raw),
    };
  }

  /** 거래 조회(토스 GET /v1/transactions, payment §8, BUILD_ORDER HOT-153) */
  async listTransactions(req: ListTransactionsRequest): Promise<ListTransactionsResult> {
    const r = await pgRequest(this.#queryHttp, {
      method: 'GET',
      path: '/v1/transactions',
      params: {},
      query: { startDate: kstDateTime(req.fromMs), endDate: kstDateTime(req.toMs), ...(req.cursor === undefined ? {} : { startingAfter: req.cursor }), limit: String(req.limit) },
      headers: { authorization: this.#authorization },
      ...(req.timeoutMs === undefined ? {} : { timeoutCapMs: Math.min(req.timeoutMs, this.#readTimeoutMs) }),
    });
    if (r === 'NO_ANSWER') return { kind: 'UNKNOWN' };
    if (r.status === 429) return { kind: 'UNKNOWN', throttled: true };
    if (r.status !== 200 || !Array.isArray(r.json)) return { kind: 'UNKNOWN' };
    const rows = r.json as unknown[];
    const items: PgTransaction[] = [];
    const unreadable: PgUnreadableRow[] = [];
    for (const raw of rows) {
      const item = tossTransactionOf(raw);
      // 못 읽는 줄 하나 때문에 묶음 전체를 실패시키지 않는다(BUILD_ORDER HOT-153 코드 리뷰 M13)
      if (item === undefined) unreadable.push(unreadableRowOf(raw, (x) => x.paymentKey, (x) => x.orderId));
      else items.push(item);
    }
    const full = rows.length === req.limit;
    const lastRow = rows[rows.length - 1] as Record<string, unknown> | null | undefined;
    const last = full ? str(lastRow?.transactionKey) : undefined;
    // 꽉 찬 묶음의 커서를 못 읽으면 끝으로 잘못 알고 뒤를 잃으므로 그 묶음을 일시 실패로 둔다
    if (full && last === undefined) return { kind: 'UNKNOWN' };
    return { kind: 'PAGE', items, ...(last === undefined ? {} : { nextCursor: last }), ...(unreadable.length === 0 ? {} : { unreadable }) };
  }

  async cancel(c: { paymentRef: string; amount: number | 'ALL'; reason: string; idemKey: string; refundAccount?: RefundAccount }): Promise<CancelResult> {
    if (!CANCEL_IDEM_KEY.test(c.idemKey)) throw new TypeError(`취소 멱등키는 cancel-{취소 ID}여야 한다: ${c.idemKey}`);
    // 가상계좌 환불 계좌는 refundReceiveAccount(bank·accountNumber·holderName)다(토스 결제 취소 API 공식 문서, 2026-11-19 확인). 이 본문을 로그에 싣지 않는다
    const body = {
      cancelReason: c.reason,
      ...(c.amount === 'ALL' ? {} : { cancelAmount: c.amount }),
      ...(c.refundAccount === undefined ? {} : { refundReceiveAccount: { bank: c.refundAccount.bankCode, accountNumber: c.refundAccount.accountNumber, holderName: c.refundAccount.holderName } }),
    };
    const r = await this.#call('POST', '/v1/payments/{paymentKey}/cancel', { paymentKey: c.paymentRef }, body, c.idemKey);
    if (r === 'NO_ANSWER' || r.status >= 500) return { outcome: 'UNKNOWN' };
    if (r.status === 429) return { outcome: 'UNKNOWN', throttled: true };
    if (r.status === 200) {
      const s = str(r.json?.status);
      if (s !== 'CANCELED' && s !== 'PARTIAL_CANCELED') return { outcome: 'UNKNOWN' };
      return { outcome: 'CANCELLED', balanceAmount: num(r.json?.balanceAmount) };
    }
    const code = rejectionCodeOf(r);
    // 일시 오류 코드는 취소가 됐는지 모른다(승인과 같다)
    if (code === undefined || TRANSIENT_CODES.has(code)) return { outcome: 'UNKNOWN' };
    if (code === CANCEL_IDEM_REUSED) return { outcome: 'UNKNOWN', pgCode: code };
    if (r.status === 409) return { outcome: 'CANCEL_PENDING', pgCode: code };
    // 이미 전액 취소된 결제를 전액 취소하면 바라는 상태와 같다
    if (code === 'ALREADY_CANCELED_PAYMENT' && c.amount === 'ALL') return { outcome: 'CANCELLED', balanceAmount: 0, pgCode: code };
    if (c.refundAccount !== undefined && REFUND_ACCOUNT_REJECTED.has(code)) return { outcome: 'REJECTED', pgCode: code, reason: 'REFUND_ACCOUNT_INVALID' };
    return { outcome: 'REJECTED', pgCode: code };
  }

  parseWebhook(headers: HeaderBag, body: string): WebhookParseResult {
    let msg: unknown;
    try {
      msg = JSON.parse(body);
    } catch {
      return { kind: 'INVALID', reason: 'BODY' };
    }
    if (msg === null || typeof msg !== 'object') return { kind: 'INVALID', reason: 'BODY' };
    const m = msg as TossWebhookBody;
    // 입금 통보(DEPOSIT_CALLBACK)는 사건 이름 없이 본문 최상위에 secret이 있다
    if (m.eventType === undefined && typeof m.secret === 'string') return this.#depositTrigger(m, m.secret);
    const id = transmissionIdOf(headers);
    if (id === undefined) return { kind: 'INVALID', reason: 'HEADER' };
    // 받지 않는 사건(지급대행 사건 등)은 거절이 아니라 무시다(P-T17)
    if (m.eventType !== 'PAYMENT_STATUS_CHANGED') return { kind: 'IGNORED' };
    const paymentRef = webhookRefOf(m.data?.paymentKey);
    if (paymentRef === undefined) return { kind: 'INVALID', reason: 'BODY' };
    const rawOrderRef = m.data?.orderId;
    if (rawOrderRef === undefined) return { kind: 'TRIGGER', dedupKey: `${this.pg}:${id}`, paymentRef };
    const orderRef = webhookRefOf(rawOrderRef);
    if (orderRef === undefined) return { kind: 'INVALID', reason: 'BODY' };
    return { kind: 'TRIGGER', dedupKey: `${this.pg}:${id}`, paymentRef, orderRef };
  }

  /**
   * 입금 통보(DEPOSIT_CALLBACK). 주문 ID와 대조할 secret을 싣는다(대조는 저장소가 원장의 해시와 한다, BUILD_ORDER HOT-151).
   * 중복 키는 거래 키·상태·통보 생성 시각(createdAt, 2026-11-09 공식 문서 확인)이다: 같은 거래가 두 번 되돌려져도 뒤 통보를 중복으로 버리지 않게 한다(BUILD_ORDER HOT-152 코드 리뷰).
   * 문서가 이 사건의 머리를 따로 적지 않고 전송 ID는 보낼 때마다 새로 나오므로 머리에 기대지 않는다. createdAt이 없거나 모양이 틀리면 거래 키와 상태만 쓴다(통보를 버리지 않는다)
   */
  #depositTrigger(m: TossWebhookBody, secret: string): WebhookParseResult {
    const orderRef = webhookRefOf(m.orderId);
    const transactionKey = webhookRefOf(m.transactionKey);
    const status = webhookRefOf(m.status);
    if (orderRef === undefined || transactionKey === undefined || status === undefined || webhookRefOf(secret) === undefined) return { kind: 'INVALID', reason: 'BODY' };
    const createdAt = webhookRefOf(m.createdAt);
    const notifiedAt = createdAt === undefined ? '' : `:${createdAt}`;
    return {
      kind: 'TRIGGER',
      dedupKey: `${this.pg}:deposit:${transactionKey}:${status}${notifiedAt}`,
      orderRef,
      depositSecret: secret,
      ...(status === 'DONE' ? { depositDone: true as const } : {}),
      ...(status === 'WAITING_FOR_DEPOSIT' ? { depositReversed: true as const } : {}),
    };
  }

  /** 결제사마다 다른 쓰기 경로를 어댑터가 부른다(인증 머리와 연결 묶음은 여기 둔다). 던지지 않는다 */
  protected post(path: string, params: Record<string, string>, body: unknown, timeoutMs: number): Promise<PgReply> {
    return this.#call('POST', path, params, body, undefined, Math.min(timeoutMs, this.#readTimeoutMs));
  }

  #approvedFields(paymentRef: string, json: Record<string, unknown>): Omit<ConfirmResult, 'outcome'> {
    const card = tossCardOf(json.card);
    const method = METHOD_CATEGORY.get(str(json.method) ?? '');
    return {
      paymentRef,
      amount: num(json.totalAmount),
      approvedAt: str(json.approvedAt),
      ...(card ? { card } : {}),
      ...(method ? { method } : {}),
    };
  }

  #call(method: 'GET' | 'POST', path: string, params: Record<string, string>, body?: unknown, idemKey?: string, timeoutCapMs?: number): Promise<PgReply> {
    return pgRequest(method === 'GET' ? this.#queryHttp : this.#http, {
      method,
      path,
      params,
      headers: {
        authorization: this.#authorization,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(idemKey ? { 'idempotency-key': idemKey } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      ...(timeoutCapMs === undefined ? {} : { timeoutCapMs }),
    });
  }
}
