// 굿즈 스토어의 브라우저 쪽 API 호출(유형 필터·커서 더 보기·카드의 옵션 확인·한정 수량 다시 읽기).
// 생성 호출 함수와 shared/api(실행부)는 누를 때 늦게 가져온다(첫 화면 JS 예산, docs/frontend.md §5.8).
// 서버 첫 쪽은 api/load-shop.ts가 읽는다.
import { SHOP_PAGE_LIMIT, toShopPage, type ShopPageData, toProductDetail, type ShopProductDetailView } from '@/entities/product';

export interface ShopPageQuery {
  /** 계약 type(product_type.code). 없으면 전체 */
  type?: string;
  /** 이전 응답의 nextCursor */
  cursor?: string;
}

export async function fetchShopPage(q: ShopPageQuery): Promise<ShopPageData> {
  const [{ listShopProducts }, api] = await Promise.all([import('@peaket/api-client/endpoints/shop'), import('@/shared/api')]);
  api.ensureBrowserApi();
  const r = await listShopProducts({
    limit: SHOP_PAGE_LIMIT,
    ...(q.type ? { type: q.type } : {}),
    ...(q.cursor ? { cursor: q.cursor } : {}),
  });
  return toShopPage(r.data);
}

/** 카드의 장바구니 버튼이 옵션을 확인하거나 한정 수량을 다시 읽을 때 쓴다(상세 계약, Cache-Control s-maxage=5) */
export async function fetchShopProduct(productId: string): Promise<ShopProductDetailView | undefined> {
  const [{ getShopProduct }, api] = await Promise.all([import('@peaket/api-client/endpoints/shop'), import('@/shared/api')]);
  api.ensureBrowserApi();
  const r = await getShopProduct(productId);
  return toProductDetail(r.data);
}
