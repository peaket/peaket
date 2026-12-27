// SCR-031 감사 화면의 읽기: 명령 원장과, 체크포인트 목록·최근 것들의 검증.
import { useEffect, useState } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import { opsApiAvailable } from '@/shared/api';
import { checkpointVerificationQuery, checkpointsQuery } from '@/shared/api/audit-checkpoints-query';
import { auditRowsOf, chainViewOf, type AuditRow, type RawAuditCommand, type RawCheckpoint } from './audit';
import { auditCommandsQuery } from './audit-queries';

/** 체인 배지를 정하려고 검증까지 읽는 최근 체크포인트의 수 */
const VERIFIED_CHECKPOINTS = 5;
const NO_ROWS: readonly AuditRow[] = [];
const NO_CHECKPOINTS: RawCheckpoint[] = [];

const itemsOf = (page: unknown): unknown[] => {
  const items = typeof page === 'object' && page !== null && 'items' in page ? page.items : null;
  return Array.isArray(items) ? items : [];
};
const rowsOf = (page: unknown): AuditRow[] => auditRowsOf(itemsOf(page) as RawAuditCommand[]);
const checkpointsOf = (page: unknown): RawCheckpoint[] => itemsOf(page) as RawCheckpoint[];

export function useAuditRead(eventId: string | null) {
  const commandsRead = useQuery({ ...auditCommandsQuery(eventId), enabled: opsApiAvailable(), select: rowsOf });
  const checkpointsRead = useQuery({ ...checkpointsQuery(20), enabled: opsApiAvailable(), select: checkpointsOf });
  const rows = commandsRead.data ?? NO_ROWS;
  const checkpoints = checkpointsRead.data ?? NO_CHECKPOINTS;
  const verifiedIds = checkpoints.slice(0, VERIFIED_CHECKPOINTS).flatMap(({ checkpointId: id }) => (typeof id === 'string' && id !== '' ? [id] : []));
  const verifications = useQueries({ queries: verifiedIds.map((id) => checkpointVerificationQuery(id)) });
  // 검증을 읽지 못하면 배지를 '대기'로 둔다(0으로 그리지 않는다)
  const verifiedById = Object.fromEntries(verifiedIds.map((id, i) => [id, verifications[i]?.data]));

  /** 기록을 새로 받은 시각. '최근 24시간'과 앵커 지연을 이것으로 센다 */
  const [readAtMs, setReadAtMs] = useState(() => Date.now());
  useEffect(() => setReadAtMs(Date.now()), [rows]);

  const reads = [commandsRead, checkpointsRead];
  const failure = commandsRead.error ?? checkpointsRead.error;
  const isLoading = reads.some((r) => r.isPending) || verifications.some((v) => v.isPending);
  return {
    rows,
    /** 거짓이면 아직 받지 못했다('0건'이 아니다) */
    hasRows: commandsRead.data !== undefined,
    isRowsPending: commandsRead.isPending,
    checkpoints,
    chain: chainViewOf(checkpoints, verifiedById, readAtMs),
    readAtMs,
    failure,
    isReady: !isLoading && failure === null,
    isRefreshing: reads.some((r) => r.isFetching),
    reload: () => Promise.all([...reads, ...verifications].map((r) => r.refetch())),
  };
}
