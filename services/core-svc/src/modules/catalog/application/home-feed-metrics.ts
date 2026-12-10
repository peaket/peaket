// 홈 피드 로그·지표(docs/features/search.md §2.4 '로그·지표로 알린다', IR-07).
// - home_feed_source_failed_total{source}: search_document 계열 원천이 실패해 홈이 503이 된 수(documents·places)
// - home_feed_source_degraded_total{source}: 배너·테마 원천이 실패해 그 줄만 빈 수(banners·themes)
// - home_cache_invalidate_failed_total{target}: 홈 캐시 무효화 실패 수(cdn·next)
// - home_cache_web_unconfigured_total{reason}: apps/web 재검증 값이 없어 닫힌 대역으로 남은 수(url·token)
// 포트·토큰은 어댑터도 쓰므로 domain/home-metrics-ports에 있다. 서비스 프로세스(main.ts)가 한 벌을 등록한다.
import { Counter, type Registry } from '@peaket/platform';
import { HOME_FEED_METRICS, type HomeFeedMetricsPort } from '../domain/home-metrics-ports.js';

export { HOME_FEED_METRICS };

export class HomeFeedMetrics implements HomeFeedMetricsPort {
  readonly #failed = new Counter({
    name: 'home_feed_source_failed_total',
    help: 'search_document 계열 원천 실패로 홈이 503이 된 수(source: documents·places)',
    labelNames: ['source'] as const,
    registers: [],
  });
  readonly #degraded = new Counter({
    name: 'home_feed_source_degraded_total',
    help: '배너·테마 원천 실패로 그 줄만 빈 수(source: banners·themes)',
    labelNames: ['source'] as const,
    registers: [],
  });
  readonly #cacheFailed = new Counter({
    name: 'home_cache_invalidate_failed_total',
    help: '홈 캐시 무효화 실패 수(target: cdn·next)',
    labelNames: ['target'] as const,
    registers: [],
  });
  readonly #webUnconfigured = new Counter({
    name: 'home_cache_web_unconfigured_total',
    help: 'apps/web 재검증 값이 없어 닫힌 대역으로 남은 수(reason: url·token)',
    labelNames: ['reason'] as const,
    registers: [],
  });

  register(registry: Registry): this {
    registry.registerMetric(this.#failed);
    registry.registerMetric(this.#degraded);
    registry.registerMetric(this.#cacheFailed);
    registry.registerMetric(this.#webUnconfigured);
    return this;
  }

  failed(source: 'documents' | 'places'): void {
    this.#failed.inc({ source });
  }

  degraded(source: 'banners' | 'themes'): void {
    this.#degraded.inc({ source });
  }

  cacheInvalidateFailed(target: 'cdn' | 'next'): void {
    this.#cacheFailed.inc({ target });
  }

  webUnconfigured(reason: 'url' | 'token'): void {
    this.#webUnconfigured.inc({ reason });
  }
}
