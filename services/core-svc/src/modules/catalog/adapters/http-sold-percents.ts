// purchase-svc의 좌석 쓰임(GET /internal/v1/seat-usage)으로 판매율을 센다(ADR-0713 결정 6, docs/api/guidelines.md §8.1). 회차마다 1분 [가정] 기억한다.
import type { Clock, ExternalHttpClient } from '@peaket/platform';
import { z } from 'zod';
import { soldPercentOf, type SoldPercents } from '../domain/sold-percents.js';

const KEEP_MS = 60_000;
/** purchase-svc가 한 번에 받는 회차 수 */
const EVENTS_MAX = 50;
const TIMEOUT_MS = 1_000;
const Count = z.number().int().nonnegative();
const Answer = z.object({ items: z.array(z.object({ eventId: z.string(), totalSeats: Count, soldSeats: Count, reserved: z.array(z.object({ seats: Count })) })) });

export class HttpSoldPercents implements SoldPercents {
  readonly #read = new Map<string, { atMs: number; percent: number | undefined }>();

  constructor(
    private readonly client: Pick<ExternalHttpClient, 'request'>,
    private readonly clock: Clock,
    private readonly internalToken?: string,
  ) {}

  async of(eventIds: readonly string[]): Promise<ReadonlyMap<string, number>> {
    const nowMs = this.clock.now();
    for (const [eventId, { atMs }] of this.#read) if (nowMs - atMs >= KEEP_MS) this.#read.delete(eventId);
    const missing = eventIds.filter((id) => !this.#read.has(id));
    const chunks = Array.from({ length: Math.ceil(missing.length / EVENTS_MAX) }, (_, i) => missing.slice(i * EVENTS_MAX, (i + 1) * EVENTS_MAX));
    await Promise.all(chunks.map((chunk) => this.#fetch(chunk, nowMs)));
    return new Map(
      eventIds.flatMap((id) => {
        const percent = this.#read.get(id)?.percent;
        return percent === undefined ? [] : [[id, percent] as const];
      }),
    );
  }

  /** 읽지 못하면 기억하지 않아 다음 요청이 다시 묻는다 */
  async #fetch(eventIds: readonly string[], nowMs: number): Promise<void> {
    try {
      const res = await this.client.request({
        method: 'GET',
        path: '/internal/v1/seat-usage',
        query: { eventIds: eventIds.join(',') },
        headers: this.internalToken ? { 'x-peaket-internal-token': this.internalToken } : {},
        timeoutCapMs: TIMEOUT_MS,
      });
      if (!res.ok) return;
      for (const { eventId, totalSeats, soldSeats, reserved } of Answer.parse(await res.json()).items) {
        this.#read.set(eventId, { atMs: nowMs, percent: soldPercentOf({ totalSeats, soldSeats, reservedSeats: reserved.reduce((sum, r) => sum + r.seats, 0) }) });
      }
    } catch {
      // 판매율만 비운다
    }
  }
}
