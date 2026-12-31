// SCR-070 ⑥ 규칙 돌려 보기의 순수 모델(docs/features/forensic-replay.md §2.4·§4.3, FX-T26·FX-T28, ADR-0701).
// 기준값의 범위와 지금 값은 서버가 준다. 화면은 이름과 단위를 붙이고, 보내기 전에 범위만 한 번 더 본다.
import type { FraudRuleThresholdChanges, FraudRuleTrial, FraudRuleTrialCluster, FraudRuleTrialPage } from '@peaket/api-client/model';

export type Trial = FraudRuleTrial;
export type TrialResult = NonNullable<FraudRuleTrial['result']>;
export type TrialRules = FraudRuleTrialPage['rules'];
export type Threshold = TrialRules['thresholds'][number];
export type TrialCluster = FraudRuleTrialCluster;
export type Verdict = 'FRAUD' | 'NORMAL' | 'UNKNOWN';

interface ThresholdText {
  label: string;
  hint: string;
  unit: string;
}

const THRESHOLD_TEXT: Readonly<Record<string, ThresholdText>> = {
  syncWindowMs: { label: '같은 때로 보는 시간', hint: '여러 계정이 이 시간 안에 같은 단계를 밟으면 같은 때로 봅니다', unit: 'ms' },
  syncMinSteps: { label: '같은 때에 밟은 단계 수', hint: '같은 때가 이만큼의 단계에서 나와야 신호로 봅니다', unit: '단계' },
  velocityMinAccounts: { label: 'IP·기기 하나를 오간 계정 수', hint: '이만큼의 계정이 같은 IP나 기기를 오가면 신호로 봅니다', unit: '개' },
  velocityWindowMinutes: { label: '오간 것으로 보는 시간', hint: '이 시간 안에 오간 계정을 셉니다', unit: '분' },
  ipWindowMinutes: { label: '같은 IP로 잇는 시간', hint: '이 시간 안에 같은 IP를 쓴 계정을 약하게 잇습니다', unit: '분' },
  weakGroupMaxAccounts: { label: '공유 주소로 보고 빼는 계정 수', hint: '이보다 많은 계정이 쓴 IP는 통신사의 공용 주소일 수 있어 잇지 않습니다', unit: '개' },
  paymentStrongMinAccounts: { label: '결제 수단 하나를 함께 쓴 계정 수', hint: '이만큼이면 강하게 잇습니다. 그보다 적으면 약하게 잇습니다', unit: '개' },
  timingPercent: { label: '빠르다고 보는 비율', hint: '걸린 시간이 이 비율보다 짧으면 신호로 봅니다', unit: '%' },
};
const thresholdText = (name: string): ThresholdText => THRESHOLD_TEXT[name] ?? { label: '이름을 모르는 기준값', hint: '', unit: '' };
export const thresholdLabel = (name: string): string => thresholdText(name).label;
export const thresholdHint = (name: string): string => thresholdText(name).hint;
export const withUnit = (name: string, value: number): string => `${value.toLocaleString('ko-KR')}${thresholdText(name).unit}`;
export const rangeText = (t: Threshold): string => `${withUnit(t.name, t.min)}~${withUnit(t.name, t.max)}`;
export const changesText = (trial: Trial): string => trial.changes.map((c) => `${thresholdLabel(c.name)} ${withUnit(c.name, c.from)} → ${withUnit(c.name, c.to)}`).join(' · ');

/** 이름마다 적은 글. 비우면 바꾸지 않는다는 뜻이다 */
export type TrialDraft = Readonly<Record<string, string>>;
const REASON_MIN = 5;
export const REASON_MAX = 500;

function thresholdProblem(t: Threshold, text: string): string | undefined {
  const value = Number(text);
  if (!Number.isFinite(value) || value < t.min || value > t.max) return `${rangeText(t)} 사이로 적어 주세요`;
  if (t.integer && !Number.isInteger(value)) return '소수점 없이 적어 주세요';
  return value === t.current ? '지금 값과 같습니다' : undefined;
}

export interface CheckedTrial {
  /** 기준값 이름이나 'reason', 'form'마다의 까닭 */
  readonly problems: Readonly<Record<string, string>>;
  readonly thresholds: FraudRuleThresholdChanges;
}

export function checkTrial(rules: TrialRules, draft: TrialDraft, reason: string): CheckedTrial {
  const filled = rules.thresholds.filter((t) => (draft[t.name] ?? '').trim() !== '');
  const problems: Record<string, string> = {};
  for (const t of filled) {
    const problem = thresholdProblem(t, draft[t.name]!);
    if (problem) problems[t.name] = problem;
  }
  if (filled.length === 0) problems.form = '바꿀 값을 하나 이상 적어 주세요';
  if (reason.trim().length < REASON_MIN) problems.reason = `돌리는 까닭을 ${REASON_MIN}자 넘게 적어 주세요`;
  return { problems, thresholds: Object.fromEntries(filled.map((t) => [t.name, Number(draft[t.name])])) };
}

const BLOCKED: Readonly<Record<string, string>> = {
  RUN_NOT_DONE: '이 회차의 후보 묶음이 나온 뒤에 돌릴 수 있습니다',
  IN_PROGRESS: '지난 기록으로 계산하고 있습니다. 끝나면 아래 지난 시험에 나옵니다',
  SOURCE_EXPIRED: '이 회차의 조사용 기록은 보존 기간이 지나 새로 돌릴 수 없습니다. 지난 시험의 결과 수는 볼 수 있습니다',
  DAILY_LIMIT: '오늘 돌릴 수 있는 횟수를 다 썼습니다. 내일 다시 돌릴 수 있습니다',
};
/** 지금 돌릴 수 없는 까닭. 돌릴 수 있으면 null이다 */
export const startBlock = (rules: TrialRules): string | null => (rules.startable === 'READY' ? null : (BLOCKED[rules.startable] ?? '지금은 돌릴 수 없습니다. 잠시 뒤 새로 고쳐 주세요'));

const FAILURES: Readonly<Record<string, string>> = {
  BASE_MISMATCH: '지금 규칙의 결과가 저장된 후보 묶음과 달라 견줄 수 없습니다',
  SOURCE_EXPIRED: '계산하기 전에 조사용 기록의 보존 기간이 지났습니다',
  TIMEOUT: '계산이 너무 오래 걸려 멈췄습니다',
};
export const failureText = (reason: string | null | undefined): string => `계산을 끝내지 못했습니다. ${FAILURES[reason ?? ''] ?? '잠시 뒤 다시 돌려 주세요'}`;

export const isRunning = (t: Trial): boolean => t.status === 'RUNNING';

/** 확인한 묶음의 수와, 그 가운데 정상의 비율 */
export function checkedText(r: TrialResult): string {
  const { fraud, normal, unknown } = r.verdicts;
  const checked = fraud + normal + unknown;
  const total = r.addedCount + r.droppedCount;
  return checked === 0 ? `확인한 묶음 0 / ${total}` : `확인한 묶음 ${checked} / ${total} · 그 가운데 정상 ${Math.round((normal / checked) * 100)}%`;
}

export const VERDICTS: readonly { value: Verdict; label: string }[] = [
  { value: 'FRAUD', label: '부정' },
  { value: 'NORMAL', label: '정상' },
  { value: 'UNKNOWN', label: '모름' },
];

/** 계정을 가린 이름. 전체 번호는 사건을 만든 뒤 작업대에서도 이름으로만 보인다 */
export const maskedAccount = (accountId: string): string => `…${accountId.slice(-6)}`;
const ACCOUNTS_SHOWN = 5;
export function membersText(c: TrialCluster): string {
  const shown = c.members.slice(0, ACCOUNTS_SHOWN).map((m) => maskedAccount(m.accountId)).join(', ');
  return c.members.length > ACCOUNTS_SHOWN ? `${shown} 외 ${c.members.length - ACCOUNTS_SHOWN}개` : shown;
}
