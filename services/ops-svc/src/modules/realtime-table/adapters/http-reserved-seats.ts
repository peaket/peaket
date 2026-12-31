// purchase-svc에서 회차의 유보석 수를 읽는다(GET /internal/v1/seat-usage, ADR-0713 결정 6, docs/api/guidelines.md §8.1).
// 보드가 회차마다 1분에 한 번 부른다. 답을 믿을 수 없으면 0으로 읽지 않고 던진다.
import type { ExternalHttpClient } from '@peaket/platform';
import { z } from 'zod';
import type { ReservedSeatGroup, ReservedSeatSource } from '../domain/ports.js';

/** 누적 조회를 오래 붙잡지 않는 상한 [가정] */
const TIMEOUT_MS = 1_000;
const Answer = z.object({ items: z.array(z.object({ eventId: z.string(), reserved: z.array(z.object({ sectionId: z.string(), tierId: z.string(), seats: z.number().int().nonnegative() })) })) });

export class HttpReservedSeats implements ReservedSeatSource {
  constructor(
    private readonly client: Pick<ExternalHttpClient, 'request'>,
    private readonly internalToken?: string,
  ) {}

  async reserved(eventId: string): Promise<readonly ReservedSeatGroup[]> {
    const res = await this.client.request({
      method: 'GET',
      path: '/internal/v1/seat-usage',
      query: { eventIds: eventId },
      headers: this.internalToken ? { 'x-peaket-internal-token': this.internalToken } : {},
      timeoutCapMs: TIMEOUT_MS,
    });
    if (!res.ok) throw new Error(`purchase-svc 좌석 쓰임 ${res.status}`);
    const event = Answer.parse(await res.json()).items.find((i) => i.eventId === eventId);
    if (!event) throw new Error('purchase-svc 좌석 쓰임에 그 회차가 없다');
    return event.reserved;
  }
}
