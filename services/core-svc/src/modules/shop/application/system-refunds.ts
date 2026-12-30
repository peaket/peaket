// 우리가 시작한 굿즈 환급(미수령, 회차 취소, 표 취소, 판매자 공급 곤란)을 보내고 끝날 때까지 다시 부른다(ADR-0301 결정 5, ADR-0674 결정 4).
// 항목을 먼저 CANCELLED로 바꾸고 환급 행을 적은 뒤 결제사를 부른다. 답을 모르면 10분 [가정]마다 같은 취소 ID로 다시 부른다(결제사 취소는 한 번이다).
// 3일 [가정] 넘게 끝나지 않으면 SEV2 한 줄, 결제사가 거절하면 SEV2 한 줄을 남기고 환급 행은 REJECTED로 둔다.
import { uuidv7, type Clock } from '@peaket/platform';
import { REFUND_OVERDUE_MS, type SystemRefundReason, type UnstartedRefundReason } from '../domain/merch-order.js';
import type { CancelOutcome, MerchPayments, RefundRow, ShopOrderStore } from '../domain/merch-ports.js';
import { type ShopLogger, type ShopSignals, silentShopLogger } from './shop-signals.js';

/** 환급 다시 부르기 한 바퀴 100건 [가정] */
const REFUND_BATCH = 100;

export interface SystemRefundDeps {
  store: ShopOrderStore;
  payments: MerchPayments;
  clock: Clock;
  signals?: ShopSignals;
  logger?: ShopLogger;
}

const UNRESOLVED_REASON: Readonly<Record<SystemRefundReason, UnstartedRefundReason>> = {
  UNCLAIMED: 'unclaimed',
  EVENT_CANCELLED: 'event-cancelled',
  TICKET_CANCELLED: 'ticket-cancelled',
  SELLER_UNAVAILABLE: 'seller-unavailable',
};

export class SystemRefunds {
  readonly #log: ShopLogger;

  constructor(private readonly d: SystemRefundDeps) {
    this.#log = d.logger ?? silentShopLogger;
  }

  /** 항목을 취소하고 환급을 부른다. 바뀐 항목이 없으면 undefined다. 이미 시작된 환급이 있는 항목은 건너뛴다 */
  async start(orderId: string, itemIds: readonly string[], reason: SystemRefundReason): Promise<{ refundId: string; itemIds: string[]; amount: number; outcome: CancelOutcome } | undefined> {
    const { refund, unresolved } = await this.d.store.startSystemRefund({ orderId, itemIds, reason, refundId: uuidv7(this.d.clock), nowMs: this.d.clock.now() });
    // 결과를 모르는 앞 환급은 사람이 결제사에서 확인해야 이을 수 있다
    if (unresolved) this.#log.error({ kind: 'merch-refund-unresolved', severity: 'SEV2', orderId, reason: UNRESOLVED_REASON[reason] }, '앞 환급의 결과를 몰라 굿즈 환급을 시작하지 못했다');
    if (!refund) return undefined;
    const outcome = await this.#call(refund, this.d.clock.now());
    return { refundId: refund.refundId, itemIds: refund.itemIds, amount: refund.amount, outcome };
  }

  /** 리더 반복 한 바퀴: 다음 시각이 된 환급을 같은 취소 ID로 다시 부른다 */
  async retry(): Promise<{ retried: number }> {
    const now = this.d.clock.now();
    const due = await this.d.store.dueRefunds(now, REFUND_BATCH);
    for (const r of due) await this.#call(r, now);
    return { retried: due.length };
  }

  async #call(r: RefundRow, now: number): Promise<CancelOutcome> {
    let alerted: boolean | undefined;
    if (!r.alerted && now - r.createdAtMs > REFUND_OVERDUE_MS) {
      this.#log.error({ kind: 'merch-refund-overdue', severity: 'SEV2', orderId: r.orderId }, '굿즈 환급이 3일 넘게 끝나지 않았다');
      alerted = true;
    }
    const outcome: CancelOutcome = r.paymentId
      ? await this.d.payments.cancel({ paymentId: r.paymentId, cancellationId: r.firstRefundId ?? r.refundId, amount: r.amount, reason: r.reason, refundAttempt: r.refundAttempt })
      : 'UNKNOWN';
    if (outcome === 'REJECTED') this.#log.error({ kind: 'merch-refund-rejected', severity: 'SEV2', orderId: r.orderId }, '굿즈 환급을 결제사가 거절했다');
    this.d.signals?.refund(outcome === 'CANCELLED' ? 'cancelled' : outcome === 'REJECTED' ? 'rejected' : 'pending');
    await this.d.store.refundResult(r.refundId, outcome, now, alerted === undefined ? {} : { alerted });
    return outcome;
  }
}
