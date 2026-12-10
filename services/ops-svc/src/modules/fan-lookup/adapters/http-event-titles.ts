// 팬 조회 응답의 공연명(openapi OpsFanOrder·OpsFanTicket·OpsFanQueueEntry.title).
// core-svc 내부 판매 설정 GET /internal/v1/events/{eventId}/sale-config에서 title만 읽고 5분 [가정] 캐시한다.
// 제목은 표시 값이라 실패해도 빈 문자열로 두고 원천 목록 전체를 503으로 닫지 않는다.
import type { ExternalHttpClient } from '@peaket/platform';

const TTL_MS = 5 * 60_000;
const MISS_TTL_MS = 60_000;
const TIMEOUT_MS = 500;
const MAX_ENTRIES = 2_000;

export interface EventTitles {
  titleOf(eventId: string | null | undefined): Promise<string>;
}

export class HttpEventTitles implements EventTitles {
  readonly #cache = new Map<string, { atMs: number; title: string; hit: boolean }>();

  constructor(
    private readonly client: Pick<ExternalHttpClient, 'request'>,
    private readonly now: () => number,
    private readonly internalToken?: string,
  ) {}

  async titleOf(eventId: string | null | undefined): Promise<string> {
    if (eventId === null || eventId === undefined || eventId === '') return '';
    const now = this.now();
    const hit = this.#cache.get(eventId);
    if (hit && now - hit.atMs < (hit.hit ? TTL_MS : MISS_TTL_MS)) return hit.title;
    let title = '';
    let ok = false;
    try {
      const res = await this.client.request({
        method: 'GET',
        path: '/internal/v1/events/{eventId}/sale-config',
        params: { eventId },
        ...(this.internalToken ? { headers: { 'x-peaket-internal-token': this.internalToken } } : {}),
        timeoutCapMs: TIMEOUT_MS,
      });
      if (res.ok) {
        const body = (await res.json().catch(() => undefined)) as { title?: unknown } | undefined;
        if (typeof body?.title === 'string') {
          title = body.title;
          ok = true;
        }
      } else if (res.status === 404) {
        ok = true;
      }
    } catch {
      // 제목을 못 읽어도 목록을 막지 않는다
    }
    this.#remember(eventId, now, title, ok);
    return title;
  }

  #remember(eventId: string, atMs: number, title: string, hit: boolean): void {
    this.#cache.delete(eventId);
    this.#cache.set(eventId, { atMs, title, hit });
    while (this.#cache.size > MAX_ENTRIES) {
      const oldest = this.#cache.keys().next().value;
      if (oldest === undefined) break;
      this.#cache.delete(oldest);
    }
  }
}

/** core 주소가 없을 때: 제목 없이 빈 문자열 */
export class NoEventTitles implements EventTitles {
  async titleOf(): Promise<string> {
    return '';
  }
}
