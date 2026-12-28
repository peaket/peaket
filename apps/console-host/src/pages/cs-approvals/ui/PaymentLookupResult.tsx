// SCR-046 결제사 조회 결과: 결제 줄, 결제사가 답한 상태, 취소 줄, 가린 원문(P-T80, R-T55 ③).
// 원문은 글자 노드로만 그린다(HTML로 넣지 않는다). ID는 옆의 요청 양식에 옮겨 적을 값이라 줄이지 않고 보인다.
import type { PaymentLookup } from '../model/payment-tools';
import { cancelFailLabel, cancelStatusLabel, lookupOutcomeLabel, paymentStatusLabel, pgLabel, pgStatusLabel } from '../model/payment-labels';

const won = (v: number): string => `${v.toLocaleString('ko-KR')}원`;

export function PaymentLookupResult({ result }: { result: PaymentLookup }) {
  const { payment, cancellations, lookup } = result;
  const { cancelSummary } = lookup;
  const cancelledAtPg = cancelSummary.successfulAmounts.reduce((sum, v) => sum + v, 0);
  return (
    <div className="cs-payment-tool-result col" style={{ gap: 12 }}>
      <h4 className="t-sm fw-b">우리 원장</h4>
      <div className="table-wrap">
        <table className="table dense">
          <caption className="sr-only">우리 원장의 결제</caption>
          <tbody>
            <tr>
              <th scope="row">결제 ID</th>
              <td className="mono t-xs">{payment.paymentId}</td>
            </tr>
            <tr>
              <th scope="row">주문 ID</th>
              <td className="mono t-xs">{payment.orderId}</td>
            </tr>
            <tr>
              <th scope="row">결제사</th>
              <td>{pgLabel(payment.pg)}</td>
            </tr>
            <tr>
              <th scope="row">결제사 거래 번호</th>
              <td className="mono t-xs">{payment.paymentRef}</td>
            </tr>
            <tr>
              <th scope="row">결제 금액</th>
              <td>{won(payment.amount)}</td>
            </tr>
            <tr>
              <th scope="row">취소 누적</th>
              <td>{won(payment.cancelledAmount)}</td>
            </tr>
            <tr>
              <th scope="row">결제 상태</th>
              <td>{paymentStatusLabel(payment.status)}</td>
            </tr>
          </tbody>
        </table>
      </div>
      {cancellations.length > 0 ? (
        <div className="table-wrap">
          <table className="table dense">
            <caption className="sr-only">우리 원장의 취소 시도</caption>
            <thead>
              <tr>
                <th scope="col">취소 ID</th>
                <th scope="col">시도</th>
                <th scope="col">금액</th>
                <th scope="col">상태</th>
                <th scope="col">취소 뒤 남을 금액</th>
                <th scope="col">실패한 까닭</th>
              </tr>
            </thead>
            <tbody>
              {cancellations.map((row) => (
                <tr key={`${row.idemKey}-${row.attempt}`}>
                  <td className="mono t-xs">{row.cancellationId ?? '모름'}</td>
                  <td>{row.attempt}</td>
                  <td>{won(row.amount)}</td>
                  <td>{cancelStatusLabel(row.status)}</td>
                  <td>{won(row.expectedBalance)}</td>
                  <td>{row.failReason === null ? '—' : cancelFailLabel(row.failReason)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <h4 className="t-sm fw-b">결제사의 답</h4>
      <p className="t-sm">
        <span className="badge">{lookupOutcomeLabel(lookup.outcome)}</span> 상태 {lookup.statusNormalized === undefined ? '—' : pgStatusLabel(lookup.statusNormalized)}
      </p>
      <p className="t-sm">
        결제사 총액 {lookup.totalAmount !== undefined ? won(lookup.totalAmount) : '—'} · 남은 금액 {lookup.balanceAmount !== undefined ? won(lookup.balanceAmount) : '—'}
      </p>
      <p className="t-sm">
        {cancelSummary.known ? `결제사에서 끝난 취소 합 ${won(cancelledAtPg)}` : '결제사의 취소 기록을 읽지 못했습니다'}
        {cancelSummary.pending ? ' · 처리 중인 취소가 있습니다' : ''}
      </p>
      {lookup.rawTruncated ? (
        <p className="t-sm" role="status">
          원문이 커서 요약만 표시합니다
        </p>
      ) : null}
      {lookup.raw !== undefined ? (
        <details>
          <summary className="t-sm">결제사 원문(가린 값) 보기</summary>
          <pre className="payment-tool-raw">{JSON.stringify(lookup.raw, null, 2)}</pre>
        </details>
      ) : null}
    </div>
  );
}
