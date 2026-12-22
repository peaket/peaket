// SCR-027 실제 공연의 회차 고르기 값(d5 §6.10). 서버의 회차를 하위 탭이 고르는 목록으로 바꾸고, 처음 고를 회차를 정한다.
import type { PartnerHomeEvent } from '@/shared/api/partner-live';
import { kstStamp } from '@/shared/lib/kst';

export interface SettlementRound {
  eventId: string;
  /** '10/25(일) 18:00 KST'. 취소된 회차는 뒤에 ' · 취소됨'이 붙는다 */
  label: string;
}

/** 시작 시각 순. 계약은 응답의 차례를 정하지 않는다. 취소된 회차도 정산·환불을 보아야 하므로 빼지 않는다 */
export function settlementRoundsOf(events: readonly Pick<PartnerHomeEvent, 'eventId' | 'startsAt' | 'status'>[]): SettlementRound[] {
  return [...events]
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))
    .map((e) => ({ eventId: e.eventId, label: `${kstStamp(e.startsAt)}${e.status === 'CANCELLED' ? ' · 취소됨' : ''}` }));
}

/** 주소의 ?round=가 이 공연의 회차면 그 회차, 아니면 첫 회차다. 회차가 없으면 undefined */
export function startRoundOf(rounds: readonly SettlementRound[], round: string | undefined): string | undefined {
  return (rounds.find((r) => r.eventId === round) ?? rounds[0])?.eventId;
}
