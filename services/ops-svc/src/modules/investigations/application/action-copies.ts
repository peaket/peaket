// 조치 결과·이의 판단 뒤 팬 화면용 사본(PAYER·HOLDER)의 값 만들기(F-04-13, IR-04·05). 보내기는 FraudActions가 한다.
// 정본: docs/features/forensic-replay.md §6.7.4~§6.7.8, docs/features/transfer-refund.md §7.4.
// 순수 함수다. 저장소·시계를 쓰지 않는다.
import { objectionWindowEndMs } from '../domain/fraud-action.js';
import type { FraudCaseRecord } from '../domain/investigation.js';
import type { FraudAppealCopy } from '../domain/ports.js';

export interface ActionTarget {
  readonly ticketId: string;
  readonly payerAccountId: string;
  readonly holderAccountId: string;
}

export interface ActionResultRow {
  readonly ticketId: string;
  readonly outcome: string;
}

/** 사본에 실을 조치 하나의 값 */
export interface ActionCopyInput {
  readonly c: FraudCaseRecord;
  readonly version: number;
  readonly accounts: readonly string[];
  readonly targets: readonly ActionTarget[];
  readonly results?: readonly ActionResultRow[];
  readonly priority?: readonly Record<string, unknown>[];
  readonly restrictedUntilMs?: number | null;
  readonly objection?: { readonly state: 'ACCEPTED' | 'REJECTED'; readonly note: string | null };
}

/** 사건 기록의 마지막 조치 실행에 남긴 목록 하나. 없으면 비어 있다 */
function lastExecutedList<T>(c: FraudCaseRecord, key: 'results' | 'targets'): T[] {
  const last = c.events.findLast((e) => e.kind === 'ACTION_EXECUTED' && e.detail);
  const list = last?.detail?.[key];
  return Array.isArray(list) ? (list as T[]) : [];
}

/** 사건 기록의 마지막 조치 실행 결과(취소된 표·실패). 사본의 actionResult를 다시 만들 때 쓴다. */
export const lastActionResultRows = (c: FraudCaseRecord): ActionResultRow[] => lastExecutedList(c, 'results');

/** 사건 기록의 마지막 조치 실행 대상(표·결제자·받는 사람). 사본의 actionResult를 다시 만들 때 쓴다. */
export const lastActionTargets = (c: FraudCaseRecord): ActionTarget[] => lastExecutedList(c, 'targets');

/** 사건 기록의 우선 구매 권리(계정 태그 포함). */
export function allPriorityGrants(c: FraudCaseRecord): Record<string, unknown>[] {
  const rows: Record<string, unknown>[] = [];
  for (const e of c.events) {
    if (e.kind === 'PRIORITY_GRANTED' && e.detail && Array.isArray(e.detail.grants)) rows.push(...(e.detail.grants as Record<string, unknown>[]));
  }
  return rows;
}

/** 사건 계정의 소명 결과를 사본의 상태로. 아직 내지 않았으면 OPEN이다 */
export function appealStateOf(result: string | undefined): NonNullable<FraudAppealCopy['state']> {
  if (result === 'ACCEPTED' || result === 'REJECTED' || result === 'EXPIRED' || result === 'SUBMITTED') return result;
  return 'OPEN';
}

/** 사건 계정의 이의 결과를 사본의 상태로. 없으면 NONE이다 */
export function objectionStateOf(result: string | null | undefined): NonNullable<FraudAppealCopy['objectionState']> {
  if (result === 'SUBMITTED' || result === 'ACCEPTED' || result === 'REJECTED') return result;
  return 'NONE';
}

const outcomeOf = (o: ActionCopyInput, ticketId: string): string | undefined => o.results?.find((r) => r.ticketId === ticketId)?.outcome;

/** 결제자에게 보일 조치 결과: 취소된 표와 이용 제한 끝. 둘 다 없으면 null */
export function payerActionResult(o: ActionCopyInput, accountId: string): Record<string, unknown> | null {
  const cancelledTicketIds = o.targets.filter((t) => t.payerAccountId === accountId && outcomeOf(o, t.ticketId) === 'ACCEPTED').map((t) => t.ticketId);
  const restrictedUntilMs = o.restrictedUntilMs ?? null;
  if (cancelledTicketIds.length === 0 && restrictedUntilMs === null) return null;
  return { cancelledTicketIds, ...(restrictedUntilMs === null ? {} : { restrictedUntilMs }) };
}

/** 우선 구매 권리 한 줄을 팬 화면에 보일 모양으로 */
export const priorityPurchaseOf = (g: Record<string, unknown>): Record<string, unknown> => ({
  grantId: String(g.grantId ?? ''),
  seatLabel: String(g.seatLabel ?? g.seatId ?? g.ticketId ?? ''),
  price: Number(g.price ?? 0),
  expiresAtMs: typeof g.expiresAt === 'string' ? Date.parse(g.expiresAt) : Number(g.expiresAtMs ?? 0),
  status: g.status === 'USED' || g.status === 'EXPIRED' || g.status === 'WITHDRAWN' ? g.status : 'OFFERED',
});

/** 결제자에게 보일 우선 구매 권리 */
export function payerPriorityPurchases(o: ActionCopyInput, accountId: string): Record<string, unknown>[] {
  return (o.priority ?? [])
    .filter((g) => g.accountId === accountId)
    .map(priorityPurchaseOf);
}

/** IR-05: 잠긴 표 목록은 그 조치의 대상이 아니라 소명 요청 때 잠근 전체 목록이다. 표를 읽지 못했으면 조치 대상으로 채운다 */
function lockedTicketIdsOf(o: ActionCopyInput, allTickets: readonly ActionTarget[], accountId: string): string[] {
  const source = allTickets.length > 0 ? allTickets : o.targets;
  return source.filter((t) => t.payerAccountId === accountId).map((t) => t.ticketId);
}

export function payerCopyOf(
  o: ActionCopyInput,
  accountId: string,
  allTickets: readonly ActionTarget[],
  shown: { readonly actionResult: Record<string, unknown> | null; readonly priorityPurchases: readonly Record<string, unknown>[] },
): FraudAppealCopy {
  const m = o.c.members.find((x) => x.accountId === accountId);
  const dueAtMs = m?.appealDueAtMs ?? o.c.appealDueAtMs;
  return {
    caseId: o.c.caseId,
    eventId: o.c.eventId,
    accountId,
    version: o.version,
    party: 'PAYER',
    state: appealStateOf(m?.appealResult),
    caseStatus: o.c.status,
    reasonCategories: [o.c.reasonCategory],
    ...(dueAtMs !== null ? { dueAtMs } : {}),
    lockedTicketIds: lockedTicketIdsOf(o, allTickets, accountId),
    heldTicketIds: [],
    excludedTicketIds: [],
    lockActive: false,
    lockExpiresAtMs: m?.lockExpiresAtMs ?? null,
    objectionDueAtMs: m ? objectionWindowEndMs(m) : null,
    objectionState: o.objection?.state ?? objectionStateOf(m?.objectionResult),
    objectionNote: o.objection?.note ?? null,
    actionResult: shown.actionResult,
    priorityPurchases: shown.priorityPurchases,
  };
}

/** 결제자가 아닌 받은 사람에게 알릴 표: 취소된 것과 취소 대상에서 빠진 것(결과가 없는 표는 어느 쪽도 아니다) */
export interface HolderOutcome {
  readonly holderId: string;
  readonly cancelled: readonly string[];
  readonly excluded: readonly string[];
}

export function holderOutcomesOf(o: ActionCopyInput): HolderOutcome[] {
  const holders = new Map<string, { cancelled: string[]; excluded: string[] }>();
  for (const t of o.targets) {
    if (typeof t.holderAccountId !== 'string' || t.holderAccountId === t.payerAccountId) continue;
    const cur = holders.get(t.holderAccountId) ?? { cancelled: [], excluded: [] };
    const outcome = outcomeOf(o, t.ticketId);
    if (outcome === 'ACCEPTED') cur.cancelled.push(t.ticketId);
    else if (outcome !== undefined) cur.excluded.push(t.ticketId);
    holders.set(t.holderAccountId, cur);
  }
  return [...holders].map(([holderId, v]) => ({ holderId, ...v }));
}

/** IR-05: 받은 사람이 가진 표는 소명 요청 때 알린 목록이고, 그 기록에 없으면 지금 가진 표다 */
function heldTicketIdsOf(c: FraudCaseRecord, allTickets: readonly ActionTarget[], holderId: string): string[] {
  const requested = c.events.findLast((e) => e.kind === 'APPEAL_REQUESTED' && e.detail);
  const notified = Array.isArray(requested?.detail?.notifiedHolders) ? (requested.detail.notifiedHolders as { accountId: string; ticketIds: string[] }[]) : [];
  const fromEvent = notified.find((h) => h.accountId === holderId);
  if (fromEvent) return [...fromEvent.ticketIds];
  return allTickets.filter((t) => t.holderAccountId === holderId && t.holderAccountId !== t.payerAccountId).map((t) => t.ticketId);
}

export function holderCopyOf(o: ActionCopyInput, holder: HolderOutcome, allTickets: readonly ActionTarget[]): FraudAppealCopy {
  const payer = o.c.members.find((m) => o.targets.some((t) => t.holderAccountId === holder.holderId && t.payerAccountId === m.accountId));
  return {
    caseId: o.c.caseId,
    eventId: o.c.eventId,
    accountId: holder.holderId,
    version: o.version,
    party: 'HOLDER',
    state: appealStateOf(payer?.appealResult),
    caseStatus: o.c.status,
    reasonCategories: [],
    lockedTicketIds: [],
    heldTicketIds: heldTicketIdsOf(o.c, allTickets, holder.holderId),
    excludedTicketIds: holder.excluded,
    lockActive: false,
    lockExpiresAtMs: null,
    objectionDueAtMs: null,
    objectionState: 'NONE',
    objectionNote: null,
    actionResult: holder.cancelled.length > 0 ? { cancelledTicketIds: holder.cancelled } : null,
    priorityPurchases: [],
  };
}
