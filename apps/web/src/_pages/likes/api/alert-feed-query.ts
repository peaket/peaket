// 알림 신청 탭의 질의(F-05-8): 신청 목록(GET /v1/subscriptions)과 그 회차들의 공개 요약(GET /v1/events/{eventId})을 함께 읽어 카드로 만든다.
// 요약은 회차마다의 질의라 다른 화면이 받은 것을 나눠 쓴다. 카드는 낙관적 갱신이 다루는 모양(model/alerts.ts alertUpdate)이라 그대로 캐시에 둔다.
import { apiKey } from '@peaket/api-client/query/key';
import { FRESHNESS } from '@peaket/api-client/query';
import { listSubscriptions } from '@peaket/api-client/endpoints/identity';
import { queryOptions, type QueryClient } from '@tanstack/react-query';
import { publicEventQuery } from '@/shared/api/public-event';
import { readFan } from '@/shared/api';
import { alertCards, eventInfoOf, type AlertEventInfo, type AlertStateRow } from '../model/alerts';

const PAGE_SIZE = 100;
/** 계정마다 살아 있는 신청은 200건 [가정]이라 두 쪽이면 끝난다. 그 몇 배에서 멈춘다 */
const MAX_PAGES = 10;
/** 한 번에 묻는 회차 요약 수 */
const EVENTS_AT_ONCE = 8;

async function readRows(signal: AbortSignal): Promise<AlertStateRow[]> {
  const rows: AlertStateRow[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const { items, nextCursor } = await readFan(() => listSubscriptions({ limit: PAGE_SIZE, ...(cursor ? { cursor } : {}) }, { signal }));
    rows.push(...(items ?? []));
    // 커서가 되풀이되면 거기서 멈춘다
    if (!nextCursor || seen.has(nextCursor)) break;
    seen.add(nextCursor);
    cursor = nextCursor;
  }
  return rows;
}

/** 못 읽은 회차(판매 중지·지난 회차)는 비워 두고 신청 카드는 그대로 보인다 */
async function readEvents(client: QueryClient, eventIds: readonly string[]): Promise<Map<string, AlertEventInfo>> {
  const events = new Map<string, AlertEventInfo>();
  for (let i = 0; i < eventIds.length; i += EVENTS_AT_ONCE) {
    await Promise.all(
      eventIds.slice(i, i + EVENTS_AT_ONCE).map(async (eventId) => {
        const info = eventInfoOf(await client.fetchQuery(publicEventQuery(eventId)).catch(() => null));
        if (info) events.set(eventId.toLowerCase(), info);
      }),
    );
  }
  return events;
}

export const alertFeedQuery = queryOptions({
  queryKey: [...apiKey('/v1/subscriptions', { query: { limit: PAGE_SIZE } }), 'cards'],
  queryFn: async ({ client, signal }) => {
    const rows = await readRows(signal);
    const eventIds = [...new Set(rows.flatMap(({ eventId }) => (eventId ? [eventId] : [])))];
    return alertCards(rows, await readEvents(client, eventIds));
  },
  // 끊긴 동안 실패한 화면은 연결되면 다시 읽는다
  ...FRESHNESS.account,
  refetchOnWindowFocus: false,
});
