// 정산 계좌가 바뀌었음을 core-svc notify에 넘긴다(POST /internal/v1/notify/partner-events, ADR-0682, docs/features/notify.md §4.16).
// 은행과 계좌번호는 넘기지 않는다. 받는 주소는 core-svc가 보낼 때 판매자 정보에서 읽는다.
import { createExternalHttpClient, type ExternalHttpClient } from '@peaket/platform';
import type { PayoutAccountNotices } from '../domain/ports.js';

const TIMEOUT_MS = 3_000;

export class HttpPayoutAccountNotices implements PayoutAccountNotices {
  readonly #client: Pick<ExternalHttpClient, 'request'>;

  constructor(
    baseUrl: string,
    private readonly internalToken?: string,
    fetchImpl?: typeof fetch,
  ) {
    this.#client = createExternalHttpClient({ provider: 'core-svc', baseUrl, timeoutCapMs: TIMEOUT_MS, ...(fetchImpl ? { fetch: fetchImpl } : {}) });
  }

  async changed(c: Parameters<PayoutAccountNotices['changed']>[0]): Promise<void> {
    const res = await this.#client.request({
      method: 'POST',
      path: '/internal/v1/notify/partner-events',
      headers: { 'content-type': 'application/json', ...(this.internalToken ? { 'x-peaket-internal-token': this.internalToken } : {}) },
      body: JSON.stringify({
        noticeId: `payout-account-changed:${c.changeId}`,
        type: 'PAYOUT_ACCOUNT_CHANGED',
        promoterId: c.promoterId,
        changedAt: c.changedAt.toISOString(),
        holdUntil: c.holdUntil.toISOString(),
      }),
      timeoutCapMs: TIMEOUT_MS,
    });
    await res.text().catch(() => undefined);
    if (res.status !== 202) throw new Error(`core-svc 정산 계좌 변경 알림 ${res.status}`);
  }
}
