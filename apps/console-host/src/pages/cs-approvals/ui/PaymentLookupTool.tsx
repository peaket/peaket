// SCR-046 결제 도구 1: 결제사 원문 조회(P-T80, R-T55 ③). 읽기만 한다. 물을 ID를 고치면 앞 답을 지운다.
import type { FormEvent } from 'react';
import { usePaymentLookup } from '../model/use-payment-lookup';
import { PaymentLookupResult } from './PaymentLookupResult';

const ID_INPUT_MAX = 64;

export function PaymentLookupTool() {
  const { orderId, paymentId, changeOrderId, changePaymentId, result, failure, busy, lookupPayment } = usePaymentLookup();
  const lookUp = (e: FormEvent) => {
    e.preventDefault();
    void lookupPayment();
  };
  return (
    <section className="cs-payment-tool-lookup" aria-labelledby="pt-lookup-h">
      <div className="widget-head">
        <h3 className="t-sm fw-b" id="pt-lookup-h">
          결제사 조회
        </h3>
      </div>
      <form className="widget-body" onSubmit={lookUp}>
        <p className="t-sm muted">주문 ID와 결제 ID 가운데 하나만 넣으면, 결제사가 지금 답하는 상태를 우리 원장과 나란히 봅니다.</p>
        <label className="field">
          <span className="label">주문 ID</span>
          <input className="input" value={orderId} maxLength={ID_INPUT_MAX} autoComplete="off" onChange={(e) => changeOrderId(e.target.value)} />
        </label>
        <label className="field">
          <span className="label">결제 ID</span>
          <input className="input" value={paymentId} maxLength={ID_INPUT_MAX} autoComplete="off" onChange={(e) => changePaymentId(e.target.value)} />
        </label>
        <button type="submit" className="btn btn-outline" disabled={busy}>
          결제사 원문 조회
        </button>
        {failure !== null ? (
          <p className="t-sm tx-danger" role="alert">
            {failure}
          </p>
        ) : null}
        {result !== null ? <PaymentLookupResult result={result} /> : null}
      </form>
    </section>
  );
}
