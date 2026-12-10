// ops-svc → core-svc 굿즈 주문 내부 HTTP(F-06-5, ADR-0396 결정 6).
// 계정 묶음의 굿즈 주문 목록과 주문번호→계정 찾기를 읽는다. 응답에는 이름·전화·주소가 없다.
import type { ExternalHttpClient } from '@peaket/platform';
import { encodeCursor, type FanOrder, type FanPage } from '../domain/fan-lookup.js';
import type { PageQuery } from '../domain/ports.js';

const TIMEOUT_MS = 3_000;

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const nstr = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

interface Item {
  orderId: string;
  orderNumber: string;
  fulfillment: string;
  status: string;
  amount: number;
  orderedAt: string;
  itemCount: number;
  title: string;
}

/** 굿즈 주문 원천. ops의 CompositeFanAccountSource·CompositeFanOrderSource가 purchase와 함께 쓴다 */
export interface MerchFanOrders {
  accountOf(orderNumber: string): Promise<string | undefined>;
  page(accountIds: readonly string[], q: PageQuery): Promise<FanPage<FanOrder>>;
}

export class HttpCoreFanOrders implements MerchFanOrders {
  constructor(
    private readonly client: Pick<ExternalHttpClient, 'request'>,
    private readonly internalToken?: string,
  ) {}

  #headers(): Record<string, string> {
    return {
      ...(this.internalToken ? { 'x-peaket-internal-token': this.internalToken } : {}),
      'content-type': 'application/json',
    };
  }

  async accountOf(orderNumber: string): Promise<string | undefined> {
    const res = await this.client.request({
      method: 'GET',
      path: '/internal/v1/fans/by-number/{orderNumber}',
      params: { orderNumber },
      headers: this.#headers(),
      timeoutCapMs: TIMEOUT_MS,
    });
    if (res.status === 404) return undefined;
    if (!res.ok) throw new Error(`core-svc merch order ${res.status}`);
    const body = (await res.json().catch(() => undefined)) as { accountId?: unknown } | undefined;
    return typeof body?.accountId === 'string' && body.accountId !== '' ? body.accountId : undefined;
  }

  async page(accountIds: readonly string[], q: PageQuery): Promise<FanPage<FanOrder>> {
    const res = await this.client.request({
      method: 'GET',
      path: '/internal/v1/fans/orders',
      query: {
        accountIds: accountIds.join(','),
        limit: q.limit,
        ...(q.after !== null ? { cursor: q.after } : {}),
      },
      headers: this.#headers(),
      timeoutCapMs: TIMEOUT_MS,
    });
    if (!res.ok) throw new Error(`core-svc merch orders ${res.status}`);
    const body = (await res.json().catch(() => undefined)) as { items?: unknown; nextCursor?: unknown } | undefined;
    const items = Array.isArray(body?.items) ? body.items : [];
    const rows: Item[] = items.flatMap((raw) => {
      const v = (raw ?? {}) as Record<string, unknown>;
      if (typeof v.orderId !== 'string' || typeof v.orderNumber !== 'string') return [];
      return [
        {
          orderId: v.orderId,
          orderNumber: v.orderNumber,
          fulfillment: str(v.fulfillment),
          status: str(v.status),
          amount: num(v.amount),
          orderedAt: str(v.orderedAt),
          itemCount: num(v.itemCount),
          title: str(v.title),
        },
      ];
    });
    return {
      items: rows.map((r) => ({
        orderId: r.orderId,
        orderNo: r.orderNumber,
        reservationNo: null,
        kind: 'MERCH',
        eventId: null,
        title: r.title === '' ? '굿즈 주문' : r.title,
        status: r.status,
        amount: r.amount,
        orderedAt: r.orderedAt,
        buyerNameMasked: null,
        buyerPhoneMasked: null,
      })),
      nextCursor: typeof body?.nextCursor === 'string' && body.nextCursor !== '' ? encodeCursor(body.nextCursor) : null,
    };
  }
}
