// SCR-031 감사 화면의 읽기: 명령 원장과, 공개 체크포인트 목록·최근 것들의 검증.
import { useInfiniteQuery, useQueries, useQuery } from '@tanstack/react-query';
import { opsApiAvailable } from '@/shared/api';
import { checkpointVerificationQuery, checkpointsQuery } from '@/shared/api/audit-checkpoints-query';
import { chainViewOf, publicCheckpointsOf, type AuditRow, type ChainCheck, type RawCheckpoint } from './audit';
import { auditCommandsQuery } from './audit-queries';

/** 체인 배지를 정하려고 검증까지 읽는 최근 체크포인트의 수 */
const VERIFIED_CHECKPOINTS = 5;
const NO_ROWS: readonly AuditRow[] = [];
const NO_CHECKPOINTS: RawCheckpoint[] = [];

const checkpointsOf = (page: { items?: readonly unknown[] }): RawCheckpoint[] => publicCheckpointsOf((page.items ?? []) as RawCheckpoint[]);

function checkOf(answer: unknown): ChainCheck {
  const valid = typeof answer === 'object' && answer !== null ? (answer as { valid?: unknown }).valid : undefined;
  if (valid === true) return 'valid';
  return valid === false ? 'broken' : 'unknown';
}

export function useAuditRead(eventId: string | null) {
  const commandsRead = useInfiniteQuery({ ...auditCommandsQuery(eventId), enabled: opsApiAvailable() });
  const checkpointsRead = useQuery({ ...checkpointsQuery({ limit: 100, publicOnly: true }), enabled: opsApiAvailable(), select: checkpointsOf });
  const rows = commandsRead.data ?? NO_ROWS;
  const checkpoints = checkpointsRead.data ?? NO_CHECKPOINTS;
  const verifiedIds = checkpoints.slice(0, VERIFIED_CHECKPOINTS).flatMap(({ checkpointId: id }) => (typeof id === 'string' && id !== '' ? [id] : []));
  const verifications = useQueries({ queries: verifiedIds.map((id) => checkpointVerificationQuery(id)) });

  /** 마지막으로 받은 시각. '최근 24시간'과 앵커 지연을 이것으로 센다. 받은 내용이 앞과 같아도 바뀐다 */
  const readAtMs = Math.max(commandsRead.dataUpdatedAt, checkpointsRead.dataUpdatedAt) || Date.now();
  const isChecking = checkpointsRead.isPending || verifications.some((v) => v.isPending);

  return {
    rows,
    /** 거짓이면 아직 받지 못했다('0건'이 아니다) */
    hasRows: commandsRead.data !== undefined,
    isRowsPending: commandsRead.isPending,
    hasMore: commandsRead.hasNextPage,
    isLoadingMore: commandsRead.isFetchingNextPage,
    isMoreFailed: commandsRead.isFetchNextPageError,
    loadMore: () => void commandsRead.fetchNextPage(),
    checkpoints,
    /** 체크포인트를 받지 못했거나 검증하는 중이면 null('기록 없음'이 아니다) */
    chain: checkpointsRead.data === undefined || isChecking ? null : chainViewOf(checkpoints, verifications.map((v) => checkOf(v.data)), readAtMs),
    isChecking,
    isChainUnreadable: checkpointsRead.isLoadingError,
    readAtMs,
    /** 다음 쪽만 실패했으면 받은 목록은 멀쩡하다(isMoreFailed가 알린다) */
    failure: commandsRead.isFetchNextPageError ? null : commandsRead.error,
    isRefreshing: commandsRead.isFetching || checkpointsRead.isFetching,
    reload: () => Promise.all([commandsRead, checkpointsRead, ...verifications].map((r) => r.refetch())),
  };
}
