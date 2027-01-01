// 행 단위 편집(ADR-0608 결정 3): 휘기, 좌석 간격, 좌석 수, 이름, 번호, 행 더하기. 순수 함수이고 저장소 명령이 부른다.
// 행 값은 따로 저장하지 않는다. 좌석의 좌표가 정본이고, 고칠 때마다 그 행의 좌석에서 휜 정도를 읽는다.
// 좌석마다 '행 곡선 위의 자리(along)'와 '곡선에서 벗어난 만큼(off)'으로 나눠 두고 곡선만 바꾸므로,
// 손으로 옮긴 차이와 빼낸 자리(기둥·통로)가 남는다. 옛 배치와 가져온 파일도 그대로 고칠 수 있다.
import { FILL_DEFAULTS, frameOf } from './fill.ts';
import { type EditorDoc, type Pt, type Seat, type Section, sectionOf } from '../../../entities/seatmap/index.ts';
import type { SectionChanges } from './refine.ts';

export interface RowRef {
  sectionId: string;
  row: string;
}

/** 행 하나의 곡선: 꼭대기(가운데) 점과 방향. bend가 양수면 양 끝이 toStage 쪽으로 휜다 */
interface RowCurve {
  apex: Pt;
  /** 번호가 커지는 쪽 단위 방향 */
  side: Pt;
  /** 행에 수직이고 무대 쪽인 단위 방향 */
  toStage: Pt;
  /** 곡률(1/cm). 0이면 직선이다 */
  bend: number;
}

interface RowSeat {
  seat: Seat;
  along: number;
  off: number;
}

export interface RowShape {
  curve: RowCurve;
  /** 번호 차례 */
  seats: RowSeat[];
}

export type RowResult = { ok: true; changes: SectionChanges } | { ok: false; reason: string };

/** 이보다 덜 휜 것은 반올림 탓으로 보고 직선으로 읽는다(cm) */
const STRAIGHT_RISE_CM = 2;
/** 보통 간격의 이 배를 넘으면 통로나 빈자리로 본다(서버의 연석 판정과 같은 값) */
const GAP_RATIO = 1.5;
/** 반원보다 더 휘지 않는다 */
const MAX_TURN = Math.PI;
/** 새 행의 좌석이 있던 좌석과 이만큼(좌석 간격의 비율)보다 가까우면 자리가 없는 것으로 본다 */
const CLASH_RATIO = 0.8;
export const ROW_SEATS_MAX = 500;
/** 이보다 적으면 휜 정도를 좌석에서 다시 읽을 수 없다 */
const BENDABLE_SEATS = 3;

const dot = (a: Pt, b: Pt) => a[0] * b[0] + a[1] * b[1];
const minus = (a: Pt, b: Pt): Pt => [a[0] - b[0], a[1] - b[1]];
const middle = (values: readonly number[]): number => [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) / 2)]!;

const seatsOfRow = (section: Section, row: string): Seat[] => section.seats.filter((x) => x.row === row).sort((a, b) => a.number - b.number);

/** 현 위의 자리 x(가운데가 0)와 높이 y를 지나는 원의 솟은 높이. 현의 양 끝을 지난다 */
function riseThrough(x: number, y: number, half: number): number {
  if (y === 0) return 0;
  const center = (x * x + y * y - half * half) / (2 * y);
  return center + Math.sign(y) * Math.hypot(half, center);
}

/** 좌석에서 행의 곡선을 읽는다. 좌석이 하나면 옆 방향은 무대를 보고 오른쪽이다 */
export function rowShapeOf(doc: EditorDoc, { sectionId, row }: RowRef): RowShape | undefined {
  const section = sectionOf(doc, sectionId);
  const seats = section ? seatsOfRow(section, row) : [];
  const [first] = seats;
  if (!section || !first) return undefined;
  const frame = frameOf(section.shape.points, doc.stage, doc.canvas, section.fillRule);
  const last = seats.at(-1)!;
  const chord = Math.hypot(last.x - first.x, last.y - first.y);
  const side: Pt = chord > 0 ? [(last.x - first.x) / chord, (last.y - first.y) / chord] : frame.r;
  const normal: Pt = [-side[1], side[0]];
  const toStage: Pt = dot(normal, frame.d) >= 0 ? normal : [-normal[0], -normal[1]];
  const center: Pt = [(first.x + last.x) / 2, (first.y + last.y) / 2];
  const half = chord / 2;
  // 양 끝에 가까운 좌석은 높이가 작아 반올림에 흔들린다. 가운데 절반만 보고, 거기에 좌석이 없으면(가운데 통로) 끝을 뺀 모두를 본다
  const inner = seats.slice(1, -1).map((x) => minus([x.x, x.y], center));
  const central = inner.filter((p) => Math.abs(dot(p, side)) < half / 2);
  const rises = (central.length > 0 ? central : inner).map((p) => riseThrough(dot(p, side), dot(p, toStage), half));
  const rise = rises.length > 0 ? middle(rises) : 0;
  const isStraight = Math.abs(rise) < STRAIGHT_RISE_CM;
  // 가운데가 무대에서 먼 쪽으로 솟으면(rise < 0) 양 끝이 무대 쪽으로 휜 것이다
  const bend = isStraight ? 0 : (-2 * rise) / (half * half + rise * rise);
  const curve: RowCurve = { side, toStage, bend, apex: isStraight ? center : [center[0] + toStage[0] * rise, center[1] + toStage[1] * rise] };
  return { curve, seats: seats.map((seat) => ({ seat, ...placeOn(curve, [seat.x, seat.y]) })) };
}

function placeOn({ apex, side, toStage, bend }: RowCurve, p: Pt): { along: number; off: number } {
  const from = minus(p, apex);
  const [x, y] = [dot(from, side), dot(from, toStage)];
  if (bend === 0) return { along: x, off: y };
  const radius = 1 / bend;
  const angle = Math.atan2(x * Math.sign(bend), (radius - y) * Math.sign(bend));
  return { along: angle * radius, off: radius - Math.sign(bend) * Math.hypot(x, radius - y) };
}

function pointOn({ apex, side, toStage, bend }: RowCurve, along: number, off: number): Pt {
  const radius = 1 / bend;
  const [x, y] = bend === 0 ? [along, off] : [(radius - off) * Math.sin(along * bend), radius - (radius - off) * Math.cos(along * bend)];
  return [apex[0] + side[0] * x + toStage[0] * y, apex[1] + side[1] * x + toStage[1] * y];
}

/** 양 끝 좌석 사이의 길이(행을 따라) */
const lengthOf = ({ seats }: RowShape): number => seats.at(-1)!.along - seats[0]!.along;

/** 휜 깊이(cm): 행의 가운데와 양 끝을 잇는 선 사이. 양수면 양 끝이 무대 쪽으로 온다 */
export function rowDepth(shape: RowShape): number {
  const { bend } = shape.curve;
  return bend === 0 ? 0 : (1 - Math.cos((bend * lengthOf(shape)) / 2)) / bend;
}

/** 좌석 사이의 보통 간격(cm). 통로나 빈자리가 많아도 그 폭이 기준이 되지 않게 아래쪽 4분의 1 값을 쓴다 */
export function rowSpacing({ seats }: RowShape): number | undefined {
  const gaps = seats.slice(1).map((x, i) => (x.along - seats[i]!.along) / Math.max(1, x.seat.number - seats[i]!.seat.number)).filter((g) => g > 0).sort((a, b) => a - b);
  return gaps[Math.floor((gaps.length - 1) / 4)];
}

/** 깊이 depth가 되는 곡률. 길이는 그대로라 좌석 간격이 바뀌지 않는다. 반원보다 깊으면 undefined */
function bendFor(length: number, depth: number): number | undefined {
  if (depth === 0) return 0;
  const target = Math.abs(depth);
  if (length <= 0 || target > length / MAX_TURN) return undefined;
  let [low, high] = [0, MAX_TURN / length];
  for (let i = 0; i < 60; i++) {
    const bend = (low + high) / 2;
    if ((1 - Math.cos((bend * length) / 2)) / bend < target) low = bend;
    else high = bend;
  }
  return Math.sign(depth) * high;
}

/** 그 행의 좌석을 새 좌석들로 바꾼다(구역 안 차례는 그 행의 첫 자리에 모은다). 캔버스 밖이면 거절한다 */
function withRow(doc: EditorDoc, { sectionId, row }: RowRef, seats: readonly Seat[]): RowResult {
  const { width, height } = doc.canvas;
  if (seats.some((x) => x.x < 0 || x.y < 0 || x.x > width || x.y > height)) return { ok: false, reason: '캔버스 밖으로 나가는 좌석이 있어 바꾸지 않았습니다' };
  const section = sectionOf(doc, sectionId)!;
  const at = section.seats.findIndex((x) => x.row === row);
  const others = section.seats.filter((x) => x.row !== row);
  const before = section.seats.slice(0, at).filter((x) => x.row !== row).length;
  return { ok: true, changes: { [sectionId]: { ...section, seats: [...others.slice(0, before), ...seats, ...others.slice(before)] } } };
}

const GONE: RowResult = { ok: false, reason: '그 행을 찾을 수 없습니다' };
const moved = (seat: Seat, [x, y]: Pt): Seat => ({ ...seat, x: Math.round(x), y: Math.round(y) });

export function bendRow(doc: EditorDoc, ref: RowRef, depth: number): RowResult {
  const shape = rowShapeOf(doc, ref);
  if (!shape) return GONE;
  if (shape.seats.length < BENDABLE_SEATS) return { ok: false, reason: `좌석이 ${BENDABLE_SEATS}석 이상인 행만 휠 수 있습니다` };
  const bend = bendFor(lengthOf(shape), depth);
  if (bend === undefined) return { ok: false, reason: `이 행은 ${Math.floor(lengthOf(shape) / MAX_TURN)}cm보다 깊게 휠 수 없습니다` };
  const curve = { ...shape.curve, bend };
  return withRow(doc, ref, shape.seats.map(({ seat, along, off }) => moved(seat, pointOn(curve, along, off))));
}

/** 좌석 사이를 spacing으로. 통로 폭은 그대로 두고, 번호가 빈 자리는 그만큼 비워 둔다. 행의 가운데는 제자리다 */
export function spaceRow(doc: EditorDoc, ref: RowRef, spacing: number): RowResult {
  const shape = rowShapeOf(doc, ref);
  if (!shape) return GONE;
  const usual = rowSpacing(shape);
  if (usual === undefined) return { ok: false, reason: '좌석이 둘 이상인 행만 간격을 바꿀 수 있습니다' };
  if (!(spacing > 0)) return { ok: false, reason: '좌석 간격은 1cm 이상입니다' };
  const places: number[] = [0];
  shape.seats.slice(1).forEach((x, i) => {
    const previous = shape.seats[i]!;
    const steps = Math.max(1, x.seat.number - previous.seat.number);
    places.push(places[i]! + (x.along - previous.along) + steps * (spacing - usual));
  });
  const shift = (shape.seats[0]!.along + shape.seats.at(-1)!.along - places.at(-1)!) / 2;
  return withRow(doc, ref, shape.seats.map(({ seat, off }, i) => moved(seat, pointOn(shape.curve, places[i]! + shift, off))));
}

/** 번호가 큰 쪽 끝에서 좌석을 더하거나 뺀다. 더한 좌석은 끝 좌석의 등급과 게이트를 따른다 */
export function resizeRow(doc: EditorDoc, ref: RowRef, count: number, newId: () => string): RowResult {
  const shape = rowShapeOf(doc, ref);
  if (!shape) return GONE;
  if (!Number.isInteger(count) || count < 1 || count > ROW_SEATS_MAX) return { ok: false, reason: `한 행의 좌석은 1~${ROW_SEATS_MAX}석입니다` };
  const kept = shape.seats.slice(0, count).map((x) => x.seat);
  const last = shape.seats.at(-1)!;
  const spacing = rowSpacing(shape) ?? sectionOf(doc, ref.sectionId)?.fillRule?.seatSpacingCm ?? FILL_DEFAULTS.seatSpacingCm;
  const { wheelchair: _wheelchair, unavailable: _unavailable, restrictedView: _restrictedView, ...template } = last.seat;
  const added = Array.from({ length: Math.max(0, count - shape.seats.length) }, (_, i) =>
    moved({ ...template, seatId: newId(), number: last.seat.number + i + 1 }, pointOn(shape.curve, last.along + spacing * (i + 1), 0)),
  );
  return withRow(doc, ref, [...kept, ...added]);
}

export function renameRow(doc: EditorDoc, ref: RowRef, name: string): RowResult {
  const section = sectionOf(doc, ref.sectionId);
  const next = name.trim();
  if (!section) return GONE;
  if (next === '') return { ok: false, reason: '행 이름을 넣어 주세요' };
  if (next !== ref.row && section.seats.some((x) => x.row === next)) return { ok: false, reason: `이 구역에 '${next}'열이 이미 있습니다` };
  return { ok: true, changes: { [ref.sectionId]: { ...section, seats: section.seats.map((x) => (x.row === ref.row ? { ...x, row: next } : x)) } } };
}

/** 지금 차례대로 first부터 번호를 매긴다. isReversed면 반대쪽 끝부터 매긴다 */
export function numberRow(doc: EditorDoc, ref: RowRef, first: number, isReversed: boolean): RowResult {
  const shape = rowShapeOf(doc, ref);
  if (!shape) return GONE;
  if (!Number.isInteger(first) || first < 1) return { ok: false, reason: '첫 번호는 1 이상입니다' };
  const order = shape.seats.map((x) => x.seat);
  if (isReversed) order.reverse();
  return withRow(doc, ref, order.map((seat, i) => ({ ...seat, number: first + i })));
}

/** 쓰지 않은 이름: 숫자 행이면 가장 큰 수 다음, 아니면 '이름+'에 수를 붙인다 */
function newRowName(section: Section, base: string): string {
  const used = new Set(section.seats.map((x) => x.row));
  const numbers = [...used].map(Number);
  if (numbers.every(Number.isInteger)) return String(Math.max(...numbers) + 1);
  for (let n = 2; ; n++) if (!used.has(`${base}-${n}`)) return `${base}-${n}`;
}

/** 이웃한 행까지의 보통 거리. 행이 하나뿐이면 채우기 규칙의 행 간격이다 */
function rowDistance(doc: EditorDoc, section: Section, { curve }: RowShape): number {
  const rows = [...new Set(section.seats.map((x) => x.row))].flatMap((row) => rowShapeOf(doc, { sectionId: section.sectionId, row }) ?? []);
  const places = rows.map((r) => placeOn(curve, r.curve.apex).off).sort((a, b) => a - b);
  const gaps = places.slice(1).map((x, i) => x - places[i]!).filter((g) => g > 1);
  return gaps.length > 0 ? middle(gaps) : (section.fillRule?.rowSpacingCm ?? FILL_DEFAULTS.rowSpacingCm);
}

/** 고른 행과 나란한 새 행을 무대 쪽('front')이나 반대쪽('back')에 더한다. 그 자리에 좌석이 있으면 거절한다 */
export function addRow(doc: EditorDoc, ref: RowRef, where: 'front' | 'back', newId: () => string): RowResult & { row?: string } {
  const shape = rowShapeOf(doc, ref);
  const section = sectionOf(doc, ref.sectionId);
  if (!shape || !section) return GONE;
  const distance = rowDistance(doc, section, shape) * (where === 'front' ? 1 : -1);
  const row = newRowName(section, ref.row);
  const seats = shape.seats.map(({ seat, along, off }) => moved({ ...seat, seatId: newId(), row }, pointOn(shape.curve, along, off + distance)));
  const near = (rowSpacing(shape) ?? FILL_DEFAULTS.seatSpacingCm) * CLASH_RATIO;
  if (seats.some((x) => section.seats.some((y) => Math.hypot(x.x - y.x, x.y - y.y) < near))) return { ok: false, reason: '그 자리에 다른 행이 있어 더하지 않았습니다' };
  const { width, height } = doc.canvas;
  if (seats.some((x) => x.x < 0 || x.y < 0 || x.x > width || x.y > height)) return { ok: false, reason: '캔버스 밖으로 나가 행을 더하지 않았습니다' };
  const last = section.seats.findLastIndex((x) => x.row === ref.row);
  return { ok: true, row, changes: { [ref.sectionId]: { ...section, seats: [...section.seats.slice(0, last + 1), ...seats, ...section.seats.slice(last + 1)] } } };
}

/** 고른 좌석이 행을 통째로 고른 것이면 그 행들. 일부만 고른 행이 있으면 빈 목록이다 */
export function wholeRowsOf(doc: EditorDoc, picked: ReadonlySet<string>): RowRef[] {
  const rows: RowRef[] = [];
  for (const sectionId of doc.order) {
    const { seats } = doc.sections[sectionId]!;
    const names = new Set(seats.filter((x) => picked.has(x.seatId)).map((x) => x.row));
    if (names.size === 0) continue;
    if (seats.some((x) => names.has(x.row) && !picked.has(x.seatId))) return [];
    for (const row of names) rows.push({ sectionId, row });
  }
  return rows;
}

/** 여러 행을 같은 방법으로 고친다. 하나라도 받지 않으면 아무것도 바꾸지 않는다 */
export function editRows(doc: EditorDoc, rows: readonly RowRef[], edit: (doc: EditorDoc, ref: RowRef) => RowResult): RowResult {
  let next = doc;
  const changes: SectionChanges = {};
  for (const ref of rows) {
    const result = edit(next, ref);
    if (!result.ok) return result;
    Object.assign(changes, result.changes);
    next = { ...next, sections: { ...next.sections, ...result.changes } };
  }
  return { ok: true, changes };
}
