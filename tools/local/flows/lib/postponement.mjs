// 회차 연기: 파트너 요청 → 총괄 책임자의 판정 → 다른 총괄 책임자의 확정(다시 인증).
import { randomUUID } from 'node:crypto';
import { reauthAdmin } from './admin.mjs';

/**
 * @param {{ stage: any, partner: any, judge: any, approver: any, eventId: string, newStartsAt: string, fanNoticeReason: string }} o
 *   judge와 approver는 서로 다른 관제 계정이어야 하고, approver는 시드 패스키가 있어야 한다(sujin이나 second-commander)
 * @returns 확정한 요청(openapi EventCancellationRequest)
 */
export async function postponeEvent({ stage, partner, judge, approver, eventId, newStartsAt, fanNoticeReason }) {
  const { body: request } = await partner.client.call('연기 요청', `POST /v1/partner/events/${eventId}/cancellation`, {
    headers: { 'idempotency-key': randomUUID() },
    body: { kind: 'POSTPONE', reason: '흐름 시험의 연기 요청', newStartsAt },
    expected: [202],
  });
  const path = `/v1/ops/event-cancellations/${request.requestId}`;
  await judge.client.call('연기 판정', `POST ${path}/judgement`, { body: { fault: 'ORGANIZER', reason: '흐름 시험의 판정', fanNoticeReason } });
  const reauthToken = await reauthAdmin(stage, approver, 'APPROVAL');
  return (await approver.client.call('연기 확정', `POST ${path}/approvals`, { headers: { 'x-reauth-token': reauthToken } })).body;
}
