// SCR-046 부정 예매 조치의 요청 내용: 조치·사건·대상 수·요청자·기한과 요청 근거(F-04-15, d5 §7.7).
import { Link } from 'react-router';
import { EventName } from '@/features/event-picker';
import { useStaffName } from '@/features/staff-name';
import { approvalStatusLabel, fraudActionLabel, kstText, requesterText, type FraudApprovalHeader, type FraudSummary } from '../model/fraud-summary';
import { shortRef, statusBadge } from '../model/live';

export interface FraudRequestProps {
  header: FraudApprovalHeader;
  summary: FraudSummary | null;
  /** 부정 거래 조사관 지정이 있는 사람에게만 사건 작업대를 연다(d5 §7.7) */
  canOpenCase: boolean;
}

export function FraudRequest({ header, summary, canOpenCase }: FraudRequestProps) {
  const nameOf = useStaffName();
  return (
    <section className="col" id="fa-req" style={{ gap: 12 }} aria-labelledby="fa-req-h">
      <header className="row wrap" style={{ gap: 8 }}>
        <h3 className="t-lg fw-b" id="fa-req-h">
          부정 예매 조치
        </h3>
        <span className={statusBadge(header.status)}>{approvalStatusLabel(header.status)}</span>
      </header>
      <dl className="kv cs-approval-facts">
        <dt>조치</dt>
        <dd className="fw-b">{fraudActionLabel(header.fraudAction)}</dd>
        <dt>사건</dt>
        <dd>
          {header.caseId ? shortRef(header.caseId) : '—'}{' '}
          {canOpenCase && header.caseId ? (
            <Link className="link" to={`/investigations/${header.caseId}`}>
              사건 작업대 열기
            </Link>
          ) : null}
        </dd>
        <dt>공연 회차</dt>
        <dd>{header.eventId ? <EventName eventId={header.eventId} /> : '정보 없음'}</dd>
        <dt>대상</dt>
        <dd>{summary ? `${summary.accountCount}계정 ${summary.ticketCount}장` : '사건 요약을 기다리는 중'}</dd>
        <dt>요청</dt>
        <dd>
          {requesterText(header.requesterName || nameOf(header.requesterId), header.requesterRole)} · {kstText(header.requestedAt)}
        </dd>
        <dt>승인 기한</dt>
        <dd>{kstText(header.dueAt)}</dd>
        <dt>요청 근거</dt>
        <dd>{header.reasonText || '요청 근거가 없습니다'}</dd>
      </dl>
    </section>
  );
}
