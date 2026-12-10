// 도메인 층: 홈 피드 지표 포트(IR-07). 어댑터(웹 캐시 무효화)도 이 포트만 알아야 해서 application이 아니라 여기에 둔다.
export interface HomeFeedMetricsPort {
  /** search_document 계열 원천 실패로 홈이 503이 된 수 */
  failed(source: 'documents' | 'places'): void;
  /** 배너·테마 원천 실패로 그 줄만 빈 수 */
  degraded(source: 'banners' | 'themes'): void;
  /** 홈 캐시 무효화 실패 수 */
  cacheInvalidateFailed(target: 'cdn' | 'next'): void;
  /** apps/web 재검증 값이 없어 닫힌 대역으로 남은 수 */
  webUnconfigured(reason: 'url' | 'token'): void;
}

export const HOME_FEED_METRICS = Symbol('HOME_FEED_METRICS');
