// core-svc 온세일 오픈 일정 읽기 어댑터(GAT-120 잔여, ADR-0404).
// GET /internal/v1/events/onsale-opens?from=<ISO>&to=<ISO>(F-02-5가 ops-svc용으로 만든 내부 경로, [from,to), 취소 제외, 최대 200건)에
// 내부 토큰을 싣고 { items: [{ eventId, opensAt(ISO), scale(LARGE·MEDIUM·SMALL·null) }] }를 읽는다. 200이 아니거나 꼴이 틀리면 던진다
// (부르는 쪽 CachedOnsaleCalendar가 마지막으로 읽은 일정을 쓴다).
import type { ExternalHttpClient } from '@peaket/platform';
import type { OnsaleOpensSource } from '../domain/event-refund-ports.js';
import type { OnsaleOpen, OnsaleScale } from '../domain/onsale-deferral.js';

const SCALES: readonly unknown[] = ['LARGE', 'MEDIUM', 'SMALL'];
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
/** core-svc 한 번 읽기 한도 2초 [가정](ops-svc HttpOnsaleScheduleSource와 같다) */
export const CORE_ONSALE_OPENS_TIMEOUT_MS = 2_000;

export class HttpCoreOnsaleOpens implements OnsaleOpensSource {
  constructor(
    private readonly o: {
      readonly client: Pick<ExternalHttpClient, 'request'>;
      readonly internalToken?: string;
      readonly timeoutCapMs?: number;
    },
  ) {}

  async opensBetween(fromMs: number, untilMs: number): Promise<readonly OnsaleOpen[]> {
    const res = await this.o.client.request({
      method: 'GET',
      path: '/internal/v1/events/onsale-opens',
      query: { from: new Date(fromMs).toISOString(), to: new Date(untilMs).toISOString() },
      ...(this.o.internalToken ? { headers: { 'x-peaket-internal-token': this.o.internalToken } } : {}),
      timeoutCapMs: this.o.timeoutCapMs ?? CORE_ONSALE_OPENS_TIMEOUT_MS,
    });
    if (!res.ok) throw new Error(`onsale-opens-http-${res.status}`);
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      throw new Error('onsale-opens-response');
    }
    return parse(body);
  }
}

function parse(body: unknown): readonly OnsaleOpen[] {
  const items = body !== null && typeof body === 'object' ? (body as { items?: unknown }).items : undefined;
  if (!Array.isArray(items)) throw new Error('onsale-opens-response');
  return items.map((item: unknown): OnsaleOpen => {
    const r = (item ?? {}) as { eventId?: unknown; opensAt?: unknown; scale?: unknown };
    if (typeof r.eventId !== 'string' || r.eventId === '') throw new Error('onsale-opens-response');
    if (typeof r.opensAt !== 'string' || !ISO_INSTANT.test(r.opensAt)) throw new Error('onsale-opens-response');
    const opensAtMs = Date.parse(r.opensAt);
    if (!Number.isFinite(opensAtMs)) throw new Error('onsale-opens-response');
    if (r.scale !== null && !SCALES.includes(r.scale)) throw new Error('onsale-opens-response');
    return { eventId: r.eventId, opensAtMs, scale: r.scale as OnsaleScale | null };
  });
}
