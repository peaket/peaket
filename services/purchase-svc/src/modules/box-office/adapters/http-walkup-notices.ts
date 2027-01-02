// 매표소의 밀린 일을 사람에게 알리는 내부 HTTP(ADR-0690, docs/api/guidelines.md §8.1). 개인정보와 카드 정보는 싣지 않는다.
// - CS 처리함: ops-svc POST /internal/v1/cs-cases. 온라인 환급 실패와 같은 종류(REFUND_FAILED)이고 세부가 다르다
// - 파트너 알림함과 메일: core-svc POST /internal/v1/notify/partner-events
import type { ExternalHttpClient } from '@peaket/platform';
import { requireAccepted } from '../../refund/index.js';
import type { WalkupCaseNotices, WalkupPartnerNotices } from '../domain/ports.js';

const TIMEOUT_MS = 5_000;

type Client = Pick<ExternalHttpClient, 'request'>;

function post(client: Client, internalToken: string | undefined, path: string, body: object): Promise<Response> {
  return client.request({
    method: 'POST',
    path,
    headers: { 'content-type': 'application/json', ...(internalToken ? { 'x-peaket-internal-token': internalToken } : {}) },
    body: JSON.stringify(body),
    timeoutCapMs: TIMEOUT_MS,
  });
}

export class HttpWalkupCaseNotices implements WalkupCaseNotices {
  constructor(
    private readonly client: Client,
    private readonly internalToken?: string,
  ) {}

  async refundRefused(q: Parameters<WalkupCaseNotices['refundRefused']>[0]): Promise<void> {
    await this.#open({
      // 다시 보냈는데 또 거절되면 앞 건이 닫혔어도 새 건이 열려야 한다
      eventKey: `walkup-refund:${q.cancellationId}:${q.refundAttempt}`,
      kind: 'REFUND_FAILED',
      sourceId: q.cancellationId,
      category: 'WALKUP_REFUND',
      createdAt: new Date(q.nowMs).toISOString(),
      eventId: q.eventId,
      detail: `판매 번호 ${q.saleId}\n취소 번호 ${q.cancellationId}\n시도 번호 ${q.refundAttempt}\n환불 금액 ${q.amount}원`,
    });
  }

  async salesUnsettled(q: Parameters<WalkupCaseNotices['salesUnsettled']>[0]): Promise<void> {
    await this.#open({ eventKey: `walkup-unsettled:${q.eventId}`, kind: 'UNKNOWN_PAYMENT', sourceId: q.eventId, category: 'WALKUP_UNSETTLED', createdAt: new Date(q.nowMs).toISOString(), eventId: q.eventId, detail: `끝나지 않은 판매 ${q.saleCount}건` });
  }

  async #open(body: object): Promise<void> {
    await requireAccepted(await post(this.client, this.internalToken, '/internal/v1/cs-cases', body), 'walkup');
  }
}

export class HttpWalkupPartnerNotices implements WalkupPartnerNotices {
  constructor(
    private readonly client: Client,
    private readonly internalToken?: string,
  ) {}

  async salesUnsettled(q: Parameters<WalkupPartnerNotices['salesUnsettled']>[0]): Promise<void> {
    const res = await post(this.client, this.internalToken, '/internal/v1/notify/partner-events', {
      noticeId: `box-office-unsettled:${q.eventId}:${q.promoterId}`,
      type: 'BOX_OFFICE_UNSETTLED',
      promoterId: q.promoterId,
      eventId: q.eventId,
    });
    await res.body?.cancel();
    if (res.status !== 202) throw new Error(`core-svc가 파트너 알림에 ${res.status}로 답했다`);
  }
}
