'use client';
// 문의하기의 관련 주문 선택지 읽기(GET /v1/orders). 401은 withFanRefresh가 한 번 갱신하고, 그래도 401이면 부르는 쪽이 로그인을 안내한다.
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
  const orders = await import('@peaket/api-client/endpoints/orders');
  const r = await withFanRefresh(() => orders.listOrders({ limit: 50 }));
  return orderOptionsOf(r.data.items ?? []);
}
