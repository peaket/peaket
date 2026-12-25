// 명령 3·11 사후 검토 보고서의 질의(F-03-7, docs/frontend.md §3.1.1). 제출과 검토를 이 값으로 정하므로 열 때마다 새로 묻는다.
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import { queryOptions } from '@tanstack/react-query';
import { readOps } from '@/shared/api/ops-read';
import type { RawPostReview } from './post-review';

export const postReviewQuery = (commandId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/ops/commands/{commandId}/post-review', { params: { commandId } }),
    queryFn: ({ signal }) => readOps(async (ops) => ({ data: (await ops.getOpsCommandPostReview(commandId, { signal })).data as unknown as RawPostReview })),
    ...FRESHNESS.decision,
  });
