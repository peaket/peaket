// F-04-13 FRAUD_ACTION 승인·실행·이의·닫기 응용 서비스(동결 로컬, LCH-270·LCH-280).
// 정본: docs/features/forensic-replay.md §6.7.4~§6.7.8, docs/features/transfer-refund.md §7.4.
import { randomUUID } from 'node:crypto';
import {
  allPriorityGrants,
  holderCopyOf,
  holderOutcomesOf,
  lastActionResultRows,
  lastActionTargets,
  payerActionResult,
  payerCopyOf,
  payerPriorityPurchases,
  type ActionCopyInput,
} from './action-copies.js';
import { parseIfMatch } from '../../admin-accounts/index.js';
import type { ApprovalReauthVerifier } from '../../payouts/index.js';
import {
  ACTION_APPROVAL_BUSINESS_DAYS,
  CANCEL_NOTICE_LEADS_MS,
  cancelDeadlineAlertsOf,
  UNDECIDED_CASE_STATUSES,
  RESTRICTION_MAX_MS,
  actionRequestDecision,
  approvalDecisionCheck,
  clearanceCase,
  closeActionedCaseIfDue,
  decideObjections,
  receiveAppeal,
  receiveObjection,
  objectionWindowEndMs,
  type FraudAction,
  type FraudApprovalStatus,
  type FraudCancelTarget,
  type FraudTicketRef,
} from '../domain/fraud-action.js';
import type { FraudCaseEventRecord, FraudCaseRecord, FraudClusterMemberRecord, FraudSnapshotRecord } from '../domain/investigation.js';
import { bareProblem, asBareProblem } from './bare-problem.js';
import { appealNoticeOf, requestedHolders, undeliveredAppealNotices, unaskedTargets, undeliveredTargets } from '../domain/appeal-notice.js';
import { allItems, SWEEP_PAGE } from './list-pages.js';
import { addBusinessDays, weekendOnlyCalendar, type ApprovalFailureCases, type BusinessCalendar } from '../../cases/index.js';
import { FRAUD_RESTRICTION_REASON_CODE, FraudApprovalConflictError, FraudCaseConflictError } from '../domain/ports.js';
import type {
  FraudAlerts,
  AccountRestrictionCopy,
  CaseAuditRecord,
  FraudAppealAccounts,
  FraudAppealCopies,
  FraudApprovalRecord,
  FraudApprovalStore,
  FraudApproverDirectory,
  FraudApproverIdentity,
  FraudBookingRestrictionView,
  FraudCancellations,
  FraudCaseNotifier,
  FraudIdentityHold,
  FraudLabels,
  FraudRestrictionCopies,
  FraudRestrictionRows,
  FraudRestrictionState,
  FraudTicketDirectory,
  IdempotentWrite,
  InvestigationAccessLog,
  InvestigationStore,
  RestrictionExecutionSignals,
  RestrictionRowOfApproval,
  TransferLocks,
} from '../domain/ports.js';
import type { SaleScheduleSource } from '../../readiness/index.js';
import type { AppealResults } from './appeal-results.js';
import type { RestrictionDispatch, RestrictionDispatchTally } from './restriction-dispatch.js';
import type { AbuseRestrictions } from './abuse-restrictions.js';

export interface FraudActionActor {
  readonly accountId: string;
  readonly sessionId?: string;
  readonly role: string;
}

export interface FraudActionsDeps {
  readonly store: InvestigationStore;
  readonly approvals: FraudApprovalStore;
  readonly schedule: SaleScheduleSource;
  readonly tickets?: FraudTicketDirectory;
  readonly cancellations?: FraudCancellations;
  readonly restrictions?: {
    readonly identity: FraudIdentityHold;
    readonly queue: FraudRestrictionCopies;
    readonly purchase: FraudRestrictionCopies;
    /** F-04-15 예매 제한의 화면용 사본(core-svc `sup:rst`). 없으면 보내지 않는다. 실패해도 실행은 끝난다 */
    readonly view?: FraudBookingRestrictionView;
    activeForCase(caseId: string): Promise<readonly { accountId: string; caseId?: string; restrictionId: string; untilMs: number; version: number; reasonCode?: string; startsAtMs?: number; endsAtMs?: number; appealDueAtMs?: number }[]>;
  };
  readonly restrictionRows?: FraudRestrictionRows;
  /**
   * 예매 제한 보낼 사본(ops 0057, ADR-0415). 있으면 queue·purchase 사본을 직접 부르지 않고, restrictionRows가 제한 행과 같은 트랜잭션에 넣은 사본을
   * 바로 한 번 보내 보며 못 보낸 것은 작업 워커가 다시 보낸다. 없으면(메모리 조립) 지금처럼 직접 부른다
   */
  readonly restrictionDispatch?: Pick<RestrictionDispatch, 'run' | 'sendAccount' | 'rearm' | 'applied'>;
  /** 소명 ID → 계정 링크(ops 0058). 소명 CS 건의 SetAccountHold(kind APPEAL)가 그 계정을 싣는다. 없으면 적지 않는다 */
  readonly appealAccounts?: FraudAppealAccounts;
  /** 결정을 팬의 소명 기록에 돌려준다(ADR-0625). core-svc 연결이 없으면 없다 */
  readonly appealResults?: Pick<AppealResults, 'run'>;
  readonly locks: TransferLocks;
  readonly labels: FraudLabels;
  readonly notifier: FraudCaseNotifier;
  /** 취소 마감 경보(control-tower §9.2). 없으면 띄우지 않는다 */
  readonly alerts?: Pick<FraudAlerts, 'syncCancelDeadlines'>;
  readonly copies?: FraudAppealCopies;
  readonly priority?: { run(i: { caseId: string; accountId: string; eventId: string; cancelledTicketIds: readonly string[]; cancelledTicketId?: string; decision: 'ACCEPTED' | 'REJECTED'; actedBy: string }): Promise<{ decision: 'ACCEPTED' | 'REJECTED'; grants: readonly Record<string, unknown>[] }> };
  readonly evidence?: { autoCreate(i: { caseId: string; actorId: string | null }): Promise<void> };
  readonly compensation?: { open(i: { caseId: string; eventId: string; accountId: string; ticketId: string; reason: 'NO_SEAT' | 'ENTRY_STARTED'; actorId: string }): Promise<{ caseId: string }> };
  readonly approverIdentity?: FraudApproverIdentity;
  readonly approverDirectory?: FraudApproverDirectory;
  readonly reauth?: ApprovalReauthVerifier;
  readonly calendar?: BusinessCalendar;
  /**
   * 승인 업무 실행 실패 건(CS 처리함 APPROVAL_EXECUTION_FAILED, ADR-0364 결정 6, ADR-0422 결정 1). 이용 제한 걸기·풀기가 FAILED가 되면 열고
   * (category FRAUD_ACTION, 결과 기한 = 연 때 + 1영업일), Done이 되면 시스템이 닫는다. 없으면 열지 않는다
   */
  readonly failureCases?: Pick<ApprovalFailureCases, 'failed' | 'succeeded'>;
  /** 지표 ops_restriction_executions_total{kind,result}(ADR-0422 결정 1) */
  readonly executionSignals?: RestrictionExecutionSignals;
  /**
   * 사람 확인 남용 제한(BOOKING_RESTRICTION, ADR-0422 결정 4). 같은 마무리(settleRestrictionExecutions)가 그 승인도 끝내고,
   * 사유 ABUSE 제한의 소명(by-restriction)을 이쪽으로 넘긴다. 없으면 FRAUD 제한만 다룬다
   */
  readonly abuse?: Pick<AbuseRestrictions, 'waitingExecutions' | 'settleExecution' | 'abuseRestrictionOf' | 'receiveAppeal'>;
  readonly now: () => number;
  readonly audit?: { append(r: CaseAuditRecord): Promise<void> };
  /** 승인자의 사건 요약 열람과 자격 없는 승인·반려 시도의 접속기록(forensic-replay §6.4, internal-management-plan §4.2 OUT_OF_SCOPE) */
  readonly access?: InvestigationAccessLog;
}

const DAY = 86_400_000;
/** 예매 제한 승인의 처리 기한: 실행 시작 + 1영업일(transfer-refund §7.1 '예매 제한·해제는 1영업일', ADR-0422 결정 1) */
export const RESTRICTION_EXECUTION_BUSINESS_DAYS = 1;
/** 마무리 한 바퀴에 보는 기다리는 승인 수 50개 [가정](ADR-0422 결정 1) */
export const RESTRICTION_SETTLE_BATCH = 50;
/** 처리 기한을 넘겨 실행 실패가 된 승인의 close_reason(ADR-0422 결정 1) */
export const EXECUTION_DEADLINE = 'EXECUTION_DEADLINE';
const clone = <T>(v: T): T => structuredClone(v);

/** 계정 하나에 걸거나 푼 제한(제한 ID·판·끝 시각과 화면용 사본에 실을 행 값) */
interface AppliedRestriction {
  readonly restrictionId: string;
  readonly version: number;
  readonly untilMs: number;
  readonly state: FraudRestrictionState;
}

/** 이용 제한 실행 결과: done 두 곳 반영, waiting 작업 워커를 기다림, failed 곧바로 실행 실패 */
interface RestrictionExecution {
  readonly outcome: 'done' | 'waiting' | 'failed';
  readonly applied: ReadonlyMap<string, AppliedRestriction>;
}

/** 사건에 쓸 다음 모습과 새로 남길 기록 */
interface CaseChange {
  readonly next: FraudCaseRecord;
  readonly events: FraudCaseEventRecord[];
}

/** 조치가 끝난 사건의 모습과 커밋 뒤에 알릴 사람 */
interface ActionOutcome extends CaseChange {
  readonly label: 'BOT' | 'HUMAN' | null;
  readonly noticeAccounts: readonly string[];
}

/** 받은 사람에게 알릴 표 취소 결과 */
interface HolderNotice {
  readonly accountId: string;
  readonly ticketIds: string[];
  readonly result: 'CANCELED' | 'EXCLUDED';
}

/** 승인 판단: 요약을 본 시각과 뺄 대상을 뺀 실행 범위 */
interface ApprovalScope {
  readonly viewedAt: number | null;
  readonly excludedAccounts: ReadonlySet<string>;
  readonly excludedTickets: ReadonlySet<string>;
  readonly targetAccounts: readonly string[];
  readonly nowMs: number;
}

/** 집행 사본(queue·purchase) 하나의 값 */
type EnforcementCopy = Parameters<FraudRestrictionCopies['set']>[0];

const nextSeq = (c: Pick<FraudCaseRecord, 'events'>): number => (c.events.at(-1)?.seq ?? 0) + 1;
/** 사건 상태·판은 그대로 두고 기록 하나를 뒤에 붙인다 */
const withEvent = (o: CaseChange, event: FraudCaseEventRecord): CaseChange => ({ next: { ...o.next, events: [...o.next.events, event] }, events: [...o.events, event] });
const notifiedOfAction = (m: FraudClusterMemberRecord): boolean => m.actionNotifiedAtMs !== undefined && m.actionNotifiedAtMs !== null;
const active = (c: FraudCaseRecord): FraudClusterMemberRecord[] => c.members.filter((m) => m.removedAtMs === null);
/**
 * 이 계정의 잠금이 기한·입장 시작으로 풀렸다고 사건 기록에 이미 남겼는가. 그 뒤에 다시 잠갔으면(LOCK_APPLIED) 아니다.
 * 프로세스 메모리가 아니라 기록으로 판단해야 다시 시작하거나 파드가 여럿이어도 한 번만 남는다
 */
const lockExpiryRecorded = (c: FraudCaseRecord, accountId: string): boolean => {
  const last = c.events.findLast(
    (e) =>
      (e.kind === 'LOCK_APPLIED' && Array.isArray(e.detail?.accountIds) && e.detail.accountIds.includes(accountId)) ||
      (e.kind === 'LOCK_RELEASED' && e.detail?.accountId === accountId && (e.detail.releaseReason === 'MAX_DEADLINE' || e.detail.releaseReason === 'ENTRY_STARTED')),
  );
  return last?.kind === 'LOCK_RELEASED';
};
const openStatuses: readonly FraudApprovalStatus[] = ['PENDING_APPROVAL', 'EXECUTING', 'FAILED'];
const DECIDABLE: readonly FraudApprovalStatus[] = ['PENDING_APPROVAL', 'FAILED'];
const iso = (ms: number | null): string | null => (ms === null ? null : new Date(ms).toISOString());

/** 승인 요청 저장이 거절된 까닭을 응답 오류로 바꾼다. 모르는 오류는 그대로다 */
function approvalRequestError(e: unknown): unknown {
  if (e instanceof FraudApprovalConflictError) return bareProblem('approval-already-open', 409, '열린 조치 승인 업무가 있습니다');
  if (e instanceof FraudCaseConflictError) return bareProblem('precondition-failed', 412, '다른 곳에서 먼저 고쳤습니다');
  return e;
}

/** 승인 행에 남길 취소 대상: 요청 때 읽은 표의 결제자·상태를 함께 적는다 */
function approvalTargetsOf(targets: readonly FraudCancelTarget[], tickets: readonly FraudTicketRef[], accountIds: readonly string[]): FraudTicketRef[] {
  return targets.map((t) => {
    const ticket = tickets.find((x) => x.ticketId === t.ticketId);
    return {
      ticketId: t.ticketId,
      payerAccountId: ticket?.payerAccountId ?? accountIds[0]!,
      holderAccountId: t.expectedHolderAccountId,
      status: ticket?.status ?? 'ISSUED',
      entryRecorded: ticket?.entryRecorded ?? false,
    };
  });
}

/** 조치를 요청한 뒤의 사건. 대상 계정의 답 없는 소명은 이때 기한 경과가 된다 */
function requestedCase(current: FraudCaseRecord, record: FraudApprovalRecord, nextStatus: FraudCaseRecord['status'], nowMs: number): { next: FraudCaseRecord; event: FraudCaseEventRecord } {
  const next = clone(current);
  next.status = nextStatus;
  next.approvalId = record.approvalId;
  next.version = current.version + 1;
  for (const m of next.members) {
    if (record.accountIds.includes(m.accountId) && m.appealResult === 'PENDING') m.appealResult = 'EXPIRED';
  }
  const event: FraudCaseEventRecord = {
    seq: nextSeq(current),
    kind: 'ACTION_REQUESTED',
    actorId: record.requestedBy,
    note: null,
    // IR-02: 승인 행에는 회차 ID가 없다. 승인 실행이 읽는 자리(DrizzleFraudApprovalStore.get)가 이 사건 기록 detail에서 찾으므로 요청 때 남긴다.
    detail: { approvalId: record.approvalId, eventId: current.eventId, action: record.action, accountIds: [...record.accountIds], targets: record.targets, restrictionEndsAt: iso(record.restrictionEndsAtMs), dueAt: iso(record.dueAtMs) },
    occurredAtMs: nowMs,
  };
  next.events = [...current.events, event];
  return { next, event };
}

/** 사건 계정이 아닌 받은 사람마다 취소된 표와 취소 대상에서 빠진 표(결과가 없는 표 포함)를 모은다 */
function holderNoticesOf(c: FraudCaseRecord, r: FraudApprovalRecord, results: readonly any[]): HolderNotice[] {
  const byHolder = new Map<string, { canceled: string[]; excluded: string[] }>();
  for (const t of r.targets) {
    if (t.holderAccountId === t.payerAccountId) continue;
    const cur = byHolder.get(t.holderAccountId) ?? { canceled: [], excluded: [] };
    const canceled = results.find((x) => x.ticketId === t.ticketId)?.outcome === 'ACCEPTED';
    (canceled ? cur.canceled : cur.excluded).push(t.ticketId);
    byHolder.set(t.holderAccountId, cur);
  }
  return [...byHolder]
    .filter(([accountId]) => !active(c).some((m) => m.accountId === accountId))
    .flatMap(([accountId, v]): HolderNotice[] => [
      ...(v.canceled.length > 0 ? [{ accountId, ticketIds: v.canceled, result: 'CANCELED' as const }] : []),
      ...(v.excluded.length > 0 ? [{ accountId, ticketIds: v.excluded, result: 'EXCLUDED' as const }] : []),
    ]);
}

/** 집행 사본에 실을 값: 계정의 지금 사본(효력 제한, 없으면 LIFTED)이 있으면 그것, 없으면 own(ADR-0422 결정 7) */
function enforcementCopyOf(current: AccountRestrictionCopy | undefined, own: EnforcementCopy, nowMs: number): EnforcementCopy {
  if (!current) return own;
  return { ...own, restrictionId: current.restrictionId, state: current.state, version: current.version, untilMs: current.state === 'ACTIVE' ? current.endsAtMs : nowMs };
}

export class FraudActions {
  readonly executions = new Map<string, { results: readonly any[]; restrictions: Map<string, { restrictionId: string; version: number }> }>();
  /** 이 프로세스가 풀림 사본을 보낸 계정(`사건:계정`). 풀림을 남겼는지는 사건 기록으로 본다(lockExpiryRecorded) */
  readonly #copied = new Set<string>();
  #evidence: FraudActionsDeps['evidence'];
  constructor(private readonly d: FraudActionsDeps) {
    this.#evidence = d.evidence;
  }

  /** InvestigationsModule이 같은 EvidenceBundles 인스턴스를 늦게 붙일 때 쓴다. */
  attachEvidence(evidence: NonNullable<FraudActionsDeps['evidence']>): void {
    this.#evidence = evidence;
  }

  async request(
    actor: FraudActionActor & { accountId: string },
    caseId: string,
    idem: IdempotentWrite,
    body: { fraudAction: FraudAction; accountIds: string[]; ticketIds?: string[]; restrictionEndsAt?: string | null; reason: string },
  ): Promise<Record<string, unknown>> {
    const current = await this.d.store.getCase(caseId);
    if (!current) throw bareProblem('not-found', 404, '사건을 찾을 수 없습니다');
    const replayed = await this.#findReplay(idem);
    if (replayed) return replayed.result as Record<string, unknown>;
    if (body.fraudAction === 'CANCEL_TICKETS' && !this.d.tickets) throw bareProblem('dependency-unavailable', 503, '티켓 조회 경로가 조립되지 않았습니다');
    if (body.fraudAction !== 'CANCEL_TICKETS' && !this.d.restrictions) throw bareProblem('dependency-unavailable', 503, '이용 제한 경로가 조립되지 않았습니다');
    const open = current.approvalId ? await this.d.approvals.get(current.approvalId) : null;
    const restricted = this.d.restrictions ? await this.d.restrictions.activeForCase(caseId) : [];
    const tickets = body.fraudAction === 'CANCEL_TICKETS' ? await (this.d.tickets?.listForAction({ eventId: current.eventId, payerAccountIds: body.accountIds }) ?? Promise.resolve([])) : [];
    // 전달되지 않은 소명은 기한도 흐르지 않으므로 기한 검사보다 먼저 본다(ADR-0558)
    if (body.fraudAction !== 'LIFT_RESTRICTION') this.#assertNoticesDelivered(undeliveredAppealNotices(current, body.accountIds));
    const decision = this.#domain(() => actionRequestDecision({
      case: current,
      nowMs: this.d.now(),
      action: body.fraudAction,
      accountIds: body.accountIds,
      ...(body.ticketIds ? { ticketIds: body.ticketIds } : {}),
      ...(body.restrictionEndsAt ? { restrictionEndsAtMs: Date.parse(body.restrictionEndsAt) } : {}),
      openApproval: open !== null && openStatuses.includes(open.status),
      priorActionDone: current.events.some((e) => e.kind === 'ACTION_EXECUTED'),
      tickets,
      restrictedAccountIds: restricted.map((r) => r.accountId),
    }));
    if (body.fraudAction === 'CANCEL_TICKETS') this.#assertHoldersAsked(current, tickets, decision.targets);
    const nowMs = this.d.now();
    const approvalId = randomUUID();
    const dueAtMs = body.fraudAction === 'CANCEL_TICKETS' ? current.cancelDeadlineAtMs : addBusinessDays(this.#calendar, nowMs, ACTION_APPROVAL_BUSINESS_DAYS);
    const record: FraudApprovalRecord = {
      approvalId,
      caseId,
      eventId: current.eventId,
      action: body.fraudAction,
      accountIds: body.accountIds,
      targets: approvalTargetsOf(decision.targets, tickets, body.accountIds),
      restrictionEndsAtMs: decision.restrictionEndsAtMs,
      reason: body.reason,
      requestedBy: actor.accountId,
      requesterRole: actor.role,
      dueAtMs,
      status: 'PENDING_APPROVAL',
      requestedAtMs: nowMs,
      approverId: null,
      approvedAtMs: null,
      closeReason: null,
      approvals: [],
    };
    const { next, event } = requestedCase(current, record, decision.nextStatus, nowMs);
    const result = await this.#approvalView(record, current);
    try {
      await this.d.approvals.request(record, {
        events: [event],
        idem,
        result,
        caseNext: next,
        expectedVersion: current.version,
        ...(this.d.audit ? { audit: { recordType: 'ADMIN_DATA_ACCESS', recordId: approvalId, payload: { caseId, action: body.fraudAction, accountIds: body.accountIds }, nowMs } } : {}),
      });
    } catch (e) {
      throw approvalRequestError(e);
    }
    return result;
  }

  /** 같은 멱등 키로 이미 끝낸 결과. 처음 온 요청이면 null */
  async #findReplay(idem: IdempotentWrite): Promise<{ result: unknown } | null> {
    const found = await this.d.store.findIdempotent(idem);
    if (found.kind === 'reused') throw bareProblem('idempotency-key-reused', 422, '같은 멱등 키를 다른 요청에 썼습니다');
    if (found.kind === 'in_progress') throw bareProblem('idempotency-request-in-progress', 409, '같은 요청을 처리 중입니다');
    return found.kind === 'replay' ? { result: found.result } : null;
  }

  /** 취소할 표를 지금 가진 사람이 소명 기회를 받았는지 본다. 기회를 받지 못한 표는 실행 때 건너뛰므로 모든 표가 그럴 때만 막는다 */
  #assertHoldersAsked(c: FraudCaseRecord, tickets: readonly FraudTicketRef[], targets: readonly FraudCancelTarget[]): void {
    const chosen = tickets.filter((t) => targets.some((x) => x.ticketId === t.ticketId));
    const unasked = unaskedTargets(c, chosen);
    const nobodyAsked = unasked.length === chosen.length;
    this.#assertNoticesDelivered([...undeliveredTargets(c, chosen), ...(nobodyAsked ? unasked.map((t) => t.holderAccountId) : [])]);
  }

  async clearance(
    actor: FraudActionActor & { accountId: string },
    caseId: string,
    ifMatch: string | undefined,
    body: { reason: string; outcomeLabel: 'HUMAN' | 'NONE' },
    idem?: IdempotentWrite,
  ): Promise<{ view: Record<string, unknown>; version: number }> {
    const current = await this.d.store.getCase(caseId);
    if (!current) throw bareProblem('not-found', 404, '사건을 찾을 수 없습니다');
    if (idem) {
      const replayed = await this.#findReplay(idem);
      if (replayed) return replayed.result as { view: Record<string, unknown>; version: number };
    }
    const version = parseIfMatch(ifMatch);
    if (version === null) throw bareProblem('precondition-required', 428, 'If-Match가 필요합니다');
    if (version !== current.version) throw bareProblem('precondition-failed', 412, '다른 곳에서 먼저 고쳤습니다');
    const nowMs = this.d.now();
    const r = this.#domain(() => clearanceCase({ case: current, nowMs, reason: body.reason, outcomeLabel: body.outcomeLabel }));
    await this.#release(caseId, current.eventId, r.lockReleases, actor.accountId, 'CASE_CLEARED');
    const audit: CaseAuditRecord = { recordType: 'ADMIN_DATA_ACCESS', recordId: caseId, payload: { caseId, outcomeLabel: body.outcomeLabel }, nowMs };
    const result = { view: this.caseView(r.next, null), version: r.next.version };
    const outcome = await this.d.store.updateCase(r.next, current.version, r.events, { audit, ...(idem ? { idem, result } : {}) });
    if (!outcome.ok) {
      await this.#relock(current, r.lockReleases, actor.accountId);
      throw bareProblem('precondition-failed', 412, '다른 곳에서 먼저 고쳤습니다');
    }
    if (body.outcomeLabel === 'HUMAN') {
      const accountIds = r.next.members.filter((m) => m.removedAtMs === null).map((m) => m.accountId);
      try {
        await this.d.labels.apply({ eventId: current.eventId, caseId, accountIds, label: 'HUMAN', actedBy: actor.accountId });
      } catch {
        await this.#note(caseId, 'LABEL_FAILED');
      }
    }
    const saved = (await this.d.store.getCase(caseId)) ?? r.next;
    // IR-12: 정상 종료도 사본의 사건 상태를 CLEARED로 바꿔 팬 목록에서 뺀다.
    await this.#writeActionCopies({
      c: saved,
      version: saved.version,
      accounts: saved.members.map((m) => m.accountId),
      targets: lastActionTargets(saved),
      results: lastActionResultRows(saved),
      priority: allPriorityGrants(saved),
    });
    const snapshot = await this.d.store.latestSnapshot(saved.eventId);
    const schedule = await this.#schedule(saved.eventId);
    return { view: this.caseView(saved, snapshot, schedule?.entryOpensAtMs), version: saved.version };
  }

  async #denied(actor: FraudActionActor & { accountId: string }, r: FraudApprovalRecord, c: FraudCaseRecord, action: string): Promise<void> {
    await this.d.access?.record({ accountId: actor.accountId, role: actor.role ?? 'viewer', action, caseId: c.caseId, eventId: c.eventId, detail: { approvalId: r.approvalId }, outcome: 'DENIED' });
  }

  async getApprovalOrNull(approvalId: string): Promise<FraudApprovalRecord | null> {
    return this.d.approvals.get(approvalId);
  }

  async getApproval(approvalId: string, actor: FraudActionActor & { accountId: string }): Promise<Record<string, unknown>> {
    const r = await this.d.approvals.get(approvalId);
    if (!r) throw bareProblem('not-found', 404, '승인 업무를 찾을 수 없습니다');
    if (actor.accountId !== r.requestedBy) {
      const eligible = await this.#eligible(actor.accountId, actor.role);
      if (!eligible) throw bareProblem('not-found', 404, '승인 업무를 찾을 수 없습니다');
      await this.d.approvals.recordSummaryView({ approvalId, adminAccountId: actor.accountId, nowMs: this.d.now() });
    }
    const c = await this.d.store.getCase(r.caseId);
    if (!c) throw bareProblem('not-found', 404, '사건을 찾을 수 없습니다');
    const viewedAt = await this.d.approvals.summaryViewedAt({ approvalId, adminAccountId: actor.accountId });
    const view = await this.#approvalView(r, c);
    await this.d.access?.record({ accountId: actor.accountId, role: actor.role ?? 'viewer', action: 'APPROVAL_SUMMARY', caseId: c.caseId, eventId: c.eventId, rows: c.members.filter((m) => m.removedAtMs === null).length, detail: { approvalId }, outcome: 'ALLOWED' });
    return { ...view, canApprove: r.requestedBy !== actor.accountId && view.canApprove === true, summaryViewedAt: viewedAt === null ? null : iso(viewedAt) };
  }

  async listApprovals(
    actor: FraudActionActor & { accountId: string },
    filter: { status?: readonly string[]; awaitingMyApproval?: boolean; requestedByMe?: boolean; limit: number },
  ): Promise<{ items: Record<string, unknown>[]; nextCursor: null }> {
    const rows = await this.d.approvals.list({ ...(filter.status ? { status: filter.status } : {}), ...(filter.requestedByMe ? { requesterId: actor.accountId } : {}), ...(filter.awaitingMyApproval ? { awaitingApprover: actor.accountId } : {}), limit: filter.limit });
    const items: Record<string, unknown>[] = [];
    for (const r of rows) {
      if (r.requestedBy !== actor.accountId && !(await this.#eligible(actor.accountId, actor.role))) continue;
      // '내가 승인할 차례'는 열려 있고, 내가 요청하지 않았고, 아직 승인하지 않은 것이다(openapi listOpsApprovalRequests awaitingMyApproval)
      if (filter.awaitingMyApproval && (r.requestedBy === actor.accountId || !['PENDING_APPROVAL', 'FAILED'].includes(r.status))) continue;
      if (!(await this.d.store.getCase(r.caseId))) continue;
      // openapi listOpsApprovalRequests: 목록은 fraudCaseSummary를 null로 두고 묶음·고정 판·요약 열람 표를 읽지 않는다(ADR-0173).
      const view = this.#approvalListView(r);
      items.push({ ...view, canApprove: r.requestedBy !== actor.accountId && view.canApprove === true });
    }
    return { items, nextCursor: null };
  }

  async approve(
    approvalId: string,
    actor: FraudActionActor & { accountId: string },
    reauthToken: string | undefined,
    body: { reason?: string; excludeAccountIds?: string[]; excludeTicketIds?: string[] },
  ): Promise<Record<string, unknown>> {
    const nowMs = this.d.now();
    const { r, c } = await this.#approvalWithCase(approvalId);
    if (r.action === 'CANCEL_TICKETS' && nowMs >= c.cancelDeadlineAtMs) throw bareProblem('cancel-deadline-passed', 409, '취소 마감이 지났습니다');
    await this.#assertDecidable(r, c, nowMs);
    await this.#assertReauthenticated(actor, reauthToken);
    await this.#assertEligibleApprover(r, c, actor);
    // 표 취소의 사건 기록·감사에는 요청에 적힌 승인 ID의 글자를 그대로 남긴다(저장된 ID와 대소문자가 다를 수 있다)
    const asked = { ...r, approvalId };
    const scope = await this.#approvalScope(asked, actor, body, nowMs);
    // 요청한 뒤에 사건이 바뀌었거나 이 규칙 전에 만든 요청일 수 있어 실행 직전에 다시 본다(ADR-0558)
    this.#assertNoticesDelivered(this.#undeliveredOf(r, c, scope.excludedAccounts, scope.excludedTickets));
    await this.#claimExecution(asked, nowMs);
    const reason = body.reason ?? null;
    if (r.action === 'CANCEL_TICKETS') return this.#approveCancel(asked, c, actor.accountId, reason, scope);
    // 이용 제한 걸기·풀기: identity 먼저, 두 곳 반영을 기다려 Done, 처리 기한 뒤 실행 실패(ADR-0422 결정 1)
    return this.#approveRestriction(r, c, actor, reason, scope);
  }

  async #approvalWithCase(approvalId: string): Promise<{ r: FraudApprovalRecord; c: FraudCaseRecord }> {
    const r = await this.d.approvals.get(approvalId);
    if (!r) throw bareProblem('not-found', 404, '승인 업무를 찾을 수 없습니다');
    const c = await this.d.store.getCase(r.caseId);
    if (!c) throw bareProblem('not-found', 404, '사건을 찾을 수 없습니다');
    return { r, c };
  }

  /** 승인·반려·철회할 수 있는 업무인가. 기한이 지났으면 먼저 만료로 닫고 거절한다 */
  async #assertDecidable(r: FraudApprovalRecord, c: FraudCaseRecord, nowMs: number): Promise<void> {
    if (nowMs >= r.dueAtMs) {
      await this.#expireApproval(r, c, nowMs);
      throw bareProblem('approval-not-pending', 409, '승인 기한이 지났습니다');
    }
    if (!DECIDABLE.includes(r.status)) throw bareProblem('approval-not-pending', 409, '승인 대기 중인 업무가 아닙니다');
  }

  async #assertReauthenticated(actor: FraudActionActor, reauthToken: string | undefined): Promise<void> {
    if (!this.d.reauth || !reauthToken) throw bareProblem('reauth-required', 403, '재인증이 필요합니다');
    let verified: { accountId: string };
    try {
      verified = await this.d.reauth.verify(reauthToken, { sessionId: actor.sessionId ?? '', act: 'APPROVAL' });
    } catch {
      throw bareProblem('reauth-required', 403, '재인증이 필요합니다');
    }
    if (verified.accountId !== actor.accountId) throw bareProblem('reauth-required', 403, '재인증이 필요합니다');
  }

  /** 승인할 자격이 없거나 요청자 본인이면 접속기록에 남기고 거절한다 */
  async #assertEligibleApprover(r: FraudApprovalRecord, c: FraudCaseRecord, actor: FraudActionActor): Promise<void> {
    const eligible = await this.#eligible(actor.accountId, actor.role);
    if (!eligible || actor.accountId === r.requestedBy) {
      await this.#denied(actor, r, c, 'FRAUD_ACTION_APPROVE');
      throw bareProblem('fraud-approver-ineligible', 403, '승인할 수 없는 사람입니다');
    }
  }

  /** 승인자의 지정·요약 열람·이유를 확인하고, 뺄 대상을 뺀 실행 범위를 준다 */
  async #approvalScope(
    r: FraudApprovalRecord,
    actor: FraudActionActor,
    body: { reason?: string; excludeAccountIds?: string[]; excludeTicketIds?: string[] },
    nowMs: number,
  ): Promise<ApprovalScope> {
    const viewedAt = await this.d.approvals.summaryViewedAt({ approvalId: r.approvalId, adminAccountId: actor.accountId });
    const designations = await this.#designations(actor.accountId);
    const recentlyRevoked = (await this.#recentRevocations(actor.accountId)).filter((x) => x.revokedAtMs > nowMs - 90 * DAY).map((x) => x.kind);
    const check = this.#domain(() => approvalDecisionCheck({
      action: r.action,
      requesterId: r.requestedBy,
      approverId: actor.accountId,
      role: actor.role,
      designations,
      recentlyRevoked,
      reason: body.reason ?? null,
      viewedAtMs: viewedAt,
      requestedAccountIds: r.accountIds,
      requestedTicketIds: r.targets.map((t) => t.ticketId),
      ...(body.excludeAccountIds ? { excludeAccountIds: body.excludeAccountIds } : {}),
      ...(body.excludeTicketIds ? { excludeTicketIds: body.excludeTicketIds } : {}),
    }));
    const excludedAccounts = new Set(check.excludedAccounts);
    return { viewedAt, excludedAccounts, excludedTickets: new Set(check.excludedTickets), targetAccounts: r.accountIds.filter((a) => !excludedAccounts.has(a)), nowMs };
  }

  /** 승인을 EXECUTING으로 잡는다. 겹친 승인은 하나만 잡는다 */
  async #claimExecution(r: FraudApprovalRecord, nowMs: number): Promise<void> {
    // 이용 제한 걸기·풀기는 실행 시작(다시 실행이면 다시 실행한 때) + 1영업일이 처리 기한이다(ADR-0422 결정 1, ADR-0364 결정 1의 달력)
    const restriction = r.action === 'RESTRICT' || r.action === 'LIFT_RESTRICTION';
    const claim = await this.d.approvals.setStatus({
      approvalId: r.approvalId,
      status: 'EXECUTING',
      from: ['PENDING_APPROVAL', 'FAILED'],
      nowMs,
      ...(restriction ? { executionDueAtMs: addBusinessDays(this.#calendar, nowMs, RESTRICTION_EXECUTION_BUSINESS_DAYS) } : {}),
    });
    if (!claim.ok) throw bareProblem('approval-not-pending', 409, '승인 대기 중인 업무가 아닙니다');
  }

  /** 표 취소 승인의 실행: 취소 → 잠금 풀기·화면용 사본 → 승인·사건·감사를 한 번에 쓰기 → 커밋 뒤 알림·라벨·증거 묶음 */
  async #approveCancel(r: FraudApprovalRecord, c: FraudCaseRecord, approverId: string, reason: string | null, scope: ApprovalScope): Promise<Record<string, unknown>> {
    const { approvalId } = r;
    const { nowMs } = scope;
    const excluded = { excludedAccounts: [...scope.excludedAccounts], excludedTickets: [...scope.excludedTickets] };
    const cancelled = await this.#cancelTickets(r, c, approverId, scope);
    const { failed } = cancelled;
    const done = failed ? null : await this.#settleCancelled(r, c, approverId, scope, cancelled);
    const executed: CaseChange = done ?? this.#failedCase(c, r, approverId, nowMs);
    const { next, events } = withEvent(executed, {
      seq: nextSeq(executed.next),
      kind: 'ACTION_APPROVED',
      actorId: approverId,
      note: reason,
      detail: { approvalId, action: r.action, approved: !failed, ...excluded, summaryViewedAt: iso(scope.viewedAt) },
      occurredAtMs: nowMs,
    });
    const audit: CaseAuditRecord = { recordType: 'ADMIN_DATA_ACCESS', recordId: r.caseId, payload: { action: 'FRAUD_ACTION_APPROVED', approvalId, fraudAction: r.action, approverId, ...excluded, reason, summaryViewedAt: iso(scope.viewedAt) }, nowMs };
    await this.#commitCancel(r, { failed, approverId, reason, nowMs, case: { next, expectedVersion: c.version, events, audit } });
    if (done) {
      await this.#announceAction(r, c, next, approverId, done);
      if (next.status === 'ACTIONED') await this.#createEvidence(r, c, approverId);
    }
    return this.#approvalView((await this.d.approvals.get(approvalId))!, (await this.d.store.getCase(r.caseId)) ?? next);
  }

  /** 표 취소를 부른다. 다시 실행이면 지난번에 실패한 표만 부른다. 대상마다 결과가 하나씩 오지 않거나 FAILED가 있으면 실패다 */
  async #cancelTickets(r: FraudApprovalRecord, c: FraudCaseRecord, approverId: string, scope: ApprovalScope): Promise<{ targets: readonly FraudTicketRef[]; results: readonly any[]; failed: boolean }> {
    const restrictions = this.executions.get(r.approvalId)?.restrictions ?? new Map<string, { restrictionId: string; version: number }>();
    const failedBefore = new Set((this.executions.get(r.approvalId)?.results ?? []).filter((x) => x.outcome === 'FAILED').map((x) => x.ticketId));
    // 잠금이 풀린 뒤 넘어가 소명 기회를 받지 못한 사람의 표는 취소하지 않는다. 결과에 없으므로 '취소 대상에서 빠짐'으로 알린다
    const unasked = new Set(unaskedTargets(c, r.targets).map((t) => t.ticketId));
    const targets = r.targets.filter(
      (t) =>
        (failedBefore.size === 0 || failedBefore.has(t.ticketId)) &&
        scope.targetAccounts.includes(t.payerAccountId) &&
        !scope.excludedTickets.has(t.ticketId) &&
        !unasked.has(t.ticketId),
    );
    let answered: readonly any[] = [];
    let failed = false;
    try {
      if (targets.length === 0 || !this.d.cancellations) throw new Error('취소 경로가 없습니다');
      answered = await this.d.cancellations.cancel({
        approvalId: r.approvalId,
        caseId: r.caseId,
        eventId: r.eventId,
        targets: targets.map((t) => ({ ticketId: t.ticketId, expectedHolderAccountId: t.holderAccountId })),
        requestedBy: r.requestedBy,
        approvedBy: approverId,
        approvedAtMs: scope.nowMs,
      });
    } catch {
      failed = true;
    }
    const ids = new Set(targets.map((t) => t.ticketId));
    const results = answered.filter((x) => ids.has(x.ticketId));
    const complete = results.length === targets.length && new Set(results.map((x) => x.ticketId)).size === results.length;
    if (!complete || results.some((x) => x.outcome === 'FAILED')) failed = true;
    this.executions.set(r.approvalId, { results, restrictions });
    return { targets, results, failed };
  }

  /** 취소가 끝난 사건을 만들고 양도 잠금을 풀고 화면용 사본을 쓴다. 취소된 표가 하나도 없으면 라벨·알림 없이 사건을 닫는다 */
  async #settleCancelled(
    r: FraudApprovalRecord,
    c: FraudCaseRecord,
    approverId: string,
    scope: ApprovalScope,
    { targets, results }: { targets: readonly FraudTicketRef[]; results: readonly any[] },
  ): Promise<ActionOutcome & { holderNotices: readonly HolderNotice[] }> {
    const { nowMs } = scope;
    const accepted = results.filter((x) => x.outcome === 'ACCEPTED');
    const acceptedAccounts = [...new Set(accepted.map((x) => r.targets.find((t) => t.ticketId === x.ticketId)!.payerAccountId))];
    if (acceptedAccounts.length === 0) {
      const closed = this.#nothingCancelledCase(c, { approvalId: r.approvalId, action: r.action, results, targets, executed: false }, nowMs, approverId);
      await this.#releaseDuringApproval(r, scope.targetAccounts, approverId, 'ACTION_DONE', nowMs);
      return { ...closed, label: null, noticeAccounts: [], holderNotices: [] };
    }
    const excludedAccounts = [...scope.excludedAccounts];
    const actioned = this.#actionedCase(c, acceptedAccounts, { approvalId: r.approvalId, action: r.action, results, targets, excludedAccounts, excludedTickets: [...scope.excludedTickets] }, nowMs, approverId);
    await this.#releaseDuringApproval(r, scope.targetAccounts, approverId, 'ACTION_DONE', nowMs);
    if (excludedAccounts.length > 0) await this.#releaseDuringApproval(r, excludedAccounts, approverId, 'ACTION_CLOSED', nowMs);
    const holderNotices = holderNoticesOf(c, r, results);
    await this.#writeActionCopies({ c: actioned.next, version: actioned.next.version, accounts: acceptedAccounts, targets: r.targets, results });
    return { ...actioned, label: 'BOT', noticeAccounts: acceptedAccounts, holderNotices };
  }

  /** 표 취소 승인의 마지막 쓰기(승인 상태와 사건·기록·감사를 한 트랜잭션에) */
  async #commitCancel(
    r: FraudApprovalRecord,
    o: { failed: boolean; approverId: string; reason: string | null; nowMs: number; case: { next: FraudCaseRecord; expectedVersion: number; events: FraudCaseEventRecord[]; audit: CaseAuditRecord } },
  ): Promise<void> {
    const { approvalId } = r;
    const { nowMs } = o;
    let final: { ok: boolean };
    try {
      final = await this.d.approvals.setStatus({
        approvalId,
        status: o.failed ? 'FAILED' : 'DONE',
        from: ['EXECUTING'],
        approverId: o.approverId,
        reason: o.reason,
        closeReason: o.failed ? 'FAILED' : null,
        nowMs,
        case: o.case,
      });
    } catch (e) {
      // 마지막 쓰기(사건 상태·기록·감사)가 실패하면 그 트랜잭션은 통째로 되돌아가 승인이 EXECUTING에 남는다.
      // 승인 행만 바꾸는 별도 쓰기로 FAILED를 남겨 원인을 고친 뒤 같은 승인 ID로 다시 실행할 수 있게 한다(S-3 [가정] STORE_FAILED).
      // 사건 판·기록·감사는 실패한 쓰기 그대로 두고, 원래 오류는 5xx problem(about:blank)으로 올려 보낸다.
      await this.d.approvals.setStatus({ approvalId, status: 'FAILED', from: ['EXECUTING'], closeReason: 'STORE_FAILED', nowMs }).catch(() => undefined);
      throw e;
    }
    if (!final.ok) {
      await this.d.approvals.setStatus({ approvalId, status: 'FAILED', from: ['EXECUTING'], closeReason: 'CONFLICT', nowMs });
      throw bareProblem('precondition-failed', 412, '다른 곳에서 먼저 고쳤습니다');
    }
  }

  /** 커밋 뒤의 팬 알림과 정답 라벨. 하나라도 실패하면 남은 것을 멈추고 사건 기록 메모만 남긴다 */
  async #announceAction(
    r: FraudApprovalRecord,
    c: FraudCaseRecord,
    next: FraudCaseRecord,
    approverId: string,
    o: { label: 'BOT' | 'HUMAN' | null; noticeAccounts: readonly string[]; holderNotices?: readonly HolderNotice[] },
  ): Promise<void> {
    const { eventId, caseId } = c;
    try {
      for (const h of o.holderNotices ?? []) await this.d.notifier.holderResult({ eventId, caseId, accountId: h.accountId, ticketIds: h.ticketIds, result: h.result });
      if (o.label) await this.d.labels.apply({ eventId, caseId, accountIds: o.noticeAccounts, label: o.label, source: o.label === 'HUMAN' ? 'FRAUD_APPEAL_ACCEPTED' : 'FRAUD_ACTIONED', version: next.version, actedBy: approverId });
      for (const accountId of o.noticeAccounts) {
        if (next.status === 'REVERSED') await this.d.notifier.restrictionLifted({ eventId, caseId, accountId });
        else await this.d.notifier.actionNotice({ eventId, caseId, accountId, action: r.action, ticketIds: r.targets.filter((t) => t.payerAccountId === accountId).map((t) => t.ticketId), restrictionEndsAtMs: r.restrictionEndsAtMs });
      }
    } catch {
      await this.#note(caseId, 'NOTICE_FAILED');
    }
  }

  async #createEvidence(r: FraudApprovalRecord, c: FraudCaseRecord, actorId: string): Promise<void> {
    try {
      await this.#evidence?.autoCreate({ caseId: r.caseId, actorId });
    } catch {
      await this.#note(c.caseId, 'EVIDENCE_CREATE_FAILED');
    }
  }

  /** 영업일 달력(없으면 주말만 뺀다) */
  get #calendar(): BusinessCalendar {
    return this.d.calendar ?? weekendOnlyCalendar;
  }

  /**
   * 이용 제한 걸기·풀기 승인의 실행(ADR-0422 결정 1). 실행 → 두 곳이 그 판 이상 반영됐으면 Done(미룬 일까지), 아니면 EXECUTING으로 기다린다
   * (처리 기한은 claim 때 적었다). identity·행 쓰기·메모리 조립의 직접 보내기가 실패하면 곧바로 FAILED이고 실행 실패 건을 연다
   */
  async #approveRestriction(
    r: FraudApprovalRecord,
    c: FraudCaseRecord,
    actor: FraudActionActor & { accountId: string },
    reason: string | null,
    o: ApprovalScope,
  ): Promise<Record<string, unknown>> {
    const decision = { approvalId: r.approvalId, action: r.action, excludedAccounts: [...o.excludedAccounts], excludedTickets: [...o.excludedTickets], summaryViewedAt: iso(o.viewedAt) };
    const audit: CaseAuditRecord = {
      recordType: 'ADMIN_DATA_ACCESS',
      recordId: r.caseId,
      payload: { action: 'FRAUD_ACTION_APPROVED', approvalId: r.approvalId, fraudAction: r.action, approverId: actor.accountId, excludedAccounts: decision.excludedAccounts, excludedTickets: decision.excludedTickets, reason, summaryViewedAt: decision.summaryViewedAt },
      nowMs: o.nowMs,
    };
    const exec = r.action === 'RESTRICT' ? await this.#executeRestrict(r, o.targetAccounts, actor.accountId, o.nowMs) : await this.#executeLift(r, o.targetAccounts, actor.accountId, o.nowMs);
    if (exec.outcome === 'done') {
      const fin = await this.#finishRestriction({ r, approverId: actor.accountId, reason, nowMs: o.nowMs, applied: exec.applied, approval: { note: reason, detail: { ...decision, approved: true } }, audit });
      if (fin === 'conflict') await this.#afterFinishConflict(r, o.nowMs);
    } else if (exec.outcome === 'waiting') {
      await this.#markWaiting(r, actor.accountId, reason, decision, audit, o.nowMs);
    } else {
      await this.#failNow(r, c, actor.accountId, reason, decision, audit, o.nowMs);
    }
    return this.#approvalView((await this.d.approvals.get(r.approvalId))!, (await this.d.store.getCase(r.caseId)) ?? c);
  }

  /** 승인이 쓴 제한 행(ops 0060 approval_id). 저장소가 읽지 못하면 비어 있다 */
  async #rowsOfApproval(approvalId: string): Promise<Map<string, RestrictionRowOfApproval>> {
    const rows = (await this.d.restrictionRows?.rowsOfApproval?.(approvalId)) ?? [];
    return new Map(rows.map((x) => [x.accountId, x]));
  }

  /**
   * 걸기: identity SetRestrictedCiHold를 모든 계정에 먼저 마친 뒤에, 그 승인의 행이 있는 계정은 같은 제한 ID·판으로 보낼 사본만 다시 넣고(T16),
   * 없는 계정은 제한 행과 보낼 사본을 쓴다(transfer-refund §7.4, ADR-0422 결정 1). identity·행 쓰기가 실패하면 failed(그 뒤 행은 쓰지 않는다)
   */
  async #executeRestrict(r: FraudApprovalRecord, targetAccounts: readonly string[], actedBy: string, nowMs: number): Promise<RestrictionExecution> {
    const restrictions = this.executions.get(r.approvalId)?.restrictions ?? new Map<string, { restrictionId: string; version: number }>();
    const priorResults = this.executions.get(r.approvalId)?.results ?? [];
    const applied = new Map<string, AppliedRestriction>();
    try {
      if (!this.d.restrictions) throw new Error('이용 제한 경로가 없습니다');
      const existing = await this.#rowsOfApproval(r.approvalId);
      const plans: { accountId: string; reuse: RestrictionRowOfApproval | undefined; restrictionId: string; version: number; untilMs: number }[] = [];
      for (const a of targetAccounts) {
        const row = existing.get(a);
        if (row) {
          plans.push({ accountId: a, reuse: row, restrictionId: row.restrictionId, version: row.version, untilMs: row.untilMs });
          continue;
        }
        const prior = restrictions.get(a);
        const restrictionId = prior?.restrictionId ?? randomUUID();
        const version = (await this.d.restrictionRows?.previewVersion?.({ accountId: a, caseId: r.caseId, restrictionId, version: prior?.version ?? 1 })) ?? prior?.version ?? 1;
        plans.push({ accountId: a, reuse: undefined, restrictionId, version, untilMs: r.restrictionEndsAtMs ?? nowMs + RESTRICTION_MAX_MS });
      }
      // identity 먼저(계정 여럿이면 모두 마친 뒤에 어느 계정의 행이든 쓴다, 시험 리뷰 TR-07). 다시 실행도 같은 판으로 다시 걸어 둔다(같은 판이면 identity는 그대로 둔다)
      for (const p of plans) await this.d.restrictions.identity.restrict({ accountId: p.accountId, caseId: r.caseId, version: p.version, untilMs: p.untilMs });
      for (const p of plans) {
        let state: FraudRestrictionState;
        if (p.reuse) {
          // 다시 실행(T16): 행을 다시 쓰지 않고 계정의 효력 제한을 계정의 가장 큰 판(올리지 않음)으로 다시 넣는다(ADR-0422 결정 1·7)
          state = (this.d.restrictionDispatch ? await this.d.restrictionRows?.requeue?.(p.restrictionId, nowMs) : undefined) ?? p.reuse;
        } else {
          // 보낼 사본이 조립되면 제한 행과 queue·purchase 보낼 사본 둘이 한 트랜잭션에 남는다(ADR-0415)
          state = (await this.d.restrictionRows?.restrict({ accountId: p.accountId, caseId: r.caseId, restrictionId: p.restrictionId, version: p.version, untilMs: p.untilMs, actedBy, nowMs, approvalId: r.approvalId })) ?? { version: p.version };
        }
        restrictions.set(p.accountId, { restrictionId: p.restrictionId, version: state.version });
        applied.set(p.accountId, { restrictionId: p.restrictionId, version: state.version, untilMs: p.untilMs, state });
      }
      this.executions.set(r.approvalId, { results: priorResults, restrictions });
    } catch {
      return { outcome: 'failed', applied };
    }
    return { outcome: await this.#deliverAll(r.caseId, 'ACTIVE', applied, nowMs), applied };
  }

  /**
   * 풀기: 그 승인의 행이 있는 계정은 판을 올리지 않고 다시 넣고(T16), 없는 계정은 identity 풀기 → LIFTED 행(판 = 계정의 가장 큰 판 + 1)·보낼 사본 차례 그대로다
   * (ADR-0422 결정 1·7. 보낼 사본은 남은 효력 제한이 있으면 그 제한이다)
   */
  async #executeLift(r: FraudApprovalRecord, targetAccounts: readonly string[], actedBy: string, nowMs: number): Promise<RestrictionExecution> {
    const restrictions = this.executions.get(r.approvalId)?.restrictions ?? new Map<string, { restrictionId: string; version: number }>();
    const priorResults = this.executions.get(r.approvalId)?.results ?? [];
    const applied = new Map<string, AppliedRestriction>();
    try {
      if (!this.d.restrictions) throw new Error('이용 제한 경로가 없습니다');
      const existing = await this.#rowsOfApproval(r.approvalId);
      const activeRows = await this.d.restrictions.activeForCase(r.caseId);
      for (const a of targetAccounts) {
        const done = existing.get(a);
        if (done) {
          const state = (this.d.restrictionDispatch ? await this.d.restrictionRows?.requeue?.(done.restrictionId, nowMs) : undefined) ?? done;
          applied.set(a, { restrictionId: done.restrictionId, version: state.version, untilMs: nowMs, state });
          continue;
        }
        const prior = restrictions.get(a);
        const row = activeRows.find((x) => x.accountId === a);
        const restrictionId = row?.restrictionId ?? prior?.restrictionId ?? randomUUID();
        const version = row?.version ?? prior?.version ?? 1;
        await this.d.restrictions.identity.lift({ accountId: a, caseId: r.caseId, version });
        // 행을 LIFTED로 바꾸는 트랜잭션에 계정 사본 둘을 넣는다(ADR-0415, ADR-0422 결정 7)
        const lifted = await this.d.restrictionRows?.lift({ accountId: a, caseId: r.caseId, restrictionId, version: version + 1, actedBy, nowMs, approvalId: r.approvalId });
        const v = lifted?.version ?? version + 1;
        restrictions.set(a, { restrictionId, version: v });
        applied.set(a, { restrictionId, version: v, untilMs: nowMs, state: lifted ?? row ?? { version: v } });
      }
      this.executions.set(r.approvalId, { results: priorResults, restrictions });
    } catch {
      return { outcome: 'failed', applied };
    }
    return { outcome: await this.#deliverAll(r.caseId, 'LIFTED', applied, nowMs), applied };
  }

  /**
   * 집행 사본 두 곳(queue·purchase). 보낼 사본이 조립되면 저장소가 이미 넣은 계정의 사본을 바로 한 번 보내 보고, 두 곳이 그 판 이상 반영되지 않은 계정이
   * 있으면 waiting(작업 워커가 계속 보내고 마무리가 Done으로 바꾼다). 없으면(메모리 조립) 지금처럼 직접 부르고 실패하면 failed다
   */
  async #deliverAll(caseId: string, state: 'ACTIVE' | 'LIFTED', applied: ReadonlyMap<string, AppliedRestriction>, nowMs: number): Promise<'done' | 'waiting' | 'failed'> {
    const dispatch = this.d.restrictionDispatch;
    if (dispatch && this.d.restrictionRows) return (await this.#sendQueuedCopies(dispatch, applied, nowMs)) ? 'done' : 'waiting';
    try {
      for (const [accountId, a] of applied) {
        // 행을 읽는 저장소면 계정 사본(효력 제한, 없으면 그 행의 LIFTED·계정의 가장 큰 판)을 싣는다(ADR-0422 결정 7)
        const current = await this.#accountCopy(accountId, a.restrictionId, nowMs);
        await this.#setEnforcementCopies(enforcementCopyOf(current, { accountId, caseId, restrictionId: a.restrictionId, state, version: a.version, untilMs: a.untilMs }, nowMs));
      }
      return 'done';
    } catch {
      return 'failed';
    }
  }

  /** 이미 넣은 보낼 사본을 계정마다 바로 한 번 보내 본다. 모든 계정이 두 곳에 반영됐으면 참 */
  async #sendQueuedCopies(dispatch: NonNullable<FraudActionsDeps['restrictionDispatch']>, applied: ReadonlyMap<string, AppliedRestriction>, nowMs: number): Promise<boolean> {
    let all = true;
    for (const [accountId, a] of applied) {
      try {
        if (!(await dispatch.sendAccount(accountId, a.version, nowMs))) all = false;
      } catch {
        // 행과 보낼 사본은 커밋됐다. 작업 워커가 이어 보낸다
        all = false;
      }
    }
    return all;
  }

  /** 집행 사본을 queue 먼저, 그다음 purchase에 직접 쓴다 */
  async #setEnforcementCopies(copy: EnforcementCopy): Promise<void> {
    await this.d.restrictions!.queue.set(copy);
    await this.d.restrictions!.purchase.set(copy);
  }

  /**
   * 그 계정의 지금 사본(ADR-0422 결정 7): 효력 제한, 없으면 restrictionId 행의 LIFTED. 판은 계정의 가장 큰 판.
   * 행을 읽지 못하는 저장소이거나 읽기가 실패하면 undefined(부르는 쪽이 승인의 행 값을 쓴다)
   */
  async #accountCopy(accountId: string, restrictionId: string, nowMs: number): Promise<AccountRestrictionCopy | undefined> {
    try {
      return await this.d.restrictionRows?.accountCopyOf?.({ accountId, restrictionId, nowMs });
    } catch {
      return undefined;
    }
  }

  /**
   * 미룬 일까지 끝낸다(Done): 승인 DONE과 사건 상태(ACTIONED·REVERSED)를 한 트랜잭션에 쓰고, 커밋 뒤에 화면용 사본·소명 사본·라벨·팬 알림·증거 묶음을
   * 한 번만 해 본다. 실패한 것은 사건 기록 메모만 남기고 다시 하지 않는다(ADR-0422 결정 1, 시험 리뷰 TR-03). 상태는 EXECUTING일 때만 바꾼다(겹쳐도 한 번)
   */
  async #finishRestriction(o: {
    r: FraudApprovalRecord;
    approverId: string;
    reason: string | null;
    nowMs: number;
    applied: ReadonlyMap<string, AppliedRestriction>;
    /** 승인 경로에서 바로 끝날 때 함께 남길 ACTION_APPROVED(마무리 경로는 기다릴 때 이미 남겼다) */
    approval?: { note: string | null; detail: Record<string, unknown> };
    audit?: CaseAuditRecord;
  }): Promise<'done' | 'conflict'> {
    const { r, approverId, nowMs } = o;
    const c = await this.d.store.getCase(r.caseId);
    if (!c) return 'conflict';
    const accounts = [...o.applied.keys()];
    const outcome = r.action === 'RESTRICT' ? this.#restrictedOutcome(c, r, accounts, nowMs, approverId) : await this.#liftedOutcome(c, r, accounts, nowMs, approverId);
    const { next, events } = o.approval
      ? withEvent(outcome, { seq: nextSeq(outcome.next), kind: 'ACTION_APPROVED', actorId: approverId, note: o.approval.note, detail: o.approval.detail, occurredAtMs: nowMs })
      : outcome;
    const out = await this.d.approvals.setStatus({
      approvalId: r.approvalId,
      status: 'DONE',
      from: ['EXECUTING'],
      approverId,
      reason: o.reason,
      closeReason: null,
      nowMs,
      case: { next, expectedVersion: c.version, events, ...(o.audit ? { audit: o.audit } : {}) },
    });
    if (!out.ok) return 'conflict';
    // 여기부터 커밋 뒤에 한 번만 한다(다시 하지 않는다)
    await this.#sendRestrictionViews(r, o.applied, nowMs);
    await this.#writeActionCopies(
      r.action === 'RESTRICT'
        ? { c: next, version: next.version, accounts, targets: r.targets, results: this.executions.get(r.approvalId)?.results ?? [], restrictedUntilMs: r.restrictionEndsAtMs ?? null }
        : {
            c: next,
            version: next.version,
            accounts: outcome.noticeAccounts,
            targets: lastActionTargets(next),
            results: lastActionResultRows(next),
            priority: outcome.priorityGrants,
            objection: { state: 'ACCEPTED', note: r.reason ?? null },
          },
    );
    await this.#announceAction(r, c, next, approverId, outcome);
    if (next.status === 'ACTIONED') await this.#createEvidence(r, c, approverId);
    try {
      // 다시 실행이 성공하면 열린 실행 실패 건을 시스템이 닫는다(ADR-0364 결정 6)
      await this.d.failureCases?.succeeded(r.approvalId, nowMs);
    } catch {
      // 닫기 실패는 Done을 바꾸지 않는다
    }
    this.d.executionSignals?.execution('FRAUD_ACTION', 'done');
    return 'done';
  }

  #restrictedOutcome(c: FraudCaseRecord, r: FraudApprovalRecord, accounts: readonly string[], nowMs: number, approverId: string): ActionOutcome & { priorityGrants: Record<string, unknown>[] } {
    return { ...this.#actionedCase(c, accounts, { approvalId: r.approvalId, action: r.action }, nowMs, approverId), label: 'BOT', noticeAccounts: accounts, priorityGrants: [] };
  }

  /** 제한을 푼 사건: 조치 알림을 받은 계정의 이의가 모두 인정됐으면 REVERSED, 아니면 ACTIONED. 인정된 계정에는 우선 구매 권리와 보상 건을 연다 */
  async #liftedOutcome(c: FraudCaseRecord, r: FraudApprovalRecord, accounts: readonly string[], nowMs: number, approverId: string): Promise<ActionOutcome & { priorityGrants: Record<string, unknown>[] }> {
    const accepted = accounts.filter((a) => c.members.find((m) => m.accountId === a)?.objectionResult === 'ACCEPTED');
    const allAccepted = active(c).filter(notifiedOfAction).every((m) => m.objectionResult === 'ACCEPTED');
    const isReversed = allAccepted && accepted.length > 0;
    const next = clone(c);
    next.version = c.version + 1;
    next.status = isReversed ? 'REVERSED' : 'ACTIONED';
    if (isReversed) {
      next.outcomeLabel = 'HUMAN';
      next.closedAtMs = nowMs;
    }
    const reason = isReversed ? 'ALL_OBJECTIONS_ACCEPTED' : 'OBJECTIONS_DECIDED';
    const priorityGrants = await this.#reversalPriority(c, r, accepted, approverId);
    const granted = priorityGrants.length > 0;
    const events: FraudCaseEventRecord[] = [
      { seq: nextSeq(c), kind: isReversed ? 'REVERSED' : 'ACTIONED', actorId: approverId, note: null, detail: { approvalId: r.approvalId, reason, ...(granted ? { grants: priorityGrants } : {}) }, occurredAtMs: nowMs },
    ];
    if (granted) {
      events.push({ seq: nextSeq(c) + 1, kind: 'PRIORITY_GRANTED', actorId: approverId, note: null, detail: { approvalId: r.approvalId, grants: priorityGrants }, occurredAtMs: nowMs });
      await this.#openCompensations(c, priorityGrants, approverId);
    }
    next.events = [...c.events, ...events];
    return { next, events, label: accepted.length > 0 ? 'HUMAN' : null, noticeAccounts: accepted, priorityGrants };
  }

  /** 계정마다 화면용 사본을 보낸다. 집행 사본과 같은 효력 제한·같은 판이다(ADR-0422 결정 7 '화면용 사본') */
  async #sendRestrictionViews(r: FraudApprovalRecord, applied: ReadonlyMap<string, AppliedRestriction>, nowMs: number): Promise<void> {
    for (const [accountId, a] of applied) {
      const copy = await this.#accountCopy(accountId, a.restrictionId, nowMs);
      await this.#sendRestrictionView(
        copy
          ? { accountId, restrictionId: copy.restrictionId, state: copy.state, version: copy.version, untilMs: copy.endsAtMs, nowMs, row: copy }
          : { accountId, restrictionId: a.restrictionId, state: r.action === 'RESTRICT' ? 'ACTIVE' : 'LIFTED', version: a.version, untilMs: a.untilMs, nowMs, row: a.state },
      );
    }
  }

  /** 마무리 쓰기가 겨뤘다: 그새 작업 워커가 Done으로 끝냈으면 그대로 두고, 아니면 지금처럼 FAILED(CONFLICT)·412다 */
  async #afterFinishConflict(r: FraudApprovalRecord, nowMs: number): Promise<void> {
    const now = await this.d.approvals.get(r.approvalId);
    if (now?.status === 'DONE') return;
    const failed = await this.d.approvals.setStatus({ approvalId: r.approvalId, status: 'FAILED', from: ['EXECUTING'], closeReason: 'CONFLICT', nowMs });
    if (failed.ok) await this.#executionFailed(r, nowMs);
    throw bareProblem('precondition-failed', 412, '다른 곳에서 먼저 고쳤습니다');
  }

  /**
   * 두 곳 반영을 기다린다: 승인은 EXECUTING 그대로 두고 사건 기록에 ACTION_APPROVED(approved·waiting)만 남긴다(사건 상태·알림·라벨은 Done 때).
   * 이 기록이 있어야 마무리가 그 승인을 끝낸다(실행 도중인 승인을 먼저 끝내지 않게). 사건 판이 겨루면 한 번 다시 읽어 쓴다
   */
  async #markWaiting(r: FraudApprovalRecord, approverId: string, reason: string | null, decision: Record<string, unknown>, audit: CaseAuditRecord, nowMs: number): Promise<void> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const cur = await this.d.store.getCase(r.caseId);
      if (!cur) return;
      const ev: FraudCaseEventRecord = { seq: nextSeq(cur), kind: 'ACTION_APPROVED', actorId: approverId, note: reason, detail: { ...decision, approved: true, waiting: true }, occurredAtMs: nowMs };
      const next: FraudCaseRecord = { ...clone(cur), version: cur.version + 1, events: [...cur.events, ev] };
      const out = await this.d.approvals.setStatus({ approvalId: r.approvalId, status: 'EXECUTING', from: ['EXECUTING'], approverId, reason, nowMs, case: { next, expectedVersion: cur.version, events: [ev], audit } });
      if (out.ok) {
        this.d.executionSignals?.execution('FRAUD_ACTION', 'waiting');
        return;
      }
      const now = await this.d.approvals.get(r.approvalId);
      if (!now || now.status !== 'EXECUTING') return;
    }
  }

  /** 곧바로 실행 실패(identity·행 쓰기·직접 보내기): 사건 기록 ACTION_FAILED와 ACTION_APPROVED(approved 거짓), 승인 FAILED, 실행 실패 건(§7.2 T15) */
  async #failNow(r: FraudApprovalRecord, c: FraudCaseRecord, approverId: string, reason: string | null, decision: Record<string, unknown>, audit: CaseAuditRecord, nowMs: number): Promise<void> {
    const failedEvent: FraudCaseEventRecord = { seq: nextSeq(c), kind: 'ACTION_FAILED', actorId: approverId, note: null, detail: { approvalId: r.approvalId, action: r.action }, occurredAtMs: nowMs };
    const approvalEvent: FraudCaseEventRecord = { seq: failedEvent.seq + 1, kind: 'ACTION_APPROVED', actorId: approverId, note: reason, detail: { ...decision, approved: false }, occurredAtMs: nowMs };
    const next: FraudCaseRecord = { ...clone(c), version: c.version + 1, events: [...c.events, failedEvent, approvalEvent] };
    const out = await this.d.approvals.setStatus({ approvalId: r.approvalId, status: 'FAILED', from: ['EXECUTING'], approverId, reason, closeReason: 'FAILED', nowMs, case: { next, expectedVersion: c.version, events: [failedEvent, approvalEvent], audit } });
    if (!out.ok) {
      await this.d.approvals.setStatus({ approvalId: r.approvalId, status: 'FAILED', from: ['EXECUTING'], closeReason: 'CONFLICT', nowMs });
      await this.#executionFailed(r, nowMs);
      throw bareProblem('precondition-failed', 412, '다른 곳에서 먼저 고쳤습니다');
    }
    await this.#executionFailed(r, nowMs);
  }

  /** 승인 업무 실행 실패 건(category FRAUD_ACTION, 결과 기한 = 연 때 + 1영업일, ADR-0422 결정 1). 건 열기 실패는 FAILED를 바꾸지 않는다 */
  async #executionFailed(r: FraudApprovalRecord, nowMs: number): Promise<void> {
    this.d.executionSignals?.execution('FRAUD_ACTION', 'failed');
    try {
      await this.d.failureCases?.failed({ approvalId: r.approvalId, kind: 'FRAUD_ACTION', dueAtMs: addBusinessDays(this.#calendar, nowMs, RESTRICTION_EXECUTION_BUSINESS_DAYS) }, nowMs);
    } catch {
      // 건 열기 실패는 승인 상태를 되돌리지 않는다
    }
  }

  /**
   * 두 곳 반영을 기다리는 예매 제한 승인을 마무리한다(작업 워커가 dispatchRestrictions 뒤에 부른다, ADR-0422 결정 1).
   * 처리 기한 차례로 50개 [가정]를 보고, 그 승인이 쓴 행마다 두 받는 곳이 그 판 이상 APPLIED이면 Done(미룬 일), 아니고 지금이 처리 기한 이상이면
   * FAILED(EXECUTION_DEADLINE)와 실행 실패 건이다. 상태는 EXECUTING일 때만 바꾼다(두 바퀴·두 파드가 겹쳐도 한 번)
   */
  async settleRestrictionExecutions(nowMs = this.d.now()): Promise<{ done: number; waiting: number; failed: number }> {
    const tally = { done: 0, waiting: 0, failed: 0 };
    // 두 종류(FRAUD_ACTION·BOOKING_RESTRICTION)를 처리 기한 차례로 합쳐 한 바퀴에 50개 [가정]
    const fraud = (await this.d.approvals.waitingExecutions(RESTRICTION_SETTLE_BATCH)).map((r) => ({ dueMs: r.executionDueAtMs ?? 0, id: r.approvalId, run: () => this.#settleOne(structuredClone(r), nowMs) }));
    const abuse = ((await this.d.abuse?.waitingExecutions(RESTRICTION_SETTLE_BATCH)) ?? []).map((r) => ({ dueMs: r.executionDueAtMs ?? 0, id: r.approvalId, run: () => this.d.abuse!.settleExecution(r, nowMs) }));
    const batch = [...fraud, ...abuse].sort((a, b) => a.dueMs - b.dueMs || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).slice(0, RESTRICTION_SETTLE_BATCH);
    for (const w of batch) {
      try {
        const out = await w.run();
        if (out !== 'skip') tally[out] += 1;
      } catch {
        // 한 승인의 오류는 다음 바퀴에 다시 본다
      }
    }
    return tally;
  }

  async #settleOne(r: FraudApprovalRecord, nowMs: number): Promise<'done' | 'waiting' | 'failed' | 'skip'> {
    const c = await this.d.store.getCase(r.caseId);
    if (c && this.#waitingMarked(c, r.approvalId)) {
      const rows = [...(await this.#rowsOfApproval(r.approvalId)).values()];
      let done = rows.length > 0 && this.d.restrictionDispatch !== undefined;
      for (const row of rows) {
        if (!done) break;
        done = await this.d.restrictionDispatch!.applied(row.accountId, row.version);
      }
      if (done) {
        const applied = new Map<string, AppliedRestriction>(rows.map((row) => [row.accountId, { restrictionId: row.restrictionId, version: row.version, untilMs: r.action === 'RESTRICT' ? row.untilMs : nowMs, state: row }]));
        return (await this.#finishRestriction({ r, approverId: r.approverId ?? r.requestedBy, reason: null, nowMs, applied })) === 'done' ? 'done' : 'skip';
      }
    }
    if (r.executionDueAtMs === undefined || r.executionDueAtMs === null || nowMs < r.executionDueAtMs) return 'waiting';
    const failedEvent: FraudCaseEventRecord | undefined = c
      ? { seq: nextSeq(c), kind: 'ACTION_FAILED', actorId: null, note: null, detail: { approvalId: r.approvalId, action: r.action, reason: EXECUTION_DEADLINE }, occurredAtMs: nowMs }
      : undefined;
    const out = await this.d.approvals.setStatus({
      approvalId: r.approvalId,
      status: 'FAILED',
      from: ['EXECUTING'],
      closeReason: EXECUTION_DEADLINE,
      nowMs,
      ...(c && failedEvent ? { case: { next: { ...clone(c), version: c.version + 1, events: [...c.events, failedEvent] }, expectedVersion: c.version, events: [failedEvent] } } : {}),
    });
    if (!out.ok) return 'skip';
    await this.#executionFailed(r, nowMs);
    return 'failed';
  }

  /**
   * 그 승인의 마지막 실행 기록이 '기다림'인가(ACTION_APPROVED waiting 참). 실행 도중(기다림을 아직 적지 않음)이거나 FAILED 뒤 다시 실행 중이면 거짓이다
   */
  #waitingMarked(c: FraudCaseRecord, approvalId: string): boolean {
    for (let i = c.events.length - 1; i >= 0; i--) {
      const e = c.events[i]!;
      if (e.detail?.approvalId !== approvalId) continue;
      if (e.kind === 'ACTION_APPROVED') return e.detail?.waiting === true;
      if (e.kind === 'ACTION_FAILED') return false;
    }
    return false;
  }

  async reject(approvalId: string, actor: FraudActionActor & { accountId: string }, reason: string): Promise<Record<string, unknown>> {
    const nowMs = this.d.now();
    const { r, c } = await this.#approvalWithCase(approvalId);
    await this.#assertDecidable(r, c, nowMs);
    if (actor.accountId === r.requestedBy || !(await this.#eligible(actor.accountId, actor.role))) {
      await this.#denied(actor, r, c, 'FRAUD_ACTION_REJECT');
      throw bareProblem('fraud-approver-ineligible', 403, actor.accountId === r.requestedBy ? '요청자는 반려할 수 없습니다' : '승인할 수 없는 사람입니다');
    }
    if (reason.trim() === '') throw bareProblem('approval-reason-required', 422, '반려 이유가 필요합니다');
    const priorDone = c.events.some((e) => e.kind === 'ACTION_EXECUTED');
    const next = this.#closedCase(c, priorDone ? 'ACTIONED' : 'INVESTIGATING', 'REJECTED', actor.accountId, nowMs);
    const approvalEvent: FraudCaseEventRecord = { seq: nextSeq(next.next), kind: 'ACTION_REJECTED', actorId: actor.accountId, note: reason, detail: { approvalId, reason, reasonKind: 'REJECTED' }, occurredAtMs: nowMs };
    const out = await this.d.approvals.setStatus({
      approvalId,
      status: 'REJECTED',
      from: ['PENDING_APPROVAL', 'FAILED'],
      approverId: actor.accountId,
      reason,
      closeReason: 'REJECTED',
      nowMs,
      case: { next: { ...next.next, events: [...next.next.events, approvalEvent] }, expectedVersion: c.version, events: [...next.events, approvalEvent], audit: { recordType: 'ADMIN_DATA_ACCESS', recordId: r.caseId, payload: { action: 'FRAUD_ACTION_REJECTED', approvalId, approverId: actor.accountId }, nowMs } },
    });
    if (!out.ok) throw bareProblem('approval-not-pending', 409, '승인 대기 중인 업무가 아닙니다');
    try {
      await this.#release(r.caseId, r.eventId, r.accountIds, actor.accountId, 'ACTION_CLOSED');
    } catch {
      await this.#note(c.caseId, 'LOCK_RELEASE_FAILED');
    }
    return this.#approvalView((await this.d.approvals.get(approvalId))!, (await this.d.store.getCase(r.caseId)) ?? next.next);
  }

  async withdraw(approvalId: string, actor: FraudActionActor & { accountId: string }, reason: string): Promise<Record<string, unknown>> {
    const nowMs = this.d.now();
    const r = await this.d.approvals.get(approvalId);
    if (!r) throw bareProblem('not-found', 404, '승인 업무를 찾을 수 없습니다');
    if (actor.accountId !== r.requestedBy) throw bareProblem('fraud-approver-ineligible', 403, '요청자만 철회할 수 있습니다');
    const c = await this.d.store.getCase(r.caseId);
    if (!c) throw bareProblem('not-found', 404, '사건을 찾을 수 없습니다');
    await this.#assertDecidable(r, c, nowMs);
    const priorDone = c.events.some((e) => e.kind === 'ACTION_EXECUTED');
    const next = this.#closedCase(c, priorDone ? 'ACTIONED' : 'INVESTIGATING', 'WITHDRAWN', actor.accountId, nowMs);
    const approvalEvent: FraudCaseEventRecord = { seq: nextSeq(next.next), kind: 'ACTION_REJECTED', actorId: actor.accountId, note: reason, detail: { approvalId, reason, closeReason: 'WITHDRAWN' }, occurredAtMs: nowMs };
    const out = await this.d.approvals.setStatus({
      approvalId,
      status: 'WITHDRAWN',
      from: ['PENDING_APPROVAL', 'FAILED'],
      closeReason: reason,
      nowMs,
      case: {
        next: { ...next.next, events: [...next.next.events, approvalEvent] },
        expectedVersion: c.version,
        events: [...next.events, approvalEvent],
        audit: { recordType: 'ADMIN_DATA_ACCESS', recordId: r.caseId, payload: { action: 'FRAUD_ACTION_WITHDRAWN', approvalId, requesterId: actor.accountId }, nowMs },
      },
    });
    if (!out.ok) throw bareProblem('approval-not-pending', 409, '승인 대기 중인 업무가 아닙니다');
    return this.#approvalView((await this.d.approvals.get(approvalId))!, (await this.d.store.getCase(r.caseId)) ?? next.next);
  }

  async receiveObjection(
    caseId: string,
    body: { appealId: string; accountId: string; party: 'PAYER' | 'HOLDER'; submittedAt: string },
  ): Promise<{ result: string; caseId: string; assigneeId: string }> {
    const nowMs = Date.parse(body.submittedAt);
    if (!Number.isFinite(nowMs)) throw bareProblem('invalid-time', 400, '접수 시각이 올바르지 않습니다');
    const c = await this.d.store.getCase(caseId);
    if (!c) throw bareProblem('not-found', 404, '사건을 찾을 수 없습니다');
    await this.#linkAppealAccount(body.appealId, body.accountId, c.caseId);
    // core support가 CS 처리함 APPEAL 건에 조사관(assignee)을 싣는다(R-T32 ④). 사건과 함께 돌려준다
    const target = { caseId: c.caseId, assigneeId: c.assigneeId };
    if (body.party === 'HOLDER') await this.#assertHolderMayState(c, body.accountId);
    else {
      // 조치 전 소명(R-T32 ①③)을 먼저 본다. 조치 뒤의 글은 아래 이의 접수로 넘긴다
      const appeal = this.#domain(() => receiveAppeal({ case: c, accountId: body.accountId, appealId: body.appealId, nowMs }));
      if (appeal.result === 'INVALID') throw bareProblem('fraud-case-state', 409, '소명을 접수할 수 없습니다');
      if (appeal.result !== 'NOT_APPEAL') {
        await this.#saveIntake(caseId, c, appeal, body.accountId);
        await this.#syncAppealCopy(appeal.next, body.accountId, body.party, nowMs);
        return { result: appeal.result, ...target };
      }
    }
    const r = this.#domain(() => receiveObjection({ case: c, accountId: body.accountId, party: body.party, appealId: body.appealId, nowMs }));
    if (r.result === 'INVALID') throw bareProblem('fraud-case-state', 409, '이의를 접수할 수 없습니다');
    await this.#saveIntake(caseId, c, r, body.accountId);
    if (r.result === 'ACCEPTED' || r.result === 'HOLDER_STATEMENT') await this.#syncAppealCopy(r.next, body.accountId, body.party, nowMs);
    return { result: r.result, ...target };
  }

  /**
   * 받은 사람도 결제자와 같은 기한 안에, 조치 전에 사정을 알릴 수 있다(forensic-replay §6.7.5 '받은 사람의 진술'). 안내가 전달되기 전에는 기한이 흐르지 않는다(ADR-0558)
   */
  async #assertHolderMayState(c: FraudCaseRecord, accountId: string): Promise<void> {
    if (c.status === 'CLEARED' || c.status === 'REVERSED') throw bareProblem('fraud-case-state', 409, '이 사건 상태에서는 받은 사람 진술을 받을 수 없습니다');
    const asked = requestedHolders(c).get(accountId);
    const dueAtMs = asked?.dueAtMs ?? c.appealDueAtMs;
    const running = !asked || ['DELIVERED', 'ANSWERED'].includes(appealNoticeOf(c, accountId).status);
    if (running && dueAtMs !== null && this.d.now() >= dueAtMs) throw bareProblem('fraud-case-state', 409, '소명 기한이 지났습니다');
    if (active(c).some((m) => m.accountId === accountId)) throw bareProblem('fraud-case-state', 409, '사건 계정은 받은 사람 진술을 낼 수 없습니다');
    const tickets = await this.d.tickets?.listForAction({ eventId: c.eventId, payerAccountIds: active(c).map((m) => m.accountId) });
    if (!asked && !tickets?.some((t) => t.holderAccountId === accountId)) throw bareProblem('fraud-case-state', 409, '이 사건의 받은 사람이 아닙니다');
  }

  /** 접수한 소명·이의를 사건에 쓰고, 기한이 지난 글이면 그 결과를 알린다 */
  async #saveIntake(caseId: string, c: FraudCaseRecord, intake: CaseChange & { readonly result: string }, accountId: string): Promise<void> {
    if (intake.next.version !== c.version) {
      const out = await this.d.store.updateCase(intake.next, c.version, intake.events, {});
      if (!out.ok) throw bareProblem('precondition-failed', 412, '다른 곳에서 먼저 고쳤습니다');
    }
    if (intake.result === 'EXPIRED') await this.d.notifier.objectionDecided({ eventId: c.eventId, caseId, accountId, decision: 'REJECTED', reason: '기한 경과', restrictionLifted: false });
  }

  /** 소명 접수·이의 접수 뒤 팬 화면 사본(sup:far)을 새 상태·판으로 다시 쓴다. 실패는 접수를 막지 않는다 */
  async #syncAppealCopy(c: FraudCaseRecord, accountId: string, party: 'PAYER' | 'HOLDER', nowMs: number): Promise<void> {
    if (!this.d.copies) return;
    const tickets = this.d.tickets ? await this.d.tickets.listForAction({ eventId: c.eventId, payerAccountIds: active(c).map((m) => m.accountId) }).catch(() => []) : [];
    const targets = lastActionTargets(c);
    try {
      await this.#writeActionCopies({ c, version: c.version, accounts: party === 'HOLDER' ? [] : [accountId], targets: tickets.length > 0 ? tickets : targets, results: lastActionResultRows(c), priority: allPriorityGrants(c) });
    } catch {
      // 사본 실패는 접수 결과를 바꾸지 않는다(다음 정비가 다시 쓴다)
    }
  }

  /**
   * 사유 FRAUD 예매 제한에 낸 소명(RESTRICTION)을 그 제한의 사건에 잇는다(R-T32 ⑥). 대상 계정이 다르면 없는 것과 같이 404다.
   * 사유 ABUSE 제한은 사건이 없어 남용 제한 쪽이 받고 결과만 준다(처리자·사건 ID 없음, ADR-0422 결정 4)
   */
  async receiveRestrictionAppeal(restrictionId: string, body: { appealId: string; accountId: string; submittedAt: string }): Promise<{ result: string; caseId?: string; assigneeId?: string }> {
    const abuse = await this.d.abuse?.abuseRestrictionOf(restrictionId);
    if (abuse) return this.d.abuse!.receiveAppeal(abuse, body);
    const target = await this.d.restrictionRows?.caseOfRestriction?.(restrictionId);
    if (!target || target.accountId !== body.accountId) throw bareProblem('not-found', 404, '소명 대상을 찾을 수 없습니다');
    return this.receiveObjection(target.caseId, { ...body, party: 'PAYER' });
  }

  async decideObjections(actor: FraudActionActor & { accountId: string }, c: FraudCaseRecord, decisions: readonly { accountId: string; decision: 'ACCEPTED' | 'REJECTED'; reason: string }[]): Promise<FraudCaseRecord> {
    const restricted = this.d.restrictions ? await this.d.restrictions.activeForCase(c.caseId) : [];
    const r = this.#domain(() => decideObjections({ case: c, decisions, nowMs: this.d.now(), reversalComplete: false, restrictedAccountIds: restricted.map((x) => x.accountId) }));
    let next = { ...r.next, events: r.next.events.map((e) => (e.kind === 'OBJECTION_DECIDED' && e.actorId === null ? { ...e, actorId: actor.accountId } : e)) };
    let events = r.events.map((e) => (e.kind === 'OBJECTION_DECIDED' && e.actorId === null ? { ...e, actorId: actor.accountId } : e));
    const granted: Record<string, unknown>[] = [];
    for (const d of decisions.filter((x) => x.decision === 'ACCEPTED' && !r.liftAccountIds.includes(x.accountId))) {
      const grants = await this.#priorityForAccount(c, c.caseId, d.accountId, actor.accountId);
      if (grants.length > 0) {
        granted.push(...grants);
        // 사건 기록의 기본 키는 (사건, 순번)이다. next에도 넣어야 다음 기록이 같은 순번을 받지 않는다
        const priorityEvent: FraudCaseEventRecord = { seq: nextSeq(next), kind: 'PRIORITY_GRANTED', actorId: actor.accountId, note: null, detail: { accountId: d.accountId, grants }, occurredAtMs: this.d.now() };
        next = { ...next, events: [...next.events, priorityEvent] };
        events = [...events, priorityEvent];
      }
    }
    if (granted.length > 0) await this.#openCompensations(c, granted, actor.accountId);
    const actioned = active(next).filter(notifiedOfAction);
    if (r.liftAccountIds.length === 0 && actioned.length > 0 && actioned.every((m) => m.objectionResult === 'ACCEPTED')) {
      next.events = next.events.filter((e) => !(e.kind === 'ACTIONED' && e.detail?.reason === 'OBJECTIONS_DECIDED'));
      events = events.filter((e) => !(e.kind === 'ACTIONED' && e.detail?.reason === 'OBJECTIONS_DECIDED'));
      next.status = 'REVERSED';
      next.outcomeLabel = 'HUMAN';
      next.closedAtMs = this.d.now();
      const reversed: FraudCaseEventRecord = { seq: nextSeq(next), kind: 'REVERSED', actorId: actor.accountId, note: null, detail: { reason: 'ALL_OBJECTIONS_ACCEPTED' }, occurredAtMs: this.d.now() };
      next = { ...next, events: [...next.events, reversed] };
      events.push(reversed);
    }
    if (r.liftAccountIds.length > 0) {
      const approvalId = randomUUID();
      const record: FraudApprovalRecord = {
        approvalId,
        caseId: c.caseId,
        eventId: c.eventId,
        action: 'LIFT_RESTRICTION',
        accountIds: r.liftAccountIds,
        targets: [],
        restrictionEndsAtMs: null,
        reason: '이의 인정',
        requestedBy: actor.accountId,
        requesterRole: actor.role,
        dueAtMs: addBusinessDays(this.#calendar, this.d.now(), ACTION_APPROVAL_BUSINESS_DAYS),
        status: 'PENDING_APPROVAL',
        requestedAtMs: this.d.now(),
        approverId: null,
        approvedAtMs: null,
        closeReason: null,
        approvals: [],
      };
      const event: FraudCaseEventRecord = { seq: nextSeq(next), kind: 'ACTION_REQUESTED', actorId: actor.accountId, note: null, detail: { approvalId, action: 'LIFT_RESTRICTION', accountIds: r.liftAccountIds, targets: [], restrictionEndsAt: null, eventId: c.eventId }, occurredAtMs: this.d.now() };
      next = { ...next, approvalId, events: [...next.events, event] };
      try {
        await this.d.approvals.request(record, { events: [...events, event], caseNext: next, expectedVersion: c.version });
      } catch (e) {
        throw approvalRequestError(e);
      }
    } else {
      const out = await this.d.store.updateCase(next, c.version, events, {});
      if (!out.ok) throw bareProblem('precondition-failed', 412, '다른 곳에서 먼저 고쳤습니다');
    }
    if (this.d.copies) {
      for (const d of decisions) {
        // 이용 제한 풀기 승인이 남은 인정은 승인 실행 때 우선 구매와 함께 다시 쓴다(판이 같아 덮이지 않게).
        if (d.decision === 'ACCEPTED' && r.liftAccountIds.length > 0) continue;
        await this.#writeActionCopies({
          c: next,
          version: next.version,
          accounts: [d.accountId],
          targets: lastActionTargets(next),
          results: lastActionResultRows(next),
          priority: granted.filter((g) => g.accountId === d.accountId),
          objection: { state: d.decision, note: d.reason },
        });
      }
    }
    try {
      for (const id of r.liftAccountIds) await this.d.notifier.objectionDecided({ eventId: c.eventId, caseId: c.caseId, accountId: id, decision: 'ACCEPTED', reason: decisions.find((d) => d.accountId === id)?.reason ?? '', restrictionLifted: false });
      for (const d of decisions) if (d.decision === 'REJECTED') await this.d.notifier.objectionDecided({ eventId: c.eventId, caseId: c.caseId, accountId: d.accountId, decision: 'REJECTED', reason: d.reason, restrictionLifted: false });
    } catch {
      await this.#note(c.caseId, 'NOTICE_FAILED');
    }
    return next;
  }

  /** 기한이 dueToMs까지인 열린 승인을 기한 순으로 끝까지 읽는다. 도는 사이 닫힌 행이 있어도 다음 쪽이 밀리지 않는다 */
  async *#openApprovalsDue(dueToMs: number): AsyncGenerator<FraudApprovalRecord> {
    let after: { dueAtMs: number; approvalId: string } | undefined;
    for (;;) {
      const page = await this.d.approvals.listDue({ status: ['PENDING_APPROVAL', 'FAILED'], dueToMs, ...(after ? { after } : {}), limit: SWEEP_PAGE });
      const last = page.at(-1);
      const next = last && { dueAtMs: last.dueAtMs, approvalId: last.approvalId };
      yield* page;
      if (!next || page.length < SWEEP_PAGE) return;
      after = next;
    }
  }

  async expireDue(nowMs: number): Promise<number> {
    let n = 0;
    for await (const r of this.#openApprovalsDue(nowMs)) {
      const c = await this.d.store.getCase(r.caseId);
      if (c && (await this.#expireApproval(r, c, nowMs))) n += 1;
    }
    for await (const c of allItems((p) => this.d.store.listCases(p))) await this.#releaseExpiredLocks(c, nowMs);
    return n;
  }

  /** 잠금 기한이나 입장 시작이 지난 계정의 풀림을 사건 기록에 한 번 남기고, 팬 화면 사본과 알림을 보낸다 */
  async #releaseExpiredLocks(c: FraudCaseRecord, nowMs: number): Promise<void> {
    const schedule = await this.#schedule(c.eventId);
    const entryOpensAtMs = schedule?.entryOpensAtMs ?? null;
    const entryStarted = entryOpensAtMs !== null && nowMs >= entryOpensAtMs;
    const pastDeadline = (m: FraudClusterMemberRecord): boolean => nowMs >= (m.lockExpiresAtMs ?? Infinity);
    const copiedKey = (m: FraudClusterMemberRecord): string => `${c.caseId}:${m.accountId}`;
    const due = active(c).filter((m) => m.lockExpiresAtMs !== null && (pastDeadline(m) || entryStarted));
    const uncopied = due.filter((m) => !this.#copied.has(copiedKey(m)));
    const pending = uncopied.filter((m) => !lockExpiryRecorded(c, m.accountId));
    // 기록만 남기고 사본을 보내기 전에 죽었을 수 있다. 풀림이 마지막 기록이면 같은 판으로 사본만 다시 보낸다(이미 받은 판은 core-svc가 버린다)
    const recorded = uncopied.filter((m) => !pending.includes(m));
    if (recorded.length > 0 && pending.length === 0 && c.events.at(-1)?.kind === 'LOCK_RELEASED') await this.#writeReleaseCopies(c, recorded);
    for (const m of recorded) this.#copied.add(copiedKey(m));
    if (pending.length === 0) return;
    const events: FraudCaseEventRecord[] = pending.map((m, i) => ({
      seq: nextSeq(c) + i,
      kind: 'LOCK_RELEASED',
      actorId: null,
      note: null,
      detail: { accountId: m.accountId, releaseReason: pastDeadline(m) ? 'MAX_DEADLINE' : 'ENTRY_STARTED' },
      occurredAtMs: nowMs,
    }));
    const next = { ...clone(c), version: c.version + 1, events: [...c.events, ...events] };
    const out = await this.d.store.updateCase(next, c.version, events, {});
    if (!out.ok) return;
    await this.#writeReleaseCopies(next, pending);
    for (const m of pending) {
      this.#copied.add(copiedKey(m));
      if (!pastDeadline(m)) continue;
      try {
        await this.d.notifier.transferLockReleased({ eventId: c.eventId, caseId: c.caseId, accountId: m.accountId });
      } catch {
        await this.#note(c.caseId, 'NOTICE_FAILED');
      }
    }
  }

  /** 풀린 계정의 팬 화면 사본(lockActive false)을 사건의 지금 판으로 보낸다 */
  async #writeReleaseCopies(c: FraudCaseRecord, members: readonly FraudClusterMemberRecord[]): Promise<void> {
    const accounts = members.map((m) => m.accountId);
    const targets = this.d.tickets ? await this.d.tickets.listForAction({ eventId: c.eventId, payerAccountIds: accounts }).catch(() => []) : [];
    await this.#writeActionCopies({ c, version: c.version, accounts, targets, results: lastActionResultRows(c), priority: allPriorityGrants(c) });
  }

  /** 결정하지 않은 사건의 취소 마감 경보를 맞추고(회차 단위), 승인 대기 중인 표 취소 요청은 사람에게도 알린다 */
  async notifyDeadlines(nowMs: number): Promise<number> {
    await this.#syncDeadlineAlerts(nowMs);
    let n = 0;
    const recipients = this.d.approverDirectory ? [...new Set(await this.d.approverDirectory.listEligible())] : [];
    for await (const r of this.#openApprovalsDue(nowMs + CANCEL_NOTICE_LEADS_MS[0]!)) {
      if (r.action !== 'CANCEL_TICKETS') continue;
      const c = await this.d.store.getCase(r.caseId);
      if (!c) continue;
      const lead = r.dueAtMs - nowMs;
      const wants = lead <= CANCEL_NOTICE_LEADS_MS[0]! && lead > CANCEL_NOTICE_LEADS_MS[1]! ? CANCEL_NOTICE_LEADS_MS[0]! : lead <= CANCEL_NOTICE_LEADS_MS[1]! && lead > 0 ? CANCEL_NOTICE_LEADS_MS[1]! : null;
      if (wants === null) continue;
      if (c.events.some((e) => e.kind === 'CANCEL_DEADLINE_NOTICE' && e.detail?.approvalId === r.approvalId && e.detail?.leadMs === wants)) continue;
      const ids = [...new Set([c.assigneeId, ...recipients])];
      await this.d.notifier.deadlineNotice({ eventId: c.eventId, caseId: c.caseId, approvalId: r.approvalId, leadMs: wants, recipients: ids });
      const seq = nextSeq(c);
      const out = await this.d.store.updateCase({ ...c, version: c.version + 1 }, c.version, [{ seq, kind: 'CANCEL_DEADLINE_NOTICE', actorId: null, note: null, detail: { approvalId: r.approvalId, leadMs: wants }, occurredAtMs: nowMs }], {});
      if (out.ok) n += 1;
    }
    return n;
  }

  async #syncDeadlineAlerts(nowMs: number): Promise<void> {
    if (!this.d.alerts?.syncCancelDeadlines) return;
    const cases: FraudCaseRecord[] = [];
    for await (const c of allItems((p) => this.d.store.listCases({ status: [...UNDECIDED_CASE_STATUSES], ...p }))) cases.push(c);
    await this.d.alerts.syncCancelDeadlines(cancelDeadlineAlertsOf(cases, nowMs));
  }

  async closeDueCases(nowMs: number): Promise<number> {
    let n = 0;
    for await (const c of allItems((p) => this.d.store.listCases({ status: ['ACTIONED'], ...p }))) {
      const open = c.approvalId ? await this.d.approvals.get(c.approvalId) : null;
      const r = this.#domain(() => closeActionedCaseIfDue({ case: c, nowMs, openApproval: open !== null && openStatuses.includes(open.status) }));
      if (!r.close) continue;
      const out = await this.d.store.updateCase(r.next, c.version, r.events, {});
      if (out.ok) n += 1;
    }
    return n;
  }

  /**
   * 예매 제한의 집행 사본(q:rst·s:rst)을 다시 보낸다(Q-T59 ⑤, docs/data.md `q:rst`, queue-admission §6).
   * 10분 [가정]마다 도는 작업이 부르고, 장애 전환으로 사본이 사라져도 ACTIVE 제한을 같은 판으로 다시 세운다.
   * identity 보관과 ops 행은 그대로이므로 여기서는 queue·purchase 두 사본만 쓴다. 하나가 실패해도 나머지를 계속한다.
   */
  async resendRestrictions(nowMs = this.d.now()): Promise<{ resent: number; failed: number }> {
    const dispatch = this.d.restrictionDispatch;
    if (dispatch) {
      // 보낼 사본이 있으면 직접 부르지 않고 같은 판으로 다시 넣은 뒤 한 바퀴 보낸다(ADR-0415). 못 보낸 것은 작업 워커가 잇는다
      await dispatch.rearm(nowMs);
      const t = await dispatch.run(nowMs);
      return { resent: t.applied, failed: t.retried + t.failed };
    }
    if (!this.d.restrictionRows?.listActive) return { resent: 0, failed: 0 };
    const rows = await this.d.restrictionRows.listActive(nowMs);
    let resent = 0;
    let failed = 0;
    // 행을 읽는 저장소면 계정마다 효력 제한 하나를 계정의 가장 큰 판(올리지 않음)으로 보낸다(ADR-0422 결정 7)
    const seen = new Set<string>();
    for (const r of rows) {
      if (seen.has(r.accountId)) continue;
      try {
        const c = await this.#accountCopy(r.accountId, r.restrictionId, nowMs);
        if (c) seen.add(r.accountId);
        await this.#setEnforcementCopies(enforcementCopyOf(c, { accountId: r.accountId, caseId: r.caseId, restrictionId: r.restrictionId, state: 'ACTIVE', version: r.version, untilMs: r.untilMs }, nowMs));
        resent += 1;
      } catch {
        failed += 1;
      }
    }
    return { resent, failed };
  }

  /** 난 결정을 팬의 소명 기록에 돌려준다(ADR-0625) */
  async reportAppealResults(nowMs = this.d.now()): Promise<{ reported: number; failed: number }> {
    return this.d.appealResults ? this.d.appealResults.run(nowMs) : { reported: 0, failed: 0 };
  }

  /** 예매 제한 보낼 사본 작업 워커 한 바퀴(10초 [가정], ADR-0415). 보낼 사본이 조립되지 않았으면 아무것도 하지 않는다 */
  async dispatchRestrictions(nowMs = this.d.now()): Promise<RestrictionDispatchTally> {
    return this.d.restrictionDispatch ? this.d.restrictionDispatch.run(nowMs) : { applied: 0, retried: 0, failed: 0, stale: 0 };
  }

  /** 소명 ID → 계정 링크를 접수보다 먼저 적는다(ops 0058, ADR-0415). 적지 못하면 접수하지 않고 503이다(부르는 쪽이 다시 낸다) */
  async #linkAppealAccount(appealId: string, accountId: string, caseId: string): Promise<void> {
    if (!this.d.appealAccounts) return;
    try {
      await this.d.appealAccounts.linkAppealAccount({ appealId, accountId, nowMs: this.d.now(), source: { kind: 'FRAUD_CASE', ref: caseId } });
    } catch {
      throw bareProblem('dependency-unavailable', 503, '소명 계정 기록을 남기지 못했습니다');
    }
  }

  async #expireApproval(r: FraudApprovalRecord, c: FraudCaseRecord, nowMs: number): Promise<boolean> {
    if (r.status !== 'PENDING_APPROVAL' && r.status !== 'FAILED') return false;
    const priorDone = c.events.some((e) => e.kind === 'ACTION_EXECUTED');
    const next = this.#closedCase(c, priorDone ? 'ACTIONED' : 'INVESTIGATING', 'EXPIRED', null, nowMs);
    const expiredEvent: FraudCaseEventRecord = { seq: nextSeq(next.next), kind: 'ACTION_EXPIRED', actorId: null, note: null, detail: { approvalId: r.approvalId, reason: 'EXPIRED' }, occurredAtMs: nowMs };
    const out = await this.d.approvals.setStatus({
      approvalId: r.approvalId,
      status: 'EXPIRED',
      from: ['PENDING_APPROVAL', 'FAILED'],
      closeReason: 'EXPIRED',
      nowMs,
      case: { next: { ...next.next, events: [...next.next.events, expiredEvent] }, expectedVersion: c.version, events: [...next.events, expiredEvent], audit: { recordType: 'ADMIN_DATA_ACCESS', recordId: r.caseId, payload: { action: 'FRAUD_ACTION_EXPIRED', approvalId: r.approvalId }, nowMs } },
    });
    if (out.ok) {
      try {
        await this.#release(r.caseId, r.eventId, r.accountIds, c.assigneeId, 'ACTION_CLOSED');
      } catch {
        await this.#note(c.caseId, 'LOCK_RELEASE_FAILED');
      }
    }
    return out.ok;
  }

  #closedCase(c: FraudCaseRecord, status: FraudCaseRecord['status'], reason: string, actorId: string | null, nowMs: number): { next: FraudCaseRecord; events: FraudCaseEventRecord[] } {
    const event: FraudCaseEventRecord = { seq: nextSeq(c), kind: 'ACTION_CLOSED', actorId, note: null, detail: { reason }, occurredAtMs: nowMs };
    return { next: { ...clone(c), status, version: c.version + 1, events: [...c.events, event] }, events: [event] };
  }

  #failedCase(c: FraudCaseRecord, r: FraudApprovalRecord, actorId: string, nowMs: number): CaseChange {
    const event: FraudCaseEventRecord = { seq: nextSeq(c), kind: 'ACTION_FAILED', actorId, note: null, detail: { approvalId: r.approvalId, action: r.action }, occurredAtMs: nowMs };
    return { next: { ...clone(c), version: c.version + 1, events: [...c.events, event] }, events: [event] };
  }

  /** 취소할 수 있는 표가 하나도 없던 조치: 실행 기록만 남기고 라벨 없이 사건을 닫는다 */
  #nothingCancelledCase(c: FraudCaseRecord, detail: Record<string, unknown>, nowMs: number, actorId: string): CaseChange {
    const executed: FraudCaseEventRecord = { seq: nextSeq(c), kind: 'ACTION_EXECUTED', actorId, note: null, detail, occurredAtMs: nowMs };
    const closed: FraudCaseEventRecord = { seq: executed.seq + 1, kind: 'ACTIONED', actorId, note: null, detail: { reason: 'NO_ACTIONABLE_TICKETS' }, occurredAtMs: nowMs };
    return { next: { ...clone(c), status: 'ACTIONED', outcomeLabel: 'NONE', closedAtMs: nowMs, version: c.version + 1, events: [...c.events, executed, closed] }, events: [executed, closed] };
  }

  #actionedCase(c: FraudCaseRecord, accounts: readonly string[], detail: Record<string, unknown>, nowMs: number, actorId: string): { next: FraudCaseRecord; events: FraudCaseEventRecord[] } {
    const next = clone(c);
    next.status = 'ACTIONED';
    next.outcomeLabel = 'BOT';
    next.version = c.version + 1;
    for (const m of next.members) if (accounts.includes(m.accountId)) m.actionNotifiedAtMs = nowMs;
    const event: FraudCaseEventRecord = { seq: nextSeq(c), kind: 'ACTION_EXECUTED', actorId, note: null, detail, occurredAtMs: nowMs };
    next.events = [...c.events, event];
    return { next, events: [event] };
  }

  /** 조치 결과·이의 판단 뒤 화면용 사본(PAYER·HOLDER)을 상태·조치 결과·우선 구매와 함께 쓴다(IR-04·05). */
  async #writeActionCopies(o: ActionCopyInput): Promise<void> {
    const copies = this.d.copies;
    if (!copies) return;
    // IR-05: 잠긴 표·가진 표 목록은 그 조치의 대상이 아니라 소명 요청 때 잠근 전체 목록이다.
    const allTickets = this.d.tickets ? await this.d.tickets.listForAction({ eventId: o.c.eventId, payerAccountIds: o.accounts }).catch(() => []) : [];
    for (const accountId of o.accounts) {
      const shown = { actionResult: payerActionResult(o, accountId), priorityPurchases: payerPriorityPurchases(o, accountId) };
      try {
        await copies.set(payerCopyOf(o, accountId, allTickets, shown));
      } catch {
        // 사본 실패는 조치 결과를 막지 않는다.
      }
    }
    for (const holder of holderOutcomesOf(o)) {
      try {
        await copies.set(holderCopyOf(o, holder, allTickets));
      } catch {
        // 위와 같다.
      }
    }
  }

  /**
   * 예매 제한의 화면용 사본(core-svc `sup:rst:{account}`)을 best-effort로 보낸다.
   * 집행 사본(q:rst·s:rst)과 달리 실패해도 조치·승인을 실패시키지 않는다(다시 보내기는 작업 워커 몫, docs/data.md §3, core.proto).
   * 사유·시작·끝·소명 기한은 ops DB booking_restriction 행에서 읽은 값을 쓰고, 행을 읽지 못한 조립(메모리)만 대신 채운다.
   */
  async #sendRestrictionView(i: {
    accountId: string;
    restrictionId: string;
    state: 'ACTIVE' | 'LIFTED';
    version: number;
    nowMs: number;
    /** 행을 읽지 못했을 때 실을 제한 끝(ACTIVE는 제한 끝, LIFTED는 푼 시각). */
    untilMs: number;
    row?: { reasonCode?: string; startsAtMs?: number; endsAtMs?: number; appealDueAtMs?: number };
  }): Promise<void> {
    const view = this.d.restrictions?.view;
    if (!view) return;
    try {
      await view.set({
        accountId: i.accountId,
        restrictionId: i.restrictionId,
        reasonCode: i.row?.reasonCode ?? FRAUD_RESTRICTION_REASON_CODE,
        state: i.state,
        startsAtMs: i.row?.startsAtMs ?? i.nowMs,
        endsAtMs: i.row?.endsAtMs ?? i.untilMs,
        // 새 행의 소명 기한은 시작 + 1일이다(DrizzleFraudRestrictions.insert의 now() + interval '1 day').
        appealDueAtMs: i.row?.appealDueAtMs ?? i.nowMs + DAY,
        version: i.version,
      });
    } catch (e) {
      // 화면용 사본 실패는 조치 결과를 막지 않는다.
      console.warn(JSON.stringify({ level: 'warn', kind: 'fraud-restriction-view', restrictionId: i.restrictionId, state: i.state, version: i.version, msg: e instanceof Error ? e.message : String(e) }));
    }
  }

  async #priorityForAccount(c: FraudCaseRecord, caseId: string, accountId: string, actorId: string): Promise<Record<string, unknown>[]> {
    if (!this.d.priority) return [];
    const ids: string[] = [];
    for (const e of c.events.filter((x) => x.kind === 'ACTION_EXECUTED')) {
      const results = Array.isArray(e.detail?.results) ? (e.detail!.results as any[]) : [];
      const targets = Array.isArray(e.detail?.targets) ? (e.detail!.targets as any[]) : [];
      for (const x of results) {
        if (x.outcome !== 'ACCEPTED') continue;
        const t = targets.find((y) => y.ticketId === x.ticketId);
        if (!t || t.payerAccountId !== accountId) continue;
        ids.push(x.ticketId);
      }
    }
    if (ids.length === 0) return [];
    const out = await this.d.priority.run({ caseId, accountId, eventId: c.eventId, cancelledTicketIds: ids, cancelledTicketId: ids[0]!, decision: 'ACCEPTED', actedBy: actorId });
    return out.grants.map((g, i) => ({ ...g, accountId, ...(g.ticketId ? {} : { ticketId: ids[i] ?? ids[0]! }) }));
  }

  async #reversalPriority(c: FraudCaseRecord, r: FraudApprovalRecord, accounts: readonly string[], actorId: string): Promise<Record<string, unknown>[]> {
    const all: Record<string, unknown>[] = [];
    for (const a of accounts) {
      const grants = await this.#priorityForAccount(c, r.caseId, a, actorId);
      all.push(...grants);
    }
    return all;
  }

  async #openCompensations(c: FraudCaseRecord, grants: readonly Record<string, unknown>[], actorId: string): Promise<void> {
    if (!this.d.compensation) return;
    const accountOf = (ticketId: string): string | null => {
      for (const e of c.events) {
        if (e.kind !== 'ACTION_EXECUTED') continue;
        const targets = Array.isArray(e.detail?.targets) ? (e.detail!.targets as { ticketId?: string; payerAccountId?: string }[]) : [];
        const found = targets.find((t) => t.ticketId === ticketId)?.payerAccountId;
        if (found) return found;
      }
      return null;
    };
    for (const g of grants) {
      const result = g.result;
      if (result !== 'NO_SEAT' && result !== 'ENTRY_STARTED') continue;
      const ticketId = String(g.ticketId ?? '');
      const accountId = accountOf(ticketId);
      if (!ticketId || !accountId) {
        await this.#note(c.caseId, 'COMPENSATION_ACCOUNT_UNKNOWN');
        continue;
      }
      try {
        await this.d.compensation.open({ caseId: c.caseId, eventId: c.eventId, accountId, ticketId, reason: result, actorId });
      } catch {
        await this.#note(c.caseId, 'COMPENSATION_CREATE_FAILED');
      }
    }
  }

  async #releaseDuringApproval(r: FraudApprovalRecord, accounts: readonly string[], actorId: string, reason: string, nowMs: number): Promise<void> {
    try {
      await this.#release(r.caseId, r.eventId, accounts, actorId, reason);
    } catch (e) {
      await this.d.approvals.setStatus({ approvalId: r.approvalId, status: 'FAILED', from: ['EXECUTING'], closeReason: 'FAILED', nowMs });
      throw e;
    }
  }

  async #release(caseId: string, eventId: string, accounts: readonly string[], actorId: string, releaseReason: string): Promise<void> {
    if (accounts.length === 0) return;
    try {
      const version = await this.d.store.nextLockVersion();
      await this.d.locks.release({ caseId, eventId, accountIds: accounts, version, actedBy: actorId, releaseReason });
    } catch {
      throw bareProblem('dependency-unavailable', 503, '양도 잠금을 풀지 못했습니다');
    }
  }

  async #relock(c: FraudCaseRecord, accounts: readonly string[], actorId: string): Promise<void> {
    if (accounts.length === 0) return;
    const expiries = accounts.map((id) => c.members.find((m) => m.accountId === id)?.lockExpiresAtMs).filter((x): x is number => x !== null && x !== undefined);
    const version = await this.d.store.nextLockVersion();
    await this.d.locks.set({ caseId: c.caseId, eventId: c.eventId, accountIds: accounts, version, expiresAtMs: expiries.length > 0 ? Math.max(...expiries) : this.d.now() + 14 * DAY, actedBy: actorId });
  }

  async #note(caseId: string, note: string): Promise<void> {
    try {
      const c = await this.d.store.getCase(caseId);
      if (!c) return;
      const event: FraudCaseEventRecord = { seq: nextSeq(c), kind: 'NOTE', actorId: null, note, detail: { note }, occurredAtMs: this.d.now() };
      await this.d.store.updateCase({ ...c, version: c.version + 1 }, c.version, [event], {});
    } catch {
      // 부수 효과 실패 기록도 실패하면 다음 정비에 맡긴다
    }
  }

  /** 이 요청의 대상 가운데 소명 요청이 전달됐다는 기록이 없는 사람. 풀기는 보지 않는다 */
  #undeliveredOf(r: FraudApprovalRecord, c: FraudCaseRecord, excludedAccounts: ReadonlySet<string> = new Set(), excludedTickets: ReadonlySet<string> = new Set()): string[] {
    if (r.action === 'LIFT_RESTRICTION') return [];
    const targets = r.targets.filter((t) => !excludedAccounts.has(t.payerAccountId) && !excludedTickets.has(t.ticketId));
    return [...new Set([...undeliveredAppealNotices(c, r.accountIds.filter((a) => !excludedAccounts.has(a))), ...undeliveredTargets(c, targets)])];
  }

  #assertNoticesDelivered(missing: readonly string[]): void {
    if (missing.length === 0) return;
    throw bareProblem('appeal-notice-not-delivered', 409, `소명 요청이 고객에게 전달됐다는 기록이 없어 조치할 수 없습니다(${missing.length}명). 전달되면 기한을 다시 세어 진행합니다`);
  }

  #domain<T>(fn: () => T): T {
    try {
      return fn();
    } catch (e) {
      throw asBareProblem(e);
    }
  }

  async #eligible(accountId: string, role: string): Promise<boolean> {
    if (role !== 'commander' || !this.d.approverIdentity) return false;
    try {
      const designations = await this.d.approverIdentity.designations(accountId);
      const revoked = (await this.d.approverIdentity.recentlyRevoked(accountId)).filter((x) => x.revokedAtMs > this.d.now() - 90 * DAY);
      return !designations.includes('PSEUDONYM_HANDLER') && !revoked.some((x) => x.kind === 'PSEUDONYM_HANDLER');
    } catch {
      return false;
    }
  }

  async #designations(accountId: string): Promise<readonly string[]> {
    if (!this.d.approverIdentity) throw bareProblem('fraud-approver-ineligible', 403, '승인할 수 없는 사람입니다');
    try {
      return await this.d.approverIdentity.designations(accountId);
    } catch {
      throw bareProblem('fraud-approver-ineligible', 403, '승인 자격을 확인할 수 없습니다');
    }
  }

  async #recentRevocations(accountId: string): Promise<readonly { kind: string; revokedAtMs: number }[]> {
    if (!this.d.approverIdentity) throw bareProblem('fraud-approver-ineligible', 403, '승인할 수 없는 사람입니다');
    try {
      return await this.d.approverIdentity.recentlyRevoked(accountId);
    } catch {
      throw bareProblem('fraud-approver-ineligible', 403, '승인 자격을 확인할 수 없습니다');
    }
  }

  /** 승인 업무 공통 칸(목록·상세). 사건을 보지 않는다. */
  #approvalBase(r: FraudApprovalRecord): Record<string, unknown> {
    return {
      approvalId: r.approvalId,
      kind: 'FRAUD_ACTION',
      targetRef: r.caseId,
      fraudAction: r.action,
      reasonCode: 'FRAUD_ACTION',
      reasonText: r.reason,
      requiredApprovals: 2,
      approvals: r.approvals,
      status: r.status,
      requestedBy: { adminAccountId: r.requestedBy, displayName: null, role: r.requesterRole ?? null },
      requestedAt: iso(r.requestedAtMs ?? r.nowMs ?? 0),
      // FAILED는 원인을 고친 뒤 같은 승인 ID로 다시 실행할 수 있다(openapi ApprovalRequest·승인 경로 6584, S-3)
      canApprove: r.status === 'PENDING_APPROVAL' || r.status === 'FAILED',
      dueAt: iso(r.dueAtMs),
      closeReason: r.closeReason,
      summaryViewedAt: null,
    };
  }

  /** 목록용 승인 업무. fraudCaseSummary는 null이고 사건의 묶음·고정 판을 읽지 않는다(openapi listOpsApprovalRequests). */
  #approvalListView(r: FraudApprovalRecord): Record<string, unknown> {
    return { ...this.#approvalBase(r), fraudCaseSummary: null };
  }

  async #approvalView(r: FraudApprovalRecord, c: FraudCaseRecord): Promise<Record<string, unknown>> {
    const targets = r.accountIds.map((accountId) => ({
      accountId,
      ticketIds: r.targets.filter((t) => t.payerAccountId === accountId).map((t) => t.ticketId),
      holderTicketIds: r.targets.filter((t) => t.payerAccountId === accountId && t.holderAccountId !== accountId).map((t) => t.ticketId),
      appealOutcome: c.members.find((m) => m.accountId === accountId)?.appealResult ?? 'NOT_REQUESTED',
    }));
    const cluster = await this.d.store.getCluster(c.clusterId).catch(() => null);
    const snapshot = await this.d.store.latestSnapshot(c.eventId).catch(() => null);
    const appealCounts = { accepted: 0, rejected: 0, expired: 0, submitted: 0, pending: 0 };
    for (const m of active(c)) {
      if (m.appealResult === 'ACCEPTED') appealCounts.accepted += 1;
      else if (m.appealResult === 'REJECTED') appealCounts.rejected += 1;
      else if (m.appealResult === 'EXPIRED') appealCounts.expired += 1;
      else if (m.appealResult === 'SUBMITTED') appealCounts.submitted += 1;
      else if (m.appealResult === 'PENDING') appealCounts.pending += 1;
    }
    return {
      ...this.#approvalBase(r),
      fraudCaseSummary: {
        caseId: c.caseId,
        eventId: c.eventId,
        reasonCategory: c.reasonCategory,
        accountCount: active(c).length,
        ticketCount: targets.reduce((n, t) => n + t.ticketIds.length, 0),
        purchaseCount: cluster?.purchaseCount ?? active(c).reduce((n, m) => n + m.ticketCount, 0),
        limitPerPerson: cluster?.limitPerPerson ?? 4,
        scoreBand: cluster?.scoreBand ?? 'HIGH',
        sharedAttributes: cluster?.sharedAttributes ?? [],
        signals: [...new Set(active(c).flatMap((m) => m.signals))],
        appealOutcome: this.#appealOutcome(c),
        appealNoticeMissingCount: this.#undeliveredOf(r, c).length,
        appealCounts,
        investigatorOpinion: c.investigatorOpinion,
        cancelDeadlineAt: iso(c.cancelDeadlineAtMs),
        snapshotHash: snapshot?.invHash ?? '',
        targets,
      },
    };
  }

  #appealOutcome(c: FraudCaseRecord): string {
    const results = active(c).map((m) => m.appealResult);
    if (results.length === 0) return 'NOT_REQUESTED';
    if (results.every((r) => r === 'ACCEPTED')) return 'ACCEPTED';
    if (results.every((r) => r === 'REJECTED' || r === 'EXPIRED')) return 'REJECTED';
    if (results.every((r) => r === 'NOT_REQUESTED')) return 'NOT_REQUESTED';
    if (results.every((r) => r === 'PENDING' || r === 'SUBMITTED')) return 'PENDING';
    return 'PARTIAL';
  }

  caseView(c: FraudCaseRecord, snapshot: FraudSnapshotRecord | null, entryOpensAtMs?: number | null): Record<string, unknown> {
    const locked = (m: FraudClusterMemberRecord): boolean =>
      m.removedAtMs === null &&
      m.lockExpiresAtMs !== null &&
      m.lockExpiresAtMs > this.d.now() &&
      (entryOpensAtMs === undefined || entryOpensAtMs === null || this.d.now() < entryOpensAtMs) &&
      m.appealResult !== 'ACCEPTED' &&
      c.status !== 'CLEARED';
    return {
      caseId: c.caseId,
      eventId: c.eventId,
      clusterId: c.clusterId,
      status: c.status,
      reasonCategory: c.reasonCategory,
      assigneeId: c.assigneeId,
      accountCount: active(c).length,
      ticketCount: active(c).reduce((n, m) => n + m.ticketCount, 0),
      appealDueAt: iso(c.appealDueAtMs),
      cancelDeadlineAt: iso(c.cancelDeadlineAtMs),
      transferLocked: active(c).some(locked),
      approvalId: c.approvalId,
      outcomeLabel: c.outcomeLabel,
      version: c.version,
      createdAt: iso(c.createdAtMs),
      closedAt: iso(c.closedAtMs),
      members: c.members.map((m) => ({
        accountId: m.accountId,
        ticketCount: m.ticketCount,
        signals: m.signals,
        addedBy: m.addedBy,
        removed: m.removedAtMs !== null,
        appealResult: m.appealResult,
        appealDueAt: iso(m.appealDueAtMs),
        objectionResult: m.objectionResult ?? 'NONE',
        objectionDueAt: iso(objectionWindowEndMs(m)),
        transferLocked: locked(m),
        lockExpiresAt: iso(m.lockExpiresAtMs),
        appealNotice: appealNoticeOf(c, m.accountId),
      })),
      appealOutcome: this.#appealOutcome(c),
      investigatorOpinion: c.investigatorOpinion,
      evidenceBundleIds: [],
      events: c.events.map((e) => ({ seq: e.seq, kind: e.kind, actorId: e.actorId, note: e.note, detail: e.detail, occurredAt: iso(e.occurredAtMs), occurredAtMs: e.occurredAtMs })),
      ...(snapshot ? { snapshot: { version: snapshot.version, frozenAt: iso(snapshot.frozenAtMs), invHash: snapshot.invHash, late: snapshot.late } } : {}),
    };
  }

  async #schedule(eventId: string): Promise<{ entryOpensAtMs: number | null; saleEndsAtMs: number } | null> {
    try {
      const s = await this.d.schedule.get(eventId);
      return s ? { entryOpensAtMs: s.entryOpensAtMs ?? null, saleEndsAtMs: s.saleEndsAtMs } : null;
    } catch {
      return null;
    }
  }
}
