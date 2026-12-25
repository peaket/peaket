'use client';
// 셸 머리의 장바구니 개수. 모든 화면이 싣는 셸이라 장바구니 본체(묶기·합계·담기)는 첫 화면이 그려진 뒤 가져온다(docs/frontend.md §5.8).
// 저장소와 구독은 entities/product/browser.ts 한 벌을 그대로 쓴다. 받지 못하면 개수를 보이지 않는다(장바구니 버튼은 그대로 링크다).
import { useEffect, useState } from 'react';

const loadCart = () => import('@/entities/product/browser');

/** @param owner 로그인한 이름. 비로그인은 null, 아직 모르면 undefined(담는 칸을 바꾸지 않는다) */
export function useShopCartCount(owner: string | null | undefined): number {
  const [count, setCount] = useState(0);
  useEffect(() => {
    let live = true;
    let stop: (() => void) | undefined;
    void loadCart().then(
      (cart) => {
        if (!live) return;
        const read = () => setCount(cart.shopCartLineCount(cart.shopCartSnapshot()));
        stop = cart.subscribeShopCart(read);
        read();
      },
      () => undefined,
    );
    return () => {
      live = false;
      stop?.();
    };
  }, []);
  useEffect(() => {
    if (owner === undefined) return;
    let live = true;
    void loadCart().then(
      (cart) => {
        if (live) cart.syncShopCartOwner(owner);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [owner]);
  return count;
}
