// F-04-18 후보 모델. 정본: docs/features/forensic-replay.md §2.1·§4.1·§8 FX-T9, d5 §7.17.
// 사건 열에서 세션 점·기기 묶음·연구 분포·영역 집계를 만든다. 화면·Worker를 직접 만지지 않는 순수 모듈이다.
import { EVENT_KIND, type EventColumns, type ForensicSource, NO_SEAT } from '../../../entities/replay/index.ts';
import { denseIndex, groupedHoldTries, sessionTraits, type SessionTraits } from './row-index.ts';

export type CandidatePanelKind = 'scatter' | 'distribution' | 'baseline';

export interface SessionPoint {
  session: number;
  /** > 0. 가장 이른 first_hold_ms */
  firstHoldMs: number;
  /** 합성은 유한값, 연구·조사 묶음 밖은 null */
  entropy: number | null;
  botTier: number;
  deviceGroup: number;
  member: boolean;
}

export interface CandidatePoint {
  session: number;
  x: number;
  y: number;
  bot: boolean;
}

export interface PointBounds {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

export interface SelectionStats {
  sessions: number;
  bots: number;
  precision: number;
  recall: number;
}

export interface DeviceGroupBurst {
  deviceGroup: number;
  sessions: number;
  attempts: number;
  firstAtMs: number;
  lastAtMs: number;
}

export interface Histogram {
  bins: readonly number[];
  /** 길이 bins.length + 1. 기본은 10^(1+i/8)ms */
  edges: readonly number[];
  minMs: number;
  maxMs: number;
}

export interface CandidateModel {
  kind: CandidatePanelKind;
  points: readonly CandidatePoint[];
  bursts: readonly DeviceGroupBurst[];
  totalSessions: number;
  totalBots: number;
  histogram: Histogram | null;
}

export interface CandidateSectionFlags {
  precision: boolean;
  deviceGroups: boolean;
  histogram: boolean;
  baseline: boolean;
}

export interface CandidateTableRow {
  label: string;
  value: number | string;
}

export interface HistogramRow {
  fromMs: number;
  toMs: number;
  sessions: number;
}

const DEFAULT_MIN_MS = 10;
const DEFAULT_MAX_MS = 10_000;
const DEFAULT_BINS = 24;

const round4 = (value: number): number => Math.round(value * 10_000) / 10_000;
/** Float32Array에 담긴 엔트로피를 화면·표에서 읽는 6자리 값으로 정리한다. */
const roundEntropy = (value: number): number => Math.round(value * 1_000_000) / 1_000_000;

export function candidatePanelKind(source: ForensicSource): CandidatePanelKind {
  if (source === 'RESEARCH') return 'distribution';
  if (source === 'INVESTIGATION') return 'baseline';
  return 'scatter';
}

export function candidateNotice(source: ForensicSource): string {
  if (source === 'INVESTIGATION') {
    return '후보 찾기용입니다. 조치는 사건 작업대에서 소명과 승인을 거쳐 합니다(POL-046).';
  }
  return '후보 찾기용입니다. 봇 판정은 표본 검토(SCR-067)와 정해진 규칙(POL-006)으로 합니다.';
}

export function precisionNotice(): string {
  return '합성 데이터의 정답으로 잰 값입니다. 봇을 이 특징으로 만들었기 때문에 높게 나오며, 실제 봇 탐지 성능을 뜻하지 않습니다.';
}

/**
 * 사람 흉내 봇 프리셋에서 산점도 정밀도가 넘지 않아야 하는 상한(봇 비율 + 10%p).
 * 봇을 사람과 같은 분포에서 뽑아도 우연히 봇 비율보다 조금 높게 나올 수 있어 그만큼 여유를 둔다.
 */
export function mimicPrecisionLimit(botRatio: number): number {
  return botRatio + 0.1;
}

export function panelSections(source: ForensicSource): CandidateSectionFlags {
  if (source === 'RESEARCH') {
    return { precision: false, deviceGroups: false, histogram: true, baseline: false };
  }
  if (source === 'INVESTIGATION') {
    return { precision: false, deviceGroups: true, histogram: false, baseline: true };
  }
  return { precision: true, deviceGroups: true, histogram: false, baseline: false };
}

/**
 * 세션마다 하나의 점을 만든다. first_hold_ms는 가장 이른 값, entropy는 첫 유한값,
 * botTier는 가장 큰 값, deviceGroup은 첫 0 아닌 값, member는 하나라도 1이면 참이다.
 */
export function sessionPoints(columns: EventColumns, keep: Uint8Array): SessionPoint[] {
  const { ids, index } = denseIndex(columns.session);
  const seen = new Uint8Array(ids.length);
  const firstHolds = new Uint32Array(ids.length);
  const entropies = new Float32Array(ids.length).fill(Number.NaN);
  const botTiers = new Uint8Array(ids.length);
  const deviceGroups = new Uint32Array(ids.length);
  const members = new Uint8Array(ids.length);
  const { first_hold_ms: holdMs, entropy: entropyOf, bot_tier: tierOf, device_group: groupOf, member: memberOf } = columns;
  for (let i = 0; i < index.length; i += 1) {
    if (keep[i] !== 1) continue;
    const k = index[i];
    seen[k] = 1;
    const firstHold = holdMs[i];
    if (firstHold > 0 && (firstHolds[k] === 0 || firstHold < firstHolds[k])) firstHolds[k] = firstHold;
    if (Number.isNaN(entropies[k]) && Number.isFinite(entropyOf[i])) entropies[k] = entropyOf[i];
    if (tierOf[i] > botTiers[k]) botTiers[k] = tierOf[i];
    if (deviceGroups[k] === 0) deviceGroups[k] = groupOf[i];
    if (memberOf[i] === 1) members[k] = 1;
  }
  // ids가 오름차순이라 점도 세션 번호 차례다
  const out: SessionPoint[] = [];
  for (let k = 0; k < ids.length; k += 1) {
    if (seen[k] === 0 || firstHolds[k] === 0) continue;
    out.push({
      session: ids[k],
      firstHoldMs: firstHolds[k],
      entropy: Number.isNaN(entropies[k]) ? null : roundEntropy(entropies[k]),
      botTier: botTiers[k],
      deviceGroup: deviceGroups[k],
      member: members[k] === 1,
    });
  }
  return out;
}

export function candidatePoints(points: readonly SessionPoint[]): CandidatePoint[] {
  const out: CandidatePoint[] = [];
  for (const point of points) {
    if (point.entropy === null) continue;
    out.push({
      session: point.session,
      x: point.firstHoldMs,
      y: point.entropy,
      bot: point.botTier > 0,
    });
  }
  return out;
}

export function selectPoints(points: readonly CandidatePoint[], bounds: PointBounds): CandidatePoint[] {
  if (bounds.x1 <= bounds.x0 || bounds.y1 <= bounds.y0) return [];
  return points.filter(
    (point) =>
      point.x >= bounds.x0 && point.x < bounds.x1 && point.y >= bounds.y0 && point.y < bounds.y1,
  );
}

export function selectionStats(
  points: readonly CandidatePoint[],
  bounds: PointBounds,
  totalBots: number,
): SelectionStats {
  const selected = selectPoints(points, bounds);
  let bots = 0;
  for (const point of selected) if (point.bot) bots += 1;
  const sessions = selected.length;
  return {
    sessions,
    bots,
    precision: sessions === 0 ? 0 : bots / sessions,
    recall: totalBots <= 0 ? 0 : bots / totalBots,
  };
}

/**
 * 세션의 첫 홀드 시간을 로그 눈금 막대로 나눈다. 기본은 10ms~10s를 24칸으로 나눈다(10배마다 8칸).
 * 범위 밖 값은 첫 칸·마지막 칸에 모아 버리지 않는다.
 */
export function distributionHistogram(
  points: readonly SessionPoint[],
  minMs: number = DEFAULT_MIN_MS,
  maxMs: number = DEFAULT_MAX_MS,
  bins: number = DEFAULT_BINS,
): Histogram {
  const count = Math.max(1, Math.floor(bins));
  const low = minMs > 0 ? minMs : DEFAULT_MIN_MS;
  const high = maxMs > low ? maxMs : DEFAULT_MAX_MS;
  const binsOut = new Array<number>(count).fill(0);
  const edges: number[] = [];
  const ratio = high / low;
  for (let i = 0; i <= count; i += 1) edges.push(low * ratio ** (i / count));
  const logLow = Math.log10(low);
  const logSpan = Math.log10(high) - logLow;
  for (const point of points) {
    const value = point.firstHoldMs;
    if (!Number.isFinite(value) || value <= 0) continue;
    if (value < low) {
      binsOut[0] += 1;
      continue;
    }
    if (value >= high) {
      binsOut[count - 1] += 1;
      continue;
    }
    const index = Math.floor(((Math.log10(value) - logLow) / logSpan) * count);
    const safe = Math.max(0, Math.min(count - 1, index));
    binsOut[safe] += 1;
  }
  return { bins: binsOut, edges, minMs: low, maxMs: high };
}

/**
 * 기기 묶음이 짧은 시간 안에 서로 다른 좌석을 잡으려 한 묶음을 찾는다. 기본 10ms는 정본 §2.1의 [가정]이다.
 * 같은 기기 묶음·HOLD_TRY·좌석이 있는 행만 보고, 같은 좌석을 다시 누른 것은 동시 시도로 세지 않는다.
 */
export function deviceBursts(
  columns: EventColumns,
  keep: Uint8Array,
  windowMs: number = 10,
): DeviceGroupBurst[] {
  const { groups, starts, rows } = groupedHoldTries(columns);
  const { t_ms: times, seat: seats, session } = columns;
  const out: DeviceGroupBurst[] = [];
  for (let g = 0; g < groups.length; g += 1) {
    const tries: number[] = [];
    for (let k = starts[g]; k < starts[g + 1]; k += 1) if (keep[rows[k]] === 1) tries.push(rows[k]);
    if (tries.length < 2) continue;
    const marked = new Set<number>();
    for (let i = 0; i < tries.length; i += 1) {
      for (let j = i + 1; j < tries.length; j += 1) {
        if (times[tries[j]] - times[tries[i]] > windowMs) break;
        if (seats[tries[j]] === seats[tries[i]]) continue;
        marked.add(tries[i]);
        marked.add(tries[j]);
      }
    }
    if (marked.size === 0) continue;
    const sessions = new Set<number>();
    let firstAtMs = Number.POSITIVE_INFINITY;
    let lastAtMs = Number.NEGATIVE_INFINITY;
    for (const row of marked) {
      sessions.add(session[row]);
      if (times[row] < firstAtMs) firstAtMs = times[row];
      if (times[row] > lastAtMs) lastAtMs = times[row];
    }
    out.push({ deviceGroup: groups[g], sessions: sessions.size, attempts: marked.size, firstAtMs, lastAtMs });
  }
  return out;
}

export function seatsOfSessions(
  columns: EventColumns,
  keep: Uint8Array,
  sessions: ReadonlySet<number>,
): number[] {
  const seats = new Set<number>();
  for (let i = 0; i < columns.t_ms.length; i += 1) {
    if (keep[i] !== 1) continue;
    if (!sessions.has(columns.session[i])) continue;
    const kind = columns.kind[i];
    if (kind !== EVENT_KIND.HOLD_TRY && kind !== EVENT_KIND.SALE) continue;
    const seat = columns.seat[i];
    if (seat === NO_SEAT) continue;
    seats.add(seat);
  }
  return [...seats].sort((a, b) => a - b);
}

export function maskToKeep(mask: Uint32Array, rowCount: number): Uint8Array {
  const keep = new Uint8Array(rowCount);
  for (let i = 0; i < rowCount; i += 1) keep[i] = (mask[i >>> 5] >>> (i & 31)) & 1;
  return keep;
}

export function histogramRows(histogram: Histogram): HistogramRow[] {
  const rows: HistogramRow[] = [];
  for (let i = 0; i < histogram.bins.length; i += 1) {
    rows.push({
      fromMs: histogram.edges[i],
      toMs: histogram.edges[i + 1],
      sessions: histogram.bins[i],
    });
  }
  return rows;
}

export function candidateTableRows(model: CandidateModel, stats?: SelectionStats): CandidateTableRow[] {
  const rows: CandidateTableRow[] = [{ label: '세션', value: model.totalSessions }];
  if (model.kind === 'scatter') {
    rows.push({ label: '봇 세션', value: model.totalBots });
    rows.push({ label: '기기 묶음', value: model.bursts.length });
    if (stats !== undefined) {
      rows.push({ label: '고른 세션', value: stats.sessions });
      rows.push({ label: '정밀도', value: round4(stats.precision) });
      rows.push({ label: '재현율', value: round4(stats.recall) });
    }
  } else if (model.kind === 'distribution') {
    rows.push({ label: '분포 칸', value: model.histogram?.bins.length ?? 0 });
  } else {
    rows.push({ label: '기기 묶음', value: model.bursts.length });
  }
  return rows;
}

const pointCache = new WeakMap<EventColumns, readonly (CandidatePoint | null)[]>();
/** 세션 자리마다의 산점도 점(홀드나 엔트로피가 없으면 null). 세션 값이 바뀌지 않는 파일에서 한 번만 만들어 조건마다 다시 쓴다 */
function fixedPoints(columns: EventColumns, traits: SessionTraits): readonly (CandidatePoint | null)[] {
  let found = pointCache.get(columns);
  if (found === undefined) {
    const { ids } = denseIndex(columns.session);
    found = Array.from(ids, (session, k) => {
      const entropy = columns.entropy[traits.firstRows[k]];
      if (traits.firstHolds[k] === 0 || !Number.isFinite(entropy)) return null;
      return { session, x: traits.firstHolds[k], y: roundEntropy(entropy), bot: columns.bot_tier[traits.firstRows[k]] > 0 };
    });
    pointCache.set(columns, found);
  }
  return found;
}

/** 산점도에 쓸 점과 홀드한 세션 수. 두 길의 결과는 같다(시험 FX-T5 ④) */
function scatterPoints(columns: EventColumns, keep: Uint8Array): { points: CandidatePoint[]; totalSessions: number } {
  const traits = sessionTraits(columns);
  if (traits === null) {
    const sessions = sessionPoints(columns, keep);
    return { points: candidatePoints(sessions), totalSessions: sessions.length };
  }
  const { ids, index } = denseIndex(columns.session);
  const { rowBits } = traits;
  const seen = new Uint8Array(ids.length);
  for (let i = 0; i < index.length; i += 1) if (keep[i] === 1) seen[index[i]] |= rowBits[i];
  const all = fixedPoints(columns, traits);
  const points: CandidatePoint[] = [];
  let totalSessions = 0;
  for (let k = 0; k < seen.length; k += 1) {
    if (seen[k] !== 3) continue;
    totalSessions += 1;
    const point = all[k];
    if (point !== null) points.push(point);
  }
  return { points, totalSessions };
}

/** 원천에 맞는 후보 모델 하나를 만든다. 합성은 산점도, 연구는 분포, 조사는 기준선이다 */
export function candidateModel(
  columns: EventColumns,
  keep: Uint8Array,
  source: ForensicSource,
): CandidateModel {
  const kind = candidatePanelKind(source);
  if (kind === 'scatter') {
    const { points, totalSessions } = scatterPoints(columns, keep);
    let totalBots = 0;
    for (const point of points) if (point.bot) totalBots += 1;
    return {
      kind,
      points,
      bursts: deviceBursts(columns, keep),
      totalSessions,
      totalBots,
      histogram: null,
    };
  }
  const sessions = sessionPoints(columns, keep);
  if (kind === 'distribution') {
    let totalBots = 0;
    for (const session of sessions) if (session.botTier > 0) totalBots += 1;
    return {
      kind,
      points: [],
      bursts: [],
      totalSessions: sessions.length,
      totalBots,
      histogram: distributionHistogram(sessions),
    };
  }
  let totalBots = 0;
  for (const session of sessions) if (session.botTier > 0) totalBots += 1;
  return {
    kind,
    points: [],
    bursts: deviceBursts(columns, keep),
    totalSessions: sessions.length,
    totalBots,
    histogram: null,
  };
}
