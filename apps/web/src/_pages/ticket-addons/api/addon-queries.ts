// 부가 상품 화면의 읽기(SCR-013 ③). 남은 수량과 보유자가 걸려 있어 화면을 열 때마다 새로 묻는다.
import { apiKey } from '@peaket/api-client/query/key';
import { FRESHNESS } from '@peaket/api-client/query';
import { queryOptions } from '@tanstack/react-query';
import { eventOfTicket } from '@/shared/api/public-event';
import { purchasedAddonOf, ticketViewOf } from '../model/live';
import { loadAddonDetail, loadAddonProducts, loadAddonTicket, loadPurchasedAddons } from './client';

/** 티켓(보유 확인) → 이 회차 상품과 이미 산 이용권. 하나라도 읽지 못하면 실패다 */
export const addonsQuery = (ticketId: string) =>
  queryOptions({
    queryKey: [...apiKey('/v1/tickets/{ticketId}/addons', { params: { ticketId } }), 'with-products'],
    queryFn: async ({ client }) => {
      const ticket = ticketViewOf(await loadAddonTicket(ticketId), ticketId);
      if (!ticket) throw new Error('ticket-shape');
      const [products, { items }, event] = await Promise.all([loadAddonProducts(ticket.eventId), loadPurchasedAddons(ticketId), eventOfTicket(client, ticket.eventId)]);
      return { ticket: { ...ticket, title: event?.title ?? ticket.title }, products, purchased: (items ?? []).flatMap((addon) => purchasedAddonOf(addon) ?? []) };
    },
    ...FRESHNESS.decision,
  });

/** 고른 상품의 옵션·판매 기간(목록 계약에는 옵션이 없다). 없는 상품이면 null이다 */
export const addonDetailQuery = (productId: string) =>
  queryOptions({
    queryKey: [...apiKey('/v1/shop/products/{productId}', { params: { productId } }), 'detail'],
    queryFn: async () => (await loadAddonDetail(productId)) ?? null,
    ...FRESHNESS.decision,
  });
