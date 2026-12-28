// 이의가 인정된 계정의 우선 구매 권리와 보상 건 열기(F-04-13).
// 정본: docs/features/forensic-replay.md §6.7.4~§6.7.8, docs/features/transfer-refund.md §7.4.
import type { FraudCaseRecord } from '../domain/investigation.js';
import type { FraudApprovalRecord } from '../domain/ports.js';
import type { FraudActionsDeps } from './fraud-action-deps.js';

/** 이 계정에서 취소된 표마다 우선 구매 권리를 만든다. 취소된 표가 없으면 비어 있다 */
export async function priorityForAccount(d: Pick<FraudActionsDeps, 'priority'>, c: FraudCaseRecord, caseId: string, accountId: string, actorId: string): Promise<Record<string, unknown>[]> {
  if (!d.priority) return [];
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
  const out = await d.priority.run({ caseId, accountId, eventId: c.eventId, cancelledTicketIds: ids, cancelledTicketId: ids[0]!, decision: 'ACCEPTED', actedBy: actorId });
  return out.grants.map((g, i) => ({ ...g, accountId, ...(g.ticketId ? {} : { ticketId: ids[i] ?? ids[0]! }) }));
}

export async function reversalPriority(d: Pick<FraudActionsDeps, 'priority'>, c: FraudCaseRecord, r: FraudApprovalRecord, accounts: readonly string[], actorId: string): Promise<Record<string, unknown>[]> {
  const all: Record<string, unknown>[] = [];
  for (const a of accounts) {
    const grants = await priorityForAccount(d, c, r.caseId, a, actorId);
    all.push(...grants);
  }
  return all;
}

/**
 * 자리가 없거나 입장이 시작돼 우선 구매를 줄 수 없는 표마다 보상 건을 연다. 열지 못한 것의 메모를 돌려준다.
 * 메모는 부르는 쪽이 사건과 한 번에 쓴다(여기서 따로 쓰면 사건 판이 올라 뒤의 사건 쓰기가 412가 된다)
 */
export async function openCompensations(d: Pick<FraudActionsDeps, 'compensation'>, c: FraudCaseRecord, grants: readonly Record<string, unknown>[], actorId: string): Promise<string[]> {
  if (!d.compensation) return [];
  const notes: string[] = [];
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
      notes.push('COMPENSATION_ACCOUNT_UNKNOWN');
      continue;
    }
    try {
      await d.compensation.open({ caseId: c.caseId, eventId: c.eventId, accountId, ticketId, reason: result, actorId });
    } catch {
      notes.push('COMPENSATION_CREATE_FAILED');
    }
  }
  return notes;
}
