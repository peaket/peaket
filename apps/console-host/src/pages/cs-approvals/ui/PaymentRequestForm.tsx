// SCR-046 결제 도구 2·3: 환불 재전송·원장 정리 요청 양식(P-T80, R-T55 ③). 두 단추가 초안 하나를 보낸다.
import { useNavigate } from 'react-router';
import { usePaymentRequest } from '../model/use-payment-request';

const ID_INPUT_MAX = 64;
const ATTEMPT_INPUT_MAX = 2;
const REASON_MAX = 2_000;

export function PaymentRequestForm() {
  const navigate = useNavigate();
  const { input, changeDraft, fieldError, notice, locked, createdId, submit } = usePaymentRequest();
  return (
    <div className="cs-payment-tool-request">
      <h3>환불 재전송·원장 정리 요청</h3>
      <label className="field">
        <span className="label">대상 종류</span>
        <select className="input" value={input.domain} onChange={(e) => changeDraft('domain', e.target.value)}>
          <option value="TICKET">TICKET(티켓)</option>
          <option value="GOODS">GOODS(굿즈)</option>
        </select>
      </label>
      <label className="field">
        <span className="label">대상</span>
        <input className="input" value={input.targetId} maxLength={ID_INPUT_MAX} onChange={(e) => changeDraft('targetId', e.target.value)} />
      </label>
      <label className="field">
        <span className="label">주문 ID</span>
        <input className="input" value={input.orderId} maxLength={ID_INPUT_MAX} onChange={(e) => changeDraft('orderId', e.target.value)} />
      </label>
      <label className="field">
        <span className="label">취소 ID</span>
        <input className="input" value={input.cancellationId} maxLength={ID_INPUT_MAX} onChange={(e) => changeDraft('cancellationId', e.target.value)} />
      </label>
      <label className="field">
        <span className="label">시도</span>
        <input className="input" inputMode="numeric" value={input.attempt} maxLength={ATTEMPT_INPUT_MAX} onChange={(e) => changeDraft('attempt', e.target.value)} />
      </label>
      <label className="field">
        <span className="label">금액</span>
        <input className="input" inputMode="numeric" value={input.amount} onChange={(e) => changeDraft('amount', e.target.value)} />
      </label>
      <label className="field">
        <span className="label">사유</span>
        <textarea className="input" maxLength={REASON_MAX} value={input.reason} onChange={(e) => changeDraft('reason', e.target.value.slice(0, REASON_MAX))} />
      </label>
      <p className="t-xs muted">사유에는 결제사 원문·카드·계좌·연락처 같은 개인정보를 적지 않습니다</p>
      {fieldError !== null ? (
        <p role="alert" className="t-sm">
          {fieldError}
        </p>
      ) : null}
      <div className="row" style={{ gap: 8 }}>
        <button type="button" className="btn" disabled={locked} onClick={() => void submit('refund')}>
          환불 재전송 요청
        </button>
        <button type="button" className="btn btn-outline" disabled={locked} onClick={() => void submit('correction')}>
          원장 정리 요청
        </button>
      </div>
      {notice !== null ? <p role={notice.tone === 'ok' ? 'status' : 'alert'}>{notice.text}</p> : null}
      {createdId !== null ? (
        <button type="button" className="btn" onClick={() => navigate(`/cs/approvals/${createdId}`)}>
          상세 열기
        </button>
      ) : null}
    </div>
  );
}
