'use client';
// 고르기 칸에 넣을 내 공연 전부. 상품 폼의 연결 공연과 주문 현황의 거르기가 함께 쓴다.
import { useEffect } from 'react';
import { apiKey } from '@peaket/api-client/query/key';
import { listProductions, type ProductionOption } from '@/shared/api/partner-live';
import { usePagedList } from '@/shared/lib/use-paged-list';
import { ErrorCard } from '@/shared/ui/Async';

export function useAllProductions() {
  const { list, reload, readMore } = usePagedList<ProductionOption, { items: ProductionOption[]; nextCursor: string | null }>({
    queryKey: apiKey('/v1/partner/productions', { query: { limit: 100 } }),
    start: () => listProductions,
    idOf: (p) => p.productionId,
  });
  const canReadOn = list.status === 'ready' && list.nextCursor !== null && list.more === 'idle' && !list.isRefreshing;
  // 고르기 칸에는 [ 더 보기 ]를 둘 자리가 없어 끝까지 저절로 잇는다
  useEffect(() => {
    if (canReadOn) readMore();
  }, [canReadOn, readMore]);

  return {
    productions: list.status === 'ready' ? list.items : [],
    isReading: list.status === 'loading' || canReadOn || (list.status === 'ready' && list.more === 'loading'),
    /** 끝까지 읽었는데 공연이 없다 */
    isNone: list.status === 'ready' && list.nextCursor === null && list.items.length === 0,
    isPartial: list.status === 'ready' && list.more === 'failed',
    failure: list.status === 'failed' ? { error: list.error } : null,
    reload,
    readMore,
  };
}

/** 공연을 읽는 중·읽지 못함·일부만 읽음. 읽지 못했으면 그 자리에서 다시 읽는다 */
export function ProductionsReadState({ read }: { read: ReturnType<typeof useAllProductions> }) {
  return (
    <>
      {read.isReading ? <span className="hint">공연을 불러오는 중입니다</span> : null}
      {read.failure ? <ErrorCard title="공연을 불러오지 못했습니다" error={read.failure.error} onRetry={read.reload} fallback="잠시 뒤 다시 불러와 주세요." /> : null}
      {read.isPartial ? (
        <div className="row wrap" style={{ gap: 8 }}>
          <span className="t-sm tx-danger" role="alert">
            공연을 끝까지 불러오지 못했습니다
          </span>
          <button className="btn btn-outline btn-sm" type="button" onClick={read.readMore}>
            다시 불러오기
          </button>
        </div>
      ) : null}
    </>
  );
}
