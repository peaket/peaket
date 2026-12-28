// SCR-046 부정 예매 조치의 판단: 내 판단 이유와 [승인]·[반려], 요청자 본인에게는 [요청 철회](F-04-15, d5 §7.7). 막힌 까닭은 단추가 가리킨다.
import { fraudApproveButtonText, fraudClosedText, fraudResultGuidance, isFraudOpen, type FraudApprovalHeader, type FraudSummary } from '../model/fraud-summary';
import type { FraudDecision } from '../model/use-fraud-decision';

const APPROVER_HINT = '요청자의 사유를 옮기지 말고, 요약을 보고 내가 판단한 이유를 적어 주세요';

export interface FraudJudgementProps {
  header: FraudApprovalHeader;
  summary: FraudSummary | null;
  decision: FraudDecision;
}

export function FraudJudgement({ header, summary, decision }: FraudJudgementProps) {
  const { reason, setReason, excluded, busy, block, isRequester, tryApprove, reject, withdraw } = decision;
  if (!isFraudOpen(header.status)) {
    return (
      <p className="banner banner-info" role="status">
        {fraudClosedText(header)}
      </p>
    );
  }
  const approveText = summary ? fraudApproveButtonText(summary, excluded, header.fraudAction) : '승인';
  return (
    <section className="cs-approval-actions" id="fa-act" aria-labelledby="fa-act-h">
      <h3 className="t-sm fw-b" id="fa-act-h">
        {isRequester ? '내 요청' : '판단'}
      </h3>
      {header.status === 'FAILED' ? <p className="banner banner-danger">실행하지 못했습니다. 원인을 고친 뒤 승인하면 같은 승인으로 다시 실행합니다.</p> : null}
      <label className="field">
        <span className="label">
          {isRequester ? '철회 사유' : '내 판단 이유'} <span className="opt">(필수, 1~1,000자)</span>
        </span>
        <textarea className="textarea" value={reason} onChange={(e) => setReason(e.target.value)} aria-describedby="fa-reason-h" />
        <span className="hint" id="fa-reason-h">
          {isRequester ? '철회하면 다른 열린 조치 요청이 없는 계정의 양도 잠금이 풀립니다' : APPROVER_HINT}
        </span>
      </label>
      <div className="row wrap" style={{ gap: 8 }}>
        <button className="btn btn-primary" type="button" disabled={block !== undefined || busy} aria-describedby={block ? 'fa-why' : undefined} onClick={tryApprove}>
          {busy ? '처리 중입니다' : approveText}
        </button>
        {isRequester ? (
          <button className="btn btn-outline" type="button" disabled={busy} onClick={() => void withdraw()}>
            {busy ? '처리 중입니다' : '요청 철회'}
          </button>
        ) : (
          <button className="btn btn-outline" type="button" disabled={busy || !header.canApprove} onClick={() => void reject()}>
            {busy ? '처리 중입니다' : '반려합니다'}
          </button>
        )}
      </div>
      {block ? (
        <p className="t-sm tx-danger" id="fa-why">
          {block}
        </p>
      ) : null}
      <p className="t-xs muted">{fraudResultGuidance(header.fraudAction)}</p>
    </section>
  );
}
