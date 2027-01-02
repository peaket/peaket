// 1분 정비(fraud-action-sweep.ts)가 부르는 기한 일: 기한 지난 승인 찾기(닫기는 fraud-approval-closing.ts), 양도 잠금 풀림, 취소 마감 알림·경보, 조치 끝난 사건 닫기(F-04-13).
// 정본: docs/features/forensic-replay.md §6.7.4~§6.7.8, docs/features/transfer-refund.md §7.4.
import { CANCEL_NOTICE_LEADS_MS, UNDECIDED_CASE_STATUSES, cancelDeadlineAlertsOf, closeActionedCaseIfDue } from '../domain/fraud-action.js';
import { activeMembers, nextSeqOf, type FraudCaseEventRecord, type FraudCaseRecord, type FraudClusterMemberRecord } from '../domain/investigation.js';
import type { FraudApprovalRecord } from '../domain/ports.js';
import { allPriorityGrants, lastActionResultRows } from './action-copies.js';
import { writeActionCopies } from './fraud-action-copy-writer.js';
import { scheduleOf, type FraudActionsDeps } from './fraud-action-deps.js';
import { domainRule, openStatuses } from './fraud-action-rules.js';
import type { FraudApprovalClosing } from './fraud-approval-closing.js';
import { clone } from './fraud-case-changes.js';
import { noteCase } from './fraud-case-notes.js';
import { SWEEP_PAGE, allItems } from './list-pages.js';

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

export class FraudActionDeadlines {
  /** 이 프로세스가 풀림 사본을 보낸 계정(`사건:계정`). 풀림을 남겼는지는 사건 기록으로 본다(lockExpiryRecorded) */
  readonly #copied = new Set<string>();

  constructor(
    private readonly d: Pick<
      FraudActionsDeps,
      'store' | 'approvals' | 'schedule' | 'tickets' | 'copies' | 'notifier' | 'alerts' | 'approverDirectory' | 'now'
    >,
    private readonly closing: FraudApprovalClosing,
  ) {}

  async expireDue(nowMs: number): Promise<number> {
    let n = 0;
    for await (const r of this.#openApprovalsDue(nowMs)) {
      const c = await this.d.store.getCase(r.caseId);
      if (c && (await this.closing.expireApproval(r, c, nowMs))) n += 1;
    }
    for await (const c of allItems((p) => this.d.store.listCases(p))) {
      await this.#releaseExpiredLocks(c, nowMs);
      await this.closing.retryLockRelease(c);
    }
    return n;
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

  /** 잠금 기한이나 입장 시작이 지난 계정의 풀림을 사건 기록에 한 번 남기고, 팬 화면 사본과 알림을 보낸다 */
  async #releaseExpiredLocks(c: FraudCaseRecord, nowMs: number): Promise<void> {
    const schedule = await scheduleOf(this.d, c.eventId);
    const entryOpensAtMs = schedule?.entryOpensAtMs ?? null;
    const entryStarted = entryOpensAtMs !== null && nowMs >= entryOpensAtMs;
    const pastDeadline = (m: FraudClusterMemberRecord): boolean => nowMs >= (m.lockExpiresAtMs ?? Infinity);
    const copiedKey = (m: FraudClusterMemberRecord): string => `${c.caseId}:${m.accountId}`;
    const due = activeMembers(c).filter((m) => m.lockExpiresAtMs !== null && (pastDeadline(m) || entryStarted));
    const uncopied = due.filter((m) => !this.#copied.has(copiedKey(m)));
    const pending = uncopied.filter((m) => !lockExpiryRecorded(c, m.accountId));
    // 기록만 남기고 사본을 보내기 전에 죽었을 수 있다. 풀림이 마지막 기록이면 같은 판으로 사본만 다시 보낸다(이미 받은 판은 core-svc가 버린다)
    const recorded = uncopied.filter((m) => !pending.includes(m));
    if (recorded.length > 0 && pending.length === 0 && c.events.at(-1)?.kind === 'LOCK_RELEASED') await this.#writeReleaseCopies(c, recorded);
    for (const m of recorded) this.#copied.add(copiedKey(m));
    if (pending.length === 0) return;
    const events: FraudCaseEventRecord[] = pending.map((m, i) => ({
      seq: nextSeqOf(c) + i,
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
        await noteCase(this.d, c.caseId, 'NOTICE_FAILED');
      }
    }
  }

  /** 풀린 계정의 팬 화면 사본(lockActive false)을 사건의 지금 판으로 보낸다 */
  async #writeReleaseCopies(c: FraudCaseRecord, members: readonly FraudClusterMemberRecord[]): Promise<void> {
    const accounts = members.map((m) => m.accountId);
    const targets = this.d.tickets ? await this.d.tickets.listForAction({ eventId: c.eventId, payerAccountIds: accounts }).catch(() => []) : [];
    await writeActionCopies(this.d, { c, version: c.version, accounts, targets, results: lastActionResultRows(c), priority: allPriorityGrants(c) });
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
      // 기록을 먼저 남긴 파드만 알린다. 파드 둘이 함께 돌아도 판이 겹쳐 하나만 이긴다
      const notice: FraudCaseEventRecord = { seq: nextSeqOf(c), kind: 'CANCEL_DEADLINE_NOTICE', actorId: null, note: null, detail: { approvalId: r.approvalId, leadMs: wants }, occurredAtMs: nowMs };
      const out = await this.d.store.updateCase({ ...c, version: c.version + 1 }, c.version, [notice], {});
      if (!out.ok) continue;
      await this.d.notifier.deadlineNotice({ eventId: c.eventId, caseId: c.caseId, approvalId: r.approvalId, leadMs: wants, recipients: ids });
      n += 1;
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
      const r = domainRule(() => closeActionedCaseIfDue({ case: c, nowMs, openApproval: open !== null && openStatuses.includes(open.status) }));
      if (!r.close) continue;
      const out = await this.d.store.updateCase(r.next, c.version, r.events, {});
      if (out.ok) n += 1;
    }
    return n;
  }
}
