// 승인 업무 메모리 저장소(단위·HTTP 시험, 로컬). Drizzle 저장소와 같은 규칙을 지킨다.
import type { AuditChain, AuditRecord } from '../../audit/audit.js';
import { openContractApproval, type ContractApprovalRecord, type SettlementAdjustmentApprovalRecord } from '../domain/approval.js';
import {
  PAYMENT_OPS_OPEN_STATUSES,
  type PaymentOpsAction,
  type PaymentOpsApprovalRecord,
  type PaymentOpsDomain,
  type PaymentOpsKind,
  type PaymentOpsPg,
  type PaymentOpsPrecheckSnapshot,
  type PaymentOpsResultSnapshot,
  type PaymentOpsStatus,
} from '../domain/payment-ops.js';
import type { ApprovalVote, ContractApprovalStore, PaymentOpsApprovalStore, SettlementAdjustmentApprovalStore } from '../domain/ports.js';

export class MemoryContractApprovalStore implements ContractApprovalStore {
  readonly rows = new Map<string, ContractApprovalRecord>();
  readonly votes: ApprovalVote[] = [];

  constructor(private readonly audit?: AuditChain) {}

  async insert(r: ContractApprovalRecord, audit?: AuditRecord) {
    const existing = this.rows.get(r.approvalId);
    if (existing) return { record: { ...existing }, created: false };
    const open = [...this.rows.values()].find((x) => x.promoterId === r.promoterId && openContractApproval(x));
    if (open) return 'conflict' as const;
    // 감사를 먼저 쓴다(실패하면 행도 남지 않는다. DB 트랜잭션과 같은 답)
    if (audit) await this.audit?.append(audit);
    this.rows.set(r.approvalId, { ...r, current: { ...r.current } });
    return { record: { ...r }, created: true };
  }

  async find(approvalId: string) {
    return this.rows.get(approvalId);
  }

  async findOpenByPromoter(promoterId: string) {
    return [...this.rows.values()].find((r) => r.promoterId === promoterId && openContractApproval(r));
  }

  async save(r: ContractApprovalRecord, audit?: AuditRecord, vote?: ApprovalVote): Promise<boolean> {
    const current = this.rows.get(r.approvalId);
    if (!current || current.version !== r.version - 1) return false;
    // 감사를 먼저 쓴다(실패하면 상태·투표도 남지 않는다. DB 트랜잭션과 같은 답)
    if (audit) await this.audit?.append(audit);
    this.rows.set(r.approvalId, { ...r, current: { ...r.current } });
    if (vote) this.votes.push({ ...vote });
    return true;
  }

  async list(filter: { status?: readonly string[] | undefined; requesterId?: string | undefined; awaitingApprover?: string | undefined; limit: number }) {
    return [...this.rows.values()]
      .filter((r) => !filter.status || filter.status.includes(r.status))
      .filter((r) => !filter.requesterId || r.requestedBy === filter.requesterId)
      .filter((r) => !filter.awaitingApprover || ((r.status === 'PENDING_APPROVAL' || r.status === 'FAILED') && r.requestedBy !== filter.awaitingApprover))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, filter.limit);
  }
}

/** 정산서 수기 조정 승인 업무 메모리 저장소. Drizzle 저장소와 같은 규칙(버전 조건부, 투표는 같은 승인자 한 번, 요청자 투표 금지)을 지킨다 */
export class MemorySettlementAdjustmentApprovalStore implements SettlementAdjustmentApprovalStore {
  readonly rows = new Map<string, SettlementAdjustmentApprovalRecord>();
  readonly votes: ApprovalVote[] = [];

  constructor(private readonly audit?: AuditChain) {}

  #withVotes(r: SettlementAdjustmentApprovalRecord): SettlementAdjustmentApprovalRecord {
    const mine = this.votes.filter((v) => v.approvalId === r.approvalId).sort((a, b) => a.approvedAt.getTime() - b.approvedAt.getTime());
    return { ...r, approvals: mine.map((v) => v.approverId), approvedAt: mine[0]?.approvedAt ?? null };
  }

  async insert(r: SettlementAdjustmentApprovalRecord, audit?: AuditRecord) {
    const existing = this.rows.get(r.approvalId);
    if (existing) return { record: this.#withVotes(existing), created: false };
    if (audit) await this.audit?.append(audit);
    this.rows.set(r.approvalId, { ...r, approvals: [] });
    return { record: this.#withVotes(r), created: true };
  }

  async find(approvalId: string) {
    const r = this.rows.get(approvalId);
    return r ? this.#withVotes(r) : undefined;
  }

  async save(r: SettlementAdjustmentApprovalRecord, audit?: AuditRecord, vote?: ApprovalVote): Promise<boolean> {
    const current = this.rows.get(r.approvalId);
    if (!current || current.version !== r.version - 1) return false;
    if (vote && vote.approverId === vote.requesterId) throw new Error('approval_vote_not_requester_check');
    if (audit) await this.audit?.append(audit);
    this.rows.set(r.approvalId, { ...r });
    if (vote && !this.votes.some((v) => v.approvalId === vote.approvalId && v.approverId === vote.approverId)) this.votes.push({ ...vote });
    return true;
  }

  async list(filter: { status?: readonly string[] | undefined; requesterId?: string | undefined; awaitingApprover?: string | undefined; limit: number }) {
    return [...this.rows.values()]
      .filter((r) => !filter.status || filter.status.length === 0 || filter.status.includes(r.status))
      .filter((r) => !filter.requesterId || r.requestedBy === filter.requesterId)
      .filter((r) => !filter.awaitingApprover || ((r.status === 'PENDING_APPROVAL' || r.status === 'FAILED') && r.requestedBy !== filter.awaitingApprover))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, filter.limit)
      .map((r) => this.#withVotes(r));
  }
}

/** 운영 결제 도구 승인 업무 메모리 저장소. Drizzle 저장소와 같은 규칙(버전 조건부, 열린 요청 하나, 요청자 투표 금지)을 지킨다 */
export interface MemoryPaymentOpsRow {
  approvalId: string;
  kind: PaymentOpsKind;
  targetRef: string;
  amount: number;
  reasonCode: string;
  reasonText: string;
  requestedBy: string;
  requesterRole: string;
  requiredApprovals: 2;
  status: PaymentOpsStatus;
  closeReason: string | null;
  approverId: string | null;
  dueAt: null;
  createdAt: Date;
  updatedAt: Date;
  version: number;
}

export interface MemoryPaymentOpsActionRow {
  approvalId: string;
  action: PaymentOpsAction;
  domain: PaymentOpsDomain;
  targetId: string;
  orderId: string;
  cancellationId: string;
  attempt: number;
  amount: number;
  pg: PaymentOpsPg;
  status: PaymentOpsStatus;
  precheck: PaymentOpsPrecheckSnapshot;
  result: PaymentOpsResultSnapshot | null;
  resultCode: string | null;
  executedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export class MemoryPaymentOpsStore implements PaymentOpsApprovalStore {
  readonly rows = new Map<string, MemoryPaymentOpsRow>();
  readonly actions = new Map<string, MemoryPaymentOpsActionRow>();
  readonly votes: ApprovalVote[] = [];

  constructor(private readonly audit?: AuditChain) {}

  #compose(row: MemoryPaymentOpsRow, action: MemoryPaymentOpsActionRow): PaymentOpsApprovalRecord {
    const mine = this.votes.filter((v) => v.approvalId === row.approvalId).sort((a, b) => a.approvedAt.getTime() - b.approvedAt.getTime());
    return {
      ...row,
      action: action.action,
      domain: action.domain,
      targetId: action.targetId,
      orderId: action.orderId,
      cancellationId: action.cancellationId,
      attempt: action.attempt,
      pg: action.pg,
      precheck: action.precheck,
      result: action.result,
      resultCode: action.resultCode,
      executedAt: action.executedAt,
      approvals: mine.map((v) => v.approverId),
      approvedAt: mine[0]?.approvedAt ?? null,
    };
  }

  #find(approvalId: string): PaymentOpsApprovalRecord | undefined {
    const row = this.rows.get(approvalId);
    const action = this.actions.get(approvalId);
    return row && action ? this.#compose(row, action) : undefined;
  }

  async insert(r: PaymentOpsApprovalRecord, audit?: AuditRecord): Promise<{ record: PaymentOpsApprovalRecord; created: boolean } | 'open-conflict'> {
    const existing = this.#find(r.approvalId);
    if (existing) return { record: existing, created: false };
    const open = [...this.actions.values()].find(
      (a) =>
        (PAYMENT_OPS_OPEN_STATUSES as readonly string[]).includes(a.status) &&
        a.domain === r.domain &&
        a.targetId === r.targetId &&
        a.cancellationId === r.cancellationId &&
        a.attempt === r.attempt,
    );
    if (open) return 'open-conflict';
    if (audit) await this.audit?.append(audit);
    this.rows.set(r.approvalId, {
      approvalId: r.approvalId,
      kind: r.kind,
      targetRef: r.targetRef,
      amount: r.amount,
      reasonCode: r.reasonCode,
      reasonText: r.reasonText,
      requestedBy: r.requestedBy,
      requesterRole: r.requesterRole,
      requiredApprovals: 2,
      status: r.status,
      closeReason: r.closeReason,
      approverId: r.approverId,
      dueAt: null,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      version: r.version,
    });
    this.actions.set(r.approvalId, {
      approvalId: r.approvalId,
      action: r.action,
      domain: r.domain,
      targetId: r.targetId,
      orderId: r.orderId,
      cancellationId: r.cancellationId,
      attempt: r.attempt,
      amount: r.amount,
      pg: r.pg,
      status: r.status,
      precheck: r.precheck,
      result: r.result,
      resultCode: r.resultCode,
      executedAt: r.executedAt,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    });
    return { record: this.#find(r.approvalId) ?? r, created: true };
  }

  async find(approvalId: string): Promise<PaymentOpsApprovalRecord | undefined> {
    return this.#find(approvalId);
  }

  async save(r: PaymentOpsApprovalRecord, audit?: AuditRecord, vote?: ApprovalVote): Promise<boolean> {
    const currentRow = this.rows.get(r.approvalId);
    const currentAction = this.actions.get(r.approvalId);
    if (!currentRow || !currentAction || currentRow.version !== r.version - 1) return false;
    if (vote && vote.approverId === vote.requesterId) throw new Error('approval_vote_not_requester_check');
    if (audit) await this.audit?.append(audit);
    this.rows.set(r.approvalId, {
      approvalId: r.approvalId,
      kind: r.kind,
      targetRef: r.targetRef,
      amount: r.amount,
      reasonCode: r.reasonCode,
      reasonText: r.reasonText,
      requestedBy: r.requestedBy,
      requesterRole: r.requesterRole,
      requiredApprovals: 2,
      status: r.status,
      closeReason: r.closeReason,
      approverId: r.approverId,
      dueAt: null,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      version: r.version,
    });
    this.actions.set(r.approvalId, {
      approvalId: r.approvalId,
      action: r.action,
      domain: r.domain,
      targetId: r.targetId,
      orderId: r.orderId,
      cancellationId: r.cancellationId,
      attempt: r.attempt,
      amount: r.amount,
      pg: r.pg,
      status: r.status,
      precheck: r.precheck,
      result: r.result,
      resultCode: r.resultCode,
      executedAt: r.executedAt,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    });
    if (vote && !this.votes.some((v) => v.approvalId === vote.approvalId && v.approverId === vote.approverId)) this.votes.push({ ...vote });
    return true;
  }

  async list(filter: { status?: readonly string[] | undefined; requesterId?: string | undefined; awaitingApprover?: string | undefined; limit: number }): Promise<PaymentOpsApprovalRecord[]> {
    return [...this.rows.values()]
      .filter((r) => !filter.status || filter.status.length === 0 || filter.status.includes(r.status))
      .filter((r) => !filter.requesterId || r.requestedBy === filter.requesterId)
      .filter((r) => !filter.awaitingApprover || ((r.status === 'PENDING_APPROVAL' || r.status === 'FAILED') && r.requestedBy !== filter.awaitingApprover))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, filter.limit)
      .map((r) => this.#find(r.approvalId))
      .filter((r): r is PaymentOpsApprovalRecord => r !== undefined);
  }
}
