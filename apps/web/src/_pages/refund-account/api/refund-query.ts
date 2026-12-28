// 환급 계좌 화면의 읽기: 취소 상세(openapi getCancellation)와 그 회차의 이름. 돈이 걸려 있어 화면을 열 때마다 새로 묻는다.
import { apiKey } from '@peaket/api-client/query/key';
import { FRESHNESS } from '@peaket/api-client/query';
import { getCancellation } from '@peaket/api-client/endpoints/tickets';
import { getShopOrder } from '@peaket/api-client/endpoints/shop';
import { queryOptions, type QueryClient } from '@tanstack/react-query';
import { publicEventQuery } from '@/shared/api/public-event';
import { readFan } from '@/shared/api';
import { cancellationViewOf, goodsRefundViewOf, type CancellationView } from '../model/live';

/** 답이 화면이 아는 모양이 아니다 */
export class UnreadableCancellation extends Error {}

/** goodsOrderId가 있으면 굿즈 주문의 환급이다 */
export const refundQuery = (cancellationId: string, goodsOrderId?: string) =>
  queryOptions({
    queryKey: [...apiKey('/v1/cancellations/{cancellationId}', { params: { cancellationId } }), 'account', goodsOrderId ?? 'ticket'],
    queryFn: async ({ client, signal }): Promise<{ view: CancellationView; eventTitle: string }> => {
      if (goodsOrderId !== undefined) {
        const order = await readFan(() => getShopOrder(goodsOrderId, { signal }));
        const goods = goodsRefundViewOf(order, cancellationId);
        if (!goods) throw new UnreadableCancellation();
        return { view: goods, eventTitle: order.items?.[0]?.name ?? '굿즈 주문' };
      }
      const view = cancellationViewOf(await readFan(() => getCancellation(cancellationId, { signal })));
      if (!view) throw new UnreadableCancellation();
      // 회차 이름은 없어도 환급 계좌 입력은 계속한다
      const event = view.eventId ? await client.fetchQuery(publicEventQuery(view.eventId)).catch(() => null) : null;
      return { view, eventTitle: event?.title ?? '' };
    },
    ...FRESHNESS.decision,
  });

/** 계좌를 보냈다. view는 서버의 답이다 */
export const refundAnswered = (client: QueryClient, cancellationId: string, view: CancellationView): void =>
  void client.setQueryData(refundQuery(cancellationId).queryKey, (old) => old && { ...old, view });
