// 승인 업무 수명주기 유스케이스(F-06-3, transfer-refund §3.2·§7.2, POL-038).
// 요청·1·2인 투표·승인·반려·철회·만료·1영업일 상위 알림을 한 곳에서 다룬다.
// 실행 결과가 실제로 끝나지 않았으면(SKIPPED·REFUND_PENDING·REQUESTED) DONE으로 두지 않고 FAILED·CS 건으로 남긴다.
// 입력: OpsActor(관리 계정·역할·세션)와 요청 값. 출력: ApprovalLifecycleView(화면이 쓰는 승인 업무 보기).
// 저장·실행·알림은 포트(ApprovalLifecycleStore·Executors·Notifier·Alerts)가 맡고, 이 파일은 차례와 조건만 정한다.
import { ProblemError, uuidv7, type Clock, type PlatformLogger } from '@peaket/platform';
import type { AuditChain, AuditRecord } from '../../audit/audit.js';
import type { ApprovalReauthVerifier, OpsActor } from '../../payouts/index.js';
import {
  addBusinessDaysKst,
  approverRolesOf,
  ApprovalLifecycleProblem,
  canRequestKind,
  canSeeLifecycle,
  isLifecycleKind,
  lifecycleView,
  type ApprovalLifecycleRecord,
  type ApprovalLifecycleView,
  type LifecycleKind,
  type LifecycleRequestOrigin,
} from '../domain/approval-lifecycle.js';
import { keyedApprovalId } from '../domain/keyed-approval-id.js';
import { REQUEST_REASON_CODES } from '../domain/request-reasons.js';
import { ReclaimAppeals, type ReclaimAppealReceipt } from './reclaim-appeals.js';
import type {
  ApprovalEscalationAlerts,
  ApprovalLifecycleExecutors,
  ApprovalLifecycleFailureCases,
  ApprovalLifecycleStore,
  ApprovalLifecycleTargets,
  ApprovalNotifier,
  ApprovalRefundBasis,
  ApprovalTargetBasis,
  ReclaimAppealCases,
  ReclaimNoticeSender,
} from '../domain/lifecycle-ports.js';

export interface ApprovalLifecycleDeps {
  readonly store: ApprovalLifecycleStore;
  readonly reauth: ApprovalReauthVerifier;
  readonly clock: Clock;
  readonly audit?: AuditChain;
  readonly targets?: ApprovalLifecycleTargets;
  readonly executors?: ApprovalLifecycleExecutors;
  readonly notifier?: ApprovalNotifier;
  readonly alerts?: ApprovalEscalationAlerts;
  readonly failureCases?: ApprovalLifecycleFailureCases;
  /** 양도 회수의 예고·결과를 받은 사람에게 보내는 곳(ADR-0623). 없으면(local·ci의 옛 조립) 예고 없이 요청 + 1일만 본다 */
  readonly reclaimNotices?: ReclaimNoticeSender;
  readonly reclaimCases?: ReclaimAppealCases;
  readonly log?: Pick<PlatformLogger, 'warn'>;
  /** tick이 지급 묶음 15시 만료도 함께 본다. 없으면 지급 만료는 건너뛴다. */
  readonly payoutExpiry?: { expireDue(nowMs: number, ports: { notifier?: ApprovalNotifier; alerts?: ApprovalEscalationAlerts }): Promise<{ expired: number; failed: number }> };
}

export interface LifecycleRequestInput {
  kind: string;
  targetRef: string;
  amount: number;
  reasonCode: string;
  reasonText: string;
  evidenceChecked?: string;
  relatedOrderIds?: string[];
}

/** request의 선택 인자(ADR-0423 결정 1·4) */
export interface LifecycleRequestOptions {
  /** 승인 ID를 부르는 쪽이 정한다(건에서 고정한 UUID 버전 8). 소문자 UUID만 받는다. 없으면 UUIDv7이다 */
  readonly approvalId?: string;
  /** 건 처리 행동에서 만든 승인 업무(요청 역할 규칙이 다르다) */
  readonly origin?: LifecycleRequestOrigin;
}

const notFound = () => new ProblemError({ type: 'not-found', status: 404, title: '찾을 수 없습니다' });
const guard = async <T>(fn: () => Promise<T>): Promise<T> => {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof ApprovalLifecycleProblem) throw new ProblemError({ type: e.type, status: e.status, title: e.title });
    throw e;
  }
};
const unavailable = async (): Promise<never> => {
  throw new ProblemError({ type: 'approval-link-unavailable', status: 503, title: '승인 업무 연결을 사용할 수 없습니다' });
};
const auditRecord = (recordType: string, recordId: string, payload: Record<string, unknown>, nowMs: number): AuditRecord => ({ recordType, recordId, payload, nowMs });
const OPEN_STATUSES: readonly string[] = ['PENDING_APPROVAL', 'ESCALATED', 'FAILED'];
const open = (r: ApprovalLifecycleRecord): boolean => OPEN_STATUSES.includes(r.status);
/** 재량 면제가 3인 승인으로 올라가는 금액(원, 이 값을 넘으면)과 지난 요청을 세는 기간 */
const WAIVER_THREE_PERSON_OVER_WON = 300_000;
const WAIVER_HISTORY_MS = 90 * 86_400_000;
/** 바퀴(tick)가 대신 실행할 때의 행위자: 요청자 계정에 시스템 역할 */
const systemActorOf = (r: ApprovalLifecycleRecord): OpsActor => ({ accountId: r.requesterId, sessionId: 'system', role: 'system' });
/** 상위 알림 경보. 여는 쪽과 맞추는 쪽이 같은 중복 열쇠를 쓴다 */
const escalationAlertOf = (r: ApprovalLifecycleRecord) => ({
  approvalId: r.approvalId,
  kind: 'APPROVAL_ESCALATED' as const,
  dedupeKey: `approval-escalated:${r.approvalId}`,
  recipient: { kind: 'ROLE' as const, role: 'commander' as const },
});
const LOWER_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** PostgreSQL 오류 칸(드라이버 오류 또는 그것을 cause로 감싼 오류) */
const pgField = (e: unknown, k: 'code' | 'constraint'): unknown => {
  const any = e as Record<string, unknown> & { cause?: Record<string, unknown> } | undefined;
  return any?.[k] ?? any?.cause?.[k];
};
/**
 * 같은 승인 ID의 저장 충돌인가(ADR-0423 결정 1): PostgreSQL 23505이면서 제약이 approval_request_pkey인 오류만이다.
 * 다른 제약의 23505와 그 밖 오류는 충돌로 보지 않는다(다른 오류를 숨기지 않는다). 메모리 저장소도 같은 모양으로 던진다
 */
const isApprovalIdConflict = (e: unknown): boolean => pgField(e, 'code') === '23505' && pgField(e, 'constraint') === 'approval_request_pkey';

/** 요청 값·종류·역할·증빙을 차례대로 확인하고 승인 종류를 돌려준다(앞선 확인의 오류가 먼저 나간다) */
function assertRequestable(input: LifecycleRequestInput, actor: OpsActor, options: LifecycleRequestOptions): LifecycleKind {
  if (options.approvalId !== undefined && !LOWER_UUID.test(options.approvalId)) throw new Error('승인 ID는 소문자 UUID여야 한다');
  if (!isLifecycleKind(input.kind)) throw new ApprovalLifecycleProblem('approval-kind-not-allowed', 422, '이 경로로 만들 수 없는 승인 종류입니다');
  const kind = input.kind as LifecycleKind;
  if (input.relatedOrderIds !== undefined && kind !== 'DISCRETIONARY_WAIVER') throw new ApprovalLifecycleProblem('invalid-body', 400, '여러 주문은 재량 면제에만 쓸 수 있습니다');
  if (!canRequestKind(kind, actor.role, options.origin)) throw new ApprovalLifecycleProblem('approval-role-required', 403, '이 종류를 요청할 역할이 아닙니다');
  if (kind === 'MINOR_CONTRACT_CANCEL' && !isEvidenceChecked(input.evidenceChecked)) throw new ApprovalLifecycleProblem('approval-evidence-required', 422, '증빙 확인 사실이 필요합니다');
  return kind;
}

/** 같은 멱등 키로 다시 온 요청이 처음 요청과 같은 내용인가 */
const isSameRequest = (r: ApprovalLifecycleRecord, input: LifecycleRequestInput): boolean =>
  r.kind === input.kind &&
  r.targetRef === input.targetRef &&
  r.amount === input.amount &&
  r.reasonCode === input.reasonCode &&
  r.reasonText === input.reasonText &&
  r.evidenceChecked === (input.evidenceChecked ?? null) &&
  JSON.stringify(r.relatedOrderIds) === JSON.stringify([...new Set(input.relatedOrderIds ?? [])]);

/** 기한은 대상이 준 기한, 없으면 5영업일 [가정]. 양도 회수는 입장 시작 전까지로 앞당긴다 */
function dueMsOf(kind: LifecycleKind, basis: ApprovalTargetBasis, nowMs: number): number {
  const dueMs = basis.dueAtMs ?? addBusinessDaysKst(nowMs, 5);
  return kind === 'TRANSFER_RECLAIM' && basis.entryStartsAtMs !== undefined ? Math.min(dueMs, basis.entryStartsAtMs) : dueMs;
}

export class ApprovalLifecycle {
  constructor(private d: ApprovalLifecycleDeps) {}

  /** 시작 조립이 서비스 어댑터를 늦게 꽂는다(IR-01). 이미 꽂힌 값은 덮지 않는다. */
  configure(ports: Partial<Pick<ApprovalLifecycleDeps, 'targets' | 'executors' | 'notifier' | 'alerts' | 'failureCases' | 'reclaimNotices' | 'log'>>): void {
    this.d = { ...this.d, ...ports };
  }

  get #reclaim(): ReclaimAppeals | undefined {
    const { store, clock, audit, log, reclaimNotices: sender, reclaimCases: cases } = this.d;
    return sender && new ReclaimAppeals({ store, sender, clock, ...(cases ? { cases } : {}), ...(audit ? { audit } : {}), ...(log ? { log } : {}) });
  }

  /** core-svc가 넘긴 양도 회수 소명(ADR-0623) */
  async receiveReclaimAppeal(approvalId: string, i: { appealId: string; accountId: string; submittedAt: string }): Promise<ReclaimAppealReceipt> {
    return this.#reclaim ? this.#reclaim.receive(approvalId, i) : unavailable();
  }

  /** 양도 회수의 새 상태를 받은 사람에게 알린다. 다른 종류는 아무것도 하지 않는다 */
  async #tellHolder(r: Pick<ApprovalLifecycleRecord, 'kind' | 'approvalId'>): Promise<void> {
    if (r.kind === 'TRANSFER_RECLAIM') await this.#reclaim?.sync(r.approvalId);
  }

  /**
   * 사람이 화면에서 만드는 요청. 같은 계정이 같은 멱등 키로 다시 보내면 처음 만든 업무를 주고, 내용이 다르면 422다.
   * 처음 답을 듣지 못한 화면이 다시 보내도 환불 업무가 둘 생기지 않게 한다
   */
  async requestOnce(input: LifecycleRequestInput, actor: OpsActor, idempotencyKey: string): Promise<ApprovalLifecycleView> {
    return guard(async () => {
      const kind = assertRequestable(input, actor, {});
      if (!REQUEST_REASON_CODES[kind].includes(input.reasonCode)) throw new ApprovalLifecycleProblem('invalid-body', 400, '요청 본문이 올바르지 않습니다');
      const approvalId = keyedApprovalId('approval-request', actor.accountId, idempotencyKey);
      const earlier = await this.find(approvalId);
      if (earlier) return this.#replayed(earlier, input, actor);
      try {
        return await this.request(input, actor, { approvalId });
      } catch (e) {
        // 같은 키의 두 요청이 겨뤘다. 이긴 쪽이 만든 업무로 답한다
        const winner = e instanceof ProblemError && e.slug === 'approval-conflict' ? await this.find(approvalId) : undefined;
        if (!winner) throw e;
        return this.#replayed(winner, input, actor);
      }
    });
  }

  #replayed(r: ApprovalLifecycleRecord, input: LifecycleRequestInput, actor: OpsActor): ApprovalLifecycleView {
    if (!isSameRequest(r, input)) throw new ApprovalLifecycleProblem('idempotency-key-reused', 422, '같은 멱등 키를 다른 요청에 썼습니다');
    return lifecycleView(r, actor);
  }

  /**
   * 금액을 요청할 때 남은 환급액과 견준다. 실행도 같은 값을 다시 보지만(purchase-svc), 그때 틀리면 승인까지 마친 업무가 실패한다.
   * 대상 포트가 남은 환급액을 주지 않으면 견주지 않는다
   */
  async #assertAmount(kind: LifecycleKind, amount: number, basis: ApprovalTargetBasis, otherOrderIds: readonly string[]): Promise<void> {
    if (kind === 'TRANSFER_RECLAIM' || basis.refundableAmount === undefined) return;
    let refundable = basis.refundableAmount;
    for (const orderId of otherOrderIds) {
      const other = await this.d.targets!.basis(kind, orderId);
      if (!other) throw notFound();
      refundable += other.refundableAmount ?? 0;
    }
    if (refundable <= 0) throw new ApprovalLifecycleProblem('case-nothing-to-refund', 409, '환급할 남은 금액이 없습니다');
    const isWithin = kind === 'DISCRETIONARY_WAIVER' ? amount > 0 && amount <= refundable : amount === refundable;
    if (!isWithin) throw new ApprovalLifecycleProblem('approval-refund-amount-mismatch', 422, '승인 금액과 환급 금액이 다릅니다');
  }

  /**
   * 승인 업무를 만든다. options.approvalId가 있으면 그 ID로 저장하고, 같은 ID가 이미 저장돼 있으면(23505·approval_request_pkey)
   * 409 approval-conflict다(ADR-0423 결정 1). options.origin CASE_ACTION은 건 처리 행동의 요청 역할 규칙을 쓴다(결정 4)
   */
  async request(input: LifecycleRequestInput, actor: OpsActor, options: LifecycleRequestOptions = {}): Promise<ApprovalLifecycleView> {
    return guard(async () => {
      this.d.store.resetForClock?.(this.d.clock.now());
      const kind = assertRequestable(input, actor, options);
      const basis = this.d.targets ? await this.d.targets.basis(kind, input.targetRef, input.relatedOrderIds) : await unavailable();
      if (!basis) throw notFound();
      const nowMs = this.d.clock.now();
      const now = new Date(nowMs);
      const relatedOrderIds = [...new Set(input.relatedOrderIds ?? [])];
      const orderIds = new Set([input.targetRef, ...relatedOrderIds]);
      const orderCount = orderIds.size;
      await this.#assertAmount(kind, input.amount, basis, [...orderIds].filter((id) => id !== input.targetRef));
      // 결제자가 그대로 가진 표는 되돌릴 것이 없다. 만들어 두면 하루 뒤 승인할 때에야 실패한다
      if (kind === 'TRANSFER_RECLAIM' && basis.targetAccountId !== null && basis.targetAccountId === basis.expectedHolderAccountId) throw new ApprovalLifecycleProblem('reclaim-not-transferred', 409, '양도로 보유자가 바뀐 표가 아닙니다');
      const requiredApprovals = kind === 'DISCRETIONARY_WAIVER' ? await this.#waiverApprovals(input.amount, orderCount, basis.targetAccountId, nowMs) : 2;
      const approverRoles = approverRolesOf(kind, requiredApprovals);
      const record: ApprovalLifecycleRecord = {
        approvalId: options.approvalId ?? uuidv7(this.d.clock),
        kind,
        targetRef: input.targetRef,
        relatedOrderIds,
        amount: input.amount,
        reasonCode: input.reasonCode,
        reasonText: input.reasonText,
        evidenceChecked: input.evidenceChecked ?? null,
        targetAccountId: basis.targetAccountId,
        expectedHolderAccountId: basis.expectedHolderAccountId ?? null,
        approverId: null,
        requesterId: actor.accountId,
        requesterRole: actor.role,
        approverRoles,
        approvals: [],
        requiredApprovals,
        status: 'PENDING_APPROVAL',
        closeReason: null,
        dueAt: new Date(dueMsOf(kind, basis, nowMs)),
        // 양도 회수는 소명 기한(1일) 전에 승인할 수 없다(reclaim-appeal-window)
        appealNotBefore: kind === 'TRANSFER_RECLAIM' ? new Date(nowMs + 86_400_000) : null,
        entryStartsAt: basis.entryStartsAtMs !== undefined ? new Date(basis.entryStartsAtMs) : null,
        escalatedAt: null,
        createdAt: now,
        updatedAt: now,
        version: 1,
        ...(kind === 'TRANSFER_RECLAIM' && basis.eventId ? { reclaim: { eventId: basis.eventId, seatLabel: basis.seatLabel ?? null, state: 'NONE' as const, appealId: null, appealSubmittedAt: null } } : {}),
      };
      try {
        await this.d.store.insert(record, auditRecord('APPROVAL_REQUESTED', record.approvalId, { kind, targetRef: record.targetRef, amount: record.amount, requiredApprovals, status: record.status }, nowMs));
      } catch (e) {
        if (isApprovalIdConflict(e)) throw new ApprovalLifecycleProblem('approval-conflict', 409, '다른 사람이 먼저 처리했습니다');
        throw e;
      }
      await this.#tellHolder(record);
      return lifecycleView((await this.d.store.find(record.approvalId)) ?? record, actor);
    });
  }

  /** 재량 면제는 금액이 30만원을 넘거나, 주문이 둘 이상이거나, 90일 안에 반려·철회·만료되지 않은 요청 이력이 있으면 요청자를 더해 3인 승인으로 올린다(남용을 막는 상한) */
  async #waiverApprovals(amount: number, orderCount: number, targetAccountId: string | null, nowMs: number): Promise<2 | 3> {
    const prior = targetAccountId ? await this.d.store.list({ kinds: ['DISCRETIONARY_WAIVER'], targetAccountId, limit: 1000 }) : [];
    const since = nowMs - WAIVER_HISTORY_MS;
    const hasRecentRequest = prior.some((r) => !['REJECTED', 'WITHDRAWN', 'EXPIRED'].includes(r.status) && r.createdAt.getTime() > since);
    return amount > WAIVER_THREE_PERSON_OVER_WON || orderCount >= 2 || hasRecentRequest ? 3 : 2;
  }

  async get(approvalId: string, actor: OpsActor): Promise<ApprovalLifecycleView> {
    this.d.store.resetForClock?.(this.d.clock.now());
    const r = await this.d.store.find(approvalId);
    if (!r || !canSeeLifecycle(r, actor)) throw notFound();
    const view = lifecycleView(r, actor);
    if (!view.reclaimAppeal || !this.#reclaim) return view;
    return { ...view, reclaimAppeal: await this.#reclaim.brief(approvalId, view.reclaimAppeal, actor) };
  }

  async find(approvalId: string): Promise<ApprovalLifecycleRecord | undefined> {
    this.d.store.resetForClock?.(this.d.clock.now());
    return this.d.store.find(approvalId);
  }

  async list(filter: { status?: readonly string[] | undefined; kind?: readonly string[] | undefined; awaitingMyApproval?: boolean | undefined; requestedByMe?: boolean | undefined; limit: number }, actor: OpsActor): Promise<{ items: ApprovalLifecycleView[]; nextCursor: null }> {
    this.d.store.resetForClock?.(this.d.clock.now());
    const kinds = filter.kind?.filter(isLifecycleKind);
    if (kinds?.length === 0) return { items: [], nextCursor: null };
    const rows = await this.d.store.list({
      ...(filter.status ? { status: filter.status } : filter.awaitingMyApproval ? { status: OPEN_STATUSES } : {}),
      ...(kinds ? { kinds } : {}),
      ...(filter.requestedByMe ? { requesterId: actor.accountId } : {}),
      visibleTo: actor,
      limit: filter.limit,
    });
    const views = rows.map((r) => lifecycleView(r, actor));
    return { items: filter.awaitingMyApproval ? views.filter((v) => v.canApprove) : views, nextCursor: null };
  }

  async approve(approvalId: string, actor: OpsActor, reauthToken: string | undefined, reason: string | undefined, ifMatch: string | undefined): Promise<ApprovalLifecycleView> {
    return guard(async () => {
      this.d.store.resetForClock?.(this.d.clock.now());
      const r = await this.d.store.find(approvalId);
      if (!r) throw notFound();
      this.#assertIfMatch(r, ifMatch);
      const nowMs = this.d.clock.now();
      if (r.status === 'EXPIRED') throw new ApprovalLifecycleProblem('approval-expired', 409, '기한이 지난 승인 업무입니다');
      if (r.status === 'PENDING_APPROVAL' || r.status === 'ESCALATED') {
        const changed = await this.#targetChanged(r, nowMs);
        if (changed) {
          await this.#expire(r, 'TARGET_CHANGED', nowMs);
          throw new ApprovalLifecycleProblem('approval-target-changed', 409, '승인 대상이 바뀌었습니다');
        }
        if (nowMs >= r.dueAt.getTime()) {
          await this.#expire(r, 'DEADLINE_PASSED', nowMs);
          throw new ApprovalLifecycleProblem('approval-expired', 409, '기한이 지난 승인 업무입니다');
        }
        // 받은 사람에게 예고가 닿기 전에는 소명 기한이 흐르지 않는다(ADR-0623)
        if (this.#reclaim && r.reclaim && r.reclaim.state !== 'OPEN') throw new ApprovalLifecycleProblem('reclaim-appeal-window', 409, '소명 기한 전에는 승인할 수 없습니다');
        if (r.kind === 'TRANSFER_RECLAIM' && r.appealNotBefore && nowMs < r.appealNotBefore.getTime()) throw new ApprovalLifecycleProblem('reclaim-appeal-window', 409, '소명 기한 전에는 승인할 수 없습니다');
      } else if (r.status !== 'FAILED') {
        throw new ApprovalLifecycleProblem('approval-not-pending', 409, '승인 대기 중인 업무가 아닙니다');
      }
      if (r.requesterId === actor.accountId) {
        await this.#denied(r, actor, 'SELF', nowMs);
        throw new ApprovalLifecycleProblem('approval-self-not-allowed', 403, '요청자는 승인할 수 없습니다');
      }
      if (!r.approverRoles.includes(actor.role)) {
        await this.#denied(r, actor, 'ROLE', nowMs);
        throw new ApprovalLifecycleProblem('approval-role-required', 403, '승인 역할이 아닙니다');
      }
      const verified = await this.d.reauth.verify(reauthToken, { sessionId: actor.sessionId, act: 'APPROVAL' });
      if (verified.accountId !== actor.accountId) throw new ApprovalLifecycleProblem('reauth-required', 403, '다시 인증해 주세요');
      if (r.status === 'FAILED') return this.#execute({ ...r, status: 'EXECUTING', updatedAt: new Date(nowMs), version: r.version + 1 }, actor, nowMs);
      if (r.approvals.some((v) => v.approverId === actor.accountId)) throw new ApprovalLifecycleProblem('approval-vote-duplicate', 409, '이미 표를 냈습니다');
      const voted: ApprovalLifecycleRecord = {
        ...r,
        approvals: [...r.approvals, { approverId: actor.accountId, role: actor.role, votedAt: new Date(nowMs), reason: reason?.trim() || null }],
        updatedAt: new Date(nowMs),
        version: r.version + 1,
      };
      if (voted.approvals.length < r.approverRoles.length) {
        const pending: ApprovalLifecycleRecord = { ...voted, status: 'PENDING_APPROVAL' };
        if (!(await this.#save(pending, 'APPROVAL_APPROVED', { kind: r.kind, targetRef: r.targetRef, approvals: pending.approvals.map((v) => v.approverId), status: pending.status }, nowMs))) throw new ApprovalLifecycleProblem('approval-conflict', 409, '다른 사람이 먼저 처리했습니다');
        return lifecycleView(pending, actor);
      }
      // 마지막 표는 실행 상태와 함께 한 번만 저장하되, 승인 감사도 같은 트랜잭션에 남긴다(IR-07).
      return this.#execute({ ...voted, status: 'EXECUTING' }, actor, nowMs, auditRecord('APPROVAL_APPROVED', r.approvalId, { kind: r.kind, targetRef: r.targetRef, approvals: voted.approvals.map((v) => v.approverId), status: 'EXECUTING' }, nowMs));
    });
  }

  async reject(approvalId: string, actor: OpsActor, reason: string, ifMatch: string | undefined): Promise<ApprovalLifecycleView> {
    return guard(async () => {
      this.d.store.resetForClock?.(this.d.clock.now());
      const r = await this.d.store.find(approvalId);
      if (!r) throw notFound();
      this.#assertIfMatch(r, ifMatch);
      if (!open(r)) throw new ApprovalLifecycleProblem('approval-not-pending', 409, '승인 대기 중인 업무가 아닙니다');
      if (r.requesterId === actor.accountId) {
        await this.#denied(r, actor, 'SELF', this.d.clock.now());
        throw new ApprovalLifecycleProblem('approval-self-not-allowed', 403, '요청자는 반려할 수 없습니다');
      }
      if (!r.approverRoles.includes(actor.role)) {
        await this.#denied(r, actor, 'ROLE', this.d.clock.now());
        throw new ApprovalLifecycleProblem('approval-role-required', 403, '승인 역할이 아닙니다');
      }
      const nowMs = this.d.clock.now();
      const next: ApprovalLifecycleRecord = { ...r, status: 'REJECTED', closeReason: reason.trim(), approverId: actor.accountId, updatedAt: new Date(nowMs), version: r.version + 1 };
      await this.#save(next, 'APPROVAL_REJECTED', { kind: r.kind, targetRef: r.targetRef, reason: next.closeReason, approverId: actor.accountId, status: next.status }, nowMs);
      await this.#tellHolder(r);
      return lifecycleView(next, actor);
    });
  }

  async withdraw(approvalId: string, actor: OpsActor, reason: string, ifMatch: string | undefined): Promise<ApprovalLifecycleView> {
    return guard(async () => {
      this.d.store.resetForClock?.(this.d.clock.now());
      const r = await this.d.store.find(approvalId);
      if (!r) throw notFound();
      this.#assertIfMatch(r, ifMatch);
      if (r.requesterId !== actor.accountId) throw new ApprovalLifecycleProblem('approval-self-not-allowed', 403, '요청자만 철회할 수 있습니다');
      if (r.status === 'WITHDRAWN' || r.status === 'EXPIRED') return lifecycleView(r, actor);
      if (!open(r)) throw new ApprovalLifecycleProblem('approval-not-pending', 409, '승인 대기 중인 업무가 아닙니다');
      const nowMs = this.d.clock.now();
      const next: ApprovalLifecycleRecord = { ...r, status: 'WITHDRAWN', closeReason: reason.trim(), updatedAt: new Date(nowMs), version: r.version + 1 };
      await this.#save(next, 'APPROVAL_WITHDRAWN', { kind: r.kind, targetRef: r.targetRef, reason: next.closeReason, status: next.status }, nowMs);
      await this.#notify(r, 'WITHDRAWN');
      await this.#tellHolder(r);
      return lifecycleView(next, actor);
    });
  }

  /** 5분 작업·시험이 같은 함수를 부른다. 만료·상위 알림·고착 실행 복구와 지급 묶음 15시 만료를 함께 센다. */
  async tick(): Promise<{ escalated: number; expired: number; failed: number }> {
    if (this.d.store.withTickLease) return (await this.d.store.withTickLease(() => this.#tickInner())) ?? { escalated: 0, expired: 0, failed: 0 };
    return this.#tickInner();
  }

  async #tickInner(): Promise<{ escalated: number; expired: number; failed: number }> {
    const nowMs = this.d.clock.now();
    this.d.store.resetForClock?.(nowMs);
    const tally = { escalated: 0, expired: 0, failed: 0 };
    const rows = await this.d.store.list({ status: ['PENDING_APPROVAL', 'ESCALATED', 'EXECUTING'], limit: 10_000 });
    for (const r of rows) {
      const outcome = await this.#tickOne(r, nowMs);
      if (outcome) tally[outcome] += 1;
    }
    if (this.d.payoutExpiry) {
      try {
        const out = await this.d.payoutExpiry.expireDue(nowMs, { ...(this.d.notifier ? { notifier: this.d.notifier } : {}), ...(this.d.alerts ? { alerts: this.d.alerts } : {}) });
        tally.expired += out.expired;
        tally.failed += out.failed;
      } catch {
        // 지급 만료 작업 실패는 승인 수명주기 tick을 멈추지 않는다. 실패 수로 세어 approval-tick-failed 로그에 남긴다
        tally.failed += 1;
      }
    }
    await this.#syncEscalationAlerts();
    tally.failed += (await this.#reclaim?.sweep()) ?? 0;
    return tally;
  }

  /**
   * 업무 하나를 본다: 고착 실행 복구 → 표가 다 찬 업무 실행 → 대상 바뀜·기한 만료 → 1영업일 상위 알림.
   * 셀 일이 있었으면 그 칸 이름, 없으면 undefined. 실행 실패만 잡아 세고 만료·상위 알림의 저장 오류는 바퀴 밖으로 나간다
   */
  async #tickOne(r: ApprovalLifecycleRecord, nowMs: number): Promise<'escalated' | 'expired' | 'failed' | undefined> {
    if (r.status === 'EXECUTING') {
      try {
        await this.#runExecution(r, systemActorOf(r), nowMs);
        return undefined;
      } catch {
        return 'failed';
      }
    }
    if (!open(r)) return undefined;
    if (r.approvals.length >= r.approverRoles.length) {
      try {
        await this.#execute({ ...r, status: 'EXECUTING', updatedAt: new Date(nowMs), version: r.version + 1 }, systemActorOf(r), nowMs);
        return undefined;
      } catch {
        return 'failed';
      }
    }
    if (await this.#targetChanged(r, nowMs)) return (await this.#expire(r, 'TARGET_CHANGED', nowMs)) ? 'expired' : undefined;
    if (nowMs >= r.dueAt.getTime()) return (await this.#expire(r, 'DEADLINE_PASSED', nowMs)) ? 'expired' : undefined;
    const escalationDue = r.status === 'PENDING_APPROVAL' && r.escalatedAt === null && nowMs >= addBusinessDaysKst(r.createdAt.getTime(), 1);
    return escalationDue && (await this.#escalate(r, nowMs)) ? 'escalated' : undefined;
  }

  /** 상위 알림으로 바꾸고 경보를 연다. 다른 쪽이 먼저 바꿨으면 거짓이다 */
  async #escalate(r: ApprovalLifecycleRecord, nowMs: number): Promise<boolean> {
    const next: ApprovalLifecycleRecord = { ...r, status: 'ESCALATED', escalatedAt: new Date(nowMs), updatedAt: new Date(nowMs), version: r.version + 1 };
    if (!(await this.#save(next, 'APPROVAL_ESCALATED', { kind: r.kind, targetRef: r.targetRef, status: next.status }, nowMs))) return false;
    try {
      await this.d.alerts?.open(escalationAlertOf(r));
    } catch {
      // 경보 실패는 승인 상태를 되돌리지 않는다
    }
    return true;
  }

  /** 바퀴 끝에 상위 알림 시각이 있고 아직 승인을 기다리는 업무의 목록으로 경보를 맞춘다. 읽지 못하면 부르지 않는다 */
  async #syncEscalationAlerts(): Promise<void> {
    if (!this.d.alerts?.sync) return;
    try {
      const waiting = await this.d.store.list({ status: ['PENDING_APPROVAL', 'ESCALATED'], limit: 10_000 });
      const wanted = waiting.filter((r) => r.escalatedAt !== null).map(escalationAlertOf);
      await this.d.alerts.sync('APPROVAL_ESCALATED', wanted);
    } catch {
      // 경보를 맞추지 못하면 다음 바퀴가 다시 한다(상태·감사는 이미 저장됐다)
    }
  }

  /** 실행 상태(EXECUTING)를 이미 저장한 레코드를 실제로 실행한다. 실패·SKIPPED는 FAILED로 남긴다. */
  async #execute(r: ApprovalLifecycleRecord, actor: OpsActor, nowMs: number, extraAudit?: AuditRecord): Promise<ApprovalLifecycleView> {
    if (this.d.executors) {
      const executingAudit = auditRecord('APPROVAL_EXECUTING', r.approvalId, { kind: r.kind, targetRef: r.targetRef, status: r.status }, nowMs);
      if (!(await this.d.store.save(r, extraAudit ? [extraAudit, executingAudit] : executingAudit))) throw new ApprovalLifecycleProblem('approval-conflict', 409, '다른 사람이 먼저 처리했습니다');
    } else {
      await unavailable();
    }
    return this.#runExecution(r, actor, nowMs);
  }

  async #runExecution(executing: ApprovalLifecycleRecord, actor: OpsActor, nowMs: number): Promise<ApprovalLifecycleView> {
    const executors = this.d.executors;
    if (!executors) {
      await unavailable();
      throw new Error('unreachable');
    }
    let outcome: string;
    try {
      if (executing.kind === 'TRANSFER_RECLAIM') {
        const r = await executors.reclaim({ approvalId: executing.approvalId, targetRef: executing.targetRef, targetAccountId: executing.targetAccountId, expectedHolderAccountId: executing.expectedHolderAccountId, deadlineMs: executing.dueAt.getTime() });
        outcome = r.result;
      } else {
        const r = await executors.refund({ approvalId: executing.approvalId, kind: executing.kind, targetRef: executing.targetRef, ...(executing.relatedOrderIds.length > 0 ? { orderIds: [executing.targetRef, ...executing.relatedOrderIds] } : {}), targetAccountId: executing.targetAccountId, amount: executing.amount, reasonText: executing.reasonText });
        outcome = r.status;
      }
    } catch (e) {
      const failed: ApprovalLifecycleRecord = { ...executing, status: 'FAILED', closeReason: e instanceof Error ? e.message.slice(0, 500) : 'execute-failed', updatedAt: new Date(nowMs) };
      await this.#save(failed, 'APPROVAL_FAILED', { kind: executing.kind, targetRef: executing.targetRef, status: failed.status }, nowMs);
      try {
        await this.d.failureCases?.failed({ approvalId: executing.approvalId, kind: executing.kind, dueAtMs: executing.dueAt.getTime() });
      } catch {
        // 건 열기 실패는 원래 오류를 바꾸지 않는다
      }
      throw new ProblemError({ type: 'approval-execution-failed', status: 502, title: '승인 업무 실행에 실패했습니다' });
    }
    if (executing.kind === 'TRANSFER_RECLAIM' ? outcome !== 'RECLAIMED' : !['REFUNDED', 'REFUND_PENDING', 'REQUESTED'].includes(outcome)) {
      const failed: ApprovalLifecycleRecord = { ...executing, status: 'FAILED', closeReason: outcome, updatedAt: new Date(nowMs) };
      await this.#save(failed, 'APPROVAL_FAILED', { kind: executing.kind, targetRef: executing.targetRef, status: failed.status, outcome }, nowMs);
      try {
        await this.d.failureCases?.failed({ approvalId: executing.approvalId, kind: executing.kind, dueAtMs: executing.dueAt.getTime() });
      } catch {
        // 건 열기 실패는 FAILED를 되돌리지 않는다
      }
      await this.#tellHolder(executing);
      return lifecycleView(failed, actor);
    }
    const doneMs = this.d.clock.now();
    const done: ApprovalLifecycleRecord = { ...executing, status: 'DONE', updatedAt: new Date(doneMs), version: executing.version + 1 };
    await this.#save(done, 'APPROVAL_DONE', { kind: executing.kind, targetRef: executing.targetRef, status: done.status }, doneMs);
    try {
      await this.d.failureCases?.succeeded(executing.approvalId);
    } catch {
      // 닫기 실패는 승인 성공을 바꾸지 않는다
    }
    await this.#tellHolder(executing);
    return lifecycleView(done, actor);
  }

  /**
   * FLAGGED 처리 행동의 승인 근거(IR-11·IR-30). 대상이 취소 ID면 purchase basis가 주문 ID로 풀어 준다.
   * 근거가 없으면 undefined(404)이고, 남은 환급액이 없으면 0이다(0원 승인을 만들지 않는 것은 부르는 쪽이 본다)
   */
  async refundBasis(targetRef: string): Promise<ApprovalRefundBasis | undefined> {
    const b = await this.d.targets?.basis('SYSTEM_FAULT_REFUND', targetRef);
    if (!b) return undefined;
    return {
      orderId: b.orderId ?? targetRef,
      refundableAmount: typeof b.refundableAmount === 'number' ? b.refundableAmount : 0,
      entryRecorded: b.entryRecorded === true,
      ...(b.issueGeneration !== undefined ? { issueGeneration: b.issueGeneration } : {}),
      ...(b.eventId !== undefined ? { eventId: b.eventId } : {}),
      ...(b.ticketIds !== undefined ? { ticketIds: b.ticketIds } : {}),
      ...(b.cancellationState !== undefined ? { cancellationState: b.cancellationState } : {}),
    };
  }

  /** 승인 업무의 남은 환급액을 대상 포트에서 읽는다(IR-11). 없으면 0 */
  async refundableAmount(targetRef: string): Promise<number> {
    return (await this.refundBasis(targetRef))?.refundableAmount ?? 0;
  }

  /** FLAGGED 취소 무효(IR-30). 실행기가 없으면 503 */
  async voidOrder(orderId: string, reason: string, o: { issueGeneration?: number; eventId?: string; ticketIds?: readonly string[] } = {}): Promise<{ voided: number; alreadyEntered: number }> {
    if (!this.d.executors?.voidOrder) await unavailable();
    return this.d.executors!.voidOrder!({
      orderId,
      reason,
      ...(o.issueGeneration !== undefined ? { issueGeneration: o.issueGeneration } : {}),
      ...(o.eventId !== undefined ? { eventId: o.eventId } : {}),
      ...(o.ticketIds !== undefined ? { ticketIds: o.ticketIds } : {}),
    });
  }

  /** FLAGGED 취소 무효 뒤 purchase의 기존 취소 행을 VOIDED로 끝낸다(IR-30). 포트가 없으면 503, 바꾼 행이 없으면 false */
  async voidCancellation(cancellationId: string): Promise<boolean> {
    if (!this.d.targets?.voidCancellation) await unavailable();
    return this.d.targets!.voidCancellation!(cancellationId);
  }

  async #targetChanged(r: ApprovalLifecycleRecord, nowMs: number): Promise<boolean> {
    if (r.kind === 'TRANSFER_RECLAIM' && r.entryStartsAt && nowMs >= r.entryStartsAt.getTime()) return true;
    if (!this.d.targets) return false;
    try {
      return (await this.d.targets.changed(r.kind, r.targetRef, nowMs)) === 'TARGET_CHANGED';
    } catch {
      return false;
    }
  }

  async #expire(r: ApprovalLifecycleRecord, closeReason: 'DEADLINE_PASSED' | 'TARGET_CHANGED', nowMs: number): Promise<boolean> {
    const next: ApprovalLifecycleRecord = { ...r, status: 'EXPIRED', closeReason, updatedAt: new Date(nowMs), version: r.version + 1 };
    if (!(await this.#save(next, 'APPROVAL_EXPIRED', { kind: r.kind, targetRef: r.targetRef, closeReason, status: next.status }, nowMs))) return false;
    await this.#notify(r, 'EXPIRED');
    await this.#tellHolder(r);
    return true;
  }

  async #notify(r: ApprovalLifecycleRecord, event: 'EXPIRED' | 'WITHDRAWN'): Promise<void> {
    if (!this.d.notifier) return;
    const recipients: ({ kind: 'ACCOUNT'; accountId: string } | { kind: 'ROLE'; role: 'cs_lead' | 'commander' })[] = [{ kind: 'ACCOUNT', accountId: r.requesterId }];
    for (const role of r.approverRoles) recipients.push({ kind: 'ROLE', role: role === 'commander' ? 'commander' : 'cs_lead' });
    for (const recipient of recipients) {
      try {
        await this.d.notifier.send({ approvalId: r.approvalId, event, recipient });
      } catch {
        // 알림 한 건 실패가 나머지를 막지 않는다
      }
    }
  }

  async #denied(r: ApprovalLifecycleRecord, actor: OpsActor, reason: 'SELF' | 'ROLE', nowMs: number): Promise<void> {
    try {
      await this.d.audit?.append(auditRecord('APPROVAL_DENIED', r.approvalId, { kind: r.kind, targetRef: r.targetRef, reason, actorRef: actor.accountId, status: r.status }, nowMs));
    } catch {
      // 감사 실패가 403을 바꾸지 않는다
    }
  }

  #assertIfMatch(r: ApprovalLifecycleRecord, ifMatch: string | undefined): void {
    if (ifMatch === undefined) throw new ApprovalLifecycleProblem('precondition-required', 428, 'If-Match가 필요합니다');
    const raw = ifMatch.replace(/^W\//, '').replaceAll('"', '').trim();
    if (raw !== String(r.version)) throw new ApprovalLifecycleProblem('precondition-failed', 412, '다른 사람이 먼저 바꿨습니다');
  }

  async #save(r: ApprovalLifecycleRecord, recordType: string, payload: Record<string, unknown>, nowMs: number): Promise<boolean> {
    return this.d.store.save(r, auditRecord(recordType, r.approvalId, payload, nowMs));
  }
}

/** 증빙 확인 값의 꼴: 전화 확인이거나 DOCUMENT:<증빙 종류>다(빈 종류는 인정하지 않는다) */
function isEvidenceChecked(value: string | undefined): boolean {
  return value === 'PHONE_VERIFICATION' || (typeof value === 'string' && value.startsWith('DOCUMENT:') && value.length > 'DOCUMENT:'.length);
}
