// 일일 대사의 온세일 일정 원천(core-svc 내부 HTTP, ADR-0476, docs/features/payment.md §8, POL-028, ADR-0404).
// core-svc GET /internal/v1/events/onsale-opens?from=<ISO>&to=<ISO>([from,to), 취소 제외, 최대 200건)를 지금 앞뒤 2시간 [가정] 범위로 읽어
// 대형·중형 온세일 창 [오픈−10분, 오픈+60분)을 판정한다. 성공한 일정은 1분 [가정] 동안 캐시하고, 실패는 삼키지 않고 그대로 던진다
// (부르는 쪽 PaymentReconciliation.#onSale이 calendarUnavailable 경고를 남기고 일정 없음으로 본다). 마지막 일정으로 대신하지 않는다.
import { createExternalHttpClient, type Clock, type ExternalHttpClient } from '@peaket/platform';
import { onsaleWindowAt, type OnsaleOpen, type OnsaleScale } from '@peaket/onsale-window';
import type { OnSaleCalendar } from '../domain/ports.js';

/** core-svc 한 번 읽기 한도 2초 [가정](구매 HttpCoreOnsaleOpens와 같다) */
export const CORE_ONSALE_OPENS_TIMEOUT_MS = 2_000;
/** 일정을 다시 읽는 간격 1분 [가정](purchase-svc CachedOnsaleCalendar와 같다) */
export const ONSALE_CALENDAR_REFRESH_MS = 60_000;
/** 읽는 범위: 지금 앞뒤 2시간 [가정] */
export const ONSALE_CALENDAR_RANGE_MS = 2 * 60 * 60_000;

const SCALES: readonly unknown[] = ['LARGE', 'MEDIUM', 'SMALL'];
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

export interface HttpCoreOnsaleCalendarOptions {
  readonly baseUrl: string;
  readonly internalToken?: string;
  readonly clock?: Clock;
  readonly fetchImpl?: typeof fetch;
  readonly refreshMs?: number;
  readonly rangeMs?: number;
  readonly timeoutCapMs?: number;
}

export class HttpCoreOnsaleCalendar implements OnSaleCalendar {
  readonly #client: Pick<ExternalHttpClient, 'request'>;
  readonly #internalToken: string | undefined;
  readonly #refreshMs: number;
  readonly #rangeMs: number;
  readonly #timeoutCapMs: number;
  #cached: { readonly opens: readonly OnsaleOpen[]; readonly atMs: number } | undefined;

  constructor(o: HttpCoreOnsaleCalendarOptions) {
    const timeoutCapMs = o.timeoutCapMs ?? CORE_ONSALE_OPENS_TIMEOUT_MS;
    this.#client = createExternalHttpClient({
      provider: 'core-svc',
      baseUrl: o.baseUrl,
      timeoutCapMs,
      ...(o.clock ? { clock: o.clock } : {}),
      ...(o.fetchImpl ? { fetch: o.fetchImpl } : {}),
    });
    this.#internalToken = o.internalToken;
    this.#refreshMs = o.refreshMs ?? ONSALE_CALENDAR_REFRESH_MS;
    this.#rangeMs = o.rangeMs ?? ONSALE_CALENDAR_RANGE_MS;
    this.#timeoutCapMs = timeoutCapMs;
  }

  async active(nowMs: number): Promise<boolean> {
    return onsaleWindowAt(await this.opens(nowMs), nowMs) !== undefined;
  }

  /** 지금 앞뒤 2시간의 판매 오픈. 읽지 못하면 던진다 */
  async opens(nowMs: number): Promise<readonly OnsaleOpen[]> {
    let opens: readonly OnsaleOpen[];
    const cached = this.#cached;
    if (cached !== undefined && nowMs >= cached.atMs && nowMs - cached.atMs < this.#refreshMs) {
      opens = cached.opens;
    } else {
      this.#cached = undefined;
      const res = await this.#client.request({
        method: 'GET',
        path: '/internal/v1/events/onsale-opens',
        query: { from: new Date(nowMs - this.#rangeMs).toISOString(), to: new Date(nowMs + this.#rangeMs).toISOString() },
        ...(this.#internalToken ? { headers: { 'x-peaket-internal-token': this.#internalToken } } : {}),
        timeoutCapMs: this.#timeoutCapMs,
      });
      if (!res.ok) throw new Error(`onsale-opens-http-${res.status}`);
      let body: unknown;
      try {
        body = await res.json();
      } catch {
        throw new Error('onsale-opens-response');
      }
      opens = parse(body);
      this.#cached = { opens, atMs: nowMs };
    }
    return opens;
  }
}

function parse(body: unknown): readonly OnsaleOpen[] {
  const items = body !== null && typeof body === 'object' ? (body as { items?: unknown }).items : undefined;
  if (!Array.isArray(items)) throw new Error('onsale-opens-response');
  return items.map((item: unknown): OnsaleOpen => {
    if (item === null || typeof item !== 'object') throw new Error('onsale-opens-response');
    const r = item as { eventId?: unknown; opensAt?: unknown; scale?: unknown };
    if (typeof r.eventId !== 'string' || r.eventId === '') throw new Error('onsale-opens-response');
    if (typeof r.opensAt !== 'string' || !ISO_INSTANT.test(r.opensAt)) throw new Error('onsale-opens-response');
    const opensAtMs = Date.parse(r.opensAt);
    if (!Number.isFinite(opensAtMs)) throw new Error('onsale-opens-response');
    if (r.scale !== null && !SCALES.includes(r.scale)) throw new Error('onsale-opens-response');
    return { eventId: r.eventId, opensAtMs, scale: r.scale as OnsaleScale | null };
  });
}
