// core-svc → ops-svc 내부 판매 중지·재개 승인 대기 조회(F-07-4, ADR-0123).
// POST /internal/v1/sale-suspensions/pending에 회차 ID 목록을 묶어 보내고 PENDING_APPROVAL인 회차 ID만 받는다.
// 서비스 사이 토큰을 붙이고 시간 상한은 300ms [가정]이다. 실패는 던지고, 부르는 쪽(관제 판매 승인)이 false로 닫는다.
import type { ExternalHttpClient } from '@peaket/platform';
import type { SaleSuspensionPendingLookup } from '../domain/sale-suspension-port.js';

export const OPS_SALE_SUSPENSION_TIMEOUT_MS = 300;

export class HttpOpsSaleSuspensions implements SaleSuspensionPendingLookup {
  constructor(
    private readonly client: Pick<ExternalHttpClient, 'request'>,
    private readonly internalToken?: string,
  ) {}

  async pending(eventIds: readonly string[]): Promise<readonly string[]> {
    if (eventIds.length === 0) return [];
    const out: string[] = [];
    // ops 내부 경로는 한 번에 500개까지만 받는다. 공연 여러 건을 합친 목록에서도 일부를 조용히 잃지 않게 나눈다.
    for (let i = 0; i < eventIds.length; i += 500) {
      const res = await this.client.request({
        method: 'POST',
        path: '/internal/v1/sale-suspensions/pending',
        headers: { 'content-type': 'application/json', ...(this.internalToken ? { 'x-peaket-internal-token': this.internalToken } : {}) },
        body: JSON.stringify({ eventIds: eventIds.slice(i, i + 500) }),
        timeoutCapMs: OPS_SALE_SUSPENSION_TIMEOUT_MS,
      });
      const text = await res.text().catch(() => '');
      if (res.status < 200 || res.status > 299) throw new Error(`ops-svc 판매 중지 승인 대기 조회 ${res.status}`);
      const body = text ? (JSON.parse(text) as { pendingEventIds?: unknown }) : {};
      // 응답 모양이 다르면 빈 목록으로 읽는다(모르는 값은 대기 없음으로 닫는다)
      if (Array.isArray(body.pendingEventIds)) out.push(...body.pendingEventIds.filter((x): x is string => typeof x === 'string'));
    }
    return out;
  }
}
