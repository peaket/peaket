// 취소 남용 표시의 사람 확인 예매 제한·소명 풀기(F-06-4 남은 몫 2026-12-04, GAT-310, R-T13 ①~⑥, ADR-0422 결정 1·4, FR-061, POL-038 ⑤).
// 정본: docs/features/transfer-refund.md §3.2 '예매 제한(남용)' 행, §7.1 '남용 표시' 행·'소명이 들어오는 길', §7.2 T14~T16, ADR-0422 결정 4.
// - 표시: CS 처리함이 남용 표시 건(ABUSE_FLAG, 대상 = 계정)을 열면 flagReceived가 확인 승인 업무 BOOKING_RESTRICTION(reason_code ABUSE_FLAG, 대상 = 건 ID,
//   요청자 시스템, 승인 cs_lead 1인, 만료 요청 + 5영업일 [가정])을 하나 만든다. 그 계정에 끝나지 않은 ACTIVE 제한(사유 무관)이 이미 있으면 건만 열고 시스템이 바로 해결한다.
// - 확인(걸기): cs_lead가 재인증해 승인하면 사유 ABUSE 제한(끝 실행 + 30일·소명 기한 실행 + 3일 [가정], confirmed_by 승인자)을 두 곳에 걸고(identity CI 보관은 사유 FRAUD만이라
//   부르지 않는다) 두 곳 반영 뒤 Done이다. 반영을 기다리면 EXECUTING이고 FraudActions.settleRestrictionExecutions가 같은 마무리를 부른다(ADR-0422 결정 1).
//   실행 때 그새 생긴 ACTIVE 제한이 있으면 새 제한 없이 DONE이고 건을 같은 메모로 해결한다. 반려도 cs_lead만 하고 제한 없이 건을 해결한다.
// - 소명(풀기): 사유 ABUSE 제한의 소명을 계정 → 끝남 → 기한 차례로 대조해 SUBMITTED면 풀기 승인 업무(reason_code APPEAL, 대상 = 소명 ID)를 하나 만든다.
//   cs_lead가 승인하면 LIFTED(판 = 계정의 가장 큰 판 + 1)로 두 곳에서 풀린 뒤 Done이고 소명 건을 해결한다. 반려하면 제한을 두고 소명 건을 해결한다.
// - 겹친 제한(ADR-0422 결정 7, 구현 리뷰 IR-02): 남용 제한 쓰기는 저장소가 계정 잠금 안에서 활성 검사와 함께 하고(그새 생긴 ACTIVE 제한이 있으면 쓰지 않는다),
//   집행 사본·화면용 사본은 그 계정의 효력 제한(남은 FRAUD 제한 등)을 계정의 가장 큰 판으로 싣는다.
// - Done의 차례: 건 해결(이미 해결됐으면 그대로) → 승인 DONE(비교 뒤 바꾸기, 한 번만) → 커밋 뒤 화면용 사본·실행 실패 건 닫기(한 번만, 실패는 경고만).
//   건 해결이 실패하면 승인은 EXECUTING에 남아 다음 마무리가 다시 한다.
import { ProblemError } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import type { ApprovalReauthVerifier, OpsActor } from '../../payouts/index.js';
import { addBusinessDays, weekendOnlyCalendar, type AbuseConfirmations, type ApprovalFailureCases, type BusinessCalendar } from '../../cases/index.js';
import {
  ABUSE_APPEAL_DAYS,
  ABUSE_APPROVAL_BUSINESS_DAYS,
  ABUSE_RESTRICTION_DAYS,
  ABUSE_RESTRICTION_REASON_CODE,
  ALREADY_RESTRICTED_NOTE,
  SYSTEM_REQUESTER,
  bookingRestrictionApprovalId,
  type AbuseCasePort,
  type AbuseRestrictionRows,
  type BookingRestrictionApproval,
  type BookingRestrictionApprovalStore,
  type BookingRestrictionReason,
} from '../domain/abuse-restriction.js';
import type { AuditChain } from '../../audit/index.js';
import type {
  AccountRestrictionCopy,
  AppealRecordsPort,
  FraudAppealAccounts,
  FraudBookingRestrictionView,
  FraudRestrictionCopies,
  FraudRestrictionRows,
  RestrictionExecutionSignals,
  RestrictionRowOfApproval,
} from '../domain/ports.js';
import type { RestrictionDispatch } from './restriction-dispatch.js';

const DAY = 86_400_000;
/** 예매 제한 승인의 처리 기한 1영업일(transfer-refund §7.1, ADR-0422 결정 1) */
const EXECUTION_BUSINESS_DAYS = 1;
const EXECUTION_DEADLINE = 'EXECUTION_DEADLINE';
const iso = (ms: number): string => new Date(ms).toISOString();
const APPROVER_ROLE = 'cs_lead';
/** 아직 승인·반려할 수 있는 상태 */
const OPEN_STATUSES: ReadonlySet<string> = new Set(['PENDING_APPROVAL', 'FAILED']);
const NOTES: Record<BookingRestrictionReason, { done: string; rejected: string }> = {
  ABUSE_FLAG: { done: '남용 기준을 확인해 예매 제한을 걸었음(시스템이 닫음)', rejected: '남용 표시 확인을 반려해 예매 제한을 걸지 않음(시스템이 닫음)' },
  APPEAL: { done: '소명을 받아들여 예매 제한을 풀었음(시스템이 닫음)', rejected: '소명을 받아들이지 않아 예매 제한을 유지함(시스템이 닫음)' },
  DIRECT_LIFT: { done: 'CS 책임자가 예매 제한을 풀었음', rejected: '예매 제한 풀기를 거둠' },
};

export interface AbuseRestrictionsDeps {
  readonly approvals: BookingRestrictionApprovalStore;
  readonly rows: FraudRestrictionRows & AbuseRestrictionRows;
  /** 보낼 사본(ops 0057). 없으면(메모리 조립) 직접 부르고 실패하면 FAILED다 */
  readonly restrictionDispatch?: Pick<RestrictionDispatch, 'sendAccount' | 'applied'>;
  readonly copies: { readonly queue: FraudRestrictionCopies; readonly purchase: FraudRestrictionCopies; readonly view?: FraudBookingRestrictionView };
  readonly cases: AbuseCasePort;
  readonly appealAccounts?: FraudAppealAccounts;
  readonly reauth?: ApprovalReauthVerifier;
  /** 소명 글(ADR-0625). 없으면 상세가 '읽지 못함'이다 */
  readonly appealRecords?: Pick<AppealRecordsPort, 'texts'>;
  readonly audit?: AuditChain;
  readonly failureCases?: Pick<ApprovalFailureCases, 'failed' | 'succeeded'>;
  readonly executionSignals?: RestrictionExecutionSignals;
  readonly calendar?: BusinessCalendar;
  readonly now: () => number;
  readonly log?: { warn(obj: object, msg: string): void };
}

type Outcome = 'done' | 'waiting' | 'failed';

export class AbuseRestrictions {
  constructor(private readonly d: AbuseRestrictionsDeps) {}

  get #calendar(): BusinessCalendar {
    return this.d.calendar ?? weekendOnlyCalendar;
  }

  /** 남용 표시 건을 받은 뒤(처음 연 건·열린 건): 확인 승인 업무를 하나 만들거나, 이미 제한 중이면 건을 바로 해결한다 */
  async flagReceived(c: { readonly caseId: string; readonly targetRef: string; readonly status: string }, nowMs: number): Promise<void> {
    if (c.status === 'RESOLVED') return;
    const approvalId = bookingRestrictionApprovalId('ABUSE_FLAG', c.caseId);
    if (await this.d.approvals.get(approvalId)) return;
    if ((await this.d.rows.activeOfAccount(c.targetRef, nowMs)).length > 0) {
      // 계정 단위 사본은 판이 큰 하나만 따르므로 짧은 ABUSE가 긴 FRAUD 제한을 덮지 않게 한다(ADR-0422 결정 4)
      await this.d.cases.resolveAsSystem(c.caseId, ALREADY_RESTRICTED_NOTE, nowMs);
      return;
    }
    await this.#request('ABUSE_FLAG', c.caseId, c.targetRef, '취소 남용 기준(지난 30일 고객 취소 50장) 확인', nowMs);
  }

  /** 현장 확인 건을 넘길 때 CS 처리함이 쓰는 면(GAT-310, ADR-0532 결정 3·5·6) */
  readonly confirmations: AbuseConfirmations = {
    restricted: async (accountId, nowMs) => (await this.d.rows.activeOfAccount(accountId, nowMs)).length > 0,
    closed: async (abuseCaseId, nowMs) => {
      const r = await this.d.approvals.get(bookingRestrictionApprovalId('ABUSE_FLAG', abuseCaseId));
      if (!r) return false;
      return r.status !== 'EXECUTING' && (!OPEN_STATUSES.has(r.status) || nowMs >= r.dueAtMs);
    },
    requestIn: (tx, i) => this.#request('ABUSE_FLAG', i.abuseCaseId, i.accountId, i.reasonText, i.nowMs, { requestedBy: i.requestedBy, requesterRole: i.requesterRole, tx }),
  };

  /** 그 제한 ID가 사유 ABUSE 제한이면 그 행(소명 경로가 이쪽으로 넘길지 본다). 아니면 undefined */
  async abuseRestrictionOf(restrictionId: string): Promise<RestrictionRowOfApproval | undefined> {
    const row = await this.d.rows.restrictionOf(restrictionId);
    return row?.reasonCode === ABUSE_RESTRICTION_REASON_CODE ? row : undefined;
  }

  /** 사유 ABUSE 제한의 소명(core support → ops 내부). 계정 → 끝남 → 기한 차례로 대조하고, 기한 안이면 풀기 승인 업무를 하나 만든다 */
  async receiveAppeal(row: RestrictionRowOfApproval, body: { appealId: string; accountId: string; submittedAt: string }): Promise<{ result: string }> {
    if (row.accountId !== body.accountId) throw new ProblemError({ type: 'not-found', detail: '소명 대상을 찾을 수 없습니다' });
    const at = Date.parse(body.submittedAt);
    if (!Number.isFinite(at)) throw new ProblemError({ type: 'invalid-time', detail: '접수 시각이 올바르지 않습니다' });
    // 소명 건의 병합 막기가 이 계정을 싣는다(ADR-0415 결정 2). 적지 못하면 접수하지 않는다
    if (this.d.appealAccounts) {
      try {
        await this.d.appealAccounts.linkAppealAccount({ appealId: body.appealId, accountId: body.accountId, nowMs: this.d.now(), source: { kind: 'RESTRICTION_APPROVAL', ref: bookingRestrictionApprovalId('APPEAL', body.appealId) } });
      } catch {
        throw new ProblemError({ type: 'dependency-unavailable', detail: '소명 계정 기록을 남기지 못했습니다' });
      }
    }
    if (row.status !== 'ACTIVE' || row.untilMs <= at) return { result: 'INVALID' };
    if (row.appealDueAtMs === undefined || at >= row.appealDueAtMs) return { result: 'EXPIRED' };
    await this.#request('APPEAL', body.appealId, body.accountId, '예매 제한 소명 확인', this.d.now());
    return { result: 'SUBMITTED' };
  }

  async #request(
    reason: BookingRestrictionReason,
    targetRef: string,
    accountId: string,
    text: string,
    nowMs: number,
    by: { requestedBy: string; requesterRole: string; tx?: unknown } = { requestedBy: SYSTEM_REQUESTER, requesterRole: 'system' },
  ): Promise<void> {
    const request: BookingRestrictionApproval = {
      approvalId: bookingRestrictionApprovalId(reason, targetRef),
      reasonCode: reason,
      targetRef,
      targetAccountId: accountId,
      reasonText: text,
      requestedBy: by.requestedBy,
      requesterRole: by.requesterRole,
      status: 'PENDING_APPROVAL',
      dueAtMs: addBusinessDays(this.#calendar, nowMs, ABUSE_APPROVAL_BUSINESS_DAYS),
      executionDueAtMs: null,
      approverId: null,
      closeReason: null,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
      version: 1,
    };
    await this.d.approvals.insert(request, by.tx);
  }

  async exists(approvalId: string): Promise<boolean> {
    return (await this.d.approvals.get(approvalId)) !== null;
  }

  async list(filter: { status?: readonly string[] | undefined; awaitingMyApproval?: boolean | undefined; requestedByMe?: boolean | undefined; limit: number }, actor: OpsActor): Promise<{ items: Record<string, unknown>[] }> {
    // 승인·반려하는 역할(cs_lead)이 아니면 자기가 넘긴 업무만 본다. 저장소에서 걸러야 남의 업무에 밀려 내 줄이 빠지지 않는다
    const isOnlyMine = filter.requestedByMe === true || actor.role !== APPROVER_ROLE;
    const rows = await this.d.approvals.list({ ...(filter.status ? { status: filter.status } : {}), ...(isOnlyMine ? { requesterId: actor.accountId } : {}), limit: filter.limit });
    return { items: rows.filter((r) => !filter.awaitingMyApproval || this.#canApprove(r, actor)).map((r) => this.view(r, actor)) };
  }

  async get(approvalId: string, actor: OpsActor): Promise<Record<string, unknown>> {
    const r = await this.d.approvals.get(approvalId);
    // 볼 수 없는 사람에게는 없는 업무와 같은 답을 준다(openapi getOpsApprovalRequest)
    if (!r || (actor.role !== APPROVER_ROLE && r.requestedBy !== actor.accountId)) throw new ProblemError({ type: 'not-found', detail: '승인 업무를 찾을 수 없습니다' });
    const view = this.view(r, actor);
    return r.reasonCode === 'APPEAL' && actor.role === APPROVER_ROLE ? { ...view, restrictionAppeal: await this.#appealText(r, actor) } : view;
  }

  /** 판단할 cs_lead에게 소명 글을 보이고, 읽은 사람을 글 없이 감사 기록에 남긴다 */
  async #appealText(r: BookingRestrictionApproval, actor: OpsActor): Promise<{ submittedAt: string | null; body: string | null; bodyUnavailable: boolean }> {
    const found = await this.d.appealRecords?.texts([r.targetRef]).catch((err: unknown) => {
      this.d.log?.warn({ event: 'restriction-appeal-read-failed', err: err instanceof Error ? err.name : 'unknown' }, '예매 제한 소명 글을 읽지 못했다');
      return undefined;
    });
    const text = found?.get(r.targetRef);
    if (!text) return { submittedAt: null, body: null, bodyUnavailable: true };
    await this.d.audit?.append({ recordType: 'RESTRICTION_APPEAL_VIEWED', recordId: r.approvalId, payload: { actorRef: actor.accountId, role: actor.role }, nowMs: this.d.now() });
    return { submittedAt: iso(text.submittedAtMs), body: text.body, bodyUnavailable: false };
  }

  /** openapi ApprovalRequest 모양. 계정 ID는 싣지 않는다 */
  view(r: BookingRestrictionApproval, actor: OpsActor): Record<string, unknown> {
    return {
      approvalId: r.approvalId,
      kind: 'BOOKING_RESTRICTION',
      targetRef: r.targetRef,
      amount: 0,
      reasonCode: r.reasonCode,
      reasonText: r.reasonText,
      requiredApprovals: 1,
      approvals: r.approverId ? [r.approverId] : [],
      status: r.status,
      requestedBy: { adminAccountId: r.requestedBy, displayName: null, role: r.requesterRole },
      requestedAt: iso(r.createdAtMs),
      canApprove: this.#canApprove(r, actor),
      dueAt: iso(r.dueAtMs),
      closeReason: r.closeReason,
      version: r.version,
    };
  }

  #canApprove(r: BookingRestrictionApproval, actor: OpsActor): boolean {
    return OPEN_STATUSES.has(r.status) && actor.role === APPROVER_ROLE && r.requestedBy !== actor.accountId;
  }

  /** 현장 확인 건을 넘긴 사람은 그 표시를 스스로 승인·반려하지 못한다(ADR-0532 결정 5) */
  #assertNotRequester(r: BookingRestrictionApproval, actor: OpsActor): void {
    if (r.requestedBy === actor.accountId) throw new ProblemError({ type: 'approval-self-not-allowed' });
  }

  /** 만료 시각이 지났으면 EXPIRED로 닫고 409(건은 열린 채 둔다, ADR-0422 결정 4) */
  async #assertOpen(r: BookingRestrictionApproval, ifMatch: string | undefined, nowMs: number): Promise<void> {
    if (ifMatch !== undefined) {
      const raw = ifMatch.replace(/^W\//, '').replaceAll('"', '').trim();
      if (raw !== String(r.version)) throw new ProblemError({ type: 'precondition-failed', detail: '다른 사람이 먼저 바꿨습니다' });
    }
    if ((r.status === 'PENDING_APPROVAL' || r.status === 'FAILED') && nowMs >= r.dueAtMs) {
      await this.d.approvals.setStatus({ approvalId: r.approvalId, status: 'EXPIRED', from: ['PENDING_APPROVAL', 'FAILED'], closeReason: 'DEADLINE_PASSED', nowMs });
      throw new ProblemError({ type: 'approval-not-pending', detail: '승인 기한이 지났습니다' });
    }
    if (r.status !== 'PENDING_APPROVAL' && r.status !== 'FAILED') throw new ProblemError({ type: 'approval-not-pending' });
  }

  async approve(approvalId: string, actor: OpsActor, reauthToken: string | undefined, reason: string | undefined, ifMatch: string | undefined): Promise<Record<string, unknown>> {
    const nowMs = this.d.now();
    const r = await this.d.approvals.get(approvalId);
    if (!r) throw new ProblemError({ type: 'not-found', detail: '승인 업무를 찾을 수 없습니다' });
    await this.#assertOpen(r, ifMatch, nowMs);
    if (actor.role !== APPROVER_ROLE) throw new ProblemError({ type: 'approval-role-required', detail: 'cs_lead만 예매 제한을 확인할 수 있습니다' });
    this.#assertNotRequester(r, actor);
    await this.#assertReauthenticated(actor, reauthToken);
    await this.#run(r, actor.accountId, reason?.trim() || null, nowMs);
    return this.view((await this.d.approvals.get(approvalId))!, actor);
  }

  /**
   * CS 책임자가 소명을 기다리지 않고 남용 제한을 스스로 푼다(SCR-045 ⑦, ADR-0679). 재인증과 사유가 있어야 한다.
   * 승인 업무 한 줄로 남겨, 두 곳 반영을 기다리거나 다시 보내는 일을 소명 풀기와 같은 길로 한다. 부정 예매 제한은 사건에서 두 사람이 푼다
   */
  async liftDirectly(i: { restrictionId: string; reason: string; actor: OpsActor; reauthToken: string | undefined }): Promise<'LIFTED' | 'APPLYING'> {
    const { restrictionId, actor } = i;
    if (actor.role !== APPROVER_ROLE) throw new ProblemError({ type: 'approval-role-required', detail: 'cs_lead만 예매 제한을 풀 수 있습니다' });
    await this.#assertReauthenticated(actor, i.reauthToken);
    const nowMs = this.d.now();
    const row = await this.d.rows.restrictionOf(restrictionId);
    if (!row) throw new ProblemError({ type: 'not-found', detail: '예매 제한을 찾을 수 없습니다' });
    if (row.reasonCode !== ABUSE_RESTRICTION_REASON_CODE) throw new ProblemError({ type: 'booking-restriction-needs-case' });
    const approvalId = bookingRestrictionApprovalId('DIRECT_LIFT', restrictionId);
    // 앞서 풀다 실패한 업무가 있으면 그것을 이어서 한다(제한은 이미 풀림으로 적혔을 수 있다)
    const isRetry = (await this.d.approvals.get(approvalId))?.status === 'FAILED';
    if (!isRetry && (row.status !== 'ACTIVE' || row.untilMs <= nowMs)) throw new ProblemError({ type: 'booking-restriction-ended' });
    await this.#request('DIRECT_LIFT', restrictionId, row.accountId, i.reason.trim(), nowMs, { requestedBy: actor.accountId, requesterRole: APPROVER_ROLE });
    await this.#run((await this.d.approvals.get(approvalId))!, actor.accountId, i.reason.trim(), nowMs);
    const status = (await this.d.approvals.get(approvalId))!.status;
    if (status === 'FAILED') throw new ProblemError({ type: 'dependency-unavailable', detail: '예매 제한을 지금 풀지 못했습니다' });
    return status === 'DONE' ? 'LIFTED' : 'APPLYING';
  }

  async #assertReauthenticated(actor: OpsActor, token: string | undefined): Promise<void> {
    if (!this.d.reauth || !token) throw new ProblemError({ type: 'reauth-required', detail: '재인증이 필요합니다' });
    let verified: { accountId: string };
    try {
      verified = await this.d.reauth.verify(token, { sessionId: actor.sessionId ?? '', act: 'APPROVAL' });
    } catch {
      throw new ProblemError({ type: 'reauth-required', detail: '재인증이 필요합니다' });
    }
    if (verified.accountId !== actor.accountId) throw new ProblemError({ type: 'reauth-required', detail: '재인증이 필요합니다' });
  }

  /** 업무를 잡아 실행하고 결과를 상태로 적는다 */
  async #run(r: BookingRestrictionApproval, approverId: string, decision: string | null, nowMs: number): Promise<void> {
    const { approvalId } = r;
    const claimed = await this.d.approvals.setStatus({
      approvalId,
      status: 'EXECUTING',
      from: ['PENDING_APPROVAL', 'FAILED'],
      executionDueAtMs: addBusinessDays(this.#calendar, nowMs, EXECUTION_BUSINESS_DAYS),
      nowMs,
    });
    if (!claimed) throw new ProblemError({ type: 'approval-not-pending' });
    const outcome = await this.#execute(r, approverId, nowMs);
    if (outcome.kind === 'noop') {
      await this.#finish(r, { approverId, reason: decision, nowMs, applied: undefined, note: outcome.note });
    } else if (outcome.kind === 'done') {
      await this.#finish(r, { approverId, reason: decision, nowMs, applied: outcome.row });
    } else if (outcome.kind === 'waiting') {
      // 승인 사실(승인자·사유)만 남기고 EXECUTING으로 기다린다. 마무리가 Done으로 끝낸다
      if (await this.d.approvals.setStatus({ approvalId, status: 'EXECUTING', from: ['EXECUTING'], approverId, reason: decision, nowMs })) this.d.executionSignals?.execution('BOOKING_RESTRICTION', 'waiting');
    } else {
      if (await this.d.approvals.setStatus({ approvalId, status: 'FAILED', from: ['EXECUTING'], approverId, reason: decision, closeReason: 'FAILED', nowMs })) await this.#executionFailed(approvalId, nowMs);
    }
  }

  async reject(approvalId: string, actor: OpsActor, reason: string, ifMatch: string | undefined): Promise<Record<string, unknown>> {
    const nowMs = this.d.now();
    const r = await this.d.approvals.get(approvalId);
    if (!r) throw new ProblemError({ type: 'not-found', detail: '승인 업무를 찾을 수 없습니다' });
    await this.#assertOpen(r, ifMatch, nowMs);
    // 반려도 승인 역할(cs_lead)만 한다. openapi 반려 경로는 commander도 받지만 이 종류의 승인 역할이 아니다(ADR-0422 결정 4)
    if (actor.role !== APPROVER_ROLE) throw new ProblemError({ type: 'approval-role-required', detail: 'cs_lead만 예매 제한 확인을 반려할 수 있습니다' });
    this.#assertNotRequester(r, actor);
    // openapi createOpsApprovalRequestRejection: 앞뒤 공백을 빼면 비는 사유는 400 invalid-body
    const text = reason.trim();
    if (text === '') throw new ProblemError({ type: 'invalid-body', detail: '반려 사유를 적어 주세요' });
    if (!(await this.d.approvals.setStatus({ approvalId, status: 'REJECTED', from: ['PENDING_APPROVAL', 'FAILED'], approverId: actor.accountId, closeReason: text, nowMs }))) {
      throw new ProblemError({ type: 'approval-not-pending' });
    }
    try {
      await this.#resolveCase(r, NOTES[r.reasonCode].rejected, nowMs);
    } catch (err) {
      this.d.log?.warn({ event: 'abuse-restriction-case-resolve-failed', err: err instanceof Error ? err.name : 'unknown' }, '반려한 남용 제한 승인 업무의 건을 닫지 못했다');
    }
    return this.view((await this.d.approvals.get(approvalId))!, actor);
  }

  /** 승인 실행. 그 승인이 쓴 행이 있으면(다시 실행 T16) 같은 제한 ID·판으로 다시 보낸다 */
  async #execute(r: BookingRestrictionApproval, approverId: string, nowMs: number): Promise<{ kind: 'noop'; note: string } | { kind: Outcome; row: RestrictionRowOfApproval | undefined }> {
    let row: RestrictionRowOfApproval | undefined;
    try {
      const [prior] = (await this.d.rows.rowsOfApproval?.(r.approvalId)) ?? [];
      if (prior) {
        // 다시 실행(T16): 판을 올리지 않고 같은 판으로 보낼 사본을 다시 넣는다
        if (this.d.restrictionDispatch) await this.d.rows.requeue?.(prior.restrictionId, nowMs);
        row = prior;
      } else if (r.reasonCode === 'ABUSE_FLAG') {
        // 실행 때 다시 본다: 그새 생긴 ACTIVE 제한이 있으면 새 제한을 쓰지 않는다(ADR-0422 결정 4, 시험 리뷰 TR-09 ③)
        if ((await this.d.rows.activeOfAccount(r.targetAccountId, nowMs)).length > 0) return { kind: 'noop', note: ALREADY_RESTRICTED_NOTE };
        row = await this.d.rows.restrictAbuse({
          accountId: r.targetAccountId,
          restrictionId: randomUUID(),
          startsAtMs: nowMs,
          endsAtMs: nowMs + ABUSE_RESTRICTION_DAYS * DAY,
          appealDueAtMs: nowMs + ABUSE_APPEAL_DAYS * DAY,
          confirmedBy: approverId,
          approvalId: r.approvalId,
          nowMs,
        });
        // 위 검사 뒤 쓰기 전에 다른 제한이 커밋됐다: 저장소가 같은 계정 잠금 안의 검사로 쓰지 않았다(ADR-0422 결정 7)
        if (!row) return { kind: 'noop', note: ALREADY_RESTRICTED_NOTE };
      } else {
        const active = (await this.d.rows.activeOfAccount(r.targetAccountId, nowMs)).find((x) => x.reasonCode === ABUSE_RESTRICTION_REASON_CODE);
        // 풀 남용 제한이 없다(끝났거나 이미 풀림): 소명 건만 닫는다
        if (!active) return { kind: 'noop', note: NOTES[r.reasonCode].done };
        row = await this.d.rows.liftRestriction({ restrictionId: active.restrictionId, approvalId: r.approvalId, nowMs });
        if (!row) return { kind: 'noop', note: NOTES[r.reasonCode].done };
      }
    } catch (err) {
      this.d.log?.warn({ event: 'abuse-restriction-execute-failed', err: err instanceof Error ? err.name : 'unknown' }, '남용 제한 승인 실행이 실패했다');
      return { kind: 'failed', row };
    }
    return { kind: await this.#deliver(row, nowMs), row };
  }

  async #deliver(row: RestrictionRowOfApproval, nowMs: number): Promise<Outcome> {
    const state: 'ACTIVE' | 'LIFTED' = row.status === 'ACTIVE' ? 'ACTIVE' : 'LIFTED';
    if (this.d.restrictionDispatch) {
      try {
        return (await this.d.restrictionDispatch.sendAccount(row.accountId, row.version, nowMs)) ? 'done' : 'waiting';
      } catch {
        // 행과 보낼 사본은 커밋됐다. 작업 워커가 이어 보낸다
        return 'waiting';
      }
    }
    try {
      // 행을 읽는 저장소면 계정 사본(효력 제한, 없으면 이 행의 LIFTED·계정의 가장 큰 판)을 싣는다(ADR-0422 결정 7)
      const c = await this.#accountCopy(row, nowMs);
      const copy = c
        ? { accountId: row.accountId, restrictionId: c.restrictionId, state: c.state, version: c.version, untilMs: c.state === 'ACTIVE' ? c.endsAtMs : nowMs }
        : { accountId: row.accountId, restrictionId: row.restrictionId, state, version: row.version, untilMs: state === 'ACTIVE' ? row.untilMs : nowMs };
      await this.d.copies.queue.set(copy);
      await this.d.copies.purchase.set(copy);
      return 'done';
    } catch {
      return 'failed';
    }
  }

  /**
   * Done: 건 해결(이미 해결됐으면 그대로) → 승인 DONE(EXECUTING일 때만) → 커밋 뒤 화면용 사본·실행 실패 건 닫기(한 번만).
   * 건 해결이 실패하면 승인은 EXECUTING에 남아 다음 마무리가 다시 한다
   */
  async #finish(r: BookingRestrictionApproval, o: { approverId: string; reason: string | null; nowMs: number; applied: RestrictionRowOfApproval | undefined; note?: string }): Promise<boolean> {
    try {
      await this.#resolveCase(r, o.note ?? NOTES[r.reasonCode].done, o.nowMs);
    } catch (err) {
      this.d.log?.warn({ event: 'abuse-restriction-case-resolve-failed', err: err instanceof Error ? err.name : 'unknown' }, '남용 제한 승인의 건을 닫지 못했다(다음 마무리가 다시 한다)');
      return false;
    }
    if (!(await this.d.approvals.setStatus({ approvalId: r.approvalId, status: 'DONE', from: ['EXECUTING'], approverId: o.approverId, reason: o.reason, closeReason: null, nowMs: o.nowMs }))) return false;
    if (o.applied) await this.#sendView(o.applied, o.nowMs);
    try {
      await this.d.failureCases?.succeeded(r.approvalId, o.nowMs);
    } catch {
      // 닫기 실패는 Done을 바꾸지 않는다
    }
    this.d.executionSignals?.execution('BOOKING_RESTRICTION', 'done');
    return true;
  }

  async #resolveCase(r: BookingRestrictionApproval, note: string, nowMs: number): Promise<void> {
    if (r.reasonCode === 'ABUSE_FLAG') {
      await this.d.cases.resolveAsSystem(r.targetRef, note, nowMs);
      return;
    }
    // 스스로 푼 제한에는 닫을 건이 없다. 이어진 소명 건은 책임자가 그 건에서 닫는다
    if (r.reasonCode === 'DIRECT_LIFT') return;
    const open = await this.d.cases.findOpen('APPEAL', r.targetRef);
    if (open) await this.d.cases.resolveAsSystem(open.caseId, note, nowMs);
  }

  /** 그 계정의 지금 사본(효력 제한, 없으면 이 행의 LIFTED, 판은 계정의 가장 큰 판, ADR-0422 결정 7). 읽지 못하면 undefined */
  async #accountCopy(row: RestrictionRowOfApproval, nowMs: number): Promise<AccountRestrictionCopy | undefined> {
    try {
      return await this.d.rows.accountCopyOf?.({ accountId: row.accountId, restrictionId: row.restrictionId, nowMs });
    } catch {
      return undefined;
    }
  }

  /**
   * 화면용 사본(core sup:rst, SCR-002·017·042의 '예매 제한 중'·소명 기한). 집행 사본과 같은 효력 제한·같은 판이다(ADR-0422 결정 7 '화면용 사본').
   * 실패해도 Done은 그대로다
   */
  async #sendView(row: RestrictionRowOfApproval, nowMs: number): Promise<void> {
    const view = this.d.copies.view;
    if (!view) return;
    try {
      const c = await this.#accountCopy(row, nowMs);
      await view.set(
        c
          ? { accountId: row.accountId, restrictionId: c.restrictionId, reasonCode: c.reasonCode, state: c.state, startsAtMs: c.startsAtMs, endsAtMs: c.endsAtMs, appealDueAtMs: c.appealDueAtMs, version: c.version }
          : {
              accountId: row.accountId,
              restrictionId: row.restrictionId,
              reasonCode: row.reasonCode ?? ABUSE_RESTRICTION_REASON_CODE,
              state: row.status === 'ACTIVE' ? 'ACTIVE' : 'LIFTED',
              startsAtMs: row.startsAtMs ?? nowMs,
              endsAtMs: row.endsAtMs ?? row.untilMs,
              appealDueAtMs: row.appealDueAtMs ?? nowMs + ABUSE_APPEAL_DAYS * DAY,
              version: row.version,
            },
      );
    } catch (err) {
      this.d.log?.warn({ event: 'abuse-restriction-view-failed', err: err instanceof Error ? err.name : 'unknown' }, '남용 제한 화면용 사본을 보내지 못했다');
    }
  }

  async #executionFailed(approvalId: string, nowMs: number): Promise<void> {
    this.d.executionSignals?.execution('BOOKING_RESTRICTION', 'failed');
    try {
      // 실행 실패 건(category BOOKING_RESTRICTION, CS 건, 결과 기한 = 연 때 + 1영업일, ADR-0422 결정 1)
      await this.d.failureCases?.failed({ approvalId, kind: 'BOOKING_RESTRICTION', dueAtMs: addBusinessDays(this.#calendar, nowMs, EXECUTION_BUSINESS_DAYS) }, nowMs);
    } catch {
      // 건 열기 실패는 FAILED를 바꾸지 않는다
    }
  }

  /** 두 곳 반영을 기다리는 BOOKING_RESTRICTION 승인(처리 기한 차례) */
  async waitingExecutions(limit: number): Promise<BookingRestrictionApproval[]> {
    return this.d.approvals.waitingExecutions(limit);
  }

  /** 마무리 하나(FraudActions.settleRestrictionExecutions가 부른다, ADR-0422 결정 1) */
  async settleExecution(r: BookingRestrictionApproval, nowMs: number): Promise<'done' | 'waiting' | 'failed' | 'skip'> {
    const rows = (await this.d.rows.rowsOfApproval?.(r.approvalId)) ?? [];
    let done = rows.length > 0 && this.d.restrictionDispatch !== undefined;
    for (const row of rows) {
      if (!done) break;
      done = await this.d.restrictionDispatch!.applied(row.accountId, row.version);
    }
    if (done) return (await this.#finish(r, { approverId: r.approverId ?? SYSTEM_REQUESTER, reason: null, nowMs, applied: rows[0] })) ? 'done' : 'skip';
    if (r.executionDueAtMs === null || nowMs < r.executionDueAtMs) return 'waiting';
    if (!(await this.d.approvals.setStatus({ approvalId: r.approvalId, status: 'FAILED', from: ['EXECUTING'], closeReason: EXECUTION_DEADLINE, nowMs }))) return 'skip';
    await this.#executionFailed(r.approvalId, nowMs);
    return 'failed';
  }
}
