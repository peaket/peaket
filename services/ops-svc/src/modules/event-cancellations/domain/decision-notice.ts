// 끝난 회차 취소·연기 요청에서 파트너 알림의 내용을 만든다(ADR-0517 결정 3).
import type { EventCancellationRecord, EventCancellationStatus } from './event-cancellation.js';
import type { DecisionNoticeDue } from './ports.js';

const CONFIRMED_STATUSES: ReadonlySet<EventCancellationStatus> = new Set(['APPROVED', 'RUNNING', 'PAUSED', 'REFUND_WINDOW', 'COMPLETED']);

/** 확정은 일괄 환불 시작의 답까지 적힌 뒤다. 그전에는 PENDING_APPROVAL로 돌아갈 수 있다. 판정 뒤 반려(JUDGED)는 끝난 것이 아니다 */
export const isDecisionNoticeTarget = (r: EventCancellationRecord): boolean =>
  Boolean(r.promoterId) && (r.status === 'REJECTED' || (r.refundJobState !== null && CONFIRMED_STATUSES.has(r.status)));

/** isDecisionNoticeTarget인 요청의 알림 */
export function decisionNoticeDueOf(r: EventCancellationRecord): DecisionNoticeDue {
  const common = { requestId: r.requestId, eventId: r.eventId, promoterId: r.promoterId!, kind: r.kind };
  // 반려된 요청은 더 바뀌지 않으므로 고친 시각이 반려 시각이다. 확정된 요청은 멈춤·재개가 고친 시각을 옮기므로 확정 시각을 쓴다
  if (r.status === 'REJECTED') return { notice: { ...common, result: 'REJECTED', reason: r.rejectionReason ?? '' }, decidedAtMs: r.updatedAt.getTime() };
  const confirmedAt = r.approvedAt ?? r.updatedAt;
  return {
    notice: { ...common, result: 'CONFIRMED', ...(r.kind === 'POSTPONE' && r.newStartsAt ? { newStartsAt: r.newStartsAt.toISOString() } : {}), ...(r.fault ? { fault: r.fault, confirmedAt: confirmedAt.toISOString() } : {}) },
    decidedAtMs: confirmedAt.getTime(),
  };
}
