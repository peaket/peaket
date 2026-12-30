// 명령 3·11 사후 검토 보고서의 ★ 영향 가운데 지표로 세는 칸(control-tower §6 '사후 검토 보고서의 항목' 5), ADR-0678 결정 3).
import type { TimeRange } from './command-effect.js';

export type StopCommandType = 'KILL_SWITCH' | 'AUTOMATION_STOP';

/** 정지 구간(정지부터 재개까지, 재개 전이면 지금까지)의 값. 읽었지만 표본이 없는 칸은 빠진다 */
export interface StopImpact {
  /** 정지 동안 승인된 결제 수 */
  readonly completedPayments?: number;
  /** 동시 입장 목표가 달라진 회차 */
  readonly admissionTargets?: readonly { readonly eventId: string; readonly before: number; readonly after: number }[];
  /** 여정마다 최근 70분에 허용한 실패와 쓴 실패(정지할 때 → 끝) */
  readonly errorBudget?: readonly { readonly journey: string; readonly allowed: number; readonly usedBefore: number; readonly usedAfter: number }[];
  /** 차례 전에 입장한 수(늘 0이어야 한다) */
  readonly preTurnAdmissions?: number;
  /** 실제 대기 ÷ 처음 보인 예상 대기의 90번째 백분위(1이면 꼭 맞다) */
  readonly etaRatioP90?: number;
}

export interface StopRange extends TimeRange {
  readonly type: StopCommandType;
  /** 정지한 회차. 비면 모든 회차 */
  readonly eventIds: readonly string[];
}

/** 지표로 채우는 칸과, 그 값을 가진 원천이 아직 없는 칸 */
export const STOP_IMPACT_KEYS: Readonly<Record<StopCommandType, { readonly measured: readonly (keyof StopImpact)[]; readonly notCounted: readonly string[] }>> = {
  KILL_SWITCH: { measured: ['completedPayments'], notCounted: ['blockedHolds', 'blockedPaymentAttempts', 'waitingDuringStop'] },
  AUTOMATION_STOP: { measured: ['admissionTargets', 'errorBudget', 'preTurnAdmissions', 'etaRatioP90'], notCounted: [] },
};
