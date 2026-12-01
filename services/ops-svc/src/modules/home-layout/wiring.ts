// 홈 구성 모듈의 시작 조립(F-03-5 OPS-410). AppModule이 부른다.
// 홈 캐시 무효화는 core-svc 내부 HTTP 주소(PEAKET_CORE_HTTP_URL)가 있을 때만 붙인다. 없으면 null(무효화 없음).
// 판매 승인 확인 원천은 아직 core-svc에 없어 넘겨받은 것만 쓴다(없으면 공연을 참조하는 저장은 503).
import { createExternalHttpClient } from '@peaket/platform';
import { HttpHomeLayoutCache, HOME_CACHE_TIMEOUT_MS } from './adapters/http-home-cache.js';
import type { HomeLayoutCache, HomeLayoutProductionApprovals } from './domain/ports.js';

export interface HomeLayoutWiring {
  readonly approvals?: HomeLayoutProductionApprovals;
  readonly cache?: HomeLayoutCache;
}

const has = (v: string | undefined): v is string => typeof v === 'string' && v.trim() !== '';

/** 넘긴 값이 먼저다. 없으면 환경 값으로 홈 캐시 무효화를 만든다 */
export function homeLayoutWiringFromEnv(env: Readonly<Record<string, string | undefined>>, given: HomeLayoutWiring = {}): HomeLayoutWiring {
  const coreUrl = env.PEAKET_CORE_HTTP_URL;
  const cache = given.cache ?? (has(coreUrl) ? new HttpHomeLayoutCache(createExternalHttpClient({ provider: 'core-svc', baseUrl: coreUrl, timeoutCapMs: HOME_CACHE_TIMEOUT_MS }), env.PEAKET_INTERNAL_TOKEN) : undefined);
  return {
    ...(given.approvals ? { approvals: given.approvals } : {}),
    ...(cache ? { cache } : {}),
  };
}
