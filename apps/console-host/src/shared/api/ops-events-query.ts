// 관제가 지켜볼 회차 목록(GET /v1/ops/events, ADR-0650). 셸의 회차 칩, 회차 고르기 창, 회차 칸이 있는 화면이 같은 자료를 본다(docs/frontend.md §3.1.1).
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import { keepPreviousData, queryOptions } from '@tanstack/react-query';
import { readOps } from './ops-read';

const EVENTS = '/v1/ops/events';

/** 지금과 가까운 차례의 회차. 찾을 글이 비면 거르지 않는다 */
export function opsEventsQuery(text: string) {
  const q = text.trim();
  const query = q ? { q } : {};
  return queryOptions({
    queryKey: apiKey(EVENTS, { query }),
    queryFn: ({ signal }) => readOps((ops) => ops.listOpsEvents(query, { signal })),
    placeholderData: keepPreviousData,
    ...FRESHNESS.account,
  });
}

/** 회차 하나. 없는 회차이거나 판매 승인 전이면 null */
export function opsEventQuery(eventId: string) {
  const query = { q: eventId };
  return queryOptions({
    queryKey: apiKey(EVENTS, { query }),
    queryFn: ({ signal }) => readOps((ops) => ops.listOpsEvents(query, { signal })),
    select: (list) => list.items.find((e) => e.eventId === eventId) ?? null,
    ...FRESHNESS.account,
  });
}
