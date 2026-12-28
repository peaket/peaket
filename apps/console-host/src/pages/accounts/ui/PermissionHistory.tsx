// SCR-064 고른 계정의 권한 이력(3년 보관).
import { accountProblemText } from '../model/accounts-api';
import { permissionMeta, permissionText } from '../model/accounts';
import type { PermissionHistoryRead } from '../model/use-account-read';

export interface PermissionHistoryProps {
  read: PermissionHistoryRead;
  notify(text: string): void;
}

export function PermissionHistory({ read, notify }: PermissionHistoryProps) {
  const loadMore = async () => {
    const { error, isFetchNextPageError } = await read.fetchNextPage();
    if (isFetchNextPageError) notify(accountProblemText(error));
  };

  return (
    <section className="col" style={{ gap: 8 }} aria-labelledby="acc-history-h">
      <div className="row between">
        <h3 className="t-sm fw-b" id="acc-history-h">권한 이력</h3>
        <span className="t-xs muted">3년 보관</span>
      </div>
      <HistoryBody read={read} />
      {read.hasNextPage ? (
        <button className="btn btn-outline btn-sm" type="button" onClick={() => void loadMore()} disabled={read.isFetchingNextPage}>
          {read.isFetchingNextPage ? '더 불러오는 중…' : '권한 이력 더 보기'}
        </button>
      ) : null}
    </section>
  );
}

function HistoryBody({ read }: Pick<PermissionHistoryProps, 'read'>) {
  if (read.isPending) {
    return (
      <p className="t-sm muted" role="status" aria-busy="true">
        권한 이력을 불러오는 중입니다…
      </p>
    );
  }
  if (!read.data) {
    return (
      <div className="row wrap" style={{ gap: 8 }} role="alert">
        <p className="t-sm">{accountProblemText(read.error)}</p>
        <button className="btn btn-outline btn-sm" type="button" onClick={() => void read.refetch()}>
          다시 불러오기
        </button>
      </div>
    );
  }
  if (read.data.length === 0) return <p className="t-sm muted">권한 변경 이력이 없습니다.</p>;
  return (
    <ol className="timeline">
      {read.data.map((c, i) => (
        <li className="tl-item" key={`${c.changedAt}:${c.action}:${i}`}>
          <span className={`tl-dot ${c.action === 'REMOVED' ? 'warn' : 'info'}`} aria-hidden="true" />
          <div className="col" style={{ gap: 2 }}>
            <span className="t-sm fw-b">{permissionText(c)}</span>
            <span className="t-xs muted">{permissionMeta(c)}</span>
          </div>
        </li>
      ))}
    </ol>
  );
}
