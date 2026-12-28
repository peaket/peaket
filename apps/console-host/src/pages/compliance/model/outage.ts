// 공격으로 생긴 장애의 지속 시간 글(d5 §7.5 '장애 지속 시간 자동 표시'). 시작과 끝은 관제 지표가 채운다.
import { kstExact } from '@/shared/lib/kst';

const MINUTE_MS = 60_000;

function durationText(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / MINUTE_MS));
  const hours = Math.floor(minutes / 60);
  return hours > 0 ? `${hours}시간 ${minutes % 60}분` : `${minutes}분`;
}

/** 시작이 없으면 장애가 이어지는 것이 아니라 기록이 없는 것이다 */
export function outageText(startedAt: string, endedAt: string, nowMs: number): string {
  const start = Date.parse(startedAt);
  if (!Number.isFinite(start)) return '기록된 장애가 없습니다';
  const end = Date.parse(endedAt);
  if (!Number.isFinite(end)) return `${durationText(nowMs - start)}째 이어지는 중 (${kstExact(startedAt)}부터)`;
  return `${durationText(end - start)} (${kstExact(startedAt)} ~ ${kstExact(endedAt)})`;
}
