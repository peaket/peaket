// 운영 결제 도구 2·3 유스케이스(굿즈 환불 재전송·원장 확인, FEAT-payment-ops-tools-2026-12-18, ADR-0477).
// 저장소가 사슬·항목을 보고 한 트랜잭션으로 쓰며 이 유스케이스는 시각만 넘긴다. 결제사를 부르지 않는다.
import type { Clock } from '@peaket/platform';
import type {
  MerchRefundOpWriteResult,
  MerchRefundOpsCheckQuery,
  MerchRefundOpsCheckView,
} from '../domain/merch-refund-ops.js';
import type { ShopOrderStore } from '../domain/merch-ports.js';

export interface ShopRefundOpsDeps {
  readonly store: ShopOrderStore;
  readonly clock: Clock;
}

export class ShopRefundOps {
  constructor(private readonly d: ShopRefundOpsDeps) {}

  check(q: MerchRefundOpsCheckQuery): Promise<MerchRefundOpsCheckView> {
    return this.d.store.refundOpsCheck(q);
  }

  resend(q: {
    readonly approvalId: string;
    readonly refundId: string;
    readonly orderId: string;
    readonly cancellationId: string;
    readonly attempt: number;
    readonly amount: number;
  }): Promise<MerchRefundOpWriteResult> {
    return this.d.store.refundOpsResend({ ...q, nowMs: this.d.clock.now() });
  }

  confirm(q: {
    readonly approvalId: string;
    readonly refundId: string;
    readonly requestedBy: string;
    readonly approvedBy: string;
    readonly orderId: string;
    readonly cancellationId: string;
    readonly attempt: number;
    readonly amount: number;
  }): Promise<MerchRefundOpWriteResult> {
    return this.d.store.refundOpsConfirm({ ...q, nowMs: this.d.clock.now() });
  }
}
