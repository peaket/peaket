// 지급 승인 업무 메모리 저장소(단위 시험·개발).
// DB 판과 같은 규칙을 지킨다: 판(version)이 맞을 때만 저장하고, 목록에서 요청자 자신의 건은 승인 대기에서 뺀다.
import type { AuditChain, AuditRecord } from '../../audit/audit.js';
import type { PayoutApprovalStore } from '../domain/ports.js';
import { PayoutApprovalProblem, type PayoutApprovalRecord } from '../domain/payout-approval.js';
import { MemoryExpiryLedger } from './memory-expiry-ledger.js';

export class MemoryPayoutApprovalStore implements PayoutApprovalStore {
  readonly rows = new Map<string, PayoutApprovalRecord>();
  readonly expiry = new MemoryExpiryLedger();

  constructor(private readonly audit?: AuditChain) {}

  async insert(record: PayoutApprovalRecord, audit?: AuditRecord) {
    this.rows.set(record.approvalId, { ...record });
    if (audit) await this.audit?.append(audit);
  }
  async find(approvalId: string) {
    return this.rows.get(approvalId);
  }
  async findActiveByBatch(batchId: string) {
    return [...this.rows.values()].find((r) => r.batchId === batchId && (r.status === 'PENDING_APPROVAL' || r.status === 'APPROVED' || r.status === 'EXECUTING'));
  }
  async save(record: PayoutApprovalRecord, audit?: AuditRecord): Promise<boolean> {
    const current = this.rows.get(record.approvalId);
    // 낙관적 잠금: 내가 읽은 판 바로 다음 판일 때만 쓴다. 그사이 다른 사람이 먼저 바꿨으면 false로 알린다.
    if (!current || current.version !== record.version - 1) return false;
    this.rows.set(record.approvalId, { ...record });
    if (audit) await this.audit?.append(audit);
    return true;
  }
  async list(filter: { status?: readonly string[] | undefined; requesterId?: string | undefined; awaitingApprover?: string | undefined; limit: number }) {
    // awaitingApprover: 내가 승인할 수 있는 건만 고른다. 요청자 자신의 건은 승인 대기에서 빼고,
    // 실행에 실패한 FAILED도 넣어 다시 승인할 수 있게 한다(2인 승인 원칙은 그대로다).
    return [...this.rows.values()]
      .filter((r) => !filter.status || filter.status.includes(r.status))
      .filter((r) => !filter.requesterId || r.requesterId === filter.requesterId)
      .filter((r) => !filter.awaitingApprover || ((r.status === 'PENDING_APPROVAL' || r.status === 'FAILED') && r.requesterId !== filter.awaitingApprover))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, filter.limit);
  }
  async listByBatch(batchId: string) {
    return [...this.rows.values()].filter((r) => r.batchId === batchId);
  }
  async wasReleased(batchId: string) {
    return [...this.rows.values()].some((r) => r.batchId === batchId && r.status === 'REJECTED');
  }
}
