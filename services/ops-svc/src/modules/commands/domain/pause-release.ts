// 입장 일시정지(명령 2)를 끝날 시각에 여는 규칙(ADR-0719 결정 2, ADR-0721, docs/features/control-tower.md §3 명령 2).
// 시간이 지났다고 열지 않는다. 핵심 지표가 모두 정상일 때만 열고, 하나라도 나쁘거나 읽지 못하면 멈춘 채 둔다.
import type { Command } from './command.js';

/**
 * 열지 못한 까닭. SERVERS 대기·구매·결제 서버, DATASTORES 저장소, PAYMENT_PROVIDER 결제사, ERROR_RATE 입장부터 결제까지의 실패 비율,
 * INCIDENTS 걸린 SEV1 경보, READINESS 진행 불가로 판정한 판매 전 점검, SENDING 여는 명령이 입장 제어에 닿지 않음
 */
export const PAUSE_RELEASE_PROBLEM_KEYS = ['SERVERS', 'DATASTORES', 'PAYMENT_PROVIDER', 'ERROR_RATE', 'INCIDENTS', 'READINESS', 'SENDING'] as const;
export type PauseReleaseProblemKey = (typeof PAUSE_RELEASE_PROBLEM_KEYS)[number];

/** 지표 창고에서 읽는 것(나머지 둘은 판정 기록과 보내기에서 나온다) */
export const CORE_METRIC_KEYS = ['SERVERS', 'DATASTORES', 'PAYMENT_PROVIDER', 'ERROR_RATE', 'INCIDENTS'] as const satisfies readonly PauseReleaseProblemKey[];
export type CoreMetricKey = (typeof CORE_METRIC_KEYS)[number];

export interface PauseReleaseProblem {
  readonly key: PauseReleaseProblemKey;
  /** BAD는 나쁜 값을 읽었다, UNKNOWN은 읽지 못했다 */
  readonly status: 'BAD' | 'UNKNOWN';
}

/** 열지 못해 멈춘 채 둔 기록 */
export interface PauseReleaseHold {
  readonly sinceMs: number;
  readonly problems: readonly PauseReleaseProblem[];
}

/** 핵심 지표 읽기. 값이 없는 지표는 빠진다. 지표 창고에 닿지 못하면 던진다 */
export interface CoreMetrics {
  healthy(nowMs: number): Promise<ReadonlyMap<CoreMetricKey, boolean>>;
}

/** 진행 불가로 판정해 멈춘 회차의 필수 점검이 아직 통과하지 못했는가. 그런 회차가 아니거나 모두 통과했으면 undefined. 읽지 못하면 던진다 */
export interface NoGoCheck {
  unmet(q: { readonly eventId: string; readonly pausedAtMs: number; readonly nowMs: number }): Promise<PauseReleaseProblem['status'] | undefined>;
}

/** 끝날 시각이 지났는데 아직 멈춰 있는 입장 일시정지인가 */
export const isPauseDue = (c: Pick<Command, 'type' | 'state' | 'expiresAtMs'>, nowMs: number): boolean =>
  c.type === 'ADMISSION_PAUSE' && c.state === 'ACKED' && c.expiresAtMs !== undefined && c.expiresAtMs <= nowMs;

const textOf = (problems: readonly PauseReleaseProblem[]): string => problems.map((p) => `${p.key}:${p.status}`).join();
export const sameProblems = (a: readonly PauseReleaseProblem[], b: readonly PauseReleaseProblem[]): boolean => textOf(a) === textOf(b);

/** 읽은 지표에서 정상이 아닌 것만 고른다. 값이 없으면 정상으로 보지 않는다 */
export const coreMetricProblems = (read: ReadonlyMap<CoreMetricKey, boolean>): PauseReleaseProblem[] =>
  CORE_METRIC_KEYS.filter((key) => read.get(key) !== true).map((key) => ({ key, status: read.has(key) ? 'BAD' : 'UNKNOWN' }));
