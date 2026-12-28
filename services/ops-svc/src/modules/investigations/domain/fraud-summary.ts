// F-04-19 부정 예매 사건 집계(동결 로컬, LCH-330).
// 정본: docs/features/analytics.md §3.2·§5.2·§6.3·§11(A-T24), docs/features/forensic-replay.md §6.6(FX-T17).
// 사람 단위 행을 넘기지 않는다. 출력은 회차 × 사유 범주의 수와 지표 32의 분자·분모다.
import type { FraudReasonCategory } from './investigation.js';

export const FRAUD_SUMMARY_MIN_CELL = 5;
export const FRAUD_SUMMARY_OTHER = 'OTHER' as const;
export type FraudSummaryReason = FraudReasonCategory | typeof FRAUD_SUMMARY_OTHER;

export interface FraudSummaryRow {
  eventId: string;
  reasonCategory: FraudSummaryReason;
  caseCount: number;
  appealRequestedAccounts: number;
  appealAcceptedAccounts: number;
  objectionAcceptedAccounts: number;
  actionedAccounts: number;
  actionedTickets: number;
}

/** 집계가 읽는 사건의 칸만. 저장소는 사건 기록·메모를 읽지 않고 이 칸만 읽는다 */
export interface FraudSummaryCase {
  readonly eventId: string;
  readonly reasonCategory: FraudReasonCategory;
  readonly members: readonly {
    readonly accountId: string;
    readonly ticketCount: number;
    readonly removedAtMs?: number | null;
    readonly appealRequestedAtMs?: number | null;
    readonly appealResult: string;
    readonly objectionResult?: string | null;
    readonly actionNotifiedAtMs?: number | null;
  }[];
}

/** 이 사건의 조치로 취소한 표. 실패한 뒤 다시 실행한 결과가 겹쳐도 표마다 한 번만 센다 */
export function cancelledTicketIdsOf(c: { readonly events: readonly { readonly kind: string; readonly detail?: Record<string, unknown> | null }[] }): string[] {
  const results = c.events.filter((e) => e.kind === 'ACTION_EXECUTED').flatMap((e) => (Array.isArray(e.detail?.results) ? (e.detail.results as { ticketId?: unknown; outcome?: unknown }[]) : []));
  return [...new Set(results.filter((r) => r.outcome === 'ACCEPTED').map((r) => String(r.ticketId)))];
}

const ORDER: readonly FraudReasonCategory[] = ['MACRO_BOT', 'QUEUE_BYPASS', 'CAPTCHA_BYPASS', 'ACCOUNT_LENDING', 'LIMIT_EVASION'];

interface AccountTally {
  ticketCount: number;
  appealRequested: boolean;
  appealAccepted: boolean;
  objectionAccepted: boolean;
  actioned: boolean;
}

interface Group {
  eventId: string;
  reasonCategory: FraudSummaryReason;
  caseCount: number;
  accounts: Map<string, AccountTally>;
}

function activeMembers(c: FraudSummaryCase) {
  return c.members.filter((m) => m.removedAtMs === null || m.removedAtMs === undefined);
}

/** 한 계정이 여러 번 나오면 한 명으로 합친다: 표 수는 가장 큰 값, 나머지는 한 번이라도 있었는지 */
function mergeAccount(accounts: Map<string, AccountTally>, accountId: string, tally: AccountTally): void {
  const prev = accounts.get(accountId);
  accounts.set(accountId, {
    ticketCount: Math.max(prev?.ticketCount ?? 0, tally.ticketCount),
    appealRequested: (prev?.appealRequested ?? false) || tally.appealRequested,
    appealAccepted: (prev?.appealAccepted ?? false) || tally.appealAccepted,
    objectionAccepted: (prev?.objectionAccepted ?? false) || tally.objectionAccepted,
    actioned: (prev?.actioned ?? false) || tally.actioned,
  });
}

function addToGroup(g: Group, c: FraudSummaryCase): void {
  g.caseCount += 1;
  for (const m of activeMembers(c)) {
    mergeAccount(g.accounts, m.accountId, {
      ticketCount: m.ticketCount,
      appealRequested: m.appealRequestedAtMs !== null && m.appealRequestedAtMs !== undefined,
      appealAccepted: m.appealResult === 'ACCEPTED',
      objectionAccepted: m.objectionResult === 'ACCEPTED',
      actioned: m.actionNotifiedAtMs !== null && m.actionNotifiedAtMs !== undefined,
    });
  }
}

/** 회차 × 사유 묶음. 회차 차례는 사건에 처음 나온 순서다 */
function groupCases(cases: readonly FraudSummaryCase[]): { groups: Group[]; eventOrder: string[] } {
  const groups = new Map<string, Group>();
  const eventOrder: string[] = [];
  for (const c of cases) {
    const key = `${c.eventId}\u0000${c.reasonCategory}`;
    let g = groups.get(key);
    if (!g) {
      g = { eventId: c.eventId, reasonCategory: c.reasonCategory, caseCount: 0, accounts: new Map() };
      groups.set(key, g);
      if (!eventOrder.includes(c.eventId)) eventOrder.push(c.eventId);
    }
    addToGroup(g, c);
  }
  return { groups: [...groups.values()], eventOrder };
}

function mergeAsOther(eventId: string, small: readonly Group[]): Group {
  const merged: Group = { eventId, reasonCategory: FRAUD_SUMMARY_OTHER, caseCount: 0, accounts: new Map() };
  for (const g of small) {
    merged.caseCount += g.caseCount;
    for (const [accountId, tally] of g.accounts) mergeAccount(merged.accounts, accountId, tally);
  }
  return merged;
}

function rowOf(g: Group): FraudSummaryRow {
  let appealRequested = 0;
  let appealAccepted = 0;
  let objectionAccepted = 0;
  let actioned = 0;
  let tickets = 0;
  for (const a of g.accounts.values()) {
    if (a.appealRequested) appealRequested += 1;
    if (a.appealAccepted) appealAccepted += 1;
    if (a.objectionAccepted) objectionAccepted += 1;
    if (a.actioned) {
      actioned += 1;
      tickets += a.ticketCount;
    }
  }
  return {
    eventId: g.eventId,
    reasonCategory: g.reasonCategory,
    caseCount: g.caseCount,
    appealRequestedAccounts: appealRequested,
    appealAcceptedAccounts: appealAccepted,
    objectionAcceptedAccounts: objectionAccepted,
    actionedAccounts: actioned,
    actionedTickets: tickets,
  };
}

export function fraudSummaryRows(cases: readonly FraudSummaryCase[], o: { minCell?: number } = {}): FraudSummaryRow[] {
  const minCell = o.minCell ?? FRAUD_SUMMARY_MIN_CELL;
  if (!Number.isFinite(minCell) || minCell <= 0) throw new RangeError('minCell은 0보다 큰 수여야 합니다');
  const { groups, eventOrder } = groupCases(cases);

  const out: FraudSummaryRow[] = [];
  for (const eventId of eventOrder) {
    const own = groups.filter((g) => g.eventId === eventId);
    const kept = own.filter((g) => g.accounts.size >= minCell);
    const small = own.filter((g) => g.accounts.size < minCell);
    kept.sort((a, b) => ORDER.indexOf(a.reasonCategory as FraudReasonCategory) - ORDER.indexOf(b.reasonCategory as FraudReasonCategory));
    for (const g of kept) out.push(rowOf(g));
    // 작은 칸(계정 minCell명 미만)은 OTHER 한 줄로 묶는다. 몇 명인지로 개인을 알아보지 못하게 하려는 것이다(작은 칸 억제).
    if (small.length > 0) out.push(rowOf(mergeAsOther(eventId, small)));
  }
  return out;
}

export function fraudSummaryJsonLines(rows: readonly FraudSummaryRow[]): string {
  return rows.map((r) => `${JSON.stringify(r)}\n`).join('');
}

export function fraudAppealAcceptance(rows: readonly FraudSummaryRow[]): {
  numerator: number;
  denominator: number;
  rate: number | null;
} {
  const numerator = rows.reduce((n, r) => n + r.appealAcceptedAccounts, 0);
  const denominator = rows.reduce((n, r) => n + r.appealRequestedAccounts, 0);
  return { numerator, denominator, rate: denominator === 0 ? null : numerator / denominator };
}
