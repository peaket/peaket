// 승인 업무 수명주기 메모리 저장소(단위 시험·개발). 상태 행과 감사를 같은 호출에 쌓는다.
import type { AuditChain, AuditRecord } from '../../audit/audit.js';
import { canSeeLifecycle, type ApprovalLifecycleRecord } from '../domain/approval-lifecycle.js';
import type { ApprovalLifecycleStore, LifecycleListFilter } from '../domain/lifecycle-ports.js';

export class MemoryApprovalLifecycleStore implements ApprovalLifecycleStore {
  readonly rows = new Map<string, ApprovalLifecycleRecord>();
  #lastNow = Number.NEGATIVE_INFINITY;
  #lastAuditCount = 0;

  constructor(private readonly audit?: AuditChain) {}

  /** 단위 시험이 beforeEach에서 시계를 되돌리거나 감사 체인을 비우면 앞선 시험의 승인을 버린다. 운영 DB 저장소에는 없는 메모리 전용 동작이다. */
  #tickBusy = false;
  async withTickLease<T>(fn: () => Promise<T>): Promise<T | undefined> {
    if (this.#tickBusy) return undefined;
    this.#tickBusy = true;
    try {
      return await fn();
    } finally {
      this.#tickBusy = false;
    }
  }

  resetForClock(nowMs: number): void {
    const entries = (this.audit as unknown as { entries?: unknown[] } | undefined)?.entries;
    if (Array.isArray(entries) && entries.length < this.#lastAuditCount) this.rows.clear();
    if (Array.isArray(entries)) this.#lastAuditCount = entries.length;
    if (nowMs < this.#lastNow) this.rows.clear();
    this.#lastNow = nowMs;
  }

  /**
   * 같은 승인 ID가 이미 있으면 운영 저장소(Drizzle, approval_request 기본 키)와 같은 모양으로 던지고 처음 행을 그대로 둔다
   * (PostgreSQL 23505·제약 approval_request_pkey, ADR-0423 결정 1). 건에서 고정한 승인 ID의 겨룬 저장을 유스케이스가 409로 바꾼다
   */
  async insert(record: ApprovalLifecycleRecord, audit?: AuditRecord): Promise<void> {
    if (this.rows.has(record.approvalId)) {
      throw Object.assign(new Error('duplicate key value violates unique constraint "approval_request_pkey"'), { code: '23505', constraint: 'approval_request_pkey' });
    }
    this.rows.set(record.approvalId, { ...record, approvals: [...record.approvals] });
    if (audit) await this.audit?.append(audit);
  }

  async find(approvalId: string): Promise<ApprovalLifecycleRecord | undefined> {
    return this.rows.get(approvalId);
  }

  async save(record: ApprovalLifecycleRecord, audit?: AuditRecord | readonly AuditRecord[]): Promise<boolean> {
    const current = this.rows.get(record.approvalId);
    // 실행 중→실패만 같은 판에서 끝나고, 그 밖의 전이는 직전 판에서만 나아간다(동시 승인 두 개가 같은 새 판을 쓰지 못한다).
    const expected = record.status === 'FAILED' ? record.version : record.version - 1;
    if (!current || current.version !== expected) return false;
    // 예고와 소명은 따로 고친다(운영 저장소의 save도 그 칸을 쓰지 않는다)
    this.rows.set(record.approvalId, { ...record, approvals: [...record.approvals], appealNotBefore: current.appealNotBefore, ...(current.reclaim ? { reclaim: current.reclaim } : {}) });
    if (audit) for (const a of Array.isArray(audit) ? audit : [audit]) await this.audit?.append(a);
    return true;
  }

  async startReclaimNotice(approvalId: string, appealNotBefore: Date): Promise<boolean> {
    const r = this.rows.get(approvalId);
    if (!r?.reclaim || (r.reclaim.state !== 'NONE' && r.reclaim.state !== 'SENDING')) return false;
    const due = Math.max(r.appealNotBefore?.getTime() ?? 0, appealNotBefore.getTime());
    this.rows.set(approvalId, { ...r, appealNotBefore: new Date(due), reclaim: { ...r.reclaim, state: 'SENDING' } });
    return true;
  }

  async finishReclaimNotice(approvalId: string, state: 'OPEN' | 'CLOSED'): Promise<void> {
    const r = this.rows.get(approvalId);
    if (!r?.reclaim || r.reclaim.state === 'CLOSED' || (state === 'OPEN' && r.reclaim.state !== 'SENDING')) return;
    this.rows.set(approvalId, { ...r, reclaim: { ...r.reclaim, state } });
  }

  async attachReclaimAppeal(i: { approvalId: string; appealId: string; submittedAt: Date }): Promise<boolean> {
    const r = this.rows.get(i.approvalId);
    if (!r?.reclaim) return false;
    if (r.reclaim.appealId !== null) return r.reclaim.appealId === i.appealId;
    if (r.status !== 'PENDING_APPROVAL' && r.status !== 'ESCALATED') return false;
    this.rows.set(i.approvalId, { ...r, reclaim: { ...r.reclaim, appealId: i.appealId, appealSubmittedAt: i.submittedAt } });
    return true;
  }

  async openReclaimNotices(limit: number): Promise<ApprovalLifecycleRecord[]> {
    return [...this.rows.values()]
      .filter((r) => r.reclaim && r.reclaim.state !== 'CLOSED')
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .slice(0, limit);
  }

  async list(filter: LifecycleListFilter): Promise<ApprovalLifecycleRecord[]> {
    return [...this.rows.values()]
      .filter((r) => !filter.status || filter.status.includes(r.status))
      .filter((r) => !filter.kinds || filter.kinds.includes(r.kind))
      .filter((r) => !filter.requesterId || r.requesterId === filter.requesterId)
      .filter((r) => !filter.visibleTo || canSeeLifecycle(r, filter.visibleTo))
      .filter((r) => !filter.targetAccountId || r.targetAccountId === filter.targetAccountId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, filter.limit);
  }
}
