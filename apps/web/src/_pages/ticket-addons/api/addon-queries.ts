// 부가 상품 화면의 읽기(SCR-013 ③). 남은 수량과 보유자가 걸려 있어 화면을 열 때마다 새로 묻는다.
import { FRESHNESS } from '@peaket/api-client/query';
import { getGetShopProductQueryKey } from '@peaket/api-client/endpoints/shop';
import { getListTicketAddonsQueryKey } from '@peaket/api-client/endpoints/tickets';
import { queryOptions } from '@tanstack/react-query';
import { purchasedAddonOf, ticketViewOf } from '../model/live';
import { loadAddonDetail, loadAddonProducts, loadAddonTicket, loadPurchasedAddons } from './client';

/** 티켓(보유 확인) → 이 회차 상품과 이미 산 이용권. 하나라도 읽지 못하면 실패다 */
export const addonsQuery = (ticketId: string) =>
  queryOptions({
    queryKey: [...getListTicketAddonsQueryKey(ticketId), 'with-products'],
    queryFn: async () => {
      const ticket = ticketViewOf(await loadAddonTicket(ticketId), ticketId);
      if (!ticket) throw new Error('ticket-shape');
      const [products, { items }] = await Promise.all([loadAddonProducts(ticket.eventId), loadPurchasedAddons(ticketId)]);
      return { ticket, products, purchased: (items ?? []).flatMap((addon) => purchasedAddonOf(addon) ?? []) };
    },
    ...FRESHNESS.decision,
  });

/** 고른 상품의 옵션·판매 기간(목록 계약에는 옵션이 없다). 없는 상품이면 null이다 */
export const addonDetailQuery = (productId: string) =>
  queryOptions({
    queryKey: [...getGetShopProductQueryKey(productId), 'detail'],
    queryFn: async () => (await loadAddonDetail(productId)) ?? null,
    ...FRESHNESS.decision,
  });
