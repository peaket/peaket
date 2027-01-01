// purchase-svc에서 회차의 유보석이 바뀐 기록을 읽는다(GET /internal/v1/seat-usage/reserved-changes, ADR-0720 결정 5, docs/api/guidelines.md §8.1).
import type { ExternalHttpClient } from '@peaket/platform';
import { z } from 'zod';
import type { ReservedSeatHistory, ReservedSeatHistorySource } from '../domain/event-reference.js';

/** purchase-svc가 한 번에 받는 회차 수 */
const EVENTS_MAX = 50;
const TIMEOUT_MS = 5_000;
const Answer = z.object({
  items: z.array(z.object({ eventId: z.string(), revision: z.number().int().nonnegative(), changes: z.array(z.object({ tierId: z.string().min(1), at: z.iso.datetime(), change: z.number().int() })) })),
});

export class HttpReservedSeatChanges implements ReservedSeatHistorySource {
  constructor(
    private readonly client: Pick<ExternalHttpClient, 'request'>,
    private readonly internalToken?: string,
  ) {}

  async read(eventIds: readonly string[]): Promise<readonly ReservedSeatHistory[]> {
    const histories: ReservedSeatHistory[] = [];
    for (let i = 0; i < eventIds.length; i += EVENTS_MAX) histories.push(...(await this.#ask(eventIds.slice(i, i + EVENTS_MAX))));
    return histories;
  }

  async #ask(eventIds: readonly string[]): Promise<readonly ReservedSeatHistory[]> {
    const res = await this.client.request({
      method: 'GET',
      path: '/internal/v1/seat-usage/reserved-changes',
      query: { eventIds: eventIds.join(',') },
      headers: this.internalToken ? { 'x-peaket-internal-token': this.internalToken } : {},
      timeoutCapMs: TIMEOUT_MS,
    });
    if (!res.ok) throw new Error(`purchase-svc가 유보석 기록 읽기에 ${res.status}로 답했다`);
    return Answer.parse(await res.json()).items;
  }
}
