// F-04-12 소명 요청: 대상 확인 → 양도 잠금 → 사건 저장 → 화면용 사본 → 받은 사람 알림.
import {
  activeMembers,
  nextSeqOf,
  assertAppealDue,
  LOCK_MAX_MS,
  lockExpiryOf,
  problem,
  type FraudCaseEventRecord,
  type FraudCaseRecord,
  type FraudClusterMemberRecord,
} from '../domain/investigation.js';
import type { IdempotentWrite, InvestigationStore } from '../domain/ports.js';
import type { FraudActor, InvestigationsDeps } from './investigations.js';
import { scheduleOf, showStartsAt } from './case-schedule.js';
import { caseReplayOf, isNamedProblem } from './case-idempotency.js';
import type { InvestigationAccess } from './investigation-access.js';
import type { CaseTransferLocks, LockResult } from './case-transfer-locks.js';
import type { CaseAppealCopies } from './case-appeal-copies.js';
import { iso } from './iso.js';

/** 소명을 요청할 계정. 사건에 없으면 422, 조사 중이 아니면 조사관이 더한 아직 요청하지 않은 계정만 받는다(아니면 409) */
function appealTargetsOf(c: FraudCaseRecord, accountIds: readonly string[]): FraudClusterMemberRecord[] {
  const active = activeMembers(c);
  const targets = accountIds.map((id) => active.find((m) => m.accountId === id)).filter((m) => m !== undefined);
  if (targets.length !== accountIds.length) throw problem('appeal-target-invalid', 422, '사건에 없는 계정이 있습니다');
  if (c.status === 'INVESTIGATING') return targets;
  if (c.status !== 'APPEAL_PENDING') throw problem('fraud-case-state', 409, '소명을 요청할 수 없는 사건 상태입니다');
  if (targets.some((m) => m.addedBy !== 'INVESTIGATOR' || m.appealResult !== 'NOT_REQUESTED')) {
    throw problem('fraud-case-state', 409, '이미 소명을 요청한 계정입니다');
  }
  return targets;
}

/** 잠근 표의 받은 사람 가운데 사건 밖 계정과 그 표(중복 없음). 사건 안 계정은 결제자로 따로 알린다 */
function holdersOutsideCase(c: FraudCaseRecord, locked: LockResult['holders']): Map<string, string[]> {
  const caseAccounts = new Set(c.members.map((m) => m.accountId));
  const holders = new Map<string, string[]>();
  for (const h of locked) {
    if (caseAccounts.has(h.accountId)) continue;
    const list = holders.get(h.accountId) ?? [];
    for (const t of h.ticketIds) if (!list.includes(t)) list.push(t);
    holders.set(h.accountId, list);
  }
  return holders;
}

interface AppealRequest {
  readonly accountIds: string[];
  readonly reasonCategories: FraudCaseRecord['reasonCategory'][];
  readonly dueAtMs: number;
  readonly lockVersion: number;
  readonly lockExpiresAtMs: number;
  readonly holders: ReadonlyMap<string, string[]>;
}

/** 소명 요청을 적용한 사건과 새 사건 기록 두 줄(요청 → 잠금) */
function applyAppealRequest(current: FraudCaseRecord, q: AppealRequest, actorId: string, nowMs: number): { next: FraudCaseRecord; events: FraudCaseEventRecord[] } {
  const members = current.members.map((m) => {
    if (!q.accountIds.includes(m.accountId)) return m;
    return {
      ...m,
      appealResult: 'PENDING' as const,
      appealDueAtMs: q.dueAtMs,
      lockExpiresAtMs: lockExpiryOf({ existingLockExpiresAtMs: m.lockExpiresAtMs, nowMs }),
      appealReasonCategories: [...q.reasonCategories],
      appealRequestedAtMs: nowMs,
    };
  });
  const seq = nextSeqOf(current);
  const notifiedHolders = [...q.holders].map(([accountId, ticketIds]) => ({ accountId, ticketIds }));
  const events: FraudCaseEventRecord[] = [
    {
      seq,
      kind: 'APPEAL_REQUESTED',
      actorId,
      note: null,
      detail: {
        accountIds: q.accountIds,
        reasonCategories: q.reasonCategories,
        dueAt: iso(q.dueAtMs),
        lockExpiresAt: iso(q.lockExpiresAtMs),
        notifiedHolderCount: q.holders.size,
        notifiedHolders,
      },
      occurredAtMs: nowMs,
    },
    {
      seq: seq + 1,
      kind: 'LOCK_APPLIED',
      actorId,
      note: null,
      detail: { accountIds: q.accountIds, expiresAt: iso(q.lockExpiresAtMs), version: q.lockVersion, caseVersion: current.version },
      occurredAtMs: nowMs,
    },
  ];
  const next: FraudCaseRecord = {
    ...current,
    status: 'APPEAL_PENDING',
    appealDueAtMs: q.dueAtMs,
    version: current.version + 1,
    members,
    events: [...current.events, ...events],
  };
  return { next, events };
}

/** 소명 요청이 함께 쓰는 일: 지정 확인·접속기록, 양도 잠금, 화면용 사본 */
export interface CaseAppealParts {
  readonly access: InvestigationAccess;
  readonly locks: CaseTransferLocks;
  readonly copies: CaseAppealCopies;
}

export class CaseAppeals {
  readonly #access: InvestigationAccess;
  readonly #locks: CaseTransferLocks;
  readonly #copies: CaseAppealCopies;

  constructor(private readonly d: Pick<InvestigationsDeps, 'store' | 'schedule' | 'notifier' | 'now'>, parts: CaseAppealParts) {
    this.#access = parts.access;
    this.#locks = parts.locks;
    this.#copies = parts.copies;
  }

  async request(
    actor: FraudActor,
    caseId: string,
    idem: IdempotentWrite,
    body: { accountIds: string[]; reasonCategories: FraudCaseRecord['reasonCategory'][]; dueAt: string },
  ): Promise<Record<string, unknown>> {
    // 지정 확인이 멱등 재생보다 먼저다(IR-01)
    await this.#access.authorize(actor, 'FRAUD_CASE_APPEAL', { caseId });
    const replay = (await caseReplayOf(this.d.store, idem)) as Record<string, unknown> | undefined;
    if (replay) {
      const accountIds = Array.isArray(replay.accountIds) ? replay.accountIds.map(String) : [];
      await this.#access.allow(actor, 'FRAUD_CASE_APPEAL', { caseId }, accountIds.length);
      return replay;
    }
    const current = await this.d.store.getCase(caseId);
    if (!current) throw problem('not-found', 404, '사건을 찾을 수 없습니다');
    const schedule = await scheduleOf(this.d.schedule, current.eventId);
    const nowMs = this.d.now();
    const dueAtMs = Date.parse(body.dueAt);
    assertAppealDue({ nowMs, dueAtMs, showStartsAtMs: showStartsAt(schedule), entryOpensAtMs: schedule.entryOpensAtMs });
    const targets = appealTargetsOf(current, body.accountIds);
    const newlyLocked = targets.some((m) => m.lockExpiresAtMs === null);
    const lockExpiresAtMs = nowMs + LOCK_MAX_MS;
    const { version: lockVersion, result: lockResult } = await this.#locks.lockForAppeal(caseId, current.eventId, body.accountIds, lockExpiresAtMs, actor);
    const holders = holdersOutsideCase(current, lockResult.holders);
    const { next, events } = applyAppealRequest(
      current,
      { accountIds: body.accountIds, reasonCategories: body.reasonCategories, dueAtMs, lockVersion, lockExpiresAtMs, holders },
      actor.accountId,
      nowMs,
    );
    const result = {
      appealRequestId: idem.key,
      caseId,
      accountIds: body.accountIds,
      dueAt: iso(dueAtMs),
      lockedTicketCount: lockResult.lockedTicketCount,
      withdrawnOfferCount: lockResult.withdrawnOfferCount,
      lockExpiresAt: newlyLocked ? iso(lockExpiresAtMs) : null,
      notifiedHolderCount: holders.size,
    };
    const audit = this.#access.caseAudit(actor, 'FRAUD_CASE_APPEAL', { caseId }, body.accountIds.length);
    let outcome: Awaited<ReturnType<InvestigationStore['updateCase']>>;
    try {
      outcome = await this.d.store.updateCase({ ...next, events: current.events }, current.version, events, { idem, audit, result });
    } catch (e) {
      await this.#locks.compensateAppeal(caseId, current, body.accountIds, actor);
      if (isNamedProblem(e)) throw e;
      throw problem('dependency-unavailable', 503, '사건을 저장하지 못했습니다');
    }
    if (!outcome.ok) {
      await this.#locks.compensateAppeal(caseId, current, body.accountIds, actor);
      throw problem('dependency-unavailable', 503, '사건을 저장하지 못했습니다');
    }
    if (outcome.replayed) {
      await this.#access.allow(actor, 'FRAUD_CASE_APPEAL', { caseId }, body.accountIds.length);
      return outcome.result as Record<string, unknown>;
    }
    await this.#access.auditIfStoreCannot(audit);
    await this.#copies.writeRequested(caseId, next, body, dueAtMs, holders);
    // 알림은 사건 저장 뒤에 보낸다(IR-07). 실패해도 잠금만 남은 500이 아니라 201이고 실패를 사건 기록에 남긴다
    await this.#notifyHolders(actor, current.eventId, caseId, dueAtMs, holders, nowMs);
    await this.#access.allow(actor, 'FRAUD_CASE_APPEAL', { caseId }, body.accountIds.length, { audit: false });
    return result;
  }

  async #notifyHolders(
    actor: FraudActor,
    eventId: string,
    caseId: string,
    dueAtMs: number,
    holders: ReadonlyMap<string, readonly string[]>,
    nowMs: number,
  ): Promise<void> {
    const failed: string[] = [];
    for (const [accountId, ticketIds] of holders) {
      try {
        await this.d.notifier.holderNotice({ eventId, caseId, accountId, ticketIds, dueAtMs });
      } catch {
        failed.push(accountId);
      }
    }
    if (failed.length === 0) return;
    try {
      const saved = await this.d.store.getCase(caseId);
      if (!saved) return;
      const seq = nextSeqOf(saved);
      const events: FraudCaseRecord['events'] = [
        {
          seq,
          kind: 'NOTE',
          actorId: actor.accountId,
          note: '받은 사람 알림 실패',
          detail: { notification: 'HOLDER_NOTICE_FAILED', accountIds: failed },
          occurredAtMs: nowMs,
        },
      ];
      const audit = this.#access.caseAudit(actor, 'FRAUD_CASE_APPEAL', { caseId }, failed.length);
      await this.d.store.updateCase({ ...saved, version: saved.version + 1 }, saved.version, events, { audit });
      await this.#access.auditIfStoreCannot(audit);
    } catch {
      // 실패 기록도 실패하면 다음 정비가 다시 본다
    }
  }
}
