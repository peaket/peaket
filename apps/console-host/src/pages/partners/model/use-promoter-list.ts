// SCR-065 파트너사 목록과 고른 파트너.
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { promotersQuery } from '@/shared/api/promoters-query';

export interface PromoterSummary {
  promoterId: string;
  legalName: string;
  commissionRateBp: number;
  guaranteeRateBp: number;
  contractChangePending: boolean;
}

export function usePromoterList(enabled: boolean) {
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const read = useQuery({ ...promotersQuery(search.trim()), enabled, select: (page) => (page.items ?? []) as unknown as PromoterSummary[] });
  const { data: items, isFetching } = read;

  // 고른 파트너가 목록에 없으면 첫 파트너를 고른다. 다시 받는 동안에는 두고 기다린다
  useEffect(() => {
    if (!items) return;
    setSelectedId((prev) => (prev && (isFetching || items.some((p) => p.promoterId === prev)) ? prev : (items[0]?.promoterId ?? null)));
  }, [items, isFetching]);

  return { search, setSearch, selectedId, select: setSelectedId, read };
}

export type PromoterList = ReturnType<typeof usePromoterList>;
