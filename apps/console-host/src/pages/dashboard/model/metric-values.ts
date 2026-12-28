// T=0·판매 중 탭 지표 위젯의 값(openapi OpsWidget*Summary)을 화면 줄로 바꾼다. 받지 못한 칸은 0이 아니라 text가 null이다(화면은 '받지 못함').
// 원천 지표에 회차 이름표가 없는 위젯은 scope에 '모든 회차를 합친 값'이라고 적는다. 고른 회차의 값으로 읽히면 안 된다.
import { fmt } from './number-text';

export type MetricTone = 'ok' | 'warn' | 'danger';

export interface MetricRow {
  label: string;
  /** 값 글. 받지 못했으면 null */
  text: string | null;
  tone?: MetricTone;
  /** 값을 읽는 기준 */
  note?: string;
}

export interface MetricView {
  /** 어느 회차·얼마 동안의 값인가 */
  scope: string;
  rows: MetricRow[];
}

type Num = number | null;

interface RequestValue {
  perSecond: Num;
  p99Seconds: Num;
  errorRatio: Num;
}
export interface EntryThroughputValue extends RequestValue {
  admittedPerMinute: Num;
}
export type SeatHoldValue = RequestValue;
export interface PaymentBudgetValue {
  confirmedCount: Num;
  confirmP99Seconds: Num;
  allowed: Num;
  used: Num;
}
export interface BotBlockValue {
  verdictCount: Num;
  challengeCount: Num;
  blockListHits: Num;
  honeypotHits: Num;
}
export interface VerificationValue {
  challengeCount: Num;
  judgedCount: Num;
  passedCount: Num;
  unavailableCount: Num;
  appealCount: Num;
}
export interface QueueOrderValue {
  beforeTurnCount: Num;
  systemFailedCount: Num;
  userExpiredCount: Num;
  etaRatioP90: Num;
}

interface RequestLimit {
  p99Seconds: number;
  /** 허용 실패 비율(1 − 가용성 목표) */
  errorRatio: number;
}
/** 대기열 진입 기준(NFR-001) */
const ENTRY_LIMIT: RequestLimit = { p99Seconds: 0.2, errorRatio: 0.001 };
/** 좌석 홀드 기준(NFR-003) */
const HOLD_LIMIT: RequestLimit = { p99Seconds: 0.05, errorRatio: 0.0005 };
/** 결제 확정 소요 기준(NFR-006) */
const CONFIRM_P99_LIMIT_SECONDS = 3;
/** 실제 대기가 처음 안내의 이 배수를 넘으면 안내가 틀린 것이다(queue-admission '예상 대기') */
const ETA_RATIO_LIMIT = 1.5;

const ALL_EVENTS = '모든 회차를 합친 값';

const unit = (v: Num, suffix: string, digits = 0): string | null => (v === null ? null : `${fmt(v, digits)}${suffix}`);
const secondsText = (v: number): string => (v < 1 ? `${fmt(v * 1_000)}ms` : `${fmt(v, 1)}초`);
const percent = (part: number, whole: number): string => `${fmt((part / whole) * 100, 1)}%`;

/** 처리한 것이 0건이면 비율과 백분위가 비어 온다. 받지 못한 것이 아니다 */
function whenBusy(count: Num, value: Num, show: (v: number) => string, idle: string): string | null {
  if (value !== null) return show(value);
  return count === 0 ? idle : null;
}

function limitRow(label: string, count: Num, seconds: Num, limit: number, idle: string): MetricRow {
  const text = whenBusy(count, seconds, secondsText, idle);
  const note = `기준 ${secondsText(limit)}`;
  return seconds === null ? { label, text, note } : { label, text, note, tone: seconds > limit ? 'danger' : 'ok' };
}

const errorText = (ratio: number): string => `${fmt(ratio * 100, 2)}%`;

function requestRows(v: RequestValue, what: string, limit: RequestLimit): MetricRow[] {
  const errors: MetricRow = { label: `${what} 서버 오류`, text: whenBusy(v.perSecond, v.errorRatio, errorText, '요청 없음'), note: `기준 ${errorText(limit.errorRatio)}` };
  return [
    { label: `초당 ${what} 요청`, text: unit(v.perSecond, '건', 1) },
    limitRow(`${what} 응답 p99`, v.perSecond, v.p99Seconds, limit.p99Seconds, '요청 없음'),
    v.errorRatio === null ? errors : { ...errors, tone: v.errorRatio > limit.errorRatio ? 'danger' : 'ok' },
  ];
}

export const entryThroughputView = (v: EntryThroughputValue): MetricView => ({
  scope: `${ALL_EVENTS} · 최근 1분`,
  rows: [...requestRows(v, '진입', ENTRY_LIMIT), { label: '이 회차의 분당 입장', text: unit(v.admittedPerMinute, '명'), note: '이 줄만 고른 회차의 값' }],
});

export const seatHoldView = (v: SeatHoldValue): MetricView => ({ scope: `${ALL_EVENTS} · 최근 1분`, rows: requestRows(v, '홀드', HOLD_LIMIT) });

function budgetRow({ allowed, used }: Pick<PaymentBudgetValue, 'allowed' | 'used'>): MetricRow {
  const label = '남은 허용 실패';
  if (allowed === null || used === null) return { label, text: null };
  if (allowed === 0 && used === 0) return { label, text: '아직 결제 없음' };
  return { label, text: `${fmt(Math.max(0, allowed - used))}건`, note: `${fmt(allowed)}건 중 ${fmt(used)}건 사용 · 최근 70분`, tone: used >= allowed ? 'danger' : used >= allowed / 2 ? 'warn' : 'ok' };
}

export const paymentBudgetView = (v: PaymentBudgetValue): MetricView => ({
  scope: `${ALL_EVENTS} · 최근 5분`,
  rows: [{ label: '결과가 정해진 결제', text: unit(v.confirmedCount, '건') }, limitRow('결제 확정 소요 p99', v.confirmedCount, v.confirmP99Seconds, CONFIRM_P99_LIMIT_SECONDS, '결제 없음'), budgetRow(v)],
});

export const botBlockView = ({ verdictCount, challengeCount, blockListHits, honeypotHits }: BotBlockValue): MetricView => ({
  scope: `${ALL_EVENTS} · 최근 5분`,
  rows: [
    { label: '봇 판정', text: unit(verdictCount, '건') },
    { label: '추가 검증으로 보냄', text: unit(challengeCount, '건'), ...(verdictCount && challengeCount !== null ? { note: `판정의 ${percent(challengeCount, verdictCount)}` } : {}) },
    { label: '차단 기기 목록에 걸림', text: unit(blockListHits, '건') },
    { label: '함정 입력에 걸림', text: unit(honeypotHits, '건') },
  ],
});

export function verificationView({ challengeCount, judgedCount, passedCount, unavailableCount, appealCount }: VerificationValue): MetricView {
  const passRate = judgedCount && passedCount !== null ? passedCount / judgedCount : null;
  const unavailable: MetricRow = { label: '확인하지 못해 끝난 제출', text: unit(unavailableCount, '건') };
  return {
    scope: `${ALL_EVENTS} · 최근 5분`,
    rows: [
      { label: '추가 검증으로 들어옴', text: unit(challengeCount, '건') },
      { label: '통과율', text: whenBusy(judgedCount, passRate, (r) => `${fmt(r * 100, 1)}%`, '제출 없음'), ...(judgedCount ? { note: `제출 ${fmt(judgedCount)}건` } : {}) },
      unavailableCount ? { ...unavailable, tone: 'warn' } : unavailable,
      { label: '이의 접수', text: unit(appealCount, '건'), note: '결과는 CS 처리함에서 봅니다' },
    ],
  };
}

export function queueOrderView({ beforeTurnCount, systemFailedCount, userExpiredCount, etaRatioP90 }: QueueOrderValue): MetricView {
  const beforeTurn: MetricRow = { label: '차례 전 입장', text: unit(beforeTurnCount, '건'), note: '0건이어야 합니다 · 최근 1시간' };
  const systemFailed: MetricRow = { label: '차례 뒤 시스템 문제로 입장 실패', text: unit(systemFailedCount, '건'), note: '최근 1시간' };
  const etaLabel = '실제 대기 ÷ 처음 안내한 대기(p90)';
  return {
    scope: ALL_EVENTS,
    rows: [
      beforeTurnCount === null ? beforeTurn : { ...beforeTurn, tone: beforeTurnCount > 0 ? 'danger' : 'ok' },
      systemFailedCount ? { ...systemFailed, tone: 'warn' } : systemFailed,
      { label: '차례가 왔지만 시간 안에 들어오지 않음', text: unit(userExpiredCount, '명'), note: '최근 1시간' },
      etaRatioP90 === null
        ? { label: etaLabel, text: null }
        : { label: etaLabel, text: `${fmt(etaRatioP90, 2)}배`, note: `기준 ${ETA_RATIO_LIMIT}배 · 최근 5분`, tone: etaRatioP90 > ETA_RATIO_LIMIT ? 'warn' : 'ok' },
    ],
  };
}
