// 공연예술통합전산망 HTTP 어댑터(ADR-0433 결정 8, 계획 docs/review/plans/F-07-16.md §3.3 [가정] 본문, ASVS v5.0.0-1.5.2·15.3.2·16.3.4·16.5.2).
// - 설정 주소에만 POST /v1/daily-reports, 머리 Idempotency-Key `<reportDate>:<eventId>:<ledgerHash>`, 본문은 보고를 JSON으로 직렬화한 그대로.
// - 공용 외부 호출 클라이언트(리디렉트를 따르지 않음, 추적 머리 없음)로 부른다. 시간 한도 10초 [가정].
// - 2xx는 응답을 스키마로만 읽는다(모양이 다르면 BAD_RESPONSE). 3xx → REDIRECT, 408·429·5xx·연결 실패 → UNAVAILABLE, 시간 초과 → TIMEOUT, 그 밖의 4xx → REJECTED.
import { createExternalHttpClient, type ExternalHttpClient } from '@peaket/platform';
import { z } from 'zod';
import type { KopisDailyReport } from '../domain/daily-report.js';
import type { KopisGateway, KopisSendResult } from '../domain/ports.js';

export const KOPIS_TIMEOUT_MS = 10_000;
const PATH = '/v1/daily-reports';
const Accepted = z.object({ receiptId: z.string().min(1).max(200).regex(/^\S+$/) });

export interface HttpKopisGatewayOptions {
  /** 연동 주소(PEAKET_KOPIS_URL). 쿼리·조각·사용자 정보가 없는 http(s) 주소 */
  baseUrl: string;
  timeoutMs?: number;
}

export class HttpKopisGateway implements KopisGateway {
  readonly #client: ExternalHttpClient;

  constructor(o: HttpKopisGatewayOptions) {
    const timeoutCapMs = o.timeoutMs ?? KOPIS_TIMEOUT_MS;
    this.#client = createExternalHttpClient({ provider: 'kopis', baseUrl: o.baseUrl, timeoutCapMs });
  }

  async send(report: KopisDailyReport): Promise<KopisSendResult> {
    let res: Response;
    try {
      res = await this.#client.request({
        method: 'POST',
        path: PATH,
        headers: { 'content-type': 'application/json', 'idempotency-key': `${report.reportDate}:${report.eventId}:${report.ledgerHash}` },
        body: JSON.stringify(report),
      });
    } catch (err) {
      return { ok: false, code: err instanceof Error && err.name === 'TimeoutError' ? 'TIMEOUT' : 'UNAVAILABLE' };
    }
    if (res.status >= 200 && res.status < 300) return accepted(res);
    await res.body?.cancel();
    return { ok: false, code: failureOf(res.status) };
  }
}

async function accepted(res: Response): Promise<KopisSendResult> {
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    return { ok: false, code: 'BAD_RESPONSE' };
  }
  const parsed = Accepted.safeParse(body);
  return parsed.success ? { ok: true, receiptId: parsed.data.receiptId } : { ok: false, code: 'BAD_RESPONSE' };
}

function failureOf(status: number): Exclude<KopisSendResult, { ok: true }>['code'] {
  if (status >= 300 && status < 400) return 'REDIRECT';
  if (status === 408 || status === 429 || status >= 500) return 'UNAVAILABLE';
  if (status >= 400) return 'REJECTED';
  return 'BAD_RESPONSE';
}
