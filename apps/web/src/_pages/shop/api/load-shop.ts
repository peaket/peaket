// 굿즈 스토어 목록 읽기(서버, ISR. docs/frontend.md §2.5 '/shop' 행, openapi listShopProducts, FR-015).
// - 'use cache' + cacheLife 300초: 상품 게시·판매 상태 변경은 300초 안에 반영된다(docs/frontend.md §2.5의 ISR 제안, ADR-0079).
//   태그는 목록 전체('shop')와 그 쪽의 상품마다('product:{id}') 달아 두어, 뒤에 상품 단위 무효화가 생겨도 그대로 쓸 수 있게 한다.
// - 첫 쪽만 서버가 읽는다. 유형 필터·커서 더 보기는 브라우저가 실제 쿼리(type·cursor)로 부른다(api/client.ts).
// - 서버 API 주소(PEAKET_API_ORIGIN)가 없으면(CI 빌드처럼 원본이 없는 곳) 부르지 않고 빈 목록을 그린다.
// - 5xx·연결 실패는 던지지 않고 오류 결과로 돌려준다. 오류 결과는 태그 web-transient를 달아 공유 캐시에 넣지 않는다(파드 메모리 60초).
import { listShopProducts } from '@peaket/api-client/endpoints/shop';
import { cacheLife, cacheTag } from 'next/cache';
import { apiFailureOf, EMPTY_SHOP_PAGE, SHOP_PAGE_LIMIT, toShopPage, type ShopPageData } from '@/entities/product';
import { ensureServerApi } from '@/shared/api';

export type LoadedShopPage = { kind: 'ready'; page: ShopPageData } | { kind: 'error'; traceId?: string };

/** 공유하지 않을 결과의 태그. apps/web/server/cache-store.mjs의 TRANSIENT_TAG와 같은 값이다 */
const TRANSIENT_TAG = 'web-transient';

export async function loadShopProducts(): Promise<LoadedShopPage> {
  'use cache';
  cacheLife({ revalidate: 300 });
  cacheTag('shop');
  if (!ensureServerApi()) return { kind: 'ready', page: EMPTY_SHOP_PAGE };
  try {
    const r = await listShopProducts({ limit: SHOP_PAGE_LIMIT });
    const page = toShopPage(r.data);
    for (const p of page.products) cacheTag(`product:${p.id.toLowerCase()}`);
    return { kind: 'ready', page };
  } catch (e) {
    const f = apiFailureOf(e);
    cacheTag(TRANSIENT_TAG);
    return { kind: 'error', ...(f.traceId ? { traceId: f.traceId } : {}) };
  }
}
