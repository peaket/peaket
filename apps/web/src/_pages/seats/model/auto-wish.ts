// 좌석 화면에서 고르는 자동 배정 희망 조건의 기본값과 검사(d5 §5.10 ⑦, ADR-0212 결정 1). 대기실의 같은 규칙은 queue-room/src/live/preference.ts다.
import type { Wish } from './booking-runtime';

type Tiers = readonly { tierId: string }[];

/** 처음 값: 첫 등급 1매, 휠체어석·2순위·분리 허용 없음. 등급이 없으면 null */
export function defaultWish(tiers: Tiers): Wish | null {
  const first = tiers[0];
  return first ? { firstTierId: first.tierId, count: 1, wheelchair: false, allowSplit: false } : null;
}

/** 그 회차의 등급이고 매수가 1~한도 정수이며 2순위가 1순위와 다른가 */
export function validWish(w: Wish, tiers: Tiers, limit: number): boolean {
  const has = (id: string) => tiers.some((t) => t.tierId === id);
  return has(w.firstTierId) && Number.isInteger(w.count) && w.count >= 1 && w.count <= limit && (w.secondTierId === undefined || (has(w.secondTierId) && w.secondTierId !== w.firstTierId));
}
