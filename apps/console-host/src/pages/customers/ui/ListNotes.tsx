// SCR-066 이력 목록이 함께 쓰는 줄: 표 위의 불러오는 중·실패·빈 목록, 표 아래의 더 보기·다시 불러오기.
import type { FanList, ListState } from '../model/use-fan-history';

export function ListStatus({ state, emptyText }: { state: ListState<unknown>; emptyText: string }) {
  if (state.kind === 'loading') return <p className="t-sm muted">불러오는 중…</p>;
  if (state.kind === 'error')
    return (
      <p className="t-sm" role="alert">
        {state.message}
      </p>
    );
  return state.items.length === 0 ? <p className="t-sm muted">{emptyText}</p> : null;
}

export function ListMore({ list: { state, onMore, onRetry } }: { list: FanList<unknown> }) {
  return (
    <>
      {state.kind === 'ready' && state.moreError ? (
        <p className="t-sm" role="alert">
          {state.moreError}
        </p>
      ) : null}
      {state.kind === 'ready' && state.hasMore ? (
        <button className="btn btn-outline" type="button" onClick={onMore}>
          더 보기
        </button>
      ) : null}
      {state.kind === 'error' ? (
        <button className="btn btn-outline" type="button" onClick={onRetry}>
          다시 불러오기
        </button>
      ) : null}
    </>
  );
}
