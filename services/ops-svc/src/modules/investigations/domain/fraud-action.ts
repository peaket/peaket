// F-04-13 부정 예매 조치 도메인(동결 로컬, LCH-270·LCH-280).
// 정본: docs/features/forensic-replay.md §6.7.4~§6.7.5, docs/features/transfer-refund.md §7.4.
// 순수 함수다. 시계·난수를 직접 쓰지 않고 받은 nowMs만 쓴다. 입력을 바꾸지 않는다.
import type { FraudCaseEventRecord, FraudCaseRecord, FraudCaseStatus, FraudClusterMemberRecord, InvestigationProblem } from './investigation.js';
import { undeliveredAppealNotices } from './appeal-notice.js';
import { activeMembers, nextSeqOf, problem } from './investigation.js';

export type FraudAction = 'CANCEL_TICKETS' | 'RESTRICT' | 'LIFT_RESTRICTION';
export type FraudApprovalStatus = 'PENDING_APPROVAL' | 'EXECUTING' | 'DONE' | 'FAILED' | 'REJECTED' | 'WITHDRAWN' | 'EXPIRED';
export type FraudObjectionResult = 'NONE' | 'SUBMITTED' | 'ACCEPTED' | 'REJECTED';

export const RESTRICTION_MAX_MS = 365 * 86_400_000;
export const ACTION_APPROVAL_BUSINESS_DAYS = 5;
export const OBJECTION_WINDOW_MS = 30 * 86_400_000;
export const CANCEL_NOTICE_LEADS_MS: readonly number[] = [12 * 3_600_000, 2 * 3_600_000];

/** 아직 결정하지 않은 사건의 상태(조사 중·소명 대기·결정 대기, control-tower §9.2 '취소 마감 알림') */
export const UNDECIDED_CASE_STATUSES: readonly FraudCaseStatus[] = ['INVESTIGATING', 'APPEAL_PENDING', 'DECISION_PENDING'];

/** 회차마다 취소 마감 12시간 안이면 SEV3, 2시간 안이면 SEV2. 마감이 지난 회차는 넣지 않는다(표 취소를 더 할 수 없다) */
export function cancelDeadlineAlertsOf(
  cases: readonly Pick<FraudCaseRecord, 'eventId' | 'status' | 'cancelDeadlineAtMs'>[],
  nowMs: number,
): { eventId: string; severity: 'SEV2' | 'SEV3'; caseCount: number }[] {
  const byEvent = new Map<string, { eventId: string; severity: 'SEV2' | 'SEV3'; caseCount: number }>();
  for (const c of cases) {
    const left = c.cancelDeadlineAtMs - nowMs;
    if (!UNDECIDED_CASE_STATUSES.includes(c.status) || left <= 0 || left > CANCEL_NOTICE_LEADS_MS[0]!) continue;
    const severity = left <= CANCEL_NOTICE_LEADS_MS[1]! ? 'SEV2' : 'SEV3';
    const seen = byEvent.get(c.eventId);
    if (!seen) byEvent.set(c.eventId, { eventId: c.eventId, severity, caseCount: 1 });
    else byEvent.set(c.eventId, { eventId: c.eventId, severity: seen.severity === 'SEV2' ? 'SEV2' : severity, caseCount: seen.caseCount + 1 });
  }
  return [...byEvent.values()];
}
export const ACTION_EXPIRY_MS = 5 * 86_400_000;

export interface FraudTicketRef {
  readonly ticketId: string;
  readonly payerAccountId: string;
  readonly holderAccountId: string;
  readonly status: string;
  readonly entryRecorded: boolean;
}

export interface FraudCancelTarget {
  readonly ticketId: string;
  readonly expectedHolderAccountId: string;
}

const cloneMember = (m: FraudClusterMemberRecord): FraudClusterMemberRecord => ({ ...m, signals: [...m.signals] });
const cloneCase = (c: FraudCaseRecord): FraudCaseRecord => ({
  ...c,
  members: c.members.map(cloneMember),
  events: c.events.map((e) => ({ ...e, detail: e.detail ? { ...e.detail } : null })),
});
const assertTime = (name: string, v: number): void => {
  if (!Number.isFinite(v)) throw problem('invalid-time', 400, `${name}이 유한한 밀리초가 아닙니다`);
};

interface ActionRequest {
  readonly case: FraudCaseRecord;
  readonly nowMs: number;
  readonly action: FraudAction;
  readonly accountIds: readonly string[];
  readonly ticketIds?: readonly string[];
  readonly restrictionEndsAtMs?: number | null;
  readonly openApproval: boolean;
  readonly priorActionDone: boolean;
  readonly tickets: readonly FraudTicketRef[];
  readonly restrictedAccountIds?: readonly string[];
}

/** 이용 제한 끝(주지 않으면 1년 뒤). 표 취소는 제한이 없어 취소 마감만 보고 null이다 */
function requestedRestrictionEnd(o: ActionRequest): number | null {
  if (o.action === 'CANCEL_TICKETS') {
    if (o.nowMs >= o.case.cancelDeadlineAtMs) throw problem('cancel-deadline-passed', 409, '취소 마감이 지났습니다');
    return null;
  }
  const end = o.restrictionEndsAtMs ?? o.nowMs + RESTRICTION_MAX_MS;
  if (end <= o.nowMs || end > o.nowMs + RESTRICTION_MAX_MS) throw problem('restriction-too-long', 422, '이용 제한 끝이 1년을 넘습니다');
  return end;
}

function assertAppealSettled(m: FraudClusterMemberRecord): void {
  if (m.appealResult === 'SUBMITTED') throw problem('appeal-pending', 409, '판단 전 소명이 있습니다');
  if (m.appealResult === 'NOT_REQUESTED') throw problem('fraud-case-state', 409, '소명을 요청하지 않은 계정입니다');
  if (m.appealResult !== 'REJECTED' && m.appealResult !== 'EXPIRED' && m.appealResult !== 'PENDING') {
    throw problem('appeal-target-invalid', 422, '소명을 요청하지 않은 계정입니다');
  }
}

/** 지금 사건 상태가 이 조치를 받을 수 있는지 보고, 요청한 뒤의 사건 상태를 준다 */
function statusAfterRequest(o: ActionRequest, members: readonly FraudClusterMemberRecord[]): FraudCaseStatus {
  switch (o.case.status) {
    case 'APPEAL_PENDING':
      if (o.case.appealDueAtMs === null || o.nowMs < o.case.appealDueAtMs) throw problem('appeal-due-not-passed', 409, '소명 기한이 지나지 않았습니다');
      if (o.action === 'LIFT_RESTRICTION') throw problem('fraud-case-state', 409, '이 상태에서는 이용 제한 풀기를 요청할 수 없습니다');
      for (const m of members) assertAppealSettled(m);
      return 'DECISION_PENDING';
    case 'INVESTIGATING':
      if (o.case.approvalId === null) throw problem('fraud-case-state', 409, '소명 요청 이력이 없습니다');
      if (o.action === 'LIFT_RESTRICTION') throw problem('fraud-case-state', 409, '이 상태에서는 이용 제한 풀기를 요청할 수 없습니다');
      if (members.some((m) => m.appealResult !== 'REJECTED' && m.appealResult !== 'EXPIRED')) throw problem('appeal-target-invalid', 422, '소명을 요청하지 않은 계정입니다');
      return 'DECISION_PENDING';
    case 'ACTIONED':
      if (o.action !== 'RESTRICT') throw problem('fraud-case-state', 409, '조치가 끝난 사건에서는 이용 제한만 요청할 수 있습니다');
      if (activeMembers(o.case).some((m) => m.objectionResult === 'SUBMITTED')) throw problem('fraud-case-state', 409, '결정되지 않은 이의가 있습니다');
      return 'DECISION_PENDING';
    case 'OBJECTED': {
      if (o.action !== 'LIFT_RESTRICTION') throw problem('fraud-case-state', 409, '이의 접수 상태에서는 이용 제한 풀기만 됩니다');
      const restricted = new Set(o.restrictedAccountIds ?? []);
      if (members.some((m) => m.objectionResult !== 'ACCEPTED' || !restricted.has(m.accountId))) throw problem('fraud-case-state', 409, '이의 인정과 진행 중인 이용 제한이 필요합니다');
      return 'OBJECTED';
    }
    default:
      throw problem('fraud-case-state', 409, '조치를 요청할 수 없는 사건 상태입니다');
  }
}

/** 취소할 표: 표를 골랐으면 고른 표 그대로, 아니면 결제자가 그대로 가진 표. 표 취소가 아니면 비어 있다 */
function cancelTargetsOf(o: ActionRequest): FraudCancelTarget[] {
  const explicit = o.ticketIds === undefined ? undefined : new Set(o.ticketIds);
  if (explicit !== undefined && explicit.size === 0) throw problem('action-target-invalid', 422, '취소할 표 목록이 비었습니다');
  if (o.action !== 'CANCEL_TICKETS') return [];
  const paid = o.tickets.filter((t) => o.accountIds.includes(t.payerAccountId));
  const chosen = explicit === undefined ? paid.filter((t) => t.holderAccountId === t.payerAccountId) : paid.filter((t) => explicit.has(t.ticketId));
  if (chosen.length === 0) throw problem('action-target-invalid', 422, '취소할 표가 없습니다');
  // chosen은 고른 표 안에서만 나오므로, 서로 다른 표 수가 같으면 고른 표를 모두 찾은 것이다
  if (explicit !== undefined && new Set(chosen.map((t) => t.ticketId)).size !== explicit.size) {
    throw problem('action-target-invalid', 422, '취소 대상 표가 회차·결제자와 맞지 않습니다');
  }
  return chosen.map((t) => ({ ticketId: t.ticketId, expectedHolderAccountId: t.holderAccountId }));
}

/**
 * 조치 요청(표 취소·이용 제한·제한 풀기)이 지금 사건 상태에서 가능한지 확인하고,
 * 다음 사건 상태·요청 만료 시각·취소 대상 표를 계산한다. 취소 대상 표가 비면 던진다.
 */
export function actionRequestDecision(o: ActionRequest): { nextStatus: FraudCaseStatus; expiresAtMs: number; restrictionEndsAtMs: number | null; targets: FraudCancelTarget[] } {
  assertTime('지금', o.nowMs);
  if (o.openApproval) throw problem('approval-already-open', 409, '열린 조치 승인 업무가 있습니다');
  if (o.accountIds.length === 0) throw problem('action-target-invalid', 422, '대상 계정이 없습니다');
  const members = activeMembers(o.case).filter((m) => o.accountIds.includes(m.accountId));
  if (members.length !== new Set(o.accountIds).size) throw problem('action-target-invalid', 422, '사건에 없는 계정이 있습니다');
  const restrictionEndsAtMs = requestedRestrictionEnd(o);
  const nextStatus = statusAfterRequest(o, members);
  const targets = cancelTargetsOf(o);
  return { nextStatus, expiresAtMs: o.action === 'CANCEL_TICKETS' ? o.case.cancelDeadlineAtMs : o.nowMs + ACTION_EXPIRY_MS, restrictionEndsAtMs, targets };
}

/** 조사 중인 사건을 정상 종료(CLEARED)로 닫고, 걸려 있던 양도 잠금을 풀 대상 계정을 모은다. */
export function clearanceCase(o: {
  readonly case: FraudCaseRecord;
  readonly nowMs: number;
  readonly reason: string;
  readonly outcomeLabel: 'HUMAN' | 'NONE';
}): { next: FraudCaseRecord; lockReleases: string[]; events: FraudCaseEventRecord[] } {
  if (o.reason.trim() === '' || o.reason.length > 2000) throw problem('invalid-body', 400, '이유가 필요합니다');
  if (o.outcomeLabel !== 'HUMAN' && o.outcomeLabel !== 'NONE') throw problem('invalid-body', 400, '정답 라벨이 틀렸습니다');
  if (o.case.status !== 'INVESTIGATING') throw problem('fraud-case-state', 409, '정상 종료할 수 없는 사건 상태입니다');
  const next = cloneCase(o.case);
  let seq = nextSeqOf(next);
  const events: FraudCaseEventRecord[] = [];
  const lockReleases: string[] = [];
  for (const m of activeMembers(next)) {
    if (m.lockExpiresAtMs !== null) {
      lockReleases.push(m.accountId);
      events.push({ seq: seq++, kind: 'LOCK_RELEASED', actorId: null, note: null, detail: { accountId: m.accountId, releaseReason: 'CASE_CLEARED' }, occurredAtMs: o.nowMs });
    }
  }
  next.status = 'CLEARED';
  next.outcomeLabel = o.outcomeLabel;
  next.closedAtMs = o.nowMs;
  next.version = o.case.version + 1;
  next.events = [...next.events, ...events, { seq: seq++, kind: 'CLEARED', actorId: null, note: o.reason, detail: { reason: o.reason, outcomeLabel: o.outcomeLabel }, occurredAtMs: o.nowMs }];
  return { next, lockReleases, events: next.events.slice(o.case.events.length) };
}

/**
 * 사건 소명(조치 전) 접수(R-T32 ①③⑤, transfer-refund §7.1 '부정 예매 사건의 소명').
 * 조치 뒤의 이의는 receiveObjection이 맡는다. 여기서는 소명 요청을 받은 계정이 기한 안에 낸 글만 받는다.
 */
export function receiveAppeal(o: {
  readonly case: FraudCaseRecord;
  readonly accountId: string;
  readonly appealId: string;
  readonly nowMs: number;
}): { result: 'SUBMITTED' | 'EXPIRED' | 'INVALID' | 'NOT_APPEAL'; next: FraudCaseRecord; events: FraudCaseEventRecord[] } {
  const next = cloneCase(o.case);
  const seq = nextSeqOf(next);
  const m = next.members.find((x) => x.accountId === o.accountId && x.removedAtMs === null);
  if (!m) return { result: 'INVALID', next: o.case, events: [] };
  // 조치 알림을 받은 뒤(ACTIONED·OBJECTED)의 글은 이의다. 소명 창이 아니라 이의 창으로 receiveObjection이 본다
  if (m.actionNotifiedAtMs !== undefined && m.actionNotifiedAtMs !== null) return { result: 'NOT_APPEAL', next: o.case, events: [] };
  if (o.case.status !== 'INVESTIGATING' && o.case.status !== 'APPEAL_PENDING' && o.case.status !== 'DECISION_PENDING') return { result: 'NOT_APPEAL', next: o.case, events: [] };
  if (m.appealResult === 'SUBMITTED' || m.appealResult === 'ACCEPTED' || m.appealResult === 'REJECTED') return { result: 'INVALID', next: o.case, events: [] };
  const due = m.appealDueAtMs ?? o.case.appealDueAtMs;
  // 요청이 전달되지 않은 동안은 기한이 흐르지 않는다(ADR-0558)
  const running = undeliveredAppealNotices(o.case, [o.accountId]).length === 0;
  if (running && o.nowMs > (due ?? -Infinity)) {
    const event: FraudCaseEventRecord = { seq, kind: 'APPEAL_EXPIRED', actorId: null, note: null, detail: { accountId: o.accountId, appealId: o.appealId }, occurredAtMs: o.nowMs };
    m.appealResult = 'EXPIRED';
    m.appealRequestedAtMs = m.appealRequestedAtMs ?? null;
    next.version = o.case.version + 1;
    next.events = [...next.events, event];
    return { result: 'EXPIRED', next, events: [event] };
  }
  m.appealResult = 'SUBMITTED';
  const event: FraudCaseEventRecord = { seq, kind: 'APPEAL_RECEIVED', actorId: null, note: null, detail: { party: 'PAYER', appealId: o.appealId, accountId: o.accountId }, occurredAtMs: o.nowMs };
  next.version = o.case.version + 1;
  next.events = [...next.events, event];
  return { result: 'SUBMITTED', next, events: [event] };
}

/**
 * 조치 알림을 받은 결제자의 이의를 접수한다. 알림 뒤 30일 안의 글만 받고, 받으면 사건을 OBJECTED로 바꾼다.
 * 받은 사람(holder)의 진술은 판단 대상이 아니라 기록만 남긴다.
 */
export function receiveObjection(o: {
  readonly case: FraudCaseRecord;
  readonly accountId: string;
  readonly party: 'PAYER' | 'HOLDER';
  readonly appealId: string;
  readonly nowMs: number;
}): { result: 'ACCEPTED' | 'EXPIRED' | 'INVALID' | 'HOLDER_STATEMENT'; next: FraudCaseRecord; events: FraudCaseEventRecord[] } {
  const next = cloneCase(o.case);
  const seq = nextSeqOf(next);
  if (o.party === 'HOLDER') {
    const event: FraudCaseEventRecord = { seq, kind: 'APPEAL_RECEIVED', actorId: null, note: null, detail: { party: 'HOLDER', appealId: o.appealId, accountId: o.accountId }, occurredAtMs: o.nowMs };
    next.events = [...next.events, event];
    next.version = o.case.version + 1;
    return { result: 'HOLDER_STATEMENT', next, events: [event] };
  }
  const m = next.members.find((x) => x.accountId === o.accountId && x.removedAtMs === null);
  if (!m || m.actionNotifiedAtMs === undefined || m.actionNotifiedAtMs === null) return { result: 'INVALID', next: o.case, events: [] };
  if (o.case.status !== 'ACTIONED' && o.case.status !== 'OBJECTED') return { result: 'INVALID', next: o.case, events: [] };
  if (m.objectionResult !== 'NONE') return { result: 'INVALID', next: o.case, events: [] };
  if (o.nowMs >= m.actionNotifiedAtMs + OBJECTION_WINDOW_MS) {
    const event: FraudCaseEventRecord = { seq, kind: 'OBJECTION_EXPIRED', actorId: null, note: null, detail: { accountId: o.accountId, appealId: o.appealId }, occurredAtMs: o.nowMs };
    next.events = [...next.events, event];
    next.version = o.case.version + 1;
    return { result: 'EXPIRED', next, events: [event] };
  }
  m.objectionResult = 'SUBMITTED';
  m.objectionReceivedAtMs = o.nowMs;
  const event: FraudCaseEventRecord = { seq, kind: 'OBJECTION_RECEIVED', actorId: null, note: null, detail: { accountId: o.accountId, appealId: o.appealId, party: 'PAYER' }, occurredAtMs: o.nowMs };
  next.status = 'OBJECTED';
  next.version = o.case.version + 1;
  next.events = [...next.events, event];
  return { result: 'ACCEPTED', next, events: [event] };
}

/**
 * 접수된 이의를 계정별로 판정한다. 남은 이의가 있으면 OBJECTED로 두고,
 * 전부 인정되고 원상 복구가 끝났으면 REVERSED, 인정한 계정에 풀 이용 제한이 남았으면 OBJECTED,
 * 그 밖은 ACTIONED로 되돌린다.
 * 풀 계정은 이번 판단만이 아니라 앞서 인정한 계정까지 모은다. 이의를 한 건씩 판단하면 마지막 판단이 기각이어도 먼저 인정한 계정의 제한이 남기 때문이다.
 */
export function decideObjections(o: {
  readonly case: FraudCaseRecord;
  readonly decisions: readonly { accountId: string; decision: 'ACCEPTED' | 'REJECTED'; reason: string }[];
  readonly nowMs: number;
  readonly reversalComplete: boolean;
  readonly restrictedAccountIds?: readonly string[];
  /** 이미 낸 풀기 승인을 기다리는 계정. 다시 요청하지 않고, 풀릴 때까지 사건을 OBJECTED에 둔다 */
  readonly liftingAccountIds?: readonly string[];
}): { next: FraudCaseRecord; liftAccountIds: string[]; events: FraudCaseEventRecord[] } {
  if (o.case.status !== 'OBJECTED') throw problem('fraud-case-state', 409, '이의를 판단할 수 없는 사건 상태입니다');
  const next = cloneCase(o.case);
  let seq = nextSeqOf(next);
  const events: FraudCaseEventRecord[] = [];
  const seen = new Set<string>();
  for (const d of o.decisions) {
    if (seen.has(d.accountId)) throw problem('objection-decision-invalid', 422, '같은 계정을 두 번 판단했습니다');
    seen.add(d.accountId);
    const m = next.members.find((x) => x.accountId === d.accountId && x.removedAtMs === null);
    if (!m || m.objectionResult !== 'SUBMITTED') throw problem('objection-decision-invalid', 422, '제출한 이의만 판단할 수 있습니다');
    if (d.reason.trim() === '') throw problem('objection-decision-invalid', 422, '이유가 필요합니다');
    m.objectionResult = d.decision;
    m.objectionDecidedAtMs = o.nowMs;
    m.objectionDecisionReason = d.reason;
    events.push({ seq: seq++, kind: 'OBJECTION_DECIDED', actorId: null, note: d.reason, detail: { accountId: d.accountId, decision: d.decision, reason: d.reason }, occurredAtMs: o.nowMs });
  }
  const left = activeMembers(next);
  const unresolved = left.some((m) => m.objectionResult === 'SUBMITTED');
  if (unresolved) {
    next.version = o.case.version + 1;
    next.events = [...next.events, ...events];
    return { next, liftAccountIds: [], events };
  }
  const restricted = new Set(o.restrictedAccountIds ?? []);
  const lifting = new Set(o.liftingAccountIds ?? []);
  const acceptedIds = left.filter((m) => m.objectionResult === 'ACCEPTED').map((m) => m.accountId);
  const liftAccountIds = acceptedIds.filter((id) => restricted.has(id) && !lifting.has(id));
  const isReversing = liftAccountIds.length > 0 || acceptedIds.some((id) => lifting.has(id));
  const actioned = left.filter((m) => m.actionNotifiedAtMs !== undefined && m.actionNotifiedAtMs !== null);
  const allAccepted = actioned.length > 0 && actioned.every((m) => m.objectionResult === 'ACCEPTED');
  if (allAccepted && o.reversalComplete) {
    next.status = 'REVERSED';
    next.outcomeLabel = 'HUMAN';
    next.closedAtMs = o.nowMs;
    events.push({ seq: seq++, kind: 'REVERSED', actorId: null, note: null, detail: { reason: 'ALL_OBJECTIONS_ACCEPTED' }, occurredAtMs: o.nowMs });
  } else if (isReversing) {
    next.status = 'OBJECTED';
  } else {
    next.status = 'ACTIONED';
    events.push({ seq: seq++, kind: 'ACTIONED', actorId: null, note: null, detail: { reason: 'OBJECTIONS_DECIDED' }, occurredAtMs: o.nowMs });
  }
  next.version = o.case.version + 1;
  next.events = [...next.events, ...events];
  return { next, liftAccountIds, events };
}

/** 조치한 계정 모두의 이의 기간이 지나고 미결 이의·열린 승인이 없으면 사건을 CLOSED로 닫는다. */
export function closeActionedCaseIfDue(o: { case: FraudCaseRecord; nowMs: number; openApproval: boolean }): { close: boolean; next: FraudCaseRecord; events: FraudCaseEventRecord[] } {
  if (o.case.status !== 'ACTIONED' || o.case.closedAtMs !== null || o.openApproval) return { close: false, next: o.case, events: [] };
  const actioned = activeMembers(o.case).filter((m) => m.actionNotifiedAtMs !== undefined && m.actionNotifiedAtMs !== null);
  if (actioned.length === 0 || actioned.some((m) => m.objectionResult === 'SUBMITTED')) return { close: false, next: o.case, events: [] };
  if (actioned.some((m) => m.actionNotifiedAtMs! + OBJECTION_WINDOW_MS > o.nowMs)) return { close: false, next: o.case, events: [] };
  const next = cloneCase(o.case);
  const event = { seq: nextSeqOf(next), kind: 'CLOSED', actorId: null, note: null, detail: { reason: 'OBJECTION_WINDOW_PASSED' }, occurredAtMs: o.nowMs };
  next.closedAtMs = o.nowMs;
  next.version = o.case.version + 1;
  next.events = [...next.events, event];
  return { close: true, next, events: [event] };
}

export function approvalExecutionGuard(o: { action: FraudAction; nowMs: number; cancelDeadlineAtMs: number; status: FraudApprovalStatus }): void {
  if (o.action === 'CANCEL_TICKETS' && o.nowMs >= o.cancelDeadlineAtMs) throw problem('cancel-deadline-passed', 409, '취소 마감이 지났습니다');
}

export function approvalSummaryAllowed(o: {
  viewerId: string;
  requesterId: string;
  role: string;
  designations: readonly string[];
  recentlyRevoked: readonly string[];
}): boolean {
  if (o.viewerId === o.requesterId) return true;
  if (o.role !== 'commander') return false;
  if (o.designations.includes('PSEUDONYM_HANDLER') || o.recentlyRevoked.includes('PSEUDONYM_HANDLER')) return false;
  return true;
}

/**
 * 조치 승인자가 될 수 있는지(요청자 아님·commander·가명처리 지정 없음), 요약을 봤는지,
 * 요청 범위 밖의 대상을 빼지 않았는지 확인한다. 통과하면 실제로 뺄 계정·표 목록을 돌려준다.
 */
export function approvalDecisionCheck(o: {
  action: FraudAction;
  requesterId: string;
  approverId: string;
  role: string;
  designations: readonly string[];
  recentlyRevoked: readonly string[];
  reason: string | null;
  viewedAtMs: number | null;
  requestedAccountIds: readonly string[];
  requestedTicketIds: readonly string[];
  excludeAccountIds?: readonly string[];
  excludeTicketIds?: readonly string[];
}): { excludedAccounts: string[]; excludedTickets: string[] } {
  if (o.approverId === o.requesterId || o.role !== 'commander' || o.designations.includes('PSEUDONYM_HANDLER') || o.recentlyRevoked.includes('PSEUDONYM_HANDLER')) {
    throw problem('fraud-approver-ineligible', 403, '승인할 수 없는 사람입니다');
  }
  if (o.reason === null || o.reason.trim() === '' || o.reason.length > 1000) throw problem('approval-reason-required', 422, '판단 이유가 필요합니다');
  if (o.viewedAtMs === null) throw problem('fraud-summary-not-viewed', 409, '사건 요약을 먼저 열어야 합니다');
  const excludeAccounts = [...new Set(o.excludeAccountIds ?? [])];
  const excludeTickets = [...new Set(o.excludeTicketIds ?? [])];
  if (excludeAccounts.some((id) => !o.requestedAccountIds.includes(id)) || excludeTickets.some((id) => !o.requestedTicketIds.includes(id))) {
    throw problem('approval-scope-invalid', 422, '요청 범위 밖의 값을 뺄 수 없습니다');
  }
  if (o.requestedAccountIds.every((id) => excludeAccounts.includes(id)) || (o.requestedTicketIds.length > 0 && o.requestedTicketIds.every((id) => excludeTickets.includes(id)))) {
    throw problem('approval-scope-invalid', 422, '대상을 모두 뺄 수 없습니다');
  }
  return { excludedAccounts: excludeAccounts, excludedTickets: excludeTickets };
}

export function objectionWindowEndMs(m: Pick<FraudClusterMemberRecord, 'actionNotifiedAtMs'>): number | null {
  return m.actionNotifiedAtMs === undefined || m.actionNotifiedAtMs === null ? null : m.actionNotifiedAtMs + OBJECTION_WINDOW_MS;
}

export type { InvestigationProblem };
