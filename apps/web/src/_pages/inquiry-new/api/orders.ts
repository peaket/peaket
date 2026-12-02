'use client';
// 문의하기의 관련 주문 선택지 읽기(GET /v1/orders, GET /v1/shop/orders). 401은 withFanRefresh가 한 번 갱신하고, 그래도 401이면 부르는 쪽이 로그인을 안내한다.
// 티켓과 굿즈 가운데 한쪽만 실패해도 다른 쪽 선택지는 보여 준다(둘 다 실패하면 503).
import { ensureBrowserApi, fanApiAvailable, withFanRefresh } from '@/shared/api';
import type { InquiryOrderOption } from '../model/orders';
import { orderOptionsOf } from '../model/orders';

function unavailable(): never {
  throw Object.assign(new Error('지금은 관련 주문을 볼 수 없습니다'), {
    status: 503,
    type: 'https://peaket.example/problems/config-unavailable',
  });
}

export async function loadInquiryOrders(): Promise<readonly InquiryOrderOption[]> {
  if (!ensureBrowserApi() || !fanApiAvailable()) unavailable();
  const ticket = import('@peaket/api-client/endpoints/orders').then((orders) => withFanRefresh(() => orders.listOrders({ limit: 50 })));
  const goods = import('@peaket/api-client/endpoints/shop').then((shop) => withFanRefresh(() => shop.listShopOrders({ limit: 50 })));
  const [ticketResult, goodsResult] = await Promise.allSettled([ticket, goods]);
  const ticketItems = ticketResult.status === 'fulfilled' ? (ticketResult.value.data.items ?? []) : [];
  const goodsItems = goodsResult.status === 'fulfilled' ? (goodsResult.value.data.items ?? []) : [];
  if (ticketResult.status === 'rejected' && goodsResult.status === 'rejected') throw ticketResult.reason;
  return orderOptionsOf(ticketItems, goodsItems);
}
