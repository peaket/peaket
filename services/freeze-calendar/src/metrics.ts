// 변경 동결 지표(docs/devops.md §8.2 '지표'). T-30분 점검의 '동결 창 적용'·'진행 중 배포 0건'이 이 값을 읽는다(deploy/platform/observability/rules/freeze.yaml).
import type { Scope } from './calendar.js';

export interface FreezeMetric {
  readonly name: string;
  readonly scope?: Scope;
  readonly value: number;
}

export interface FreezeMetrics {
  push(metrics: readonly FreezeMetric[]): Promise<void>;
}

/** 지표의 시각은 초다 */
export const seconds = (ms: number): number => Math.floor(ms / 1000);

/** 동결 창 안에서 진행 중 롤아웃을 센 뒤의 지표 */
export function guardMetrics(rolloutsInProgress: number, nowMs: number): FreezeMetric[] {
  return [
    { name: 'freeze_rollouts_in_progress', value: rolloutsInProgress },
    { name: 'freeze_guard_last_check_timestamp_seconds', value: seconds(nowMs) },
  ];
}
