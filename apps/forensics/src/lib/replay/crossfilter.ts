// F-04-17 교차 필터 비트마스크와 초당 막대. 정본: docs/features/forensic-replay.md §2.1·§3.5·§8 FX-T4·FX-T8.
// 차원마다 Uint32Array 비트마스크를 만들고, 요약 값은 마스크가 켠 행만 센다. 버린 사건(keep=0)은 어디에도 넣지 않는다.
import {
  EVENT_KIND,
  RESULT,
  type EventColumns,
} from '../forensics/events.ts';
import { denseIndex } from './row-index.ts';
import type { ReplayBounds } from './session.ts';

export interface ReplayFilter {
  /** 시작 이상 */
  fromMs?: number;
  /** 끝 미만 */
  toMs?: number;
  sections?: readonly number[];
  results?: readonly number[];
  kinds?: readonly number[];
  botTiers?: readonly number[];
  netTypes?: readonly number[];
  deviceGroups?: readonly number[];
  /** 1이면 묶음 계정만, 0이면 묶음 밖만, 없으면 모두 */
  member?: 0 | 1;
}

export interface ReplaySummary {
  rows: number;
  sessions: number;
  holdTries: number;
  conflictRate: number;
  holdToSaleRate: number;
  candidateRate: number;
  memberSessions: number;
}

export interface TimelineBucket {
  atMs: number;
  queueEnter: number;
  holdTry: number;
  conflict: number;
  sale: number;
}

/** 행 하나에 비트 하나를 두는 데 필요한 Uint32Array 칸 수(32행마다 한 칸) */
export function maskWords(rowCount: number): number {
  return Math.ceil(rowCount / 32);
}

/** 허용 값 목록을 값 하나가 한 칸인 표로 바꾼다. 빈 목록이면 모든 칸이 0이라 아무 행도 지나지 못한다 */
function allowTable(values: readonly number[], size: number): Uint8Array {
  const table = new Uint8Array(size);
  for (const value of values) table[value] = 1;
  return table;
}

/** 행 수만큼의 0·1 표시. 네 행씩 한꺼번에 곱할 수 있게 버퍼를 4바이트 단위로 잡는다 */
function newRowFlags(rowCount: number): Uint8Array {
  return new Uint8Array(new ArrayBuffer(Math.ceil(rowCount / 4) * 4), 0, rowCount);
}

/** 차원마다 마지막 조건과 그 조건을 지나는 행. 조건이 바뀐 차원만 다시 만든다(정본 §3.5) */
const dimensionRows = new WeakMap<Uint8Array | Uint16Array, { values: readonly number[]; rows: Uint8Array }>();
function allowedRows(column: Uint8Array | Uint16Array, values: readonly number[]): Uint8Array {
  const cached = dimensionRows.get(column);
  if (cached !== undefined && cached.values.length === values.length && cached.values.every((value, k) => value === values[k])) return cached.rows;
  const table = allowTable(values, 2 ** (column.BYTES_PER_ELEMENT * 8));
  const rows = newRowFlags(column.length);
  for (let i = 0; i < rows.length; i += 1) rows[i] = table[column[i]];
  dimensionRows.set(column, { values: [...values], rows });
  return rows;
}

/** rows는 newRowFlags로 만든 배열이다 */
function keepAllowed(rows: Uint8Array, column: Uint8Array | Uint16Array, values: readonly number[] | undefined): void {
  if (values === undefined) return;
  const target = new Uint32Array(rows.buffer);
  const allowed = new Uint32Array(allowedRows(column, values).buffer);
  for (let i = 0; i < target.length; i += 1) target[i] &= allowed[i];
}

/** 이 파일이 만든 0·1 표시(다시 정리하지 않아도 되는 keep) */
const matchedRows = new WeakSet<Uint8Array>();

function hasDimension(filter: ReplayFilter): boolean {
  const { sections, results, kinds, botTiers, netTypes, deviceGroups, member } = filter;
  return [sections, results, kinds, botTiers, netTypes, deviceGroups, member].some((value) => value !== undefined);
}

const timeSpans = new WeakMap<Int32Array, { first: number; last: number }>();
/** 사건 시각의 가장 이른 값과 가장 늦은 값. 행이 없으면 어떤 범위에도 든 것으로 본다 */
function timeSpan(times: Int32Array): { first: number; last: number } {
  let found = timeSpans.get(times);
  if (found === undefined) {
    found = { first: Number.POSITIVE_INFINITY, last: Number.NEGATIVE_INFINITY };
    for (let i = 0; i < times.length; i += 1) {
      if (times[i] < found.first) found.first = times[i];
      if (times[i] > found.last) found.last = times[i];
    }
    timeSpans.set(times, found);
  }
  return found;
}

/**
 * 버리지 않은 행(keep=1) 가운데 조건을 지나는 행만 1인 keep. 받은 keep은 바꾸지 않고, 돌려준 배열도 고치면 안 된다. 차원마다 한 번씩 훑어 행마다 조건 객체를 다시 읽지 않는다.
 * 재생 화면은 교차 필터 차원을 여기서 한 번만 거르고, 요약·막대·후보 패널에는 시간 조건만 남긴다
 */
export function matchingRows(columns: EventColumns, keep: Uint8Array, filter: ReplayFilter): Uint8Array {
  const times = columns.t_ms;
  const from = filter.fromMs ?? Number.NEGATIVE_INFINITY;
  const to = filter.toMs ?? Number.POSITIVE_INFINITY;
  const { first, last } = timeSpan(times);
  const cutsTime = first < from || last >= to;
  // 이미 거른 keep에 더 거를 조건이 없으면 그대로 돌려준다
  if (!cutsTime && matchedRows.has(keep) && !hasDimension(filter)) return keep;
  const rows = newRowFlags(times.length);
  for (let i = 0; i < rows.length; i += 1) rows[i] = Number(keep[i] === 1);
  // 시간창 전체를 고른 조건(구간 없음)이 흔하다. 모든 사건이 범위 안이면 행마다 견주지 않는다
  if (cutsTime) {
    for (let i = 0; i < rows.length; i += 1) rows[i] &= Number(times[i] >= from) & Number(times[i] < to);
  }
  keepAllowed(rows, columns.section, filter.sections);
  keepAllowed(rows, columns.result, filter.results);
  keepAllowed(rows, columns.kind, filter.kinds);
  keepAllowed(rows, columns.bot_tier, filter.botTiers);
  keepAllowed(rows, columns.net_type, filter.netTypes);
  keepAllowed(rows, columns.member, filter.member === undefined ? undefined : [filter.member]);
  if (filter.deviceGroups !== undefined) {
    const allowed = new Set(filter.deviceGroups);
    for (let i = 0; i < rows.length; i += 1) if (rows[i] === 1 && !allowed.has(columns.device_group[i])) rows[i] = 0;
  }
  matchedRows.add(rows);
  return rows;
}

/**
 * 버리지 않은 행(keep=1) 가운데 조건을 지나는 행만 켠 비트마스크.
 * 행 i는 mask[i >>> 5]의 (1 << (i & 31)) 비트다.
 */
export function selectionMask(columns: EventColumns, keep: Uint8Array, filter: ReplayFilter = {}): Uint32Array {
  const rows = matchingRows(columns, keep, filter);
  const mask = new Uint32Array(maskWords(rows.length));
  for (let word = 0; word < mask.length; word += 1) {
    const start = word * 32;
    const end = Math.min(rows.length, start + 32);
    let bits = 0;
    for (let i = start; i < end; i += 1) bits |= rows[i] << (i - start);
    mask[word] = bits;
  }
  return mask;
}

/** 행마다 요약에 쓰는 값. 열에서 나오고 조건과 상관없어 열마다 한 번만 만든다 */
interface SummaryCodes {
  /** 세션 표시 비트: 1 나옴, 2 봇 등급이 0이 아님, 4 묶음 계정 */
  flags: Uint8Array;
  /** 종류 × 256 + 결과 */
  outcomes: Uint16Array;
}

const summaryCodes = new WeakMap<EventColumns, SummaryCodes>();
function summaryCodesOf(columns: EventColumns): SummaryCodes {
  let found = summaryCodes.get(columns);
  if (found === undefined) {
    const { kind, result, bot_tier: botTiers, member } = columns;
    found = { flags: new Uint8Array(kind.length), outcomes: new Uint16Array(kind.length) };
    for (let i = 0; i < kind.length; i += 1) {
      found.flags[i] = 1 | (botTiers[i] > 0 ? 2 : 0) | (member[i] === 1 ? 4 : 0);
      found.outcomes[i] = (kind[i] << 8) | result[i];
    }
    summaryCodes.set(columns, found);
  }
  return found;
}

/**
 * 고른 범위의 요약 값. 세션은 행이 아니라 번호로 세고, 비율의 분모가 0이면 0이다.
 * 후보 비율 = 봇 등급이 0이 아닌 세션 ÷ 전체 세션, 묶음 계정 수 = member=1 세션 수다(정본 §2.1 집계 정의).
 */
export function summarize(columns: EventColumns, keep: Uint8Array, filter: ReplayFilter = {}): ReplaySummary {
  const mask = selectionMask(columns, keep, filter);
  const { ids, index } = denseIndex(columns.session);
  const { flags, outcomes } = summaryCodesOf(columns);
  const seen = new Uint8Array(ids.length);
  // 종류 × 결과마다 행 수. 행마다 종류를 가르는 분기는 예측이 어려워 느리다
  const tally = new Uint32Array(256 * 256);
  let rows = 0;
  for (let word = 0; word < mask.length; word += 1) {
    // 켜진 비트만 낮은 자리부터 꺼낸다
    for (let bits = mask[word]; bits !== 0; bits &= bits - 1) {
      const i = word * 32 + 31 - Math.clz32(bits & -bits);
      rows += 1;
      seen[index[i]] |= flags[i];
      tally[outcomes[i]] += 1;
    }
  }
  const countOf = (kind: number): number => tally.subarray(kind << 8, (kind + 1) << 8).reduce((sum, n) => sum + n, 0);
  const holdTries = countOf(EVENT_KIND.HOLD_TRY);
  const sales = countOf(EVENT_KIND.SALE);
  const conflicts = tally[(EVENT_KIND.HOLD_TRY << 8) | RESULT.CONFLICT];
  const held = tally[(EVENT_KIND.HOLD_TRY << 8) | RESULT.HELD];

  let sessions = 0;
  let bots = 0;
  let members = 0;
  for (let k = 0; k < seen.length; k += 1) {
    sessions += seen[k] & 1;
    bots += (seen[k] >>> 1) & 1;
    members += seen[k] >>> 2;
  }

  return {
    rows,
    sessions,
    holdTries,
    conflictRate: holdTries === 0 ? 0 : conflicts / holdTries,
    holdToSaleRate: held === 0 ? 0 : sales / held,
    candidateRate: sessions === 0 ? 0 : bots / sessions,
    memberSessions: members,
  };
}

/** 막대가 가르는 사건: 0 그 밖, 1 대기열 진입, 2 홀드 시도(경합 아님), 3 경합 난 홀드 시도, 4 판매 */
const BAR_SLOTS = 5;

interface BarCells {
  bounds: ReplayBounds;
  /** 행마다 1 + 초 × BAR_SLOTS + 가르기. 시간창 밖은 0 */
  cells: Uint32Array;
}

const barCells = new WeakMap<EventColumns, BarCells>();
function barCellsOf(columns: EventColumns, bounds: ReplayBounds): Uint32Array {
  const cached = barCells.get(columns);
  if (cached !== undefined && cached.bounds.fromMs === bounds.fromMs && cached.bounds.toMs === bounds.toMs) return cached.cells;
  const { t_ms: times, kind, result } = columns;
  const cells = new Uint32Array(times.length);
  for (let i = 0; i < cells.length; i += 1) {
    if (times[i] < bounds.fromMs || times[i] >= bounds.toMs) continue;
    let slot = 0;
    if (kind[i] === EVENT_KIND.QUEUE_ENTER) slot = 1;
    else if (kind[i] === EVENT_KIND.HOLD_TRY) slot = result[i] === RESULT.CONFLICT ? 3 : 2;
    else if (kind[i] === EVENT_KIND.SALE) slot = 4;
    cells[i] = 1 + Math.floor((times[i] - bounds.fromMs) / 1000) * BAR_SLOTS + slot;
  }
  barCells.set(columns, { bounds: { ...bounds }, cells });
  return cells;
}

/** 시간창을 1초 칸으로 나눈 막대 값. 값이 없는 초도 0으로 남겨 막대 자리와 시각이 어긋나지 않게 한다 */
export function timelineSeries(
  columns: EventColumns,
  keep: Uint8Array,
  bounds: ReplayBounds,
  filter: ReplayFilter = {},
): TimelineBucket[] {
  const count = Math.max(0, Math.ceil((bounds.toMs - bounds.fromMs) / 1000));
  const rows = matchingRows(columns, keep, filter);
  const cells = barCellsOf(columns, bounds);
  const counts = new Uint32Array(1 + count * BAR_SLOTS);
  for (let i = 0; i < rows.length; i += 1) counts[cells[i]] += rows[i];
  const buckets: TimelineBucket[] = [];
  for (let k = 0; k < count; k += 1) {
    const at = 1 + k * BAR_SLOTS;
    const conflict = counts[at + 3];
    buckets.push({ atMs: bounds.fromMs + k * 1000, queueEnter: counts[at + 1], holdTry: counts[at + 2] + conflict, conflict, sale: counts[at + 4] });
  }
  return buckets;
}
