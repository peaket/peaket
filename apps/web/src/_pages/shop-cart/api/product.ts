// 장바구니가 상품 가격·재고를 다시 읽을 때 쓰는 브라우저 호출(openapi getShopProduct).
// 404는 없는 상품(undefined), 그 밖의 실패는 던져 저장한 값을 그대로 보이게 한다.
import type { ShopProductDetailView } from '../../../entities/product/model.ts';

export async function fetchCartProduct(productId: string): Promise<ShopProductDetailView | undefined> {
  const [client, model, { getShopProduct }, api] = await Promise.all([
    import('@peaket/api-client'),
    import('../../../entities/product/model.ts'),
    import('@peaket/api-client/endpoints/shop'),
    import('../../../shared/api/index.ts'),
  ]);
  api.ensureBrowserApi();
  try {
    const r = await api.withFanRefresh(() => getShopProduct(productId));
    return model.toProductDetail(r.data);
  } catch (e) {
    if (e instanceof client.ApiError && e.status === 404) return undefined;
    throw e;
  }
}
