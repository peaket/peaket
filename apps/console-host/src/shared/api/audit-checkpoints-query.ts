// 감사 체크포인트(GET /v1/ops/audit-checkpoints)와 그 검증. 감사 화면과 운영 명령의 감사 탭이 같은 자료를 본다(docs/frontend.md §3.1.1).
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import { queryOptions, type QueryClient } from '@tanstack/react-query';
import { readOps } from './ops-read';

const CHECKPOINTS = '/v1/ops/audit-checkpoints';

export const checkpointsQuery = (limit: number) =>
  queryOptions({
    queryKey: apiKey(CHECKPOINTS, { query: { limit } }),
    queryFn: ({ signal }) => readOps((ops) => ops.listOpsAuditCheckpoints({ limit }, { signal })),
    ...FRESHNESS.account,
  });

/** 서버가 체크포인트의 루트와 앞 고리를 다시 셈한 결과 */
export const checkpointVerificationQuery = (checkpointId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/ops/audit-checkpoints/{checkpointId}/verification', { params: { checkpointId } }),
    queryFn: ({ signal }) => readOps((ops) => ops.getOpsAuditCheckpointVerification(checkpointId, { signal })),
    ...FRESHNESS.account,
  });

/** 체크포인트를 만들었거나, 명령이 끝나 감사 체인이 늘었다. 보고 있는 화면만 다시 읽는다 */
export const checkpointsChanged = (client: QueryClient): Promise<void> => client.invalidateQueries({ queryKey: apiKey(CHECKPOINTS) });
