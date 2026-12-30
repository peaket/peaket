// 명령 4(대역 차단)·5(봇 판정 강도)를 건 뒤 진짜 사람까지 막고 있지 않은지 보는 값(control-tower §3 '명령 4·5 효과 줄', C-T33, ADR-0069, ADR-0678 결정 2).
import type { Command } from './command.js';

/** 견줄 앞 구간: 걸기 전 5분 */
const BEFORE_MS = 5 * 60_000;
/** 효과를 보이고 경보를 볼 뒤 구간: 건 뒤 10분 [가정] */
export const EFFECT_WINDOW_MS = 10 * 60_000;
/** 추가 검증 통과율이 이보다 많이 떨어지면 경보(10%p [가정]) */
export const PASS_RATE_DROP_LIMIT = 0.1;
/** 건 뒤 이의 제기가 이보다 많으면 경보(10분에 5건 [가정]) */
export const OBJECTION_LIMIT = 5;
export const BLOCK_EFFECT_ALERT = 'block-effect-people';

export interface TimeRange {
  readonly fromMs: number;
  readonly toMs: number;
}

/** 한 구간의 값. 나눌 수(판정·제출)가 없으면 비율은 null이다 */
export interface EffectMeasurement {
  /** 대기열 진입 판정 가운데 추가 검증으로 보낸 비율. 엣지에서 막은 요청은 서버에 오지 않아 들어 있지 않다 */
  readonly blockedRatio: number | null;
  /** 추가 검증을 낸 사람 가운데 통과한 비율 */
  readonly passRate: number | null;
  /** 받은 이의 제기 수 */
  readonly objections: number | null;
}

export interface CommandEffect {
  readonly appliedAtMs: number;
  readonly measuredAtMs: number;
  readonly before: EffectMeasurement;
  readonly after: EffectMeasurement;
  /** 차단이 사람을 막고 있을 수 있는가(경보 기준) */
  readonly isBlockingPeople: boolean;
}

/** 견줄 두 구간. 효과를 볼 명령이 아니거나, 아직 걸리지 않았거나, 건 지 10분이 지났으면 undefined */
export function effectRangesOf(c: Command, nowMs: number): { readonly appliedAtMs: number; readonly before: TimeRange; readonly after: TimeRange } | undefined {
  if (c.type !== 'BLOCK_ASN_IP' && c.type !== 'BOT_LEVEL') return undefined;
  // 명령 5는 설정 사건이라 받는 서비스가 모두 적용한 것을 확인한 뒤에 센다
  const isApplied = c.state === 'ACKED' && (c.type === 'BLOCK_ASN_IP' || c.delivery?.applyStatus === 'CONFIRMED');
  const appliedAtMs = c.ackedAtMs;
  if (!isApplied || appliedAtMs === undefined || nowMs <= appliedAtMs || nowMs > appliedAtMs + EFFECT_WINDOW_MS) return undefined;
  return { appliedAtMs, before: { fromMs: appliedAtMs - BEFORE_MS, toMs: appliedAtMs }, after: { fromMs: appliedAtMs, toMs: nowMs } };
}

export function isBlockingPeople(before: EffectMeasurement, after: EffectMeasurement): boolean {
  // 0.9 − 0.8처럼 소수 오차로 경계를 넘지 않게 만분율로 견준다
  const dropBp = before.passRate === null || after.passRate === null ? 0 : Math.round((before.passRate - after.passRate) * 10_000);
  return dropBp > PASS_RATE_DROP_LIMIT * 10_000 || (after.objections ?? 0) > OBJECTION_LIMIT;
}
