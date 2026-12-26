// SCR-064 초대와 파트너 탭에 쓸 파트너사 이름. 읽지 못해도 화면은 ID로 계속 쓴다.
import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { failureOf } from '@/shared/api/ops-read';
import { promotersQuery } from '@/shared/api/promoters-query';
import { mapPromoterOptions } from './accounts';

export function usePromoterOptions({ enabled, notify }: { enabled: boolean; notify(text: string): void }) {
  const { data: promoters = [], error } = useQuery({ ...promotersQuery(), enabled, select: mapPromoterOptions });
  useEffect(() => {
    if (error && failureOf(error).status !== 403) notify('파트너사 목록을 불러오지 못했습니다. 파트너사는 ID로 보입니다');
  }, [error, notify]);

  return {
    promoters,
    promoterName: (id: string | undefined): string => (id ? (promoters.find((p) => p.promoterId === id)?.legalName ?? id) : '—'),
  };
}
