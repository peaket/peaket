// 내 티켓의 서버 값. 굿즈 스토어의 보유자 확인과 결제 결과가 쓴다. 브라우저에서만 돌고 화면은 늦게 가져온다.
import { apiKey } from '@peaket/api-client/query/key';
import { FRESHNESS, lateSource, type LateSource } from '@peaket/api-client/query';
import { listTickets } from '@peaket/api-client/endpoints/tickets';
import type { Ticket } from '@peaket/api-client/model';
import { queryOptions } from '@tanstack/react-query';
import { readFan } from '@/shared/api';
import { webQueryClient } from '@/shared/api/query-client';

const HELD = { limit: 100 };
/** 지금 쓸 수 있는 티켓 */
const USABLE = new Set<string | undefined>(['ISSUED', 'ACTIVE', 'TRANSFER_PENDING']);

const heldTicketsQuery = queryOptions({
  queryKey: apiKey('/v1/tickets', { query: HELD }),
  queryFn: ({ signal }) => readFan(() => listTickets(HELD, { signal })),
  ...FRESHNESS.account,
});

/** 지금 쓸 수 있는 티켓을 가진 회차 ID(useLateQuery) */
export const lateHeldEventIds = (): LateSource<readonly string[]> =>
  lateSource(webQueryClient(), { ...heldTicketsQuery, select: ({ items }) => (items ?? []).flatMap(({ eventId, status }) => (eventId && USABLE.has(status) ? [eventId] : [])) });

/** 이보다 많은 쪽은 보지 않는다 [가정] */
const MAX_PAGES = 5;

/** 방금 예매한 회차의 쓸 수 있는 티켓(환불·무효 제외). 커서를 따라 끝까지 받는다(guidelines §3) */
const issuedTicketsQuery = (eventId: string) =>
  queryOptions({
    queryKey: [...apiKey('/v1/tickets'), 'of-event', eventId],
    queryFn: async ({ signal }) => {
      const found: Ticket[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const { items, nextCursor } = await readFan(() => listTickets(cursor ? { cursor } : {}, { signal }));
        found.push(...(items ?? []).filter((t) => t.eventId === eventId && t.status !== 'REFUNDED' && t.status !== 'VOIDED'));
        if (!nextCursor) break;
        cursor = nextCursor;
      }
      return found;
    },
    ...FRESHNESS.decision,
  });
export const lateIssuedTickets = (eventId: string): LateSource<readonly Ticket[]> => lateSource(webQueryClient(), issuedTicketsQuery(eventId));
