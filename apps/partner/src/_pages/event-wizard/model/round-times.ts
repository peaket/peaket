// 회차 시각의 계산과 규칙(SCR-021, ADR-0507 결정 1·2). 등록 화면과 등록 정보 고치기가 함께 쓴다.
// 값은 datetime-local 글자(YYYY-MM-DDTHH:mm, 한국 시각)이고 기기 시간대와 상관없이 한국 시각으로 센다.
import type { RoundDraft } from './form.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const KST_OFFSET = 9 * HOUR;
const SALE_END_BEFORE_START = 24 * HOUR;
const ENTRY_BEFORE_START = HOUR;
const RUNNING_MINUTES_MAX = 1440;
const LOCAL_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

/** 화면에 보이는 차례 */
export const ROUND_TIME_FIELDS = ['startsAt', 'endsAt', 'entryOpensAt', 'openAt'] as const;
export type RoundTimeField = (typeof ROUND_TIME_FIELDS)[number];
export type RoundTimes = Pick<RoundDraft, RoundTimeField>;

/** 한국 시각 입력값의 밀리초. 비었거나 형식이 다르면 NaN */
export function kstMillis(v: string): number {
  return LOCAL_DATETIME.test(v) ? Date.parse(`${v}:00+09:00`) : Number.NaN;
}

/** 밀리초 → 한국 시각 입력값. 칸에 넣을 수 없는 값이면 '' */
export function kstInput(ms: number): string {
  if (!Number.isFinite(ms)) return '';
  const text = new Date(ms + KST_OFFSET).toISOString().slice(0, 16);
  return LOCAL_DATETIME.test(text) ? text : '';
}

/** 입력한 한국 시각 그대로 보내는 글자 */
export const toInstant = (v: string): string => `${v}:00+09:00`;

/** 러닝타임(분). 1~1,440 정수가 아니면 undefined */
export function runningMinutesOf(v: string): number | undefined {
  const text = v.trim();
  return /^[1-9]\d*$/.test(text) && Number(text) <= RUNNING_MINUTES_MAX ? Number(text) : undefined;
}

/** 판매 종료(공연 시작 24시간 전). 못 구하면 '' */
export const saleEndOf = (startsAt: string): string => kstInput(kstMillis(startsAt) - SALE_END_BEFORE_START);

/* ---------- 자동 채움 ---------- */

/** 자동 값을 계산하는 바탕. 바른 값만 담아, 지웠다 다시 적는 동안에도 손대지 않은 칸을 알아본다 */
export interface TimeBasis {
  startsAt: string;
  runningMinutes: string;
}

const autoEnd = (b: TimeBasis): string => kstInput(kstMillis(b.startsAt) + (runningMinutesOf(b.runningMinutes) ?? Number.NaN) * MINUTE);
const autoEntry = (b: TimeBasis): string => kstInput(kstMillis(b.startsAt) - ENTRY_BEFORE_START);

/**
 * 공연 시작이나 러닝타임이 바뀐 회차의 종료 예정과 입장 시작을 채운다.
 * 비었거나 prev로 계산한 자동 값과 같은 칸만 새 자동 값으로 바꾸고, 새 자동 값을 못 구하면 그대로 둔다
 */
export function fillRoundTimes(round: RoundDraft, prev: TimeBasis, runningMinutes: string): RoundDraft {
  const now = { startsAt: round.startsAt, runningMinutes };
  const follow = (value: string, before: string, next: string) => (next !== '' && (value === '' || value === before) ? next : value);
  return {
    ...round,
    endsAt: follow(round.endsAt, autoEnd(prev), autoEnd(now)),
    entryOpensAt: follow(round.entryOpensAt, autoEntry(prev), autoEntry(now)),
  };
}

/** 바른 값만 새 바탕으로 바꾼다 */
export function nextTimeBasis(basis: TimeBasis, startsAt: string, runningMinutes: string): TimeBasis {
  return {
    startsAt: Number.isFinite(kstMillis(startsAt)) ? startsAt : basis.startsAt,
    runningMinutes: runningMinutesOf(runningMinutes) === undefined ? basis.runningMinutes : runningMinutes,
  };
}

interface TimedDraft {
  rounds: RoundDraft[];
  runningMinutes: string;
}

/** 입력이 prev에서 next로 바뀐 뒤의 회차들. 공연 시작이나 러닝타임이 바뀐 회차만 채우고 그 회차(key)의 바탕을 bases에 적는다 */
export function followRoundTimes(prev: TimedDraft, next: TimedDraft, bases: Map<string, TimeBasis>): RoundDraft[] {
  return next.rounds.map((round) => {
    const before = prev.rounds.find((r) => r.key === round.key);
    if (!before || (before.startsAt === round.startsAt && prev.runningMinutes === next.runningMinutes)) return round;
    const basis = bases.get(round.key) ?? nextTimeBasis({ startsAt: '', runningMinutes: '' }, before.startsAt, prev.runningMinutes);
    bases.set(round.key, nextTimeBasis(basis, round.startsAt, next.runningMinutes));
    return fillRoundTimes(round, basis, next.runningMinutes);
  });
}

/* ---------- 규칙 ---------- */

export interface RoundTimeIssue {
  field: RoundTimeField;
  message: string;
}

/**
 * 지금 < 오픈 < 판매 종료 ≤ 입장 시작 ≤ 공연 시작, 종료 예정 ≥ 공연 시작 + 러닝타임(없으면 종료 > 시작).
 * now를 주지 않으면 오픈이 지났는지 보지 않고, skipDerived면 새 규칙 둘(입장 시작 하한·러닝타임)을 보지 않는다(서버의 checkEventDraft와 같다)
 */
export function roundTimeIssues(r: RoundTimes, opts: { runningMinutes: string; now?: number | undefined; skipDerived?: boolean }): RoundTimeIssue[] {
  const starts = kstMillis(r.startsAt);
  const ends = kstMillis(r.endsAt);
  const entry = kstMillis(r.entryOpensAt);
  const open = kstMillis(r.openAt);
  const saleEnd = starts - SALE_END_BEFORE_START;
  const running = opts.skipDerived ? undefined : runningMinutesOf(opts.runningMinutes);

  // 공연 시작이 비면 견주는 값이 NaN이라 아래의 견줌은 모두 거짓이다
  const issueOf: Record<RoundTimeField, () => string | null> = {
    startsAt: () => (Number.isFinite(starts) ? null : '공연 시작 시각을 입력해 주세요'),
    endsAt: () => {
      if (!Number.isFinite(ends)) return '공연 종료 예정 시각을 입력해 주세요';
      if (ends <= starts) return '공연 종료 예정은 공연 시작 뒤여야 합니다';
      return running !== undefined && ends < starts + running * MINUTE ? `공연 종료 예정은 공연 시작에 러닝타임 ${running}분을 더한 시각보다 앞설 수 없습니다` : null;
    },
    entryOpensAt: () => {
      if (!Number.isFinite(entry)) return '입장 시작 시각을 입력해 주세요';
      if (entry > starts) return '입장 시작은 공연 시작보다 늦을 수 없습니다';
      return !opts.skipDerived && entry < saleEnd ? '입장 시작은 판매 종료(공연 시작 24시간 전)보다 앞설 수 없습니다' : null;
    },
    openAt: () => {
      if (!Number.isFinite(open)) return '오픈 시각을 입력해 주세요';
      if (open >= saleEnd) return '오픈 시각은 판매 종료(공연 시작 24시간 전)보다 앞이어야 합니다';
      return opts.now !== undefined && open <= opts.now ? '오픈 시각은 지금보다 뒤여야 합니다' : null;
    },
  };
  return ROUND_TIME_FIELDS.flatMap((field) => {
    const message = issueOf[field]();
    return message === null ? [] : [{ field, message }];
  });
}
