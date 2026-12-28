// 판매 단계와 팬별 판매 자격(ADR-0272 결정 3)
import { DAY, iso } from '../shared/time.ts';

const HOUR = 60 * 60_000;
type SalePhase = { kind: string; startsAt: string; endsAt: string; limitPerPerson: number };
type Sale = { eventId: string; openAt: string; saleEndsAt: string; salePhases?: SalePhase[] };

/** 오픈부터 1시간 PRESALE 뒤 GENERAL. presaleEndsAt을 주면 그 시각에 끝나는 PRESALE이다(지금이 든 선예매를 보려고) */
export function presalePhases(sale: Sale, presaleEndsAt?: number): SalePhase[] {
  const openAt = Date.parse(sale.openAt);
  const end = presaleEndsAt ?? openAt + HOUR;
  const start = presaleEndsAt === undefined ? openAt : Math.min(openAt, end - HOUR);
  return [
    { kind: 'PRESALE', startsAt: iso(start), endsAt: iso(end), limitPerPerson: 2 },
    { kind: 'GENERAL', startsAt: iso(end), endsAt: sale.saleEndsAt, limitPerPerson: 4 },
  ];
}

/** 팬별 판매 자격(openapi FanSaleEligibility). 판매 단계가 없으면 판매 기간 전체 GENERAL 하나 */
export function fanEligibility(sale: Sale, eligible: boolean) {
  const phases = sale.salePhases ?? [{ kind: 'GENERAL', startsAt: sale.openAt, endsAt: sale.saleEndsAt, limitPerPerson: 4 }];
  return {
    eventId: sale.eventId,
    phases: phases.map((phase) => ({ ...phase, eligible: phase.kind === 'GENERAL' || eligible })),
    lists: eligible ? [{ name: '팬클럽 선예매', destroyAt: iso(Date.parse(sale.saleEndsAt) + DAY) }] : [],
  };
}
