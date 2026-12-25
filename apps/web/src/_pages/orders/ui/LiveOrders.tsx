'use client';
// SCR-055 예매·주문 내역 목록(F-07-2). API 주소가 없으면(퍼블리싱 미리보기) 목업을 그리고, 있으면 실제 목록을 늦게 싣는다(docs/frontend.md §5.8).
import dynamic from 'next/dynamic';
import { ORIGINS } from '@/shared/config/origins';
import { OrderHistoryTabs } from '@/widgets/order-history';
import type { OrderRow } from '@/widgets/order-history/model/rows';

const OrderList = dynamic(() => import('./OrderList').then((m) => m.OrderList), {
  ssr: false,
  loading: () => <OrderHistoryTabs rows={[]} defaultTab="all" view="cards" loading />,
});

export interface LiveOrdersProps {
  fixtureRows: readonly OrderRow[];
  fixtureTab?: 'all' | 'ticket' | 'goods';
  fixtureLoading?: boolean;
  fixtureEmpty?: boolean;
}

export function LiveOrders({ fixtureRows, fixtureTab = 'all', fixtureLoading = false, fixtureEmpty = false }: LiveOrdersProps) {
  if (ORIGINS.api) return <OrderList />;
  return <OrderHistoryTabs rows={[...fixtureRows]} defaultTab={fixtureTab} view="cards" loading={fixtureLoading} empty={fixtureEmpty} />;
}
