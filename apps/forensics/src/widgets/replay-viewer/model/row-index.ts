// 사건 열의 번호를 0부터 빈틈없이 매긴 색인. 정본: docs/features/forensic-replay.md §3.5·§7.1, 시험 FX-T5.
// 조건을 바꿀 때마다 수십만 행을 Map·Set에 넣지 않고 형식 배열만 돌게 한다. 열은 세션이 사는 동안 바뀌지 않으므로 열마다 한 번만 만든다.
import { EVENT_KIND, type EventColumns, NO_SEAT } from '../../../entities/replay/index.ts';

export interface DenseIndex {
  /** 서로 다른 번호(오름차순) */
  ids: Uint32Array;
  /** 행마다 ids에서의 자리 */
  index: Uint32Array;
}

/** 기기 묶음마다 모은 홀드 시도 행. 묶음 k의 행은 rows[starts[k]..starts[k + 1])이고 시각, 행 차례다 */
export interface GroupedHoldTries {
  groups: Uint32Array;
  starts: Uint32Array;
  rows: Uint32Array;
}

/** 번호가 행 수의 이 배 안이면 번호를 그대로 자리로 쓰는 표를 만든다. 넘으면 정렬해 찾는다(번호가 커도 메모리가 늘지 않게) */
const TABLE_RATIO = 4;
const NO_ROW = 0xffffffff;

function buildDense(values: Uint32Array): DenseIndex {
  let max = 0;
  for (let i = 0; i < values.length; i += 1) if (values[i] > max) max = values[i];
  const index = new Uint32Array(values.length);
  if (max < values.length * TABLE_RATIO) {
    const place = new Uint32Array(max + 1);
    for (let i = 0; i < values.length; i += 1) place[values[i]] = 1;
    let count = 0;
    for (let id = 0; id <= max; id += 1) if (place[id] === 1) count += 1;
    const ids = new Uint32Array(count);
    let next = 0;
    for (let id = 0; id <= max; id += 1) {
      if (place[id] === 0) continue;
      ids[next] = id;
      place[id] = next;
      next += 1;
    }
    for (let i = 0; i < values.length; i += 1) index[i] = place[values[i]];
    return { ids, index };
  }
  const ids = Uint32Array.from(new Set(values)).sort();
  const place = new Map<number, number>();
  for (let i = 0; i < ids.length; i += 1) place.set(ids[i], i);
  for (let i = 0; i < values.length; i += 1) index[i] = place.get(values[i])!;
  return { ids, index };
}

const denseCache = new WeakMap<Uint32Array, DenseIndex>();
export function denseIndex(values: Uint32Array): DenseIndex {
  let found = denseCache.get(values);
  if (found === undefined) {
    found = buildDense(values);
    denseCache.set(values, found);
  }
  return found;
}

/** 세션마다 처음부터 정해져 있는 값. 조건을 바꿔도 이 값은 그대로라 행이 남았는지만 보면 된다 */
export interface SessionTraits {
  /** 행마다 1(세션이 나옴) + 2(first_hold_ms가 있음) */
  rowBits: Uint8Array;
  /** 세션 자리마다 그 세션의 처음 양수 first_hold_ms. 없으면 0 */
  firstHolds: Uint32Array;
  /** 세션 자리마다 그 세션의 값이 든 첫 행 */
  firstRows: Uint32Array;
}

/**
 * 한 세션의 모든 행에서 entropy·bot_tier가 같고 양수 first_hold_ms가 하나뿐인 파일이면 그 값을, 하나라도 다르면 null을 준다.
 * 생성기가 만든 파일은 늘 같다. 다른 파일은 조건마다 행을 모두 훑어야 한다(어느 행이 남는지에 따라 값이 달라진다)
 */
function buildTraits(columns: EventColumns): SessionTraits | null {
  const { ids, index } = denseIndex(columns.session);
  const { first_hold_ms: holds, entropy, bot_tier: tiers } = columns;
  const rowBits = new Uint8Array(index.length);
  const firstHolds = new Uint32Array(ids.length);
  const firstRows = new Uint32Array(ids.length).fill(NO_ROW);
  for (let i = 0; i < index.length; i += 1) {
    const k = index[i];
    if (firstRows[k] === NO_ROW) firstRows[k] = i;
    const first = firstRows[k];
    if (tiers[i] !== tiers[first] || !Object.is(entropy[i], entropy[first])) return null;
    if (holds[i] === 0) {
      rowBits[i] = 1;
      continue;
    }
    if (firstHolds[k] !== 0 && firstHolds[k] !== holds[i]) return null;
    firstHolds[k] = holds[i];
    rowBits[i] = 3;
  }
  return { rowBits, firstHolds, firstRows };
}

const traitsCache = new WeakMap<EventColumns, SessionTraits | null>();
export function sessionTraits(columns: EventColumns): SessionTraits | null {
  let found = traitsCache.get(columns);
  if (found === undefined) {
    found = buildTraits(columns);
    traitsCache.set(columns, found);
  }
  return found;
}

function buildGroups(columns: EventColumns): GroupedHoldTries {
  const picked = new Uint32Array(columns.t_ms.length);
  let count = 0;
  for (let i = 0; i < picked.length; i += 1) {
    if (columns.kind[i] !== EVENT_KIND.HOLD_TRY || columns.device_group[i] === 0 || columns.seat[i] === NO_SEAT) continue;
    picked[count] = i;
    count += 1;
  }
  const { ids, index } = buildDense(Uint32Array.from(picked.subarray(0, count), (row) => columns.device_group[row]));
  const starts = new Uint32Array(ids.length + 1);
  for (let k = 0; k < count; k += 1) starts[index[k] + 1] += 1;
  for (let g = 0; g < ids.length; g += 1) starts[g + 1] += starts[g];
  const cursor = starts.slice();
  const rows = new Uint32Array(count);
  for (let k = 0; k < count; k += 1) {
    rows[cursor[index[k]]] = picked[k];
    cursor[index[k]] += 1;
  }
  // 검증한 파일은 시각 차례라 대개 이미 정렬돼 있다. 뒤집힌 묶음만 다시 정렬한다
  for (let g = 0; g < ids.length; g += 1) {
    const slice = rows.subarray(starts[g], starts[g + 1]);
    if (slice.some((row, k) => k > 0 && columns.t_ms[row] < columns.t_ms[slice[k - 1]])) {
      slice.sort((a, b) => columns.t_ms[a] - columns.t_ms[b] || a - b);
    }
  }
  return { groups: ids, starts, rows };
}

const groupCache = new WeakMap<EventColumns, GroupedHoldTries>();
export function groupedHoldTries(columns: EventColumns): GroupedHoldTries {
  let found = groupCache.get(columns);
  if (found === undefined) {
    found = buildGroups(columns);
    groupCache.set(columns, found);
  }
  return found;
}
