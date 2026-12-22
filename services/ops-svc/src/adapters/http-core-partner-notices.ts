// 파트너 긴급 공지 어댑터(ADR-0518 결정 1, docs/features/notify.md §4.17, docs/api/guidelines.md §8.1).
// core-svc 내부 HTTP POST /internal/v1/notify/partner-urgent-notices를 서비스 사이 토큰(x-peaket-internal-token)과 함께 부른다.
// 4xx는 PartnerNoticeRejected, 5xx·시간 초과·연결 실패·모르는 답은 그 오류를 던진다(고리가 다시 보낸다).
import type { ExternalHttpClient } from '@peaket/platform';
import { z } from 'zod';
import type { PartnerNoticeRecord } from '../modules/partner-notices/domain/partner-notice.js';
import { PartnerNoticeRejected, type PartnerNoticeSender } from '../modules/partner-notices/domain/ports.js';

/** 호출 한도 5초 [가정]. core-svc가 모든 판매자에게 넣는 시간을 담고, 다시 보내는 간격(15초)보다 짧다 */
export const PARTNER_NOTICE_TIMEOUT_MS = 5_000;

const Reply = z.object({ recipientCount: z.number().int().min(0) });

export class HttpCorePartnerNotices implements PartnerNoticeSender {
  constructor(
    private readonly client: Pick<ExternalHttpClient, 'request'>,
    private readonly internalToken?: string,
  ) {}

  async send(n: PartnerNoticeRecord): Promise<number> {
    const res = await this.client.request({
      method: 'POST',
      path: '/internal/v1/notify/partner-urgent-notices',
      headers: { 'content-type': 'application/json', ...(this.internalToken ? { 'x-peaket-internal-token': this.internalToken } : {}) },
      // 보낸 사람과 역할은 넘기지 않는다(파트너에게 보이지 않는다)
      body: JSON.stringify({
        noticeId: n.noticeId,
        targetKind: n.targetKind,
        ...(n.eventId === null ? {} : { eventId: n.eventId }),
        phase: n.phase,
        title: n.title,
        body: n.body,
        channels: n.channels,
        sentAt: new Date(n.sentAtMs).toISOString(),
      }),
      timeoutCapMs: PARTNER_NOTICE_TIMEOUT_MS,
    });
    const text = await res.text();
    if (res.status >= 400 && res.status <= 499) throw new PartnerNoticeRejected(res.status);
    if (res.status < 200 || res.status > 299) throw new Error(`core-svc 긴급 공지 ${res.status}`);
    return Reply.parse(JSON.parse(text)).recipientCount;
  }
}
