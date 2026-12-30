// 거절된 매표소 환불을 운영자가 다룬다(운영 결제 도구의 매표소 몫, ADR-0477·0690, docs/features/payment.md §4.1).
// 결제사 원문 확인과 두 사람 승인은 payment-svc·ops-svc가 한다. 여기서는 판매 기록의 조건만 보고 상태를 바꾼다.
import type { Clock } from '@peaket/platform';
import type { WalkupSaleStore } from '../domain/ports.js';
import { REFUND_MAX_ATTEMPT, type WalkupSale } from '../domain/walkup-sale.js';

export type WalkupRefundOp = 'REFUND_RESEND' | 'RECORD_PG_REFUND';

export interface WalkupRefundOpTarget {
  readonly cancellationId: string;
  readonly orderId: string;
  readonly attempt: number;
  readonly amount: number;
}

/** 할 수 없는 까닭의 이름표. 티켓·굿즈 도구와 같은 말을 쓴다 */
export type WalkupRefundOpBlock = 'CANCELLATION_NOT_FOUND' | 'ORDER_MISMATCH' | 'AMOUNT_MISMATCH' | 'ATTEMPT_MISMATCH' | 'ATTEMPTS_EXHAUSTED' | 'REFUND_STATE';

export class WalkupRefundOps {
  constructor(private readonly d: { readonly store: Pick<WalkupSaleStore, 'findByCancellation' | 'resendRefund' | 'confirmRefund'>; readonly clock: Clock }) {}

  async check(op: WalkupRefundOp, target: WalkupRefundOpTarget): Promise<WalkupRefundOpBlock | undefined> {
    return blockOf(op, target, await this.d.store.findByCancellation(target.cancellationId));
  }

  /** 새 시도 번호로 결제사에 다시 보내게 한다. 다시 보낸 뒤의 시각을 준다 */
  async resend(q: WalkupRefundOpTarget & { approvalId: string }): Promise<{ requeuedAtMs: number } | { blocked: WalkupRefundOpBlock }> {
    const nowMs = this.d.clock.now();
    if (await this.d.store.resendRefund({ approvalId: q.approvalId, cancellationId: q.cancellationId, nowMs })) return { requeuedAtMs: nowMs };
    return { blocked: (await this.check('REFUND_RESEND', q)) ?? 'REFUND_STATE' };
  }

  async confirm(q: WalkupRefundOpTarget & { approvalId: string }): Promise<{ blocked?: WalkupRefundOpBlock }> {
    if (await this.d.store.confirmRefund({ approvalId: q.approvalId, cancellationId: q.cancellationId, nowMs: this.d.clock.now() })) return {};
    return { blocked: (await this.check('RECORD_PG_REFUND', q)) ?? 'REFUND_STATE' };
  }
}

function blockOf(op: WalkupRefundOp, target: WalkupRefundOpTarget, sale: WalkupSale | undefined): WalkupRefundOpBlock | undefined {
  const c = sale?.cancellation;
  if (!sale || !c) return 'CANCELLATION_NOT_FOUND';
  if (sale.saleId !== target.orderId) return 'ORDER_MISMATCH';
  if (c.refundAmount !== target.amount) return 'AMOUNT_MISMATCH';
  if (c.refundStatus !== 'FAILED') return 'REFUND_STATE';
  // 원장 정리는 결제사에서 끝난 시도를 사람이 고르므로 지금 번호와 달라도 된다(ADR-0477 결정 4)
  if (op === 'RECORD_PG_REFUND') return undefined;
  if (c.refundAttempt !== target.attempt) return 'ATTEMPT_MISMATCH';
  return c.refundAttempt >= REFUND_MAX_ATTEMPT ? 'ATTEMPTS_EXHAUSTED' : undefined;
}
