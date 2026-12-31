// AI 사용료(docs/features/analytics.md §8.6.6). 100만 분의 1달러 단위의 정수로 센다. 값은 2026-12-31에 두 회사의 가격표에서 확인했다.
export interface TokenUse {
  /** 캐시에 없던 입력 */
  readonly input: number;
  readonly cachedInput: number;
  /** 캐시에 새로 쓴 입력(Claude만) */
  readonly cacheWrite: number;
  readonly output: number;
}

export const NO_TOKENS: TokenUse = { input: 0, cachedInput: 0, cacheWrite: 0, output: 0 };

/** 100만 토큰의 값(달러) */
interface Price {
  readonly input: number;
  readonly cachedInput: number;
  readonly cacheWrite: number;
  readonly output: number;
}

const PRICES: Readonly<Record<string, Price>> = {
  // 붐비는 때의 값으로 센다. 한가한 때는 절반이라 실제보다 많이 센 쪽이다
  'deepseek-flash': { input: 0.3, cachedInput: 0.006, cacheWrite: 0, output: 1.2 },
  'deepseek-v4-pro': { input: 1.32, cachedInput: 0.044, cacheWrite: 0, output: 3.96 },
  'claude-opus-5-6': { input: 4, cachedInput: 0.2, cacheWrite: 5, output: 20 },
  'claude-opus-5-5': { input: 4, cachedInput: 0.2, cacheWrite: 5, output: 20 },
};
/** 값을 모르는 모델은 가장 비싼 값으로 센다. 싸게 세면 상한이 늦게 걸린다 */
const UNKNOWN_MODEL: Price = { input: 10, cachedInput: 10, cacheWrite: 12.5, output: 50 };

export function costMicros(model: string, use: TokenUse): number {
  const p = PRICES[model] ?? UNKNOWN_MODEL;
  return Math.ceil(use.input * p.input + use.cachedInput * p.cachedInput + use.cacheWrite * p.cacheWrite + use.output * p.output);
}

export const dollars = (amount: number): number => amount * 1_000_000;

export interface SpendLimits {
  readonly sqlMicros: number;
  readonly totalMicros: number;
}
export interface MonthSpend {
  readonly routerMicros: number;
  readonly sqlMicros: number;
}
export const canSpend = (spent: MonthSpend, limits: SpendLimits): boolean => spent.routerMicros + spent.sqlMicros < limits.totalMicros;
export const canSpendOnSql = (spent: MonthSpend, limits: SpendLimits): boolean => canSpend(spent, limits) && spent.sqlMicros < limits.sqlMicros;
