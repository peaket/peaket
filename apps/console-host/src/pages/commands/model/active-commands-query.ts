// 적용 중이거나 진행 중인 명령(GET /v1/ops/commands?state=…)과 그 상세의 질의. 명령 사건이 올 때마다 다시 읽는다(docs/frontend.md §3.1.1).
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import { queryOptions, type QueryClient } from '@tanstack/react-query';
import { readOps } from '@/shared/api/ops-read';
import { ACTIVE_STATES } from './applied-commands';

const query = { state: [...ACTIVE_STATES], limit: 100 };

export const activeCommandsQuery = queryOptions({
  queryKey: apiKey('/v1/ops/commands', { query }),
  queryFn: ({ signal }) => readOps((ops) => ops.listOpsCommands(query, { signal })),
  ...FRESHNESS.decision,
});
export const activeCommandsChanged = (client: QueryClient): Promise<void> => client.invalidateQueries({ queryKey: activeCommandsQuery.queryKey });

/** 적용 중 줄에 적을 매개변수. 접수한 뒤 바뀌지 않으므로 한 번만 읽는다 */
export const commandParamsQuery = (commandId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/ops/commands/{commandId}', { params: { commandId } }),
    queryFn: ({ signal }) => readOps((ops) => ops.getOpsCommand(commandId, { signal })),
    ...FRESHNESS.decision,
    staleTime: Infinity,
  });
