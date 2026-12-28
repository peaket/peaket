// SCR-045 건의 처리 안내와 기본 정보. 서버 글은 글자 노드로만 그린다.
import { entryReviewCategoryLabel } from '../model/entry-review';
import { isMerchReturn } from '../model/merch-return';
import { dueBadge, dueText, isAmountHidden, kindLabel, kstText, statusLabel, type CaseView } from '../model/live';

export function CaseFacts({ c, role, mine, abuseCategory }: { c: CaseView; role: string; mine: boolean; abuseCategory: string | null | undefined }) {
  const badge = dueBadge(c.dueState);
  return (
    <>
      {c.detail ? (
        <div className="banner banner-info">
          <div className="banner-body">
            <strong>처리 안내</strong>
            <p className="t-sm" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{c.detail}</p>
          </div>
        </div>
      ) : null}
      {isAmountHidden(c, role) ? <p className="t-sm muted">근거 금액은 CS 책임자가 볼 수 있습니다.</p> : null}
      <dl className="kv">
        <dt>종류</dt>
        <dd>{kindLabel(c.kind)}</dd>
        <dt>대상</dt>
        <dd className="mono t-xs">{c.targetRef}</dd>
        <dt>세부</dt>
        <dd>{abuseCategory ?? entryReviewCategoryLabel(c) ?? (isMerchReturn(c) ? '굿즈 반품' : c.category || '—')}</dd>
        <dt>기한</dt>
        <dd>
          <span className={`badge badge-${badge.tone}`}>{badge.label}</span> {dueText(c)}
        </dd>
        <dt>상태</dt>
        <dd>{statusLabel(c.status)}</dd>
        <dt>담당</dt>
        <dd className="mono t-xs">{c.assignee ? (mine ? `나(${c.assignee})` : c.assignee) : '맡은 사람 없음'}</dd>
        <dt>접수</dt>
        <dd>{kstText(c.createdAt)}</dd>
        {c.resolvedAt ? (
          <>
            <dt>해결</dt>
            <dd>{kstText(c.resolvedAt)}</dd>
          </>
        ) : null}
        {c.resultNote ? (
          <>
            <dt>결과 메모</dt>
            <dd style={{ whiteSpace: 'pre-wrap' }}>{c.resultNote}</dd>
          </>
        ) : null}
      </dl>
    </>
  );
}
