// SCR-064 초대와 파트너 탭에 쓸 파트너사 이름. 읽지 못해도 계정 화면은 그대로 쓰고, 고르기가 필요한 초대에서만 다시 읽게 한다.
import { useQuery } from '@tanstack/react-query';
import { promotersQuery } from '@/shared/api/promoters-query';
import { mapPromoterOptions, type PromoterOption } from './accounts';

export interface PromoterOptions {
  promoters: readonly PromoterOption[];
  status: 'loading' | 'failed' | 'ready';
  retry(): void;
  nameOf(promoterId: string | undefined): string;
}

const NONE: readonly PromoterOption[] = [];

export function usePromoterOptions({ enabled }: { enabled: boolean }): PromoterOptions {
  const { data, isFetching, refetch } = useQuery({ ...promotersQuery(), enabled, select: mapPromoterOptions });
  const promoters = data ?? NONE;
  const status = data ? 'ready' : isFetching ? 'loading' : 'failed';
  return {
    promoters,
    status,
    retry: () => void refetch(),
    nameOf: (id) => {
      if (!id) return '—';
      return promoters.find((p) => p.promoterId === id)?.legalName ?? (status === 'loading' ? '불러오는 중…' : '이름 확인 필요');
    },
  };
}
