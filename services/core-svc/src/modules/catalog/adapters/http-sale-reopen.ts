// core-svc → ops-svc 재승인 재개 표시 풀기 내부 HTTP 클라이언트(F-07-4, ADR-0123 결정 5).
// POST /internal/v1/sale-suspensions/reopen에 {productionId, eventIds}를 보내고 ops-svc가 purchase → queue 내부 RESUME을 부른다.
// 시간 상한은 다른 내부 HTTP와 같은 3초 [가정]이고, 2xx가 아니면 상태 코드만 실은 오류를 던진다(부르는 쪽이 경고 로그만 남긴다).
import { createExternalHttpClient, type ExternalHttpClient } from '@peaket/platform';
import type { SaleReopenInput, SaleReopenPort } from '../domain/sale-reopen.js';

export const SALE_REOPEN_TIMEOUT_MS = 3_000;

export class HttpSaleReopen implements SaleReopenPort {
  constructor(
    private readonly client: Pick<ExternalHttpClient, 'request'>,
    private readonly internalToken?: string,
  ) {}

  async reopen(input: SaleReopenInput): Promise<void> {
    if (input.eventIds.length === 0) return;
    const res = await this.client.request({
      method: 'POST',
      path: '/internal/v1/sale-suspensions/reopen',
      headers: { 'content-type': 'application/json', ...(this.internalToken ? { 'x-peaket-internal-token': this.internalToken } : {}) },
      body: JSON.stringify({ productionId: input.productionId, eventIds: [...input.eventIds] }),
      timeoutCapMs: SALE_REOPEN_TIMEOUT_MS,
    });
    if (res.status < 200 || res.status > 299) throw new Error(`ops-svc sale reopen ${res.status}`);
    await res.text().catch(() => '');
  }
}

/**
 * 시작 조립: PEAKET_OPS_HTTP_URL이 있으면 HTTP 어댑터를, 없으면 undefined를 준다.
 * 없을 때는 경고 한 줄만 남기고 승인은 그대로 돈다(정비 일이 나중에 주소가 생기면 다시 부른다).
 */
export function assembleSaleReopen(
  env: Record<string, string | undefined>,
  deps: { warn?: (msg: string) => void; createClient?: (baseUrl: string) => Pick<ExternalHttpClient, 'request'> } = {},
): SaleReopenPort | undefined {
  const url = env.PEAKET_OPS_HTTP_URL;
  if (!url) {
    deps.warn?.('PEAKET_OPS_HTTP_URL이 없어 재승인 뒤 판매 중지 표시 풀기를 ops에 보내지 않는다');
    return undefined;
  }
  const client = deps.createClient ? deps.createClient(url) : createExternalHttpClient({ provider: 'ops-svc', baseUrl: url, timeoutCapMs: SALE_REOPEN_TIMEOUT_MS });
  return new HttpSaleReopen(client, env.PEAKET_INTERNAL_TOKEN);
}
