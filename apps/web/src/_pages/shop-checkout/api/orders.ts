// 굿즈 주문·결제의 브라우저 호출(SCR-015, docs/frontend.md §6.2 30번).
// 생성 호출 함수 대신 shared/api의 클라이언트에 OPERATIONS를 넘겨 멱등 키·401 갱신·시간 한도를 한 곳에서 탄다.
// 화면은 이 모듈을 누를 때 늦게 가져온다(첫 화면 JS 예산).
import { ApiError, FAN_OPERATIONS as OPERATIONS } from '@peaket/api-client';
import { browserApiClient, withFanRefresh } from '@/shared/api';
import type { ShopProductDetailView } from '@/entities/product/model';
import { toProductDetail } from '@/entities/product';
import type { ShopOrderBody } from '../model/order';
import type { ShopAcceptBody, ShopPaymentAttempt, ShopPaymentStatusLike } from '../model/payment';
import type { ShopOrderDetailLike } from '../model/result';

export interface ShopCreatedOrder {
  data: unknown;
  location: string | null;
}

export interface ShopProblem {
  status?: number;
  type?: string;
  retryAfterSeconds?: number;
}

/** ApiError → 화면이 보는 값(서버 title·detail은 쓰지 않는다) */
export function shopProblemOf(e: unknown): ShopProblem {
  if (!(e instanceof ApiError)) return {};
  const ra = e.retryAfter !== null ? Number(e.retryAfter) : Number.NaN;
  return {
    status: e.status,
    type: e.type,
    ...(Number.isFinite(ra) && ra > 0 ? { retryAfterSeconds: ra } : {}),
  };
}

function requireClient() {
  const client = browserApiClient();
  if (!client) throw new Error('브라우저 API 클라이언트를 만들 수 없습니다');
  return client;
}

/** 주문 생성(201). 본문은 계약 MerchOrderCreate, 201의 Location/orderId를 함께 돌려준다 */
export async function createShopOrder(body: ShopOrderBody, idempotencyKey: string): Promise<ShopCreatedOrder> {
  const client = requireClient();
  const r = await withFanRefresh(() => client.send<unknown>(OPERATIONS.createShopOrder, { body, idempotencyKey }));
  return { data: r.data, location: r.headers.get('location') };
}

/** 결제 시도 시작(201). 결제창 값은 응답의 attempt.checkout이다 */
export async function startShopPayment(orderId: string, idempotencyKey: string, payMethod?: string): Promise<ShopPaymentAttempt> {
  const client = requireClient();
  const r = await withFanRefresh(() =>
    client.send<ShopPaymentAttempt>(OPERATIONS.createShopOrderPayment, {
      params: { orderId },
      body: payMethod ? { payMethod } : {},
      idempotencyKey,
    }),
  );
  return r.data;
}

/** 결제 접수(202). 결제사에서 돌아온 값을 서버에 확정한다 */
export async function acceptShopPayment(orderId: string, body: ShopAcceptBody, idempotencyKey: string): Promise<void> {
  const client = requireClient();
  await withFanRefresh(() => client.send<void>(OPERATIONS.createShopOrderPaymentAcceptance, { params: { orderId }, body, idempotencyKey }));
}

/** 결제 상태 롱 폴링(서버 25초, 브라우저 30초) */
export async function getShopPaymentStatus(orderId: string, signal?: AbortSignal): Promise<ShopPaymentStatusLike> {
  const client = requireClient();
  const r = await withFanRefresh(() => client.send<ShopPaymentStatusLike>(OPERATIONS.getShopOrderPaymentStatus, { params: { orderId }, ...(signal ? { signal } : {}) }));
  return r.data;
}

/** 주문 상세(결과 화면의 주문 번호·상품·수령 안내·교환권) */
export async function getShopOrderDetail(orderId: string, signal?: AbortSignal): Promise<ShopOrderDetailLike> {
  const client = requireClient();
  const r = await withFanRefresh(() => client.send<ShopOrderDetailLike>(OPERATIONS.getShopOrder, { params: { orderId }, ...(signal ? { signal } : {}) }));
  return r.data;
}

/** 주문서가 현장 수령 시간대를 다시 고를 때 상품 상세를 읽는다 */
export async function getShopProductForOrder(productId: string): Promise<ShopProductDetailView | undefined> {
  const client = requireClient();
  const r = await withFanRefresh(() => client.send<Parameters<typeof toProductDetail>[0]>(OPERATIONS.getShopProduct, { params: { productId } }));
  return toProductDetail(r.data);
}
