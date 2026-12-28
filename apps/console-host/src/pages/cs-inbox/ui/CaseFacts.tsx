// SCR-045 건의 처리 안내와 기본 정보. 서버 글은 글자 노드로만 그린다.
import { Link } from 'react-router';
import { kindLabel } from '@/entities/cs-case/kind-label';
import { StaffName } from '@/features/staff-name';
import { caseLinkOf, categoryText, resultNoteText, targetText } from '../model/case-text';
import { entryReviewCategoryLabel } from '../model/entry-review';
import { dueBadge, dueText, isAmountHidden, kstText, statusLabel, type CaseView } from '../model/live';
import { CopyRef } from './CopyRef';

export function CaseFacts({ c, role }: { c: CaseView; role: string }) {
  const badge = dueBadge(c.dueState, c.status);
  const link = caseLinkOf(c, role);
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
        <dd>
          {targetText(c)} {c.targetRef ? <CopyRef key={c.targetRef} value={c.targetRef} /> : null}
        </dd>
        <dt>세부</dt>
        <dd>{entryReviewCategoryLabel(c) ?? categoryText(c)}</dd>
        <dt>기한</dt>
        <dd>
          <span className={`badge badge-${badge.tone}`}>{badge.label}</span> {c.progressDueAt || c.resultDueAt ? dueText(c) : null}
        </dd>
        <dt>상태</dt>
        <dd>{statusLabel(c.status)}</dd>
        <dt>담당</dt>
        <dd>{c.assignee ? <StaffName accountId={c.assignee} /> : '맡은 사람 없음'}</dd>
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
            <dd style={{ whiteSpace: 'pre-wrap' }}>{resultNoteText(c.resultNote)}</dd>
          </>
        ) : null}
      </dl>
      {link ? (
        <p>
          <Link className="link-more" to={link.to}>
            {link.label}
          </Link>
        </p>
      ) : null}
    </>
  );
}
