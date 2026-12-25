// 보전 표시(ADR-0586, docs/data.md §6): 분쟁·수사가 끝날 때까지 기한이 지나도 지우지 않는다. 굿즈 수령인과 소명 본문이 대상이다.
export const RETENTION_TARGET_KINDS = ['MERCH_ORDER', 'APPEAL'] as const;
export type RetentionTargetKind = (typeof RETENTION_TARGET_KINDS)[number];
export const RETENTION_HOLD_REASONS = ['DISPUTE', 'INVESTIGATION'] as const;
export type RetentionHoldReason = (typeof RETENTION_HOLD_REASONS)[number];
/** SEPARATED는 탈퇴한 회원의 것이라 보존 전용 표로 옮긴 상태다. ERASED는 지울 개인정보가 남지 않은 상태다 */
export type RetentionTargetState = 'NOT_FOUND' | 'ERASED' | 'PRESENT' | 'SEPARATED';

export interface RetentionTarget {
  readonly state: RetentionTargetState;
  readonly targetId: string | null;
  readonly hold: RetentionHoldReason | null;
}

export interface RetentionHolds {
  /** ID나 사람이 읽는 번호로 찾는다 */
  find(kind: RetentionTargetKind, ref: string): Promise<RetentionTarget>;
  /** 걸거나(사유) 푼다(null). 이미 지웠거나 없는 대상에는 걸지 않고 그 상태를 돌려준다 */
  set(kind: RetentionTargetKind, targetId: string, hold: RetentionHoldReason | null): Promise<RetentionTarget>;
}
