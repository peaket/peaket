// SCR-031 감사 화면이 읽는 명령 원장의 질의(docs/frontend.md §3.1.1). 방금 낸 명령이 빠져 보이지 않게 열 때마다 새로 묻는다. 체크포인트는 shared/api/audit-checkpoints-query.ts다.
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query';
import { cursorParam, nextCursorOf, readOps } from '@/shared/api/ops-read';
import { auditRowsOf, type AuditRow, type RawAuditCommand } from './audit';

/** 이어 받은 쪽들을 한 목록으로. 쪽 사이에 새 명령이 끼어 같은 줄이 두 번 와도 한 번만 보인다 */
function rowsOf(pages: readonly { items?: readonly unknown[] }[]): AuditRow[] {
  const byId = new Map<string, AuditRow>();
  for (const row of auditRowsOf(pages.flatMap((p) => p.items ?? []) as RawAuditCommand[])) if (!byId.has(row.commandId)) byId.set(row.commandId, row);
  return [...byId.values()];
}

export function auditCommandsQuery(eventId: string | null) {
  const query = { limit: 100, ...(eventId ? { eventId } : {}) };
  return infiniteQueryOptions({
    queryKey: [...apiKey('/v1/ops/commands', { query }), 'pages'],
    queryFn: ({ pageParam, signal }) => readOps((ops) => ops.listOpsCommands({ ...query, ...cursorParam(pageParam) }, { signal })),
    initialPageParam: null as string | null,
    getNextPageParam: nextCursorOf,
    select: ({ pages }) => rowsOf(pages),
    ...FRESHNESS.decision,
  });
}

export const auditCommandQuery = (commandId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/ops/commands/{commandId}', { params: { commandId } }),
    queryFn: ({ signal }) => readOps((ops) => ops.getOpsCommand(commandId, { signal })),
    ...FRESHNESS.decision,
  });
