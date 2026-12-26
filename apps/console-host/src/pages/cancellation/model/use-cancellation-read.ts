// SCR-047 회차 취소의 읽기: 고른 요청의 상세, 고르지 않았거나 없는 요청이면 진행 중인 요청 목록.
import { useQuery } from '@tanstack/react-query';
import { activeCancellationsQuery, cancellationQuery } from './cancellation-queries';
import { errorOf } from './live';

export interface RequestRow {
  requestId: string;
  title: string;
  status: string;
  requestedAt: string;
}

const readRows = (raw: unknown): RequestRow[] => {
  if (typeof raw !== 'object' || raw === null) return [];
  const items = (raw as { items?: unknown }).items;
  if (!Array.isArray(items)) return [];
  const rows: RequestRow[] = [];
  for (const item of items) {
    if (typeof item !== 'object' || item === null) continue;
    const v = item as Record<string, unknown>;
    if (typeof v.requestId !== 'string' || !v.requestId) continue;
    rows.push({
      requestId: v.requestId,
      title: typeof v.title === 'string' ? v.title : v.requestId,
      status: typeof v.status === 'string' ? v.status : 'UNKNOWN',
      requestedAt: typeof v.requestedAt === 'string' ? v.requestedAt : '',
    });
  }
  return rows;
};

export function useCancellationRead(requestId: string, canRead: boolean) {
  const detailRead = useQuery({ ...cancellationQuery(requestId), enabled: canRead && requestId !== '' });
  const detail = detailRead.data ?? null;
  const detailError = detailRead.isLoadingError ? errorOf(detailRead.error as never) : null;
  // 요청 ID가 없거나 없는 요청이면 목록에서 고른다
  const isPicking = requestId === '' || detailError?.kind === 'not-found';
  const listRead = useQuery({ ...activeCancellationsQuery, enabled: canRead && isPicking, select: readRows });
  const listError = listRead.isLoadingError ? errorOf(listRead.error as never) : null;
  const current = isPicking ? listRead : detailRead;
  return {
    detail,
    /** 다시 읽지 못한 상태로는 아무것도 확정하지 않는다: 모르는 상태로 두면 판정·반려·확정이 모두 막힌다 */
    status: detailRead.isRefetchError ? 'UNKNOWN' : (detail?.status ?? 'UNKNOWN'),
    isPicking,
    rows: listRead.data,
    loadError: isPicking ? listError : detailError,
    isPending: current.isPending,
    isFetching: current.isFetching,
    refetchList: listRead.refetch,
    refetchDetail: detailRead.refetch,
  };
}

export type CancellationRead = ReturnType<typeof useCancellationRead>;
