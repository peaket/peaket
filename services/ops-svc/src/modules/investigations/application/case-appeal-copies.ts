// F-04-15 소명 화면용 사본: 소명 요청 뒤와 소명·이의 판단 뒤에 결제자·받은 사람의 사본을 쓴다.
import { objectionWindowEndMs } from '../domain/fraud-action.js';
import type { FraudCaseRecord } from '../domain/investigation.js';
import type { FraudAppealCopies, FraudAppealCopy, FraudTicketDirectory } from '../domain/ports.js';
import { appealStateOf, objectionStateOf, priorityPurchaseOf } from './action-copies.js';
import type { InvestigationsDeps } from './investigations.js';

/** 사건 기록의 마지막 조치 실행에서 이 계정(결제자/받는 사람)의 취소 표를 뽑는다. */
function actionResultOf(c: FraudCaseRecord, accountId: string, party: 'payer' | 'holder'): { cancelledTicketIds: string[] } | null {
  for (const e of [...c.events].reverse()) {
    if (e.kind !== 'ACTION_EXECUTED' || !e.detail) continue;
    const results = Array.isArray(e.detail.results) ? (e.detail.results as { ticketId?: string; outcome?: string }[]) : [];
    const targets = Array.isArray(e.detail.targets) ? (e.detail.targets as { ticketId?: string; payerAccountId?: string; holderAccountId?: string }[]) : [];
    const ids = results
      .filter((x) => x.outcome === 'ACCEPTED')
      .map((x) => targets.find((t) => t.ticketId === x.ticketId))
      .filter((t): t is { ticketId?: string; payerAccountId?: string; holderAccountId?: string } => t !== undefined && (party === 'payer' ? t.payerAccountId === accountId : t.holderAccountId === accountId))
      .map((t) => t.ticketId)
      .filter((x): x is string => typeof x === 'string');
    if (ids.length > 0) return { cancelledTicketIds: [...new Set(ids)] };
  }
  return null;
}

function excludedForHolder(c: FraudCaseRecord, holderId: string): string[] {
  for (const e of [...c.events].reverse()) {
    if (e.kind !== 'ACTION_EXECUTED' || !e.detail) continue;
    const results = Array.isArray(e.detail.results) ? (e.detail.results as { ticketId?: string; outcome?: string }[]) : [];
    const targets = Array.isArray(e.detail.targets) ? (e.detail.targets as { ticketId?: string; holderAccountId?: string }[]) : [];
    return targets
      .filter((t) => t.holderAccountId === holderId)
      .filter((t) => results.find((r) => r.ticketId === t.ticketId)?.outcome !== 'ACCEPTED')
      .map((t) => t.ticketId)
      .filter((x): x is string => typeof x === 'string');
  }
  return [];
}

function priorityOf(c: FraudCaseRecord, accountId: string): Record<string, unknown>[] {
  const granted = [...c.events].reverse().find((e) => e.kind === 'PRIORITY_GRANTED' && e.detail);
  const grants = granted && Array.isArray(granted.detail!.grants) ? (granted.detail!.grants as Record<string, unknown>[]) : [];
  return grants
    .filter((g) => g.accountId === accountId)
    .map(priorityPurchaseOf);
}

function objectionNoteOf(c: FraudCaseRecord, accountId: string): string | null {
  const decided = [...c.events].reverse().find((e) => e.kind === 'OBJECTION_DECIDED' && e.detail?.accountId === accountId);
  return typeof decided?.detail?.reason === 'string' ? decided.detail.reason : null;
}

type ActionTickets = Awaited<ReturnType<FraudTicketDirectory['listForAction']>>;

/** 소명 사본을 볼 받은 사람과 그 표: 소명 요청 때 알린 사람, 그 기록이 없으면 결제자와 가진 사람이 다른 표에서 모은다 */
function noticedHoldersOf(c: FraudCaseRecord, paid: ActionTickets): Map<string, string[]> {
  const holders = new Map<string, string[]>();
  const requested = [...c.events].reverse().find((e) => e.kind === 'APPEAL_REQUESTED' && e.detail);
  const notified = requested && Array.isArray(requested.detail!.notifiedHolders) ? (requested.detail!.notifiedHolders as { accountId: string; ticketIds: string[] }[]) : [];
  for (const h of notified) holders.set(h.accountId, h.ticketIds);
  if (holders.size > 0) return holders;
  for (const t of paid) {
    if (t.holderAccountId === t.payerAccountId) continue;
    holders.set(t.holderAccountId, [...(holders.get(t.holderAccountId) ?? []), t.ticketId]);
  }
  return holders;
}

export class CaseAppealCopies {
  constructor(private readonly d: Pick<InvestigationsDeps, 'copies' | 'tickets'>) {}

  /** 결제자들의 표. 티켓 조회가 없거나 실패하면 빈 목록이다(사본은 표 없이 쓴다) */
  async #payerTickets(eventId: string, payerAccountIds: readonly string[]): Promise<ActionTickets> {
    return this.d.tickets ? await this.d.tickets.listForAction({ eventId, payerAccountIds }).catch(() => []) : [];
  }

  /** 화면용 사본 하나를 쓴다. 사본을 만들거나 쓰다 실패해도 이미 저장한 소명 요청·판단을 막지 않는다(다음 정비·재요청이 다시 쓴다) */
  async #trySetCopy(copies: FraudAppealCopies, copyOf: () => FraudAppealCopy): Promise<void> {
    try {
      await copies.set(copyOf());
    } catch {
      // 위 설명대로 삼킨다
    }
  }

  /** 소명·이의 판단 뒤 화면용 사본(PAYER·HOLDER)을 상태·조치 결과·이의·우선 구매와 함께 쓴다(IR-04·05). */
  async writeDecision(c: FraudCaseRecord, eventId: string, accounts: readonly string[]): Promise<void> {
    const copies = this.d.copies;
    if (!copies) return;
    const rows = await this.#payerTickets(eventId, accounts);
    for (const accountId of accounts) {
      const m = c.members.find((x) => x.accountId === accountId);
      if (!m) continue;
      const paid = rows.filter((t) => t.payerAccountId === accountId);
      const state = appealStateOf(m.appealResult);
      const actionResult = actionResultOf(c, accountId, 'payer');
      const objectionState = objectionStateOf(m.objectionResult);
      await this.#trySetCopy(copies, () => ({
        caseId: c.caseId,
        eventId,
        accountId,
        version: c.version,
        party: 'PAYER',
        state,
        caseStatus: c.status,
        reasonCategories: [c.reasonCategory],
        ...(m.appealDueAtMs !== null ? { dueAtMs: m.appealDueAtMs } : {}),
        lockedTicketIds: paid.map((t) => t.ticketId),
        heldTicketIds: [],
        excludedTicketIds: [],
        lockActive: false,
        lockExpiresAtMs: m.lockExpiresAtMs,
        objectionDueAtMs: objectionWindowEndMs(m),
        objectionState,
        objectionNote: objectionNoteOf(c, accountId),
        actionResult,
        priorityPurchases: priorityOf(c, accountId),
      }));
      for (const [holderId, held] of noticedHoldersOf(c, paid)) {
        await this.#trySetCopy(copies, () => ({
          caseId: c.caseId,
          eventId,
          accountId: holderId,
          version: c.version,
          party: 'HOLDER',
          state,
          caseStatus: c.status,
          reasonCategories: [],
          ...(m.appealDueAtMs !== null ? { dueAtMs: m.appealDueAtMs } : {}),
          lockedTicketIds: [],
          heldTicketIds: held,
          excludedTicketIds: excludedForHolder(c, holderId),
          lockActive: false,
          lockExpiresAtMs: null,
          objectionDueAtMs: null,
          objectionState: 'NONE',
          objectionNote: null,
          actionResult: actionResultOf(c, holderId, 'holder'),
          priorityPurchases: [],
        }));
      }
    }
  }

  /** F-04-15: 소명 요청 뒤 결제자·받은 사람 화면용 사본. 사본 실패는 소명 요청·잠금을 막지 않는다. */
  async writeRequested(
    caseId: string,
    next: FraudCaseRecord,
    body: { accountIds: readonly string[]; reasonCategories: readonly FraudCaseRecord['reasonCategory'][] },
    dueAtMs: number,
    holders: ReadonlyMap<string, readonly string[]>,
  ): Promise<void> {
    const copies = this.d.copies;
    if (!copies) return;
    const eventId = next.eventId;
    const ticketRows = await this.#payerTickets(eventId, body.accountIds);
    for (const accountId of body.accountIds) {
      const member = next.members.find((m) => m.accountId === accountId);
      const lockedTicketIds = ticketRows.filter((t) => t.payerAccountId === accountId).map((t) => t.ticketId);
      await this.#trySetCopy(copies, () => ({
        caseId,
        eventId,
        accountId,
        version: next.version,
        lockActive: true,
        objectionDueAtMs: null,
        actionResult: null,
        party: 'PAYER',
        state: 'OPEN',
        reasonCategories: [...body.reasonCategories],
        dueAtMs,
        lockedTicketIds,
        heldTicketIds: [],
        lockExpiresAtMs: member?.lockExpiresAtMs ?? null,
        caseStatus: next.status,
        objectionState: 'NONE',
        objectionNote: null,
        excludedTicketIds: [],
      }));
    }
    for (const [accountId, ticketIds] of holders) {
      await this.#trySetCopy(copies, () => ({
        caseId,
        eventId,
        accountId,
        version: next.version,
        lockActive: false,
        objectionDueAtMs: null,
        actionResult: null,
        party: 'HOLDER',
        state: 'OPEN',
        reasonCategories: [],
        dueAtMs,
        lockedTicketIds: [],
        heldTicketIds: [...ticketIds],
        lockExpiresAtMs: null,
        caseStatus: next.status,
        objectionState: 'NONE',
        objectionNote: null,
        excludedTicketIds: [],
      }));
    }
  }
}
