// 회차를 올린 파트너·일정과 판매자 상호를 core-svc에서 읽는다.
// - 파트너와 일정: 내부 경로 GET /internal/v1/events/{eventId}/sale-config(ticket-svc·identity-svc와 같은 경로, ADR-0353)
// - 판매자 상호: 회차 공개 요약 GET /v1/events/{eventId}의 sellerName(전자상거래법 §20②)
import type { Clock, ExternalHttpClient } from '@peaket/platform';
import { BoxOfficeProblem } from '../domain/problems.js';
import type { EventInfo, EventOwners } from '../domain/ports.js';

const READ_CAP_MS = 500;
/** 상호를 다시 읽기까지 10분 [가정]. 매표소 화면이 몇 초마다 다시 묻기 때문이다 */
const SELLER_NAME_TTL_MS = 10 * 60_000;

export class HttpEventOwners implements EventOwners {
  readonly #sellerNames = new Map<string, { readonly name: string; readonly readAtMs: number }>();

  constructor(private readonly d: { readonly client: Pick<ExternalHttpClient, 'request'>; readonly clock: Clock; readonly internalToken?: string }) {}

  async promoterOf(eventId: string): Promise<string | undefined> {
    return (await this.eventInfo(eventId))?.promoterId;
  }

  async eventInfo(eventId: string): Promise<EventInfo | undefined> {
    try {
      const res = await this.d.client.request({
        method: 'GET',
        path: '/internal/v1/events/{eventId}/sale-config',
        params: { eventId },
        ...(this.d.internalToken ? { headers: { 'x-peaket-internal-token': this.d.internalToken } } : {}),
        timeoutCapMs: READ_CAP_MS,
      });
      if (res.status === 404) return undefined;
      if (!res.ok) throw new Error(`core-svc가 ${res.status}로 답했다`);
      const { promoterId, endsAtMs } = (await res.json()) as { promoterId?: unknown; endsAtMs?: unknown };
      return {
        ...(typeof promoterId === 'string' ? { promoterId } : {}),
        ...(typeof endsAtMs === 'number' ? { endsAtMs } : {}),
      };
    } catch {
      throw new BoxOfficeProblem('dependency-unavailable');
    }
  }

  async sellerNameOf(eventId: string): Promise<string | undefined> {
    const cached = this.#sellerNames.get(eventId);
    if (cached && this.d.clock.now() - cached.readAtMs < SELLER_NAME_TTL_MS) return cached.name;
    try {
      const res = await this.d.client.request({ method: 'GET', path: '/v1/events/{eventId}', params: { eventId }, timeoutCapMs: READ_CAP_MS });
      const { sellerName } = res.ok ? ((await res.json()) as { sellerName?: unknown }) : {};
      if (typeof sellerName !== 'string' || sellerName === '') return cached?.name;
      this.#sellerNames.set(eventId, { name: sellerName, readAtMs: this.d.clock.now() });
      return sellerName;
    } catch {
      return cached?.name;
    }
  }
}
