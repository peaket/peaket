// SCR-045 건 목록: 휴대폰은 카드, 넓은 화면은 표. 기한이 이른 차례이고 기한 없는 건이 끝에 온다.
import { Link } from 'react-router';
import { kindLabel } from '@/entities/cs-case/kind-label';
import { targetText } from '../model/case-text';
import { dueBadge, dueText, statusLabel, type CaseView } from '../model/live';

export interface CaseListProps {
  /** 아직 받지 못했으면 undefined */
  items: readonly CaseView[] | undefined;
  selectedId: string;
  errorText: string | null;
  isLoading: boolean;
  /** 거른 조건이 있는가. 빈 목록의 까닭을 다르게 알린다 */
  isFiltered: boolean;
  hasMore: boolean;
  isMoreDisabled: boolean;
  onMore(): void;
  onRetry(): void;
  onClearFilter(): void;
}

export function CaseList({ items, selectedId, errorText, isLoading, isFiltered, hasMore, isMoreDisabled, onMore, onRetry, onClearFilter }: CaseListProps) {
  return (
    <section className="widget cs-inbox-list" aria-labelledby="h-list">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-list">
          건 목록
        </h2>
      </div>
      <div className="widget-body" style={{ gap: 10 }}>
        {isLoading ? <p className="t-sm muted">불러오는 중…</p> : null}
        {errorText ? (
          <div className="banner banner-warning" role="alert">
            <div className="banner-body">
              {errorText}{' '}
              <button className="btn btn-outline btn-sm" type="button" onClick={onRetry}>
                다시 시도
              </button>
            </div>
          </div>
        ) : null}
        {items?.length === 0 ? <EmptyList isFiltered={isFiltered} onClearFilter={onClearFilter} /> : null}
        {items?.length ? (
          <>
            <CaseCards items={items} selectedId={selectedId} />
            <CaseTable items={items} selectedId={selectedId} />
          </>
        ) : null}
        {hasMore ? (
          <button className="btn btn-outline" type="button" onClick={onMore} disabled={isMoreDisabled}>
            더 보기
          </button>
        ) : null}
      </div>
    </section>
  );
}

function EmptyList({ isFiltered, onClearFilter }: Pick<CaseListProps, 'isFiltered' | 'onClearFilter'>) {
  if (!isFiltered) {
    return (
      <div className="state" role="status">
        <h3 className="t-lg">처리할 건이 없습니다</h3>
      </div>
    );
  }
  return (
    <div className="state" role="status">
      <h3 className="t-lg">조건에 맞는 건이 없습니다</h3>
      <button className="btn btn-outline" type="button" onClick={onClearFilter}>
        걸러 보기 지우기
      </button>
    </div>
  );
}

type CaseCardsProps = Pick<CaseListProps, 'selectedId'> & { items: readonly CaseView[] };
type CaseTableProps = CaseCardsProps;

function CaseName({ c, selectedId }: { c: CaseView; selectedId: string }) {
  return (
    <>
      <Link className="fw-b cs-inbox-name" to={`/cs/inbox/${c.caseId}`} aria-current={c.caseId === selectedId ? 'true' : undefined}>
        {kindLabel(c.kind)}
      </Link>
      <span className="t-xs muted cs-inbox-target">{targetText(c)}</span>
    </>
  );
}

function DueCell({ c }: { c: CaseView }) {
  const badge = dueBadge(c.dueState, c.status);
  return (
    <>
      <span className={`badge badge-${badge.tone}`}>{badge.label}</span>
      {c.progressDueAt || c.resultDueAt ? (
        dueText(c)
          .split(' · ')
          .map((part) => (
            <span key={part} className="t-xs muted cs-inbox-due-at">
              {part}
            </span>
          ))
      ) : null}
    </>
  );
}

function CaseCards({ items, selectedId }: CaseCardsProps) {
  return (
    <ul className="cs-inbox-cards" aria-label="CS 처리함 건">
      {items.map((c) => (
        <li key={c.caseId} className="card col" style={{ padding: 12, gap: 6 }}>
          <CaseName c={c} selectedId={selectedId} />
          <div className="row wrap" style={{ gap: '4px 8px' }}>
            <DueCell c={c} />
            <span className="badge">{statusLabel(c.status)}</span>
          </div>
        </li>
      ))}
    </ul>
  );
}

function CaseTable({ items, selectedId }: CaseTableProps) {
  return (
    <div className="cs-inbox-table">
      <div className="table-wrap">
        <table className="table dense">
          <caption className="sr-only">CS 처리함 건. 기한이 이른 차례이고 기한 없는 건이 끝에 온다. 건을 누르면 상세가 열립니다</caption>
          <colgroup>
            <col />
            <col className="cs-inbox-col-due" />
            <col className="cs-inbox-col-status" />
          </colgroup>
          <thead>
            <tr>
              <th scope="col">종류·대상</th>
              <th scope="col">기한</th>
              <th scope="col">상태</th>
            </tr>
          </thead>
          <tbody>
            {items.map((c) => (
              <tr key={c.caseId} className={c.caseId === selectedId ? 'is-selected' : undefined}>
                <td>
                  <CaseName c={c} selectedId={selectedId} />
                </td>
                <td>
                  <DueCell c={c} />
                </td>
                <td>{statusLabel(c.status)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
