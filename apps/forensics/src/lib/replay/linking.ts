// F-04-17 재생 화면 고르기 연결(브러싱과 링킹). 정본: docs/features/forensic-replay.md §2.1 '연결의 뜻'·집계 정의·후보 패널의 고르기, §2.3 끌기·누르기.
// 조건은 셋이다: 교차 필터 차원, 타임라인 구간(시간 차원 [시작, 끝)), 후보 패널이 고른 세션. 한 그림은 자기 고르기로 자기를 거르지 않는다.
// 세션 조건은 교차 필터 차원(crossfilter.ts)에 더하지 않고 '버리지 않은 사건' 표시(keep)에 곱한다. DOM·React를 쓰지 않아 두 빌드가 함께 쓴다.
import type { EventColumns } from '../forensics/events.ts';
import { selectPoints, sessionPoints, type CandidatePoint, type PointBounds } from './candidate.ts';
import type { ReplayFilter } from './crossfilter.ts';
import type { PlaybackRange } from './playback.ts';
import type { ReplayBounds } from './session.ts';
import { journeys, stageDurations, type StageName } from './table.ts';

/** 끈 구간의 두 끝과 누른 재생 위치는 초 단위로 맞춘다(정본 §2.3, 숫자 입력과 같은 값) */
const SECOND_MS = 1_000;

/** 교차 필터 요약·후보 패널의 조건: 교차 필터 값에 타임라인 구간을 시간 차원으로 넣는다. 구간이 없으면 시간창 전체다 */
export function conditionFilter(filter: ReplayFilter, range: PlaybackRange | null, bounds: ReplayBounds): ReplayFilter {
  return { ...filter, fromMs: range?.fromMs ?? bounds.fromMs, toMs: range?.toMs ?? bounds.toMs };
}

/** 타임라인 막대의 조건: 자기 차원(구간)을 빼고 시간창 전체를 센다. 구간 밖도 그리고 구간은 띠로만 보인다 */
export function timelineFilter(filter: ReplayFilter, bounds: ReplayBounds): ReplayFilter {
  return { ...filter, fromMs: bounds.fromMs, toMs: bounds.toMs };
}

/** 후보 패널이 고른 세션을 keep에 곱한다. 고르기가 없으면(null) 받은 keep을 그대로 돌려준다 */
export function sessionKeep(columns: EventColumns, keep: Uint8Array, sessions: ReadonlySet<number> | null): Uint8Array {
  if (sessions === null) return keep;
  const out = new Uint8Array(columns.t_ms.length);
  for (let i = 0; i < out.length; i += 1) {
    if (keep[i] === 1 && sessions.has(columns.session[i])) out[i] = 1;
  }
  return out;
}

/** 후보 패널의 고르기. 세션 목록이 아니라 고른 영역·구간·칸을 들고 있어, 다른 조건이 바뀌면 같은 고르기로 세션을 다시 센다 */
export type CandidateSelection =
  | { kind: 'scatter'; bounds: PointBounds }
  | { kind: 'distribution'; fromMs: number; toMs: number }
  | { kind: 'baseline'; stage: StageName };

/** 고르기에 든 세션. keep은 지금 조건(교차 필터 + 구간)으로 거른 표시이고, points는 같은 keep으로 만든 후보 모델의 점이다 */
export function selectedSessions(
  selection: CandidateSelection,
  columns: EventColumns,
  keep: Uint8Array,
  points: readonly CandidatePoint[],
): Set<number> {
  if (selection.kind === 'scatter') {
    return new Set(selectPoints(points, selection.bounds).map((point) => point.session));
  }
  if (selection.kind === 'distribution') {
    const { fromMs, toMs } = selection;
    const chosen = new Set<number>();
    for (const point of sessionPoints(columns, keep)) {
      if (fromMs <= point.firstHoldMs && point.firstHoldMs < toMs) chosen.add(point.session);
    }
    return chosen;
  }
  return baselineSessions(columns, keep, selection.stage);
}

/** 조사 기준선 칸: 묶음 계정(member 1) 세션 가운데 그 단계 걸린 시간이 있는 세션 */
function baselineSessions(columns: EventColumns, keep: Uint8Array, stage: StageName): Set<number> {
  const members = new Set<number>();
  for (let i = 0; i < columns.t_ms.length; i += 1) {
    if (keep[i] === 1 && columns.member[i] === 1) members.add(columns.session[i]);
  }
  const chosen = new Set<number>();
  for (const journey of journeys(columns, keep)) {
    if (members.has(journey.session) && stageDurations(journey)[stage] !== undefined) chosen.add(journey.session);
  }
  return chosen;
}

/** 시간창 비율을 가장 가까운 초의 시각으로 바꾼다. 비율은 0~1로, 시각은 시간창 안으로 자르고 −0은 0으로 둔다 */
function secondAt(ratio: number, bounds: ReplayBounds): number {
  const clampedRatio = Math.min(1, Math.max(0, ratio));
  const ms = bounds.fromMs + clampedRatio * (bounds.toMs - bounds.fromMs);
  const second = Math.round(ms / SECOND_MS) * SECOND_MS;
  const inWindow = Math.min(bounds.toMs, Math.max(bounds.fromMs, second));
  return inWindow === 0 ? 0 : inWindow;
}

/** 타임라인을 끈 두 비율(테두리 상자 기준)을 구간으로 바꾼다. 유한하지 않은 비율이나 두 끝이 같은 초면 구간이 없다(null) */
export function rangeFromDrag(startRatio: number, endRatio: number, bounds: ReplayBounds): PlaybackRange | null {
  if (!Number.isFinite(startRatio) || !Number.isFinite(endRatio)) return null;
  const a = secondAt(startRatio, bounds);
  const b = secondAt(endRatio, bounds);
  if (a === b) return null;
  return { fromMs: Math.min(a, b), toMs: Math.max(a, b) };
}

/** 타임라인을 누른 비율의 재생 위치. 유한하지 않은 비율은 시간창 시작이다 */
export function playheadFromRatio(ratio: number, bounds: ReplayBounds): number {
  if (!Number.isFinite(ratio)) return bounds.fromMs;
  return secondAt(ratio, bounds);
}
