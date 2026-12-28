// SCR-065 파트너사 목록과 고른 파트너. 고른 파트너는 주소(/partners/{promoterId})에 있어 새로 고치거나 링크로 열어도 남는다.
import { useCallback, useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useMatch, useNavigate } from 'react-router';
import { promoterPagesQuery } from '@/shared/api/promoters-query';

export interface PromoterSummary {
  promoterId: string;
  legalName: string;
  commissionRateBp: number;
  guaranteeRateBp: number;
  contractChangePending: boolean;
}

export const PROMOTERS_PATH = '/partners';

export interface PromoterListInput {
  isEnabled: boolean;
  /** 목록과 상세를 나란히 두는가. 그렇지 않으면(휴대폰) 고르기 전에는 상세를 열지 않는다 */
  isDetailBeside: boolean;
}

export function usePromoterList({ isEnabled, isDetailBeside }: PromoterListInput) {
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const chosenId = useMatch(`${PROMOTERS_PATH}/:promoterId`)?.params.promoterId ?? null;
  const read = useInfiniteQuery({ ...promoterPagesQuery(search.trim()), enabled: isEnabled });
  const items = read.data?.pages.flatMap((page) => (page.items ?? []) as unknown as PromoterSummary[]);
  const firstId = isDetailBeside ? (items?.[0]?.promoterId ?? null) : null;
  const select = useCallback((promoterId: string) => void navigate(`${PROMOTERS_PATH}/${promoterId}`), [navigate]);

  return { search, setSearch, items, chosenId, selectedId: chosenId ?? firstId, select, read };
}

export type PromoterList = ReturnType<typeof usePromoterList>;
