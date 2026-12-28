// 매표소 단말기 결제의 포트와 규칙(docs/features/payment.md §2.1 '매표소 단말기', docs/features/box-office.md §5, ADR-0648). 프레임워크·저장소·결제사를 모른다.
// 온라인 결제와 다른 점은 하나다: 카드를 대는 순간 돈이 빠져 서버가 마지막에 승인하지 않는다. 그래서 원장을 처음부터 결과 모름(UNKNOWN)으로 적고, 승인·실패는 결제사 조회만 정한다.
// 결제 참조의 앞머리(payment-gateway.ts isOnsitePaymentRef)로 온라인 결제와 가른다. 원장의 상점 칸을 들고 다니지 않아도 조회·취소·대사가 맞는 결제사로 간다.
import type { PaymentLedgerStatus } from './confirm-command.js';
import { isLowerUuid, PAYMENT_AMOUNT_MAX, PaymentInputError } from './confirm-command.js';
import type { PaymentGatewayPort, PgName } from './payment-gateway.js';
import { isOrderName } from './pg-selection.js';

/** 매표소 단말기 결제의 상점(payment.pg_store). 온라인 결제 상점(PAYMENT_STORES)에는 없다: 결제창과 결제사 고르기에 나오지 않는다(POL-036) */
export const ONSITE_STORE = 'ONSITE';

/** 단말기로 보낸 뒤 첫 조회까지 1초 [가정] */
export const ONSITE_FIRST_QUERY_MS = 1_000;
/** 카드를 기다리는 동안의 조회 간격 2초 [가정]. 창구 앞에 관객이 서 있어 온라인처럼 60초까지 늘리지 않는다 */
export const ONSITE_QUERY_INTERVAL_MS = 2_000;
/** 단말기 호출 하나의 시간 한도 2초 [가정](RPC 데드라인 3초 안) */
export const ONSITE_CALL_TIMEOUT_MS = 2_000;
/** 단말기 호출 뒤 원장을 쓰고 답하도록 남기는 시간 300ms [가정] */
export const ONSITE_CALL_RESERVE_MS = 300;

/** 매표 기기 ID의 모양: 로그와 결제사 호출에 실을 수 있는 글자 1~64자 [가정] */
const TERMINAL_ID = /^[A-Za-z0-9_-]{1,64}$/;

export interface OnsiteTerminalRequest {
  readonly paymentRef: string;
  readonly orderId: string;
  readonly amount: number;
  /** 단말기 화면과 영수증에 보일 이름 */
  readonly orderName: string;
  readonly terminalId: string;
  readonly timeoutMs: number;
}

/** REJECTED는 결제사가 받지 않았다고 분명히 답한 것이다(그만둔 결제, 없는 단말기 등). UNKNOWN은 갔는지 모른다 */
export type OnsiteRequestOutcome = { readonly kind: 'SENT' } | { readonly kind: 'UNKNOWN' } | { readonly kind: 'REJECTED'; readonly code: string };
export type OnsiteStopOutcome = 'STOPPED' | 'ALREADY_APPROVED' | 'UNKNOWN';

/**
 * 매장 단말기로 결제를 받는 결제사(ADR-0648). 실제 단말기 계약이 없어 지금은 흉내 서버 구현 하나뿐이다. 두 메서드 모두 던지지 않는다.
 * 결과는 여기서 받지 않는다: 같은 참조로 묻는 결제사 조회(PaymentGatewayPort.query)만 원장을 바꾼다.
 */
export interface OnsiteTerminalPort {
  /** 단말기에 금액을 보낸다. paymentRef로 멱등하다. 그만둔 참조는 다시 열리지 않는다 */
  requestPayment(r: OnsiteTerminalRequest): Promise<OnsiteRequestOutcome>;
  /** 그 요청을 닫는다. 닫힌 뒤에는 늦게 댄 카드도 승인되지 않는다. 결제사가 모르는 참조도 닫는다(시작이 늦게 도착할 수 있다) */
  stop(r: { readonly paymentRef: string; readonly timeoutMs: number }): Promise<OnsiteStopOutcome>;
}

/** 단말기 결제를 받는 결제사 하나: 단말기 요청과, 그 결제의 조회·취소·거래 조회 */
export type OnsiteGateway = PaymentGatewayPort & OnsiteTerminalPort;

/** 받는 층이 넘기는 값(검사 전). 칸이 없으면 빈 글·NaN이다 */
export interface StartOnsitePaymentInput {
  readonly orderId: string;
  readonly eventId: string;
  readonly amount: number;
  readonly orderName: string;
  readonly terminalId: string;
}

/** @throws PaymentInputError 입력이 틀림(field = proto 칸 이름) */
export function parseStartOnsitePayment(input: StartOnsitePaymentInput): StartOnsitePaymentInput {
  if (!isLowerUuid(input.orderId)) throw new PaymentInputError('order_id');
  if (!isLowerUuid(input.eventId)) throw new PaymentInputError('event_id');
  if (!(Number.isInteger(input.amount) && input.amount >= 1 && input.amount <= PAYMENT_AMOUNT_MAX)) throw new PaymentInputError('amount');
  if (!isOrderName(input.orderName)) throw new PaymentInputError('order_name');
  if (!TERMINAL_ID.test(input.terminalId)) throw new PaymentInputError('terminal_id');
  return input;
}

/** 원장의 단말기 결제 한 행 */
export interface OnsitePaymentRecord {
  readonly paymentId: string;
  readonly orderId: string;
  readonly eventId: string | null;
  readonly amount: number;
  readonly paymentRef: string;
  readonly status: PaymentLedgerStatus;
  /** 승인된 적이 있는가. 금액이 달라 자동 취소로 닫힌 결제(CANCELED)는 승인된 적이 없다 */
  readonly wasApproved: boolean;
}

/** 새 단말기 결제. 원장의 결과 모름 행과 같은 모양으로 적는다 */
export interface NewOnsitePayment {
  readonly paymentId: string;
  readonly attemptId: string;
  readonly eventKey: string;
  readonly orderId: string;
  readonly eventId: string;
  readonly amount: number;
  readonly pg: PgName;
  readonly nowMs: number;
}

/** 이 환경에는 단말기 결제가 없다(gRPC FAILED_PRECONDITION) */
export class OnsiteUnavailableError extends Error {
  override readonly name = 'OnsiteUnavailableError';
  readonly code = 'FAILED_PRECONDITION' as const;
  constructor() {
    super('단말기 결제를 설정하지 않았다');
  }
}

/** 같은 주문 ID로 금액이나 회차가 다른 결제가 이미 있다(gRPC ALREADY_EXISTS) */
export class OnsitePaymentConflictError extends Error {
  override readonly name = 'OnsitePaymentConflictError';
  readonly code = 'ALREADY_EXISTS' as const;
  constructor() {
    super('같은 주문 ID의 다른 결제가 이미 있다');
  }
}
