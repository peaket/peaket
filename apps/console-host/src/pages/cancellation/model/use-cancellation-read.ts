// SCR-047 회차 취소의 읽기: 상태별 요청 목록과 고른 요청의 상세.
import { useQuery } from '@tanstack/react-query';
import { cancellationQuery, cancellationsQuery, type RequestTab } from './cancellation-queries';
import { errorOf, requestRowsOf } from './live';

export interface CancellationReadInput {
  requestId: string;
  tab: RequestTab;
  canRead: boolean;
  /** 데스크톱은 상세 옆에 목록을 늘 둔다. 좁은 화면은 요청을 고르기 전에만 보인다 */
  isListBeside: boolean;
}

export function useCancellationRead({ requestId, tab, canRead, isListBeside }: CancellationReadInput) {
  const detailRead = useQuery({ ...cancellationQuery(requestId), enabled: canRead && requestId !== '' });
  const detail = detailRead.data ?? null;
  const detailError = detailRead.isLoadingError ? errorOf(detailRead.error as never) : null;
  const isMissing = detailError?.kind === 'not-found';
  /** 볼 요청이 없어 목록에서 골라야 하는가 */
  const isPicking = requestId === '' || isMissing;
  const isListShown = isListBeside || isPicking;
  const listRead = useQuery({ ...cancellationsQuery(tab), enabled: canRead && isListShown, select: requestRowsOf });
  return {
    detail,
    detailError,
    isMissing,
    isPicking,
    isListShown,
    /** 다시 읽지 못한 상태로는 아무것도 확정하지 않는다: 모르는 상태로 두면 판정·반려·확정이 모두 막힌다 */
    status: detailRead.isRefetchError ? 'UNKNOWN' : (detail?.status ?? 'UNKNOWN'),
    isDetailLoading: detailRead.isLoading,
    rows: listRead.data,
    isListLoading: listRead.isLoading,
    listError: listRead.isLoadingError ? errorOf(listRead.error as never) : null,
    isFetching: detailRead.isFetching || listRead.isFetching,
    refetchList: listRead.refetch,
    refetchDetail: detailRead.refetch,
  };
}

export type CancellationRead = ReturnType<typeof useCancellationRead>;
