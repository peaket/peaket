// 고객 취소 남용 표시를 ops-svc CS 처리함 ABUSE_FLAG(category CANCEL_COUNT, 대상 = 결제자 계정)로 여는 어댑터(F-06-4 남은 몫 2026-12-04, R-T13 ①, ADR-0422 결정 4).
// POST /internal/v1/cs-cases, 본문 { eventKey, kind: 'ABUSE_FLAG', sourceId: 계정, category: 'CANCEL_COUNT', createdAt: 취소 시각 }, 내부 토큰 머리, 5초.
// eventKey는 `abuse-flag:{넘음이 된 취소 ID}`의 SHA-256 앞 16바이트 UUID다(같은 넘음을 여러 번 보내도 ops가 cs_case_request에 한 번만 적는다, ADR-0364 결정 4).
// 2xx이고 본문 accepted: true여야 연 것이다. 그 밖 답은 CsCaseRejected, 시간 초과·연결 실패는 그 오류 그대로 던진다(부른 쪽 훑기가 다시 보낼 목록에 둔다).
import type { ExternalHttpClient } from '@peaket/platform';
import { caseEventKey } from '../domain/case-event-key.js';
import { requireAccepted } from './cs-case-response.js';
import type { AbuseFlagNotice } from '../domain/ports.js';

/** ops 내부 호출 한도 5초 [가정] */
const TIMEOUT_MS = 5_000;

export class HttpAbuseFlagNotice implements AbuseFlagNotice {
  constructor(
    private readonly client: Pick<ExternalHttpClient, 'request'>,
    private readonly internalToken?: string,
  ) {}

  async flag(i: Parameters<AbuseFlagNotice['flag']>[0]): Promise<void> {
    // 계정 ID와 취소 ID에서 만든 열쇠만 싣는다(이름·연락처·취소 내역 없음)
    const res = await this.client.request({
      method: 'POST',
      path: '/internal/v1/cs-cases',
      headers: { 'content-type': 'application/json', ...(this.internalToken ? { 'x-peaket-internal-token': this.internalToken } : {}) },
      body: JSON.stringify({ eventKey: caseEventKey('abuse-flag', i.cancellationId), kind: 'ABUSE_FLAG', sourceId: i.accountId, category: 'CANCEL_COUNT', createdAt: new Date(i.atMs).toISOString() }),
      timeoutCapMs: TIMEOUT_MS,
    });
    await requireAccepted(res, 'abuse-flag');
  }
}
