// SCR-046 부정 예매 조치의 요청 내용: 조치·사건·대상 수·요청자·기한과 요청 근거(F-04-15, d5 §7.7).
import { approvalStatusLabel, fraudActionLabel, kstText, requesterText, type FraudApprovalHeader, type FraudSummary } from '../model/fraud-summary';

export function FraudRequest({ header, summary }: { header: FraudApprovalHeader; summary: FraudSummary | null }) {
  return (
    <section className="col" id="fa-req" style={{ gap: 8 }} aria-labelledby="fa-req-h">
      <h2 className="t-sm fw-b" id="fa-req-h">요청 내용</h2>
      <dl className="kv">
        <dt>종류</dt>
        <dd><span className="badge">부정 예매 조치</span> <span className="badge badge-outline">{approvalStatusLabel(header.status)}</span></dd>
        <dt>조치</dt>
        <dd>{fraudActionLabel(header.fraudAction)}</dd>
        <dt>사건</dt>
        <dd className="mono">{header.caseId || '—'}</dd>
        <dt>공연 회차</dt>
        <dd>{header.eventId || '정보 없음'}</dd>
        <dt>대상</dt>
        <dd>{summary ? `${summary.accountCount}계정 ${summary.ticketCount}장` : '사건 요약을 기다리는 중'}</dd>
        <dt>요청</dt>
        <dd>{requesterText(header.requesterName, header.requesterRole)} · {kstText(header.requestedAt)}</dd>
        <dt>승인 기한</dt>
        <dd>{kstText(header.dueAt)}</dd>
      </dl>
      <p className="card-flat pad t-sm">
        <span className="sr-only">요청 근거: </span>"{header.reasonText || '요청 근거가 없습니다'}"
      </p>
    </section>
  );
}
