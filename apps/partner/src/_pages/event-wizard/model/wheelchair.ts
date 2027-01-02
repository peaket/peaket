// 저장된 좌석맵의 휠체어석 수와 기준(FR-023, d5 §6.3 5단계 '휠체어석 확인'). 서버가 판매 승인 때 세는 것과 같은 검사기를 쓴다.
import { wheelchairSummaryOf, type CheckSection, type WheelchairSummary } from '@peaket/validation/seatmap-checks';

/** 좌석이 없거나 좌석맵을 아직 만들지 않았으면 null이다 */
export function wheelchairOf(layout: Record<string, unknown> | null): WheelchairSummary | null {
  const sections = (layout?.sections ?? []) as readonly CheckSection[];
  const summary = wheelchairSummaryOf(sections);
  return summary.totalSeats === 0 ? null : summary;
}

const seats = (n: number): string => `${n.toLocaleString('ko-KR')}석`;

export const wheelchairText = (s: WheelchairSummary): string => `휠체어석 ${seats(s.wheelchairSeats)} · 기준 ${seats(s.requiredSeats)} 이상 · 위치 확인 ${seats(s.locationCheckSeats)}`;

export const isShort = (s: WheelchairSummary): boolean => s.wheelchairSeats < s.requiredSeats;
