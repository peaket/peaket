// SCR-046 결제 도구 1: 결제사 원문 조회(P-T80, R-T55 ③). 읽기만 한다. 물을 ID를 고치면 앞 답을 지운다.
import { usePaymentLookup } from '../model/use-payment-lookup';
import { PaymentLookupResult } from './PaymentLookupResult';

const ID_INPUT_MAX = 64;

export function PaymentLookupTool() {
  const { orderId, paymentId, changeOrderId, changePaymentId, result, failure, busy, lookupPayment } = usePaymentLookup();
  return (
    <div className="cs-payment-tool-lookup">
      <h3>결제사 원문 조회</h3>
      <label className="field">
        <span className="label">주문 ID</span>
        <input className="input" value={orderId} maxLength={ID_INPUT_MAX} onChange={(e) => changeOrderId(e.target.value)} />
      </label>
      <label className="field">
        <span className="label">결제 ID</span>
        <input className="input" value={paymentId} maxLength={ID_INPUT_MAX} onChange={(e) => changePaymentId(e.target.value)} />
      </label>
      <button type="button" className="btn btn-outline" disabled={busy} onClick={() => void lookupPayment()}>
        결제사 원문 조회
      </button>
      {failure !== null ? <p role="alert">{failure}</p> : null}
      {result !== null ? <PaymentLookupResult result={result} /> : null}
    </div>
  );
}
