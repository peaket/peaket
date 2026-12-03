// ops-svc → core-svc 수요 예측 입력 내부 HTTP 클라이언트(ADR-0416 결정 2).
// GET /internal/v1/events/{eventId}/demand-inputs(서비스 사이 토큰) → { eventId, subscribers, currentScale }.
// 404는 없는 회차(undefined), 그 밖의 실패·모양 틀림은 DemandSourceUnavailable(조회 503). 5초 [가정] 한도.
import { createExternalHttpClient, type ExternalHttpClient } from '@peaket/platform';
import { SHOW_SCALES, type ShowScale } from '../domain/demand-forecast.js';
import { DemandSourceUnavailable, type DemandInputs, type DemandInputsSource } from '../domain/ports.js';

export const CORE_DEMAND_INPUTS_TIMEOUT_MS = 5_000;

/** 응답 본문에서 입력만 꺼낸다. 모양이 틀리면 undefined */
export function demandInputsOf(body: unknown): DemandInputs | undefined {
  if (typeof body !== 'object' || body === null) return undefined;
  const b = body as Record<string, unknown>;
  if (typeof b.subscribers !== 'number' || !Number.isInteger(b.subscribers) || b.subscribers < 0) return undefined;
  if (b.currentScale !== null && !(SHOW_SCALES as readonly unknown[]).includes(b.currentScale)) return undefined;
  return { subscribers: b.subscribers, currentScale: b.currentScale as ShowScale | null };
}

export class HttpCoreDemandInputs implements DemandInputsSource {
  constructor(
    private readonly client: Pick<ExternalHttpClient, 'request'>,
    private readonly internalToken?: string,
  ) {}

  static fromUrl(baseUrl: string, internalToken?: string): HttpCoreDemandInputs {
    return new HttpCoreDemandInputs(createExternalHttpClient({ provider: 'core-svc', baseUrl, timeoutCapMs: CORE_DEMAND_INPUTS_TIMEOUT_MS }), internalToken);
  }

  async inputs(eventId: string): Promise<DemandInputs | undefined> {
    let res: Response;
    try {
      res = await this.client.request({
        method: 'GET',
        path: '/internal/v1/events/{eventId}/demand-inputs',
        params: { eventId },
        headers: this.internalToken ? { 'x-peaket-internal-token': this.internalToken } : {},
        timeoutCapMs: CORE_DEMAND_INPUTS_TIMEOUT_MS,
      });
    } catch (err) {
      throw new DemandSourceUnavailable(err instanceof Error ? err.name : 'request');
    }
    if (res.status === 404) {
      await res.body?.cancel().catch(() => undefined);
      return undefined;
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new DemandSourceUnavailable(`core-svc demand inputs ${res.status}`);
    }
    const value = demandInputsOf(await res.json().catch(() => undefined));
    if (!value) throw new DemandSourceUnavailable('core-svc demand inputs 모양');
    return value;
  }
}

/** core 주소가 없을 때(PEAKET_CORE_HTTP_URL 없음): 늘 읽지 못함 → 조회 503 */
export class UnavailableDemandInputs implements DemandInputsSource {
  async inputs(): Promise<DemandInputs | undefined> {
    throw new DemandSourceUnavailable('PEAKET_CORE_HTTP_URL이 없다');
  }
}
