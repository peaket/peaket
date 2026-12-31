// 승인 업무 Drizzle 저장소(ops DB, BAT-615 LCH-070, ADR-0320).
// 승인 상태·계약 변경 값·투표·감사를 같은 트랜잭션에 쓴다. 버전 조건부 갱신으로 동시 승인을 한 번만 반영한다.
import { and, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import type { Database } from '@peaket/platform';
import { appendAuditIn, type AuditRecord } from '../../../audit/audit.js';
import type { ApprovalVote, ContractApprovalStore, PaymentOpsApprovalStore, SettlementAdjustmentApprovalStore } from '../../domain/ports.js';
import type { ContractApprovalRecord, ContractApprovalStatus, ContractTermsSnapshot, GuaranteeKind, SettlementAdjustmentApprovalRecord, SettlementAdjustmentApprovalStatus } from '../../domain/approval.js';
import { PAYMENT_OPS_KINDS, type PaymentOpsAction, type PaymentOpsApprovalRecord, type PaymentOpsDomain, type PaymentOpsKind, type PaymentOpsPg, type PaymentOpsPrecheckSnapshot, type PaymentOpsResultSnapshot, type PaymentOpsStatus } from '../../domain/payment-ops.js';
import { approvalRequest, approvalVote, paymentOpsAction, promoterContractChange } from './schema.js';

const pgCode = (e: unknown): string | undefined => {
  const any = e as { code?: unknown; cause?: { code?: unknown } } | undefined;
  const c = any?.code ?? any?.cause?.code;
  return typeof c === 'string' ? c : undefined;
};
const pgConstraint = (e: unknown): string | undefined => {
  const any = e as { constraint?: unknown; cause?: { constraint?: unknown } } | undefined;
  const c = any?.constraint ?? any?.cause?.constraint;
  return typeof c === 'string' ? c : undefined;
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Row = {
  id: string;
  targetRef: string;
  reasonText: string;
  requestedBy: string;
  status: string;
  closeReason: string | null;
  approverId: string | null;
  createdAt: Date;
  updatedAt: Date;
  version: number;
  promoterId: string;
  currentCommissionRateBp: number;
  currentGuaranteeRateBp: number;
  currentGuaranteeKind: string;
  currentValidFrom: Date;
  requestedCommissionRateBp: number | null;
  requestedGuaranteeRateBp: number | null;
  requestedGuaranteeKind: string | null;
  requesterRole: string;
};

const record = (r: Row): ContractApprovalRecord => {
  const current: ContractTermsSnapshot = {
    commissionRateBp: r.currentCommissionRateBp,
    guaranteeRateBp: r.currentGuaranteeRateBp,
    guaranteeKind: r.currentGuaranteeKind as GuaranteeKind,
    validFrom: r.currentValidFrom.toISOString(),
  };
  return {
    approvalId: r.id,
    promoterId: r.promoterId,
    current,
    requestedCommissionRateBp: r.requestedCommissionRateBp,
    requestedGuaranteeRateBp: r.requestedGuaranteeRateBp,
    requestedGuaranteeKind: r.requestedGuaranteeKind as GuaranteeKind | null,
    requestedBy: r.requestedBy,
    requesterRole: r.requesterRole,
    reasonText: r.reasonText,
    status: r.status as ContractApprovalStatus,
    closeReason: r.closeReason,
    approverId: r.approverId,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    approvedAt: r.status === 'DONE' || r.status === 'REJECTED' ? r.updatedAt : null,
    version: r.version,
  };
};

export class DrizzleContractApprovalStore implements ContractApprovalStore {
  constructor(private readonly db: Database) {}

  #select() {
    return this.db.db
      .select({
        id: approvalRequest.id,
        targetRef: approvalRequest.targetRef,
        reasonText: approvalRequest.reasonText,
        requestedBy: approvalRequest.requestedBy,
        requesterRole: approvalRequest.requesterRole,
        status: approvalRequest.status,
        closeReason: approvalRequest.closeReason,
        approverId: approvalRequest.approverId,
        createdAt: approvalRequest.createdAt,
        updatedAt: approvalRequest.updatedAt,
        version: approvalRequest.version,
        promoterId: promoterContractChange.promoterId,
        currentCommissionRateBp: promoterContractChange.currentCommissionRateBp,
        currentGuaranteeRateBp: promoterContractChange.currentGuaranteeRateBp,
        currentGuaranteeKind: promoterContractChange.currentGuaranteeKind,
        currentValidFrom: promoterContractChange.currentValidFrom,
        requestedCommissionRateBp: promoterContractChange.requestedCommissionRateBp,
        requestedGuaranteeRateBp: promoterContractChange.requestedGuaranteeRateBp,
        requestedGuaranteeKind: promoterContractChange.requestedGuaranteeKind,
      })
      .from(approvalRequest)
      .innerJoin(promoterContractChange, eq(promoterContractChange.approvalId, approvalRequest.id));
  }

  async insert(r: ContractApprovalRecord, audit?: AuditRecord): Promise<{ record: ContractApprovalRecord; created: boolean } | 'conflict'> {
    try {
      return await this.db.transaction(async (tx) => {
        const [existing] = await tx.select({ id: approvalRequest.id }).from(approvalRequest).where(eq(approvalRequest.id, r.approvalId));
        if (existing) {
          const found = await this.find(r.approvalId);
          return { record: found ?? r, created: false };
        }
        // 파트너사 하나에는 열린 계약 변경 승인이 하나만 있게 한다. 다른 승인이 열려 있으면 'conflict'다.
        const open = await tx
          .select({ id: approvalRequest.id })
          .from(approvalRequest)
          .where(and(eq(approvalRequest.kind, 'CONTRACT_TERMS_CHANGE'), eq(approvalRequest.targetRef, r.promoterId), inArray(approvalRequest.status, ['PENDING_APPROVAL', 'EXECUTING', 'FAILED'])))
          .limit(1);
        if (open[0] && open[0].id !== r.approvalId) return 'conflict' as const;
        await tx.insert(approvalRequest).values({
          id: r.approvalId,
          kind: 'CONTRACT_TERMS_CHANGE',
          targetRef: r.promoterId,
          reasonCode: 'CONTRACT_TERMS_CHANGE',
          reasonText: r.reasonText,
          requestedBy: r.requestedBy,
          requesterRole: r.requesterRole,
          requiredApprovals: 2,
          status: r.status,
          approverId: r.approverId,
          createdAt: r.createdAt,
          updatedAt: r.updatedAt,
          version: r.version,
        });
        await tx.insert(promoterContractChange).values({
          approvalId: r.approvalId,
          promoterId: r.promoterId,
          currentCommissionRateBp: r.current.commissionRateBp,
          currentGuaranteeRateBp: r.current.guaranteeRateBp,
          currentGuaranteeKind: r.current.guaranteeKind,
          currentValidFrom: new Date(r.current.validFrom),
          requestedCommissionRateBp: r.requestedCommissionRateBp,
          requestedGuaranteeRateBp: r.requestedGuaranteeRateBp,
          requestedGuaranteeKind: r.requestedGuaranteeKind,
          reasonText: r.reasonText,
          createdAt: r.createdAt,
        });
        if (audit) await appendAuditIn(tx, audit);
        return { record: r, created: true };
      });
    } catch (e) {
      // 23505(유일 제약 위반)는 다른 요청이 같은 승인을 먼저 넣은 경합이다. 있으면 그 행을 쓴다.
      if (pgCode(e) === '23505') {
        const found = await this.find(r.approvalId);
        if (found) return { record: found, created: false };
        return 'conflict';
      }
      throw e;
    }
  }

  async find(approvalId: string): Promise<ContractApprovalRecord | undefined> {
    if (!UUID.test(approvalId)) return undefined;
    const rows = await this.#select().where(eq(approvalRequest.id, approvalId)).limit(1);
    return rows[0] ? record(rows[0] as Row) : undefined;
  }

  async findOpenByPromoter(promoterId: string): Promise<ContractApprovalRecord | undefined> {
    if (!UUID.test(promoterId)) return undefined;
    const rows = await this.#select()
      .where(and(eq(approvalRequest.kind, 'CONTRACT_TERMS_CHANGE'), eq(approvalRequest.targetRef, promoterId), inArray(approvalRequest.status, ['PENDING_APPROVAL', 'EXECUTING', 'FAILED'])))
      .limit(1);
    return rows[0] ? record(rows[0] as Row) : undefined;
  }

  async save(r: ContractApprovalRecord, audit?: AuditRecord, vote?: ApprovalVote): Promise<boolean> {
    if (!UUID.test(r.approvalId)) return false;
    return this.db.transaction(async (tx) => {
      // 읽은 판(version - 1)일 때만 바꾼다. 두 승인이 동시에 와도 한 번만 반영된다.
      const updated = await tx
        .update(approvalRequest)
        .set({ status: r.status, closeReason: r.closeReason, approverId: r.approverId, updatedAt: r.updatedAt, version: r.version })
        .where(and(eq(approvalRequest.id, r.approvalId), eq(approvalRequest.version, r.version - 1)))
        .returning({ id: approvalRequest.id });
      if (updated.length === 0) return false;
      if (vote) {
        await tx
          .insert(approvalVote)
          .values({ requestId: vote.approvalId, approverId: vote.approverId, requesterId: vote.requesterId, approvedAt: vote.approvedAt, reason: vote.reason })
          .onConflictDoNothing();
      }
      if (audit) await appendAuditIn(tx, audit);
      return true;
    });
  }

  async list(filter: { status?: readonly string[] | undefined; requesterId?: string | undefined; awaitingApprover?: string | undefined; limit: number }): Promise<ContractApprovalRecord[]> {
    const conditions = [];
    if (filter.status && filter.status.length > 0) conditions.push(inArray(approvalRequest.status, [...filter.status]));
    if (filter.requesterId) conditions.push(eq(approvalRequest.requestedBy, filter.requesterId));
    if (filter.awaitingApprover) {
      // 내가 요청하지 않은, 승인 대기·실행 실패인 건만 본다(자기 승인 금지).
      conditions.push(inArray(approvalRequest.status, ['PENDING_APPROVAL', 'FAILED']));
      conditions.push(ne(approvalRequest.requestedBy, filter.awaitingApprover));
    }
    const rows = await this.#select()
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(approvalRequest.createdAt), desc(approvalRequest.id))
      .limit(filter.limit);
    return (rows as Row[]).map(record);
  }
}

/**
 * 정산서 수기 조정 승인 업무(F-07-5, ADR-0368 결정 7). 공통 승인 표 approval_request(kind SETTLEMENT_ADJUSTMENT)와 approval_vote만 쓴다.
 * 상태는 버전 조건부로 바꾸고, 투표·감사를 같은 트랜잭션에 쓴다.
 */
export class DrizzleSettlementAdjustmentApprovalStore implements SettlementAdjustmentApprovalStore {
  constructor(private readonly db: Database) {}

  async insert(r: SettlementAdjustmentApprovalRecord, audit?: AuditRecord): Promise<{ record: SettlementAdjustmentApprovalRecord; created: boolean }> {
    try {
      return await this.db.transaction(async (tx) => {
        const inserted = await tx
          .insert(approvalRequest)
          .values({
            id: r.approvalId,
            kind: 'SETTLEMENT_ADJUSTMENT',
            targetRef: r.statementId,
            amount: r.amount,
            reasonCode: r.reasonCode,
            reasonText: r.reasonText,
            requestedBy: r.requestedBy,
            requesterRole: r.requesterRole,
            requiredApprovals: 2,
            status: r.status,
            approverId: r.approverId,
            createdAt: r.createdAt,
            updatedAt: r.updatedAt,
            version: r.version,
          })
          .onConflictDoNothing()
          .returning({ id: approvalRequest.id });
        if (inserted.length === 0) return { record: (await this.find(r.approvalId)) ?? r, created: false };
        if (audit) await appendAuditIn(tx, audit);
        return { record: r, created: true };
      });
    } catch (e) {
      if (pgCode(e) === '23505') {
        const found = await this.find(r.approvalId);
        if (found) return { record: found, created: false };
      }
      throw e;
    }
  }

  async #votes(ids: readonly string[]): Promise<Map<string, { approvers: string[]; first: Date | null }>> {
    const out = new Map<string, { approvers: string[]; first: Date | null }>();
    if (ids.length === 0) return out;
    const rows = await this.db.db
      .select({ requestId: approvalVote.requestId, approverId: approvalVote.approverId, approvedAt: approvalVote.approvedAt })
      .from(approvalVote)
      .where(inArray(approvalVote.requestId, [...ids]))
      .orderBy(approvalVote.approvedAt);
    for (const v of rows) {
      const cur = out.get(v.requestId) ?? { approvers: [], first: null };
      cur.approvers.push(v.approverId);
      cur.first ??= v.approvedAt;
      out.set(v.requestId, cur);
    }
    return out;
  }

  #record(row: typeof approvalRequest.$inferSelect, votes: { approvers: string[]; first: Date | null } | undefined): SettlementAdjustmentApprovalRecord {
    return {
      approvalId: row.id,
      statementId: row.targetRef,
      amount: Number(row.amount ?? 0),
      reasonCode: row.reasonCode ?? '',
      reasonText: row.reasonText,
      requestedBy: row.requestedBy,
      requesterRole: row.requesterRole,
      status: row.status as SettlementAdjustmentApprovalStatus,
      closeReason: row.closeReason,
      approverId: row.approverId,
      approvals: votes?.approvers ?? [],
      approvedAt: votes?.first ?? null,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      version: row.version,
    };
  }

  async find(approvalId: string): Promise<SettlementAdjustmentApprovalRecord | undefined> {
    if (!UUID.test(approvalId)) return undefined;
    const rows = await this.db.db.select().from(approvalRequest).where(and(eq(approvalRequest.id, approvalId), eq(approvalRequest.kind, 'SETTLEMENT_ADJUSTMENT'))).limit(1);
    const row = rows[0];
    if (!row) return undefined;
    return this.#record(row, (await this.#votes([row.id])).get(row.id));
  }

  async save(r: SettlementAdjustmentApprovalRecord, audit?: AuditRecord, vote?: ApprovalVote): Promise<boolean> {
    if (!UUID.test(r.approvalId)) return false;
    return this.db.transaction(async (tx) => {
      const updated = await tx
        .update(approvalRequest)
        .set({ status: r.status, closeReason: r.closeReason, approverId: r.approverId, updatedAt: r.updatedAt, version: r.version })
        .where(and(eq(approvalRequest.id, r.approvalId), eq(approvalRequest.kind, 'SETTLEMENT_ADJUSTMENT'), eq(approvalRequest.version, r.version - 1)))
        .returning({ id: approvalRequest.id });
      if (updated.length === 0) return false;
      if (vote) {
        await tx
          .insert(approvalVote)
          .values({ requestId: vote.approvalId, approverId: vote.approverId, requesterId: vote.requesterId, approvedAt: vote.approvedAt, reason: vote.reason })
          .onConflictDoNothing();
      }
      if (audit) await appendAuditIn(tx, audit);
      return true;
    });
  }

  async list(filter: { status?: readonly string[] | undefined; requesterId?: string | undefined; awaitingApprover?: string | undefined; limit: number }): Promise<SettlementAdjustmentApprovalRecord[]> {
    const conditions = [eq(approvalRequest.kind, 'SETTLEMENT_ADJUSTMENT')];
    if (filter.status && filter.status.length > 0) conditions.push(inArray(approvalRequest.status, [...filter.status]));
    if (filter.requesterId) conditions.push(eq(approvalRequest.requestedBy, filter.requesterId));
    if (filter.awaitingApprover) {
      conditions.push(inArray(approvalRequest.status, ['PENDING_APPROVAL', 'FAILED']));
      conditions.push(ne(approvalRequest.requestedBy, filter.awaitingApprover));
    }
    const rows = await this.db.db
      .select()
      .from(approvalRequest)
      .where(and(...conditions))
      .orderBy(desc(approvalRequest.createdAt), desc(approvalRequest.id))
      .limit(filter.limit);
    const votes = await this.#votes(rows.map((r) => r.id));
    return rows.map((r) => this.#record(r, votes.get(r.id)));
  }
}

/**
 * 운영 결제 도구 승인 업무 저장소(FEAT-payment-ops-tools-2026-12-18, ADR-0477 결정 1).
 * approval_request·approval_vote·payment_ops_action을 한 트랜잭션에 쓰고, 판은 직전 판 조건으로만 올린다.
 */
export class DrizzlePaymentOpsApprovalStore implements PaymentOpsApprovalStore {
  constructor(private readonly db: Database) {}

  #record(
    row: typeof approvalRequest.$inferSelect,
    action: typeof paymentOpsAction.$inferSelect,
    votes: readonly { approverId: string; approvedAt: Date }[],
  ): PaymentOpsApprovalRecord {
    return {
      approvalId: row.id,
      kind: row.kind as PaymentOpsKind,
      targetRef: row.targetRef,
      amount: Number(row.amount ?? 0),
      reasonCode: row.reasonCode ?? '',
      reasonText: row.reasonText,
      requestedBy: row.requestedBy,
      requesterRole: row.requesterRole,
      requiredApprovals: 2,
      status: row.status as PaymentOpsStatus,
      closeReason: row.closeReason,
      approverId: row.approverId,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      version: row.version,
      action: action.action as PaymentOpsAction,
      domain: action.domain as PaymentOpsDomain,
      targetId: action.targetId,
      orderId: action.orderId,
      cancellationId: action.cancellationId,
      attempt: Number(action.attempt),
      pg: action.pg as PaymentOpsPg,
      precheck: action.precheck as PaymentOpsPrecheckSnapshot,
      result: (action.result as PaymentOpsResultSnapshot | null) ?? null,
      resultCode: action.resultCode,
      executedAt: action.executedAt,
      approvals: votes.map((v) => v.approverId),
      approvedAt: votes[0]?.approvedAt ?? null,
    };
  }

  async insert(r: PaymentOpsApprovalRecord, audit?: AuditRecord): Promise<{ record: PaymentOpsApprovalRecord; created: boolean } | 'open-conflict'> {
    try {
      return await this.db.transaction(async (tx) => {
        const inserted = await tx
          .insert(approvalRequest)
          .values({
            id: r.approvalId,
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
            createdAt: r.createdAt,
            updatedAt: r.updatedAt,
            version: r.version,
          })
          .onConflictDoNothing()
          .returning({ id: approvalRequest.id });
        if (inserted.length === 0) {
          const existing = await this.find(r.approvalId);
          if (existing) return { record: existing, created: false };
          throw new Error('approval_request conflict without row');
        }
        await tx.insert(paymentOpsAction).values({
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
          precheck: r.precheck as unknown as Record<string, unknown>,
          result: r.result as unknown as Record<string, unknown> | null,
          resultCode: r.resultCode,
          createdAt: r.createdAt,
          updatedAt: r.updatedAt,
          executedAt: r.executedAt,
        });
        if (audit) await appendAuditIn(tx, audit);
        return { record: { ...r, approvals: [], approvedAt: null }, created: true };
      });
    } catch (e) {
      if (pgCode(e) === '23505') {
        const constraint = pgConstraint(e);
        if (constraint === 'payment_ops_action_open_uq') return 'open-conflict';
        const existing = await this.find(r.approvalId);
        if (existing) return { record: existing, created: false };
        if (constraint !== undefined && constraint !== 'approval_request_pkey') return 'open-conflict';
      }
      throw e;
    }
  }

  async find(approvalId: string): Promise<PaymentOpsApprovalRecord | undefined> {
    if (!UUID.test(approvalId)) return undefined;
    const rows = await this.db.db
      .select({ row: approvalRequest, action: paymentOpsAction })
      .from(approvalRequest)
      .innerJoin(paymentOpsAction, eq(paymentOpsAction.approvalId, approvalRequest.id))
      .where(and(eq(approvalRequest.id, approvalId), inArray(approvalRequest.kind, [...PAYMENT_OPS_KINDS])))
      .limit(1);
    const row = rows[0];
    if (!row) return undefined;
    const votes = await this.db.db
      .select({ approverId: approvalVote.approverId, approvedAt: approvalVote.approvedAt })
      .from(approvalVote)
      .where(eq(approvalVote.requestId, approvalId))
      .orderBy(approvalVote.approvedAt);
    return this.#record(row.row, row.action, votes);
  }

  async save(r: PaymentOpsApprovalRecord, audit?: AuditRecord, vote?: ApprovalVote): Promise<boolean> {
    if (!UUID.test(r.approvalId)) return false;
    return this.db.transaction(async (tx) => {
      const updated = await tx
        .update(approvalRequest)
        .set({ status: r.status, closeReason: r.closeReason, approverId: r.approverId, updatedAt: r.updatedAt, version: r.version })
        .where(and(eq(approvalRequest.id, r.approvalId), inArray(approvalRequest.kind, [...PAYMENT_OPS_KINDS]), eq(approvalRequest.version, r.version - 1)))
        .returning({ id: approvalRequest.id });
      if (updated.length === 0) return false;
      const updatedAction = await tx
        .update(paymentOpsAction)
        .set({
          status: r.status,
          result: r.result as unknown as Record<string, unknown> | null,
          resultCode: r.resultCode,
          executedAt: r.executedAt,
          updatedAt: r.updatedAt,
        })
        .where(eq(paymentOpsAction.approvalId, r.approvalId))
        .returning({ approvalId: paymentOpsAction.approvalId });
      if (updatedAction.length === 0) throw new Error('payment_ops_action missing');
      if (vote) {
        await tx
          .insert(approvalVote)
          .values({ requestId: vote.approvalId, approverId: vote.approverId, requesterId: vote.requesterId, approvedAt: vote.approvedAt, reason: vote.reason })
          .onConflictDoNothing();
      }
      if (audit) await appendAuditIn(tx, audit);
      return true;
    });
  }

  async list(filter: { status?: readonly string[] | undefined; requesterId?: string | undefined; awaitingApprover?: string | undefined; limit: number }): Promise<PaymentOpsApprovalRecord[]> {
    const conditions = [inArray(approvalRequest.kind, [...PAYMENT_OPS_KINDS])];
    if (filter.status && filter.status.length > 0) conditions.push(inArray(approvalRequest.status, [...filter.status]));
    if (filter.requesterId) conditions.push(eq(approvalRequest.requestedBy, filter.requesterId));
    if (filter.awaitingApprover) {
      conditions.push(inArray(approvalRequest.status, ['PENDING_APPROVAL', 'FAILED']));
      conditions.push(ne(approvalRequest.requestedBy, filter.awaitingApprover));
    }
    const rows = await this.db.db
      .select({ row: approvalRequest, action: paymentOpsAction })
      .from(approvalRequest)
      .innerJoin(paymentOpsAction, eq(paymentOpsAction.approvalId, approvalRequest.id))
      .where(and(...conditions))
      .orderBy(desc(approvalRequest.createdAt), desc(approvalRequest.id))
      .limit(filter.limit);
    if (rows.length === 0) return [];
    const votes = await this.db.db
      .select({ requestId: approvalVote.requestId, approverId: approvalVote.approverId, approvedAt: approvalVote.approvedAt })
      .from(approvalVote)
      .where(inArray(approvalVote.requestId, rows.map((r) => r.row.id)))
      .orderBy(approvalVote.approvedAt);
    const byId = new Map<string, { approverId: string; approvedAt: Date }[]>();
    for (const v of votes) byId.set(v.requestId, [...(byId.get(v.requestId) ?? []), { approverId: v.approverId, approvedAt: v.approvedAt }]);
    return rows.map((r) => this.#record(r.row, r.action, byId.get(r.row.id) ?? []));
  }
}
