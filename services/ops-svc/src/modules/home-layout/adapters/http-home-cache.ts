// 홈 캐시 무효화 어댑터(F-03-5 OPS-410). core-svc 내부 HTTP POST /internal/v1/home-cache/revalidate를 부른다(HOT-305).
// core-svc의 HomeCacheInvalidator가 CDN('home')과 웹 Next.js 'home' 태그를 함께 비운다. 서비스 사이 토큰을 싣고, 2xx(204)만 성공이다.
// 이 호출의 실패는 저장을 막지 않는다(응용이 best-effort로 감싼다). 시간 상한 3초 [가정].
import type { ExternalHttpClient } from '@peaket/platform';
import type { HomeLayoutCache } from '../domain/ports.js';

/** 홈 캐시 무효화 호출 한도 3초 [가정] */
export const HOME_CACHE_TIMEOUT_MS = 3_000;

export class HttpHomeLayoutCache implements HomeLayoutCache {
  constructor(
    private readonly client: Pick<ExternalHttpClient, 'request'>,
    private readonly internalToken?: string,
  ) {}

  async invalidate(): Promise<void> {
    const res = await this.client.request({
      method: 'POST',
      path: '/internal/v1/home-cache/revalidate',
      headers: this.internalToken ? { 'x-peaket-internal-token': this.internalToken } : {},
      timeoutCapMs: HOME_CACHE_TIMEOUT_MS,
    });
    // 본문은 읽어 버린다(연결을 붙잡지 않게)
    await res.text().catch(() => undefined);
    if (res.status >= 200 && res.status <= 299) return;
    throw new Error(`core-svc 홈 캐시 무효화 ${res.status}`);
  }
}
