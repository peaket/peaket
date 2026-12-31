// 규칙 돌려 보기의 순수 규칙(docs/features/forensic-replay.md §2.4·§3.3·§4.2·§4.3, FX-T26·FX-T28, ADR-0701).
// 바꿀 수 있는 값의 범위, 두 계산의 차이, 끝난 사건과 견주기. 저장·계산·시계는 여기서 하지 않는다.
import type { FraudCaseRecord, FraudScoreBand, FraudSignal } from './investigation.js';

export const RULE_THRESHOLD_NAMES = ['syncWindowMs', 'syncMinSteps', 'velocityMinAccounts', 'velocityWindowMinutes', 'ipWindowMinutes', 'weakGroupMaxAccounts', 'paymentStrongMinAccounts', 'timingPercent'] as const;
export type RuleThresholdName = (typeof RULE_THRESHOLD_NAMES)[number];
export type RuleThresholds = Readonly<Record<RuleThresholdName, number>>;
export type RuleThresholdChanges = Readonly<Partial<Record<RuleThresholdName, number>>>;

interface ThresholdRange {
  readonly min: number;
  readonly max: number;
  readonly integer: boolean;
}

/** 바꿀 수 있는 범위 [가정](§4.3) */
export const RULE_THRESHOLD_RANGES: Readonly<Record<RuleThresholdName, ThresholdRange>> = {
  syncWindowMs: { min: 50, max: 1_000, integer: true },
  syncMinSteps: { min: 2, max: 5, integer: true },
  velocityMinAccounts: { min: 2, max: 20, integer: true },
  velocityWindowMinutes: { min: 1, max: 60, integer: true },
  ipWindowMinutes: { min: 1, max: 60, integer: true },
  weakGroupMaxAccounts: { min: 5, max: 100, integer: true },
  paymentStrongMinAccounts: { min: 2, max: 10, integer: true },
  timingPercent: { min: 0.01, max: 1, integer: false },
};

/** 계정마다 하루(한국 날짜)에 돌릴 수 있는 횟수 [가정] */
export const RULE_TRIAL_DAILY_LIMIT = 10;
/** 걸린 목록을 두는 날수 [가정]. 사람을 가리키는 목록이라 수보다 먼저 지운다 */
export const RULE_TRIAL_LIST_KEEP_MS = 90 * 86_400_000;
/** 화면에 주는 묶음 수. 종류(새로 걸림·빠짐)마다다 [가정] */
export const RULE_TRIAL_LIST_LIMIT = 200;
/** 한 번의 계산 상한 [가정] */
export const RULE_TRIAL_TIMEOUT_MS = 20 * 60_000;
/** 이만큼 끝나지 않은 시험은 도는 프로세스가 죽은 것으로 본다. 계산 상한보다 넉넉히 길다 */
export const RULE_TRIAL_STALE_MS = 25 * 60_000;

const KST_OFFSET_MS = 9 * 3_600_000;
const DAY_MS = 86_400_000;
/** 그 시각이 든 한국 날짜의 0시 */
export const kstDayStartMs = (nowMs: number): number => Math.floor((nowMs + KST_OFFSET_MS) / DAY_MS) * DAY_MS - KST_OFFSET_MS;

export type RuleTrialStatus = 'RUNNING' | 'DONE' | 'FAILED';
export type RuleTrialFailure = 'BASE_MISMATCH' | 'SOURCE_EXPIRED' | 'TIMEOUT' | 'OTHER';
export type RuleTrialVerdict = 'FRAUD' | 'NORMAL' | 'UNKNOWN';

/** 계정·묶음 ID가 없는 결과 수 */
export interface RuleTrialCounts {
  readonly baseClusterCount: number;
  readonly changedClusterCount: number;
  readonly addedCount: number;
  readonly droppedCount: number;
  readonly actionedCaseCount: number;
  readonly actionedCaseFound: number;
  readonly clearedCaseCount: number;
  readonly clearedCaseCaught: number;
  readonly unknownAddedCount: number;
}

export interface RuleTrialRecord {
  readonly trialId: string;
  readonly eventId: string;
  readonly snapshotVersion: number;
  readonly ruleVersion: string;
  readonly baseThresholds: RuleThresholds;
  readonly changes: RuleThresholdChanges;
  readonly reason: string;
  readonly status: RuleTrialStatus;
  readonly failureReason: RuleTrialFailure | null;
  readonly requestedBy: string;
  readonly requestedAtMs: number;
  readonly finishedAtMs: number | null;
  readonly counts: RuleTrialCounts | null;
  readonly verdicts: { readonly fraud: number; readonly normal: number; readonly unknown: number };
}

export interface TrialMember {
  readonly accountId: string;
  readonly ticketCount: number;
  readonly signals: readonly FraudSignal[];
}

/** 계산기가 준 후보 하나 */
export interface TrialCandidate {
  readonly members: readonly TrialMember[];
  readonly signals: readonly FraudSignal[];
  readonly sharedAttributes: readonly string[];
  readonly purchaseCount: number;
  readonly limitPerPerson: number;
  readonly scoreBand: FraudScoreBand;
}

export interface RuleTrialClusterRecord extends TrialCandidate {
  readonly rowId: string;
  readonly trialId: string;
  readonly kind: 'ADDED' | 'DROPPED';
  readonly position: number;
  /** 계정이 겹치는, 시험할 때 이미 있던 사건 */
  readonly existingCaseId: string | null;
  /** 이 줄로 만든 사건 */
  readonly createdCaseId: string | null;
  readonly verdict: RuleTrialVerdict | null;
  readonly verdictAtMs: number | null;
}

/** 실제로 달라지는 값만 남긴다. 범위 밖이거나 달라지는 것이 없으면 undefined(422) */
export function acceptedChanges(base: RuleThresholds, raw: RuleThresholdChanges): RuleThresholdChanges | undefined {
  const changes: Partial<Record<RuleThresholdName, number>> = {};
  for (const name of RULE_THRESHOLD_NAMES) {
    const value = raw[name];
    if (value === undefined) continue;
    const range = RULE_THRESHOLD_RANGES[name];
    if (!Number.isFinite(value) || value < range.min || value > range.max || (range.integer && !Number.isInteger(value))) return undefined;
    if (value !== base[name]) changes[name] = value;
  }
  return Object.keys(changes).length > 0 ? changes : undefined;
}

type CaseForTrial = Pick<FraudCaseRecord, 'caseId' | 'status' | 'members' | 'createdAtMs'>;
const FOUND_BY_ACTION: readonly FraudCaseRecord['status'][] = ['ACTIONED'];
/** 이의가 인정되어 되돌린 사건도 결국 정상이었다 */
const NOT_FRAUD: readonly FraudCaseRecord['status'][] = ['CLEARED', 'REVERSED'];

const accountsOf = (candidates: readonly TrialCandidate[]): ReadonlySet<string> => new Set(candidates.flatMap((c) => c.members.map((m) => m.accountId)));
/** 정상으로 끝나며 계정을 모두 뺀 사건도 견주도록, 뺀 계정까지 본다 */
const touches = (c: CaseForTrial, accounts: ReadonlySet<string>): boolean => c.members.some((m) => accounts.has(m.accountId));

const BAND_RANK: Readonly<Record<FraudScoreBand, number>> = { HIGH: 0, MEDIUM: 1, LOW: 2 };
const strongestFirst = (a: TrialCandidate, b: TrialCandidate): number =>
  BAND_RANK[a.scoreBand] - BAND_RANK[b.scoreBand] || b.purchaseCount - a.purchaseCount || (a.members[0]!.accountId < b.members[0]!.accountId ? -1 : 1);

export interface RuleTrialDifference {
  readonly counts: RuleTrialCounts;
  readonly rows: readonly (TrialCandidate & { readonly kind: 'ADDED' | 'DROPPED'; readonly position: number; readonly existingCaseId: string | null })[];
}

/**
 * 두 계산의 차이. 묶음의 경계가 조금 달라진 것은 차이로 보지 않는다.
 * 새로 걸림은 지금 규칙의 어느 후보에도 없던 계정이 든 묶음, 빠짐은 바꾼 규칙의 어느 후보에도 없는 계정이 든 묶음이다.
 */
export function compareCandidates(base: readonly TrialCandidate[], changed: readonly TrialCandidate[], cases: readonly CaseForTrial[]): RuleTrialDifference {
  const [baseAccounts, changedAccounts] = [accountsOf(base), accountsOf(changed)];
  const added = changed.filter((c) => c.members.some((m) => !baseAccounts.has(m.accountId))).sort(strongestFirst);
  const dropped = base.filter((c) => c.members.some((m) => !changedAccounts.has(m.accountId))).sort(strongestFirst);
  const oldestFirst = [...cases].sort((a, b) => a.createdAtMs - b.createdAtMs || (a.caseId < b.caseId ? -1 : 1));
  const caseOf = (c: TrialCandidate): string | null => oldestFirst.find((x) => touches(x, new Set(c.members.map((m) => m.accountId))))?.caseId ?? null;
  const actioned = cases.filter((c) => FOUND_BY_ACTION.includes(c.status));
  const cleared = cases.filter((c) => NOT_FRAUD.includes(c.status));
  const rowsOf = (kind: 'ADDED' | 'DROPPED', list: readonly TrialCandidate[]) => list.map((c, position) => ({ ...c, kind, position, existingCaseId: caseOf(c) }));
  const addedRows = rowsOf('ADDED', added);
  return {
    counts: {
      baseClusterCount: base.length,
      changedClusterCount: changed.length,
      addedCount: added.length,
      droppedCount: dropped.length,
      actionedCaseCount: actioned.length,
      actionedCaseFound: actioned.filter((c) => touches(c, changedAccounts)).length,
      clearedCaseCount: cleared.length,
      clearedCaseCaught: cleared.filter((c) => touches(c, changedAccounts)).length,
      unknownAddedCount: addedRows.filter((r) => r.existingCaseId === null).length,
    },
    rows: [...addedRows.slice(0, RULE_TRIAL_LIST_LIMIT), ...rowsOf('DROPPED', dropped.slice(0, RULE_TRIAL_LIST_LIMIT))],
  };
}
