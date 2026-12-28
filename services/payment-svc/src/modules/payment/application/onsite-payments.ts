// 매표소 단말기 결제의 시작·그만두기·쓸 수 있는지(proto StartOnsitePayment·StopOnsitePayment·GetOnsitePaymentAvailability, ADR-0648,
// docs/features/payment.md §2.1 '매표소 단말기'). 승인과 실패는 여기서 정하지 않는다: 단말기나 화면이 보낸 성공을 믿지 않고 결제사 조회(PaymentUnknownResolver)만 원장을 바꾼다.
import { type Clock, uuidv7 } from '@peaket/platform';
import { isLowerUuid, PaymentInputError, PaymentNotFoundError } from '../domain/confirm-command.js';
import {
  ONSITE_CALL_RESERVE_MS,
  ONSITE_CALL_TIMEOUT_MS,
  OnsitePaymentConflictError,
  type OnsitePaymentRecord,
  type OnsiteStopOutcome,
  type OnsiteTerminalPort,
  OnsiteUnavailableError,
  parseStartOnsitePayment,
  type StartOnsitePaymentInput,
} from '../domain/onsite-payment.js';
import type { PgName } from '../domain/payment-gateway.js';
import type { CallBudget, OnsitePaymentLog, OnsitePaymentStore } from '../domain/ports.js';

export interface OnsitePaymentsDeps {
  readonly store: OnsitePaymentStore;
  /** 없으면 이 환경에 단말기 결제가 없다 */
  readonly terminal?: { readonly port: OnsiteTerminalPort; readonly pg: PgName };
  readonly clock: Clock;
  readonly log: OnsitePaymentLog;
  /** 조회를 앞당긴 뒤 이 파드의 조회 실행기를 바로 깨운다. 던지지 않는다 */
  readonly wakeQueries?: () => void;
}

export interface StartOnsitePaymentAnswer {
  readonly paymentId: string;
  readonly result: 'SENT' | 'UNKNOWN';
}

export class OnsitePayments {
  constructor(private readonly d: OnsitePaymentsDeps) {}

  available(): boolean {
    return this.d.terminal !== undefined;
  }

  /**
   * 원장에 먼저 적고 커밋한 뒤에만 단말기로 보낸다. 거꾸로면 카드가 승인됐는데 원장이 없는 결제가 생긴다.
   * 다시 부르면 같은 참조로 다시 보내고(결제사가 멱등), 이미 끝난 결제는 보내지 않는다.
   * @throws PaymentInputError · OnsiteUnavailableError(아무것도 적지 않는다) · OnsitePaymentConflictError(금액·회차가 다르거나 온라인 결제가 이미 있음)
   */
  async start(input: StartOnsitePaymentInput, budget?: CallBudget): Promise<StartOnsitePaymentAnswer> {
    const { clock, terminal } = this.d;
    const remainingMs = this.#remainingOf(budget);
    if (terminal === undefined) throw new OnsiteUnavailableError();
    const command = parseStartOnsitePayment(input);
    const opened = await this.d.store.open(
      { paymentId: uuidv7(clock), attemptId: uuidv7(clock), eventKey: uuidv7(clock), orderId: command.orderId, eventId: command.eventId, amount: command.amount, pg: terminal.pg, nowMs: clock.now() },
      budget,
    );
    if (opened === 'OTHER_STORE' || opened.amount !== command.amount || opened.eventId !== command.eventId) throw new OnsitePaymentConflictError();
    const { paymentId } = opened;
    if (opened.status !== 'UNKNOWN') return { paymentId, result: 'SENT' };
    const timeoutMs = callTimeoutOf(remainingMs());
    if (timeoutMs === undefined) return { paymentId, result: 'UNKNOWN' };
    const sent = await terminal.port.requestPayment({ paymentRef: opened.paymentRef, orderId: command.orderId, amount: command.amount, orderName: command.orderName, terminalId: command.terminalId, timeoutMs });
    if (sent.kind === 'REJECTED') this.d.log.rejected({ orderId: command.orderId, code: sent.code });
    return { paymentId, result: sent.kind === 'SENT' ? 'SENT' : 'UNKNOWN' };
  }

  /**
   * 단말기의 요청을 닫고, 결과를 바로 확인하도록 조회를 지금으로 당긴다. 닫았는지 몰라도 당긴다(승인됐으면 그 조회가 알아낸다).
   * @throws PaymentInputError · PaymentNotFoundError(단말기 결제가 없음) · OnsiteUnavailableError(끝나지 않았는데 단말기 결제 설정이 없음)
   */
  async stop(orderId: string, budget?: CallBudget): Promise<OnsiteStopOutcome> {
    const remainingMs = this.#remainingOf(budget);
    if (!isLowerUuid(orderId)) throw new PaymentInputError('order_id');
    const payment = await this.d.store.find(orderId, budget);
    if (payment === undefined) throw new PaymentNotFoundError();
    const known = finishedStopOf(payment);
    if (known !== undefined) return known;
    if (this.d.terminal === undefined) throw new OnsiteUnavailableError();
    const timeoutMs = callTimeoutOf(remainingMs());
    const outcome = timeoutMs === undefined ? 'UNKNOWN' : await this.d.terminal.port.stop({ paymentRef: payment.paymentRef, timeoutMs });
    await this.d.store.queryNow(payment.paymentId, this.d.clock.now(), { remainingMs: remainingMs() });
    this.d.wakeQueries?.();
    return outcome;
  }

  /** 호출을 시작한 때부터 센 남은 시간 */
  #remainingOf(budget: CallBudget | undefined): () => number {
    const startedMs = this.d.clock.monotonicMs();
    return () => (budget === undefined ? Number.POSITIVE_INFINITY : budget.remainingMs - (this.d.clock.monotonicMs() - startedMs));
  }
}

/** 원장이 이미 끝난 결제의 그만두기 답. 끝나지 않았으면 undefined */
function finishedStopOf(payment: OnsitePaymentRecord): OnsiteStopOutcome | undefined {
  if (payment.status === 'UNKNOWN') return undefined;
  return payment.wasApproved ? 'ALREADY_APPROVED' : 'STOPPED';
}

/** 단말기 호출에 쓸 시간. 남은 시간이 모자라면 undefined(부르지 않는다) */
function callTimeoutOf(remainingMs: number): number | undefined {
  const ms = Math.floor(Math.min(ONSITE_CALL_TIMEOUT_MS, remainingMs - ONSITE_CALL_RESERVE_MS));
  return ms > 0 ? ms : undefined;
}
