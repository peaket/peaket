// 소명 화면용 사본의 보내기와 소명 요청의 전달 확인(ADR-0558). 정본: docs/features/forensic-replay.md §6.7.5 '전달 확인', docs/features/notify.md §4.5.
// core-svc는 앞 사본과 새 사본의 차이로 팬 알림을 정한다. 그래서 사본은 부르는 쪽이 조각조각 만든 값이 아니라 저장된 사건 하나에서 통째로 만든다.
// 조치 코드가 사본을 쓰면(set) 그 사건을 '보낼 것'으로만 적고, 저장이 끝난 뒤 다시 읽어 보낸다. 저장이 되돌아가면 알림도 가지 않는다.
import { appealRecipients, recordAppealNotices, requestedHolders, undeliveredAppealNotices, appealNoticeOf, type AppealNoticeReceipt } from '../domain/appeal-notice.js';
import type { FraudCaseEventRecord, FraudCaseRecord, FraudClusterMemberRecord } from '../domain/investigation.js';
import type { FraudAppealCopies, InvestigationStore } from '../domain/ports.js';
import { allItems } from './list-pages.js';

export type FraudAppealCopy = Parameters<FraudAppealCopies['set']>[0];

/** core-svc에 사본 하나를 보내고 소명 요청의 전달 상태를 받는다 */
export interface FraudAppealCopySender {
  set(i: FraudAppealCopy): Promise<AppealNoticeReceipt>;
}

export interface FraudAppealCopySyncDeps {
  readonly store: Pick<InvestigationStore, 'getCase' | 'listCases' | 'updateCase'>;
  readonly sender: FraudAppealCopySender;
  readonly tickets?: { listForAction(i: { eventId: string; payerAccountIds: readonly string[] }): Promise<readonly { ticketId: string; payerAccountId: string; holderAccountId: string }[]> };
  readonly restrictions?: { activeForCase(caseId: string): Promise<readonly { accountId: string; untilMs: number }[]> };
  readonly schedule?: { get(eventId: string): Promise<{ entryOpensAtMs?: number | null } | undefined> };
  readonly now: () => number;
  readonly log?: (fields: Record<string, unknown>, msg: string) => void;
}

/** 저장이 끝나기를 기다리는 시간 [가정]. 놓치면 1분 바퀴가 다시 보낸다 */
const FLUSH_DELAY_MS = 500;
/** 전달을 확인한 사건도 이 간격으로 다시 보낸다 [가정](core.proto SetFraudAppealView '10분마다 다시 보내기') */
const RESEND_EVERY_MS = 10 * 60_000;
const OBJECTION_WINDOW_MS = 30 * 86_400_000;
/** 닫힌 사건의 마지막 사본을 놓치지 않게 닫은 뒤 하루 [가정]는 함께 다시 보낸다 */
const CLOSED_RESEND_MS = 86_400_000;

type Row = { ticketId: string; payerAccountId: string; holderAccountId: string };
const list = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

/** 표 취소 실행 기록. 결과가 ACCEPTED인 표가 취소된 표다 */
function cancellations(c: FraudCaseRecord): { targets: Row[]; accepted: Set<string> }[] {
  return c.events
    .filter((e) => e.kind === 'ACTION_EXECUTED' && e.detail?.action === 'CANCEL_TICKETS')
    .map((e) => ({
      targets: list<Row>(e.detail!.targets),
      accepted: new Set(list<{ ticketId: string; outcome: string }>(e.detail!.results).filter((r) => r.outcome === 'ACCEPTED').map((r) => r.ticketId)),
    }));
}

/** 양도 잠금이 지금 걸려 있는가. 잠금을 건 기록 뒤에 푼 기록이 있으면 아니다 */
export function lockActiveFor(c: FraudCaseRecord, m: FraudClusterMemberRecord, nowMs: number, entryOpensAtMs: number | null): boolean {
  if (m.removedAtMs !== null || m.lockExpiresAtMs === null || m.lockExpiresAtMs <= nowMs || m.appealResult === 'ACCEPTED') return false;
  if (c.status === 'CLEARED' || (entryOpensAtMs !== null && nowMs >= entryOpensAtMs)) return false;
  const accountsOf = (approvalId: unknown): string[] => list<string>(c.events.find((e) => e.kind === 'ACTION_REQUESTED' && e.detail?.approvalId === approvalId)?.detail?.accountIds);
  let locked = true;
  for (const e of c.events) {
    if (e.kind === 'LOCK_APPLIED' && list<string>(e.detail?.accountIds).includes(m.accountId)) locked = true;
    else if (e.kind === 'LOCK_RELEASED' && e.detail?.accountId === m.accountId) locked = false;
    else if ((e.kind === 'ACTION_REJECTED' || e.kind === 'ACTION_EXPIRED' || (e.kind === 'ACTION_EXECUTED' && e.detail?.action === 'CANCEL_TICKETS')) && accountsOf(e.detail?.approvalId).includes(m.accountId)) locked = false;
  }
  return locked;
}

const stateOf = (r: string): NonNullable<FraudAppealCopy['state']> => (r === 'SUBMITTED' || r === 'ACCEPTED' || r === 'REJECTED' || r === 'EXPIRED' ? r : 'OPEN');

/** 저장된 사건 하나에서 결제자·받은 사람 사본을 모두 만든다. 다른 계정·점수·근거 신호는 넣지 않는다 */
export function appealCopiesOf(o: {
  readonly case: FraudCaseRecord;
  readonly tickets: readonly Row[];
  readonly restrictions: readonly { accountId: string; untilMs: number }[];
  readonly entryOpensAtMs: number | null;
  readonly nowMs: number;
}): FraudAppealCopy[] {
  const c = o.case;
  const runs = cancellations(c);
  const accepted = new Set(runs.flatMap((r) => [...r.accepted]));
  const everyTarget = runs.flatMap((r) => r.targets);
  const grants = new Map(c.events.filter((e) => e.kind === 'PRIORITY_GRANTED').flatMap((e) => list<Record<string, unknown>>(e.detail?.grants)).filter((g) => g.grantId).map((g) => [String(g.grantId), g]));
  const holders = requestedHolders(c);
  return appealRecipients(c).map(({ accountId, party }): FraudAppealCopy => {
    const common = { caseId: c.caseId, eventId: c.eventId, accountId, version: c.version, party, caseStatus: c.status };
    if (party === 'PAYER') {
      const m = c.members.find((x) => x.accountId === accountId)!;
      const cancelled = [...new Set(everyTarget.filter((t) => t.payerAccountId === accountId && accepted.has(t.ticketId)).map((t) => t.ticketId))];
      const until = o.restrictions.filter((r) => r.accountId === accountId).map((r) => r.untilMs);
      const restrictedUntilMs = until.length > 0 ? Math.max(...until) : null;
      const decided = c.events.findLast((e) => e.kind === 'OBJECTION_DECIDED' && e.detail?.accountId === accountId);
      const objection = m.objectionResult;
      return {
        ...common,
        state: stateOf(m.appealResult),
        reasonCategories: m.appealReasonCategories && m.appealReasonCategories.length > 0 ? [...m.appealReasonCategories] : [c.reasonCategory],
        dueAtMs: m.appealDueAtMs ?? c.appealDueAtMs ?? o.nowMs,
        lockedTicketIds: [...new Set([...o.tickets, ...everyTarget].filter((t) => t.payerAccountId === accountId).map((t) => t.ticketId))],
        heldTicketIds: [],
        excludedTicketIds: [],
        lockActive: lockActiveFor(c, m, o.nowMs, o.entryOpensAtMs),
        lockExpiresAtMs: m.lockExpiresAtMs,
        objectionDueAtMs: m.actionNotifiedAtMs === undefined || m.actionNotifiedAtMs === null ? null : m.actionNotifiedAtMs + OBJECTION_WINDOW_MS,
        objectionState: objection === 'SUBMITTED' || objection === 'ACCEPTED' || objection === 'REJECTED' ? objection : 'NONE',
        objectionNote: typeof decided?.detail?.reason === 'string' ? decided.detail.reason : null,
        actionResult: cancelled.length > 0 || restrictedUntilMs !== null ? { cancelledTicketIds: cancelled } : null,
        cancelledTicketIds: cancelled,
        restrictedUntilMs,
        priorityPurchases: [...grants.values()].filter((g) => g.accountId === accountId),
      };
    }
    const h = holders.get(accountId)!;
    const now = new Map(o.tickets.map((t) => [t.ticketId, t]));
    // 결제자에게 돌려준 표는 이 사람의 사본에서 뺀다(notify §4.5)
    const held = h.ticketIds.filter((id) => accepted.has(id) || (now.get(id)?.holderAccountId ?? accountId) === accountId);
    const deadline = c.events.some((e) => e.kind === 'HOLDER_TICKETS_EXCLUDED');
    const excluded = held.filter((id) => {
      if (accepted.has(id)) return false;
      const payer = c.members.find((m) => m.accountId === (now.get(id)?.payerAccountId ?? everyTarget.find((t) => t.ticketId === id)?.payerAccountId));
      return c.status === 'CLEARED' || deadline || payer?.appealResult === 'ACCEPTED' || (payer !== undefined && payer.removedAtMs !== null) || runs.some((r) => payer !== undefined && r.targets.some((t) => t.payerAccountId === payer.accountId));
    });
    const cancelled = held.filter((id) => accepted.has(id));
    return {
      ...common,
      state: c.events.some((e) => e.kind === 'APPEAL_RECEIVED' && e.detail?.party === 'HOLDER' && e.detail?.accountId === accountId) ? 'SUBMITTED' : 'OPEN',
      reasonCategories: [],
      dueAtMs: h.dueAtMs,
      lockedTicketIds: [],
      heldTicketIds: held,
      excludedTicketIds: excluded,
      lockActive: false,
      lockExpiresAtMs: null,
      objectionDueAtMs: null,
      objectionState: 'NONE',
      objectionNote: null,
      actionResult: cancelled.length > 0 ? { cancelledTicketIds: cancelled } : null,
      cancelledTicketIds: cancelled,
      priorityPurchases: [],
    };
  });
}

/** 취소 마감이 지나 받은 사람의 표를 더는 취소하지 않게 된 때를 한 번 남긴다. 결과를 기다리는 표 취소 요청이 있으면 그것이 끝난 뒤다 */
function deadlineExclusion(c: FraudCaseRecord, nowMs: number): { next: FraudCaseRecord; events: FraudCaseEventRecord[] } | null {
  if (nowMs < c.cancelDeadlineAtMs || c.status === 'CLEARED' || c.status === 'REVERSED' || requestedHolders(c).size === 0) return null;
  if (c.events.some((e) => e.kind === 'HOLDER_TICKETS_EXCLUDED' || (e.kind === 'ACTION_EXECUTED' && e.detail?.action === 'CANCEL_TICKETS'))) return null;
  const asked = c.events.findLast((e) => e.kind === 'ACTION_REQUESTED' && e.detail?.action === 'CANCEL_TICKETS');
  if (asked && !c.events.some((e) => (e.kind === 'ACTION_REJECTED' || e.kind === 'ACTION_EXPIRED') && e.detail?.approvalId === asked.detail?.approvalId)) return null;
  const event: FraudCaseEventRecord = { seq: (c.events.at(-1)?.seq ?? 0) + 1, kind: 'HOLDER_TICKETS_EXCLUDED', actorId: null, note: null, detail: { reason: 'CANCEL_DEADLINE_PASSED' }, occurredAtMs: nowMs };
  return { next: { ...c, version: c.version + 1, events: [...c.events, event] }, events: [event] };
}

export class FraudAppealCopySync implements FraudAppealCopies {
  /** 보낼 사건과 부른 쪽이 본 판. 그 판이 저장된 것을 보낼 때까지 남긴다 */
  readonly #dirty = new Map<string, number>();
  readonly #sentAt = new Map<string, number>();
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly d: FraudAppealCopySyncDeps) {}

  /** 부르는 쪽이 만든 값은 쓰지 않는다. 사건을 다시 읽어 보내도록 적기만 한다 */
  async set(i: FraudAppealCopy): Promise<void> {
    this.#dirty.set(i.caseId, Math.max(this.#dirty.get(i.caseId) ?? 0, i.version));
    if (this.#timer) return;
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      void this.flush().catch(() => undefined);
    }, FLUSH_DELAY_MS);
    this.#timer.unref?.();
  }

  async flush(): Promise<void> {
    for (const [caseId, wanted] of [...this.#dirty]) {
      const c = await this.d.store.getCase(caseId);
      if (c && c.version < wanted) continue; // 아직 저장 전이다. 1분 바퀴가 다시 본다
      if (this.#dirty.get(caseId) === wanted) this.#dirty.delete(caseId);
      if (c && !(await this.sync(c))) this.#dirty.set(caseId, wanted);
    }
  }

  /** 사본을 모두 보내고 전달 상태를 사건 기록에 옮긴다. 하나라도 보내지 못하면 거짓 */
  async sync(c: FraudCaseRecord): Promise<boolean> {
    const nowMs = this.d.now();
    const recipients = appealRecipients(c);
    if (recipients.length === 0) return true;
    let tickets: readonly Row[];
    let restrictions: readonly { accountId: string; untilMs: number }[];
    let schedule: { entryOpensAtMs?: number | null } | undefined;
    try {
      [tickets, restrictions, schedule] = await Promise.all([
        this.d.tickets?.listForAction({ eventId: c.eventId, payerAccountIds: c.members.map((m) => m.accountId) }) ?? [],
        this.d.restrictions?.activeForCase(c.caseId) ?? [],
        this.d.schedule?.get(c.eventId),
      ]);
    } catch (e) {
      // 표나 제한을 모르는 채 보내면 '제한이 풀렸다' 같은 틀린 알림이 간다. 보내지 않고 다시 한다
      this.d.log?.({ event: 'fraud-appeal-copy-source-failed', err: e instanceof Error ? e.name : 'unknown' }, '소명 사본의 원천을 읽지 못했다');
      return false;
    }
    let ok = true;
    const receipts = new Map<string, AppealNoticeReceipt>();
    for (const copy of appealCopiesOf({ case: c, tickets, restrictions, entryOpensAtMs: schedule?.entryOpensAtMs ?? null, nowMs })) {
      try {
        receipts.set(copy.accountId, await this.d.sender.set(copy));
      } catch (e) {
        ok = false;
        this.d.log?.({ event: 'fraud-appeal-copy-failed', err: e instanceof Error ? e.name : 'unknown' }, '소명 사본을 보내지 못했다');
      }
    }
    if (ok) this.#sentAt.set(c.caseId, nowMs);
    const recorded = recordAppealNotices({ case: c, receipts, nowMs }) ?? deadlineExclusion(c, nowMs);
    if (recorded) {
      const out = await this.d.store.updateCase(recorded.next, c.version, recorded.events, {});
      // 늘어난 기한도 팬 화면에 보여야 한다. 판이 어긋났으면 다음 바퀴가 새 사건으로 다시 본다
      if (out.ok) this.#dirty.set(c.caseId, recorded.next.version);
    }
    return ok;
  }

  /** 1분 [가정] 바퀴: 전달을 모르는 사건은 매번, 나머지 열린 사건은 10분마다 다시 보낸다 */
  async run(): Promise<number> {
    await this.flush();
    const nowMs = this.d.now();
    let n = 0;
    for await (const c of allItems((p) => this.d.store.listCases(p))) {
      if (c.closedAtMs !== null && nowMs - c.closedAtMs > CLOSED_RESEND_MS) {
        this.#sentAt.delete(c.caseId);
        continue;
      }
      const waiting = [...undeliveredAppealNotices(c, c.members.map((m) => m.accountId)), ...[...requestedHolders(c).keys()].filter((id) => ['PENDING', 'FAILED'].includes(appealNoticeOf(c, id).status))].length > 0;
      if (!waiting && nowMs - (this.#sentAt.get(c.caseId) ?? -Infinity) < RESEND_EVERY_MS) continue;
      if (appealRecipients(c).length === 0) continue;
      try {
        await this.sync(c);
        n += 1;
      } catch (e) {
        this.d.log?.({ event: 'fraud-appeal-copy-sync-failed', err: e instanceof Error ? e.name : 'unknown' }, '소명 사본 다시 보내기가 실패했다');
      }
    }
    await this.flush();
    return n;
  }
}
