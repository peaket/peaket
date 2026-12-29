// 메모리 파트너사·계약 저장소(단위 시험·로컬). Drizzle 저장소와 같은 포트를 쓴다.
// 파트너사 행과 계약 기간을 메모리 카탈로그 저장소에 두어 판매 승인·상품 게시가 같은 값을 읽는다.
import { timingSafeEqual } from 'node:crypto';
import { randomUUID } from 'node:crypto';
import { idempotencyKeyReused, type IdempotencyRequest } from '@peaket/platform';
import { MemoryPartnerInboxStore, sellerChangeDecidedEntry } from '../../notify/index.js';
import { currentPeriod, isSameApproval, sellerInfoOf, type ContractTerms, type PromoterContractPage, type PromoterDetail, type PromoterPage, type PromoterSummary } from '../domain/promoter-contract.js';
import { assertSeenBusiness, hasVerifiedInfoChanged } from '../domain/business-verification.js';
import { planSellerChangeDecision } from '../domain/seller-profile.js';
import { nextSellerChangeAuditRefusal, type DecidedSellerChange } from '../domain/seller-change-audit.js';
import type { SellerRow } from '../domain/event-detail.js';
import type {
  BusinessVerificationDone,
  BusinessVerificationWrite,
  OpsPromoterActor,
  PromoterCreateInput,
  PromoterStore,
  PromoterTermsQuery,
  ReservedContractChange,
  ReserveChangeResult,
  SellerChangeAuditBacklog,
  SellerChangeAuditState,
  SellerChangeDecisionOutcome,
  SellerChangeDecisionWrite,
} from '../domain/promoter-ports.js';
import { CONTRACT_CHANGE_IDEMPOTENCY_SCOPE } from '../domain/promoter-ports.js';
import type { MemoryCatalogRepository, MemoryPromoter, MemoryPromoterContract } from './memory-catalog-repository.js';

const encodeCursor = (p: PromoterSummary): string => Buffer.from(JSON.stringify([p.legalName, p.promoterId])).toString('base64url');
const decodeCursor = (cursor: string): { legalName: string; id: string } | undefined => {
  try {
    const v = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown;
    if (!Array.isArray(v) || v.length !== 2 || typeof v[0] !== 'string' || typeof v[1] !== 'string') return undefined;
    return { legalName: v[0], id: v[1] };
  } catch {
    return undefined;
  }
};

/** 계약 기간의 커서는 시작 시각이다(최신순) */
const encodeTermCursor = (p: { validFrom: Date }): string => Buffer.from(p.validFrom.toISOString()).toString('base64url');
const decodeTermCursor = (cursor: string): Date | undefined => {
  const d = new Date(Buffer.from(cursor, 'base64url').toString('utf8'));
  return Number.isNaN(d.getTime()) ? undefined : d;
};

/** 메모리 파트너 행의 판매자 8칸(도메인 SellerRow) */
const sellerRowOf = (p: MemoryPromoter): SellerRow => ({
  legalName: p.legalName,
  representative: p.representative,
  address: p.address,
  phone: p.phone,
  email: p.email,
  businessRegNo: p.businessRegNo,
  mailOrderReportNo: p.mailOrderReportNo,
  exemptionBasis: p.exemptionBasis,
});

type MemorySellerChange = MemoryCatalogRepository['sellerChanges'] extends Map<string, (infer R)[]> ? R : never;

/** 결정된 행을 감사 원천으로(검토 중이면 undefined). Drizzle 저장소의 decidedOf와 같은 뜻이다 */
const decidedOf = (c: MemorySellerChange): DecidedSellerChange | undefined =>
  c.status === 'IN_REVIEW' || c.decidedAt === null
    ? undefined
    : { requestId: c.id, promoterId: c.promoterId, status: c.status, changes: c.changes, decidedAt: c.decidedAt, decidedBy: c.decidedBy ?? '', decisionReason: c.decisionReason ?? '' };

/** 아직 보내지 못한 결정(보낸 시각·영구 실패 시각이 빔) */
const unsent = (c: MemorySellerChange): boolean => (c.auditSentAt ?? null) === null && (c.auditFailedAt ?? null) === null;

export class MemoryPromoterStore implements PromoterStore {
  readonly #idempotency = new Map<string, { hash: Buffer; resultRef: string }>();

  constructor(
    private readonly repo: MemoryCatalogRepository,
    private readonly inbox: MemoryPartnerInboxStore = new MemoryPartnerInboxStore(),
  ) {}

  #summary(p: MemoryPromoter): PromoterSummary {
    const current = currentPeriod(this.repo.promoterContracts.get(p.promoterId) ?? []);
    return {
      promoterId: p.promoterId,
      legalName: p.legalName,
      commissionRateBp: current?.commissionRateBp ?? p.commissionRateBp,
      guaranteeRateBp: current?.guaranteeRateBp ?? 0,
      contractChangePending: p.pendingContractApprovalId !== null,
    };
  }

  async list(q: { q?: string | undefined; cursor?: string | undefined; limit: number }): Promise<PromoterPage> {
    const after = q.cursor ? decodeCursor(q.cursor) : undefined;
    const needle = q.q?.trim().toLowerCase();
    const rows = [...this.repo.promoters.values()]
      .filter((p) => !needle || p.legalName.toLowerCase().includes(needle))
      .map((p) => this.#summary(p))
      .sort((a, b) => a.legalName.localeCompare(b.legalName, 'ko') || a.promoterId.localeCompare(b.promoterId));
    const start = after ? rows.findIndex((p) => p.legalName > after.legalName || (p.legalName === after.legalName && p.promoterId > after.id)) : 0;
    const rest = start < 0 ? [] : rows.slice(start);
    const items = rest.slice(0, q.limit);
    return { items, nextCursor: rest.length > q.limit && items.length > 0 ? encodeCursor(items[items.length - 1]!) : null };
  }

  async detail(promoterId: string): Promise<PromoterDetail | undefined> {
    const p = this.repo.promoters.get(promoterId);
    if (!p) return undefined;
    const periods = this.repo.promoterContracts.get(promoterId) ?? [];
    const current = currentPeriod(periods);
    if (!current) return undefined;
    const pending = (this.repo.sellerChanges.get(promoterId) ?? []).find((c) => c.status === 'IN_REVIEW');
    return {
      promoterId,
      legalName: p.legalName,
      contract: { ...current },
      pendingContractApprovalId: p.pendingContractApprovalId,
      seller: sellerInfoOf(p),
      pendingSellerChange: pending ? { id: pending.id, changes: pending.changes, status: pending.status, requestedAt: pending.requestedAt, decidedAt: pending.decidedAt } : null,
      verifiedAt: p.verifiedAt,
      verifiedBy: p.verifiedBy ?? null,
      payoutAccount: null,
      pgRegistration: { tossSellers: [], portonePartnerRegistered: false },
    };
  }

  async terms(promoterId: string, q: PromoterTermsQuery): Promise<PromoterContractPage | undefined> {
    if (!this.repo.promoters.has(promoterId)) return undefined;
    const after = q.cursor ? decodeTermCursor(q.cursor) : undefined;
    const rows = [...(this.repo.promoterContracts.get(promoterId) ?? [])].sort((a, b) => b.validFrom.getTime() - a.validFrom.getTime());
    const rest = after ? rows.filter((p) => p.validFrom.getTime() < after.getTime()) : rows;
    const items = rest.slice(0, q.limit).map((p) => ({ commissionRateBp: p.commissionRateBp, guaranteeRateBp: p.guaranteeRateBp, guaranteeKind: p.guaranteeKind, validFrom: p.validFrom, validUntil: p.validUntil, approvalId: p.approvalId }));
    return { items, nextCursor: rest.length > q.limit && items.length > 0 ? encodeTermCursor(items[items.length - 1]!) : null };
  }

  #idemKey(once: IdempotencyRequest): string {
    return `${once.accountRef}|${once.operation}|${once.key}`;
  }

  /** 계약 변경 요청은 계정이 아니라 작업 범위로 멱등을 맞춘다(같은 키를 다른 운영자가 재시도해도 같은 202, RV-03) */
  #changeKey(once: IdempotencyRequest): IdempotencyRequest {
    return { ...once, accountRef: CONTRACT_CHANGE_IDEMPOTENCY_SCOPE };
  }

  #replay(once: IdempotencyRequest): string | undefined {
    const seen = this.#idempotency.get(this.#idemKey(once));
    if (!seen) return undefined;
    const hash = Buffer.from(once.requestHash);
    if (seen.hash.length !== hash.length || !timingSafeEqual(seen.hash, hash)) throw idempotencyKeyReused();
    return seen.resultRef;
  }

  async create(input: PromoterCreateInput, actor: OpsPromoterActor, now: Date, once?: IdempotencyRequest | undefined): Promise<PromoterDetail> {
    const replayed = once ? this.#replay(once) : undefined;
    if (replayed) {
      const found = await this.detail(replayed);
      if (found) return found;
    }
    const promoterId = randomUUID();
    const { business } = input;
    const record: MemoryPromoter = {
      promoterId,
      legalName: input.legalName,
      representative: business.representative,
      address: business.address,
      phone: business.phone,
      email: business.email,
      businessRegNo: business.businessRegNo,
      mailOrderReportNo: business.mailOrderReportNo ?? null,
      exemptionBasis: null,
      verifiedAt: business.isVerified ? now : null,
      verifiedBy: business.isVerified ? actor.accountId : null,
      commissionRateBp: input.commissionRateBp,
      pendingContractApprovalId: null,
    };
    this.repo.promoters.set(promoterId, record);
    this.repo.sellerNames.set(promoterId, input.legalName);
    this.repo.promoterContracts.set(promoterId, [
      {
        id: randomUUID(),
        commissionRateBp: input.commissionRateBp,
        guaranteeRateBp: input.guaranteeRateBp,
        guaranteeKind: input.guaranteeKind,
        validFrom: now,
        validUntil: null,
        approvalId: null,
        createdBy: actor.accountId,
      },
    ]);
    if (once) this.#idempotency.set(this.#idemKey(once), { hash: Buffer.from(once.requestHash), resultRef: promoterId });
    const detail = await this.detail(promoterId);
    if (!detail) throw new Error('방금 만든 파트너사가 없다');
    return detail;
  }

  async reserveChange(
    promoterId: string,
    approvalId: string,
    requested: ContractTerms,
    _now: Date,
    once?: IdempotencyRequest | undefined,
    render?: (r: ReservedContractChange) => string,
  ): Promise<ReserveChangeResult> {
    // 같은 키·같은 본문 재요청은 예약(대기 표시)보다 먼저 처음 응답을 재생한다
    const scoped = once ? this.#changeKey(once) : undefined;
    const replayed = scoped ? this.#replay(scoped) : undefined;
    if (replayed) return { replay: replayed };
    const p = this.repo.promoters.get(promoterId);
    if (!p) return 'not-found';
    if (p.pendingContractApprovalId !== null) return 'pending';
    const current = currentPeriod(this.repo.promoterContracts.get(promoterId) ?? []);
    if (!current) return 'no-contract';
    this.repo.promoters.set(promoterId, { ...p, pendingContractApprovalId: approvalId });
    const reserved: ReservedContractChange = { current: { ...current }, requested };
    if (scoped) this.#idempotency.set(this.#idemKey(scoped), { hash: Buffer.from(scoped.requestHash), resultRef: render ? render(reserved) : approvalId });
    return reserved;
  }

  async clearPending(promoterId: string, approvalId: string, once?: IdempotencyRequest | undefined): Promise<void> {
    const p = this.repo.promoters.get(promoterId);
    if (p?.pendingContractApprovalId === approvalId) this.repo.promoters.set(promoterId, { ...p, pendingContractApprovalId: null });
    // ops 호출이 실패해 예약을 풀면 멱등 기록도 지워 같은 키 재시도를 새 요청으로 받는다
    if (once) this.#idempotency.delete(this.#idemKey(this.#changeKey(once)));
  }

  async applyChange(promoterId: string, approvalId: string, requested: Partial<ContractTerms>, approvedAt: Date, _approverId: string): Promise<{ kind: 'applied' | 'already'; validFrom: Date } | 'not-found' | 'conflict'> {
    const p = this.repo.promoters.get(promoterId);
    if (!p) return 'not-found';
    const periods = this.repo.promoterContracts.get(promoterId) ?? [];
    const same = periods.find((x) => isSameApproval(x, approvalId));
    if (same) return { kind: 'already', validFrom: same.validFrom };
    if (p.pendingContractApprovalId !== approvalId) return 'conflict';
    const current = currentPeriod(periods);
    if (!current) return 'conflict';
    const next = {
      commissionRateBp: requested.commissionRateBp ?? current.commissionRateBp,
      guaranteeRateBp: requested.guaranteeRateBp ?? current.guaranteeRateBp,
      guaranteeKind: requested.guaranteeKind ?? current.guaranteeKind,
    };
    // 옛 기간의 끝과 새 기간의 시작을 같은 시각으로 맞춘다(겹치지 않는다)
    const closed: MemoryPromoterContract = { ...(current as MemoryPromoterContract), validUntil: approvedAt };
    const nextPeriod: MemoryPromoterContract = { id: randomUUID(), ...next, validFrom: approvedAt, validUntil: null, approvalId, createdBy: p.promoterId };
    this.repo.promoterContracts.set(promoterId, periods.map((x) => (x.id === closed.id ? closed : x)).concat(nextPeriod).sort((a, b) => a.validFrom.getTime() - b.validFrom.getTime()));
    this.repo.promoters.set(promoterId, { ...p, commissionRateBp: next.commissionRateBp, pendingContractApprovalId: null });
    return { kind: 'applied', validFrom: approvedAt };
  }

  async decideSellerChange(q: SellerChangeDecisionWrite): Promise<SellerChangeDecisionOutcome> {
    const p = this.repo.promoters.get(q.promoterId);
    if (!p) return 'not-found';
    const change = (this.repo.sellerChanges.get(q.promoterId) ?? []).find((c) => c.id === q.requestId);
    if (!change) return 'not-found';
    const before = sellerRowOf(p);
    const result = planSellerChangeDecision({
      requestId: change.id,
      status: change.status,
      changes: change.changes,
      current: before,
      decision: q.decision,
      reason: q.reason,
      reasonCategory: q.reasonCategory ?? null,
      reviewer: { accountId: q.reviewer.accountId, role: q.reviewer.role },
      now: q.now,
      decidedAt: change.decidedAt,
      decidedReason: change.decisionReason ?? null,
      decidedReasonCategory: change.decisionReasonCategory ?? null,
    });
    const verificationCleared = result.kind === 'decided' && p.verifiedAt !== null && hasVerifiedInfoChanged(before, result.seller);
    if (result.kind === 'decided') {
      change.status = result.status;
      change.decidedAt = result.decidedAt;
      change.decidedBy = q.reviewer.accountId;
      change.decisionReason = result.reason;
      change.decisionReasonCategory = result.reasonCategory;
      if (result.status === 'APPLIED') {
        const next = { ...p, ...result.patch, ...(verificationCleared ? { verifiedAt: null, verifiedBy: null } : {}) };
        this.repo.promoters.set(q.promoterId, next);
        this.repo.sellerNames.set(q.promoterId, next.legalName);
      }
      this.inbox.insert(sellerChangeDecidedEntry({ promoterId: q.promoterId, requestId: q.requestId, result: result.status === 'APPLIED' ? 'APPROVED' : 'REJECTED', decidedAt: result.decidedAt }));
    }
    return {
      kind: result.kind,
      promoterId: q.promoterId,
      requestId: q.requestId,
      status: result.status,
      decidedAt: result.decidedAt,
      reason: result.reason,
      reasonCategory: result.reasonCategory,
      fields: result.fields,
      before,
      seller: result.seller,
      verificationCleared,
    };
  }

  async verifyBusiness(q: BusinessVerificationWrite): Promise<BusinessVerificationDone | 'not-found'> {
    const p = this.repo.promoters.get(q.promoterId);
    if (!p) return 'not-found';
    assertSeenBusiness(sellerRowOf(p), q.seen);
    if (p.verifiedAt !== null) return { kind: 'already', verifiedAt: p.verifiedAt, verifiedBy: p.verifiedBy ?? null };
    const recorded = { verifiedAt: q.now, verifiedBy: q.actor.accountId };
    this.repo.promoters.set(q.promoterId, { ...p, ...recorded });
    return { kind: 'recorded', ...recorded };
  }

  #allSellerChanges(): MemorySellerChange[] {
    return [...this.repo.sellerChanges.values()].flat();
  }

  #sellerChange(requestId: string): MemorySellerChange | undefined {
    return this.#allSellerChanges().find((c) => c.id === requestId);
  }

  async listUnsentSellerChangeAudits(limit: number): Promise<DecidedSellerChange[]> {
    return this.#allSellerChanges()
      .filter(unsent)
      .flatMap((c) => {
        const d = decidedOf(c);
        return d ? [d] : [];
      })
      .sort((a, b) => a.decidedAt.getTime() - b.decidedAt.getTime() || (a.requestId < b.requestId ? -1 : a.requestId > b.requestId ? 1 : 0))
      .slice(0, limit);
  }

  async findSellerChangeAudit(requestId: string): Promise<SellerChangeAuditState | undefined> {
    const c = this.#sellerChange(requestId);
    const change = c ? decidedOf(c) : undefined;
    if (!c || !change) return undefined;
    return { change, sent: (c.auditSentAt ?? null) !== null, failed: (c.auditFailedAt ?? null) !== null };
  }

  async markSellerChangeAuditSent(requestId: string, at: Date): Promise<void> {
    const c = this.#sellerChange(requestId);
    if (c && (c.auditSentAt ?? null) === null) c.auditSentAt = at;
  }

  async recordSellerChangeAuditRefusal(requestId: string, at: Date): Promise<{ refusedCount: number; failed: boolean }> {
    const c = this.#sellerChange(requestId);
    if (!c) return { refusedCount: 0, failed: false };
    if (!unsent(c)) return { refusedCount: c.auditRefusedCount ?? 0, failed: (c.auditFailedAt ?? null) !== null };
    const next = nextSellerChangeAuditRefusal(c.auditRefusedCount ?? 0);
    c.auditRefusedCount = next.refusedCount;
    if (next.failed) c.auditFailedAt = at;
    return next;
  }

  async sellerChangeAuditBacklog(): Promise<SellerChangeAuditBacklog> {
    const all = this.#allSellerChanges();
    const oldest = (await this.listUnsentSellerChangeAudits(1))[0];
    return { failed: all.filter((c) => (c.auditFailedAt ?? null) !== null).length, oldestUnsentDecidedAt: oldest ? oldest.decidedAt : null };
  }

  async summary(promoterId: string): Promise<PromoterSummary | undefined> {
    const p = this.repo.promoters.get(promoterId);
    return p ? this.#summary(p) : undefined;
  }

  async currentCommissionRateBp(promoterId: string): Promise<number | undefined> {
    // 계약 기간이 없으면 undefined다. promoter.commission_rate_bp(0033의 기본 1000)로 물러나지 않는다(ADR-0320 결정 4, RV-01)
    const current = currentPeriod(this.repo.promoterContracts.get(promoterId) ?? []);
    return current?.commissionRateBp;
  }
}
