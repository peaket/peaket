// ops-svc → core-svc '추가 확인 이의의 재검토 결과를 그 사람에게 알리기'(ADR-0681, docs/features/bot-defense.md §12).
// 이의 ID·계정·회차·결과만 싣는다. 처리 메모와 판정의 까닭은 싣지 않는다.
import type { ExternalHttpClient } from '@peaket/platform';
import { type AppealResultNotice, type AppealResultNotices, type CallOptions, CsDispatchCallError, DISPATCH_CALL_DEADLINE_MS } from '../domain/verification-appeal.js';

export class HttpAppealResultNotices implements AppealResultNotices {
  constructor(
    private readonly client: Pick<ExternalHttpClient, 'request'>,
    private readonly internalToken?: string,
  ) {}

  async send(notice: AppealResultNotice, o?: CallOptions): Promise<void> {
    let res: Response;
    try {
      res = await this.client.request({
        method: 'POST',
        path: '/internal/v1/notify/verification-appeal-results',
        headers: { 'content-type': 'application/json', ...(this.internalToken ? { 'x-peaket-internal-token': this.internalToken } : {}) },
        body: JSON.stringify(notice),
        timeoutCapMs: o?.deadlineMs ?? DISPATCH_CALL_DEADLINE_MS,
      });
    } catch {
      throw new CsDispatchCallError('UNAVAILABLE');
    }
    await res.text().catch(() => undefined);
    if (res.status === 202) return;
    // 본문이 틀린 것은 다시 보내도 같다
    throw new CsDispatchCallError(res.status === 422 ? 'INVALID_ARGUMENT' : 'UNAVAILABLE');
  }
}
