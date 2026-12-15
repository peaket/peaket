'use client';
// 굿즈 목록의 실제 화면: 내가 가진 티켓의 회차를 읽어 목록에 넘긴다
import { useHeldEventIds } from '@/features/held-tickets';
import { ShopCatalog, type ShopCatalogProps } from './ShopCatalog';

export function ShopCatalogLive(props: Omit<ShopCatalogProps, 'ownedPerformanceIds' | 'live'>) {
  return <ShopCatalog {...props} ownedPerformanceIds={useHeldEventIds()} live />;
}
