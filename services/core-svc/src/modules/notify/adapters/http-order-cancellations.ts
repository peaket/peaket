// purchase-svc `GET /internal/v1/orders/{orderId}/cancellations` 클라이언트(파트너 웹훅 order.cancelled, ADR-0564).
// 실패·모양 오류는 던져 소비자가 다시 하거나 보류하게 한다. 없는 주문(404)은 빈 목록이다.
import type { ExternalHttpClient } from '@peaket/platform';
import { z } from 'zod';
import type { OrderCancellationReader, OrderCancellationView } from '../domain/ports.js';

const TIMEOUT_MS = 300;
const Body = z.object({
  items: z.array(
    z.object({
      cancellationId: z.uuid(),
      refundAmount: z.number().int().nonnegative(),
      cause: z.enum(['FAN', 'EVENT_CANCELLATION', 'EVENT_POSTPONEMENT', 'OPERATOR']),
      cancelledAt: z.iso.datetime({ offset: true }),
    }),
  ),
});

export class HttpOrderCancellations implements OrderCancellationReader {
  constructor(
    private readonly client: Pick<ExternalHttpClient, 'request'>,
    private readonly internalToken?: string,
  ) {}

  async cancellations(orderId: string): Promise<readonly OrderCancellationView[]> {
    const res = await this.client.request({
      method: 'GET',
      path: '/internal/v1/orders/{orderId}/cancellations',
      params: { orderId },
      headers: this.internalToken ? { 'x-peaket-internal-token': this.internalToken } : {},
      timeoutCapMs: TIMEOUT_MS,
    });
    if (res.status === 404) {
      await res.text().catch(() => undefined);
      return [];
    }
    if (!res.ok) throw new Error(`purchase-svc 주문 취소 조회 ${res.status}`);
    return Body.parse(await res.json()).items;
  }
}
