// F-04-17 좌석맵 replay 변형의 보기 계산(격자·카메라·구역 상자·흐림·몸짓). 정본: docs/features/forensic-replay.md §2.1 '좌석맵 replay 변형'·§2.3 끌기·누르기,
// 확대 값은 docs/frontend.md §5.2 '두 단계 그리기'. 공개 인터페이스는 계획 docs/review/plans/F-04-17.md §18.4다.
// 좌표는 모두 그림 좌표(그림 크기 880×520)이고, 화면 점 = 그림 점 × 배율 + 이동이다. DOM·React를 쓰지 않아 두 빌드가 함께 쓴다.
// 레이어([상태][경합][이탈]) 값은 정본 §3.4 '레이어 값'이다(F-04-17 3차-나).
import { applyEvent } from '../forensics/checkpoint.ts';
import { EVENT_KIND, RESULT, SEAT_STATE, type EventColumns } from '../forensics/events.ts';

const NO_SEAT = 0xffffffff;
const EPS = 1e-9;

/** 좌석 번호 격자. 좌석 k는 열 k mod columns, 행 ⌊k ÷ columns⌋에 놓인다 */
export interface SeatGrid {
  seatCount: number;
  columns: number;
  rows: number;
  cell: number;
  originX: number;
  originY: number;
  width: number;
  height: number;
}

/**
 * 전체 보기에서 격자가 그림에 맞는다. 1.6은 그림이 가로로 넓어 열을 조금 더 두는 비율이다.
 * 시작은 내리지 않아 배율 1의 카메라가 정확히 {1, 0, 0}이다.
 */
export function seatGrid(seatCount: number, width: number, height: number): SeatGrid {
  const columns = Math.max(1, Math.ceil(Math.sqrt(seatCount * 1.6)));
  const rows = Math.max(1, Math.ceil(seatCount / columns));
  const cell = Math.max(1, Math.min(Math.floor(width / columns), Math.floor(height / rows)));
  return {
    seatCount,
    columns,
    rows,
    cell,
    originX: (width - columns * cell) / 2,
    originY: (height - rows * cell) / 2,
    width,
    height,
  };
}

/** {1, 0, 0}이 [전체 보기]다 */
export interface SeatCamera {
  scale: number;
  tx: number;
  ty: number;
}
export const FIT_CAMERA: SeatCamera = Object.freeze({ scale: 1, tx: 0, ty: 0 });
/** [+]·[−] 한 번(docs/frontend.md §5.2의 1.5배) */
export const ZOOM_STEP = 1.5;
/** 가장 크게 확대한 칸(docs/frontend.md §5.2의 좌석 64px) */
export const MAX_CELL_PX = 64;
/** 화살표 한 번은 보이는 폭·높이의 10%(정본 §2.1 [가정]) */
export const PAN_STEP_RATIO = 0.1;

/** 칸이 MAX_CELL_PX가 될 때의 배율. 작은 격자도 최소 1배(전체 보기)는 된다 */
export function maxScale(grid: SeatGrid): number {
  return Math.max(1, MAX_CELL_PX / grid.cell);
}

/** 한 축의 이동을 묶는다: 키운 격자가 그림보다 작거나 같으면 가운데, 크면 격자 밖 빈 곳이 보이지 않게 자른다 */
function boundAxis(scale: number, shift: number, origin: number, length: number, view: number): number {
  if (length * scale <= view) return (view - length * scale) / 2 - origin * scale;
  return Math.min(-origin * scale, Math.max(view - (origin + length) * scale, shift));
}

function bound(grid: SeatGrid, camera: SeatCamera): SeatCamera {
  return {
    scale: camera.scale,
    tx: boundAxis(camera.scale, camera.tx, grid.originX, grid.columns * grid.cell, grid.width),
    ty: boundAxis(camera.scale, camera.ty, grid.originY, grid.rows * grid.cell, grid.height),
  };
}

/** 배율을 [1, 가장 큰 배율]로 자르고 기준점 아래 그림 점을 기준점에 그대로 둔 뒤 묶는다 */
export function zoomCamera(camera: SeatCamera, factor: number, anchorX: number, anchorY: number, grid: SeatGrid): SeatCamera {
  const scale = Math.min(maxScale(grid), Math.max(1, camera.scale * factor));
  const worldX = (anchorX - camera.tx) / camera.scale;
  const worldY = (anchorY - camera.ty) / camera.scale;
  return bound(grid, { scale, tx: anchorX - worldX * scale, ty: anchorY - worldY * scale });
}

/** 카메라를 (dx, dy)만큼 옮긴다. 격자 밖 빈 곳이 보이지 않게 묶는다 */
export function panCamera(camera: SeatCamera, dx: number, dy: number, grid: SeatGrid): SeatCamera {
  return bound(grid, { scale: camera.scale, tx: camera.tx + dx, ty: camera.ty + dy });
}

/** 화면 점 (x, y) 아래 그림 점을 그림 가운데로 옮긴다 */
export function centerCamera(camera: SeatCamera, x: number, y: number, grid: SeatGrid): SeatCamera {
  return panCamera(camera, grid.width / 2 - x, grid.height / 2 - y, grid);
}

/** [전체 보기]·[축소](atFit)와 [확대](atMax) 단추를 막을지 판정한다. 부동소수 오차로 경계에서 흔들리지 않게 EPS를 둔다 */
export function cameraLimits(camera: SeatCamera, grid: SeatGrid): { atFit: boolean; atMax: boolean } {
  return { atFit: camera.scale <= 1 + EPS, atMax: camera.scale >= maxScale(grid) - EPS };
}

/** 휠 한 번의 배율(소비자 웹 좌석 화면과 같은 식). 줄 단위(deltaMode 1)는 한 줄 16px */
const WHEEL_LINE_PX = 16;
const WHEEL_RATE = 0.002;
/** 휠 한 번의 배율. 한 번에 너무 많이 키우거나 줄이지 않게 0.5~2배로 자른다 */
export function wheelFactor(deltaY: number, deltaMode: number): number {
  const px = deltaMode === 1 ? deltaY * WHEEL_LINE_PX : deltaY;
  return Math.min(2, Math.max(0.5, Math.exp(-WHEEL_RATE * px)));
}

export interface SeatBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** 칸 가운데가 [시작, 끝) 안인 칸 번호들(한 축) */
function cellsWithin(from: number, to: number, origin: number, cell: number, count: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < count; i += 1) {
    const center = origin + (i + 0.5) * cell;
    if (from <= center && center < to) out.push(i);
  }
  return out;
}

/** 칸 가운데가 상자(화면 좌표, 반열린) 안인 좌석들을 오름차순으로 낸다 */
export function seatsInBox(grid: SeatGrid, camera: SeatCamera, box: SeatBox): number[] {
  const x0 = (Math.min(box.x0, box.x1) - camera.tx) / camera.scale;
  const x1 = (Math.max(box.x0, box.x1) - camera.tx) / camera.scale;
  const y0 = (Math.min(box.y0, box.y1) - camera.ty) / camera.scale;
  const y1 = (Math.max(box.y0, box.y1) - camera.ty) / camera.scale;
  const columns = cellsWithin(x0, x1, grid.originX, grid.cell, grid.columns);
  const rows = cellsWithin(y0, y1, grid.originY, grid.cell, grid.rows);
  const out: number[] = [];
  for (const row of rows) {
    for (const column of columns) {
      const seat = row * grid.columns + column;
      if (seat < grid.seatCount) out.push(seat);
    }
  }
  return out;
}

/** 좌석마다 버리지 않은 첫 사건의 구역. 사건이 없으면 −1(정본 §2.1 '좌석맵 replay 변형'의 그리기) */
export function seatSections(columns: EventColumns, keep: Uint8Array, seatCount: number): Int32Array {
  const out = new Int32Array(seatCount).fill(-1);
  for (let i = 0; i < columns.t_ms.length; i += 1) {
    const seat = columns.seat[i];
    if (keep[i] !== 1 || seat === NO_SEAT || seat >= seatCount || out[seat] !== -1) continue;
    out[seat] = columns.section[i];
  }
  return out;
}

/** 상자 안 좌석들의 구역(오름차순·겹침 없음). 구역 있는 좌석이 없으면 null이고, 화면은 조건을 바꾸지 않는다 */
export function sectionsInBox(grid: SeatGrid, camera: SeatCamera, box: SeatBox, sections: Int32Array): number[] | null {
  const found = new Set<number>();
  for (const seat of seatsInBox(grid, camera, box)) {
    if (sections[seat] >= 0) found.add(sections[seat]);
  }
  return found.size === 0 ? null : [...found].sort((a, b) => a - b);
}

/** 구역 조건 밖 좌석(구역 없는 좌석 포함)이 1이다. 조건이 없으면 모두 0, 빈 배열이면 모두 1 */
export function dimmedSeats(sections: Int32Array, condition: readonly number[] | undefined): Uint8Array {
  const out = new Uint8Array(sections.length);
  if (condition === undefined) return out;
  const inside = new Set(condition);
  for (let seat = 0; seat < sections.length; seat += 1) {
    if (!inside.has(sections[seat])) out[seat] = 1;
  }
  return out;
}

export type SeatGestureMode = 'box' | 'pan';
export interface SeatGestureInput {
  type: 'down' | 'move' | 'up' | 'cancel';
  id: number;
  x: number;
  y: number;
}
export type SeatGestureCommand =
  | { type: 'preview'; box: SeatBox | null }
  | { type: 'box'; box: SeatBox }
  | { type: 'press'; x: number; y: number }
  | { type: 'pan'; dx: number; dy: number }
  | { type: 'zoom'; factor: number; x: number; y: number };
export interface SeatGestureState {
  pointers: ReadonlyMap<number, { x: number; y: number }>;
  start: { x: number; y: number } | null;
  moved: boolean;
  pinch: boolean;
}
export const IDLE_GESTURE: SeatGestureState = Object.freeze({
  pointers: new Map<number, { x: number; y: number }>(),
  start: null,
  moved: false,
  pinch: false,
});

/** 누르기와 끌기를 가르는 움직임(정본 §2.3 타임라인 누르기와 같은 4px). 두 축 모두 이 값 이하면 누르기다 */
const PRESS_SLOP_PX = 4;

type GestureResult = { state: SeatGestureState; commands: SeatGestureCommand[] };

function midpoint(points: { x: number; y: number }[]): { x: number; y: number } {
  return { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 };
}

function distance(points: { x: number; y: number }[]): number {
  return Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
}

/** 포인터를 지운다. 남은 포인터가 없으면 다음 몸짓은 처음부터다 */
function release(state: SeatGestureState, id: number): SeatGestureState {
  const pointers = new Map(state.pointers);
  pointers.delete(id);
  return pointers.size === 0 ? IDLE_GESTURE : { ...state, pointers };
}

function pinchMove(state: SeatGestureState, input: SeatGestureInput): GestureResult {
  const before = [...state.pointers.values()];
  const pointers = new Map(state.pointers);
  pointers.set(input.id, { x: input.x, y: input.y });
  const next = { ...state, pointers };
  if (before.length !== 2) return { state: next, commands: [] };
  const after = [...pointers.values()];
  const from = midpoint(before);
  const to = midpoint(after);
  const commands: SeatGestureCommand[] = [{ type: 'pan', dx: to.x - from.x, dy: to.y - from.y }];
  const spanBefore = distance(before);
  if (spanBefore > 0) commands.push({ type: 'zoom', factor: distance(after) / spanBefore, x: to.x, y: to.y });
  return { state: next, commands };
}

function singleMove(state: SeatGestureState, input: SeatGestureInput, mode: SeatGestureMode): GestureResult {
  const start = state.start ?? { x: input.x, y: input.y };
  const previous = state.pointers.get(input.id) ?? start;
  const pointers = new Map(state.pointers);
  pointers.set(input.id, { x: input.x, y: input.y });
  const crossed = Math.abs(input.x - start.x) > PRESS_SLOP_PX || Math.abs(input.y - start.y) > PRESS_SLOP_PX;
  if (!state.moved && !crossed) return { state: { ...state, pointers }, commands: [] };
  const next = { ...state, pointers, moved: true };
  if (mode === 'box') return { state: next, commands: [{ type: 'preview', box: { x0: start.x, y0: start.y, x1: input.x, y1: input.y } }] };
  // 넘은 첫 움직임은 시작과의 차, 그 뒤는 앞 점과의 차다
  const from = state.moved ? previous : start;
  return { state: next, commands: [{ type: 'pan', dx: input.x - from.x, dy: input.y - from.y }] };
}

/** 포인터 입력 하나를 좌석맵 명령으로 바꾼다. 받은 상태는 바꾸지 않는다(계획 §18.4 몸짓) */
export function seatGesture(state: SeatGestureState, input: SeatGestureInput, mode: SeatGestureMode): GestureResult {
  const known = state.pointers.has(input.id);
  if (input.type === 'down') {
    if (known || state.pointers.size >= 2) return { state, commands: [] };
    const pointers = new Map(state.pointers);
    pointers.set(input.id, { x: input.x, y: input.y });
    if (state.pointers.size === 0) return { state: { pointers, start: { x: input.x, y: input.y }, moved: false, pinch: false }, commands: [] };
    // 둘째 포인터가 닿으면 핀치다. 그리던 상자는 취소한다
    const drawing = !state.pinch && state.moved && mode === 'box';
    return { state: { ...state, pointers, pinch: true }, commands: drawing ? [{ type: 'preview', box: null }] : [] };
  }
  if (!known) return { state, commands: [] };
  if (input.type === 'move') return state.pinch ? pinchMove(state, input) : singleMove(state, input, mode);
  if (input.type === 'cancel') {
    const drawing = !state.pinch && state.moved && mode === 'box';
    return { state: release(state, input.id), commands: drawing ? [{ type: 'preview', box: null }] : [] };
  }
  // up: 핀치였던 몸짓은 상자·누르기를 내지 않는다
  const next = release(state, input.id);
  if (state.pinch || state.start === null) return { state: next, commands: [] };
  if (!state.moved) return { state: next, commands: [{ type: 'press', x: state.start.x, y: state.start.y }] };
  if (mode === 'box') return { state: next, commands: [{ type: 'box', box: { x0: state.start.x, y0: state.start.y, x1: input.x, y1: input.y } }] };
  return { state: next, commands: [] };
}

// ─── 레이어(정본 §3.4 '레이어 값'). 레이어 값은 교차 필터·구간·후보 고르기와 상관없이 버리지 않은 사건 전체(keep)로 센다 ───

export type SeatLayer = 'state' | 'conflict' | 'abandon';
export type LayerBucket = 0 | 1 | 2 | 3;

/** 경합 표시의 앞뒤 폭(정본 §3.4 [가정], 양 끝 포함) */
const CONTENTION_WINDOW_MS = 1_000;

/** 좌석이 있고 버리지 않은 행 가운데 결과가 CONFLICT인 HOLD_TRY인가 */
function isConflictTry(columns: EventColumns, keep: Uint8Array, index: number, seatCount: number): boolean {
  const seat = columns.seat[index];
  return (
    keep[index] === 1 &&
    columns.kind[index] === EVENT_KIND.HOLD_TRY &&
    columns.result[index] === RESULT.CONFLICT &&
    seat !== NO_SEAT &&
    seat < seatCount
  );
}

/** 시각이 target 이상인 첫 행(사건 시각은 비내림차순이다) */
function firstAtOrAfter(times: Int32Array, target: number): number {
  let low = 0;
  let high = times.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (times[mid] < target) low = mid + 1;
    else high = mid;
  }
  return low;
}

/** 재생 시각 앞뒤 1초(양 끝 포함) 안에 경합이 난 좌석이 1이다. 시각으로 찾은 뒤 그 2초 행만 본다 */
export function contentionMarks(columns: EventColumns, keep: Uint8Array, seatCount: number, playheadMs: number): Uint8Array {
  const out = new Uint8Array(seatCount);
  const until = playheadMs + CONTENTION_WINDOW_MS;
  const times = columns.t_ms;
  for (let i = firstAtOrAfter(times, playheadMs - CONTENTION_WINDOW_MS); i < times.length && times[i] <= until; i += 1) {
    if (isConflictTry(columns, keep, i, seatCount)) out[columns.seat[i]] = 1;
  }
  return out;
}

/** [경합]: 재생 시각까지(그 시각 포함) 좌석마다 결과가 CONFLICT인 HOLD_TRY 수 */
export function conflictCounts(columns: EventColumns, keep: Uint8Array, seatCount: number, playheadMs: number): Uint32Array {
  const out = new Uint32Array(seatCount);
  const times = columns.t_ms;
  for (let i = 0; i < times.length && times[i] <= playheadMs; i += 1) {
    if (isConflictTry(columns, keep, i, seatCount)) out[columns.seat[i]] += 1;
  }
  return out;
}

/**
 * [이탈]: 재생 시각까지 체크포인트와 같은 좌석 상태 바꾸기를 처음부터 적용해 빈 좌석 → 홀드(홀드 수)와 결제 중 → 판매(판매 수)를 센다.
 * 재생 시각에 홀드·결제 중인 좌석은 그 홀드가 끝나지 않아 1을 뺀다. 비율 = max(0, 끝난 홀드 − 판매) ÷ 끝난 홀드이고, 끝난 홀드가 없으면 NaN이다
 */
export function abandonRatios(columns: EventColumns, keep: Uint8Array, seatCount: number, playheadMs: number): Float64Array {
  const state = new Uint8Array(seatCount);
  const holds = new Uint32Array(seatCount);
  const sales = new Uint32Array(seatCount);
  const times = columns.t_ms;
  for (let i = 0; i < times.length && times[i] <= playheadMs; i += 1) {
    const seat = columns.seat[i];
    if (keep[i] !== 1 || seat === NO_SEAT || seat >= seatCount) continue;
    const before = state[seat];
    applyEvent(state, columns, i);
    const after = state[seat];
    if (before === SEAT_STATE.EMPTY && after === SEAT_STATE.HELD) holds[seat] += 1;
    else if (before === SEAT_STATE.PAYING && after === SEAT_STATE.SOLD) sales[seat] += 1;
  }
  const out = new Float64Array(seatCount);
  for (let seat = 0; seat < seatCount; seat += 1) {
    const holdOpen = state[seat] === SEAT_STATE.HELD || state[seat] === SEAT_STATE.PAYING;
    const ended = holds[seat] - (holdOpen ? 1 : 0);
    out[seat] = ended <= 0 ? Number.NaN : Math.max(0, ended - sales[seat]) / ended;
  }
  return out;
}

/** [경합] 단계: 없음(0회)·1회·2~3회·4회 이상(정본 §3.4 [가정]) */
const CONFLICT_ONCE = 1;
const CONFLICT_FEW_MAX = 3;
export function conflictBucket(count: number): LayerBucket {
  if (count < CONFLICT_ONCE) return 0;
  if (count === CONFLICT_ONCE) return 1;
  if (count <= CONFLICT_FEW_MAX) return 2;
  return 3;
}

/** [이탈] 단계: 값 없음·50% 미만·50% 이상 90% 미만·90% 이상(정본 §3.4 [가정], d5 §7.17 판매 비율 구역 면 색과 같은 경계) */
const ABANDON_MID = 0.5;
const ABANDON_HIGH = 0.9;
export function abandonBucket(ratio: number): LayerBucket {
  if (Number.isNaN(ratio)) return 0;
  if (ratio < ABANDON_MID) return 1;
  if (ratio < ABANDON_HIGH) return 2;
  return 3;
}

/** 범례·표의 단계 이름(정본 §3.4 '레이어 값') */
const LAYER_LABELS: Record<'conflict' | 'abandon', readonly [string, string, string, string]> = {
  conflict: ['경합 없음', '경합 1회', '경합 2~3회', '경합 4회 이상'],
  abandon: ['끝난 홀드 없음', '이탈 50% 미만', '이탈 50% 이상 90% 미만', '이탈 90% 이상'],
};

/** 좌석마다 그 레이어의 단계(그리기에 쓴다) */
export function layerBuckets(layer: 'conflict' | 'abandon', values: Uint32Array | Float64Array): Uint8Array {
  const bucketOf = layer === 'conflict' ? conflictBucket : abandonBucket;
  const out = new Uint8Array(values.length);
  for (let seat = 0; seat < values.length; seat += 1) out[seat] = bucketOf(values[seat]);
  return out;
}

/** 단계 0~3 차례로 이름과 좌석 수(범례·표로 보기) */
export function layerRows(
  layer: 'conflict' | 'abandon',
  values: Uint32Array | Float64Array,
): { bucket: LayerBucket; label: string; count: number }[] {
  const counts = [0, 0, 0, 0];
  for (const bucket of layerBuckets(layer, values)) counts[bucket] += 1;
  return LAYER_LABELS[layer].map((label, bucket) => ({ bucket: bucket as LayerBucket, label, count: counts[bucket] }));
}
