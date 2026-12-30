// SCR-046 결제 도구 2·3: 환불 재전송·원장 정리 요청 양식(P-T80, R-T55 ③). 두 단추가 초안 하나를 보낸다.
import { useNavigate } from 'react-router';
import { BigScreenNote } from '@/features/screen-access';
import { useLayout } from '@/shared/lib/layout';
import { usePaymentRequest } from '../model/use-payment-request';
import { DeskNoticeBanner } from './DeskNoticeBanner';

const ID_INPUT_MAX = 64;
const ATTEMPT_INPUT_MAX = 2;
const REASON_MAX = 2_000;

/** 요청 만들기는 휴대폰 범위 밖이라 그 자리에 안내 카드를 둔다(d5 §3.9) */
export function PaymentRequestForm() {
  return useLayout() === 'phone' ? <BigScreenNote what="환불 재전송과 원장 정리 요청은 태블릿이나 데스크톱에서 합니다" /> : <RequestForm />;
}

function RequestForm() {
  const navigate = useNavigate();
  const { input, changeDraft, fieldError, notice, locked, createdId, submit } = usePaymentRequest();
  return (
    <section className="cs-payment-tool-request" aria-labelledby="pt-request-h">
      <div className="widget-head">
        <h3 className="t-sm fw-b" id="pt-request-h">
          환불 재전송·원장 정리 요청
        </h3>
      </div>
      <div className="widget-body">
        <p className="t-sm muted">환불 재전송은 결제사에 닿지 못한 환불과, 결제사가 거절한 매표소 환불을 다시 보냅니다. 원장 정리는 결제사에서는 끝났는데 우리 원장에 없는 환불을 적습니다.</p>
        <div className="cs-payment-tool-fields">
          <label className="field">
            <span className="label">대상 종류</span>
            <select className="input" value={input.domain} onChange={(e) => changeDraft('domain', e.target.value)}>
              <option value="TICKET">티켓</option>
              <option value="GOODS">굿즈</option>
              <option value="WALKUP">매표소 판매</option>
            </select>
          </label>
          <label className="field">
            <span className="label">대상</span>
            <input className="input" value={input.targetId} maxLength={ID_INPUT_MAX} autoComplete="off" onChange={(e) => changeDraft('targetId', e.target.value)} />
            <span className="hint">티켓과 매표소 판매는 취소 ID, 굿즈는 환불 ID입니다</span>
          </label>
          <label className="field">
            <span className="label">주문 ID</span>
            <input className="input" value={input.orderId} maxLength={ID_INPUT_MAX} autoComplete="off" onChange={(e) => changeDraft('orderId', e.target.value)} />
            <span className="hint">매표소 판매는 판매 번호입니다</span>
          </label>
          <label className="field">
            <span className="label">취소 ID</span>
            <input className="input" value={input.cancellationId} maxLength={ID_INPUT_MAX} autoComplete="off" onChange={(e) => changeDraft('cancellationId', e.target.value)} />
            <span className="hint">결제사 조회의 취소 줄에 나옵니다</span>
          </label>
          <label className="field">
            <span className="label">시도</span>
            <input className="input" inputMode="numeric" value={input.attempt} maxLength={ATTEMPT_INPUT_MAX} onChange={(e) => changeDraft('attempt', e.target.value)} />
            <span className="hint">취소 줄의 시도 번호(0~3)</span>
          </label>
          <label className="field">
            <span className="label">금액</span>
            <input className="input" inputMode="numeric" value={input.amount} onChange={(e) => changeDraft('amount', e.target.value)} />
          </label>
        </div>
        <label className="field">
          <span className="label">사유</span>
          <textarea className="textarea" maxLength={REASON_MAX} value={input.reason} onChange={(e) => changeDraft('reason', e.target.value.slice(0, REASON_MAX))} />
          <span className="hint">사유에는 결제사 원문·카드·계좌·연락처 같은 개인정보를 적지 않습니다</span>
        </label>
        {fieldError !== null ? (
          <p role="alert" className="t-sm tx-danger">
            {fieldError}
          </p>
        ) : null}
        <div className="row wrap" style={{ gap: 8 }}>
          <button type="button" className="btn btn-primary" disabled={locked} onClick={() => void submit('refund')}>
            환불 재전송 요청
          </button>
          <button type="button" className="btn btn-outline" disabled={locked} onClick={() => void submit('correction')}>
            원장 정리 요청
          </button>
        </div>
        <DeskNoticeBanner notice={notice} />
        {createdId !== null ? (
          <button type="button" className="btn btn-outline" onClick={() => navigate(`/cs/approvals/${createdId}`)}>
            상세 열기
          </button>
        ) : null}
      </div>
    </section>
  );
}
