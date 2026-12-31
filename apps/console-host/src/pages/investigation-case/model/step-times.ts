// SCR-071 ⑨ 단계 시각표의 순수 모델(docs/features/forensic-replay.md §2.3, FX-T25). 서버가 준 값에 이름과 글을 붙이고 차례를 바꾼다.
// <빠름>과 <같은 때>는 서버가 정한다. 화면은 다시 계산하지 않는다.
import type { FraudMemberJourneys, FraudStepTimes } from '@peaket/api-client/model';

export type StepTimes = FraudStepTimes;
export type StepBaseline = FraudStepTimes['baselines'][number];
export type AccountSteps = FraudStepTimes['accounts'][number];
export type AccountStep = AccountSteps['steps'][number];
export type Journey = FraudMemberJourneys['journeys'][number];
export type ScreenBehavior = Journey['behaviors'][number];

/** 화면에 보이는 차례 */
export const STEPS = ['QUEUE_ENTER', 'ADMIT', 'HOLD_TRY', 'PAY_TRY', 'SALE'] as const;
export type StepName = (typeof STEPS)[number];
export const STEP_LABEL: Readonly<Record<StepName, string>> = { QUEUE_ENTER: '대기열 진입', ADMIT: '입장 확정', HOLD_TRY: '첫 좌석 잡기', PAY_TRY: '첫 결제 시도', SALE: '판매' };
/** 펼친 줄에서는 첫 번째가 아닌 시도도 나온다 */
const EVENT_LABEL: Readonly<Record<string, string>> = { ...STEP_LABEL, HOLD_TRY: '좌석 잡기', PAY_TRY: '결제 시도' };
const RESULT_LABEL: Readonly<Record<string, string>> = {
  HELD: '잡음',
  CONFLICT: '이미 잡힌 좌석',
  LIMIT: '한도를 넘음',
  ERROR: '처리하지 못함',
  RECENTLY_RELEASED: '방금 풀린 좌석',
  APPROVED: '승인',
  ALREADY_APPROVED: '이미 승인됨',
  IN_PROGRESS: '처리 중',
  DECLINED: '거절됨',
  WAITING_FOR_DEPOSIT: '입금 기다림',
};
const SCREEN_LABEL: Readonly<Record<string, string>> = { LOBBY: '대기실', EVENT_DETAIL: '공연 상세', SEAT: '좌석 선택', PAYMENT: '결제' };

export const eventLabel = (step: string): string => EVENT_LABEL[step] ?? '그 밖의 단계';
export const resultLabel = (result: string | null): string => (result === null ? '' : (RESULT_LABEL[result] ?? '그 밖의 결과'));
export const screenLabel = (screen: string): string => SCREEN_LABEL[screen] ?? '그 밖의 화면';

const two = (n: number): string => String(n).padStart(2, '0');

/** 밀리초를 0.1초까지. 한 시간이 넘으면 시까지 적는다 */
function clockText(ms: number): string {
  const tenths = Math.round(Math.abs(ms) / 100);
  const seconds = Math.floor(tenths / 10);
  const [h, m, s] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60];
  return `${h > 0 ? `${h}:` : ''}${two(m)}:${two(s)}.${tenths % 10}`;
}
/** 판매 시작 기준 시각. 시작 전이면 T−다 */
export const offsetText = (ms: number): string => `T${ms < 0 ? '−' : '+'}${clockText(ms)}`;
/** 걸린 시간. 앞 단계 기록이 없으면 잴 수 없다 */
export const tookText = (ms: number | null): string => (ms === null ? '' : `${ms < 0 ? '−' : ''}${(Math.abs(ms) / 1000).toFixed(1)}초`);

export const stepOf = (account: AccountSteps, name: StepName): AccountStep | undefined => account.steps.find((s) => s.step === name);
export const baselineOf = (times: StepTimes, name: StepName): StepBaseline | undefined => times.baselines.find((b) => b.step === name);

export const baselineText = (b: StepBaseline | undefined): string =>
  b === undefined ? '아직 계산하지 않았습니다' : b.p1Ms === null || b.p50Ms === null || b.p99Ms === null ? '표본이 적어 보이지 않습니다' : [b.p1Ms, b.p50Ms, b.p99Ms].map(tookText).join(' · ');

/** 색과 함께 붙이는 글자 표시 */
export const marksOf = (s: AccountStep): string[] => [...(s.fast ? ['빠름'] : []), ...(s.togetherCount > 1 ? [`같은 때 ${s.togetherCount}`] : [])];

export type StepSort = StepName | 'PURCHASE_DESC';
export const STEP_SORTS: readonly { value: StepSort; label: string }[] = [...STEPS.map((step) => ({ value: step, label: `${STEP_LABEL[step]} 이른 순` })), { value: 'PURCHASE_DESC', label: '구매 수 많은 순' }];

/** 기록이 없는 계정은 언제나 뒤에 둔다 */
export function sortedAccounts(accounts: readonly AccountSteps[], sort: StepSort): AccountSteps[] {
  const keyOf = (a: AccountSteps): number => (sort === 'PURCHASE_DESC' ? -a.purchaseCount : (stepOf(a, sort)?.atMs ?? Number.POSITIVE_INFINITY));
  return [...accounts].sort((a, b) => {
    const [x, y] = [keyOf(a), keyOf(b)];
    return x === y ? 0 : x - y;
  });
}

/** 그림의 가로축. 계정들의 시각이 모두 들어간다 */
export function timeRange(accounts: readonly AccountSteps[]): { startMs: number; endMs: number } {
  const times = accounts.flatMap((a) => a.steps.map((s) => s.atMs));
  const [startMs, endMs] = [Math.min(0, ...times), Math.max(1_000, ...times)];
  return { startMs, endMs };
}

/** 이 계정의 이 단계가 정상이면 들어 있을 자리. 앞 단계 시각에 정상 범위를 더한다 */
export function normalRange(account: AccountSteps, times: StepTimes, name: StepName): { fromMs: number; toMs: number } | null {
  const index = STEPS.indexOf(name);
  const start = index === 0 ? 0 : stepOf(account, STEPS[index - 1]!)?.atMs;
  const b = baselineOf(times, name);
  if (start === undefined || !b || b.p1Ms === null || b.p99Ms === null) return null;
  return { fromMs: start + b.p1Ms, toMs: start + b.p99Ms };
}
