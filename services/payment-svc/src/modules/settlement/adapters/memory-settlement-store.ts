// 정산 메모리 저장소(단위 시험·개발). 운영 조립에는 쓰지 않는다(Drizzle 저장소가 맡는다).
// Drizzle과 같은 포트·같은 의미(조건부 전이, 한 번에 쓰거나 하나도 쓰지 않음)를 쓴다.
// 조건이 맞지 않는 전이는 false를 돌려주고 아무것도 바꾸지 않는다. 이 규칙이 어긋나면 시험이 운영과 다른 답을 내므로,
// 메모리 구현을 고칠 때는 Drizzle 구현(adapters/db/drizzle-settlement-store.ts)과 같은 의미인지 함께 본다.
// trade.settlements Outbox 대신 outbox 배열에 사건 값을 남긴다(Drizzle은 같은 트랜잭션의 Outbox 표).
import type { ReceivableSummaryLine } from '../domain/statement-file.js';
import type {
  AdjustmentInsertResult,
  OpsIntakeRow,
  GuaranteeCollectionAtomicInput,
  ReceivableActionAtomicInput,
  PayoutBatchAtomicInput,
  ReceivableFilter,
  ReceivablePage,
  PayoutFactSnapshot,
  PayoutOverlap,
  PayoutWrite,
  PayoutRetrySpec,
  PayoutWriteResult,
  ReverseOffset,
  StatementFilter,
  StatementNotification,
  StatementPage,
  SettlementStore,
  StartPayoutsInput,
  StartPayoutsResult,
  StatementSupersede,
  StatementTransition,
} from '../domain/ports.js';
import type { AdjustmentRecord } from '../domain/adjustment.js';
import { nextBankBusinessDay } from '../domain/bank-calendar.js';
import { payoutRetryable } from '../domain/payout-failure.js';
import { isLivePayout, isUnansweredPayout, PULLED_STATEMENT_STATUSES } from '../domain/payout-liveness.js';
import { retriedPayoutRecord } from './payout-retry-record.js';
import { decodeReceivableCursor, encodeReceivableCursor } from '../domain/receivable-cursor.js';
import {
  type CompensationSummary,
  ReceivableBalanceConflict,
  disputeKeyReused,
  productAlreadySettled,
  SettlementProblem,
  TRADE_SETTLEMENTS_TOPIC,
  receivablePromoterName,
  type DisputeRecord,
  type GuaranteeCollectionRecord,
  type KycRecord,
  type OpsRefusal,
  type PayoutAccountChangeRecord,
  type PayoutAccountRecord,
  type PortoneLedgerSyncName,
  type PortoneLedgerSyncRecord,
  type PortonePartnerRecord,
  type PortoneTransferRecord,
  type SettlementAlertRequestRecord,
  type StatementStatus,
  type PayoutBatchAuditRecord,
  type PayoutBatchRecord,
  type PayoutRecord,
  type PayoutRetryAuditRecord,
  type PayoutStatus,
  type Pg,
  type PgBalanceReconciliationRecord,
  type PgStore,
  type ReceivableActionRecord,
  type ReceivableMoveRecord,
  type ReceivableRecord,
  refundAfterProductStatement,
  type RefundScanRecord,
  type SettlementRecalculationRecord,
  type SettlementCaseRequestRecord,
  type SettlementEventValue,
  type StatementAuditRecord,
  type StatementRecord,
  type StatementSource,
  type TossSellerRecord,
  type TossSellerStatus,
} from '../domain/settlement.js';

/** 쓰기 묶음의 조건이 맞지 않았다(아무것도 쓰지 않는다) */
class WriteRejected extends Error {}
const LIVE_SUBMIT_STATUSES: readonly PayoutBatchRecord['status'][] = ['APPROVED', 'SUBMITTED', 'PARTIAL_FAILED'];
const UNFINISHED: readonly PayoutStatus[] = ['REQUESTED', 'IN_PROGRESS'];
interface TransitionPlan {
  statements: Map<string, StatementRecord>;
  disputes: Map<string, DisputeRecord>;
  adjustments: Map<string, AdjustmentRecord>;
  receivables: ReceivableRecord[];
  audits: StatementAuditRecord[];
  events: SettlementEventValue[];
  /** F-07-8: 묶음 빼기·상계 되돌림이 바꾼 묶음·미수금과 덧붙일 이동 */
  batches: Map<string, PayoutBatchRecord>;
  receivableUpdates: Map<string, ReceivableRecord>;
  moves: ReceivableMoveRecord[];
}

const emptyTransitionPlan = (): TransitionPlan => ({
  statements: new Map(),
  disputes: new Map(),
  adjustments: new Map(),
  receivables: [],
  audits: [],
  events: [],
  batches: new Map(),
  receivableUpdates: new Map(),
  moves: [],
});

/** 지금 정산서가 전이의 조건(출발 상태·expect·묶음 빼기)에 맞는가. Drizzle transitionConditions와 같은 의미다(noLivePayout은 따로 본다) */
function matchesTransition(s: StatementRecord, t: StatementTransition): boolean {
  const e = t.expect;
  if (!t.from.includes(s.status)) return false;
  if (e?.disputeDueAfter && !(s.disputeDueAt !== null && s.disputeDueAt.getTime() > e.disputeDueAfter.getTime())) return false;
  if (e?.disputeDueAtOrBefore && !(s.disputeDueAt !== null && s.disputeDueAt.getTime() <= e.disputeDueAtOrBefore.getTime())) return false;
  if (e?.adjustmentAmount !== undefined && (s.adjustmentAmount ?? 0) !== e.adjustmentAmount) return false;
  if (e?.offsetAmount !== undefined && s.offsetAmount !== e.offsetAmount) return false;
  if (e?.unbatched && s.payoutBatchId !== null) return false;
  if (e?.payoutBatchId !== undefined && s.payoutBatchId !== e.payoutBatchId) return false;
  return !(t.unbatch && s.payoutBatchId !== t.unbatch.batchId);
}

/** 전이 뒤의 정산서. 묶음 빼기(F-07-8)면 묶음 칸을 비운다 */
function transitionedStatement(s: StatementRecord, t: StatementTransition): StatementRecord {
  const next: StatementRecord = { ...s, status: t.to, updatedAt: t.updatedAt };
  if (t.set?.holdReason !== undefined) next.holdReason = t.set.holdReason;
  if (t.set?.disputeDueAt !== undefined) next.disputeDueAt = t.set.disputeDueAt;
  if (t.set?.adjustmentAmount !== undefined) next.adjustmentAmount = t.set.adjustmentAmount;
  if (t.set?.payoutAmount !== undefined) next.payoutAmount = t.set.payoutAmount;
  if (t.set?.offsetAmount !== undefined) next.offsetAmount = t.set.offsetAmount;
  if (t.set?.payoutDate !== undefined) next.payoutDate = t.set.payoutDate;
  if (t.unbatch) next.payoutBatchId = null;
  return next;
}

type PayoutUpdate = NonNullable<PayoutWrite['payoutUpdates']>[number];

/** 지금 지급 건이 조건부 갱신의 조건에 맞는가 */
function matchesPayoutUpdate(p: PayoutRecord, u: PayoutUpdate): boolean {
  if (u.from && !u.from.includes(p.status)) return false;
  if (u.expect?.unsent && !isUnansweredPayout(p)) return false;
  if (u.expect?.sendKey !== undefined && (p.sendKey ?? null) !== u.expect.sendKey) return false;
  return !(u.expect?.updatedAt && u.expect.updatedAt.getTime() !== p.updatedAt.getTime());
}

function updatedPayout(p: PayoutRecord, set: PayoutUpdate['set']): PayoutRecord {
  const next: PayoutRecord = { ...p, updatedAt: set.updatedAt };
  if (set.sendKey !== undefined) next.sendKey = set.sendKey;
  if (set.sentAt !== undefined) next.sentAt = set.sentAt;
  if (set.pgPayoutId !== undefined) next.pgPayoutId = set.pgPayoutId;
  if (set.status !== undefined) next.status = set.status;
  if (set.errorCode !== undefined) next.errorCode = set.errorCode;
  if (set.failureClass !== undefined) next.failureClass = set.failureClass;
  if (set.payoutDate !== undefined) next.payoutDate = set.payoutDate;
  if (set.pgTransferId !== undefined) next.pgTransferId = set.pgTransferId;
  if (set.transferCheck !== undefined) next.transferCheck = set.transferCheck;
  if (set.transferCheckedAt !== undefined) next.transferCheckedAt = set.transferCheckedAt;
  return next;
}

const cursorOf = (s: StatementRecord): string => Buffer.from(`${s.createdAt.getTime()}:${s.statementId}`).toString('base64url');
const decodeCursor = (cursor: string): { at: number; id: string } | undefined => {
  try {
    const [at, id] = Buffer.from(cursor, 'base64url').toString('utf8').split(':');
    const n = Number(at);
    return Number.isSafeInteger(n) && id ? { at: n, id } : undefined;
  } catch {
    return undefined;
  }
};

/** 메모리 CS 건 요청 행(시험 단언용 타입은 거절 칸을 채운 모양, 값은 넣은 그대로) */
type StoredCaseRequest = SettlementCaseRequestRecord & { refusedCount: number; failedAt: Date | null; lastRefusal: OpsRefusal | null };

export class MemorySettlementStore implements SettlementStore {
  readonly statements = new Map<string, StatementRecord>();
  readonly sources = new Map<string, StatementSource[]>();
  readonly disputes = new Map<string, DisputeRecord>();
  readonly statementAudits: StatementAuditRecord[] = [];
  readonly batches = new Map<string, PayoutBatchRecord>();
  readonly payoutBatchAudits: PayoutBatchAuditRecord[] = [];
  readonly payouts = new Map<string, PayoutRecord>();
  readonly kycs = new Map<string, KycRecord>();
  readonly accounts = new Map<string, PayoutAccountRecord>();
  readonly receivables = new Map<string, ReceivableRecord>();
  readonly receivableMoves: ReceivableMoveRecord[] = [];
  readonly receivableActions = new Map<string, ReceivableActionRecord>();
  /** 시험 주입(0034): action/이동/상태 쓰기를 각각 실패시킨다 */
  failReceivableAction = false;
  failReceivableMovement = false;
  failReceivableStatus = false;
  readonly guaranteeCollections = new Map<string, GuaranteeCollectionRecord>();
  /** 정산 웹훅 받음 기록(본문 eventId, payment 0029 settlement_webhook_receipt.event_id) */
  readonly webhookEvents = new Set<string>();
  readonly adjustments = new Map<string, AdjustmentRecord>();
  /** 파트너·상점별 토스 셀러(키 `${promoterId}:${pgStore}`, payment 0029 toss_seller) */
  readonly tossSellers = new Map<string, TossSellerRecord>();
  /** 지급 쪽 CS 건 요청(키 사건 키, payment 0029 settlement_case_request) */
  /**
   * CS 건 요청. 행은 넣은 모양 그대로 두고(고정된 F-07-6 시험의 toEqual), 읽을 때 없는 거절 칸은 0·null로 본다.
   * 시험이 거절 칸을 바로 단언할 수 있게 값의 타입은 칸을 채운 모양으로 연다(F-07-7)
   */
  readonly caseRequests = new Map<string, StoredCaseRequest>();
  /** 지급 건 재요청 기록(payment 0029 payout_retry_audit) */
  readonly retryAudits: PayoutRetryAuditRecord[] = [];
  /** 결제사 잔액 대사(payment 0029 pg_balance_reconciliation) */
  readonly pgBalanceReconciliations: PgBalanceReconciliationRecord[] = [];
  /** trade.settlements에 쓴 사건(Outbox 대역). topic·key·value */
  readonly outbox: { topic: string; key: string; value: SettlementEventValue }[] = [];
  // ---- F-07-7(payment 0030·0032, ADR-0370) ----
  /** portone_partner(키 promoterId) */
  readonly portonePartners = new Map<string, PortonePartnerRecord>();
  /** payout_account_change(덧붙이기만) */
  readonly payoutAccountChanges: PayoutAccountChangeRecord[] = [];
  /** portone_transfer(키 이체 ID) */
  readonly portoneTransfers = new Map<string, PortoneTransferRecord>();
  /** portone_ledger_sync(키 WITHDRAWAL·PARTNER_ACCOUNT) */
  readonly ledgerSyncs = new Map<string, PortoneLedgerSyncRecord>();
  /** settlement_alert_request(키 사건 키) */
  readonly alertRequests = new Map<string, SettlementAlertRequestRecord>();
  // ---- F-07-8(payment 0033, ADR-0380) ----
  /** settlement_recalculation(키 요청 ID) */
  readonly recalculations = new Map<string, SettlementRecalculationRecord>();
  /** settlement_refund_scan(키 이름) */
  readonly refundScans = new Map<string, RefundScanRecord>();

  #emit(events: readonly SettlementEventValue[]): void {
    for (const e of events) this.outbox.push({ topic: TRADE_SETTLEMENTS_TOPIC, key: e.promoterId, value: e });
  }

  /** 전이 묶음을 검사하고 쓸 값을 만든다(쓰지는 않는다). 필수 전이가 맞지 않으면 undefined */
  #planTransitions(ts: readonly StatementTransition[], payouts: ReadonlyMap<string, PayoutRecord> = this.payouts): TransitionPlan | undefined {
    const plan = emptyTransitionPlan();
    for (const t of ts) {
      const s = plan.statements.get(t.statementId) ?? this.statements.get(t.statementId);
      if (s === undefined || !matchesTransition(s, t)) {
        if (t.optional) continue;
        return undefined;
      }
      // 살아 있는 지급 건이 있으면 optional이어도 쓰기 전체를 되돌린다(ADR-0466 결정 4). 같은 쓰기에서 닫은 것은 payouts에 이미 반영돼 있다
      if (t.expect?.noLivePayout && [...payouts.values()].some((p) => p.statementId === t.statementId && isLivePayout(p))) return undefined;
      if (!this.#planUnbatch(plan, t)) return undefined;
      for (const r of t.reverseOffsets ?? []) if (!this.#planOffsetReversal(plan, t.statementId, r)) return undefined;
      plan.statements.set(t.statementId, transitionedStatement(s, t));
      if (t.insertDispute?.idempotencyKey && this.#disputeByKey(t.insertDispute.submittedBy, t.insertDispute.idempotencyKey)) throw disputeKeyReused();
      if (t.insertDispute) plan.disputes.set(t.insertDispute.disputeId, { ...t.insertDispute, result: null, resolvedAt: null });
      if (!this.#planDisputeResolution(plan, t) || !this.#planAdjustment(plan, t)) return undefined;
      const receivableOpened = this.#planReceivable(plan, t.insertReceivable);
      plan.audits.push(...t.audits);
      plan.events.push(...t.events.filter((ev) => receivableOpened || ev.type !== 'RECEIVABLE_OPENED'));
    }
    return plan;
  }

  // 아래 #plan…은 계획에 딸린 행 하나를 더한다. 조건이 맞지 않으면 false이고 부르는 쪽이 계획 전체를 버린다

  /** 묶음 빼기(F-07-8): 묶음 합계·건수에서 뺀다(정산서의 묶음 칸은 transitionedStatement가 비운다) */
  #planUnbatch(plan: TransitionPlan, t: StatementTransition): boolean {
    if (!t.unbatch) return true;
    const b = plan.batches.get(t.unbatch.batchId) ?? this.batches.get(t.unbatch.batchId);
    if (!b) return false;
    plan.batches.set(b.batchId, { ...b, totalAmount: b.totalAmount - t.unbatch.amount, statementCount: b.statementCount - 1, updatedAt: t.updatedAt });
    return true;
  }

  /** 상계 되돌림(F-07-8): 되돌리지 않은 그 정산서의 OFFSET이어야 하고, 미수금 남은 금액을 되살린다 */
  #planOffsetReversal(plan: TransitionPlan, statementId: string, r: ReverseOffset): boolean {
    const all = [...this.receivableMoves, ...plan.moves];
    const offset = all.find((m) => m.moveId === r.moveId);
    if (!offset || (offset.kind ?? 'OFFSET') !== 'OFFSET' || offset.statementId !== statementId || offset.receivableId !== r.receivableId || offset.amount !== r.amount) return false;
    if (all.some((m) => m.kind === 'REVERSAL' && m.reversesId === r.moveId)) return false;
    const current = plan.receivableUpdates.get(r.receivableId) ?? this.receivables.get(r.receivableId);
    if (!current || current.remaining + r.amount > current.amount) return false;
    plan.receivableUpdates.set(r.receivableId, { ...current, remaining: current.remaining + r.amount, status: 'OPEN', updatedAt: r.at });
    plan.moves.push({ moveId: r.reversalId, receivableId: r.receivableId, statementId, amount: r.amount, kind: 'REVERSAL', reversesId: r.moveId, movedAt: r.at });
    return true;
  }

  #planDisputeResolution(plan: TransitionPlan, t: StatementTransition): boolean {
    const r = t.resolveDispute;
    if (!r) return true;
    const d = plan.disputes.get(r.disputeId) ?? this.disputes.get(r.disputeId);
    if (!d || d.statementId !== t.statementId || d.result !== null) return false;
    plan.disputes.set(r.disputeId, { ...d, result: r.result, resolvedAt: r.resolvedAt, resolvedBy: r.resolvedBy, resolutionNote: r.resolutionNote });
    return true;
  }

  #planAdjustment(plan: TransitionPlan, t: StatementTransition): boolean {
    if (!t.applyAdjustment) return true;
    const a = plan.adjustments.get(t.applyAdjustment.approvalId) ?? this.adjustments.get(t.applyAdjustment.approvalId);
    if (!a || a.statementId !== t.statementId || a.status !== 'PENDING') return false;
    plan.adjustments.set(a.approvalId, { ...a, status: 'APPLIED', appliedAt: t.applyAdjustment.appliedAt });
    return true;
  }

  /** 미수금 사건을 내도 되는가를 돌려준다: 같은 근거의 미수금이 이미 있어 넣지 않았을 때만 false다(계획을 버리지 않는다) */
  #planReceivable(plan: TransitionPlan, receivable: ReceivableRecord | undefined): boolean {
    if (!receivable) return true;
    const ref = receivable.sourceRef;
    if (ref && ([...this.receivables.values()].some((r) => r.sourceRef === ref) || plan.receivables.some((r) => r.sourceRef === ref))) return false;
    plan.receivables.push({ ...receivable });
    return true;
  }

  #commitTransitions(plan: TransitionPlan): void {
    for (const [id, s] of plan.statements) this.statements.set(id, s);
    for (const [id, d] of plan.disputes) this.disputes.set(id, d);
    for (const [id, a] of plan.adjustments) this.adjustments.set(id, a);
    for (const r of plan.receivables) this.receivables.set(r.receivableId, r);
    for (const [id, b] of plan.batches) this.batches.set(id, b);
    for (const [id, r] of plan.receivableUpdates) this.receivables.set(id, r);
    this.receivableMoves.push(...plan.moves);
    this.statementAudits.push(...plan.audits);
    this.#emit(plan.events);
  }

  /**
   * 지급 쓰기 묶음(PayoutWrite). 모든 조건을 먼저 본 뒤 한꺼번에 쓴다(Drizzle 트랜잭션과 같은 답). 중간에 await가 없어 겹친 호출이 끼어들지 않는다.
   * base는 같은 묶음 앞에서 바꾼 지급 건(결과 반영의 조건부 갱신)이다
   */
  #applyWrite(w: PayoutWrite, base: Map<string, PayoutRecord> = new Map()): PayoutWriteResult {
    try {
      const working = new Map<string, PayoutRecord>(base);
      const get = (id: string) => working.get(id) ?? this.payouts.get(id);
      for (const u of w.payoutUpdates ?? []) {
        const p = get(u.payoutId);
        if (!p || !matchesPayoutUpdate(p, u)) throw new WriteRejected();
        const next = updatedPayout(p, u.set);
        working.set(next.payoutId, next);
      }
      for (const n of w.insertPayouts ?? []) {
        const all = this.#payoutsWith(working);
        // 기본 키·payout_ref_key·(batch, statement, seq) 유일과 같은 답
        if (all.some((p) => p.payoutId === n.payoutId || p.refPayoutId === n.refPayoutId || (p.batchId === n.batchId && p.statementId === n.statementId && p.seq === n.seq))) throw new WriteRejected();
        working.set(n.payoutId, { ...n });
      }
      if (w.portoneTransfer && this.portoneTransfers.has(w.portoneTransfer.transferId)) throw new WriteRejected();
      if (w.payoutAccount) {
        const current = this.accounts.get(w.payoutAccount.record.promoterId);
        const ok = w.payoutAccount.expectedVersion === 0 ? current === undefined : current?.version === w.payoutAccount.expectedVersion;
        if (!ok) throw new WriteRejected();
      }
      const change = w.payoutAccountChange;
      if (change && this.payoutAccountChanges.some((c) => c.reauthJti === change.reauthJti)) throw new WriteRejected();
      const retried: PayoutRecord[] = [];
      const audits: PayoutRetryAuditRecord[] = [];
      for (const r of w.retries ?? []) {
        const { next, audit } = this.#planRetry(get(r.oldPayoutId), r, this.#payoutsWith(working));
        working.set(next.payoutId, next);
        retried.push(next);
        audits.push(audit);
      }
      const plan = this.#planTransitions(w.transitions ?? [], new Map([...this.payouts, ...working]));
      if (!plan) throw new WriteRejected();
      let batch: PayoutBatchRecord | undefined;
      if (w.batch) {
        const b = this.batches.get(w.batch.batchId);
        if (!b || (w.batch.expectStatus && !w.batch.expectStatus.includes(b.status))) throw new WriteRejected();
        batch = { ...b, ...w.batch.set };
      }
      for (const [id, p] of working) this.payouts.set(id, p);
      this.retryAudits.push(...audits);
      if (batch) this.batches.set(batch.batchId, batch);
      for (const c of w.caseRequests ?? []) if (!this.caseRequests.has(c.eventKey)) this.caseRequests.set(c.eventKey, { ...c } as StoredCaseRequest);
      for (const a of w.alertRequests ?? []) if (!this.alertRequests.has(a.eventKey)) this.alertRequests.set(a.eventKey, { ...a });
      if (w.portoneTransfer) this.portoneTransfers.set(w.portoneTransfer.transferId, { ...w.portoneTransfer });
      if (w.ledgerSync) this.ledgerSyncs.set(w.ledgerSync.name, { ...w.ledgerSync });
      if (w.portonePartner) this.portonePartners.set(w.portonePartner.promoterId, { ...w.portonePartner });
      if (w.payoutAccount) this.accounts.set(w.payoutAccount.record.promoterId, { ...w.payoutAccount.record });
      if (change) this.payoutAccountChanges.push({ ...change });
      this.#commitTransitions(plan);
      return { ok: true, retried };
    } catch (e) {
      if (e instanceof WriteRejected) return { ok: false, retried: [] };
      throw e;
    }
  }

  /** 저장된 지급 건에 이번 쓰기에서 바꾼 것을 덮은 목록 */
  #payoutsWith(working: ReadonlyMap<string, PayoutRecord>): PayoutRecord[] {
    return [...new Map([...this.payouts, ...working]).values()];
  }

  /** 실패한 지급 건을 대신할 새 건과 재요청 기록(ADR-0369 결정 8). 옛 건이 FAILED가 아니거나 이미 대신한 건이 있거나 정산서가 다시 보낼 수 없는 상태면 WriteRejected다 */
  #planRetry(old: PayoutRecord | undefined, r: PayoutRetrySpec, all: readonly PayoutRecord[]): { next: PayoutRecord; audit: PayoutRetryAuditRecord } {
    if (!old || old.status !== 'FAILED' || all.some((p) => p.retryOfPayoutId === old.payoutId)) throw new WriteRejected();
    const statement = this.statements.get(old.statementId);
    if (!statement || !payoutRetryable(statement, old.batchId)) throw new WriteRejected();
    const seq = Math.max(0, ...all.filter((p) => p.statementId === old.statementId).map((p) => p.seq)) + 1;
    const next = retriedPayoutRecord(old, r, seq);
    return { next, audit: { auditId: r.auditId, payoutId: old.payoutId, newPayoutId: next.payoutId, oldSeq: old.seq, newSeq: seq, actor: r.actor, reason: r.reason, createdAt: r.at } };
  }

  async writePayoutChanges(w: PayoutWrite): Promise<PayoutWriteResult> {
    return this.#applyWrite(w);
  }

  async applyPayoutFact(o: Parameters<SettlementStore['applyPayoutFact']>[0]): Promise<PayoutWriteResult | undefined> {
    const p = this.payouts.get(o.payoutId);
    if (!p || !o.from.includes(p.status)) return undefined;
    const updated: PayoutRecord = { ...p, status: o.set.status, errorCode: o.set.errorCode, failureClass: o.set.failureClass, updatedAt: o.set.updatedAt };
    const statement = this.statements.get(p.statementId);
    const batch = this.batches.get(p.batchId);
    if (!statement || !batch) return undefined;
    const withUpdated = (rows: PayoutRecord[]) => rows.map((r) => (r.payoutId === updated.payoutId ? updated : r)).sort((a, b) => a.seq - b.seq);
    const snapshot: PayoutFactSnapshot = {
      payout: updated,
      statement,
      statementPayouts: withUpdated([...this.payouts.values()].filter((r) => r.statementId === p.statementId)),
      batch,
      batchPayouts: withUpdated([...this.payouts.values()].filter((r) => r.batchId === p.batchId)),
    };
    const write = o.decide(snapshot);
    const result = this.#applyWrite(write, new Map([[updated.payoutId, updated]]));
    return result.ok ? result : undefined;
  }

  async insertStatement(record: StatementRecord, sources: readonly StatementSource[], notify?: StatementNotification): Promise<boolean> {
    const conflicts = [...this.statements.values()].some((s) => {
      if (s.statementId === record.statementId) return true;
      if (s.status === 'SUPERSEDED' || record.status === 'SUPERSEDED') return false;
      if (s.kind !== record.kind || s.promoterId !== record.promoterId || s.pg !== record.pg || s.pgStore !== record.pgStore) return false;
      if (record.kind === 'EVENT') return s.eventId === record.eventId;
      return s.periodStart === record.periodStart && s.periodEnd === record.periodEnd;
    });
    if (conflicts) return false;
    if (record.kind === 'PRODUCT') {
      const settled = this.#settledProducts();
      if (sources.some((s) => s.kind !== 'REFUND' && (s.kind === 'SHIPPING' ? settled.shippingOrderIds : settled.itemIds).has(s.sourceId))) throw productAlreadySettled();
    }
    if (notify && record.status !== 'CALCULATED') throw new Error('계산한 정산서를 통지 상태로 바꾸지 못했다');
    const stored: StatementRecord = notify
      ? { ...record, status: 'NOTIFIED', disputeDueAt: notify.disputeDueAt, updatedAt: notify.audit.createdAt, adjustmentAmount: record.adjustmentAmount ?? 0, excludedPayments: [...record.excludedPayments] }
      : { ...record, adjustmentAmount: record.adjustmentAmount ?? 0, excludedPayments: [...record.excludedPayments] };
    this.statements.set(record.statementId, stored);
    this.sources.set(record.statementId, sources.map((s) => ({ ...s })));
    if (notify) {
      this.statementAudits.push(notify.audit);
      this.#emit([notify.event]);
    }
    return true;
  }

  async transitionStatement(t: StatementTransition): Promise<boolean> {
    return this.transitionStatements([t]);
  }

  async transitionStatements(ts: readonly StatementTransition[]): Promise<boolean> {
    // 모두 맞는지 먼저 본 뒤 한꺼번에 쓴다(Drizzle 트랜잭션의 롤백과 같은 답). 같은 정산서가 두 번 오면 앞 전이 뒤의 상태로 본다
    const plan = this.#planTransitions(ts);
    if (!plan) return false;
    this.#commitTransitions(plan);
    return true;
  }
  async findStatement(promoterId: string, statementId: string) {
    const s = this.statements.get(statementId);
    return s?.promoterId === promoterId ? s : undefined;
  }
  async findStatementById(statementId: string) {
    return this.statements.get(statementId);
  }
  async findEventStatement(promoterId: string, eventId: string, pg: Pg, pgStore: PgStore) {
    return [...this.statements.values()].find((s) => s.promoterId === promoterId && s.kind === 'EVENT' && s.eventId === eventId && s.pg === pg && s.pgStore === pgStore && s.status !== 'SUPERSEDED');
  }
  async listEvent(promoterId: string, eventId: string) {
    return [...this.statements.values()].filter((s) => s.promoterId === promoterId && s.eventId === eventId).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }
  async listProduct(promoterId: string, filter: StatementFilter): Promise<StatementPage> {
    const cursor = filter.cursor ? decodeCursor(filter.cursor) : undefined;
    let rows = [...this.statements.values()]
      .filter((s) => s.promoterId === promoterId && s.kind === 'PRODUCT')
      .filter((s) => !filter.from || (s.periodStart !== null && s.periodStart >= filter.from))
      .filter((s) => !filter.to || (s.periodEnd !== null && s.periodEnd <= filter.to))
      .filter((s) => !filter.pgStore || s.pgStore === filter.pgStore)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.statementId.localeCompare(a.statementId));
    if (cursor) rows = rows.filter((s) => s.createdAt.getTime() < cursor.at || (s.createdAt.getTime() === cursor.at && s.statementId < cursor.id));
    const page = rows.slice(0, filter.limit + 1);
    const items = page.slice(0, filter.limit);
    return { items, nextCursor: page.length > filter.limit ? cursorOf(items[items.length - 1]!) : null };
  }
  async saveStatement(record: StatementRecord) {
    this.statements.set(record.statementId, { ...record, excludedPayments: [...record.excludedPayments] });
  }
  async hasEventStatementOfOther(promoterId: string, eventId: string) {
    return [...this.statements.values()].some((s) => s.kind === 'EVENT' && s.eventId === eventId && s.promoterId !== promoterId);
  }
  async listDisputes(statementId: string) {
    return [...this.disputes.values()].filter((d) => d.statementId === statementId).sort((a, b) => b.submittedAt.getTime() - a.submittedAt.getTime());
  }
  #disputeByKey(submittedBy: string, idempotencyKey: string): DisputeRecord | undefined {
    return [...this.disputes.values()].find((d) => d.submittedBy === submittedBy && d.idempotencyKey === idempotencyKey);
  }
  async findDisputeByKey(submittedBy: string, idempotencyKey: string) {
    return this.#disputeByKey(submittedBy, idempotencyKey);
  }
  async listDisputesAwaitingCase(limit: number) {
    return [...this.disputes.values()]
      .filter((d) => d.result === null && (d.caseRequestedAt ?? null) === null && (d.caseFailedAt ?? null) === null)
      .sort((a, b) => a.submittedAt.getTime() - b.submittedAt.getTime() || a.disputeId.localeCompare(b.disputeId))
      .slice(0, limit);
  }
  async markDisputeCaseRequested(disputeId: string, at: Date) {
    const d = this.disputes.get(disputeId);
    if (d && (d.caseRequestedAt ?? null) === null) this.disputes.set(disputeId, { ...d, caseRequestedAt: at });
  }
  async insertAdjustment(record: AdjustmentRecord): Promise<AdjustmentInsertResult> {
    const existing = this.adjustments.get(record.approvalId);
    if (existing) return { record: existing, created: false };
    if ([...this.adjustments.values()].some((a) => a.statementId === record.statementId && a.status === 'PENDING')) return 'pending';
    this.adjustments.set(record.approvalId, { ...record });
    return { record, created: true };
  }
  async findAdjustmentByApproval(approvalId: string) {
    return this.adjustments.get(approvalId);
  }
  async voidAdjustment(approvalId: string) {
    const a = this.adjustments.get(approvalId);
    if (!a || a.status !== 'PENDING') return false;
    this.adjustments.set(approvalId, { ...a, status: 'VOID' });
    return true;
  }
  async voidStalePendingAdjustments(before: Date, limit: number) {
    const stale = [...this.adjustments.values()]
      .filter((a) => a.status === 'PENDING' && a.requestedAt.getTime() < before.getTime())
      .sort((a, b) => a.requestedAt.getTime() - b.requestedAt.getTime())
      .slice(0, limit);
    for (const a of stale) this.adjustments.set(a.approvalId, { ...a, status: 'VOID' });
    return stale.length;
  }
  async insertPayoutBatch(record: PayoutBatchRecord) {
    this.batches.set(record.batchId, record);
  }
  async createPayoutBatchWithStatements(record: PayoutBatchRecord, statementIds: readonly string[]) {
    await this.createPayoutBatchAtomically({ batch: record, statementIds, statementUpdates: [], receivableUpdates: [], receivableMoves: [] });
  }
  /** 묶음 만들기의 조건을 모두 본다(쓰지는 않는다). 차례가 곧 먼저 던지는 오류다: 묶음 → 바꿀 정산서 → 미수금 → 묶을 정산서 */
  #assertPayoutBatchWritable(input: PayoutBatchAtomicInput): void {
    const { batch: record } = input;
    // 09시 PREPARED 묶음을 바꾸는 요청은 그 행이 아직 PREPARED일 때만(첫 조건, Drizzle은 트랜잭션 첫 문장, ADR-0369 결정 13)
    if (input.promotePrepared) {
      const current = this.batches.get(record.batchId);
      if (!current || current.status !== 'PREPARED') throw new SettlementProblem('payout-batch-exists', 409, '이미 지급 묶음이 있습니다');
    } else {
      const duplicate = [...this.batches.values()].some((b) => b.pg === record.pg && b.pgStore === record.pgStore && b.payoutDate === record.payoutDate && b.status !== 'COMPLETED' && b.status !== 'PARTIAL_FAILED');
      if (duplicate) throw new SettlementProblem('payout-batch-exists', 409, '이미 지급 묶음이 있습니다');
    }
    for (const u of input.statementUpdates) {
      const s = this.statements.get(u.statementId);
      // 보류·상계는 출발 상태(기본 CONFIRMED)이고 묶음에 붙지 않은 정산서만 바꾼다(Drizzle 조건부 갱신과 같다)
      if (!s || !(u.from ?? ['CONFIRMED']).includes(s.status) || s.payoutBatchId !== null) throw new SettlementProblem('payout-batch-statement-conflict', 409, '정산서 상태가 다른 처리와 겹쳤습니다');
    }
    for (const u of input.receivableUpdates) {
      const r = this.receivables.get(u.receivableId);
      const moved = input.receivableMoves.filter((m) => m.receivableId === u.receivableId).reduce((sum, m) => sum + m.amount, 0);
      if (!r) throw new SettlementProblem('payout-batch-statement-conflict', 409, '미수금을 찾지 못했습니다');
      if (r.remaining !== u.remaining + moved) throw new ReceivableBalanceConflict();
    }
    const updated = new Map(input.statementUpdates.map((u) => [u.statementId, u]));
    for (const id of input.statementIds) {
      const s = this.statements.get(id);
      const after = updated.get(id)?.status ?? s?.status;
      if (!s || after !== 'CONFIRMED' || s.payoutBatchId !== null) throw new SettlementProblem('payout-batch-statement-conflict', 409, '확정 정산서가 아닌 건이 지급 묶음에 섞였습니다');
    }
  }
  async createPayoutBatchAtomically(input: PayoutBatchAtomicInput) {
    const { batch: record } = input;
    this.#assertPayoutBatchWritable(input);
    for (const u of input.statementUpdates) {
      const s = this.statements.get(u.statementId)!;
      this.statements.set(u.statementId, { ...s, status: u.status, holdReason: u.holdReason, offsetAmount: u.offsetAmount, payoutAmount: u.payoutAmount, updatedAt: u.updatedAt });
      if (u.audits) this.statementAudits.push(...u.audits);
      if (u.events) this.#emit(u.events);
    }
    for (const u of input.receivableUpdates) {
      const r = this.receivables.get(u.receivableId)!;
      this.receivables.set(u.receivableId, { ...r, remaining: u.remaining, status: u.status, updatedAt: u.updatedAt });
    }
    this.receivableMoves.push(...input.receivableMoves);
    this.batches.set(record.batchId, record);
    // 묶을 때는 payout_batch_id만 채우고 상태는 CONFIRMED 그대로다(접수 때 T9로 SCHEDULED, ADR-0369 결정 14 ①)
    for (const id of input.statementIds) this.statements.set(id, { ...this.statements.get(id)!, payoutBatchId: record.batchId, updatedAt: record.updatedAt });
    this.#emit(input.events ?? []);
  }
  async releasePayoutBatch(batchId: string, closed: readonly { payoutId: string; updatedAt: Date }[] = []): Promise<boolean> {
    const batch = this.batches.get(batchId);
    if (!batch || (batch.status !== 'PENDING_APPROVAL' && batch.status !== 'APPROVED')) return false;
    const payouts = [...this.payouts.values()].filter((p) => p.batchId === batchId);
    const confirmed = new Map(closed.map((c) => [c.payoutId, c.updatedAt.getTime()]));
    if (payouts.some((p) => !isUnansweredPayout(p) || confirmed.get(p.payoutId) !== p.updatedAt.getTime())) return false;
    for (const p of payouts) this.payouts.delete(p.payoutId);
    // 묶음만 푼다. 정산서 상태는 그대로(CONFIRMED)다(ADR-0369 결정 14 ①)
    for (const s of this.statements.values()) if (s.payoutBatchId === batchId) this.statements.set(s.statementId, { ...s, payoutBatchId: null });
    this.batches.delete(batchId);
    return true;
  }
  async approvePayoutBatchAtomically(batch: PayoutBatchRecord, audit: PayoutBatchAuditRecord): Promise<boolean> {
    const current = this.batches.get(batch.batchId);
    if (!current || current.status !== 'PENDING_APPROVAL' || current.approvalId !== null) return false;
    if ([...this.batches.values()].some((b) => b.batchId !== batch.batchId && b.approvalId === batch.approvalId)) {
      throw new SettlementProblem('payout-approval-reused', 409, '다른 지급 묶음이 이미 쓴 승인 업무입니다');
    }
    this.batches.set(batch.batchId, batch);
    this.payoutBatchAudits.push(audit);
    return true;
  }
  async expirePayoutBatchAtomically(batch: PayoutBatchRecord, statementIds: readonly string[], audit: PayoutBatchAuditRecord, events: readonly SettlementEventValue[], postponedPayoutDate: string): Promise<boolean> {
    const current = this.batches.get(batch.batchId);
    if (!current || (current.status !== 'PENDING_APPROVAL' && current.status !== 'PREPARED')) return false;
    if ([...this.payouts.values()].some((p) => p.batchId === batch.batchId)) return false;
    // 정산서 결속만 풀고 상태는 CONFIRMED 그대로 둔다. 지급일은 다음 영업일로 미룬다. 감사·사건은 같은 호출에 쌓는다.
    for (const id of statementIds) {
      const s = this.statements.get(id);
      if (s) this.statements.set(id, { ...s, payoutBatchId: s.payoutBatchId === batch.batchId ? null : s.payoutBatchId, payoutDate: postponedPayoutDate });
    }
    this.batches.set(batch.batchId, batch);
    this.payoutBatchAudits.push(audit);
    this.#emit(events);
    return true;
  }
  async insertPayoutBatchAudit(audit: PayoutBatchAuditRecord) {
    this.payoutBatchAudits.push(audit);
  }
  async findPayoutBatch(batchId: string) {
    return this.batches.get(batchId);
  }
  async listPayoutBatches(filter: { pg?: Pg | undefined; pgStore?: PgStore | undefined; payoutDate?: string | undefined; status?: readonly string[] | undefined; limit: number }) {
    return [...this.batches.values()]
      .filter((b) => !filter.pg || b.pg === filter.pg)
      .filter((b) => !filter.pgStore || b.pgStore === filter.pgStore)
      .filter((b) => !filter.payoutDate || b.payoutDate === filter.payoutDate)
      .filter((b) => !filter.status || filter.status.length === 0 || filter.status.includes(b.status))
      .sort((a, b) => b.payoutDate.localeCompare(a.payoutDate) || b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, filter.limit);
  }
  async recordPortoneExecution(batchId: string, bulkPayoutId: string, at: Date): Promise<boolean> {
    const b = this.batches.get(batchId);
    if (!b || b.pg !== 'PORTONE' || (b.status !== 'APPROVED' && b.status !== 'SUBMITTED') || b.portoneBulkPayoutId !== null) return false;
    this.batches.set(batchId, { ...b, portoneBulkPayoutId: bulkPayoutId, status: 'SUBMITTED', updatedAt: at });
    return true;
  }
  /** 시험이 묶음을 원하는 모양으로 맞출 때만 쓴다. 조건 없는 덮어쓰기라 포트에는 없다 */
  async savePayoutBatch(record: PayoutBatchRecord) {
    this.batches.set(record.batchId, record);
  }
  async listMissedPayouts(dateKey: string, limit: number) {
    return [...this.statements.values()]
      .filter((s) => s.status === 'CONFIRMED' && s.payoutBatchId === null && s.payoutDate !== null && s.payoutDate <= dateKey)
      .sort((a, b) => a.payoutDate!.localeCompare(b.payoutDate!) || a.statementId.localeCompare(b.statementId))
      .slice(0, limit);
  }
  async listConfirmed(pg: Pg, pgStore: PgStore, payoutDate: string) {
    return [...this.statements.values()].filter((s) => s.status === 'CONFIRMED' && s.payoutBatchId === null && s.payoutAmount > 0 && s.pg === pg && s.pgStore === pgStore && s.payoutDate === payoutDate);
  }
  async listStatementsByBatch(batchId: string) {
    return [...this.statements.values()].filter((s) => s.payoutBatchId === batchId).sort((a, b) => a.promoterId.localeCompare(b.promoterId) || a.statementId.localeCompare(b.statementId));
  }
  async listDueConfirmation(now: Date, limit: number) {
    return [...this.statements.values()]
      .filter((s) => s.status === 'NOTIFIED' && s.disputeDueAt !== null && s.disputeDueAt.getTime() <= now.getTime())
      .sort((a, b) => a.disputeDueAt!.getTime() - b.disputeDueAt!.getTime() || a.statementId.localeCompare(b.statementId))
      .slice(0, limit);
  }
  async insertPayouts(records: readonly PayoutRecord[]) {
    for (const r of records) this.payouts.set(r.payoutId, r);
  }
  async startPayouts(input: StartPayoutsInput): Promise<StartPayoutsResult> {
    const batch = this.batches.get(input.batchId);
    if (!batch || batch.status !== 'APPROVED' || batch.approvalId === null || batch.totalAmount !== input.expectTotal) return { ok: false, reason: 'BATCH' };
    const existing = [...this.payouts.values()].filter((p) => p.batchId === input.batchId).sort((a, b) => a.seq - b.seq);
    const paid = new Set(existing.map((p) => p.statementId));
    const fresh = input.payouts.filter((p) => !paid.has(p.statementId));
    if (fresh.length === 0) return { ok: true, payouts: existing };
    const wanted = new Map(input.statements.filter((s) => !paid.has(s.statementId)).map((s) => [s.statementId, s.payoutAmount]));
    const bound = [...wanted].every(([id, amount]) => {
      const s = this.statements.get(id);
      return s?.status === 'CONFIRMED' && s.payoutBatchId === input.batchId && s.payoutAmount === amount;
    });
    if (!bound || fresh.some((p) => !wanted.has(p.statementId))) return { ok: false, reason: 'STATEMENT' };
    for (const p of fresh) this.payouts.set(p.payoutId, p);
    if (input.nextSubmitAt) this.batches.set(batch.batchId, { ...batch, nextSubmitAt: input.nextSubmitAt });
    return { ok: true, payouts: [...existing, ...fresh] };
  }
  async listPayouts(batchId: string) {
    return [...this.payouts.values()].filter((p) => p.batchId === batchId).sort((a, b) => a.seq - b.seq);
  }
  async listStatementPayouts(statementId: string) {
    return [...this.payouts.values()].filter((p) => p.statementId === statementId).sort((a, b) => a.seq - b.seq);
  }
  async listPayoutOverlaps(since: Date, limit: number): Promise<PayoutOverlap[]> {
    const notified = (payoutId: string) => this.caseRequests.has(`payout-overlap:${payoutId}`);
    return [...this.payouts.values()]
      .filter((p) => isLivePayout(p) && p.createdAt.getTime() >= since.getTime())
      .filter((p) => p.status === 'REQUESTED' || !notified(p.payoutId))
      .flatMap((p) => {
        const s = this.statements.get(p.statementId);
        const pulled = s !== undefined && ((PULLED_STATEMENT_STATUSES as readonly string[]).includes(s.status) || s.payoutBatchId !== p.batchId);
        return pulled ? [{ payout: p, pg: s.pg, pgStore: s.pgStore }] : [];
      })
      .sort((a, b) => Number(notified(a.payout.payoutId)) - Number(notified(b.payout.payoutId)) || a.payout.createdAt.getTime() - b.payout.createdAt.getTime() || a.payout.payoutId.localeCompare(b.payout.payoutId))
      .slice(0, limit);
  }
  async listUnansweredPortonePayouts(createdBefore: Date, limit: number) {
    return [...this.payouts.values()]
      .filter((p) => isUnansweredPayout(p) && p.createdAt.getTime() <= createdBefore.getTime() && this.batches.get(p.batchId)?.pg === 'PORTONE')
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.payoutId.localeCompare(b.payoutId))
      .slice(0, limit);
  }
  async findPayout(payoutId: string) {
    return this.payouts.get(payoutId);
  }
  async savePayout(record: PayoutRecord) {
    this.payouts.set(record.payoutId, record);
  }
  async findPayoutByPgPayoutId(pgPayoutId: string) {
    return [...this.payouts.values()].find((p) => p.pgPayoutId === pgPayoutId);
  }
  async findKyc(promoterId: string) {
    return this.kycs.get(promoterId);
  }
  async promoterNames(promoterIds: readonly string[]) {
    return new Map(
      promoterIds.flatMap((id) => {
        const name = receivablePromoterName(this.kycs.get(id)?.legalName);
        return name === null ? [] : [[id, name] as const];
      }),
    );
  }
  async saveKyc(record: KycRecord) {
    this.kycs.set(record.promoterId, record);
  }
  async findPayoutAccount(promoterId: string) {
    return this.accounts.get(promoterId);
  }
  async savePayoutAccount(record: PayoutAccountRecord) {
    this.accounts.set(record.promoterId, record);
  }
  async listStatements(filter: { kind?: 'EVENT' | 'PRODUCT' | undefined; status?: string | undefined; pg?: Pg | undefined; pgStore?: PgStore | undefined; payoutDate?: string | undefined; limit: number }) {
    return [...this.statements.values()]
      .filter((s) => !filter.kind || s.kind === filter.kind)
      .filter((s) => !filter.status || s.status === filter.status)
      .filter((s) => !filter.pg || s.pg === filter.pg)
      .filter((s) => !filter.pgStore || s.pgStore === filter.pgStore)
      .filter((s) => !filter.payoutDate || s.payoutDate === filter.payoutDate)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.statementId.localeCompare(a.statementId))
      .slice(0, filter.limit);
  }
  async listHeldStatements(pg: Pg, pgStore: PgStore, payoutDate: string) {
    return [...this.statements.values()]
      .filter((s) => s.status === 'HELD' && s.pg === pg && s.pgStore === pgStore && s.payoutDate === payoutDate)
      .sort((a, b) => a.promoterId.localeCompare(b.promoterId) || a.statementId.localeCompare(b.statementId));
  }
  async sumScheduledTossPayouts(promoterId: string, from: string, to: string) {
    return [...this.statements.values()]
      .filter((s) => s.promoterId === promoterId && s.pg === 'TOSS' && s.payoutDate !== null && s.payoutDate >= from && s.payoutDate <= to)
      .filter((s) => s.status === 'NOTIFIED' || s.status === 'CONFIRMED' || s.status === 'SCHEDULED' || s.status === 'HELD')
      .reduce((sum, s) => sum + s.payoutAmount, 0);
  }
  #settledProducts(): { itemIds: Set<string>; shippingOrderIds: Set<string> } {
    const out = { itemIds: new Set<string>(), shippingOrderIds: new Set<string>() };
    for (const [statementId, sources] of this.sources) {
      if (this.statements.get(statementId)?.kind !== 'PRODUCT') continue;
      for (const s of sources) if (s.kind !== 'REFUND') (s.kind === 'SHIPPING' ? out.shippingOrderIds : out.itemIds).add(s.sourceId);
    }
    return out;
  }
  async findSettledProducts(refs: { itemIds: readonly string[]; orderIds: readonly string[] }) {
    const all = this.#settledProducts();
    return { itemIds: new Set(refs.itemIds.filter((id) => all.itemIds.has(id))), shippingOrderIds: new Set(refs.orderIds.filter((id) => all.shippingOrderIds.has(id))) };
  }
  async findProductSources(sourceIds: readonly string[]) {
    const ids = new Set(sourceIds);
    return [...this.statements.values()]
      .filter((s) => s.kind === 'PRODUCT' && s.status !== 'SUPERSEDED')
      .flatMap((s) => (this.sources.get(s.statementId) ?? []).filter((x) => x.kind !== 'REFUND' && ids.has(x.sourceId)).map((x) => ({ ...x })));
  }
  async recordProductRefund(line: { statementId: string; sourceId: string; refunded: number }, receivableOf: (statement: StatementRecord, refundAmount: number, cumulative: number) => ReceivableRecord | undefined) {
    const statement = this.statements.get(line.statementId);
    if (statement?.kind !== 'PRODUCT' || statement.status === 'SUPERSEDED') return false;
    const sources = (this.sources.get(line.statementId) ?? []).filter((s) => s.sourceId === line.sourceId);
    const sumOf = (refund: boolean) => sources.filter((s) => (s.kind === 'REFUND') === refund).reduce((n, s) => n + s.amount, 0);
    const [sold, inStatement] = [sumOf(false), sumOf(true)];
    const inReceivables = this.#sumRefundReceivables(line.statementId, line.sourceId);
    const refundAmount = refundAfterProductStatement({ sold, refunded: line.refunded, inStatement, inReceivables });
    if (refundAmount === 0) return false;
    const record = receivableOf(statement, refundAmount, inStatement + inReceivables + refundAmount);
    // 자리를 비우지 않고 바로 넣는다(진짜 저장소의 정산서 잠금과 같은 뜻)
    if (!record || [...this.receivables.values()].some((r) => r.sourceRef === record.sourceRef)) return false;
    this.receivables.set(record.receivableId, record);
    return true;
  }
  async findProductStatement(promoterId: string, pg: Pg, pgStore: PgStore, periodStart: string, periodEnd: string) {
    return [...this.statements.values()].find((s) => s.promoterId === promoterId && s.kind === 'PRODUCT' && s.pg === pg && s.pgStore === pgStore && s.periodStart === periodStart && s.periodEnd === periodEnd && s.status !== 'SUPERSEDED');
  }
  async insertReceivable(record: ReceivableRecord) {
    this.receivables.set(record.receivableId, record);
  }
  async insertReceivableIfAbsent(record: ReceivableRecord) {
    if (record.sourceRef && [...this.receivables.values()].some((r) => r.sourceRef === record.sourceRef)) return false;
    this.receivables.set(record.receivableId, record);
    return true;
  }
  async findReceivableBySourceRef(sourceRef: string) {
    return [...this.receivables.values()].find((r) => r.sourceRef === sourceRef);
  }

  // ---- F-07-8 회차 취소 다시 계산·계산 뒤 환급·대사 미완 결제 풀림(payment 0033, ADR-0380). Drizzle과 같은 뜻 ----

  /** 새 판이 같은 회차·결제사·상점·파트너의 살아 있는 판과 겹치는가(회차 부분 유일과 같은 답). except는 이 트랜잭션에서 SUPERSEDED가 될 옛 판 */
  #liveEventConflict(record: StatementRecord, except: string): boolean {
    return [...this.statements.values()].some(
      (s) =>
        s.statementId === record.statementId ||
        (s.statementId !== except && s.status !== 'SUPERSEDED' && s.kind === 'EVENT' && record.kind === 'EVENT' && s.promoterId === record.promoterId && s.eventId === record.eventId && s.pg === record.pg && s.pgStore === record.pgStore),
    );
  }

  async supersedeStatement(x: StatementSupersede): Promise<boolean> {
    // 모두 본 뒤 한꺼번에 쓴다(중간에 await가 없어 겹친 완료가 끼어들지 않는다, Drizzle 트랜잭션과 같은 답)
    const plan = this.#planTransitions([x.old]);
    if (!plan) return false;
    let negative: { receivableId: string; amount: number; remaining: number } | undefined;
    if (x.negativeSourceRef) {
      const r = [...this.receivables.values()].find((v) => v.sourceRef === x.negativeSourceRef);
      const cur = r ? (plan.receivableUpdates.get(r.receivableId) ?? r) : undefined;
      if (cur) negative = { receivableId: cur.receivableId, amount: cur.amount, remaining: cur.remaining };
    }
    const d = x.decide(negative ? { negative } : {});
    if (this.#liveEventConflict(d.record, x.old.statementId)) return false;
    const close = d.closeNegative;
    if (close && close.amount > 0) {
      const cur = plan.receivableUpdates.get(close.receivableId) ?? this.receivables.get(close.receivableId);
      if (!cur || cur.remaining !== close.amount) return false;
    }
    this.#commitTransitions(plan);
    for (const [id, disp] of this.disputes) if (disp.statementId === x.old.statementId && disp.result === null) this.disputes.set(id, { ...disp, result: 'SUPERSEDED', resolvedAt: x.closedAt });
    for (const [id, a] of this.adjustments) if (a.statementId === x.old.statementId && a.status === 'PENDING') this.adjustments.set(id, { ...a, status: 'VOID' });
    this.statements.set(d.record.statementId, {
      ...d.record,
      status: 'NOTIFIED',
      disputeDueAt: d.notify.disputeDueAt,
      updatedAt: d.notify.audit.createdAt,
      adjustmentAmount: d.record.adjustmentAmount ?? 0,
      excludedPayments: [...d.record.excludedPayments],
    });
    this.sources.set(d.record.statementId, d.sources.map((v) => ({ ...v })));
    this.statementAudits.push(d.notify.audit, ...d.audits);
    if (close && close.amount > 0) {
      const cur = this.receivables.get(close.receivableId)!;
      this.receivableMoves.push({ moveId: close.moveId, receivableId: close.receivableId, statementId: x.old.statementId, amount: close.amount, kind: 'SUPERSEDED', movedAt: close.at });
      this.receivables.set(close.receivableId, { ...cur, remaining: 0, status: 'CLOSED', updatedAt: close.at });
    }
    this.#emit([d.notify.event]);
    return true;
  }

  async insertRecalculation(record: SettlementRecalculationRecord) {
    const existing = this.recalculations.get(record.requestId);
    if (existing) return { created: false, record: existing };
    this.recalculations.set(record.requestId, { ...record });
    return { created: true, record };
  }
  async findRecalculation(requestId: string) {
    return this.recalculations.get(requestId);
  }
  async findPendingRecalculation(eventId: string) {
    return [...this.recalculations.values()].filter((r) => r.eventId === eventId && r.state === 'PENDING').sort((a, b) => a.openedAt.getTime() - b.openedAt.getTime())[0];
  }
  async listPendingRecalculations(limit: number) {
    return [...this.recalculations.values()]
      .filter((r) => r.state === 'PENDING')
      .sort((a, b) => a.openedAt.getTime() - b.openedAt.getTime() || a.requestId.localeCompare(b.requestId))
      .slice(0, limit);
  }
  async saveRecalculation(record: SettlementRecalculationRecord) {
    const current = this.recalculations.get(record.requestId);
    if (!current || current.state !== 'PENDING') return false;
    this.recalculations.set(record.requestId, { ...record, heldStatementIds: [...record.heldStatementIds], skippedStatementIds: [...record.skippedStatementIds], retryStatementIds: [...record.retryStatementIds] });
    return true;
  }
  async listLiveEventStatements(eventId: string) {
    return [...this.statements.values()].filter((s) => s.kind === 'EVENT' && s.eventId === eventId && s.status !== 'SUPERSEDED').sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.statementId.localeCompare(b.statementId));
  }
  async listOffsetMovements(statementId: string) {
    const reversed = new Set(this.receivableMoves.filter((m) => m.kind === 'REVERSAL' && m.reversesId).map((m) => m.reversesId!));
    return this.receivableMoves.filter((m) => m.statementId === statementId && (m.kind ?? 'OFFSET') === 'OFFSET' && m.moveId !== undefined && !reversed.has(m.moveId));
  }
  async listStatementSources(statementId: string) {
    return (this.sources.get(statementId) ?? []).map((v) => ({ ...v }));
  }
  async findRefundScan(name: RefundScanRecord['name']) {
    return this.refundScans.get(name);
  }
  async saveRefundScan(record: RefundScanRecord) {
    this.refundScans.set(record.name, { ...record });
  }
  async sumRefundReceivables(statementId: string, paymentId: string) {
    return this.#sumRefundReceivables(statementId, paymentId);
  }
  #sumRefundReceivables(statementId: string, paymentId: string) {
    const prefix = `refund:${statementId}:${paymentId}:`;
    return [...this.receivables.values()]
      .filter((r) => r.cause === 'REFUND_AFTER_PAYOUT' && r.statementId === statementId && (r.sourceRef ?? '').startsWith(prefix))
      .reduce((n, r) => n + (r.refundAmount ?? 0), 0);
  }
  async listStatementsWithOpenExclusions(limit: number) {
    return [...this.statements.values()]
      .filter((s) => s.kind === 'EVENT' && s.status !== 'SUPERSEDED' && s.excludedPayments.some((e) => e.endsWith(':RECONCILIATION_OPEN')))
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.statementId.localeCompare(b.statementId))
      .slice(0, limit);
  }
  async resolveExcludedPayment(o: { statementId: string; entry: string; resolvedEntry: string; caseRequest: SettlementCaseRequestRecord; at: Date }) {
    const s = this.statements.get(o.statementId);
    if (!s || !s.excludedPayments.includes(o.entry)) return false;
    this.statements.set(o.statementId, { ...s, excludedPayments: s.excludedPayments.map((e) => (e === o.entry ? o.resolvedEntry : e)) });
    if (!this.caseRequests.has(o.caseRequest.eventKey)) this.caseRequests.set(o.caseRequest.eventKey, { ...o.caseRequest } as StoredCaseRequest);
    return true;
  }
  async saveReceivable(record: ReceivableRecord) {
    this.receivables.set(record.receivableId, record);
  }
  async listReceivables(filter: ReceivableFilter): Promise<ReceivablePage> {
    const cursor = filter.cursor === undefined ? undefined : decodeReceivableCursor(filter.cursor);
    if (filter.cursor !== undefined && cursor === null) throw new SettlementProblem('invalid-query', 400, '미수금 목록 커서가 맞지 않습니다');
    const rows = [...this.receivables.values()]
      .filter((r) => !filter.promoterId || r.promoterId === filter.promoterId)
      .filter((r) => !filter.pg || r.pg === filter.pg)
      .filter((r) => !filter.status || filter.status.includes(r.status))
      .filter((r) => {
        if (!cursor) return true;
        const at = r.createdAt.getTime();
        return at < cursor.createdAt.getTime() || (at === cursor.createdAt.getTime() && r.receivableId < cursor.receivableId);
      })
      // (createdAt DESC, id DESC). 같은 시각은 ID 내림차순으로 갈라 중복·누락이 없다.
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.receivableId < b.receivableId ? 1 : a.receivableId > b.receivableId ? -1 : 0));
    const items = rows.slice(0, filter.limit).map((r) => ({ ...r, promoterName: receivablePromoterName(this.kycs.get(r.promoterId)?.legalName) }));
    const last = items.at(-1);
    // limit + 1을 읽지 않고 남은 줄 수로 같은 판정을 한다. 정확히 limit줄이면 null이다.
    const nextCursor = rows.length > filter.limit && last ? encodeReceivableCursor(last.createdAt, last.receivableId) : null;
    return { items, nextCursor };
  }
  async listOpenReceivables(promoterId: string, pg: Pg) {
    return [...this.receivables.values()]
      .filter((r) => r.promoterId === promoterId && (r.pg === pg || r.cause === 'COMPENSATION_ADVANCE') && r.status === 'OPEN' && r.remaining > 0)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  }
  async insertReceivableMove(record: ReceivableMoveRecord) {
    this.receivableMoves.push(record);
  }
  async listReceivableMoves(statementId: string) {
    return this.receivableMoves.filter((m) => m.statementId === statementId);
  }
  async summarizeReceivables(q: { promoterId: string; statementIds: readonly string[]; eventId: string | null }): Promise<ReceivableSummaryLine[]> {
    const lines = new Map<string, ReceivableSummaryLine>();
    const add = (statementId: string | null, kind: ReceivableSummaryLine['kind'], cause: ReceivableSummaryLine['cause'], amount: number): void => {
      const key = `${statementId ?? ''}|${kind}|${cause}`;
      const line = lines.get(key) ?? { statementId, kind, cause, count: 0, amount: 0 };
      lines.set(key, { ...line, count: line.count + 1, amount: line.amount + amount });
    };
    for (const m of this.receivableMoves) {
      const r = this.receivables.get(m.receivableId);
      if (r && r.promoterId === q.promoterId && m.statementId !== null && q.statementIds.includes(m.statementId)) add(m.statementId, m.kind ?? 'OFFSET', r.cause, m.amount);
    }
    for (const r of this.receivables.values()) {
      if (q.eventId !== null && r.promoterId === q.promoterId && r.eventId === q.eventId && r.status === 'BILLED') add(null, 'BILLED', r.cause, r.remaining);
    }
    return [...lines.values()];
  }
  async compensationSummary(promoterId: string, eventId: string): Promise<CompensationSummary> {
    const rows = [...this.receivables.values()].filter((r) => r.promoterId === promoterId && r.eventId === eventId && r.cause === 'COMPENSATION_ADVANCE');
    const ids = new Set(rows.map((r) => r.receivableId));
    const total = (values: readonly number[]): number => values.reduce((n, v) => n + v, 0);
    const moved = (kind: ReceivableMoveRecord['kind']): number => total(this.receivableMoves.filter((m) => ids.has(m.receivableId) && (m.kind ?? 'OFFSET') === kind).map((m) => m.amount));
    return {
      count: rows.length,
      totalAmount: total(rows.map((r) => r.amount)),
      offsetAmount: moved('OFFSET') - moved('REVERSAL'),
      guaranteeAmount: moved('GUARANTEE'),
      collectedAmount: moved('COLLECTED'),
      billedAmount: total(rows.filter((r) => r.status === 'BILLED').map((r) => r.remaining)),
      remainingAmount: total(rows.map((r) => r.remaining)),
    };
  }
  async findReceivable(receivableId: string) {
    return this.receivables.get(receivableId);
  }
  async listReceivableMovesForReceivable(receivableId: string) {
    return this.receivableMoves.filter((m) => m.receivableId === receivableId);
  }
  async findGuaranteeCollection(idempotencyKey: string) {
    return this.guaranteeCollections.get(idempotencyKey);
  }
  async hasWebhookEvent(eventId: string) {
    return this.webhookEvents.has(eventId);
  }
  async recordWebhookEvent(o: { eventId: string; transmissionId: string; receivedAt: Date }) {
    this.webhookEvents.add(o.eventId);
  }
  // ---- 토스 지급대행(payment 0029) ----
  async findTossSeller(promoterId: string, pgStore: PgStore) {
    return this.tossSellers.get(`${promoterId}:${pgStore}`);
  }
  async findTossSellerById(tossSellerId: string) {
    return [...this.tossSellers.values()].find((s) => s.tossSellerId === tossSellerId);
  }
  async saveTossSeller(record: TossSellerRecord) {
    const clash = [...this.tossSellers.values()].find((s) => (s.tossSellerId === record.tossSellerId || s.refSellerId === record.refSellerId) && !(s.promoterId === record.promoterId && s.pgStore === record.pgStore));
    if (clash) throw new Error('toss_seller 유일 칸(셀러 ID·참조 ID)이 다른 행과 겹친다');
    this.tossSellers.set(`${record.promoterId}:${record.pgStore}`, { ...record });
  }
  async countTossSellers(status: TossSellerStatus) {
    return [...this.tossSellers.values()].filter((s) => s.status === status).length;
  }
  async listHeldStatementsOf(promoterId: string, pg: Pg, pgStore: PgStore) {
    return [...this.statements.values()]
      .filter((s) => s.status === 'HELD' && s.promoterId === promoterId && s.pg === pg && s.pgStore === pgStore)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.statementId.localeCompare(b.statementId));
  }
  async listUnretriedFailedPayouts(o: { promoterId: string; pgStore: PgStore; failureClass: NonNullable<PayoutRecord['failureClass']> }) {
    const all = [...this.payouts.values()];
    return all
      .filter((p) => p.status === 'FAILED' && p.failureClass === o.failureClass && !all.some((q) => q.retryOfPayoutId === p.payoutId))
      .filter((p) => {
        const s = this.statements.get(p.statementId);
        return s?.promoterId === o.promoterId && s.pg === 'TOSS' && s.pgStore === o.pgStore;
      })
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.seq - b.seq);
  }
  async insertCaseRequests(records: readonly SettlementCaseRequestRecord[]) {
    let inserted = 0;
    for (const c of records) {
      if (this.caseRequests.has(c.eventKey)) continue;
      this.caseRequests.set(c.eventKey, { ...c } as StoredCaseRequest);
      inserted += 1;
    }
    return inserted;
  }
  async listUnsentCaseRequests(limit: number) {
    return [...this.caseRequests.values()]
      .filter((c) => c.requestedAt === null && (c.failedAt ?? null) === null)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.eventKey.localeCompare(b.eventKey))
      .slice(0, limit);
  }
  async markCaseRequestSent(eventKey: string, at: Date) {
    const c = this.caseRequests.get(eventKey);
    if (c && c.requestedAt === null) this.caseRequests.set(eventKey, { ...c, requestedAt: at });
  }
  async insertPgBalanceReconciliation(record: PgBalanceReconciliationRecord, caseRequest?: SettlementCaseRequestRecord) {
    const clash = this.pgBalanceReconciliations.some((r) =>
      record.kind === 'MONTHLY' ? r.kind === 'MONTHLY' && r.pg === record.pg && r.pgStore === record.pgStore && r.periodMonth === record.periodMonth : r.kind === 'BATCH' && r.batchId === record.batchId,
    );
    if (clash) return false;
    this.pgBalanceReconciliations.push({ ...record });
    if (caseRequest && !this.caseRequests.has(caseRequest.eventKey)) this.caseRequests.set(caseRequest.eventKey, { ...caseRequest } as StoredCaseRequest);
    return true;
  }
  async lastPgBalanceReconciliation(pg: Pg, pgStore: PgStore) {
    return this.pgBalanceReconciliations
      .filter((r) => r.pg === pg && r.pgStore === pgStore)
      .sort((a, b) => b.cutoffAt.getTime() - a.cutoffAt.getTime() || b.createdAt.getTime() - a.createdAt.getTime())[0];
  }
  async listBatchesAwaitingReconciliation(since: Date, limit: number) {
    return [...this.batches.values()]
      .filter((b) => b.pg === 'TOSS' && b.createdAt.getTime() >= since.getTime() && !this.pgBalanceReconciliations.some((r) => r.kind === 'BATCH' && r.batchId === b.batchId))
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .slice(0, limit);
  }
  async sumUnfinishedTossPayouts(pgStore: PgStore, excludeBatchId?: string) {
    return [...this.payouts.values()]
      .filter((p) => UNFINISHED.includes(p.status) && p.batchId !== excludeBatchId)
      .filter((p) => {
        const b = this.batches.get(p.batchId);
        return b?.pg === 'TOSS' && b.pgStore === pgStore;
      })
      .reduce((sum, p) => sum + p.amount, 0);
  }
  async claimBatchSubmit(batchId: string, expectedNextSubmitAt: Date | null, next: Date | null) {
    const b = this.batches.get(batchId);
    if (!b || (b.nextSubmitAt?.getTime() ?? null) !== (expectedNextSubmitAt?.getTime() ?? null)) return false;
    this.batches.set(batchId, { ...b, nextSubmitAt: next });
    return true;
  }
  async listDueSubmitBatches(now: Date, limit: number) {
    return [...this.batches.values()]
      .filter((b) => (b.pg === 'TOSS' || b.status === 'APPROVED') && LIVE_SUBMIT_STATUSES.includes(b.status) && b.nextSubmitAt !== null && b.nextSubmitAt.getTime() <= now.getTime())
      .sort((a, b) => a.nextSubmitAt!.getTime() - b.nextSubmitAt!.getTime() || a.batchId.localeCompare(b.batchId))
      .slice(0, limit);
  }
  async listOverduePayouts(now: Date, limit: number, holidays: ReadonlySet<string>) {
    return [...this.payouts.values()]
      .filter((p) => UNFINISHED.includes(p.status) && p.pgPayoutId !== null && this.batches.get(p.batchId)?.pg === 'TOSS')
      .filter((p) => Date.parse(`${nextBankBusinessDay(p.payoutDate, holidays)}T12:00:00+09:00`) <= now.getTime())
      .sort((a, b) => a.payoutDate.localeCompare(b.payoutDate) || a.payoutId.localeCompare(b.payoutId))
      .slice(0, limit);
  }
  async collectGuaranteeAtomically(input: GuaranteeCollectionAtomicInput) {
    if (this.guaranteeCollections.has(input.collection.idempotencyKey)) return;
    const r = this.receivables.get(input.collection.receivableId);
    if (!r) throw new SettlementProblem('guarantee-not-open', 409, '열린 미수금이 아닙니다');
    if (r.remaining !== input.receivable.remaining + input.move.amount) throw new SettlementProblem('guarantee-conflict', 409, '미수금 잔액이 다른 처리와 겹쳤습니다');
    this.guaranteeCollections.set(input.collection.idempotencyKey, input.collection);
    this.receivableMoves.push({ ...input.move, kind: 'GUARANTEE' });
    this.receivables.set(r.receivableId, { ...r, remaining: input.receivable.remaining, status: input.receivable.status, updatedAt: input.receivable.updatedAt });
  }

  async findReceivableAction(idempotencyKey: string) {
    return this.receivableActions.get(idempotencyKey);
  }

  async applyReceivableActionAtomically(input: ReceivableActionAtomicInput) {
    if (this.failReceivableAction) throw new SettlementProblem('receivable-action-failed', 503, '미수금 전이를 쓰지 못했습니다');
    if (this.receivableActions.has(input.action.idempotencyKey)) return undefined;
    const r = this.receivables.get(input.action.receivableId);
    if (!r || r.status !== input.expectedStatus || r.remaining !== input.expectedRemaining) return undefined;
    if (input.movement && this.failReceivableMovement) throw new SettlementProblem('receivable-movement-failed', 503, '미수금 이동을 쓰지 못했습니다');
    if (this.failReceivableStatus) throw new SettlementProblem('receivable-status-failed', 503, '미수금 상태를 쓰지 못했습니다');
    this.receivableActions.set(input.action.idempotencyKey, input.action);
    if (input.movement) this.receivableMoves.push(input.movement);
    const next = { ...r, remaining: input.nextRemaining, status: input.nextStatus, updatedAt: input.updatedAt };
    this.receivables.set(r.receivableId, next);
    return { receivable: next, action: input.action };
  }

  // ---- F-07-7 포트원 지급대행·계좌 변경·사후 대사(payment 0030·0032) ----
  async findPortonePartner(promoterId: string) {
    return this.portonePartners.get(promoterId);
  }
  async savePortonePartner(record: PortonePartnerRecord) {
    this.portonePartners.set(record.promoterId, { ...record });
  }
  async listPortonePartners(limit: number) {
    return [...this.portonePartners.values()].sort((a, b) => a.promoterId.localeCompare(b.promoterId)).slice(0, limit);
  }
  async insertPayoutAccountChange(record: PayoutAccountChangeRecord) {
    if (this.payoutAccountChanges.some((c) => c.reauthJti === record.reauthJti)) return false;
    this.payoutAccountChanges.push({ ...record });
    return true;
  }
  async listUnsentPayoutAccountChanges(limit: number) {
    return this.payoutAccountChanges
      .filter((c) => c.auditSentAt === null && (c.auditFailedAt ?? null) === null)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .slice(0, limit)
      .map((c) => ({ ...c }));
  }
  async markPayoutAccountChangeSent(id: string, at: Date) {
    const i = this.payoutAccountChanges.findIndex((c) => c.id === id);
    const c = this.payoutAccountChanges[i];
    if (c && c.auditSentAt === null) this.payoutAccountChanges[i] = { ...c, auditSentAt: at };
  }
  async countAgencySyncPending() {
    return [...this.accounts.values()].filter((a) => a.agencySyncPending === true).length;
  }
  async findLedgerSync(name: PortoneLedgerSyncName) {
    return this.ledgerSyncs.get(name);
  }
  async saveLedgerSync(record: PortoneLedgerSyncRecord) {
    this.ledgerSyncs.set(record.name, { ...record });
  }
  async insertAlertRequests(records: readonly SettlementAlertRequestRecord[]) {
    let inserted = 0;
    for (const a of records) {
      if (this.alertRequests.has(a.eventKey)) continue;
      this.alertRequests.set(a.eventKey, { ...a });
      inserted += 1;
    }
    return inserted;
  }
  async listUnsentAlertRequests(limit: number) {
    return [...this.alertRequests.values()]
      .filter((a) => a.requestedAt === null && (a.failedAt ?? null) === null)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.eventKey.localeCompare(b.eventKey))
      .slice(0, limit);
  }
  async markAlertRequestSent(eventKey: string, at: Date) {
    const a = this.alertRequests.get(eventKey);
    if (a && a.requestedAt === null) this.alertRequests.set(eventKey, { ...a, requestedAt: at });
  }
  async findAlertRequest(eventKey: string) {
    return this.alertRequests.get(eventKey);
  }
  async findCaseRequest(eventKey: string) {
    return this.caseRequests.get(eventKey);
  }
  /** 읽은 거절 수에서 하나 올린다(메모리는 await 없이 한 번에 바꾸므로 겹친 호출이 두 번 세지 않는다) */
  async markRefused(row: OpsIntakeRow, key: string, refusal: OpsRefusal, at: Date, limit: number) {
    const bump = (count: number | undefined) => {
      const refusedCount = (count ?? 0) + 1;
      return { refusedCount, failed: refusedCount >= limit };
    };
    if (row === 'case-request') {
      const r = this.caseRequests.get(key);
      if (!r || r.requestedAt !== null || (r.failedAt ?? null) !== null) return undefined;
      const out = bump(r.refusedCount);
      this.caseRequests.set(key, { ...r, refusedCount: out.refusedCount, lastRefusal: refusal, failedAt: out.failed ? at : null });
      return out;
    }
    if (row === 'alert-request') {
      const r = this.alertRequests.get(key);
      if (!r || r.requestedAt !== null || (r.failedAt ?? null) !== null) return undefined;
      const out = bump(r.refusedCount);
      this.alertRequests.set(key, { ...r, refusedCount: out.refusedCount, lastRefusal: refusal, failedAt: out.failed ? at : null });
      return out;
    }
    if (row === 'payout-account-change') {
      const i = this.payoutAccountChanges.findIndex((c) => c.id === key);
      const r = this.payoutAccountChanges[i];
      if (!r || r.auditSentAt !== null || (r.auditFailedAt ?? null) !== null) return undefined;
      const out = bump(r.auditRefusedCount);
      this.payoutAccountChanges[i] = { ...r, auditRefusedCount: out.refusedCount, auditFailedAt: out.failed ? at : null };
      return out;
    }
    const d = this.disputes.get(key);
    if (!d || (d.caseRequestedAt ?? null) !== null || (d.caseFailedAt ?? null) !== null) return undefined;
    const out = bump(d.caseRefusedCount);
    this.disputes.set(key, { ...d, caseRefusedCount: out.refusedCount, caseFailedAt: out.failed ? at : null });
    return out;
  }
  async countIntakeFailed(row: OpsIntakeRow) {
    if (row === 'case-request') return [...this.caseRequests.values()].filter((r) => (r.failedAt ?? null) !== null).length;
    if (row === 'alert-request') return [...this.alertRequests.values()].filter((r) => (r.failedAt ?? null) !== null).length;
    if (row === 'payout-account-change') return this.payoutAccountChanges.filter((r) => (r.auditFailedAt ?? null) !== null).length;
    return [...this.disputes.values()].filter((d) => (d.caseFailedAt ?? null) !== null).length;
  }
  async listPortonePayoutsForTransferCheck(limit: number) {
    return [...this.payouts.values()]
      .filter((p) => (p.status === 'COMPLETED' || p.status === 'IN_PROGRESS') && p.transferCheck === null && this.batches.get(p.batchId)?.pg === 'PORTONE')
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.payoutId.localeCompare(b.payoutId))
      .slice(0, limit);
  }
  async listStatementsOfPromoter(promoterId: string, pg: Pg, statuses: readonly StatementStatus[]) {
    return [...this.statements.values()]
      .filter((s) => s.promoterId === promoterId && s.pg === pg && statuses.includes(s.status))
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.statementId.localeCompare(b.statementId));
  }
  async disputeDueSummary(promoterId: string, now: Date) {
    let dueCount = 0;
    let earliest: number | null = null;
    for (const s of this.statements.values()) {
      if (s.promoterId !== promoterId || s.status !== 'NOTIFIED' || s.disputeDueAt === null) continue;
      const due = s.disputeDueAt.getTime();
      if (due <= now.getTime()) continue;
      dueCount += 1;
      if (earliest === null || due < earliest) earliest = due;
    }
    return { dueCount, earliestDueAt: earliest === null ? null : new Date(earliest) };
  }
}
