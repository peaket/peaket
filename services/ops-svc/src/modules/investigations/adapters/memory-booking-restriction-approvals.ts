// BOOKING_RESTRICTION 승인 업무(남용 제한 확인·소명 풀기)의 메모리 판(F-06-4 남은 몫 2026-12-04, ADR-0422 결정 4). DB 판과 같은 규칙이다:
// 같은 승인 ID는 한 번만 넣고, 상태는 from일 때만 바꾸며 판을 1 올린다.
import type { BookingRestrictionApproval, BookingRestrictionApprovalStore } from '../domain/abuse-restriction.js';

export class MemoryBookingRestrictionApprovals implements BookingRestrictionApprovalStore {
  readonly records = new Map<string, BookingRestrictionApproval>();

  async insert(r: BookingRestrictionApproval): Promise<boolean> {
    if (this.records.has(r.approvalId)) return false;
    this.records.set(r.approvalId, { ...r });
    return true;
  }

  async get(approvalId: string): Promise<BookingRestrictionApproval | null> {
    const r = this.records.get(approvalId);
    return r ? { ...r } : null;
  }

  async list(q: Parameters<BookingRestrictionApprovalStore['list']>[0]): Promise<BookingRestrictionApproval[]> {
    return [...this.records.values()]
      .filter((r) => (q.status === undefined || q.status.includes(r.status)) && (q.requesterId === undefined || r.requestedBy === q.requesterId))
      .sort((a, b) => b.createdAtMs - a.createdAtMs || (a.approvalId < b.approvalId ? -1 : 1))
      .slice(0, q.limit)
      .map((r) => ({ ...r }));
  }

  async setStatus(i: Parameters<BookingRestrictionApprovalStore['setStatus']>[0]): Promise<boolean> {
    const r = this.records.get(i.approvalId);
    if (!r || !i.from.includes(r.status)) return false;
    this.records.set(i.approvalId, {
      ...r,
      status: i.status,
      ...(i.approverId !== undefined ? { approverId: i.approverId } : {}),
      ...(i.closeReason !== undefined ? { closeReason: i.closeReason } : {}),
      ...(i.executionDueAtMs !== undefined ? { executionDueAtMs: i.executionDueAtMs } : {}),
      updatedAtMs: i.nowMs,
      version: r.version + 1,
    });
    return true;
  }

  async waitingExecutions(limit: number): Promise<BookingRestrictionApproval[]> {
    return [...this.records.values()]
      .filter((r) => r.status === 'EXECUTING' && r.executionDueAtMs !== null)
      .sort((a, b) => a.executionDueAtMs! - b.executionDueAtMs! || (a.approvalId < b.approvalId ? -1 : a.approvalId > b.approvalId ? 1 : 0))
      .slice(0, limit)
      .map((r) => ({ ...r }));
  }
}
