// 운영 결제 도구 2·3 유스케이스(티켓 환불 재전송·원장 확인, FEAT-payment-ops-tools-2026-12-18, ADR-0477).
// 도메인 확인은 저장소가 읽기 전용으로 하고, 실행은 저장소의 한 트랜잭션에 맡긴다. 이 유스케이스는 시각만 넘긴다.
import type { Clock } from '@peaket/platform';
import type { RefundOpsCheckQuery, RefundOpsCheckView, RefundOpWriteResult } from '../domain/refund-ops.js';
import type { RefundOpsStore } from '../domain/ports.js';

export interface RefundOpsDeps {
  readonly store: RefundOpsStore;
  readonly clock: Clock;
}

export class RefundOps {
  constructor(private readonly d: RefundOpsDeps) {}

  check(q: RefundOpsCheckQuery): Promise<RefundOpsCheckView> {
    return this.d.store.check(q);
  }

  resend(q: { readonly approvalId: string; readonly cancellationId: string; readonly orderId: string; readonly attempt: number; readonly amount: number }): Promise<RefundOpWriteResult> {
    return this.d.store.resend({ ...q, nowMs: this.d.clock.now() });
  }

  confirm(q: {
    readonly approvalId: string;
    readonly requestedBy: string;
    readonly approvedBy: string;
    readonly cancellationId: string;
    readonly orderId: string;
    readonly attempt: number;
    readonly amount: number;
  }): Promise<RefundOpWriteResult> {
    return this.d.store.confirm({ ...q, nowMs: this.d.clock.now() });
  }
}
