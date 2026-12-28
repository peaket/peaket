// 회차를 올린 파트너를 core-svc 내부 경로에서 읽는다(GET /internal/v1/events/{eventId}/sale-config의 promoterId. ticket-svc·identity-svc와 같은 경로, ADR-0353).
import type { ExternalHttpClient } from '@peaket/platform';
import { BoxOfficeProblem } from '../domain/problems.js';
import type { EventOwners } from '../domain/ports.js';

export class HttpEventOwners implements EventOwners {
  constructor(private readonly d: { readonly client: Pick<ExternalHttpClient, 'request'>; readonly internalToken?: string }) {}

  async promoterOf(eventId: string): Promise<string | undefined> {
    try {
      const res = await this.d.client.request({
        method: 'GET',
        path: '/internal/v1/events/{eventId}/sale-config',
        params: { eventId },
        ...(this.d.internalToken ? { headers: { 'x-peaket-internal-token': this.d.internalToken } } : {}),
        timeoutCapMs: 500,
      });
      if (res.status === 404) return undefined;
      if (!res.ok) throw new Error(`core-svc가 ${res.status}로 답했다`);
      const body = (await res.json()) as { promoterId?: unknown };
      return typeof body.promoterId === 'string' ? body.promoterId : undefined;
    } catch {
      throw new BoxOfficeProblem('dependency-unavailable');
    }
  }
}
