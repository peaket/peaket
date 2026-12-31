// 회차 취소와 연기: 파트너의 요청 → 총괄의 귀책 판정 → 판정하지 않은 총괄의 승인(패스키) → 일괄 환불이나 환급 신청 기간.
import { randomUUID } from 'node:crypto';
import { waitFor } from './wait.mjs';

/** 배상은 온라인도 매표소도 산 금액의 10%이고 원 미만은 올린다(ADR-0317·0691) */
export const compensationOf = (amount) => Math.ceil(amount / 10);

/** @param {{ kind: 'CANCEL' | 'POSTPONE', reason: string, faultOpinion?: string, newStartsAt?: string }} body */
export async function requestEventChange(partner, eventId, body, idempotencyKey = randomUUID()) {
  return (await partner.client.call('회차 취소·연기 요청', `POST /v1/partner/events/${eventId}/cancellation`, { headers: { 'idempotency-key': idempotencyKey }, body, expected: [202] })).body;
}

/** 판정하면 서버가 미리보기(dryRun)를 계산해 승인 대기로 둔다 */
export async function judgeEventChange(commander, requestId, fault) {
  const body = { fault, reason: '흐름 시험의 판정', fanNoticeReason: '흐름 시험으로 바뀐 회차입니다' };
  return (await commander.client.call('귀책 판정', `POST /v1/ops/event-cancellations/${requestId}/judgement`, { body })).body;
}

export function approveEventChange(approver, requestId, { reauthToken, expected } = {}) {
  return approver.client.call('회차 취소·연기 승인', `POST /v1/ops/event-cancellations/${requestId}/approvals`, { headers: reauthToken === undefined ? {} : { 'x-reauth-token': reauthToken }, expected });
}

export const eventChangeOf = async (ops, requestId) => (await ops.client.call('회차 취소·연기 상세', `GET /v1/ops/event-cancellations/${requestId}`)).body;
export const partnerEventChange = async (partner, eventId) => (await partner.client.call('파트너가 보는 취소·연기', `GET /v1/partner/events/${eventId}/cancellation`)).body;

/** 다른 공연의 큰 오픈이 가까우면 서버가 환불을 미룬다. 그때는 마지막 값에 미룬 시각이 보인다 */
export function waitForEventChange(ops, requestId, status) {
  let seen;
  return waitFor(
    `회차 상태 ${status}`,
    async () => {
      const detail = await eventChangeOf(ops, requestId);
      seen = { status: detail.status, progress: detail.progress };
      return detail.status === status ? detail : undefined;
    },
    { timeoutMs: 5 * 60_000, everyMs: 2_000, detail: () => seen },
  );
}
