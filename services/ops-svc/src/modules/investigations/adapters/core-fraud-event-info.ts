// 회차 이름·공연 시각·판매 시작(기획사 보고, 고소·고발용 문서, 안 쓴 캡처 파기). 원천은 core-svc 내부 판매 설정이다.
// 404는 없는 회차(null), 그 밖의 실패와 모양 틀림은 503이다.
import type { ExternalHttpClient } from '@peaket/platform';
import { problem } from '../domain/investigation.js';
import type { FraudEventInfo } from '../domain/ports.js';

const unavailable = (): never => {
  throw problem('dependency-unavailable', 503, '회차 정보를 읽지 못했습니다');
};

export class CoreFraudEventInfo implements FraudEventInfo {
  constructor(
    private readonly client: Pick<ExternalHttpClient, 'request'>,
    private readonly internalToken?: string,
  ) {}

  async get(eventId: string): Promise<{ eventName: string; showAtMs: number; salesOpenedAtMs: number } | null> {
    let res: Response;
    try {
      res = await this.client.request({
        method: 'GET',
        path: '/internal/v1/events/{eventId}/sale-config',
        params: { eventId },
        headers: this.internalToken ? { 'x-peaket-internal-token': this.internalToken } : {},
      });
    } catch {
      return unavailable();
    }
    if (res.status === 404) return null;
    if (!res.ok) return unavailable();
    const body = (await res.json().catch(() => null)) as { title?: unknown; startsAtMs?: unknown; opensAtMs?: unknown } | null;
    if (!body || typeof body.title !== 'string' || body.title === '' || !Number.isFinite(body.startsAtMs) || !Number.isFinite(body.opensAtMs)) return unavailable();
    return { eventName: body.title, showAtMs: body.startsAtMs as number, salesOpenedAtMs: body.opensAtMs as number };
  }
}
