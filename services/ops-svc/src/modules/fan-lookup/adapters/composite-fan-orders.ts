// 티켓 주문(purchase)과 굿즈 주문(core)을 한 목록으로 섞는다(F-06-5, ADR-0396 결정 6).
// 두 원천 모두 (orderedAt, orderId) 내림차순 키셋을 받으므로 같은 커서를 넘기고, 합친 뒤 limit만큼 자른다.
// 한 원천이 더 남았는지는 그 원천의 nextCursor로도 판단한다(둘 중 하나만 limit을 채운 경우).
import { encodeCursor, type FanOrder, type FanPage } from '../domain/fan-lookup.js';
import type { FanOrderSource, PageQuery } from '../domain/ports.js';

const at = (iso: string): number => {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
};

export class CompositeFanOrderSource implements FanOrderSource {
  constructor(private readonly sources: readonly FanOrderSource[]) {}

  async page(accountIds: readonly string[], q: PageQuery): Promise<FanPage<FanOrder>> {
    if (this.sources.length === 0) return { items: [], nextCursor: null };
    if (this.sources.length === 1) return this.sources[0]!.page(accountIds, q);
    const pages = await Promise.all(this.sources.map((source) => source.page(accountIds, q)));
    const rows = pages.flatMap((page) => page.items);
    rows.sort((a, b) => at(b.orderedAt) - at(a.orderedAt) || (a.orderId < b.orderId ? 1 : a.orderId > b.orderId ? -1 : 0));
    const items = rows.slice(0, q.limit);
    const last = items[items.length - 1];
    const more = rows.length > q.limit || pages.some((page) => page.nextCursor !== null);
    return {
      items,
      nextCursor: more && last ? encodeCursor(`${at(last.orderedAt)}|${last.orderId}`) : null,
    };
  }
}
