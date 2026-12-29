// SCR-068 파트너 긴급 공지 이력, 홈 구성, 홈에 실을 수 있는 공연의 질의(docs/frontend.md §3.1.1). 공지 템플릿은 shared/api/notice-templates-query.ts다.
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import type { OpsSaleReviewItem } from '@peaket/api-client/model';
import { queryOptions } from '@tanstack/react-query';
import { cursorParam, nextCursorOf, readOps } from '@/shared/api/ops-read';
import type { ApprovedProduction } from './home-layout';

export const partnerNoticesQuery = queryOptions({
  queryKey: apiKey('/v1/ops/partner-notices', { query: { limit: 100 } }),
  queryFn: ({ signal }) => readOps((ops) => ops.listOpsPartnerNotices({ limit: 100 }, { signal })),
  ...FRESHNESS.account,
});

const SHOWN_LOBBY = { type: 'LOBBY_BANNER' as const, state: ['DISPATCHED' as const, 'ACKED' as const], limit: 50 };

/** 걸려 있는 '대기실 공지' 명령. 되돌리면 이 목록에서 빠진다 */
export const lobbyNoticesQuery = queryOptions({
  queryKey: apiKey('/v1/ops/commands', { query: SHOWN_LOBBY }),
  queryFn: ({ signal }) => readOps((ops) => ops.listOpsCommands(SHOWN_LOBBY, { signal })),
  ...FRESHNESS.decision,
});

/** 그 명령이 띄운 문구의 템플릿 ID. 목록에는 매개변수가 없어 상세에서 읽는다 */
export const lobbyNoticeDetailQuery = (commandId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/ops/commands/{commandId}', { params: { commandId } }),
    queryFn: ({ signal }) => readOps((ops) => ops.getOpsCommand(commandId, { signal })),
    select: ({ params }) => (params as { templateId?: string } | undefined)?.templateId,
    ...FRESHNESS.decision,
  });

/** 게시가 이 값의 판(If-Match)으로 나가고 화면이 이 값을 고쳐 쓰므로, 탭을 열 때마다 새로 묻고 저절로 다시 묻지 않는다 */
export const homeLayoutQuery = queryOptions({
  queryKey: apiKey('/v1/ops/home-layout'),
  queryFn: ({ signal }) => readOps((ops) => ops.getOpsHomeLayout({ signal })),
  ...FRESHNESS.decision,
});

const APPROVED = { status: ['APPROVED'] as 'APPROVED'[], limit: 100 };

/** 판매 승인된 공연 전부. 일부만 알면 나머지를 '승인된 공연이 아님'으로 잘못 막으므로 끝까지 읽는다 */
export const approvedProductionsQuery = queryOptions({
  queryKey: [...apiKey('/v1/ops/sale-reviews', { query: APPROVED }), 'all'],
  queryFn: ({ signal }) =>
    readOps(async (ops) => {
      const items: OpsSaleReviewItem[] = [];
      let cursor: string | null = null;
      do {
        const { data } = await ops.listOpsSaleReviews({ ...APPROVED, ...cursorParam(cursor) }, { signal });
        items.push(...data.items);
        cursor = nextCursorOf(data, undefined, cursor);
      } while (cursor);
      return { data: items };
    }),
  select: (items): ApprovedProduction[] => items.flatMap((i) => (i.productionId ? [{ productionId: i.productionId, title: i.title ?? '이름 없는 공연', promoterName: i.promoterName ?? '' }] : [])),
  ...FRESHNESS.decision,
});
