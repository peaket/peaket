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
  /** 비율인 값의 막대(0~1). limit은 기준 자리에 긋는 세로선이다 */
  meter?: { ratio: number; limit?: number };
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

export interface QueueFileValue {
  publishedCount: Num;
  waitingCount: Num;
  stoppedCount: Num;
  rootDiscloseP99Seconds: Num;
  revealFailedCount: Num;
}
export interface CdnEdgeValue {
  /** 거짓이면 CDN이 없는 환경이다 */
  hasCdn: boolean;
  cdnPerSecond: Num;
  hitRatio: Num;
  edgeErrorRatio: Num;
  quotaRatio: Num;
  originPerSecond: Num;
  originErrorRatio: Num;
  mirrorFailedCount: Num;
}
export interface ProvidersValue {
  providers: readonly { provider: string; callCount: Num; failedCount: Num; p99Seconds: Num }[];
}

interface RequestLimit {
  p99Seconds: number;
  /** 허용 실패 비율(1 − 가용성 목표) */
  errorRatio: number;
}
/** 대기열 진입 기준(NFR-001) */
export const ENTRY_LIMIT: RequestLimit = { p99Seconds: 0.2, errorRatio: 0.001 };
/** 좌석 홀드 기준(NFR-003) */
export const HOLD_LIMIT: RequestLimit = { p99Seconds: 0.05, errorRatio: 0.0005 };
/** 결제 확정 소요 기준(NFR-006) */
export const CONFIRM_P99_LIMIT_SECONDS = 3;
/** 실제 대기가 처음 안내의 이 배수를 넘으면 안내가 틀린 것이다(queue-admission '예상 대기') */
const ETA_RATIO_LIMIT = 1.5;

/** 명단을 고정한 뒤 이 안에 검증 값을 공시해야 한다(공개 난수까지의 가장 짧은 시간, ADR-0459) */
const ROOT_DISCLOSE_LIMIT_SECONDS = 3;
/** CDN 적중률 하한(T-30분 점검과 같은 기준) */
const CDN_HIT_MIN = 0.9;
/** 이 비율을 넘으면 RB-04 */
const CDN_ERROR_LIMIT = 0.01;
/** 이 비율을 넘으면 SEV3 */
const CDN_QUOTA_LIMIT = 0.8;
/** 제공자 오류가 이 비율을 넘은 채 5분 이어지면 SEV2 */
const PROVIDER_FAILURE_LIMIT = 0.01;

const ALL_EVENTS = '모든 회차를 합친 값';

const unit = (v: Num, suffix: string, digits = 0): string | null => (v === null ? null : `${fmt(v, digits)}${suffix}`);
export const secondsText = (v: number): string => (v < 1 ? `${fmt(v * 1_000)}ms` : `${fmt(v, 1)}초`);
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
  return { label, text: `${fmt(Math.max(0, allowed - used))}건`, note: `${fmt(allowed)}건 중 ${fmt(used)}건 사용 · 최근 70분`, tone: used >= allowed ? 'danger' : used >= allowed / 2 ? 'warn' : 'ok', meter: { ratio: allowed > 0 ? used / allowed : 1 } };
}

export const paymentBudgetView = (v: PaymentBudgetValue): MetricView => ({
  scope: `${ALL_EVENTS} · 최근 5분`,
  rows: [{ label: '결과가 정해진 결제', text: unit(v.confirmedCount, '건') }, limitRow('결제 확정 소요 p99', v.confirmedCount, v.confirmP99Seconds, CONFIRM_P99_LIMIT_SECONDS, '결제 없음'), budgetRow(v)],
});

export const botBlockView = ({ verdictCount, challengeCount, blockListHits, honeypotHits }: BotBlockValue): MetricView => ({
  scope: `${ALL_EVENTS} · 최근 5분`,
  rows: [
    { label: '봇 판정', text: unit(verdictCount, '건') },
    { label: '추가 검증으로 보냄', text: unit(challengeCount, '건'), ...(verdictCount && challengeCount !== null ? { note: `판정의 ${percent(challengeCount, verdictCount)}`, meter: { ratio: challengeCount / verdictCount } } : {}) },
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
      { label: '통과율', text: whenBusy(judgedCount, passRate, (r) => `${fmt(r * 100, 1)}%`, '제출 없음'), ...(judgedCount ? { note: `제출 ${fmt(judgedCount)}건` } : {}), ...(passRate === null ? {} : { meter: { ratio: passRate } }) },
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

/** 0건이어야 하는 줄. 한 건이라도 있으면 tone을 단다 */
const zeroRow = (label: string, count: Num, note: string, tone: MetricTone): MetricRow => ({ label, text: unit(count, '건'), note, ...(count === null ? {} : { tone: count > 0 ? tone : 'ok' }) });

export function queueFileView({ publishedCount, waitingCount, stoppedCount, rootDiscloseP99Seconds, revealFailedCount }: QueueFileValue): MetricView {
  return {
    scope: `${ALL_EVENTS} · 최근 1시간`,
    rows: [
      { label: '대기 순번 결과를 게시한 묶음', text: unit(publishedCount, '건') },
      { label: '지금 게시를 기다리는가', text: waitingCount === null ? null : waitingCount > 0 ? '기다리는 중' : '아니요', note: '공개 난수나 저장소 복제를 기다립니다. 60초를 넘으면 멈춥니다' },
      zeroRow('순번 섞기가 멈춤', stoppedCount, '0건이어야 합니다', 'danger'),
      limitRow('명단 고정부터 검증 값 공시까지 p99', publishedCount, rootDiscloseP99Seconds, ROOT_DISCLOSE_LIMIT_SECONDS, '게시 없음'),
      zeroRow('난수 씨앗 공개 실패', revealFailedCount, '이어지면 순번을 검증할 수 없습니다', 'warn'),
    ],
  };
}

interface RatioRow {
  label: string;
  ratio: Num;
  note: string;
  isBad: (ratio: number) => boolean;
  tone: MetricTone;
  /** 막대에 긋는 기준. 기준이 0에 가까운 오류율은 막대로 그리지 않는다 */
  limit?: number;
}
const ratioRow = ({ label, ratio, note, isBad, tone, limit }: RatioRow): MetricRow =>
  ratio === null ? { label, text: null, note } : { label, text: `${fmt(ratio * 100, 2)}%`, note, tone: isBad(ratio) ? tone : 'ok', ...(limit === undefined ? {} : { meter: { ratio, limit } }) };

function cdnRows(v: CdnEdgeValue): MetricRow[] {
  if (!v.hasCdn) return [{ label: 'CDN', text: '이 환경에 없음', note: '운영 환경에서만 CDN을 지납니다' }];
  return [
    { label: 'CDN이 받은 초당 요청', text: unit(v.cdnPerSecond, '건', 1), note: '1분 평균' },
    ratioRow({ label: 'CDN 적중률', ratio: v.hitRatio, note: '최근 15분 · 기준 90% 이상', isBad: (r) => r < CDN_HIT_MIN, tone: 'warn', limit: CDN_HIT_MIN }),
    ratioRow({ label: 'CDN 오류(502·504)', ratio: v.edgeErrorRatio, note: '5분 늦은 값 · 기준 1%', isBad: (r) => r > CDN_ERROR_LIMIT, tone: 'danger' }),
    ratioRow({ label: '승인 한도 사용률', ratio: v.quotaRatio, note: '기준 80%', isBad: (r) => r > CDN_QUOTA_LIMIT, tone: 'warn', limit: CDN_QUOTA_LIMIT }),
  ];
}

export const cdnEdgeView = (v: CdnEdgeValue): MetricView => ({
  scope: ALL_EVENTS,
  rows: [
    ...cdnRows(v),
    { label: '서버까지 온 초당 상태 조회', text: unit(v.originPerSecond, '건', 1), note: '최근 1분' },
    { label: '상태 조회 서버 오류', text: whenBusy(v.originPerSecond, v.originErrorRatio, errorText, '요청 없음'), note: '최근 1분' },
    zeroRow('대체 사본 쓰기 실패', v.mirrorFailedCount, '최근 5분 · 사본은 서버가 멈췄을 때 대신 보입니다', 'warn'),
  ],
});

const PROVIDER_NAMES: Record<string, string> = { 'identity-provider': '본인확인', 'human-check': '사람 확인' };

export const providersView = ({ providers }: ProvidersValue): MetricView => ({
  scope: `${ALL_EVENTS} · 최근 5분`,
  rows: providers.flatMap(({ provider, callCount, failedCount, p99Seconds }): MetricRow[] => {
    const name = PROVIDER_NAMES[provider] ?? provider;
    const failure = callCount && failedCount !== null ? failedCount / callCount : null;
    const success: MetricRow = {
      label: `${name} 성공률`,
      text: whenBusy(callCount, failure, (f) => `${fmt((1 - f) * 100, 1)}%`, '요청 없음'),
      ...(callCount ? { note: `${fmt(callCount)}건 중 실패 ${failedCount === null ? '모름' : `${fmt(failedCount)}건`}` } : {}),
    };
    return [failure === null ? success : { ...success, tone: failure > PROVIDER_FAILURE_LIMIT ? 'danger' : 'ok', meter: { ratio: 1 - failure } }, { label: `${name} 응답 p99`, text: whenBusy(callCount, p99Seconds, secondsText, '요청 없음') }];
  }),
});

export interface AdmissionSeatsValue {
  target: Num;
  slotsUsed: Num;
  soonWaiting: Num;
}

/** 입장 자리 그래프 아래의 숫자. 비율과 식은 대기열 팀의 '입장 비율·빈자리'가 보인다 */
export function admissionSeatsView({ target, slotsUsed, soonWaiting }: AdmissionSeatsValue): MetricView {
  const free = target === null || slotsUsed === null ? null : Math.max(0, target - slotsUsed);
  return {
    scope: '이 회차 · 자동 제어가 보는 값',
    rows: [
      { label: '빈자리', text: unit(free, '자리'), ...(target && slotsUsed !== null ? { note: `목표 ${fmt(target)}명 중 ${fmt(slotsUsed)}명 예매 중`, meter: { ratio: slotsUsed / target } } : {}) },
      { label: '곧 입장 대기', text: unit(soonWaiting, '명') },
    ],
  };
}
