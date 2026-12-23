// core-svc 판매 설정 읽기 경로(GET /internal/v1/events/{eventId}/sale-config)에서 공연 이름과 시작 시각만 읽는다.
// 정산서 파일에 사람이 읽는 이름을 적는 데만 쓴다. 답하지 못하면 던지고, 부르는 쪽이 이름 없이 잇는다(ADR-0537).
import { createExternalHttpClient, type ExternalHttpClient } from '@peaket/platform';
import { z } from 'zod';
import type { EventLabelSource } from '../domain/ports.js';
import type { EventLabel } from '../domain/statement-file.js';

const TIMEOUT_MS = 2_000;

/** 옛 사본에는 이름이 없다 */
const SaleConfig = z.object({ title: z.string().min(1).optional(), startsAtMs: z.number() });

export class HttpEventLabelSource implements EventLabelSource {
  readonly #client: Pick<ExternalHttpClient, 'request'>;

  constructor(
    baseUrl: string,
    private readonly internalToken?: string,
  ) {
    this.#client = createExternalHttpClient({ provider: 'core-svc', baseUrl, timeoutCapMs: TIMEOUT_MS });
  }

  async labelOf(eventId: string): Promise<EventLabel | undefined> {
    const res = await this.#client.request({
      method: 'GET',
      path: '/internal/v1/events/{eventId}/sale-config',
      params: { eventId },
      headers: this.internalToken ? { 'x-peaket-internal-token': this.internalToken } : {},
      timeoutCapMs: TIMEOUT_MS,
    });
    if (!res.ok) return undefined;
    const { title, startsAtMs } = SaleConfig.parse(await res.json());
    return title === undefined ? undefined : { title, startsAt: new Date(startsAtMs) };
  }
}
