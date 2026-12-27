// 도형을 옮기거나 돌리면 그 구역의 좌석과 라벨도 함께 움직인다(ADR-0608 결정 1). 순수 함수만 둔다(Konva 없이 node로 시험한다).
// 크기·반지름·각도 범위를 바꾸는 것은 모양 바꾸기라 좌석을 그대로 둔다. 끌기·화살표·숫자 칸이 모두 여기를 지난다.
import { arcProblem, bbox, moveShape, normRect, rectParams, rectPoints, type RectParams, withArc, withRect } from './shapes.ts';
import { command, type Command, facingAfter, type ShapeSel, updateStageCmd } from './store.ts';
import { sectionOf } from '../../../entities/seatmap/index.ts';
import type { Arc, EditorDoc, Pt, Section, Shape } from '../../../entities/seatmap/index.ts';

type Canvas = EditorDoc['canvas'];
type Sel = Exclude<ShapeSel, null>;

/** 돌리면 도형이나 좌석이 캔버스 안에 다 들지 못한다 */
export const TURN_OUTSIDE_TEXT = '돌리면 좌석이 캔버스 밖으로 나갑니다. 구역을 안쪽으로 옮긴 뒤 다시 돌려 주세요';

export interface ShapeEdit {
  /** 바꿀 것이 없으면 null */
  cmd: Command | null;
  /** 받지 않은 까닭(화면에 보인다) */
  refused?: string;
}

const NONE: ShapeEdit = { cmd: null };

/** 구역에서 함께 움직이는 점: 꼭짓점, arc 중심, 좌석, 라벨 */
function pointsOf(s: Section): Pt[] {
  const pts: Pt[] = [...s.shape.points];
  if (s.shape.arc) pts.push([s.shape.arc.cx, s.shape.arc.cy]);
  for (const x of s.seats) pts.push([x.x, x.y]);
  if (s.label?.x !== undefined && s.label.y !== undefined) pts.push([s.label.x, s.label.y]);
  return pts;
}

/** 구역의 좌석과 라벨만 at으로 옮긴다 */
function carried(s: Section, shape: Shape, at: (p: Pt) => Pt): Section {
  const label = s.label?.x !== undefined && s.label.y !== undefined ? at([s.label.x, s.label.y]) : undefined;
  return {
    ...s,
    shape,
    ...(label ? { label: { ...s.label, x: label[0], y: label[1] } } : {}),
    seats: s.seats.map((x) => {
      const [nx, ny] = at([x.x, x.y]);
      return { ...x, x: nx, y: ny };
    }),
  };
}

/** 모든 점이 캔버스 안에 드는 옮김 가운데 v에 가장 가까운 값. 그런 옮김이 없으면 undefined */
function nearestFit(v: number, min: number, max: number, size: number): number | undefined {
  const lo = Math.ceil(-min);
  const hi = Math.floor(size - max);
  return lo > hi ? undefined : Math.min(Math.max(Math.round(v), lo), hi);
}

/** 고른 도형을 옮긴다. 구역이면 좌석과 라벨도 같은 만큼이고, 하나라도 캔버스 밖으로 나가는 만큼은 모두 덜 옮긴다 */
export function moveBy(doc: EditorDoc, sel: Sel, dx: number, dy: number): ShapeEdit {
  if (sel.kind === 'stage') {
    const s = doc.stage[sel.index];
    if (!s) return NONE;
    const moved = moveShape(s, dx, dy, doc.canvas);
    return moved.points[0]![0] === s.points[0]![0] && moved.points[0]![1] === s.points[0]![1] ? NONE : { cmd: updateStageCmd(doc, sel.index, moved) };
  }
  const s = sectionOf(doc, sel.id);
  if (!s) return NONE;
  const b = bbox(pointsOf(s));
  const mx = nearestFit(dx, b.minX, b.maxX, doc.canvas.width) ?? 0;
  const my = nearestFit(dy, b.minY, b.maxY, doc.canvas.height) ?? 0;
  if (mx === 0 && my === 0) return NONE;
  const shape: Shape = { ...s.shape, points: s.shape.points.map(([x, y]) => [x + mx, y + my] as Pt), ...(s.shape.arc ? { arc: { ...s.shape.arc, cx: s.shape.arc.cx + mx, cy: s.shape.arc.cy + my } } : {}) };
  return { cmd: command(doc, '구역 옮기기', { sections: { [sel.id]: carried(s, shape, ([x, y]) => [x + mx, y + my]) } }) };
}

/** 사각형 from을 to 자리로 옮기고 돌리는 변환(가로·세로는 같다). 반올림하지 않은 값이다 */
export function rectMotion(from: RectParams, to: RectParams): (p: Pt) => Pt {
  const turn = ((to.rotation - from.rotation) * Math.PI) / 180;
  const c = Math.cos(turn);
  const s = Math.sin(turn);
  return ([x, y]) => [to.x + (x - from.x) * c - (y - from.y) * s, to.y + (x - from.x) * s + (y - from.y) * c];
}

function put(doc: EditorDoc, sel: Sel, shape: Shape): ShapeEdit {
  if (sel.kind === 'stage') return { cmd: updateStageCmd(doc, sel.index, shape) };
  const s = sectionOf(doc, sel.id);
  return s ? { cmd: command(doc, '구역 모양 바꾸기', { sections: { [sel.id]: { ...s, shape } } }) } : NONE;
}

const shapeOf = (doc: EditorDoc, sel: Sel): Shape | undefined => (sel.kind === 'stage' ? doc.stage[sel.index] : sectionOf(doc, sel.id)?.shape);

/**
 * 고른 사각형을 매개변수로 고친다. 가로·세로가 그대로면 옮기기나 돌리기라 좌석도 함께 가고, 달라지면 좌석은 그대로다.
 * 돌린 뒤 캔버스 밖으로 나가면 도형과 좌석을 같은 만큼 안으로 옮기고, 그래도 다 들지 않으면 받지 않는다
 */
export function setRectOf(doc: EditorDoc, sel: Sel, raw: RectParams): ShapeEdit {
  const cur = shapeOf(doc, sel);
  if (!cur) return NONE;
  const from = rectParams(cur.points);
  const to = normRect(raw);
  const same = (k: keyof RectParams) => to[k] === from[k];
  if (same('x') && same('y') && same('w') && same('h') && same('rotation')) return NONE;
  if (!same('w') || !same('h')) return put(doc, sel, withRect(cur, to, doc.canvas));
  if (same('rotation')) return moveBy(doc, sel, to.x - from.x, to.y - from.y);
  if (sel.kind === 'stage') return put(doc, sel, withRect(cur, to, doc.canvas));
  return turn(doc, sel.id, from, to, doc.canvas);
}

function turn(doc: EditorDoc, id: string, from: RectParams, to: RectParams, canvas: Canvas): ShapeEdit {
  const s = sectionOf(doc, id)!;
  const at = rectMotion(from, to);
  const corners = rectPoints(to);
  const rest = pointsOf({ ...s, shape: { ...s.shape, points: [] } }).map(at);
  const b = bbox([...corners, ...rest]);
  const dx = nearestFit(0, b.minX, b.maxX, canvas.width);
  const dy = nearestFit(0, b.minY, b.maxY, canvas.height);
  if (dx === undefined || dy === undefined) return { cmd: null, refused: TURN_OUTSIDE_TEXT };
  const shape: Shape = { ...s.shape, kind: 'RECT', points: corners.map(([x, y]) => [x + dx, y + dy] as Pt) };
  const place = (p: Pt): Pt => {
    const [x, y] = at(p);
    return [Math.round(x) + dx, Math.round(y) + dy];
  };
  const turned = facingAfter(s.fillRule, (deg) => deg + to.rotation - from.rotation);
  return { cmd: command(doc, '구역 돌리기', { sections: { [id]: { ...carried(s, shape, place), ...(turned ? { fillRule: turned } : {}) } } }) };
}

/** 고른 부채꼴·곡선 띠를 매개변수로 고친다. 중심만 바뀌면 옮기기라 좌석도 함께 가고, 반지름·각도가 바뀌면 좌석은 그대로다 */
export function setArcOf(doc: EditorDoc, sel: Sel, next: Arc): ShapeEdit {
  const cur = shapeOf(doc, sel);
  if (!cur || arcProblem(next)) return NONE;
  const a = cur.arc;
  if (a && a.innerRadius === next.innerRadius && a.outerRadius === next.outerRadius && a.startAngle === next.startAngle && a.endAngle === next.endAngle) return moveBy(doc, sel, next.cx - a.cx, next.cy - a.cy);
  return put(doc, sel, withArc(cur, next, doc.canvas));
}
