'use client';
// 이어 읽는 목록(shared/lib/use-paged-list.ts)의 아래쪽: 지금까지 읽은 수, [ 더 보기 ], 실패. 휴대폰에서도 보인다(d5 §3.9).
import type { PagedList, PagedListControl } from '@/shared/lib/use-paged-list';
import { ErrorCard } from './Async';

/** 읽은 수. 다음 쪽이 있으면 전체처럼 말하지 않는다 */
export function readCountText(count: number, nextCursor: string | null): string {
  return nextCursor === null ? `${count.toLocaleString('ko-KR')}개` : `지금까지 ${count.toLocaleString('ko-KR')}개`;
}

export function ListRest<T, P>({ list, onMore }: { list: PagedList<T, P>; onMore: PagedListControl<T, P>['readMore'] }) {
  if (list.status !== 'ready' || list.nextCursor === null) return null;
  const isReading = list.more === 'loading';
  return (
    <div className="col" style={{ gap: 8, alignItems: 'center' }}>
      {list.more === 'failed' ? (
        <p className="t-sm tx-danger" role="alert">
          이어서 불러오지 못했습니다. [더 보기]를 다시 눌러 주세요.
        </p>
      ) : null}
      <button className="btn btn-outline" type="button" aria-busy={isReading} aria-disabled={isReading} onClick={onMore}>
        {isReading ? <span className="spinner" aria-hidden="true" /> : null}
        더 보기
      </button>
      <span className="t-xs muted">지금까지 {list.items.length.toLocaleString('ko-KR')}개를 불러왔습니다</span>
    </div>
  );
}

/** 처리한 뒤 목록을 다시 읽지 못했을 때. 보던 줄은 그대로 있다 */
export function ListRefreshError<T, P>({ list, title, onRetry }: { list: PagedList<T, P>; title: string; onRetry: () => void }) {
  if (list.status !== 'ready' || list.refreshError === null) return null;
  return <ErrorCard title={title} error={list.refreshError} onRetry={onRetry} fallback="아래 내용은 앞서 불러온 것이라 지금과 다를 수 있습니다." />;
}
