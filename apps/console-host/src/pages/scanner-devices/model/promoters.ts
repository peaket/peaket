// SCR-053 기기를 배정할 파트너사. 이름을 모르면 짧은 파트너 ID로 적는다.
import { promoterLabel } from './devices';

export interface Promoter {
  promoterId: string;
  legalName: string;
}

export const promotersOf = (page: { items?: readonly { promoterId?: string; legalName?: string }[] }): Promoter[] =>
  (page.items ?? []).flatMap((p) => (p.promoterId ? [{ promoterId: p.promoterId, legalName: p.legalName ?? promoterLabel(p.promoterId) }] : []));

export const partnerNameOf = (promoters: readonly Promoter[], promoterId: string): string =>
  promoters.find((p) => p.promoterId === promoterId)?.legalName ?? promoterLabel(promoterId);
