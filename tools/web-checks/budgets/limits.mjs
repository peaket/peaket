// 예산 한도 계산(docs/frontend.md §5.8, BUILD_ORDER BAS-220). 숫자 판정만 두어 node --test로 따로 시험한다.

/** 예산을 넘은 경로가 기준선보다 더 커져도 되는 여유(kB) [가정]. wbs 7.5.2에서 예산을 다시 정할 때까지만 쓴다 */
export const JS_OVER_BUDGET_MARGIN = 1;

/** 공개 DSN이 있는 빌드에만 첫 JS에 남는 오류 시작 조각의 몫(kB, gzip) [가정]. 예산 검사는 DSN 없는 빌드를 재므로 잰 값에 더해 본다(§5.8 '관측 라이브러리의 몫') */
export const ERROR_STARTER_KB = 0.5;

/** 첫 JS 한도: 예산 안이면 예산, 기준선(예산을 넘은 경로의 잰 값)이 있으면 그 값 + 여유 */
export function jsLimit(budget, baseline) {
  if (typeof budget !== 'number') throw new TypeError('예산이 없다');
  if (baseline === undefined) return budget;
  if (!(baseline > budget)) throw new Error(`기준선 ${baseline}kB는 예산 ${budget}kB를 넘은 경로에만 둔다`);
  return Math.round((baseline + JS_OVER_BUDGET_MARGIN) * 100) / 100;
}

/** Lighthouse를 주소마다 다섯 번 [가정] 잰다(작은 차례로 늘어놓은 셋째 값, 곧 가운데 값으로 판정한다, docs/frontend.md §5.8 'Lighthouse CI', BAT-174) */
export const RUNS = 5;

/**
 * 적재 지표가 목표를 넘은 주소가 기준선보다 더 나빠져도 되는 여유 [가정]: 시간은 25%, CLS는 0.02.
 * 같은 빌드도 CI 러너가 바뀌면 가운데 값이 13~16% 달라졌다(실행 42504480557과 42506948850, 2026-11-09). 그보다 넓어야 큰 회귀만 잡고 흔들림에 깨지지 않는다
 */
export const LOAD_MARGIN = { ms: 0.25, cls: 0.02 };

/**
 * 적재 지표 한도. 목표가 있으면 목표(넘은 주소는 기준선 + 여유), 목표가 없으면(§5.8 그 행에 LCP가 없다) 잰 값(기준선) + 여유로 회귀만 막는다
 * @param {number | undefined} target
 * @param {number | undefined} baseline
 * @param {'lcpMs' | 'cls' | 'tbtMs'} kind
 */
export function loadLimit(target, baseline, kind) {
  if (target === undefined) {
    if (typeof baseline !== 'number') throw new TypeError(`${kind} 목표가 없는 주소는 기준선이 있어야 한다`);
  } else if (baseline === undefined) {
    return target;
  } else if (!(baseline > target)) {
    throw new Error(`${kind} 기준선 ${baseline}은 목표 ${target}를 넘은 주소에만 둔다`);
  }
  return kind === 'cls' ? Math.round((baseline + LOAD_MARGIN.cls) * 1000) / 1000 : Math.round(baseline * (1 + LOAD_MARGIN.ms));
}

/**
 * Lighthouse 실행 여럿의 가운데 값(짝수면 가운데 둘의 평균)
 * @param {number[]} xs
 */
export function median(xs) {
  if (xs.length === 0) throw new Error('값이 없다');
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/**
 * 세 적재 지표의 값이나 한도
 * @typedef {{ lcpMs: number, cls: number, tbtMs: number }} LoadMetrics
 */

/**
 * 총 차단 시간만 한도를 넘었는가. 그때만 한 번 더 잰다(docs/frontend.md §5.8 '총 차단 시간은 넘으면 한 번 더 잰다').
 * LCP나 CLS도 넘었으면 이미 실패라 다시 재지 않는다. 한도와 같은 값은 넘은 것이 아니다
 * @param {LoadMetrics} median
 * @param {LoadMetrics} limit
 */
export function needsTbtRetry(median, limit) {
  return median.tbtMs > limit.tbtMs && median.lcpMs <= limit.lcpMs && median.cls <= limit.cls;
}

/**
 * 판정에 쓸 값. 다시 쟀으면 총 차단 시간만 두 값 가운데 작은 값이라 두 번 모두 넘을 때만 한도를 넘는다. LCP·CLS는 늘 첫 번째 값이다
 * @param {LoadMetrics} first
 * @param {LoadMetrics | null | undefined} second
 * @returns {LoadMetrics}
 */
export function finalMedian(first, second) {
  return second ? { ...first, tbtMs: Math.min(first.tbtMs, second.tbtMs) } : first;
}

/**
 * 화면 하나를 재고, 총 차단 시간만 한도를 넘었으면 한 번만 더 잰다. 두 번의 회차와 가운데 값을 모두 돌려준다
 * @template Run
 * @param {() => Promise<{ runs: Run[], median: LoadMetrics }>} measure 다섯 번(RUNS)을 한 묶음으로 잰다
 * @param {LoadMetrics} limit
 */
export async function measureWithRetry(measure, limit) {
  const first = await measure();
  const second = needsTbtRetry(first.median, limit) ? await measure() : null;
  return {
    runs: first.runs,
    retryRuns: second?.runs ?? [],
    firstMedian: first.median,
    retryMedian: second?.median ?? null,
    median: finalMedian(first.median, second?.median),
  };
}
