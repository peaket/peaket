// 승인 업무 수명주기 메모리 저장소(단위 시험·개발). 상태 행과 감사를 같은 호출에 쌓는다.
import type { AuditChain, AuditRecord } from '../../audit/audit.js';
import type { ApprovalLifecycleRecord, LifecycleKind } from '../domain/approval-lifecycle.js';
import type { ApprovalLifecycleStore } from '../domain/lifecycle-ports.js';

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
    this.rows.set(record.approvalId, { ...record, approvals: [...record.approvals] });
    if (audit) for (const a of Array.isArray(audit) ? audit : [audit]) await this.audit?.append(a);
    return true;
  }

  async list(filter: { status?: readonly string[] | undefined; kind?: LifecycleKind | undefined; targetAccountId?: string | undefined; limit: number }): Promise<ApprovalLifecycleRecord[]> {
    return [...this.rows.values()]
      .filter((r) => !filter.status || filter.status.includes(r.status))
      .filter((r) => !filter.kind || r.kind === filter.kind)
      .filter((r) => !filter.targetAccountId || r.targetAccountId === filter.targetAccountId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, filter.limit);
  }
}
