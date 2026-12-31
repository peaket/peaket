// 고른 회차를 사람이 알아보는 글: 공연 이름과 KST 공연 시각, 지금 어느 때인지(ADR-0650)
import type { OpsEventItem } from '@peaket/api-client/model';
import { kstDateTime } from '@/shared/lib/kst';

type Times = Pick<OpsEventItem, 'openAt' | 'saleEndsAt' | 'startsAt' | 'status'>;
export type EventPhase = '취소됨' | '연기됨' | '판매 전' | '판매 중' | '공연 전' | '공연 시작 뒤';

export function eventPhaseOf(event: Times, nowMs: number): EventPhase {
  if (event.status === 'CANCELLED') return '취소됨';
  if (event.status === 'POSTPONED') return '연기됨';
  if (nowMs < Date.parse(event.openAt)) return '판매 전';
  if (nowMs < Date.parse(event.saleEndsAt)) return '판매 중';
  if (nowMs < Date.parse(event.startsAt)) return '공연 전';
  return '공연 시작 뒤';
}

/** 'LUMEN 콘서트 · 10/25(일) 18:00 KST' */
export const eventLabelOf = (event: Pick<OpsEventItem, 'title' | 'startsAt'>): string => `${event.title} · ${kstDateTime(event.startsAt)}`;

/** 예정된 추가 오픈 시각(ADR-0707). 없거나 지났으면 null */
export const extraOpenTextOf = (event: Pick<OpsEventItem, 'extraOpenAt'>, nowMs: number): string | null =>
  event.extraOpenAt !== undefined && nowMs < Date.parse(event.extraOpenAt) ? `추가 오픈 ${kstDateTime(event.extraOpenAt)}` : null;

/** 이름을 아직 모르거나 찾지 못한 회차. ID 전체를 보이지 않고 끝자리만 적는다 */
export const unknownEventLabel = (eventId: string): string => `회차 …${eventId.slice(-8)}`;
