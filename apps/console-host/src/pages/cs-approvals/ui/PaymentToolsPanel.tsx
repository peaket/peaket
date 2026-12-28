// SCR-046 운영 콘솔 결제 도구 패널(FEAT-payment-ops-tools-2026-12-18, ADR-0477 결정 2·6, payment §4.1).
// 도구 1 결제사 단건 조회, 도구 2·3 환불 재전송·원장 정리 요청. 두 자리는 입력도 답도 나눠 쓰지 않는다.
import { PaymentLookupTool } from './PaymentLookupTool';
import { PaymentRequestForm } from './PaymentRequestForm';

export function PaymentToolsPanel() {
  return (
    <section className="cs-payment-tools" aria-labelledby="pt-h">
      <h2 className="sr-only" id="pt-h">
        운영 결제 도구
      </h2>
      <PaymentLookupTool />
      <PaymentRequestForm />
    </section>
  );
}
