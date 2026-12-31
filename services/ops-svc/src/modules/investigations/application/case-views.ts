// F-04-12 조사 화면에 내는 모양: 기록 고정 판·판정 실행·후보 묶음·사건. 기록을 읽거나 쓰지 않는다.
import { appealNoticeOf } from '../domain/appeal-notice.js';
import { objectionWindowEndMs } from '../domain/fraud-action.js';
import { activeMembers, autoRetriesLeftOf, type FraudCaseRecord, type FraudClusterRecord, type FraudRunRecord, type FraudSnapshotRecord } from '../domain/investigation.js';
import { iso } from './iso.js';

const caseTicketCount = (c: FraudCaseRecord): number => activeMembers(c).reduce((n, m) => n + m.ticketCount, 0);

export function snapshotView(s: FraudSnapshotRecord | null): Record<string, unknown> | null {
  return s ? { version: s.version, frozenAt: iso(s.frozenAtMs), invHash: s.invHash, late: s.late } : null;
}

export function runView(r: FraudRunRecord | null): Record<string, unknown> | null {
  if (!r) return null;
  return {
    generation: r.generation,
    snapshotVersion: r.snapshotVersion,
    ruleVersion: r.ruleVersion,
    status: r.status,
    attempt: r.attempt,
    trigger: r.trigger,
    failureReason: r.failureReason,
    startedAt: iso(r.startedAtMs),
    finishedAt: iso(r.finishedAtMs),
    clusterCount: r.clusterCount,
    autoRetriesLeft: autoRetriesLeftOf(r),
  };
}

/** 잠금 기한이 남아 있어도 뺀 계정·인정된 소명·정상 종료 사건·입장 시작은 실제로 잠기지 않았다(IR-09·C13) */
function lockActive(m: FraudCaseRecord['members'][number], caseStatus: FraudCaseRecord['status'] | null, nowMs: number, entryOpensAtMs?: number | null): boolean {
  return m.removedAtMs === null && m.lockExpiresAtMs !== null && m.lockExpiresAtMs > nowMs && (entryOpensAtMs === undefined || entryOpensAtMs === null || nowMs < entryOpensAtMs) && m.appealResult !== 'ACCEPTED' && caseStatus !== 'CLEARED';
}

function memberView(m: FraudCaseRecord['members'][number], nowMs: number, caseStatus: FraudCaseRecord['status'] | null, entryOpensAtMs?: number | null): Record<string, unknown> {
  return {
    accountId: m.accountId,
    ticketCount: m.ticketCount,
    signals: m.signals,
    addedBy: m.addedBy,
    removed: m.removedAtMs !== null,
    appealResult: m.appealResult,
    appealDueAt: iso(m.appealDueAtMs),
    objectionResult: m.objectionResult ?? 'NONE',
    objectionDueAt: iso(objectionWindowEndMs(m)),
    transferLocked: lockActive(m, caseStatus, nowMs, entryOpensAtMs),
    lockExpiresAt: iso(m.lockExpiresAtMs),
  };
}

/** 사건 전체의 소명 결과. 계정마다 갈리면 PARTIAL이다 */
export function appealOutcomeOf(c: FraudCaseRecord): string {
  const results = activeMembers(c).map((m) => m.appealResult);
  if (results.length === 0) return 'NOT_REQUESTED';
  if (results.every((r) => r === 'ACCEPTED')) return 'ACCEPTED';
  if (results.every((r) => r === 'REJECTED' || r === 'EXPIRED')) return 'REJECTED';
  if (results.every((r) => r === 'NOT_REQUESTED')) return 'NOT_REQUESTED';
  if (results.every((r) => r === 'PENDING' || r === 'SUBMITTED')) return 'PENDING';
  return 'PARTIAL';
}

/** restrictedUntil은 이용 제한 표를 읽은 단건 조회만 준다. 읽지 않은 응답에는 그 칸이 없어 '제한 없음'으로 읽히지 않는다 */
export function caseView(
  c: FraudCaseRecord,
  nowMs: number,
  snapshot?: FraudSnapshotRecord | null,
  entryOpensAtMs?: number | null,
  evidenceBundleIds: readonly string[] = [],
  restrictedUntil?: ReadonlyMap<string, number>,
): Record<string, unknown> {
  const active = activeMembers(c);
  return {
    caseId: c.caseId,
    eventId: c.eventId,
    clusterId: c.clusterId,
    ruleTrialId: c.ruleTrialId ?? null,
    status: c.status,
    reasonCategory: c.reasonCategory,
    assigneeId: c.assigneeId,
    accountCount: active.length,
    ticketCount: caseTicketCount(c),
    appealDueAt: iso(c.appealDueAtMs),
    cancelDeadlineAt: iso(c.cancelDeadlineAtMs),
    transferLocked: active.some((m) => lockActive(m, c.status, nowMs, entryOpensAtMs)),
    approvalId: c.approvalId,
    outcomeLabel: c.outcomeLabel,
    version: c.version,
    createdAt: iso(c.createdAtMs),
    closedAt: iso(c.closedAtMs),
    members: c.members.map((m) => ({
      ...memberView(m, nowMs, c.status, entryOpensAtMs),
      appealNotice: appealNoticeOf(c, m.accountId),
      ...(restrictedUntil ? { restrictedUntil: iso(restrictedUntil.get(m.accountId) ?? null) } : {}),
    })),
    appealOutcome: appealOutcomeOf(c),
    investigatorOpinion: c.investigatorOpinion,
    evidenceBundleIds: [...evidenceBundleIds],
    events: c.events.map((e) => ({ seq: e.seq, kind: e.kind, actorId: e.actorId, note: e.note, detail: e.detail, occurredAt: iso(e.occurredAtMs), occurredAtMs: e.occurredAtMs })),
    ...(snapshot ? { snapshot: snapshotView(snapshot)! } : {}),
  };
}

export function clusterView(c: FraudClusterRecord, caseId: string | null, caseStatus: FraudCaseRecord['status'] | null, nowMs: number): Record<string, unknown> {
  return {
    clusterId: c.clusterId,
    eventId: c.eventId,
    generation: c.generation,
    scoreBand: c.scoreBand,
    accountCount: c.accountCount,
    purchaseCount: c.purchaseCount,
    limitPerPerson: c.limitPerPerson,
    sharedAttributes: c.sharedAttributes,
    signals: c.signals,
    caseId,
    createdAt: iso(c.createdAtMs),
    members: c.members.map((m) => memberView(m, nowMs, caseStatus)),
  };
}
