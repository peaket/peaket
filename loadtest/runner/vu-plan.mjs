// F-08-10-tools-2026-12-14(HOT-500, V-T18): 결제 시나리오의 가상 사용자 수를 시작 전에 확인한다.
// docs/verification.md §3.9 '발생기 지표와 무효 판정': 가상 사용자 상한이 도착률 × 8초 [가정]보다 작으면 시작하지 않는다.
import { UsageError } from './split-compare.mjs';

/** 여정이 길어지면 묶이는 시간 [가정]: 유효 실행의 여정 p99가 7.0·7.2초였다 */
export const JOURNEY_NEED_S = 8;
/** 미리 만들어 두는 예열 몫 [가정]: 기존 run.mjs vuPlan의 결제 perReqS 6초 */
export const PRE_NEED_S = 6;
/** 가상 사용자 하나의 메모리 [가정](run.mjs ASSUMED_VU_MI) */
export const ASSUMED_VU_MI = 2;
/** 발생기 메모리에서 가상 사용자에게 쓰는 몫 [가정](run.mjs vuPlan 0.6) */
export const VU_MEMORY_FRACTION = 0.6;
const PRE_FLOOR = 100;

/**
 * 결제 발생기 한 대의 미리 만들·최대 가상 사용자 수와 필요한 수.
 * - need = ⌈도착률 ÷ 발생기 수 × 8초⌉
 * - 상한 = ⌊메모리Mi × 0.6 ÷ 2Mi⌋(50 이상)
 * - pre = min(상한, max(100, ⌈도착률 ÷ 발생기 수 × 6초⌉))
 * - max = min(상한, max(pre × 4, 400))
 * 상한이 need보다 작으면 UsageError로 모자란 수와 되는 --memory-mi 값을 말한다.
 * @param {{ rate: number, generators: number, memoryMi: number }} o
 * @returns {{ pre: number, max: number, need: number }}
 */
export function paymentVuPlan(o) {
  const { rate, generators, memoryMi } = o ?? {};
  if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0) throw new RangeError(`도착률은 양의 유한한 수다: ${rate}`);
  if (!Number.isSafeInteger(generators) || generators < 1) throw new RangeError(`발생기 수는 1 이상 정수다: ${generators}`);
  if (typeof memoryMi !== 'number' || !Number.isFinite(memoryMi) || memoryMi <= 0) throw new RangeError(`발생기 메모리는 양의 수다: ${memoryMi}`);
  const perGenRate = rate / generators;
  const need = Math.ceil(perGenRate * JOURNEY_NEED_S);
  const memCap = Math.max(50, Math.floor((memoryMi * VU_MEMORY_FRACTION) / ASSUMED_VU_MI));
  const pre = Math.min(memCap, Math.max(PRE_FLOOR, Math.ceil(perGenRate * PRE_NEED_S)));
  const max = Math.min(memCap, Math.max(pre * 4, 400));
  if (memCap < need) {
    const short = need - memCap;
    const minMemoryMi = Math.ceil((need * ASSUMED_VU_MI) / VU_MEMORY_FRACTION);
    throw new UsageError(
      `결제 발생기 일꾼이 모자란다: 한 대에 ${need}명이 필요한데 ${memoryMi}Mi 상한은 ${memCap}명이다(${short}명 모자람). --memory-mi ${minMemoryMi} 이상으로 올린다`,
    );
  }
  return { pre, max, need };
}
