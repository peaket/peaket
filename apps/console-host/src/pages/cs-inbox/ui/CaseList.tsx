// SCR-045 건 목록: 좁은 화면은 카드, 넓은 화면은 표. 기한이 이른 차례이고 기한 없는 건이 끝에 온다.
import { useNavigate } from 'react-router';
import { dueBadge, dueText, kindLabel, statusLabel, type CaseView } from '../model/live';

export interface CaseListProps {
  /** 아직 받지 못했으면 undefined */
  items: readonly CaseView[] | undefined;
  selectedId: string;
  errorText: string | null;
  isLoading: boolean;
  hasMore: boolean;
  isMoreDisabled: boolean;
  onMore(): void;
}

export function CaseList({ items, selectedId, errorText, isLoading, hasMore, isMoreDisabled, onMore }: CaseListProps) {
  const navigate = useNavigate();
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
          <p className="t-sm" role="alert">
            {errorText}
          </p>
        ) : null}
        {items?.length === 0 ? (
          <div className="state" role="status">
            <h3 className="t-lg">처리할 건이 없습니다</h3>
          </div>
        ) : null}
        {items?.length ? (
          <>
            <ul className="cs-inbox-cards" aria-label="CS 처리함 건">
              {items.map((c) => {
                const badge = dueBadge(c.dueState);
                return (
                  <li key={c.caseId} className="card" style={{ padding: 12 }}>
                    <div className="col" style={{ gap: 6 }}>
                      <button className="link fw-b" type="button" style={{ color: 'inherit', textAlign: 'left' }} onClick={() => navigate(`/cs/inbox/${c.caseId}`)} aria-current={c.caseId === selectedId ? 'true' : undefined}>
                        {kindLabel(c.kind)}
                      </button>
                      <span className="mono t-xs">{c.targetRef}</span>
                      <div className="row wrap" style={{ gap: '4px 8px' }}>
                        <span className={`badge badge-${badge.tone}`}>{badge.label}</span>
                        <span className="t-xs muted">{dueText(c)}</span>
                        <span className="badge">{statusLabel(c.status)}</span>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
            <div className="cs-inbox-table">
              <div className="table-wrap">
                <table className="table dense">
                  <caption className="sr-only">CS 처리함 건. 기한이 이른 차례이고 기한 없는 건이 끝에 온다. 건을 누르면 상세가 열립니다</caption>
                  <thead>
                    <tr>
                      <th scope="col">종류</th>
                      <th scope="col">대상</th>
                      <th scope="col">기한</th>
                      <th scope="col">상태</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((c) => {
                      const badge = dueBadge(c.dueState);
                      return (
                        <tr key={c.caseId} aria-current={c.caseId === selectedId ? 'true' : undefined}>
                          <td>
                            <button className="link fw-b" type="button" style={{ color: 'inherit' }} onClick={() => navigate(`/cs/inbox/${c.caseId}`)}>
                              {kindLabel(c.kind)}
                            </button>
                          </td>
                          <td className="mono t-xs">{c.targetRef}</td>
                          <td>
                            <span className={`badge badge-${badge.tone}`}>{badge.label}</span> <span className="t-xs muted">{dueText(c)}</span>
                          </td>
                          <td>{statusLabel(c.status)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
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
