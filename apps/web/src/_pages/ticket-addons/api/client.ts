// SCR-013 ③ 티켓 연동 부가 상품의 브라우저 호출(openapi getTicket·listShopProducts·listTicketAddons·getShopProduct·createTicketAddon·createShopOrderPayment).
// 생성 호출 함수 대신 shared/api의 클라이언트에 OPERATIONS를 넘겨 401 갱신·시간 한도·멱등 키를 한 곳에서 탄다.
// 화면은 이 모듈을 누를 때 늦게 가져온다(첫 화면 JS 예산, docs/frontend.md §5.8).
import { FAN_OPERATIONS as OPERATIONS } from '@peaket/api-client';
import type { CreateTicketAddon201, ShopProduct, ShopProductPage, Ticket, TicketAddonPage } from '@peaket/api-client/model';
import type { WindowAttempt } from '@/entities/payment/browser';
import { toProductDetail, toProductView, type ShopProductDetailView } from '@/entities/product';
import { browserApiClient, withFanRefresh } from '@/shared/api';
import { addonProductOf, type AddonOrderBody, type AddonProductView } from '../model/live';

/** 결제 시도 응답(공통 결제창이 아는 값 + 서버가 더하는 표시) */
export interface AddonPaymentAttempt extends WindowAttempt {
  switched?: boolean;
}

function requireClient() {
  const client = browserApiClient();
  if (!client) throw new Error('브라우저 API 클라이언트를 만들 수 없습니다');
  return client;
}

/** 이 티켓(GET /v1/tickets/{ticketId}). 없는 티켓과 남의 티켓은 같은 404다 */
export async function loadAddonTicket(ticketId: string): Promise<Ticket> {
  const client = requireClient();
  const r = await withFanRefresh(() => client.send<Ticket>(OPERATIONS.getTicket, { params: { ticketId } }));
  return r.data;
}

/** 이 회차에 연동된 상품(공개). linkedEventId는 계약이 받는 쿼리다. 목록 매핑은 entities/product가 한다 */
export async function loadAddonProducts(eventId: string): Promise<AddonProductView[]> {
  const client = requireClient();
  const r = await withFanRefresh(() =>
    client.send<ShopProductPage>(OPERATIONS.listShopProducts, { query: { linkedEventId: eventId, limit: 100 } }),
  );
  return (r.data.items ?? []).flatMap((s): AddonProductView[] => {
    const p = addonProductOf(toProductView(s), s.fulfillments ?? []);
    return p ? [p] : [];
  });
}

/** 이미 산 부가 상품(이 티켓의 지금 보유자만). 팬 쿠키가 필요하다 */
export async function loadPurchasedAddons(ticketId: string): Promise<TicketAddonPage> {
  const client = requireClient();
  const r = await withFanRefresh(() =>
    client.send<TicketAddonPage>(OPERATIONS.listTicketAddons, { params: { ticketId }, query: { limit: 100 } }),
  );
  return r.data;
}

/** 고른 상품의 상세(옵션·판매 기간). 목록 계약에 없는 옵션을 고르기 위해 읽는다 */
export async function loadAddonDetail(productId: string): Promise<ShopProductDetailView | undefined> {
  const client = requireClient();
  const r = await withFanRefresh(() => client.send<ShopProduct>(OPERATIONS.getShopProduct, { params: { productId } }));
  return toProductDetail(r.data);
}

/** 티켓 연동 부가 상품 주문(201). 본문은 계약 CreateTicketAddonBody 그대로다 */
export async function createAddonOrder(ticketId: string, body: AddonOrderBody, idempotencyKey: string): Promise<CreateTicketAddon201> {
  const client = requireClient();
  const r = await withFanRefresh(() =>
    client.send<CreateTicketAddon201>(OPERATIONS.createTicketAddon, { params: { ticketId }, body, idempotencyKey }),
  );
  return r.data;
}

/** 결제 시도 시작(201). 만든 주문은 굿즈와 같은 merch_order라 같은 결제 경로를 쓴다 */
export async function startAddonPayment(orderId: string, idempotencyKey: string): Promise<AddonPaymentAttempt> {
  const client = requireClient();
  const r = await withFanRefresh(() =>
    client.send<AddonPaymentAttempt>(OPERATIONS.createShopOrderPayment, { params: { orderId }, body: {}, idempotencyKey }),
  );
  return r.data;
}
