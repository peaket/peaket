// 재평가 대기 격리의 규칙 값(F-04-21-consume, OPS-250, docs/features/bot-defense.md §8·§13 B-T12, docs/data.md §3).
// 상한은 10분 칸의 재평가 격리 수가 floor(지금 대기 인원 × 0.5%)에 닿으면 더 격리하지 않는 것이다.
export const REASSESS_WINDOW_MS = 600_000;
/** 상한 분모(1,000)와 분자(5) */
export const REASSESS_CAP_NUM = 5;
export const REASSESS_CAP_DEN = 1_000;
/** 격리 표시(ZSET·Hash)의 수명은 10분 칸의 두 배인 20분 [가정](docs/data.md §3) */
export const REASSESS_MARK_TTL_MS = 2 * REASSESS_WINDOW_MS;

export type ReassessPattern = 'DEVICE_SHARE' | 'BEHAVIOR_REPLAY';
export type IsolationResult = 'ISOLATED' | 'NOT_WAITING' | 'ALREADY_ISOLATED' | 'CAP_REACHED';

/** R1 기기 공유 → RAPID_REQUESTS, R2 행동 요약값 복제 → SHARED_PATTERN(queue.proto 20행, trust.proto 120~131행) */
export function reasonOfPattern(pattern: ReassessPattern): 'RAPID_REQUESTS' | 'SHARED_PATTERN' {
  return pattern === 'DEVICE_SHARE' ? 'RAPID_REQUESTS' : 'SHARED_PATTERN';
}

/** floor(대기 인원 × 5 / 1000). 음수는 0으로 본다 */
export function capOf(waiting: number): number {
  const n = Number.isFinite(waiting) ? Math.max(0, Math.floor(waiting)) : 0;
  return Math.floor((n * REASSESS_CAP_NUM) / REASSESS_CAP_DEN);
}

/** 대기 기록의 종류. 번호가 없으면 seq=0이다(로비·묶음) */
export type WaitingKind = 'NUMBER' | 'LOBBY' | 'BATCH';

export interface WaitingEntry {
  readonly kind: WaitingKind;
  readonly seq: number;
  readonly fieldHash: string;
}

export type WaitingLookup = { readonly kind: 'WAITING'; readonly entry: WaitingEntry } | { readonly kind: 'NOT_WAITING' };

export interface IsolationApplied {
  readonly result: IsolationResult;
  readonly waiting: number;
  readonly isolations: number;
  readonly cap: number;
  /** ISOLATED일 때 verify에 쓴 값. 보정이 같은 값일 때만 지운다 */
  readonly writtenVerify?: string;
}
