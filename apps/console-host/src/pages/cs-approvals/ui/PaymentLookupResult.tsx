// SCR-046 결제사 조회 결과: 결제 줄, 결제사가 답한 상태, 취소 줄, 가린 원문(P-T80, R-T55 ③).
// 원문은 글자 노드로만 그린다(HTML로 넣지 않는다).
import type { PaymentLookup } from '../model/payment-tools';

const won = (v: number): string => `${v.toLocaleString('ko-KR')}원`;

export function PaymentLookupResult({ result }: { result: PaymentLookup }) {
  const { payment, cancellations, lookup } = result;
  return (
    <div className="cs-payment-tool-result">
      <table className="table">
        <tbody>
          <tr>
            <th scope="row">결제 ID</th>
            <td>{payment.paymentId}</td>
          </tr>
          <tr>
            <th scope="row">주문 ID</th>
            <td>{payment.orderId}</td>
          </tr>
          <tr>
            <th scope="row">결제사</th>
            <td>{payment.pg}</td>
          </tr>
          <tr>
            <th scope="row">결제 참조</th>
            <td>{payment.paymentRef}</td>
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
            <td>{payment.status}</td>
          </tr>
        </tbody>
      </table>
      <p>
        결제사 조회 결과 <span className="badge">{lookup.outcome}</span>
      </p>
      <p>정규화 상태 {lookup.statusNormalized ?? '—'}</p>
      <p>
        결제사 총액 {lookup.totalAmount !== undefined ? won(lookup.totalAmount) : '—'} · 남은 금액{' '}
        {lookup.balanceAmount !== undefined ? won(lookup.balanceAmount) : '—'}
      </p>
      <p>
        취소 요약 성공 합 {won(lookup.cancelSummary.successfulAmounts.reduce((sum, v) => sum + v, 0))} · 모양 앎{' '}
        {lookup.cancelSummary.known ? '예' : '아니요'} · 대기 {lookup.cancelSummary.pending ? '있음' : '없음'}
      </p>
      {cancellations.length > 0 ? (
        <table className="table">
          <thead>
            <tr>
              <th scope="col">멱등 키</th>
              <th scope="col">시도</th>
              <th scope="col">금액</th>
              <th scope="col">상태</th>
              <th scope="col">기대 잔액</th>
              <th scope="col">실패 까닭</th>
            </tr>
          </thead>
          <tbody>
            {cancellations.map((row) => (
              <tr key={`${row.idemKey}-${row.attempt}`}>
                <td>{row.idemKey}</td>
                <td>{row.attempt}</td>
                <td>{won(row.amount)}</td>
                <td>{row.status}</td>
                <td>{won(row.expectedBalance)}</td>
                <td>{row.failReason ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {lookup.rawTruncated ? <p role="status">원문이 커서 요약만 표시합니다</p> : null}
      {lookup.raw !== undefined ? (
        <div>
          <p>결제사 원문(가린 값)</p>
          <pre className="payment-tool-raw">{JSON.stringify(lookup.raw, null, 2)}</pre>
        </div>
      ) : null}
    </div>
  );
}
