// 외부 제공자 호출을 재는 함수(docs/observability.md §5 '외부 의존 신호', ADR-0049, ADR-0653).
// 이 지표의 오류 비율이 1%를 넘으면 SEV2가 울린다(external_dependency_error_ratio_high). 그래서 모든 바깥 호출이 아니라
// 관제가 지켜보는 제공자만 이름을 정해 잰다. 파트너 웹훅처럼 상대 사정으로 실패하는 호출은 넣지 않는다.
import { systemClock } from './clock.js';
import { DEPENDENCY_METRICS } from './metrics.js';

/** 재는 제공자. 결제사는 payment-svc가 결제사별 지표로 따로 잰다 */
export type MeasuredDependency = 'identity-provider' | 'human-check';

const TIMEOUT_ERRORS = new Set(['TimeoutError', 'AbortError']);
const isAnyError = (): boolean => true;

/**
 * 호출 하나를 재고 결과를 그대로 돌려준다(오류도 그대로 던진다).
 * @param isProviderError 던진 오류가 제공자 탓인가. 이용자 탓인 오류를 던지는 호출은 거짓을 돌려줘 ok로 센다
 */
export async function measureDependency<T>(dependency: MeasuredDependency, call: () => Promise<T>, isProviderError: (err: unknown) => boolean = isAnyError): Promise<T> {
  const startedMs = systemClock.monotonicMs();
  let outcome: 'ok' | 'error' | 'timeout' = 'ok';
  try {
    return await call();
  } catch (err) {
    if (err instanceof Error && TIMEOUT_ERRORS.has(err.name)) outcome = 'timeout';
    else if (isProviderError(err)) outcome = 'error';
    throw err;
  } finally {
    DEPENDENCY_METRICS.requests.inc({ dependency, outcome });
    DEPENDENCY_METRICS.duration.observe({ dependency }, Math.max(0, systemClock.monotonicMs() - startedMs) / 1_000);
  }
}
