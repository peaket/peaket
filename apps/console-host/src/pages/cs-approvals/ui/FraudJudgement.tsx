// SCR-046 부정 예매 조치의 판단: 내 판단 이유와 [승인]·[반려](F-04-15, d5 §7.7). 막힌 까닭은 단추가 가리킨다.
import { fraudApproveButtonText, fraudResultGuidance, type FraudSummary } from '../model/fraud-summary';
import type { FraudDecision } from '../model/use-fraud-decision';

const REASON_HINT = '요청자의 사유를 옮기지 말고, 요약을 보고 내가 판단한 이유를 적어 주세요';

export interface FraudJudgementProps {
  fraudAction: string;
  summary: FraudSummary | null;
  decision: FraudDecision;
}

export function FraudJudgement({ fraudAction, summary, decision }: FraudJudgementProps) {
  const { reason, setReason, excluded, busy, block, tryApprove, reject } = decision;
  const approveText = summary ? fraudApproveButtonText(summary, excluded) : '승인';
  return (
    <section className="col" id="fa-act" style={{ gap: 8 }} aria-labelledby="fa-act-h">
      <h2 className="t-sm fw-b" id="fa-act-h">판단</h2>
      <label className="field">
        <span className="label">내 판단 이유 <span className="opt">(필수, 1~1,000자)</span></span>
        <textarea className="textarea" value={reason} onChange={(e) => setReason(e.target.value)} aria-describedby="fa-reason-h" />
        <span className="hint" id="fa-reason-h">{REASON_HINT}</span>
      </label>
      <div className="row" style={{ gap: 8 }}>
        <button
          className="btn btn-primary"
          type="button"
          disabled={block !== undefined || busy}
          aria-describedby={block ? 'fa-why' : undefined}
          onClick={tryApprove}
        >
          {busy ? '처리 중입니다' : approveText}
        </button>
        <button className="btn btn-outline" type="button" disabled={busy} onClick={() => void reject()}>
          {busy ? '처리 중입니다' : '반려합니다'}
        </button>
      </div>
      {block ? <p className="t-sm tx-danger" id="fa-why">{block}</p> : null}
      <p className="t-xs muted">{fraudResultGuidance(fraudAction)}</p>
    </section>
  );
}
