// 어댑터: 소비자 웹 내부 엔드포인트(POST /internal/v1/home-cache)로 Next.js 'home' 캐시 태그를 무효화한다(HOT-305, IR-03).
// - PEAKET_WEB_INTERNAL_URL이나 PEAKET_INTERNAL_TOKEN이 없으면 닫힌 대역이다: 요청을 보내지 않고 시작 때 경고 한 줄,
//   무효화할 때마다 home_cache_web_unconfigured_total{reason}을 센다(조용한 건너뛰기를 막는다).
// - 토큰 없이 보내면 웹 처리기가 401로 닫으므로 아예 보내지 않는다. 배포 값은 배포 묶음이 넣는다(F-10-1 계획 §17).
import { createExternalHttpClient, type ExternalHttpClient, type PlatformLogger } from '@peaket/platform';
import type { HomeFeedMetricsPort } from '../domain/home-metrics-ports.js';
import type { NextCacheInvalidator } from '../domain/next-cache-ports.js';

export const HOME_CACHE_TIMEOUT_MS = 3_000;

export class HttpNextCacheInvalidator implements NextCacheInvalidator {
  private cachedUrl: string | undefined;
  private cachedClient: ExternalHttpClient | undefined;

  constructor(
    private readonly readUrl: () => string | undefined = () => process.env.PEAKET_WEB_INTERNAL_URL,
    private readonly readToken: () => string | undefined = () => process.env.PEAKET_INTERNAL_TOKEN,
    private readonly logger?: Pick<PlatformLogger, 'warn'>,
    private readonly metrics?: Pick<HomeFeedMetricsPort, 'webUnconfigured'>,
  ) {}

  /** 시작 때 한 번만 알린다. 값이 없으면 웹 재검증은 닫힌 대역이고 홈 CDN 태그만 동작한다 */
  onModuleInit(): void {
    if (!this.readUrl()?.trim()) this.warnUnconfigured('url');
    else if (!this.readToken()) this.warnUnconfigured('token');
  }

  async revalidate(_tag: 'home'): Promise<void> {
    const rawUrl = this.readUrl()?.trim();
    if (!rawUrl) {
      safeMetric(() => this.metrics?.webUnconfigured('url'));
      return;
    }
    const token = this.readToken();
    if (!token) {
      // 토큰 없이 보내면 웹 처리기가 401로 닫는다. 보내지 않고 닫힌 대역으로 남긴다
      safeMetric(() => this.metrics?.webUnconfigured('token'));
      return;
    }
    const client = this.#clientFor(rawUrl);
    const res = await client.request({
      method: 'POST',
      path: '/internal/v1/home-cache',
      headers: { 'x-peaket-internal-token': token },
      timeoutCapMs: HOME_CACHE_TIMEOUT_MS,
    });
    try {
      if (!res.ok) {
        throw new Error(`home-cache revalidate failed with HTTP ${res.status}`);
      }
    } finally {
      await res.body?.cancel().catch(() => undefined);
    }
  }

  #clientFor(baseUrl: string): ExternalHttpClient {
    if (this.cachedClient && this.cachedUrl === baseUrl) return this.cachedClient;
    const client = createExternalHttpClient({
      provider: 'web-home-cache',
      baseUrl,
      timeoutCapMs: HOME_CACHE_TIMEOUT_MS,
    });
    this.cachedUrl = baseUrl;
    this.cachedClient = client;
    return client;
  }

  private warnUnconfigured(reason: 'url' | 'token'): void {
    try {
      this.logger?.warn({ event: 'home_cache_web_unconfigured', reason }, 'apps/web 홈 캐시 재검증 값이 없어 닫힌 대역으로 둔다');
    } catch {
      // 로그 실패는 시작을 막지 않는다
    }
  }
}

function safeMetric(fn: () => void): void {
  try {
    fn();
  } catch {
    // 지표 실패는 응답을 바꾸지 않는다
  }
}
