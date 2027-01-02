// 내 예매·상품 주문의 서버 값. 주문 내역(SCR-055)과 문의하기의 관련 주문이 같은 두 목록을 나눠 쓴다. 브라우저에서만 돌고 화면은 늦게 가져온다.
import { apiKey } from '@peaket/api-client/query/key';
import { FRESHNESS, lateSource, type LateSource } from '@peaket/api-client/query';
import { getOrder, listOrders } from '@peaket/api-client/endpoints/orders';
import { getShopOrder, listShopOrders } from '@peaket/api-client/endpoints/shop';
import type { OrderSummary, ShopOrderSummary } from '@peaket/api-client/model';
import { queryOptions, useQueries, type UseQueryResult } from '@tanstack/react-query';
import { readFan } from '@/shared/api';
import { webQueryClient } from '@/shared/api/query-client';
import { orderFoundOf, type OrderFound } from './found';

const LIST = { limit: 100 };

const ticketOrdersQuery = queryOptions({
  queryKey: apiKey('/v1/orders', { query: LIST }),
  queryFn: ({ signal }) => readFan(() => listOrders(LIST, { signal })),
  select: ({ items }): readonly OrderSummary[] => items ?? [],
  ...FRESHNESS.account,
});

const goodsOrdersQuery = queryOptions({
  queryKey: apiKey('/v1/shop/orders', { query: LIST }),
  queryFn: ({ signal }) => readFan(() => listShopOrders(LIST, { signal })),
  select: ({ items }): readonly ShopOrderSummary[] => items ?? [],
  ...FRESHNESS.account,
});

export interface MyOrders {
  /** 둘 가운데 하나라도 아직 답이 없다 */
  isPending: boolean;
  /** 못 받았으면 undefined다. 한쪽을 못 받아도 다른 쪽은 보인다 */
  ticket: readonly OrderSummary[] | undefined;
  goods: readonly ShopOrderSummary[] | undefined;
  /** 둘 다 못 받았을 때의 까닭 */
  error: Error | null;
  retry: () => void;
}

function joined([ticket, goods]: [UseQueryResult<readonly OrderSummary[]>, UseQueryResult<readonly ShopOrderSummary[]>]): MyOrders {
  const isUnread = !ticket.data && !goods.data;
  return {
    isPending: ticket.isPending || goods.isPending || (isUnread && (ticket.isFetching || goods.isFetching)),
    ticket: ticket.data,
    goods: goods.data,
    error: isUnread ? ticket.error : null,
    retry: () => {
      void ticket.refetch();
      void goods.refetch();
    },
  };
}

/** 티켓 목록(purchase-svc)과 굿즈 목록(core-svc)은 한 커서로 묶이지 않아 따로 받는다(openapi) */
export const useMyOrders = (): MyOrders => useQueries({ queries: [ticketOrdersQuery, goodsOrdersQuery], combine: joined });

/**
 * 주문 하나. 주소의 ID만으로는 티켓 주문인지 굿즈 주문인지 몰라 두 경로를 함께 묻는다.
 * 배송지·계좌가 들어 있고 환불로 바뀌므로 화면을 떠나면 버리고 열 때마다 새로 묻는다
 */
export const orderQuery = (orderId: string) =>
  queryOptions({
    queryKey: [...apiKey('/v1/orders/{orderId}', { params: { orderId } }), 'ticket-or-goods'],
    queryFn: async ({ signal }): Promise<OrderFound> => {
      const [ticket, goods] = await Promise.allSettled([readFan(() => getOrder(orderId, { signal })), readFan(() => getShopOrder(orderId, { signal }))]);
      return orderFoundOf(ticket, goods);
    },
    staleTime: 0,
    gcTime: 0,
  });

/** 방금 결제한 예매의 예매번호(useLateQuery). 결제 상태 응답에는 번호가 없다 */
export const lateBookingNumber = (orderId: string): LateSource<string | undefined> =>
  lateSource(webQueryClient(), {
    queryKey: [...apiKey('/v1/orders/{orderId}', { params: { orderId } }), 'booking-number'],
    queryFn: ({ signal }) => readFan(() => getOrder(orderId, { signal })),
    select: ({ bookingNumber }) => bookingNumber,
    ...FRESHNESS.account,
  });
