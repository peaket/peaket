// SCR-068 파트너 긴급 공지 이력과 홈 구성의 질의(docs/frontend.md §3.1.1). 공지 템플릿은 shared/api/notice-templates-query.ts다.
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import { queryOptions } from '@tanstack/react-query';
import { readOps } from '@/shared/api/ops-read';

export const partnerNoticesQuery = queryOptions({
  queryKey: apiKey('/v1/ops/partner-notices', { query: { limit: 100 } }),
  queryFn: ({ signal }) => readOps((ops) => ops.listOpsPartnerNotices({ limit: 100 }, { signal })),
  ...FRESHNESS.account,
});

/** 게시가 이 값의 판(If-Match)으로 나가고 화면이 이 값을 고쳐 쓰므로, 탭을 열 때마다 새로 묻고 저절로 다시 묻지 않는다 */
export const homeLayoutQuery = queryOptions({
  queryKey: apiKey('/v1/ops/home-layout'),
  queryFn: ({ signal }) => readOps((ops) => ops.getOpsHomeLayout({ signal })),
  ...FRESHNESS.decision,
});
