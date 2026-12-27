// 소명 요청이 고객에게 전달됐는지(ADR-0558, 소유자 결정 D24-20). 정본: docs/features/forensic-replay.md §6.7.5 '전달 확인'.
// 순수 함수다. 전달 여부는 사건 기록(지울 수 없는 fraud_case_event)에서만 읽는다.
import { nextSeqOf, type FraudCaseEventRecord, type FraudCaseRecord, type FraudClusterMemberRecord } from './investigation.js';

/** 전달된 때부터 적어도 이만큼은 소명할 시간을 준다(POL-046 ③의 '24시간 [가정] 아래로 내리지 않는다') */
export const APPEAL_MIN_AFTER_DELIVERY_MS = 24 * 3_600_000;
/** 전달되지 않은 채 기한이 이만큼 안으로 다가오면 기한을 미룬다 [가정] */
export const APPEAL_EXTEND_BEFORE_MS = 3_600_000;

export type AppealNoticeStatus = 'NOT_REQUESTED' | 'PENDING' | 'DELIVERED' | 'ANSWERED' | 'FAILED';
export type AppealParty = 'PAYER' | 'HOLDER';

/** core-svc가 알려 준 전달 상태(SetFraudAppealViewResponse) */
export interface AppealNoticeReceipt {
  readonly delivery: 'UNKNOWN' | 'PENDING' | 'DELIVERED' | 'FAILED';
  readonly deliveredAtMs: number | null;
}

const isoOf = (ms: number): string => new Date(ms).toISOString();
const last = (c: FraudCaseRecord, kind: string, accountId: string): FraudCaseEventRecord | undefined =>
  c.events.findLast((e) => e.kind === kind && e.detail?.accountId === accountId);

/** 소명 요청 때 함께 알린 받은 사람(사건 계정이 결제한 표를 양도로 받은 사람)과 그 표 */
export function requestedHolders(c: FraudCaseRecord): Map<string, { ticketIds: string[]; dueAtMs: number }> {
  const out = new Map<string, { ticketIds: string[]; dueAtMs: number }>();
  for (const e of c.events) {
    if (e.kind !== 'APPEAL_REQUESTED' || !Array.isArray(e.detail?.notifiedHolders)) continue;
    const due = typeof e.detail.dueAt === 'string' ? Date.parse(e.detail.dueAt) : Number.NaN;
    for (const h of e.detail.notifiedHolders as { accountId?: unknown; ticketIds?: unknown }[]) {
      if (typeof h?.accountId !== 'string') continue;
      const cur = out.get(h.accountId) ?? { ticketIds: [], dueAtMs: 0 };
      const ids = Array.isArray(h.ticketIds) ? h.ticketIds.map(String) : [];
      out.set(h.accountId, { ticketIds: [...new Set([...cur.ticketIds, ...ids])], dueAtMs: Math.max(cur.dueAtMs, Number.isFinite(due) ? due : (c.appealDueAtMs ?? 0)) });
    }
  }
  for (const e of c.events) {
    const id = e.detail?.accountId;
    const h = typeof id === 'string' ? out.get(id) : undefined;
    if (h && e.detail?.party === 'HOLDER' && typeof e.detail.dueAt === 'string') h.dueAtMs = Math.max(h.dueAtMs, Date.parse(e.detail.dueAt));
  }
  return out;
}

const answered = (c: FraudCaseRecord, accountId: string): boolean => {
  const m = c.members.find((x) => x.accountId === accountId);
  // 판단(ACCEPTED·REJECTED)은 낸 소명에만 할 수 있다(decideAppeals)
  return m?.appealResult === 'SUBMITTED' || m?.appealResult === 'ACCEPTED' || m?.appealResult === 'REJECTED' || last(c, 'APPEAL_RECEIVED', accountId) !== undefined;
};

/** 화면에 보일 전달 상태 */
export function appealNoticeOf(c: FraudCaseRecord, accountId: string): { status: AppealNoticeStatus; deliveredAt: string | null } {
  const delivered = last(c, 'APPEAL_NOTICE_DELIVERED', accountId);
  const deliveredAt = typeof delivered?.detail?.deliveredAt === 'string' ? delivered.detail.deliveredAt : null;
  if (answered(c, accountId)) return { status: 'ANSWERED', deliveredAt };
  if (delivered) return { status: 'DELIVERED', deliveredAt };
  const m = c.members.find((x) => x.accountId === accountId);
  if ((!m || m.appealResult === 'NOT_REQUESTED') && !requestedHolders(c).has(accountId)) return { status: 'NOT_REQUESTED', deliveredAt: null };
  return { status: last(c, 'APPEAL_NOTICE_FAILED', accountId) ? 'FAILED' : 'PENDING', deliveredAt: null };
}

const reached = (c: FraudCaseRecord, accountId: string): boolean => {
  const { status } = appealNoticeOf(c, accountId);
  return status === 'DELIVERED' || status === 'ANSWERED';
};

/** 소명을 요청했지만 전달됐다는 기록이 없는 사건 계정. 요청하지 않은 계정은 조치 요청 규칙이 따로 막는다 */
export function undeliveredAppealNotices(c: FraudCaseRecord, accountIds: readonly string[]): string[] {
  return accountIds.filter((id) => {
    const m = c.members.find((x) => x.accountId === id && x.removedAtMs === null);
    return (m?.appealResult === 'PENDING' || m?.appealResult === 'EXPIRED') && !reached(c, id);
  });
}

type HeldTicket = { payerAccountId: string; holderAccountId: string };
/** 사건 밖의 다른 사람이 양도로 받아 가진 표 */
const heldByOthers = <T extends HeldTicket>(c: FraudCaseRecord, targets: readonly T[]): T[] => {
  const own = new Set(c.members.filter((m) => m.removedAtMs === null).map((m) => m.accountId));
  return targets.filter((t) => t.holderAccountId !== t.payerAccountId && !own.has(t.holderAccountId));
};

/** 취소할 표를 양도로 받은 사람 가운데, 소명 안내를 보냈지만 전달되지 않은 사람(ADR-0173 결정 4: 받은 사람도 같은 소명 기회를 받는다) */
export function undeliveredTargets(c: FraudCaseRecord, targets: readonly HeldTicket[]): string[] {
  const asked = requestedHolders(c);
  return [...new Set(heldByOthers(c, targets).map((t) => t.holderAccountId))].filter((id) => asked.has(id) && !reached(c, id));
}

/** 소명 기회를 받은 적이 없는 사람이 지금 가진 표. 취소하지 않고 건너뛴다(forensic-replay §6.7.5 '실행') */
export function unaskedTargets<T extends HeldTicket>(c: FraudCaseRecord, targets: readonly T[]): T[] {
  const asked = requestedHolders(c);
  return heldByOthers(c, targets).filter((t) => !asked.has(t.holderAccountId));
}

/** 이 사건에서 소명 요청을 받은 사람과 갈래(뺀 계정 제외) */
export function appealRecipients(c: FraudCaseRecord): { accountId: string; party: AppealParty }[] {
  const payers = c.members.filter((m) => m.removedAtMs === null && m.appealResult !== 'NOT_REQUESTED').map((m) => ({ accountId: m.accountId, party: 'PAYER' as const }));
  const own = new Set(c.members.map((m) => m.accountId));
  return [...payers, ...[...requestedHolders(c).keys()].filter((id) => !own.has(id)).map((accountId) => ({ accountId, party: 'HOLDER' as const }))];
}

const dueOf = (c: FraudCaseRecord, accountId: string, party: AppealParty): number =>
  (party === 'PAYER' ? c.members.find((m) => m.accountId === accountId)?.appealDueAtMs : requestedHolders(c).get(accountId)?.dueAtMs) ?? c.appealDueAtMs ?? 0;

/**
 * 전달 상태를 사건 기록에 옮긴다. 바뀐 것이 없으면 null이다.
 * - 전달됐으면 전달된 때부터 24시간이 되도록 기한을 늘린다(이미 충분하면 그대로).
 * - 전달되지 않은 채 기한이 다가오면 지금부터 24시간으로 미룬다. 양도 잠금의 최대 기한(14일)이 지나면 더 미루지 않는다.
 *   그 뒤에도 전달 기록이 없으면 표 취소와 이용 제한은 막힌 채로 남는다.
 */
export function recordAppealNotices(o: {
  readonly case: FraudCaseRecord;
  readonly receipts: ReadonlyMap<string, AppealNoticeReceipt>;
  readonly nowMs: number;
}): { next: FraudCaseRecord; events: FraudCaseEventRecord[] } | null {
  const events: FraudCaseEventRecord[] = [];
  const members: FraudClusterMemberRecord[] = o.case.members.map((m) => ({ ...m, signals: [...m.signals] }));
  let seq = nextSeqOf(o.case);
  let caseDue = o.case.appealDueAtMs;
  const lockEnds = o.case.members.map((m) => m.lockExpiresAtMs).filter((x): x is number => x !== null);
  const giveUpAtMs = lockEnds.length > 0 ? Math.max(...lockEnds) : Number.POSITIVE_INFINITY;
  const add = (kind: string, detail: Record<string, unknown>): void => void events.push({ seq: seq++, kind, actorId: null, note: null, detail, occurredAtMs: o.nowMs });
  const extendTo = (accountId: string, party: AppealParty, dueAtMs: number): void => {
    const m = party === 'PAYER' ? members.find((x) => x.accountId === accountId) : undefined;
    if (m) m.appealDueAtMs = dueAtMs;
    if (m) caseDue = Math.max(caseDue ?? 0, dueAtMs);
  };
  for (const { accountId, party } of appealRecipients(o.case)) {
    const status = appealNoticeOf(o.case, accountId).status;
    if (status === 'DELIVERED' || status === 'ANSWERED') continue;
    const r = o.receipts.get(accountId);
    const due = dueOf(o.case, accountId, party);
    if (r?.delivery === 'DELIVERED') {
      const deliveredAtMs = Math.min(r.deliveredAtMs ?? o.nowMs, o.nowMs);
      const dueAtMs = Math.max(due, deliveredAtMs + APPEAL_MIN_AFTER_DELIVERY_MS);
      extendTo(accountId, party, dueAtMs);
      add('APPEAL_NOTICE_DELIVERED', { accountId, party, deliveredAt: isoOf(deliveredAtMs), dueAt: isoOf(dueAtMs) });
      continue;
    }
    if (r?.delivery === 'FAILED' && status !== 'FAILED') add('APPEAL_NOTICE_FAILED', { accountId, party });
    if (o.nowMs >= due - APPEAL_EXTEND_BEFORE_MS && o.nowMs < giveUpAtMs) {
      const dueAtMs = o.nowMs + APPEAL_MIN_AFTER_DELIVERY_MS;
      extendTo(accountId, party, dueAtMs);
      add('APPEAL_DUE_EXTENDED', { accountId, party, dueAt: isoOf(dueAtMs), reason: 'NOTICE_NOT_DELIVERED' });
    }
  }
  if (events.length === 0) return null;
  return { next: { ...o.case, members, appealDueAtMs: caseDue, version: o.case.version + 1, events: [...o.case.events, ...events] }, events };
}
