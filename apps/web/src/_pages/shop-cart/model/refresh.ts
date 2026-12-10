// 장바구니의 서버 값 다시 읽기(SCR-015, openapi getShopProduct, Cache-Control s-maxage=5).
// 담을 때 서버가 준 가격·배송비·한도를 저장하므로, 장바구니를 열 때 한 번 더 읽어 바뀐 가격·품절·수령 시간대를 얹는다.
// 결제 금액의 최종 판단은 주문 API가 하므로 여기서는 화면에 보이는 값만 맞춘다. 순수 함수라(node --test) 가짜 읽기로 시험한다.
import type { ShopCartLine } from '../../../entities/product/cart.ts';
import type { ShopProductDetailView } from '../../../entities/product/model.ts';

export interface CartRefreshResult {
  lines: readonly ShopCartLine[];
  /** 화면에 보이는 값(가격·품절·수령 시간대)이 하나라도 바뀌었는가 */
  changed: boolean;
  /** 일시 장애로 못 읽은 상품 id(저장한 값을 그대로 보인다) */
  failed: readonly string[];
}

export type ProductDetailReader = (productId: string) => Promise<ShopProductDetailView | undefined>;

const sameOptions = (a: Readonly<Record<string, string>> | undefined, b: Readonly<Record<string, string>> | undefined): boolean => {
  const ae = Object.entries(a ?? {});
  const be = Object.entries(b ?? {});
  return ae.length === be.length && ae.every(([k, v]) => b?.[k] === v);
};

function updated(line: ShopCartLine, p: ShopProductDetailView): ShopCartLine {
  const slot = line.pickupSlotId ? p.pickupSlots.find((s) => s.pickupSlotId === line.pickupSlotId) : undefined;
  const slotGone = line.fulfillment === 'PICKUP' && line.pickupSlotId !== undefined && slot === undefined;
  const next: ShopCartLine = {
    ...line,
    title: p.title,
    icon: p.icon,
    sellerName: p.sellerName,
    unitPrice: p.price,
    maxQuantity: p.perAccountLimit ?? 99,
    ...(typeof p.shippingFee === 'number' ? { shippingFee: p.shippingFee } : { shippingFee: undefined }),
    ...(p.imageUrl ? { imageUrl: p.imageUrl } : { imageUrl: undefined }),
    ...(p.imageAlt ? { imageAlt: p.imageAlt } : { imageAlt: undefined }),
    ...(p.soldOut || p.saleStatus === 'SOLD_OUT' || p.saleStatus === 'ENDED' ? { soldOut: true } : { soldOut: undefined }),
    unavailable: undefined,
    ...(slotGone ? { pickupSlotId: undefined, pickupSlotText: undefined } : {}),
  };
  // 없는 값은 빈 칸으로 남겨 저장값을 깨끗하게 유지한다
  for (const k of ['shippingFee', 'imageUrl', 'imageAlt', 'soldOut', 'unavailable', 'pickupSlotId', 'pickupSlotText'] as const) {
    if (next[k] === undefined) delete next[k];
  }
  return next;
}

/** 저장한 줄과 서버 상세의 화면 값이 같은가(다시 쓰기를 줄인다) */
function sameLine(a: ShopCartLine, b: ShopCartLine): boolean {
  return (
    a.title === b.title &&
    a.icon === b.icon &&
    a.sellerName === b.sellerName &&
    a.unitPrice === b.unitPrice &&
    a.shippingFee === b.shippingFee &&
    a.maxQuantity === b.maxQuantity &&
    a.imageUrl === b.imageUrl &&
    a.imageAlt === b.imageAlt &&
    Boolean(a.soldOut) === Boolean(b.soldOut) &&
    Boolean(a.unavailable) === Boolean(b.unavailable) &&
    a.pickupSlotId === b.pickupSlotId &&
    a.pickupSlotText === b.pickupSlotText &&
    sameOptions(a.options, b.options)
  );
}

/**
 * 줄마다 상품 상세를 읽어 가격·배송비·한도·품절·수령 시간대를 지금 값으로 바꾼다.
 * 상품이 없으면(404 등 undefined) unavailable로 표시하고, 일시 장애는 저장한 값을 그대로 두고 failed에 넣는다.
 */
export async function refreshShopCartLines(lines: readonly ShopCartLine[], read: ProductDetailReader): Promise<CartRefreshResult> {
  const ids = [...new Set(lines.map((l) => l.productId))];
  const results = await Promise.allSettled(ids.map((id) => read(id)));
  const details = new Map<string, ShopProductDetailView>();
  const missing = new Set<string>();
  const failed: string[] = [];
  results.forEach((r, i) => {
    const id = ids[i]!;
    if (r.status === 'fulfilled') {
      if (r.value) details.set(id, r.value);
      else missing.add(id);
      return;
    }
    failed.push(id);
  });
  let changed = false;
  const next = lines.map((line) => {
    const p = details.get(line.productId);
    if (p) {
      const u = updated(line, p);
      if (!sameLine(line, u)) changed = true;
      return u;
    }
    if (missing.has(line.productId) && !line.unavailable) {
      changed = true;
      return { ...line, unavailable: true };
    }
    return line;
  });
  return { lines: next, changed, failed };
}
