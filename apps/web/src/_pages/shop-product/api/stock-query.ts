// 상품 상세의 서버 값(GET /v1/shop/products/{productId}). CDN이 5초만 들고 있어(s-maxage=5) 그만큼만 새것으로 본다.
import { apiKey } from '@peaket/api-client/query/key';
import { FRESHNESS, lateSource, type LateSource } from '@peaket/api-client/query';
import { getShopProduct } from '@peaket/api-client/endpoints/shop';
import type { ShopProduct } from '@peaket/api-client/model';
import { ensureBrowserApi } from '@/shared/api';
import { webQueryClient } from '@/shared/api/query-client';

export const lateProduct = (productId: string): LateSource<ShopProduct> =>
  lateSource(webQueryClient(), {
    queryKey: apiKey('/v1/shop/products/{productId}', { params: { productId } }),
    queryFn: async ({ signal }) => {
      ensureBrowserApi();
      return (await getShopProduct(productId, { signal })).data;
    },
    ...FRESHNESS.publicContent,
    staleTime: 5_000,
  });
