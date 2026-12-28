// 매표소 단말기 결제의 로그(ADR-0648). 주문 ID와 결제사 코드만 싣고 금액·결제 참조는 싣지 않는다(ASVS v5.0.0-16.2.5).
import type { PlatformLogger } from '@peaket/platform';
import type { OnsitePaymentLog } from '../domain/ports.js';

export function onsitePaymentLog(logger: Pick<PlatformLogger, 'warn'>): OnsitePaymentLog {
  return {
    rejected: ({ orderId, code }) => logger.warn({ kind: 'payment-onsite-rejected', orderId, code }, '결제사가 매표소 단말기 요청을 받지 않았다'),
  };
}
