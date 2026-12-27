'use client';
// SCR-037 실제 경로의 이상 표시 목록이 비었거나 읽지 못했을 때의 자리와, 목록 아래 [이상 표시 더 보기]·[새로고침].
import type { ReactNode } from 'react';
import type { LiveFlags } from './use-live-ops';

/** 목록이 비었을 때 그릴 것. 읽었는데 비었으면 undefined이고 OpsPanel이 '이상 표시가 없습니다'를 그린다 */
export function flagsEmptyOf(flags: LiveFlags): ReactNode {
  if (flags.rows.length > 0) return undefined;
  if (flags.loading) {
    return (
      <p className="t-sm muted px-4 py-4 lg:px-5" role="status">
        이상 표시를 불러오는 중입니다…
      </p>
    );
  }
  return flags.error === null ? undefined : <FlagsRetry text={flags.error} onRetry={flags.retry} loading={flags.loading} />;
}

export function FlagsFooter({ flags }: { flags: LiveFlags }) {
  return (
    <div className="col gap-2 px-4 py-3 lg:px-5">
      {flags.error !== null ? <p className="t-sm tx-danger" role="alert">{flags.error}</p> : null}
      <div className="row wrap" style={{ gap: 8 }}>
        {flags.nextCursor !== null ? (
          <button className="btn btn-outline btn-sm" type="button" onClick={flags.more} disabled={flags.loadingMore} aria-busy={flags.loadingMore}>
            <i className="ic ic-chevron-down" aria-hidden="true" />
            {flags.loadingMore ? '불러오는 중…' : '이상 표시 더 보기'}
          </button>
        ) : null}
        <button className="btn btn-ghost btn-sm" type="button" onClick={flags.retry} disabled={flags.loading || flags.loadingMore}>
          {flags.error !== null ? '다시 불러오기' : '이상 표시 새로고침'}
        </button>
      </div>
    </div>
  );
}

function FlagsRetry({ text, onRetry, loading }: { text: string; onRetry: () => void; loading: boolean }) {
  return (
    <div className="card state lg:rounded-none lg:border-x-0 lg:border-b-0 lg:bg-transparent" role="alert">
      <h4 className="t-md fw-b">이상 표시를 불러오지 못했습니다</h4>
      <p className="t-sm muted">{text}</p>
      <button className="btn btn-outline btn-sm" type="button" onClick={onRetry} disabled={loading} aria-busy={loading}>
        <i className="ic ic-refresh" aria-hidden="true" />
        다시 시도
      </button>
    </div>
  );
}
