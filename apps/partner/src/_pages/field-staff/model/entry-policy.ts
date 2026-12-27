// SCR-037 회차 입장 정책(재입장)을 지금 바꿀 수 있는지와 거절된 까닭의 글(POL-018, ADR-0536). 마지막 판정은 서버가 한다.
import { isConflict, isProblem, problemMessage, problemName } from '../../../shared/api/problem.ts';
import type { OpsRound } from './ops-rounds.ts';

const LOCK_TEXT = {
  ENTRY_STARTED: '입장이 시작된 회차의 재입장 정책은 바꿀 수 없습니다',
  UNFAVORABLE: '판매가 시작되어 재입장 허용을 거둘 수 없습니다. 구매자에게 불리한 변경은 할 수 없습니다',
} as const;

/** 지금 반대 값으로 바꾸지 못하는 까닭. 바꿀 수 있으면 null이다. 승인된 적 없는 공연은 시각으로 막지 않는다 */
export function entryPolicyLockText(round: Pick<OpsRound, 'openAt' | 'entryOpensAt' | 'startsAt' | 'reentryAllowed'>, isPublic: boolean, nowMs: number): string | null {
  if (!isPublic) return null;
  if (nowMs >= Date.parse(round.entryOpensAt ?? round.startsAt)) return LOCK_TEXT.ENTRY_STARTED;
  if (round.reentryAllowed && round.openAt !== null && nowMs >= Date.parse(round.openAt)) return LOCK_TEXT.UNFAVORABLE;
  return null;
}

/** 답을 잃은 것과 412는 부르는 쪽이 먼저 가른다 */
export function entryPolicyRefusalText(e: unknown): string {
  if (isConflict(e) && problemName(e) === 'sale-setting-locked') return `${isProblem(e) && e.extensions?.reason === 'UNFAVORABLE' ? LOCK_TEXT.UNFAVORABLE : LOCK_TEXT.ENTRY_STARTED}.`;
  if (isConflict(e) && problemName(e) === 'production-suspended') return '판매 중지 중인 공연은 바꿀 수 없습니다.';
  return problemMessage(e, '재입장 정책을 바꾸지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
}
