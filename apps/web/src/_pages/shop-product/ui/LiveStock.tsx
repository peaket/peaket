'use client';
// 한정 상품의 남은 수량을 브라우저에서 한 번 더 읽어 얹는다(openapi getShopProduct 설명, 계약 Cache-Control: public, max-age=0, s-maxage=5).
// 서버 화면은 docs/frontend.md §2.5의 300초 ISR이라 남은 수량이 조금 늦다. API는 브라우저가 다시 읽도록 max-age=0이고 API CDN만 5초까지 둔다.
// 읽기에 실패하면(오프라인 포함) 서버가 그린 값을 그대로 둔다. 수량이 급하면 주문할 때 서버가 다시 본다.
// 생성 호출·shared/api는 처음 보일 때 늦게 가져온다(첫 화면 JS 예산).
import { useEffect, useState } from 'react';
import type { ShopSaleStatus } from '@/entities/product';

export interface LiveStockProps {
  productId: string;
  limitedQuantity?: number;
  remainingQuantity?: number;
  saleStatus?: ShopSaleStatus;
}

interface Stock {
  limitedQuantity?: number;
  remainingQuantity?: number;
  saleStatus?: ShopSaleStatus;
}

/** 한정 수량이 없는 상품은 아무것도 그리지 않고 부르지도 않는다 */
export function LiveStock({ productId, limitedQuantity, remainingQuantity, saleStatus }: LiveStockProps) {
  const limited = typeof limitedQuantity === 'number';
  // 처음부터 품절이면 상세 머리의 <품절> 배지가 이미 보인다(중복 금지). 판매가 끝난 상품은 남은 수량을 얹지 않는다
  const soldOutAtFirst = saleStatus === 'SOLD_OUT' || remainingQuantity === 0;
  const ended = saleStatus === 'ENDED';
  const [stock, setStock] = useState<Stock>({ limitedQuantity, remainingQuantity, saleStatus });

  useEffect(() => {
    if (!limited || ended) return;
    let cancelled = false;
    void (async () => {
      try {
        const [{ getShopProduct }, api] = await Promise.all([import('@peaket/api-client/endpoints/shop'), import('@/shared/api')]);
        api.ensureBrowserApi();
        const r = await getShopProduct(productId);
        if (cancelled) return;
        setStock({ limitedQuantity: r.data.limitedQuantity ?? undefined, remainingQuantity: r.data.remainingQuantity ?? undefined, saleStatus: r.data.saleStatus });
      } catch {
        // 다시 읽기 실패는 화면을 바꾸지 않는다(서버가 그린 값 유지)
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [productId, limited, ended]);

  if (!limited || soldOutAtFirst || ended) return null;
  if (stock.saleStatus === 'ENDED') return null;
  if (stock.saleStatus === 'SOLD_OUT' || stock.remainingQuantity === 0) {
    return (
      <span className="badge badge-danger" role="status">
        품절
      </span>
    );
  }
  if (typeof stock.remainingQuantity !== 'number') return null;
  return (
    <span className="badge" role="status">
      한정 {stock.remainingQuantity.toLocaleString('ko-KR')}개 남음
    </span>
  );
}
