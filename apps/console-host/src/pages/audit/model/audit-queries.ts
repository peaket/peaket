// SCR-031 감사 화면이 읽는 명령 원장의 질의(docs/frontend.md §3.1.1). 방금 낸 명령이 빠져 보이지 않게 열 때마다 새로 묻는다. 체크포인트는 shared/api/audit-checkpoints-query.ts다.
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import { queryOptions } from '@tanstack/react-query';
import { readOps } from '@/shared/api/ops-read';

export function auditCommandsQuery(eventId: string | null) {
  const query = { limit: 100, ...(eventId ? { eventId } : {}) };
  return queryOptions({
    queryKey: apiKey('/v1/ops/commands', { query }),
    queryFn: ({ signal }) => readOps((ops) => ops.listOpsCommands(query, { signal })),
    ...FRESHNESS.decision,
  });
}

export const auditCommandQuery = (commandId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/ops/commands/{commandId}', { params: { commandId } }),
    queryFn: ({ signal }) => readOps((ops) => ops.getOpsCommand(commandId, { signal })),
    ...FRESHNESS.decision,
  });
