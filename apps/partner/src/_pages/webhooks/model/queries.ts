// 웹훅 주소와 발송 기록의 읽기(openapi listPartnerWebhooks·listPartnerWebhookDeliveries).
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import { queryOptions, type QueryClient } from '@tanstack/react-query';
import { listWebhookDeliveries, listWebhooks, type WebhookDelivery, type WebhookEndpoint } from '@/shared/api/partner-live';

/** 고치는 폼의 처음 값과 저장할 판이라 열 때마다 새로 읽고, 쓰던 주소를 덮지 않게 창 초점으로는 다시 묻지 않는다. 서명 비밀은 들어 있지 않다 */
export const webhooksQuery = queryOptions({
  queryKey: apiKey('/v1/partner/webhooks'),
  queryFn: ({ signal }) => listWebhooks(signal),
  ...FRESHNESS.decision,
});

/** 등록했다. 목록을 다시 받는 동안에도 방금 만든 주소를 고를 수 있게 먼저 넣는다(비밀 원문은 넣지 않는다) */
export function webhookCreated(client: QueryClient, created: WebhookEndpoint): void {
  client.setQueryData(webhooksQuery.queryKey, (old) => old && [...old, created]);
}

/** 주소·구독·상태·비밀을 바꿨다. 새 판을 다시 받는다 */
export function webhooksChanged(client: QueryClient): void {
  void client.invalidateQueries({ queryKey: webhooksQuery.queryKey });
}

/** 그 주소로 새로 보냈거나 다시 보냈다. 상태로 거른 기록도 모두 다시 받는다 */
export function deliveriesChanged(client: QueryClient, endpointId: string): void {
  void client.invalidateQueries({ queryKey: apiKey('/v1/partner/webhooks/{endpointId}/deliveries', { params: { endpointId } }) });
}

/** 방금 만든 발송의 결과를 기다리는 동안 다시 읽는 간격. 서버의 발송 작업은 5초마다 돈다 */
const RESULT_POLL_MS = 3_000;
/** 이보다 오래 '보내는 중'이면 기다려서 바뀔 일이 아니다 */
const RESULT_WAIT_MS = 60_000;

/** 한 주소의 발송 기록 최근 50건 */
export const deliveriesQuery = (endpointId: string, status: 'all' | WebhookDelivery['status']) => {
  const query = { ...(status === 'all' ? {} : { status: [status] }), limit: 50 };
  return queryOptions({
    queryKey: apiKey('/v1/partner/webhooks/{endpointId}/deliveries', { params: { endpointId }, query }),
    queryFn: ({ signal }) => listWebhookDeliveries(endpointId, query, signal),
    ...FRESHNESS.account,
    refetchInterval: ({ state }) => (state.data?.items.some((d) => d.status === 'PENDING' && Date.now() - Date.parse(d.createdAt) < RESULT_WAIT_MS) ? RESULT_POLL_MS : false),
  });
};
