// 회차 일정과 거기서 나오는 조사 기한: 원천 보존 끝, 표 취소 마감, 공연 시작.
import type { SaleScheduleSource } from '../../readiness/index.js';
import { problem } from '../domain/investigation.js';

export async function scheduleOf(source: SaleScheduleSource, eventId: string) {
  const schedule = await source.get(eventId);
  if (!schedule) throw problem('not-found', 404, '회차를 찾을 수 없습니다');
  return schedule;
}

/** 조사 원천(리플레이·연결 그래프) 보존 끝: 판매 끝 + 31일. 지나면 원천을 읽지 않고 410이다 */
export function sourceExpiresAt(schedule: { saleEndsAtMs: number }): number {
  return schedule.saleEndsAtMs + 31 * 86_400_000;
}

/** 표 취소 마감: 판매 끝 2시간 전. 이 뒤로는 취소 조치를 요청할 수 없다 */
export function cancelDeadlineAt(schedule: { saleEndsAtMs: number }): number {
  return schedule.saleEndsAtMs - 2 * 3_600_000;
}

/** 공연 시작 [가정]: 판매 끝 + 24시간. 소명 기한은 이보다 앞이어야 한다 */
export function showStartsAt(schedule: { saleEndsAtMs: number }): number {
  return schedule.saleEndsAtMs + 24 * 3_600_000;
}
