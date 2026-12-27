// 승인된 예외 환불 실행(F-06-3 R-T26, transfer-refund §3.2·§7.2, POL-038 ①②⑧).
// ops가 승인 ID를 멱등키로 부른다. 시스템 잘못 환불은 EXCEPTION·공제 0원 전액, 재량 면제는 부분 환급만,
// 미성년 계약 취소는 MINOR_CONTRACT_CANCEL·공제 0원 전액이며 입장 시작·입장 기록이 있으면 거절한다.
// 돈의 차례(ADR-0473): 승인의 취소 행 전부를 한 트랜잭션에 적고, 커밋한 뒤 행 하나마다 그 행의 ID·금액으로 결제 취소 하나를 부른다.
// 결과를 모르는 행은 여기서 다시 보내지 않고 환급 실행기(RefundAfterEntry)가 같은 ID·금액으로 끝낸다.
// 티켓이 없는 항목(닫힌 주문)의 행은 항목 열쇠를 ticket_id로 써서 남은 환급액·중복 환급 막기가 항목을 맞춘다(ADR-0423 결정 2).
// 발권 전(APPROVED) 주문의 시스템 잘못 환불은 결제를 직접 취소하지 않고 사유 EXCEPTION 보상을 시작한다(ADR-0423 결정 7,
// payment §2 '승인 뒤 발권'·T20, specs/payment.qnt csConfirm → compStart): 보상 실행기가 발권 막기 → 결제 취소 → T20을 한다.
// 재량 면제 몫은 저장소의 남은 환급액이 이미 깎고(결정 8), 면제는 이미 환급된 티켓 기록(공제가 남은 취소)이 있어도 실행된다.
import { randomUUID } from 'node:crypto';
import { ProblemError, type Clock } from '@peaket/platform';
import { compensationCancellationId } from '../../booking/index.js';
import { approvalCancellationId, refundKeyOf, refundRetryDelayMs, type CancellationOrderView, type CancellationRecord } from '../domain/cancellation.js';
import type { ApprovalCompensations, ApprovalEntryRecords, ApprovalRefundWrites, ApprovalWriteLost, CancellationOrders, CancellationWrites, PaymentCancellations, TicketCancellations } from '../domain/ports.js';
import type { CancellationReason } from '../domain/cancellation.js';
import { ENTRY_CLOSE_SAFE_MS } from '../domain/refund-policy.js';
import { eventStartsAtOf } from './quote-cancellation.js';

export type ApprovalRefundKind = 'SYSTEM_FAULT_REFUND' | 'DISCRETIONARY_WAIVER' | 'MINOR_CONTRACT_CANCEL';
export type ApprovalRefundStatus = 'REFUNDED' | 'REFUND_PENDING' | 'REQUESTED';
export interface ApprovalRefundResult {
  status: ApprovalRefundStatus;
  cancellationId: string;
  refundAmount: number;
}
export interface ApprovalRefundInput {
  kind: ApprovalRefundKind;
  /** 주문 ID. FLAGGED REFUND는 승인 대상인 취소 ID를 그대로 받고 여기서 주문 ID로 푼다 */
  orderId: string;
  /** 같은 승인에 묶인 다른 주문(재량 면제의 relatedOrderIds). 없으면 orderId 하나다 */
  orderIds?: readonly string[];
  amount: number;
  reasonText?: string;
}

export class ApprovalRefundProblem extends Error {
  constructor(
    readonly type: string,
    readonly status: number,
    readonly title: string,
  ) {
    super(title);
    this.name = 'ApprovalRefundProblem';
  }
}

export interface ApprovalRefundDeps {
  readonly orders: CancellationOrders;
  readonly writes: CancellationWrites;
  /** 승인의 취소 행 쓰기(ADR-0473). 없으면 ticket-svc·payment-svc를 부르기 전에 409다 */
  readonly approvalWrites?: ApprovalRefundWrites;
  readonly tickets: TicketCancellations;
  readonly payments: PaymentCancellations;
  readonly entryRecords?: ApprovalEntryRecords;
  /**
   * 발권 전(APPROVED) 주문의 보상 저장소(ADR-0423 결정 7). 운영은 booking DrizzleCompensation이다.
   * 없으면 APPROVED 주문의 실행은 409다(결제·티켓 호출 0)
   */
  readonly compensations?: ApprovalCompensations;
  readonly clock: Clock;
}

/**
 * ApprovalRefundProblem을 HTTP 오류(ProblemError)로 바꾼다. 그 밖의 오류는 그대로 던져 500이 되게 한다
 * (예상 밖 오류를 4xx로 감추면 ops가 승인 상태를 잘못 적는다).
 */
const guard = async <T>(fn: () => Promise<T>): Promise<T> => {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof ApprovalRefundProblem) throw new ProblemError({ type: e.type, status: e.status, title: e.title });
    throw e;
  }
};
/**
 * 결제·티켓 취소 포트에 넘기는 값의 여유(300초 [가정]). 아래 호출들은 절대 시각(지금 + 300초)을 넘기지만 운영 gRPC 어댑터는
 * `deadlineMs`를 남은 ms로 읽고 자기 상한(결제 5초·티켓 2초)으로 자른다. 어느 쪽으로 읽어도 상한보다 크므로 실제 마감은 늘 그 상한이다.
 */
const DEADLINE_MS = 300_000;

const moneyOf = (o: CancellationOrderView): number => o.refundableAmount ?? o.ticketPrice;
/** 환급 행 열쇠(티켓 ID, 티켓 없는 항목은 항목 열쇠). 줄 번호도 모르는 옛 대역 행은 빈 글이다 */
const keyOf = (o: CancellationOrderView): string => refundKeyOf(o);
/** CS 확인 보상의 사유(ADR-0423 결정 7). 회차 취소 보상(EVENT_CANCELLED)과 가른다 */
const CS_COMPENSATION_REASON: CancellationReason = 'EXCEPTION';
/** 끝나지 않은 첫 시도를 환급 실행기가 이어 갈 때까지의 간격. 이 요청의 결제 취소와 겹치지 않게 비워 두지 않는다(ADR-0473 결정 6) */
const FIRST_RETRY_MS = refundRetryDelayMs(1);

/** 적을(적은) 취소 행 하나. 결제 취소의 ID·금액은 늘 이 값이다 */
interface RefundRow {
  readonly cancellationId: string;
  readonly orderId: string;
  readonly refundAmount: number;
}
interface NewRefundRow extends RefundRow {
  readonly ticketId: string;
}

/**
 * 입장 시작 뒤 환급(REQUESTED)을 실행기가 집을 시각. 예매 취소와 같은 보수적 마감(공연 시작 + 50시간 [가정])을 쓰고,
 * 이미 그 시각이 지났으면 지금부터 집게 한다(0행으로 멈추지 않게). 공연 시작을 모르면 판매 종료 + 24시간으로 센다
 */
function entryCloseDueMsOf(orders: readonly CancellationOrderView[], nowMs: number): number {
  const close = Math.max(...orders.map((o) => (o.eventStartsAtMs ?? eventStartsAtOf(o.saleEndsAtMs)) + ENTRY_CLOSE_SAFE_MS));
  return Math.max(nowMs, close);
}
const isUuid = (v: string): boolean => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);

/** 발권 전(APPROVED) 주문이나 시스템 잘못 환불의 보상 끝(COMPENSATED) 주문이 섞였는가(ADR-0423 결정 7) */
const goesToCompensation = (orders: readonly CancellationOrderView[], kind: ApprovalRefundKind): boolean =>
  orders.some((o) => o.orderStatus === 'APPROVED') || (kind === 'SYSTEM_FAULT_REFUND' && orders.some((o) => o.orderStatus === 'COMPENSATED'));

function assertOpenOrdersOfOnePayer(orders: readonly CancellationOrderView[]): void {
  if (orders.some((o) => o.orderStatus === 'REFUNDED' || o.orderStatus === 'CANCELED' || o.orderStatus === 'CANCELLED')) {
    throw new ApprovalRefundProblem('approval-refund-conflict', 409, '이미 환급·취소된 주문입니다');
  }
  if (new Set(orders.map((o) => o.payerAccountId)).size !== 1) throw new ApprovalRefundProblem('approval-refund-conflict', 409, '한 승인에 결제자가 다른 주문이 섞였습니다');
}

/** 주문 항목에 걸린 아직 끝나지 않은 취소(재량 면제 행은 티켓 ID가 기록용이라 종류로 본다) */
function activeCancellationsOf(orders: readonly CancellationOrderView[], prior: readonly CancellationRecord[]): CancellationRecord[] {
  const allTickets = new Set(orders.map(keyOf).filter((t) => t.length > 0));
  return prior.filter((c) => (c.state === 'REQUESTED' || c.state === 'REFUND_PENDING') && (c.kind === 'DISCRETIONARY_WAIVER' || allTickets.has(c.ticketId)));
}

function assertNotRefundedYet(remaining: readonly CancellationOrderView[], prior: readonly CancellationRecord[]): void {
  const remainingKeys = new Set(remaining.map(keyOf));
  if (prior.some((c) => c.state === 'REFUNDED' && remainingKeys.has(c.ticketId))) {
    throw new ApprovalRefundProblem('approval-refund-conflict', 409, '이미 취소·환급 기록이 있는 티켓입니다');
  }
}

/** 승인 금액: 재량 면제는 남은 환급액 안의 부분 금액, 그 밖은 남은 환급액 전액 */
function assertAmount(input: ApprovalRefundInput, remaining: readonly CancellationOrderView[]): void {
  const refundable = remaining.reduce((sum, o) => sum + moneyOf(o), 0);
  if (input.kind === 'DISCRETIONARY_WAIVER') {
    if (input.amount <= 0 || input.amount > refundable) throw new ApprovalRefundProblem('approval-refund-amount-mismatch', 422, '면제 금액이 남은 환급 금액을 넘습니다');
  } else if (refundable <= 0) {
    throw new ApprovalRefundProblem('approval-refund-conflict', 409, '환급할 남은 금액이 없습니다');
  } else if (input.amount !== refundable) {
    throw new ApprovalRefundProblem('approval-refund-amount-mismatch', 422, '승인 금액이 남은 환급 금액과 다릅니다');
  }
}

/** 금액을 읽을 때 본 주문 상태와 살아 있는 취소 행. 쓰기가 그사이 바뀌었는지 견준다(ADR-0473 결정 4) */
function seenOf(orderId: string, orderStatus: CancellationOrderView['orderStatus'], prior: readonly CancellationRecord[]) {
  const active = prior.filter((c) => c.orderId === orderId && c.state !== 'VOIDED');
  return { orderId, orderStatus, activeRows: active.length, activeRefundSum: active.reduce((sum, c) => sum + c.refundAmount, 0) };
}

export class ApprovalRefunds {
  readonly #kinds = new Map<string, ApprovalRefundKind>();

  constructor(private readonly d: ApprovalRefundDeps) {}

  /**
   * 승인 하나를 실행한다. approvalId가 멱등키라 같은 승인으로 다시 부르면 처음 만든 행·상태로 답하고, 본문(주문 집합·합계·종류)이 다르면 409다.
   * FLAGGED REFUND는 input.orderId가 취소 ID라 여기서 주문 ID로 풀고 그 취소 하나만 본다.
   * 발권 전(APPROVED) 주문과 SYSTEM_FAULT_REFUND의 보상 끝(COMPENSATED) 주문은 결제·티켓을 직접 건드리지 않고 보상 경로로 간다.
   */
  async execute(approvalId: string, input: ApprovalRefundInput): Promise<ApprovalRefundResult> {
    return guard(() => this.#execute(approvalId, input));
  }

  async #execute(approvalId: string, input: ApprovalRefundInput): Promise<ApprovalRefundResult> {
    if (!isUuid(approvalId)) throw new ApprovalRefundProblem('approval-id-invalid', 400, '승인 ID가 맞지 않습니다');
    // FLAGGED REFUND는 승인 대상이 주문 ID가 아니라 취소 ID다. 취소 ID를 주문 ID로 풀고,
    // 그 취소 하나만 환급 대상으로 고정한다(같은 주문에 활성 취소가 둘 이상일 수 있다, IR-11).
    const requestedCancellation = await this.d.orders.findCancellation(input.orderId);
    const cancellationRef = requestedCancellation ? input.orderId : undefined;
    const primaryOrderId = requestedCancellation?.orderId ?? input.orderId;
    // DB는 소문자 UUID로 답한다. 대문자로 온 주문 ID를 그대로 두면 seen과 잠근 행이 맞지 않아 티켓만 취소된 채 늘 409가 된다
    const orderIds = [...new Set([primaryOrderId, ...(input.orderIds ?? [])].map((id) => id.toLowerCase()))].filter((id) => id.length > 0);

    const existing = await this.#approvalRows(approvalId);
    if (existing.length > 0) return this.#replay(approvalId, existing, input, orderIds);

    const { prior, ordersByOrder } = await this.#readOrders(orderIds);
    // 읽는 사이 같은 승인이 먼저 적었으면 그 행을 남의 취소로 보아 409·422로 답하게 된다. 판정하기 전에 한 번 더 본다(ADR-0473 결정 3)
    const meanwhile = await this.#approvalRows(approvalId);
    if (meanwhile.length > 0) return this.#replay(approvalId, meanwhile, input, orderIds);
    if ([...ordersByOrder.values()].some((rows) => rows.length === 0)) throw new ApprovalRefundProblem('not-found', 404, '주문을 찾지 못했습니다');
    const orders = [...ordersByOrder.values()].flat();
    // 발권 전(APPROVED)·보상 끝(COMPENSATED) 주문은 남은 환급액 검사 전에 가른다(COMPENSATED는 남은 환급액이 0이라
    // 같은 보상의 다시 실행이 0원 409가 되지 않게, 금액 검사는 그 갈래에서도 한다. ADR-0423 결정 7)
    if (goesToCompensation(orders, input.kind)) return this.#compensationRefund(orderIds, ordersByOrder, input);
    const approvalWrites = this.d.approvalWrites;
    if (!approvalWrites) throw new ApprovalRefundProblem('approval-refund-conflict', 409, '승인 환불의 행 쓰기 연결이 없습니다');
    assertOpenOrdersOfOnePayer(orders);

    // 아직 끝나지 않은 취소(REQUESTED·REFUND_PENDING)가 주문 티켓에 있으면 그 취소를 이어 받거나(resume) 409다.
    // REFUNDED·VOIDED는 끝난 기록이라 부분 환불 주문의 남은 티켓 처리를 막지 않는다(IR-10).
    // 재량 면제 행의 티켓 ID는 기록용이라 티켓으로 맞출 수 없어 종류로 본다(ADR-0423 결정 8). 늘 REFUND_PENDING이라 이어 받지는 않는다
    const activePrior = activeCancellationsOf(orders, prior);
    if (activePrior.length > 0) {
      const resumed = await this.#resumeExisting(approvalWrites, approvalId, input, orderIds, activePrior, cancellationRef);
      if (resumed) return resumed;
      throw new ApprovalRefundProblem('approval-refund-conflict', 409, '이미 취소·환급 기록이 있는 티켓입니다');
    }
    // 지정한 취소가 이미 환급·무효로 끝났으면(끝나지 않은 취소는 위에서 resume·409) 새 환급을 만들지 않는다
    if (cancellationRef !== undefined) throw new ApprovalRefundProblem('approval-refund-conflict', 409, '지정한 취소를 환급할 수 없습니다');
    const remaining = orders.filter((o) => moneyOf(o) > 0);
    // 같은 티켓에 이미 환급 기록이 있는데 그 티켓의 남은 금액이 아직 0이 아니면(옛 행·어긋난 근거) 중복 환급을 만들지 않는다.
    // 진짜 부분 환불 주문은 byOrder가 그 티켓의 refundableAmount를 0으로 답하므로 여기에 걸리지 않는다(IR-10)
    // 재량 면제는 공제가 남은(이미 환급으로 끝난) 취소에 면제분을 더 돌려주는 것이라 이 검사를 하지 않는다(ADR-0423 결정 8)
    if (input.kind !== 'DISCRETIONARY_WAIVER') assertNotRefundedYet(remaining, prior);

    this.#kinds.set(approvalId, input.kind);
    assertAmount(input, remaining);

    const nowMs = this.d.clock.now();
    const entryStarted = orders.some((o) => o.entryOpensAtMs !== undefined && nowMs >= o.entryOpensAtMs);
    if (input.kind === 'MINOR_CONTRACT_CANCEL') await this.#assertMinorNotEntered(orders, entryStarted);

    const reason: CancellationReason = input.kind === 'MINOR_CONTRACT_CANCEL' ? 'MINOR_CONTRACT_CANCEL' : 'EXCEPTION';
    const waiver = input.kind === 'DISCRETIONARY_WAIVER';
    const rows = waiver ? this.#waiverRows(approvalId, input.amount, orderIds, ordersByOrder) : this.#fullRows(approvalId, orderIds, ordersByOrder);
    /** 승인의 행 전부를 한 번에 적는다. 값이 있으면 같은 승인이 먼저 적은 것이라 그 상태가 답이다 */
    const begin = async (at: { readonly status: 'REFUND_PENDING'; readonly nextRefundAtMs: number } | { readonly status: 'REQUESTED'; readonly refundDueAtMs: number }): Promise<ApprovalRefundResult | undefined> =>
      this.#lost(
        await approvalWrites.beginApproval({
          approvalId,
          kind: input.kind,
          reason,
          nowMs,
          // ACTOR_PATTERN은 account/admin/system:<이름>만 받는다(승인 ID는 order_cancellation.approval_id에 남는다)
          actor: 'system:approval-refund',
          ...at,
          rows,
          seen: orderIds.map((orderId) => seenOf(orderId, ordersByOrder.get(orderId)![0]!.orderStatus, prior)),
        }),
        approvalId,
        input,
        orderIds,
      );
    // 지금 환급하지 않고 마감 뒤 실행기가 맡는다(REQUESTED). refund_due_at을 비워 두면 환급 실행기(dueRefunds)가 영원히 집지 못하므로,
    // 예매 취소와 같은 보수적 마감 시각(공연 시작 + 50시간 [가정])을 적는다
    const afterClose = async (dueOf: readonly CancellationOrderView[]): Promise<ApprovalRefundResult> =>
      (await begin({ status: 'REQUESTED', refundDueAtMs: entryCloseDueMsOf(dueOf, nowMs) })) ?? { status: 'REQUESTED', cancellationId: this.#receiptIdOf(rows, approvalId, orderIds), refundAmount: input.amount };

    if (!waiver) {
      // 티켓이 없는 항목(닫힌 주문)은 들어올 수 없어 입장 기록 마감을 기다리지 않는다. 기다리게 두면 ticket-svc가 모르는 표라 실행기가 영영 환급하지 않는다.
      // 섞이면 한 승인의 행이 두 상태로 갈라지므로 아무것도 하지 않고 거절한다(transfer-refund §7.2)
      const ticketed = remaining.filter((o) => o.ticketId.length > 0).length;
      if (ticketed > 0 && ticketed < remaining.length) throw new ApprovalRefundProblem('approval-refund-conflict', 409, '티켓이 있는 항목과 없는 항목을 한 승인으로 환급할 수 없습니다');
      if (input.kind === 'SYSTEM_FAULT_REFUND' && entryStarted && ticketed > 0) return afterClose(orders);
      const closeLater = await this.#cancelTickets(approvalId, orderIds, ordersByOrder, reason, nowMs);
      if (closeLater) return afterClose(closeLater);
    }

    const replayed = await begin({ status: 'REFUND_PENDING', nextRefundAtMs: nowMs + FIRST_RETRY_MS });
    if (replayed) return replayed;
    const status = await this.#payRows(rows, reason, nowMs);
    return { status, cancellationId: this.#receiptIdOf(rows, approvalId, orderIds), refundAmount: input.amount };
  }

  /** 주문마다 취소 행과 환급 근거를 읽는다. 없는 주문은 빈 목록이다 */
  async #readOrders(orderIds: readonly string[]): Promise<{ prior: CancellationRecord[]; ordersByOrder: Map<string, CancellationOrderView[]> }> {
    const prior: CancellationRecord[] = [];
    const ordersByOrder = new Map<string, CancellationOrderView[]>();
    for (const orderId of orderIds) {
      // 취소 행을 금액보다 먼저 읽는다. 반대면 그 사이에 생긴 행을 seen이 이미 센 것으로 보아 낡은 금액을 적는다(ADR-0473 결정 4)
      prior.push(...((await this.d.orders.cancellationsOf?.(orderId)) ?? []));
      ordersByOrder.set(orderId, (await this.d.orders.byOrder?.(orderId)) ?? []);
    }
    return { prior, ordersByOrder };
  }

  async #assertMinorNotEntered(orders: readonly CancellationOrderView[], entryStarted: boolean): Promise<void> {
    const { entryRecords } = this.d;
    const recorded = entryRecords ? (await Promise.all(orders.map((o) => entryRecords.hasEntry(o.ticketId).catch(() => false)))).some(Boolean) : false;
    if (entryStarted || recorded) throw new ApprovalRefundProblem('minor-contract-entry-started', 409, '입장이 시작되어 미성년 계약 취소를 할 수 없습니다');
  }

  /** 주문마다 남은 티켓을 취소한다. 입장 기록 마감 뒤에 환급해야 하는 주문을 만나면 거기서 멈추고 그 주문의 항목을 돌려준다 */
  async #cancelTickets(
    approvalId: string,
    orderIds: readonly string[],
    ordersByOrder: ReadonlyMap<string, CancellationOrderView[]>,
    reason: CancellationReason,
    nowMs: number,
  ): Promise<readonly CancellationOrderView[] | undefined> {
    for (const orderId of orderIds) {
      const lines = ordersByOrder.get(orderId)!;
      // 이미 환급으로 끝난 티켓(moneyOf 0)은 다시 취소하지 않는다(부분 환불 주문의 남은 티켓만)
      const ticketIds = lines.filter((o) => moneyOf(o) > 0).map((o) => o.ticketId).filter((id) => id.length > 0);
      if (ticketIds.length === 0) continue;
      const cancellationId = this.#firstRowId(approvalId, orderId, orderIds);
      const ticket = await this.d.tickets.cancel({ orderId, ticketIds, requestedByAccountId: lines[0]!.payerAccountId, cancellationId, deadlineMs: nowMs + DEADLINE_MS, reason });
      if (ticket === 'REFUND_AFTER_CLOSE') return lines;
      if (ticket !== 'REFUND_NOW') throw new ApprovalRefundProblem('approval-refund-conflict', 409, '티켓을 취소할 수 없는 상태입니다');
    }
    return undefined;
  }

  /** 쓰기가 진 까닭을 답으로 바꾼다. 같은 승인이 먼저 적었으면 저장된 상태, 그사이 주문·취소가 바뀌었으면 409, 이겼으면 undefined */
  #lost(write: { readonly status: 'CREATED' | 'RESUMED' } | ApprovalWriteLost, approvalId: string, input: ApprovalRefundInput, orderIds: readonly string[]): ApprovalRefundResult | undefined {
    if (write.status === 'REPLAYED') return this.#replay(approvalId, write.rows, input, orderIds);
    if (write.status === 'CHANGED') throw new ApprovalRefundProblem('approval-refund-conflict', 409, '그사이 주문이나 취소 기록이 바뀌었습니다');
    return undefined;
  }

  /**
   * 적힌 행마다 결제 취소 하나를 부르고 CANCELLED인 행만 REFUNDED로 바꾼다. 모두 바꿨을 때만 REFUNDED다.
   * 한 행이 CANCELLED가 아니면 같은 주문의 나머지 행은 부르지 않는다(같은 결제의 취소는 한 번에 하나다, ADR-0473)
   */
  async #payRows(rows: readonly RefundRow[], reason: CancellationReason, nowMs: number): Promise<'REFUNDED' | 'REFUND_PENDING'> {
    let status: 'REFUNDED' | 'REFUND_PENDING' = 'REFUNDED';
    const stopped = new Set<string>();
    for (const row of rows) {
      if (stopped.has(row.orderId)) continue;
      const outcome = await this.d.payments.cancel({ cancellationId: row.cancellationId, orderId: row.orderId, amount: row.refundAmount, reason, deadlineMs: nowMs + DEADLINE_MS });
      if (outcome !== 'CANCELLED') {
        stopped.add(row.orderId);
        status = 'REFUND_PENDING';
      } else if (!(await this.#markRefunded(row.cancellationId, nowMs))) {
        status = 'REFUND_PENDING';
      }
    }
    return status;
  }

  /** 돈은 이미 나갔고 행도 있으므로 쓰기가 실패해도 던지지 않는다. 환급 실행기가 같은 ID로 물어 '끝남'을 받고 마저 적는다 */
  async #markRefunded(cancellationId: string, nowMs: number): Promise<boolean> {
    try {
      return (await this.d.writes.updateStatus({ cancellationId, status: 'REFUNDED', nowMs })) !== false;
    } catch {
      return false;
    }
  }

  /** 같은 승인 ID로 남은 모든 행. approvalRefundOf가 없는 대역은 첫 행(findCancellation)만 본다 */
  async #approvalRows(approvalId: string): Promise<CancellationRecord[]> {
    if (this.d.orders.approvalRefundOf) {
      const rows = await this.d.orders.approvalRefundOf(approvalId);
      return rows ?? [];
    }
    const one = await this.d.orders.findCancellation(approvalId);
    return one ? [one] : [];
  }

  /** 이미 적힌 승인에 다시(또는 겹쳐) 온 요청. 본문을 대조하고 저장된 상태로 답하며 결제사를 부르지 않는다 */
  #replay(approvalId: string, rows: readonly CancellationRecord[], input: ApprovalRefundInput, orderIds: readonly string[]): ApprovalRefundResult {
    this.#assertReplay(approvalId, rows, input, orderIds);
    const status: ApprovalRefundStatus = rows.every((r) => r.state === 'REFUNDED') ? 'REFUNDED' : rows.some((r) => r.state === 'REQUESTED') ? 'REQUESTED' : 'REFUND_PENDING';
    return { status, cancellationId: this.#receiptIdOf(rows, approvalId, orderIds), refundAmount: rows.reduce((sum, r) => sum + r.refundAmount, 0) };
  }

  /** 다시 온 요청의 주문 집합·합계·종류가 처음과 같은지 본다. 다르면 409 */
  #assertReplay(approvalId: string, rows: readonly CancellationRecord[], input: ApprovalRefundInput, orderIds: readonly string[]): void {
    const known = rows.find((r) => r.kind !== undefined)?.kind ?? this.#kinds.get(approvalId);
    const existingOrders = new Set(rows.map((r) => r.orderId));
    // 남은 금액이 0이라 행을 만들지 않은 주문(이미 환급된 부분)은 다시 온 본문에 있어도 된다. 행이 있는 주문은 모두 본문에 있어야 한다
    const sameOrders = existingOrders.size > 0 && [...existingOrders].every((id) => orderIds.includes(id));
    const total = rows.reduce((sum, r) => sum + r.refundAmount, 0);
    if (!sameOrders || total !== input.amount || (known !== undefined && known !== input.kind)) {
      throw new ApprovalRefundProblem('approval-refund-conflict', 409, '같은 승인 ID에 다른 환불 요청이 왔습니다');
    }
  }

  /**
   * 답의 대표 취소 ID: 요청의 주문 차례에서 행이 있는 첫 주문의 첫 행. 이어 받은 행은 ID가 승인에서 나오지 않아 글자 차례로 가장 앞인 것이다.
   * 저장소의 행 차례는 정해지지 않으므로, 먼저 적은 쪽과 다시 온 쪽이 같은 ID를 답하게 둘 다 이 함수로 고른다
   */
  #receiptIdOf(rows: readonly RefundRow[], approvalId: string, orderIds: readonly string[]): string {
    const orderId = orderIds.find((id) => rows.some((r) => r.orderId === id))!;
    const ids = rows.filter((r) => r.orderId === orderId).map((r) => r.cancellationId);
    const firstRowId = this.#firstRowId(approvalId, orderId, orderIds);
    return ids.includes(firstRowId) ? firstRowId : ids.sort()[0]!;
  }

  /**
   * 발권 전(APPROVED)·보상 끝(COMPENSATED) 주문의 실행(ADR-0423 결정 7). 결제사 취소·티켓 취소·환급 행을 직접 하지 않고 그 주문의 보상 하나로 답한다.
   * 차례: 종류·주문 수·연결 → 이미 있는 보상 행의 사유(EXCEPTION 아니면 409) → 금액(승인 금액 = 주문 항목 합계, 아니면 422) → 보상 시작 또는 그 상태로 답.
   * 답: STARTED·FENCED는 REFUND_PENDING, COMPENSATED는 REFUNDED이고 취소 ID는 보상 취소 ID다. FAILED·시작 NOT_APPROVED(그사이 발권)는 409다
   */
  async #compensationRefund(orderIds: readonly string[], ordersByOrder: ReadonlyMap<string, CancellationOrderView[]>, input: ApprovalRefundInput): Promise<ApprovalRefundResult> {
    // 재량 면제·미성년자 계약 취소는 발권이 끝난 뒤에 한다 [가정](결정 7 마지막 줄). 여러 주문을 한 승인에 묶은 보상은 없다
    if (input.kind !== 'SYSTEM_FAULT_REFUND') throw new ApprovalRefundProblem('approval-refund-conflict', 409, '발권 전 주문은 이 종류로 환급할 수 없습니다');
    if (orderIds.length !== 1) throw new ApprovalRefundProblem('approval-refund-conflict', 409, '발권 전 주문은 한 승인에 하나만 환급합니다');
    const port = this.d.compensations;
    if (!port) throw new ApprovalRefundProblem('approval-refund-conflict', 409, '발권 전 주문의 환급 연결이 없습니다');
    const orderId = orderIds[0]!;
    const rows = ordersByOrder.get(orderId)!;
    let current = await port.get(orderId);
    // 회차 취소 보상(EVENT_CANCELLED)이 이미 그 주문을 맡았다: 그 보상이 결제를 취소한다(결정 2·7 겹침)
    if (current !== undefined && current.reason !== CS_COMPENSATION_REASON) throw new ApprovalRefundProblem('approval-refund-conflict', 409, '이미 다른 까닭으로 보상 중인 주문입니다');
    // 보상은 결제를 전액 취소하므로 승인 금액은 주문 항목 합계와 같아야 한다. 보상 시작 전, 이미 있는 보상 행에 답할 때도 본다(시험 리뷰 TR-01·TR-16)
    const total = rows.reduce((sum, o) => sum + o.ticketPrice, 0);
    if (input.amount !== total) throw new ApprovalRefundProblem('approval-refund-amount-mismatch', 422, '승인 금액이 남은 환급 금액과 다릅니다');
    if (current === undefined) {
      if (!rows.every((o) => o.orderStatus === 'APPROVED')) throw new ApprovalRefundProblem('approval-refund-conflict', 409, '보상 기록이 없는 주문입니다');
      const started = await port.start({ orderId, reason: CS_COMPENSATION_REASON, nowMs: this.d.clock.now() });
      // 주문을 읽은 뒤 발권이 끝났다(CONFIRMED): 승인자가 다시 실행하면 발권된 주문의 길을 탄다
      if (started.status === 'NOT_APPROVED') throw new ApprovalRefundProblem('approval-refund-conflict', 409, '발권 상태가 바뀌어 보상을 시작하지 못했습니다');
      current = started.status === 'CREATED' ? { status: 'STARTED', reason: CS_COMPENSATION_REASON } : await port.get(orderId);
      if (current === undefined || current.reason !== CS_COMPENSATION_REASON) throw new ApprovalRefundProblem('approval-refund-conflict', 409, '이미 다른 까닭으로 보상 중인 주문입니다');
    }
    const cancellationId = compensationCancellationId(orderId);
    if (current.status === 'STARTED' || current.status === 'FENCED') return { status: 'REFUND_PENDING', cancellationId, refundAmount: input.amount };
    if (current.status === 'COMPENSATED') return { status: 'REFUNDED', cancellationId, refundAmount: input.amount };
    // FAILED: 2xx가 아니어야 ops가 승인을 FAILED와 실행 실패 건으로 남긴다
    throw new ApprovalRefundProblem('approval-refund-conflict', 409, '보상이 실패로 끝난 주문입니다');
  }

  /** FLAGGED REFUND(IR-11): 이미 있는 REQUESTED 취소 행을 그대로 환급으로 끝낸다. 합계·종류가 다르면 undefined(409) */
  async #resumeExisting(
    approvalWrites: ApprovalRefundWrites,
    approvalId: string,
    input: ApprovalRefundInput,
    orderIds: readonly string[],
    active: readonly CancellationRecord[],
    cancellationRef?: string,
  ): Promise<ApprovalRefundResult | undefined> {
    if (input.kind !== 'SYSTEM_FAULT_REFUND') return undefined;
    const selected = cancellationRef === undefined ? active : active.filter((c) => c.cancellationId === cancellationRef);
    if (cancellationRef !== undefined && selected.length !== 1) return undefined;
    if (!selected.every((c) => c.state === 'REQUESTED')) return undefined;
    const total = selected.reduce((sum, c) => sum + c.refundAmount, 0);
    if (total !== input.amount) return undefined;
    const nowMs = this.d.clock.now();
    this.#kinds.set(approvalId, input.kind);
    const resumed = await approvalWrites.resumeForApproval({
      approvalId,
      kind: input.kind,
      nowMs,
      nextRefundAtMs: nowMs + FIRST_RETRY_MS,
      cancellations: selected.map((c) => ({ cancellationId: c.cancellationId, orderId: c.orderId, refundAmount: c.refundAmount })),
    });
    const replayed = this.#lost(resumed, approvalId, input, orderIds);
    if (replayed) return replayed;
    const status = await this.#payRows(selected, 'EXCEPTION', nowMs);
    return { status, cancellationId: this.#receiptIdOf(selected, approvalId, orderIds), refundAmount: total };
  }

  /** 그 주문 첫 행의 취소 ID(티켓 취소도 이 ID로 부른다): 첫 주문은 승인 ID, 나머지는 승인·주문에서 정한 값 */
  #firstRowId(approvalId: string, orderId: string, orderIds: readonly string[]): string {
    return orderId === orderIds[0] ? approvalId : approvalCancellationId(approvalId, orderId);
  }

  /** 시스템 잘못·미성년자 환불의 행: 주문마다 남은 금액이 있는 항목 하나에 하나(이미 환급으로 끝난 티켓은 만들지 않는다) */
  #fullRows(approvalId: string, orderIds: readonly string[], ordersByOrder: ReadonlyMap<string, CancellationOrderView[]>): NewRefundRow[] {
    return orderIds.flatMap((orderId) =>
      ordersByOrder
        .get(orderId)!
        .filter((line) => moneyOf(line) > 0)
        .map((line, index) => {
          const itemKey = keyOf(line) || randomUUID();
          const cancellationId = index === 0 ? this.#firstRowId(approvalId, orderId, orderIds) : approvalCancellationId(approvalId, orderId, itemKey);
          return { cancellationId, orderId, ticketId: itemKey, refundAmount: moneyOf(line) };
        }),
    );
  }

  /**
   * 재량 면제의 행: 몫이 있는 주문마다 하나. 면제는 티켓을 취소하지 않는다. 실제 티켓 ID를 쓰면 그 표의 뒤 팬 취소가
   * 활성 취소와 겹쳐 막히므로 기록용 UUID를 ticket_id로 쓴다
   */
  #waiverRows(approvalId: string, total: number, orderIds: readonly string[], ordersByOrder: ReadonlyMap<string, CancellationOrderView[]>): NewRefundRow[] {
    const shares = this.#waiverShares(total, orderIds, ordersByOrder);
    return orderIds
      .map((orderId) => ({ cancellationId: this.#firstRowId(approvalId, orderId, orderIds), orderId, ticketId: randomUUID(), refundAmount: shares.get(orderId) ?? 0 }))
      .filter((row) => row.refundAmount > 0);
  }

  #waiverShares(total: number, orderIds: readonly string[], ordersByOrder: ReadonlyMap<string, CancellationOrderView[]>): Map<string, number> {
    const shares = new Map<string, number>();
    let remaining = total;
    orderIds.forEach((orderId, index) => {
      const cap = ordersByOrder.get(orderId)!.reduce((sum, o) => sum + moneyOf(o), 0);
      const amount = index === orderIds.length - 1 ? remaining : Math.min(cap, remaining);
      shares.set(orderId, amount);
      remaining -= amount;
    });
    return shares;
  }
}

export type Input = ApprovalRefundInput;
