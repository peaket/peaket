// 결제 후 일반 취소의 로그(docs/observability.md §3 '취소의 결제사 잔액이 원장과 어긋난다', ADR-0474 결정 10, ASVS v5.0.0-16.2.5). 주문 ID·결제사·자리만 싣고 금액·결제 키·계좌는 싣지 않는다.
import type { PlatformLogger } from '@peaket/platform';
import type { ConfirmedCancelLog } from '../domain/ports.js';

/** 플랫폼 로거에 잇는다. balanceMismatch는 error 한 줄(kind payment-cancel-balance-mismatch, SEV1). 로그 때문에 취소의 답이 바뀌지 않게 로거의 예외는 삼킨다 */
export function paymentCancelLog(logger: Pick<PlatformLogger, 'error'>): ConfirmedCancelLog {
  return {
    balanceMismatch: ({ orderId, pg, place }) => {
      try {
        logger.error({ kind: 'payment-cancel-balance-mismatch', severity: 'SEV1', orderId, pg, place }, '취소의 결제사 잔액이 원장과 어긋난다(사람이 본다, RB-19)');
      } catch {
        // 삼킨다
      }
    },
  };
}
