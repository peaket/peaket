// 결제 포트(docs/features/payment.md §2.1 'PG 어댑터 계약', ADR-0029). 주문 Saga와 payment-svc는 이 포트에만 기대고 결제사의 세부를 모른다.
// 어댑터는 토스페이먼츠(기본)·포트원 V2·시뮬레이터 셋이다. 결과는 결제사와 상관없이 같은 표준 결과로 돌려준다.
import type { EscrowPort } from './escrow.js';

export type PgName = 'TOSS' | 'PORTONE' | 'SIMULATOR';

/** 능력 플래그(ADR-0029 결정 2, ADR-0036·0044). 서버 승인을 지원하지 않는 결제 수단·채널은 입장권 결제에 내놓지 않는다(POL-013) */
export interface PgCapabilities {
  serverConfirm: boolean;
  /** 결제창 인증 뒤 승인 기한 */
  confirmDeadlineMs: number;
  partialCancel: boolean;
  webhookSignature: boolean;
  /** 결제사의 멱등키 보관 시간. 코드에 고정하지 않고 여기서 받는다(기술 검토 낮음-070) */
  idempotencyRetentionMs: number;
  /** 채널별 호출 상한(초당). 실행기 앞의 채널 토큰 버킷이 쓴다(domain/pg-call-guard.ts, BUILD_ORDER PRF-183) */
  callsPerSecond: number;
  redirectCheckout: boolean;
  /** 승인 한 건이 쓰는 호출 토큰 수. 없으면 1이다. 승인 답에 금액이 없어 승인 뒤 조회를 함께 부르는 포트원은 2다(BUILD_ORDER HOT-140, 코드 리뷰) */
  confirmCallCost?: number;
  /** 이 채널이 받는 결제수단. 없으면 다섯 가지 모두다(BUILD_ORDER PRF-190) */
  payMethods?: readonly PayMethod[];
}

/** 결제수단(openapi 결제 시도 payMethod, proto PrepareCheckoutRequest.pay_method와 같은 값, BUILD_ORDER PRF-190) */
export const PAY_METHODS = ['CARD', 'EASY_PAY', 'TRANSFER', 'VIRTUAL_ACCOUNT', 'MOBILE'] as const;
export type PayMethod = (typeof PAY_METHODS)[number];

/** 결제 상점(proto PaymentStore, payment.pg_store). 굿즈 택배만 ESCROW다(BAT-605 계획) */
export const PAYMENT_STORES = ['STANDARD', 'ESCROW'] as const;
export type PaymentStore = (typeof PAYMENT_STORES)[number];

/** 에스크로 상점의 허용 수단: 토스 에스크로가 받는 카드·계좌이체·가상계좌뿐이다(간편결제·휴대폰 제외, docs/features/payment.md §6) */
export const ESCROW_PAY_METHODS: readonly PayMethod[] = ['CARD', 'TRANSFER', 'VIRTUAL_ACCOUNT'];

/** 에스크로 결제창의 주문 상품(proto TossEscrowProduct, openapi createShopOrderPayment의 escrowProducts) */
export interface EscrowProduct {
  readonly id: string;
  readonly name: string;
  readonly code: string;
  readonly unitPrice: number;
  readonly quantity: number;
}

export interface CheckoutOrder {
  orderId: string;
  orderName: string;
  /** 서버가 계산한 금액(원) */
  amount: number;
  /** 결제사 구매자 키(없으면 비회원 표시) */
  customerKey?: string;
  /** 에스크로 상점의 주문 상품. 에스크로가 아니면 없다 */
  escrowProducts?: readonly EscrowProduct[];
}

export interface CheckoutAttempt {
  attemptId: string;
  successUrl: string;
  failUrl: string;
}

/** 계약 원본 TossCheckout과 같은 칸(docs/api/proto/peaket/payment/v1/payment.proto) */
export interface TossCheckoutValues {
  clientKey: string;
  customerKey: string;
  orderId: string;
  orderName: string;
  amount: number;
  successUrl: string;
  failUrl: string;
  /** 에스크로 상점의 주문 상품. 에스크로가 아니면 없다(proto TossCheckout.escrow_products) */
  escrowProducts?: readonly EscrowProduct[];
}

export interface PortoneCheckoutValues {
  storeId: string;
  channelKey: string;
  /** pay-{orderId} */
  paymentId: string;
  orderName: string;
  totalAmount: number;
  /** 결제 통화(proto PortoneCheckout.currency) */
  currency: 'KRW';
  redirectUrl: string;
  /** 결제사가 그대로 돌려주는 값. 대사의 주문 대조가 읽는다(proto PortoneCheckout.custom_data, BUILD_ORDER HOT-153이 넘긴 것) */
  customData: { orderId: string };
}

/** 결제창 값. 시뮬레이터는 토스와 같은 모양이다(proto README 2026-10-28) */
export type CheckoutValues = { toss: TossCheckoutValues } | { portone: PortoneCheckoutValues } | { simulator: TossCheckoutValues };

/** 승인 표준 결과(payment §2.1 '공통 결과 코드 정규화') */
export type ConfirmOutcome = 'APPROVED' | 'ALREADY_APPROVED' | 'IN_PROGRESS' | 'DECLINED' | 'WAITING_FOR_DEPOSIT' | 'UNKNOWN';

/** 분석용 실패 범주(ADR-0052). UNKNOWN을 조회로 실패라 확정한 것과 결제사 오류는 PG_ERROR */
export const FAILURE_CATEGORIES = ['CARD_DECLINED', 'USER_ABORTED', 'VALIDATION', 'EXPIRED', 'PG_ERROR', 'THROTTLED', 'DEPOSIT_CANCELED'] as const;
export type FailureCategory = (typeof FAILURE_CATEGORIES)[number];

/**
 * 결제 수단 연결값 계산용 카드 정보(payment §2.1 '결제 수단 연결값'). 어댑터가 결제사 값을 공통 값으로 맞춰 싣는다.
 * 가린 번호는 계산에만 쓰고 저장하거나 로그에 쓰지 않는다. 발급사·종류를 모르면 빈 글자다(BUILD_ORDER HOT-145)
 */
export interface ConfirmCard {
  /** 결제사가 준 가린 번호. 없을 수 있다 */
  maskedNumber?: string;
  /** BIN(토스는 가린 번호의 앞 6자리, 포트원은 card.bin). 없을 수 있다 */
  bin?: string;
  issuerCode: string;
  cardType: string;
}

/** 결제 수단 분류(asyncapi PaymentEvent.payMethodCategory와 같은 값) */
export type PayMethodCategory = 'CARD' | 'EASY_PAY' | 'TRANSFER' | 'OTHER';

/**
 * 가상계좌 발급 정보(payment §6 '입금 확인의 첫 구현', BUILD_ORDER HOT-151). 어댑터가 결제사 공식 칸에서 채우고, 없거나 모양이 틀린 칸만 뺀다(코드 리뷰 M5).
 * 계좌번호와 secret은 저장 앞에서만 쓰고 로그·사건·지표에 싣지 않는다
 */
export interface ConfirmVirtualAccount {
  accountNumber?: string;
  /** 결제사가 준 은행 코드·이름 */
  bank?: string;
  /** 입금 기한(ISO 8601). 결제사가 주지 않았으면 없다 */
  dueAt?: string;
  /** 입금 통보 대조용 값(토스 secret). 포트원은 없다 */
  secret?: string;
}

export interface ConfirmResult {
  outcome: ConfirmOutcome;
  paymentRef: string;
  /** 일시 장애(연결 실패·읽기 시간 초과·5xx, 승인 뒤 조회 포함)로 답을 받지 못했다. 서킷 판정에만 쓴다(UNKNOWN일 때만 참이다, BUILD_ORDER PRF-200) */
  outage?: true;
  amount?: number;
  /** 가상계좌 발급 정보(WAITING_FOR_DEPOSIT일 때만, BUILD_ORDER HOT-151) */
  virtualAccount?: ConfirmVirtualAccount;
  /** 결제사가 준 승인 시각(ISO 8601, 결제사 오프셋 그대로) */
  approvedAt?: string;
  failureCategory?: FailureCategory;
  /** 결제사 원래 코드(로그·대응표용) */
  pgCode?: string;
  card?: ConfirmCard;
  /** 결제 수단 분류. 어댑터가 결제사 값을 분류해 싣는다. 모르면 비운다(결제 사건의 payMethodCategory, BUILD_ORDER PRF-181) */
  method?: PayMethodCategory;
}

export type QueryStatus = 'READY' | 'IN_PROGRESS' | 'APPROVED' | 'PARTIAL_CANCELED' | 'CANCELED' | 'FAILED' | 'EXPIRED' | 'WAITING_FOR_DEPOSIT';

export type QueryResult =
  | {
      kind: 'FOUND';
      paymentRef: string;
      orderRef: string;
      status: QueryStatus;
      amount: number;
      balanceAmount: number;
      /** 결제사가 답한 통화. 답에 없으면 비운다(자동 취소만 본다, ADR-0565) */
      currency?: string;
      approvedAt?: string;
      /** 결제 수단 분류. 어댑터가 결제사 값을 분류해 싣는다. 모르면 비운다(BUILD_ORDER PRF-182, 코드 리뷰) */
      method?: PayMethodCategory;
      /** 결제 수단 연결값 계산용 카드 정보(UNKNOWN을 조회로 승인 확정할 때 쓴다, BUILD_ORDER HOT-145) */
      card?: ConfirmCard;
      /** 가상계좌 발급 정보(UNKNOWN을 조회로 입금 대기로 확정할 때 쓴다, BUILD_ORDER HOT-151) */
      virtualAccount?: ConfirmVirtualAccount;
      /** 매표소 단말기가 마지막으로 카드를 거절한 시각(epoch ms, ADR-0648). 거절은 결제를 끝내지 않는다 */
      cardDeclinedAtMs?: number;
    }
  | { kind: 'NOT_FOUND' }
  /** throttled는 결제사가 429로 답했을 때만 참이다(pg_throttled_total에 세고 상한은 낮추지 않는다, BUILD_ORDER PRF-183). outage는 일시 장애(연결 실패·읽기 시간 초과·5xx)일 때만 참이다(서킷 판정, BUILD_ORDER PRF-200) */
  | { kind: 'UNKNOWN'; throttled?: true; outage?: true };

/** 단독 조회 한 번의 선택(BUILD_ORDER PRF-182, 코드 리뷰) */
export interface QueryOptions {
  /** 이 조회의 시간 한도(ms). 어댑터의 읽기 시간 초과를 넘지 않는 범위에서 쓴다. 없으면 읽기 시간 초과다 */
  timeoutMs?: number;
  /** 원장의 결제 시도 ID(포트원 txId). 있으면 답의 결제 시도와 대조해 다르면 UNKNOWN이다. 토스·시뮬레이터는 넘기지 않는다(BUILD_ORDER HOT-140, 코드 리뷰) */
  expectedTxId?: string;
}

/** 운영 결제 도구의 결제사 원문 조회 선택(ADR-0477 결정 2, docs/features/payment.md §4.1) */
export interface RawQueryOptions {
  /** 이 조회의 시간 한도(ms). 어댑터의 읽기 시간 초과를 넘지 않는 범위에서 쓴다 */
  timeoutMs?: number;
}

/** 결제사 원문 200 답의 취소 요약. known이 거짓이면 금액·상태 모양을 믿을 수 없다 */
export interface PgRawCancelSummary {
  readonly known: boolean;
  readonly successfulAmounts: readonly number[];
  readonly pending: boolean;
}

/**
 * 결제사 단건 조회 원문 결과(ADR-0477 결정 2). raw는 200 JSON 객체이고 결제 참조가 요청과 같을 때만 싣는다.
 * 정해진 코드의 404만 NOT_FOUND이고, 그 밖의 실패·비JSON·다른 결제 참조는 raw 없이 UNAVAILABLE이다
 */
export type PgRawLookupResult = {
  outcome: 'FOUND' | 'NOT_FOUND' | 'UNAVAILABLE';
  raw?: Record<string, unknown>;
  statusNormalized?: QueryStatus;
  totalAmount?: number;
  balanceAmount?: number;
  cancelSummary: PgRawCancelSummary;
};

/** 거래 조회 한 건(대사, payment §8, BUILD_ORDER HOT-153). 토스는 거래마다 한 줄(승인·취소), 포트원은 결제마다 한 줄이다 */
export interface PgTransaction {
  /** 결제 참조(토스 paymentKey, 포트원 paymentId) */
  readonly paymentRef: string;
  /** 결제사가 준 주문 참조(포트원은 pay- 앞머리를 뗀 값) */
  readonly orderRef: string;
  readonly status: QueryStatus;
  readonly amount: number;
  /** 거래 시각(epoch ms) */
  readonly atMs: number;
}

/** 거래 조회의 못 읽는 줄(BUILD_ORDER HOT-153 코드 리뷰 M13). 모양을 믿을 수 있는 칸만 싣는다: paymentRef는 그 줄의 결제 참조 또는 줄의 해시(unreadable-…), orderRef는 없으면 빈 글이다 */
export interface PgUnreadableRow {
  readonly paymentRef: string;
  readonly orderRef: string;
}

/** 거래 조회 결과. PAGE의 nextCursor가 없으면 끝이고 unreadable은 못 읽는 줄이다. UNKNOWN은 일시 실패(시간 초과·5xx·429·응답 전체의 모양 틀림)이고 throttled는 429일 때만 참이다 */
export type ListTransactionsResult = { readonly kind: 'PAGE'; readonly items: readonly PgTransaction[]; readonly nextCursor?: string; readonly unreadable?: readonly PgUnreadableRow[] } | { readonly kind: 'UNKNOWN'; readonly throttled?: true };

/** 거래 조회 한 번의 입력 */
export interface ListTransactionsRequest {
  /** 범위 시작(epoch ms) */
  readonly fromMs: number;
  /** 범위 끝(epoch ms, 그 시각은 빼지 않는다: 결제사 규격이 끝을 포함할 수 있어 호출자가 넓힌다) */
  readonly toMs: number;
  /** 앞 호출의 nextCursor */
  readonly cursor?: string;
  readonly limit: number;
  /** 이 호출의 시간 한도(ms) */
  readonly timeoutMs?: number;
}

/** 취소 표준 결과(payment §2.1 결제 취소 API) */
export type CancelOutcome = 'CANCELLED' | 'CANCEL_PENDING' | 'REJECTED' | 'UNKNOWN';

export interface CancelResult {
  outcome: CancelOutcome;
  /** UNKNOWN 가운데 결제사가 429로 처리 전에 돌려보낸 것이 분명할 때만 참이다 */
  throttled?: true;
  balanceAmount?: number;
  pgCode?: string;
  /** REJECTED의 까닭이 환불 계좌 확인 실패(은행·계좌번호·예금주)일 때만 싣는다(docs/features/payment.md §6 '가상계좌 환불 계좌 전달의 첫 구현', BUILD_ORDER GAT-090) */
  reason?: 'REFUND_ACCOUNT_INVALID';
}

/**
 * 가상계좌 결제의 환불 계좌(docs/features/payment.md §6 '구현에서 정한 것' ②, ADR-0050 결정 3). 결제사 취소 본문에만 싣는다.
 * 저장·로그·사건·지표에 싣지 않는다. bankCode는 토스 은행 코드 표의 두 자리 숫자, accountNumber는 숫자 1~20자, holderName은 1~60자다
 */
export interface RefundAccount {
  readonly bankCode: string;
  readonly accountNumber: string;
  readonly holderName: string;
}

// 계좌 모양 한 규칙(docs/features/payment.md §6 '구현에서 정한 것' ②⑦, P-T74): packages/validation의 refundAccountShape와 같은 규칙이다.
// 이 파일은 v0 이미지(build:lib, 결제 포트·시뮬레이터만 설치)에도 들어가 그 패키지를 가져오지 못해 규칙을 여기에 같이 두고,
// 같은 표(packages/validation/test/fixtures/refund-account-cases.json)를 두 쪽 시험이 돌아 어긋남을 잡는다. gRPC로 온 값의 공백은 먼저 뺀다(겹친 가드).
const REFUND_BANK_CODE = /^[0-9]{2}$/;
const REFUND_ACCOUNT_RAW = /^[0-9-]{1,30}$/;
const REFUND_ACCOUNT_NUMBER = /^[0-9]{1,20}$/;
const REFUND_HOLDER_MAX = 60;
const REFUND_CONTROL = /[\u0000-\u001f\u007f]/;

/** 모양이 맞는 계좌만 돌려준다. 계좌번호의 공백·하이픈은 뺀다. 틀리면 undefined(계좌가 없는 것과 같게 다룬다). 던지지 않고 값을 글에 싣지 않는다 */
export function refundAccountOf(raw: { readonly bankCode?: unknown; readonly accountNumber?: unknown; readonly holderName?: unknown } | undefined): RefundAccount | undefined {
  if (raw === undefined || raw === null || typeof raw !== 'object') return undefined;
  const { bankCode, accountNumber, holderName } = raw;
  if (typeof bankCode !== 'string' || typeof accountNumber !== 'string' || typeof holderName !== 'string') return undefined;
  const compact = accountNumber.replace(/\s/g, '');
  // 은행 코드는 토스 은행 코드 표의 두 자리 26개만 받는다(공용 refundAccountShape와 같은 목록, BAT-425 RN-01). 목록 밖은 계좌가 없는 것과 같다
  if (!REFUND_BANK_CODE.test(bankCode) || portoneBankOf(bankCode) === undefined || !REFUND_ACCOUNT_RAW.test(compact)) return undefined;
  const number = compact.replace(/-/g, '');
  const holder = holderName.trim();
  const holderLength = [...holder].length;
  if (!REFUND_ACCOUNT_NUMBER.test(number)) return undefined;
  if (holderLength === 0 || holderLength > REFUND_HOLDER_MAX || REFUND_CONTROL.test(holder)) return undefined;
  return { bankCode, accountNumber: number, holderName: holder };
}

/**
 * 토스 은행 코드(두 자리) → 포트원 Bank 열거값(docs/features/payment.md §6 '구현에서 정한 것' ②, 2026-11-19 [가정]: 포트원 공식 스키마의 Bank 값 이름과 토스 은행 코드 표를 맞춘 것이다.
 * 실제 서버 대조 때 고친다). 포트원은 계좌 거절을 따로 나타내는 오류 유형을 공식 문서에서 찾지 못해 계좌를 실은 취소의 거절도 일반 거절로 읽는다([가정])
 */
const PORTONE_BANK_OF = new Map<string, string>([
  ['02', 'KDB'],
  ['03', 'IBK'],
  ['06', 'KOOKMIN'],
  ['07', 'SUHYUP'],
  ['11', 'NONGHYUP'],
  ['12', 'LOCAL_NONGHYUP'],
  ['20', 'WOORI'],
  ['23', 'SC_FIRST'],
  ['27', 'CITI'],
  ['31', 'DAEGU'],
  ['32', 'BUSAN'],
  ['34', 'GWANGJU'],
  ['35', 'JEJU'],
  ['37', 'JEONBUK'],
  ['39', 'KYONGNAM'],
  ['45', 'KFCC'],
  ['48', 'SHINHYUP'],
  ['50', 'SAVINGS_BANK'],
  ['54', 'HSBC'],
  ['64', 'NFCF'],
  ['71', 'POST'],
  ['81', 'HANA'],
  ['88', 'SHINHAN'],
  ['89', 'K_BANK'],
  ['90', 'KAKAO'],
  ['92', 'TOSS'],
]);

/** 토스 은행 코드 → 포트원 Bank. 대응표에 없으면 undefined */
export function portoneBankOf(bankCode: string): string | undefined {
  return PORTONE_BANK_OF.get(bankCode);
}
/** 웹훅은 확정 데이터가 아니라 조회를 부르는 신호다(ADR-0029 결정 5). 상태를 싣지 않는다 */
export interface WebhookTrigger {
  kind: 'TRIGGER';
  /** 결제사별 중복 제거 키 */
  dedupKey: string;
  /** 토스 입금 통보는 결제 키 없이 주문 ID만 온다(BUILD_ORDER HOT-150) */
  paymentRef?: string;
  orderRef?: string;
  /** 토스 입금 통보의 secret(원장의 해시와 대조한다, BUILD_ORDER HOT-151). 그 밖의 사건에는 없다. 로그에 싣지 않는다 */
  depositSecret?: string;
  /** 결제사가 입금 완료를 알렸다(토스 입금 통보 DONE, 포트원 Transaction.Paid, BUILD_ORDER HOT-151 코드 리뷰). 결과가 아니라 조회 간격을 정하는 신호다 */
  depositDone?: true;
  /** 결제사가 입금 완료를 되돌렸다고 알렸다(토스 입금 통보 WAITING_FOR_DEPOSIT, 포트원 Transaction.VirtualAccountIssued, BUILD_ORDER HOT-152). 결과가 아니라 조회를 부르는 신호다 */
  depositReversed?: true;
  /** 서명 확인의 결과(토스). verified 확인함, missing 서명 머리가 없음, unchecked 보안 키를 넣지 않아 보지 않음. 지표로만 센다 */
  signature?: 'verified' | 'missing' | 'unchecked';
}

/** 웹훅을 거절한 까닭. 닫힌 값만 쓴다(보안 로그·지표에 원문이 실리지 않게, BUILD_ORDER HOT-150) */
export type WebhookInvalidReason = 'NO_SECRET' | 'HEADER' | 'TIMESTAMP' | 'SIGNATURE' | 'BODY';

/**
 * 웹훅 해석 결과(P-T17, BUILD_ORDER HOT-150, HOT-140이 넘긴 것). 거절과 무시를 나눈다.
 * - INVALID: 서명·머리·본문 모양이 틀렸다
 * - IGNORED: 형식은 맞는데 받지 않는 사건이다
 * - TRIGGER: 단독 조회를 부르는 신호다
 */
export type WebhookParseResult = { kind: 'INVALID'; reason: WebhookInvalidReason } | { kind: 'IGNORED' } | WebhookTrigger;

export type HeaderBag = Readonly<Record<string, string | readonly string[] | undefined>>;

export interface PaymentGatewayPort {
  readonly pg: PgName;
  capabilities(): PgCapabilities;
  checkout(order: CheckoutOrder, attempt: CheckoutAttempt, payMethod: string): CheckoutValues;
  /**
   * idemKey는 confirm-{orderId}(ADR-0029 결정 4).
   * confirmToken은 포트원 paymentToken이다(원장의 pg_confirm_token에서 실행기가 넘긴다. 답 뒤 원장이 지운다, BUILD_ORDER HOT-140). 그 호출에만 쓰고 담아 두지 않는다.
   * txId는 포트원 결제 시도 ID다(원장의 pg_tx_id). 승인 본문의 검증값과 뒤따르는 조회의 대조값으로 쓴다(BUILD_ORDER HOT-140, 코드 리뷰)
   */
  confirm(c: { orderId: string; paymentRef: string; amount: number; idemKey: string; confirmToken?: string; txId?: string }): Promise<ConfirmResult>;
  /** NOT_FOUND는 결제사가 정해진 코드로 '없다'고 답했을 때만이다. 그 밖의 404·JSON이 아닌 답은 중간 장비의 답일 수 있어 UNKNOWN이다 */
  query(paymentRef: string, options?: QueryOptions): Promise<QueryResult>;
  /** 운영 결제 도구의 원문 단건 조회(선택). 없는 어댑터는 부르는 쪽이 UNAVAILABLE로 본다(ADR-0477 결정 2) */
  rawQuery?(paymentRef: string, options?: RawQueryOptions): Promise<PgRawLookupResult>;
  /** 기간 안의 거래를 한 묶음 읽는다(대사). 던지지 않는다(일시 실패는 UNKNOWN) */
  listTransactions(r: ListTransactionsRequest): Promise<ListTransactionsResult>;
  /**
   * 취소 한 번. idemKey는 cancel-{cancellationId}, amount 'ALL'은 전액이다.
   * expectedBalance는 이 취소 앞의 취소 가능 금액(포트원 currentCancellableAmount)이다. 호출자가 첫 전송 전에 저장한 값을
   * 재시도에도 그대로 넘긴다. 같은 멱등키의 본문이 달라지면 결제사가 거절하기 때문이다(BUILD_ORDER HOT-140, 코드 리뷰).
   * refundAccount는 가상계좌 결제의 환불 계좌다(있을 때만 본문에 싣고 저장하지 않는다). 계좌 확인 실패는 REJECTED + reason REFUND_ACCOUNT_INVALID다
   * (docs/features/payment.md §6 '가상계좌 환불 계좌 전달의 첫 구현', BUILD_ORDER GAT-090).
   */
  cancel(c: { paymentRef: string; amount: number | 'ALL'; reason: string; idemKey: string; expectedBalance?: number; refundAccount?: RefundAccount }): Promise<CancelResult>;
  /** 본문은 원문 바이트를 UTF-8로 읽은 글이다. 던지지 않는다 */
  parseWebhook(headers: HeaderBag, body: string): WebhookParseResult;
  /** 결제대금예치 거래(ADR-0632). 예치를 쓰지 않는 결제사는 없다 */
  readonly escrow?: EscrowPort;
}

/**
 * 승인 한 번(승인 호출 + 뒤따르는 조회)에 어댑터가 쓰는 시간의 합 상한 70초 [가정](읽기 시간 초과 60초 [가정] + 조회 몫).
 * 실행기의 임대 75초 [가정]보다 짧아야 호출 중인 행을 다음 실행기가 잔해로 잡지 않는다(BUILD_ORDER PRF-181, 코드 리뷰)
 */
export const CONFIRM_CALL_BUDGET_MS = 70_000;

/** 멱등키 형식(ADR-0029 결정 4). 두 결제사 규격(토스 300자, 포트원 16~256자 ASCII)을 함께 맞춘다 */
export const CANCEL_IDEM_KEY = /^cancel-[A-Za-z0-9_-]{1,64}$/;
export const confirmIdemKey = (orderId: string) => `confirm-${orderId}`;

/** 매표소 단말기 결제(ADR-0648)의 결제 참조 앞머리 */
const ONSITE_REF_PREFIX = 'onsite_';
/** 단말기 결제의 결제 참조. 우리가 정하므로 단말기의 답을 받지 못해도 결제사에 물을 수 있다 */
export const onsitePaymentRefOf = (orderId: string): string => `${ONSITE_REF_PREFIX}${orderId}`;
export const isOnsitePaymentRef = (paymentRef: string): boolean => paymentRef.startsWith(ONSITE_REF_PREFIX);
