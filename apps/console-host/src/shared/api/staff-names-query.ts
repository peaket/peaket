// 운영자·CS 계정의 이름(GET /v1/ops/admin-accounts?group=OPS). 요청자·승인자·판정자처럼 서버가 계정 ID만 주는 곳에서 이름으로 바꿔 보인다.
// 이 목록은 operator·commander만 읽는다. 다른 역할에는 부르지 않는다(403).
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import { queryOptions } from '@tanstack/react-query';
import { readOps } from './ops-read';

const query = { group: 'OPS', limit: 100 } as const;

export const staffNamesQuery = queryOptions({
  queryKey: apiKey('/v1/ops/admin-accounts', { query }),
  queryFn: ({ signal }) => readOps((ops) => ops.listOpsAdminAccounts(query, { signal })),
  select: (page) => new Map((page.items ?? []).map((a) => [a.adminAccountId, a.displayName ?? ''] as const)),
  ...FRESHNESS.account,
});
