// FE-T27 장시간 실행의 계획(순수 함수): 언제 재고, 언제 조작하고, 언제 숨기고, 언제 경보를 쏟는지.
// 길이·횟수의 정본은 docs/frontend.md §5.17 FE-T27 행과 'FE-T27 재는 법'이고, plan.test.mjs가 그 글과 견준다.
const SEC = 1_000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;

/** 한 바퀴에서 옮기는 사이. 떠난 위젯의 구독이 빠지는 10초보다 길다 */
export const STEP_MS = 12 * SEC;
/** 한 바퀴: 여섯 번 옮기고(사이 다섯 번), 첫 회차의 주소로 되돌려 값이 오기까지 */
const CYCLE_MS = 5 * STEP_MS + 15 * SEC;

/** 정식 실행의 길이와 횟수 */
export const TARGETS = Object.freeze({
  console: Object.freeze({
    durationMs: 4 * HOUR,
    warmupMs: 30 * MIN,
    sampleEveryMs: 5 * MIN,
    cycles: 20,
    hides: 20,
    hideMs: 40 * SEC,
    burst: Object.freeze({ startMs: 10 * MIN, endMs: 11 * MIN, perSecond: 20 }),
  }),
  partner: Object.freeze({
    durationMs: 8 * HOUR,
    warmupMs: 30 * MIN,
    sampleEveryMs: 5 * MIN,
    cycles: 0,
    hides: 20,
    hideMs: 2 * MIN,
    burst: null,
  }),
});

/**
 * 표본 사이의 칸 가운데 count개를 처음 빼는 시간 뒤부터 끝까지 고르게 골라, 그 칸의 시작 시각을 준다.
 * 칸 안에만 일을 두면 표본과 겹치지 않는다
 */
function spreadSlots({ durationMs, warmupMs, sampleEveryMs }, count) {
  const slots = (durationMs - warmupMs) / sampleEveryMs;
  return Array.from({ length: count }, (_, i) => warmupMs + Math.floor(((i + 0.5) * slots) / count) * sampleEveryMs);
}

function fullPlan(target) {
  const t = TARGETS[target];
  const cycles = spreadSlots(t, t.cycles).map((at) => ({ atMs: at + 15 * SEC, durationMs: CYCLE_MS }));
  // 관제는 바퀴가 끝난 뒤 같은 칸에서 한 번 숨기고, 파트너는 고른 칸마다 한 번 숨긴다
  const hideStarts = target === 'console' ? cycles.map((c) => c.atMs + c.durationMs + 30 * SEC) : spreadSlots(t, t.hides).map((at) => at + MIN);
  return {
    durationMs: t.durationMs,
    warmupMs: t.warmupMs,
    sampleMs: Array.from({ length: t.durationMs / t.sampleEveryMs }, (_, i) => (i + 1) * t.sampleEveryMs),
    burst: t.burst && { ...t.burst },
    cycles,
    hides: hideStarts.map((atMs) => ({ atMs, durationMs: t.hideMs })),
  };
}

/** 연기 확인: 하네스가 도는지만 본다. 판정하지 않는다 */
const SMOKE = {
  console: () => ({
    durationMs: 6 * MIN,
    warmupMs: 40 * SEC,
    sampleMs: [45, 150, 205, 310, 358].map((s) => s * SEC),
    // 경보 목록의 상한(500건)에 닿는 길이
    burst: { startMs: 5 * SEC, endMs: 35 * SEC, perSecond: TARGETS.console.burst.perSecond },
    cycles: [50, 210].map((s) => ({ atMs: s * SEC, durationMs: CYCLE_MS })),
    hides: [155, 312].map((s) => ({ atMs: s * SEC, durationMs: TARGETS.console.hideMs })),
  }),
  partner: () => ({
    durationMs: 5 * MIN,
    warmupMs: 40 * SEC,
    // 값이 1분마다 바뀌므로 그보다 조금 길게 둔다. 잇단 표본 셋이 같은 값이 되는 일이 없다
    sampleMs: [40, 105, 170, 235, 300].map((s) => s * SEC),
    burst: null,
    cycles: [],
    hides: [50, 180].map((s) => ({ atMs: s * SEC, durationMs: 20 * SEC })),
  }),
};

/**
 * 실행 계획. 시각은 모두 시작부터의 밀리초다. 길이를 바꾸는 길은 두지 않는다
 * @param {{ target: 'console' | 'partner', mode: 'full' | 'smoke' }} o
 */
export function buildPlan({ target, mode }) {
  if (!Object.hasOwn(TARGETS, target ?? '')) throw new Error(`모르는 대상: ${target}(console·partner)`);
  if (mode !== 'full' && mode !== 'smoke') throw new Error(`모르는 방식: ${mode}(full·smoke)`);
  return { target, mode, ...(mode === 'full' ? fullPlan(target) : SMOKE[target]()) };
}

/** 조작하거나 숨긴 구간을 뺀 나머지. 화면이 첫 회차의 판매 중 탭(파트너는 보이는 화면)에 머무는 때다 */
export function steadyWindows(plan) {
  const busy = [...plan.cycles, ...plan.hides].sort((a, b) => a.atMs - b.atMs);
  const starts = [0, ...busy.map((b) => b.atMs + b.durationMs)];
  const ends = [...busy.map((b) => b.atMs), plan.durationMs];
  return starts.map((startMs, i) => ({ startMs, endMs: ends[i] }));
}

/** 계획대로면 화면이 조회할 횟수(파트너): 보이기 시작할 때 한 번, 그 뒤 간격마다 한 번 */
export function expectedPolls(plan, intervalMs) {
  return steadyWindows(plan).reduce((sum, w) => sum + 1 + Math.floor((w.endMs - w.startMs) / intervalMs), 0);
}
