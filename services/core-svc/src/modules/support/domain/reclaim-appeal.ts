// 양도 회수의 예고와 결과(ADR-0623, POL-038 ③). 화면용 사본이고, 대상과 기한은 원본을 가진 ops-svc가 확인한다.
import { createHash } from 'node:crypto';

export type ReclaimOutcome = 'NOT_RECLAIMED' | 'RECLAIMED';

export interface ReclaimAppealViewRecord {
  /** 승인 업무 ID. 소명의 targetId다 */
  readonly approvalId: string;
  readonly accountId: string;
  readonly eventId: string;
  readonly ticketId: string;
  readonly seatLabel: string | null;
  readonly dueAtMs: number;
  readonly outcome: ReclaimOutcome | null;
}

/** 회수 예고 하나에 소명도 하나다. ID를 승인 업무에서 정해 두면 겹친 제출이 두 건이 되지 않고, ops에 이은 뒤 저장에 실패해도 같은 ID로 다시 낸다 */
export function reclaimAppealId(approvalId: string): string {
  const h = createHash('sha256').update(`reclaim-appeal:${approvalId.toLowerCase()}`).digest();
  h[6] = (h[6]! & 0x0f) | 0x80;
  h[8] = (h[8]! & 0x3f) | 0x80;
  const x = h.toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20, 32)}`;
}

export function reclaimAppealRequestResponse(v: ReclaimAppealViewRecord): Record<string, unknown> {
  return { requestId: v.approvalId, eventId: v.eventId, ticketId: v.ticketId, seatLabel: v.seatLabel, dueAt: new Date(v.dueAtMs).toISOString(), status: v.outcome ?? 'OPEN' };
}
