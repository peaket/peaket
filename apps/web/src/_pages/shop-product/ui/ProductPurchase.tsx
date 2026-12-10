'use client';
// 상품 상세의 고르기 값(옵션·수량·수령 방식)을 한 곳에 모아 [장바구니 담기]·[바로 구매]가 같은 값을 쓰게 한다.
// 상세 화면은 서버 컴포넌트라, 이 클라이언트 공급자가 값과 담기 액션을 들고 PurchaseForm·ProductActions에 나눠 준다.
// 미리보기(preview)는 실제 장바구니를 건드리지 않고 기존 보드처럼 토스트만 띄운다.
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { addToShopCart, pickupChoiceOf, productToCartProduct, shopCartInputOf, useShopCart } from '@/entities/product/browser';
import type { PickupSlotView, ProductView } from '@/entities/product';
import type { PickupOption } from '../model/detail';

export interface ProductPurchaseSelection {
  options: Record<string, string>;
  quantity: number;
  /** 고른 수령 방식 값('ship'·'site'·'slot:{id}') */
  pickupValue: string;
}

export type ProductAddResult =
  | { kind: 'added' }
  | { kind: 'separate' }
  | { kind: 'limit'; max: number }
  | { kind: 'soldout' }
  | { kind: 'unavailable' }
  | { kind: 'options' };

interface ProductPurchaseContextValue {
  product: ProductView & { pickupSlots?: readonly PickupSlotView[] };
  pickupOptions: readonly PickupOption[];
  selection: ProductPurchaseSelection;
  /** 이 상품을 지금 더 담을 수 있는 수량(계정당 한도 − 이미 담은 수량) */
  remaining: number;
  /** 수량 고르기의 상한(최소 1) */
  maxQuantity: number;
  preview: boolean;
  setOption(name: string, value: string): void;
  setQuantity(quantity: number): void;
  setPickupValue(value: string): void;
  add(): ProductAddResult;
}

const ProductPurchaseContext = createContext<ProductPurchaseContextValue | null>(null);

export interface ProductPurchaseProviderProps {
  product: ProductView & { pickupSlots?: readonly PickupSlotView[] };
  pickupOptions: readonly PickupOption[];
  /** 미리보기 보드: 실제 장바구니에 쓰지 않는다 */
  preview?: boolean;
  children: ReactNode;
}

function defaultsOf(options: ProductView['options']): Record<string, string> {
  return Object.fromEntries((options ?? []).map((o) => [o.label, o.defaultValue]));
}

export function ProductPurchaseProvider({ product, pickupOptions, preview = false, children }: ProductPurchaseProviderProps) {
  const cart = useShopCart();
  const [options, setOptions] = useState<Record<string, string>>(() => defaultsOf(product.options));
  const [quantity, setQuantityState] = useState(1);
  const [pickupValue, setPickupValue] = useState(() => pickupOptions[0]?.value ?? '');

  const remaining = useMemo(() => {
    const limit = product.perAccountLimit ?? 99;
    if (preview) return limit;
    const have = cart.filter((l) => l.productId === product.id).reduce((n, l) => n + l.quantity, 0);
    return Math.max(0, limit - have);
  }, [cart, preview, product.id, product.perAccountLimit]);
  const maxQuantity = Math.max(1, Math.min(product.perAccountLimit ?? 99, remaining === 0 ? 1 : remaining));

  useEffect(() => {
    setQuantityState((q) => Math.min(q, maxQuantity));
  }, [maxQuantity]);

  const setQuantity = (next: number) => {
    const n = Number.isFinite(next) ? Math.trunc(next) : 1;
    setQuantityState(Math.min(Math.max(n, 1), maxQuantity));
  };

  const add = (): ProductAddResult => {
    if (preview) return { kind: product.soldOut ? 'soldout' : 'added' };
    if (product.soldOut) return { kind: 'soldout' };
    if (Object.values(options).some((v) => v === '')) return { kind: 'options' };
    const option = pickupOptions.find((o) => o.value === pickupValue) ?? pickupOptions[0];
    const pickup = pickupChoiceOf(option);
    if (!pickup) return { kind: 'unavailable' };
    // 현장 수령은 주문에 pickupSlotId가 꼭 필요하다. 시간대가 없는 상품은 담아도 주문할 수 없다
    if (pickup.fulfillment === 'PICKUP' && !pickup.pickupSlotId) return { kind: 'unavailable' };
    const change = addToShopCart(shopCartInputOf(productToCartProduct(product), options, quantity, pickup));
    switch (change.result) {
      case 'added':
        return { kind: 'added' };
      case 'separate':
        return { kind: 'separate' };
      case 'limit':
        return { kind: 'limit', max: change.max ?? (product.perAccountLimit ?? 99) };
      case 'soldout':
        return { kind: 'soldout' };
      default:
        return { kind: 'unavailable' };
    }
  };

  return (
    <ProductPurchaseContext.Provider
      value={{
        product,
        pickupOptions,
        selection: { options, quantity, pickupValue },
        remaining,
        maxQuantity,
        preview,
        setOption: (name, value) => setOptions((o) => ({ ...o, [name]: value })),
        setQuantity,
        setPickupValue,
        add,
      }}
    >
      {children}
    </ProductPurchaseContext.Provider>
  );
}

export function useProductPurchase(): ProductPurchaseContextValue {
  const v = useContext(ProductPurchaseContext);
  if (!v) throw new Error('ProductPurchaseProvider 안에서만 쓴다');
  return v;
}
