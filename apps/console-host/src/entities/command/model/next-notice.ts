// 대기실 공지에 붙일 '다음 안내 시각'의 선택지(명령 7, ADR-0709). 운영자는 시각만 고르고 문장은 서버가 채운다.
import { kstClock } from '@/shared/lib/kst';

const MINUTE_MS = 60_000;
/** 서버가 받는 단위(openapi Command.params LOBBY_BANNER.nextNoticeAt) */
const STEP_MS = 5 * MINUTE_MS;
/** 지금부터 몇 분 뒤쯤인가 [가정]. 첫 두 시간은 20분마다 알리라는 권고를 따라 앞쪽을 촘촘히 둔다 */
const AHEAD_MINUTES = [10, 20, 30, 45, 60, 90, 120] as const;

export interface NextNoticeChoice {
  /** ISO 시각 */
  at: string;
  label: string;
}

/** 고른 뒤 시간이 흘러 선택지에서 빠진 시각도 이 글로 보인다 */
export const nextNoticeLabelOf = (at: string): string => kstClock(at);

/** 5분 단위로 올린 시각이라 '약 n분 뒤'라고 적는다 */
export function nextNoticeChoices(nowMs: number): NextNoticeChoice[] {
  return AHEAD_MINUTES.map((minutes) => {
    const at = new Date(Math.ceil((nowMs + minutes * MINUTE_MS) / STEP_MS) * STEP_MS).toISOString();
    return { at, label: `${kstClock(at)} (약 ${minutes}분 뒤)` };
  });
}
