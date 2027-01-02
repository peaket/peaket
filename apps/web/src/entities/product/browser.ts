'use client';
// 굿즈 장바구니의 브라우저 공개 입구(entities/product 조각의 browser.ts). 화면(장바구니·주문서)은 이 파일만 가져온다.
// 저장소·묶기·합계는 cart.ts(순수 함수 + localStorage), React 구독만 여기서 붙인다.
import { useSyncExternalStore } from 'react';
import { shopCartServerSnapshot, shopCartSnapshot, subscribeShopCart } from './cart';

/** 지금 장바구니. 저장소가 바뀌면(같은 탭·다른 탭) 다시 그린다 */
export function useShopCart() {
  return useSyncExternalStore(subscribeShopCart, shopCartSnapshot, shopCartServerSnapshot);
}

export {
  CART_STORAGE_KEY,
  CHECKOUT_SELECTION_KEY,
  MAX_CART_QUANTITY,
  addShopCartLine,
  addToShopCart,
  browserCartStorage,
  browserSessionStorage,
  cartStorageKey,
  isShopCartOf,
  clearShopCheckoutSelection,
  clampQuantity,
  clearShopCart,
  mergeShopCartForLogin,
  mergeShopCartLines,
  productToCartProduct,
  readShopCart,
  readShopCheckoutSelection,
  removeFromShopCart,
  removeLinesFromShopCart,
  removeShopCartLine,
  removeShopCartLines,
  selectedShopCartLines,
  setShopCartLineQuantity,
  setShopCartQuantity,
  shopCartGroupKey,
  shopCartGroupProblems,
  shopCartGroupTotal,
  shopCartGroups,
  shopCartLineCount,
  shopCartLineId,
  shopCartLineMeta,
  shopCartLineProblem,
  shopCartOptionText,
  shopCartQuantities,
  shopCartSnapshot,
  shopCartSubtotal,
  shopCartTotal,
  shopCartInputOf,
  pickupChoiceOf,
  subscribeShopCart,
  syncShopCartOwner,
  updateShopCartLines,
  writeShopCart,
  writeShopCheckoutSelection,
  type ShopCartChange,
  type ShopCartGroup,
  type ShopCartInput,
  type ShopCartKind,
  type ShopCartLine,
  type ShopCartProduct,
  type ShopCartResult,
  type ShopFulfillment,
  type ShopPickupChoice,
  type ShopPickupOption,
} from './cart';
