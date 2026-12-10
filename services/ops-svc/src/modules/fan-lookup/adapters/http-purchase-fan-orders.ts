// ops-svc → purchase-svc 팬 주문 내부 HTTP(F-06-5, SCR-066). 계정 묶음의 주문 목록과 주문 예매자 원문을 읽는다.
// 목록은 purchase가 이미 가린 예매자 값을 주고, 원문은 orders/unmask 한 경로에서만 온다(내부 토큰).
import type { ExternalHttpClient } from '@peaket/platform';
import { encodeCursor, type FanOrder, type FanPage } from '../domain/fan-lookup.js';
import type { PageQuery } from '../domain/ports.js';
import type { EventTitles } from './http-event-titles.js';

const TIMEOUT_MS = 3_000;

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const nstr = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

interface Item {
  orderId: string;
  orderNo: string;
  reservationNo: string | null;
  kind: 'TICKET' | 'MERCH';
  eventId: string | null;
  status: string;
  amount: number;
  orderedAt: string;
  buyerNameMasked: string | null;
  buyerPhoneMasked: string | null;
}

export interface PurchaseFanOrders {
  accountOf(orderRef: string): Promise<string | undefined>;
  page(accountIds: readonly string[], q: PageQuery): Promise<FanPage<FanOrder>>;
  unmaskOrder(accountIds: readonly string[], orderId: string): Promise<{ name: string | null; phone: string | null } | undefined>;
}

export class HttpPurchaseFanOrders implements PurchaseFanOrders {
  constructor(
    private readonly client: Pick<ExternalHttpClient, 'request'>,
    private readonly titles: EventTitles,
    private readonly internalToken?: string,
  ) {}

  #headers(): Record<string, string> {
    return {
      ...(this.internalToken ? { 'x-peaket-internal-token': this.internalToken } : {}),
      'content-type': 'application/json',
    };
  }

  async accountOf(orderRef: string): Promise<string | undefined> {
    const res = await this.client.request({
      method: 'GET',
      path: '/internal/v1/fans/by-number/{ref}',
      params: { ref: orderRef },
      headers: this.#headers(),
      timeoutCapMs: TIMEOUT_MS,
    });
    if (res.status === 404) return undefined;
    if (!res.ok) throw new Error(`purchase-svc fan order ${res.status}`);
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
    if (!res.ok) throw new Error(`purchase-svc fan orders ${res.status}`);
    const body = (await res.json().catch(() => undefined)) as { items?: unknown; nextCursor?: unknown } | undefined;
    const items = Array.isArray(body?.items) ? body.items : [];
    const rows: Item[] = items.flatMap((raw) => {
      const v = (raw ?? {}) as Record<string, unknown>;
      if (typeof v.orderId !== 'string') return [];
      const kind = v.kind === 'MERCH' ? 'MERCH' : 'TICKET';
      return [
        {
          orderId: v.orderId,
          orderNo: str(v.orderNo),
          reservationNo: nstr(v.reservationNo),
          kind,
          eventId: nstr(v.eventId),
          status: str(v.status),
          amount: num(v.amount),
          orderedAt: str(v.orderedAt),
          buyerNameMasked: nstr(v.buyerNameMasked),
          buyerPhoneMasked: nstr(v.buyerPhoneMasked),
        },
      ];
    });
    const titles = new Map<string, string>();
    await Promise.all(
      [...new Set(rows.map((r) => r.eventId).filter((id): id is string => id !== null))].map(async (id) => {
        titles.set(id, await this.titles.titleOf(id).catch(() => ''));
      }),
    );
    return {
      items: rows.map((r) => ({
        orderId: r.orderId,
        orderNo: r.orderNo,
        reservationNo: r.reservationNo,
        kind: r.kind,
        eventId: r.eventId,
        title: r.eventId === null ? '' : (titles.get(r.eventId) ?? ''),
        status: r.status,
        amount: r.amount,
        orderedAt: r.orderedAt,
        buyerNameMasked: r.buyerNameMasked,
        buyerPhoneMasked: r.buyerPhoneMasked,
      })),
      nextCursor: typeof body?.nextCursor === 'string' && body.nextCursor !== '' ? encodeCursor(body.nextCursor) : null,
    };
  }

  async unmaskOrder(accountIds: readonly string[], orderId: string): Promise<{ name: string | null; phone: string | null } | undefined> {
    const res = await this.client.request({
      method: 'POST',
      path: '/internal/v1/fans/orders/unmask',
      headers: this.#headers(),
      body: JSON.stringify({ accountIds: [...accountIds], orderId }),
      timeoutCapMs: TIMEOUT_MS,
    });
    if (res.status === 404) return undefined;
    if (!res.ok) throw new Error(`purchase-svc fan order unmask ${res.status}`);
    const body = (await res.json().catch(() => undefined)) as { name?: unknown; phone?: unknown } | undefined;
    return { name: nstr(body?.name), phone: nstr(body?.phone) };
  }
}
