// 회차 취소 판정 알림 어댑터(ADR-0517 결정 3, docs/features/notify.md §4.17, docs/api/guidelines.md §8.1).
// core-svc 내부 HTTP POST /internal/v1/notify/event-cancellation-decisions를 서비스 사이 토큰(x-peaket-internal-token)과 함께 부른다.
// 2xx만 받은 것이다. 4xx는 DecisionNoticeRejected, 5xx·시간 초과·연결 실패는 그 오류를 던진다(고리가 다시 보낸다).
import type { ExternalHttpClient } from '@peaket/platform';
import { type DecisionNotice, type DecisionNoticeSender, DecisionNoticeRejected } from '../modules/event-cancellations/domain/ports.js';

/** 판정 알림 호출 한도 3초 [가정] */
export const DECISION_NOTICE_TIMEOUT_MS = 3_000;

export class HttpCoreDecisionNotices implements DecisionNoticeSender {
  constructor(
    private readonly client: Pick<ExternalHttpClient, 'request'>,
    private readonly internalToken?: string,
  ) {}

  async send(n: DecisionNotice): Promise<void> {
    const res = await this.client.request({
      method: 'POST',
      path: '/internal/v1/notify/event-cancellation-decisions',
      headers: { 'content-type': 'application/json', ...(this.internalToken ? { 'x-peaket-internal-token': this.internalToken } : {}) },
      body: JSON.stringify(n),
      timeoutCapMs: DECISION_NOTICE_TIMEOUT_MS,
    });
    // 본문은 읽어 버린다(연결을 붙잡지 않게)
    await res.text().catch(() => undefined);
    if (res.status >= 200 && res.status <= 299) return;
    if (res.status >= 400 && res.status <= 499) throw new DecisionNoticeRejected(res.status);
    throw new Error(`core-svc 판정 알림 ${res.status}`);
  }
}
