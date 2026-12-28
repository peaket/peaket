// SCR-046 예매 제한(BOOKING_RESTRICTION) 전용 카드(F-06-4-console, R-T13 ②, GAT-310).
// 정본: docs/design/d5-screen-blueprint.md §7.7, docs/features/transfer-refund.md §11 R-T13,
// ADR-0422 결정 4, docs/api/openapi.yaml ApprovalRequest.
// generic 승인 요약 카드(금액·quorum)를 쓰지 않는다: 이 종류의 amount는 0이고 requiredApprovals 1은 '승인 없음'으로 읽히지 않는다.
// 값은 model/booking-restriction.ts의 restrictionSummaryOf가 만들고, 이 파일은 글자 노드·링크로만 그린다.
import { Link } from 'react-router';
import { kstText } from '../model/fraud-summary';
import { StaffName } from '@/features/staff-name';
import { shortRef, statusBadge, statusOf, type ApprovalView } from '../model/live';
import type { RestrictionSummary } from '../model/booking-restriction';
import { Requester } from './Requester';

export function BookingRestrictionCard({ view, summary }: { view: ApprovalView; summary: RestrictionSummary | null }) {
  if (!summary) return null;
  return (
    <article className="col" style={{ gap: 12 }} data-kind="BOOKING_RESTRICTION">
      <header className="row wrap" style={{ gap: 8 }}>
        <h3 className="t-lg fw-b">예매 제한</h3>
        <span className={statusBadge(view.status)}>{statusOf(view.status)}</span>
        <span className="badge badge-outline">{summary.heading}</span>
      </header>
      <p className="t-sm fw-b">{summary.resultText}</p>
      <dl className="kv cs-approval-facts">
        <dt>대상</dt>
        <dd>
          {shortRef(summary.targetRef)}{' '}
          <Link className="link" to={summary.targetHref}>{summary.targetLinkLabel}</Link>
        </dd>
        <dt>사유 범주</dt>
        <dd>{summary.reasonCategory}</dd>
        <dt>요청 사유</dt>
        <dd style={{ whiteSpace: 'pre-wrap' }}>{summary.reasonText}</dd>
        <dt>요청</dt>
        <dd>
          {view.requestedBy.role === 'system' ? summary.requesterText : <Requester view={view} />} · {summary.requestedAtText}
        </dd>
        <dt>확인</dt>
        <dd>{view.approvals[0] ? <StaffName accountId={view.approvals[0]} /> : summary.confirmation}</dd>
        <dt>승인 기한</dt>
        <dd>{summary.dueText}</dd>
      </dl>
      {view.restrictionAppeal ? (
        <section aria-label="소명 내용" className="col" style={{ gap: 4 }}>
          <h3 className="t-sm fw-b">소명 내용</h3>
          {view.restrictionAppeal.submittedAt ? <p className="t-xs muted">{kstText(view.restrictionAppeal.submittedAt)} 제출</p> : null}
          {view.restrictionAppeal.body ? <blockquote style={{ whiteSpace: 'pre-wrap' }}>{view.restrictionAppeal.body}</blockquote> : null}
          {view.restrictionAppeal.bodyUnavailable ? <p role="alert">소명 글을 지금 읽지 못했습니다. 다시 불러와 읽은 뒤 판단해 주세요</p> : null}
        </section>
      ) : null}
      <p className="t-xs muted">{summary.policyNote}</p>
    </article>
  );
}
