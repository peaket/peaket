// CMP-051 좌석맵 편집 캔버스(ADR-0264 결정 3, docs/frontend.md §5.6). Konva는 이 폴더에서만 가져온다(ESLint no-restricted-imports, asvs/frontend.md 15.1.4).
// Stage 하나에 Layer 넷: 격자(Shape 하나, 듣지 않음) · 배치(무대·구역 닫힌 Line, 무대 이름) ·
// 좌석(구역마다 Shape 하나가 그 구역 좌석을 한 번에 그린다, 듣지 않음. 누르기·상자·행 고르기는 격자 색인으로 찾는다. 맨 위에 구역 이름 Text — 글자는 캔버스 그리기로만) ·
// 조작(Transformer, 다각형 꼭짓점·'＋' 점, 부채꼴·곡선 띠 반지름·각도 손잡이, 안내선·치수 글자, 고르기 상자). 손잡이를 놓으면 저장소 명령 하나가 된다.
// 저장소는 React 밖에서 구독해 바뀐 구역 노드만 고친다(frontend §3.9). 계산(도형 수학·좌석 찾기)은 화면이 넘긴 host 함수가 한다.
import Konva from 'konva/lib/Core';
import { Circle } from 'konva/lib/shapes/Circle';
import { Line } from 'konva/lib/shapes/Line';
import { Rect } from 'konva/lib/shapes/Rect';
import { Text } from 'konva/lib/shapes/Text';
import { Transformer } from 'konva/lib/shapes/Transformer';
import { Image } from 'konva/lib/shapes/Image';
import type { Arc, EditorDoc, Pt, Shape, Trace } from '@/entities/seatmap';

/** 바퀴 한 칸의 배율 [가정], 배율 범위 [가정](ADR-0264 결정 3) */
export const WHEEL_FACTOR = 1.2;
export const SCALE_MIN = 0.02;
export const SCALE_MAX = 8;
/** 좌석 원 반지름(cm, 좌석 간격 50cm의 0.4)과 화면에서의 가장 작은 반지름(px) */
const SEAT_R = 20;
const SEAT_MIN_PX = 1.5;

/** 편집 단계(store.ts의 Step과 같다): 1 배치 그리기 · 2 좌석 채우기 · 3 좌석 다듬기 · 4 미리보기 */
export type CanvasStep = 1 | 2 | 3 | 4;
export type CanvasTool = 'select' | 'stage' | 'rect' | 'polygon' | 'sector' | 'arcband' | 'insertSeat' | 'boxSelect' | 'trace' | 'traceScale';
export type CanvasSel = { kind: 'section'; id: string } | { kind: 'stage'; index: number } | null;

export interface CanvasState {
  doc: EditorDoc;
  rev: number;
  touched: { sections: readonly string[] | 'all'; stage: boolean };
  step: CanvasStep;
  tool: CanvasTool;
  sel: CanvasSel;
  seatSel: ReadonlySet<string>;
  grid: boolean;
  locked: boolean;
  /** 저장 요청이 오가는 중: 편집 조작을 받지 않는다(ADR-0264 결정 30) */
  saving: boolean;
  ghost: { sectionId: string; seats: readonly { x: number; y: number }[] } | null;
  trace: Trace | null;
  traceImage: ImageBitmap | null;
  tracePoints: readonly Pt[];
  autoOrder: ReadonlyMap<string, number> | null;
}

export interface RectParams {
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
}

/** 화면(페이지 모델)이 넘기는 계산과 명령 */
export interface CanvasHost {
  getState(): CanvasState;
  subscribe(fn: (s: CanvasState, prev: CanvasState) => void): () => void;
  geo: {
    rectParams(points: readonly Pt[]): RectParams;
    /** 사각형 from을 to 자리로 옮기고 돌리는 변환 */
    rectMotion(from: RectParams, to: RectParams): (p: Pt) => Pt;
    isRectLike(points: readonly Pt[]): boolean;
    arcHandles(a: Arc): { outer: Pt; inner: Pt; start: Pt; end: Pt };
    dragArcHandle(a: Arc, handle: 'outer' | 'inner' | 'start' | 'end', x: number, y: number): Arc;
    arcPoints(a: Arc): Pt[];
    bbox(pts: readonly Pt[]): { minX: number; minY: number; maxX: number; maxY: number };
    centroid(pts: readonly Pt[]): Pt;
    /** 자동 배정 기준점. 무대도 없고 옮기지도 않았으면 undefined */
    focusOf(doc: EditorDoc): { x: number; y: number } | undefined;
    snapBox(box: { minX: number; minY: number; maxX: number; maxY: number }, lines: { xs: number[]; ys: number[] }, threshold: number, grid: boolean): { dx: number; dy: number; guideX?: number; guideY?: number };
    guideLines(others: readonly (readonly Pt[])[]): { xs: number[]; ys: number[] };
    snapGrid(v: number): number;
    dimensionText(pts: readonly Pt[], kind: Shape['kind']): string;
    guidePx: number;
    gridCm: number;
  };
  actions: {
    select(sel: CanvasSel): void;
    /** 끌기로 옮김(세계 단위, 맞춤 반영). 셋 다 문서가 바뀌지 않았으면 false다 */
    moveShape(sel: Exclude<CanvasSel, null>, dx: number, dy: number): boolean;
    /** 가로·세로가 그대로면 옮기기·돌리기라 좌석도 함께 간다(ADR-0608 결정 1) */
    setRect(sel: Exclude<CanvasSel, null>, p: RectParams): boolean;
    setArc(sel: Exclude<CanvasSel, null>, a: Arc): boolean;
    moveVertex(sel: Exclude<CanvasSel, null>, i: number, x: number, y: number): void;
    insertVertex(sel: Exclude<CanvasSel, null>, edge: number): void;
    removeVertex(sel: Exclude<CanvasSel, null>, i: number): void;
    addRect(target: 'stage' | 'section', x0: number, y0: number, x1: number, y1: number): void;
    addPolygon(points: Pt[]): void;
    addArc(kind: 'SECTOR' | 'ARC_BAND', x: number, y: number): void;
    pickSeat(x: number, y: number): string | null;
    boxSeats(box: { minX: number; minY: number; maxX: number; maxY: number }): string[];
    rowSeats(seatId: string): string[];
    selectSeats(ids: string[], add: boolean): void;
    moveSeats(dx: number, dy: number): void;
    insertSeat(x: number, y: number): void;
    sectionAt(x: number, y: number): string | null;
    /** 밑그림을 손잡이로 옮기거나 키우거나 돌렸다 */
    placeTrace(p: Pick<Trace, 'x' | 'y' | 'width' | 'height' | 'rotation'>): void;
    addTracePoint(p: Pt): void;
    moveFocus(x: number, y: number): void;
  };
  /** 배율이 바뀔 때(도구 막대의 확대 비율) */
  onView?(scale: number): void;
}

export interface CanvasHandle {
  fit(): void;
  zoomBy(f: number): void;
  scale(): number;
  /** 세계 좌표 → 화면(컨테이너 안 px) */
  toScreen(x: number, y: number): Pt;
  destroy(): void;
}

const COLORS = {
  bg: '#ffffff',
  outside: '#f2f3f5',
  grid: '#e5e7eb',
  gridMajor: '#d1d5db',
  border: '#9ca3af',
  stage: '#cbd5e1',
  section: 'rgba(59,130,246,0.10)',
  sectionLine: '#6b7280',
  sectionSel: '#2563eb',
  seat: '#475569',
  wheel: '#0ea5e9',
  off: '#cbd5e1',
  mine: '#f97316',
  ghost: 'rgba(37,99,235,0.35)',
  guide: '#ef4444',
  handle: '#2563eb',
  text: '#111827',
};

/** 자동 배정이 먼저 주는 차례의 색(진할수록 먼저). 칸의 설명 글도 같은 색을 쓴다 */
export const ORDER_COLORS = ['#1e3a8a', '#2563eb', '#60a5fa', '#a5c8f5', '#d4dbe6'] as const;

/** 구역과 무대 이름의 글자 크기(화면 px)와 줄일 수 있는 데까지 */
const LABEL_PX = 14;
const LABEL_MIN_PX = 9;
/** 화면에서 이만큼 움직이기 전에는 끌기가 아니라 누르기로 본다(px) */
const DRAG_MIN_PX = 3;

/** 끌면 무엇이 되는지를 커서로 알린다 */
function cursorOf(step: CanvasStep, tool: CanvasTool): string {
  if (step === 1) return tool === 'select' ? 'default' : 'crosshair';
  if (tool === 'insertSeat') return 'copy';
  return tool === 'boxSelect' ? 'crosshair' : 'grab';
}

export function mountSeatmapCanvas(el: HTMLDivElement, host: CanvasHost): CanvasHandle {
  const stage = new Konva.Stage({ container: el, width: Math.max(1, el.clientWidth), height: Math.max(1, el.clientHeight) });
  const gridLayer = new Konva.Layer({ listening: false });
  const layoutLayer = new Konva.Layer();
  const seatLayer = new Konva.Layer({ listening: false });
  const uiLayer = new Konva.Layer();
  stage.add(gridLayer, layoutLayer, seatLayer, uiLayer);

  let st = host.getState();
  /** 구역 ID는 바깥 글자라 표의 자기 칸만 읽는다 */
  const ownSection = (id: string) => (Object.hasOwn(st.doc.sections, id) ? st.doc.sections[id] : undefined);
  /** 잠긴 배치본이거나 저장 중이면 도형·좌석을 바꾸는 조작을 받지 않는다 */
  const noEdit = () => st.locked || st.saving;
  let scale = 1;
  const world = () => stage.getRelativePointerPosition() ?? { x: 0, y: 0 };

  // ---------- 격자 층 ----------
  const grid = new Konva.Shape({
    listening: false,
    perfectDrawEnabled: false,
    sceneFunc: (con) => {
      const ctx = con._context;
      const { width, height } = st.doc.canvas;
      const s = scale;
      ctx.fillStyle = COLORS.bg;
      ctx.fillRect(0, 0, width, height);
      if (st.grid) {
        const pos = stage.position();
        const x0 = Math.max(0, -pos.x / s);
        const y0 = Math.max(0, -pos.y / s);
        const x1 = Math.min(width, (stage.width() - pos.x) / s);
        const y1 = Math.min(height, (stage.height() - pos.y) / s);
        // 1m 격자가 화면에서 4px보다 촘촘하면 10m 격자만 그린다(선이 뭉개지지 않게)
        const step = host.geo.gridCm * (host.geo.gridCm * s < 4 ? 10 : 1);
        ctx.lineWidth = 1 / s;
        ctx.beginPath();
        for (let x = Math.ceil(x0 / step) * step; x <= x1; x += step) {
          ctx.moveTo(x, y0);
          ctx.lineTo(x, y1);
        }
        for (let y = Math.ceil(y0 / step) * step; y <= y1; y += step) {
          ctx.moveTo(x0, y);
          ctx.lineTo(x1, y);
        }
        ctx.strokeStyle = COLORS.grid;
        ctx.stroke();
      }
      ctx.lineWidth = 2 / s;
      ctx.strokeStyle = COLORS.border;
      ctx.strokeRect(0, 0, width, height);
    },
  });
  gridLayer.add(grid);
  // 밑그림은 격자 위, 도형 아래에 깐다. 격자 층은 끌거나 편집할 때 다시 그리지 않으므로 큰 그림이 편집을 늦추지 않는다
  const traceNode = new Image({ image: undefined, listening: false, visible: false, perfectDrawEnabled: false });
  gridLayer.add(traceNode);
  function syncTrace() {
    const { trace, traceImage } = st;
    traceNode.visible(trace !== null && traceImage !== null && !trace.isHidden && st.step === 1);
    if (trace && traceImage) traceNode.setAttrs({ image: traceImage, x: trace.x, y: trace.y, width: trace.width, height: trace.height, rotation: trace.rotation, opacity: trace.opacity });
    gridLayer.batchDraw();
  }

  // ---------- 배치 층 ----------
  const stageNodes: { line: Line; label: Text }[] = [];
  const sectionNodes = new Map<string, { line: Line; label: Text }>();
  const seatNodes = new Map<string, Konva.Shape>();

  const flat = (pts: readonly Pt[]) => pts.flatMap(([x, y]) => [x, y]);
  const selected = (sel: CanvasSel, kind: 'section' | 'stage', key: string | number) => sel !== null && sel.kind === kind && (kind === 'section' ? (sel as { id: string }).id === key : (sel as { index: number }).index === key);

  function shapeOfSel(sel: CanvasSel): Shape | undefined {
    if (!sel) return undefined;
    return sel.kind === 'stage' ? st.doc.stage[sel.index] : ownSection(sel.id)?.shape;
  }

  const nodesOf = (sel: CanvasSel) => (sel ? (sel.kind === 'section' ? sectionNodes.get(sel.id) : stageNodes[sel.index]) : undefined);
  const seatsOf = (sel: CanvasSel) => (sel?.kind === 'section' ? seatNodes.get(sel.id) : undefined);

  /** 도형 가운데에 놓는 이름. 캔버스 글자(fillText)로만 그린다. HTML로 해석하지 않는다(ASVS 1.1.2·3.2.2) */
  const nameLabel = (style: { fontStyle?: string; stroke?: string } = {}) => new Text({ fill: COLORS.text, lineJoin: 'round', fillAfterStrokeEnabled: true, listening: false, perfectDrawEnabled: false, ...style });
  /** 이름마다 차지할 수 있는 폭(세계 좌표) */
  const labelRoom = new WeakMap<Text, number>();
  function placeLabel(label: Text, text: string, [x, y]: Pt, points: readonly Pt[]) {
    const { minX, maxX } = host.geo.bbox(points);
    labelRoom.set(label, maxX - minX);
    label.setAttrs({ text, x, y });
    centerLabel(label);
  }
  /** 글자 크기는 배율과 상관없이 화면에서 같고, 도형보다 넓으면 읽을 수 있는 데까지 줄인다. 크기가 바뀌면 가운데를 다시 잡는다 */
  function centerLabel(label: Text) {
    label.fontSize(LABEL_PX / scale);
    const room = labelRoom.get(label) ?? Infinity;
    if (label.width() > room) label.fontSize(Math.max(LABEL_MIN_PX, (LABEL_PX * room) / label.width()) / scale);
    if (label.stroke()) label.strokeWidth(3 / scale);
    label.offset({ x: label.width() / 2, y: label.height() / 2 });
  }

  /** 끌거나 돌리는 동안 이름과 구역의 좌석 그림을 함께 보인다(문서는 놓을 때 한 번 바뀐다) */
  let carry: { sel: Exclude<CanvasSel, null>; label: Text; from: Pt } | null = null;
  /** 움직이는 것만 조작 층으로 옮긴다. 끄는 동안 다른 구역과 그 좌석까지 다시 그리지 않게 하려는 것이다 */
  function carryStart(sel: CanvasSel) {
    carryEnd();
    const nodes = nodesOf(sel);
    if (!sel || !nodes) return;
    const { line, label } = nodes;
    carry = { sel, label, from: [label.x(), label.y()] };
    const seats = seatsOf(sel);
    // 무대는 좌석이 없어 층을 옮기지 않아도 가볍다
    if (!seats) return;
    // 도형 자체를 끄는 중이면 층을 옮기지 않는다(끌기가 끊긴다). 사각형은 손잡이를 끌고 도형이 따라온다
    for (const node of line.isDragging() ? [label, seats] : [label, seats, line]) {
      node.moveTo(uiLayer);
      node.moveToBottom();
    }
    seatLayer.batchDraw();
    layoutLayer.batchDraw();
  }
  /** 세계 좌표로 그린 도형을 from에서 to로 옮기고 돌려 보이는 Konva 값 */
  const motionAttrs = (from: RectParams, to: RectParams) => ({ offsetX: from.x, offsetY: from.y, x: to.x, y: to.y, rotation: to.rotation - from.rotation });
  const NO_MOTION = { offsetX: 0, offsetY: 0, x: 0, y: 0, rotation: 0 };
  /** from에서 to로 옮기고 돌린 모습. 회전하지 않으면 두 값의 차이만큼 옮긴 것이다 */
  function carryTo(from: RectParams, to: RectParams) {
    if (!carry) return;
    seatsOf(carry.sel)?.setAttrs(motionAttrs(from, to));
    const [x, y] = host.geo.rectMotion(from, to)(carry.from);
    carry.label.position({ x, y });
    uiLayer.batchDraw();
  }
  const carryBy = (dx: number, dy: number) => carryTo({ x: 0, y: 0, w: 0, h: 0, rotation: 0 }, { x: dx, y: dy, w: 0, h: 0, rotation: 0 });
  function carryEnd() {
    if (!carry) return;
    const { sel, label, from } = carry;
    label.position({ x: from[0], y: from[1] });
    const seats = seatsOf(sel);
    if (seats) {
      seats.setAttrs(NO_MOTION);
      seats.moveTo(seatLayer);
      nodesOf(sel)?.line.moveTo(layoutLayer);
      label.moveTo(seatLayer);
      stackSections();
    }
    carry = null;
    seatLayer.batchDraw();
    layoutLayer.batchDraw();
  }

  function bindShapeEvents(node: Line, selOf: () => Exclude<CanvasSel, null>) {
    node.on('mousedown touchstart', (e) => {
      if (st.step !== 1 || st.tool !== 'select') return;
      e.cancelBubble = true;
      host.actions.select(selOf());
    });
    let start: Pt = [0, 0];
    let box = { minX: 0, minY: 0, maxX: 0, maxY: 0 };
    let lines = { xs: [] as number[], ys: [] as number[] };
    node.on('dragstart', () => {
      const s = selOf();
      const shape = shapeOfSel(s);
      if (!shape) return;
      start = [node.x(), node.y()];
      box = host.geo.bbox(shape.points);
      const others = [...st.doc.stage.filter((_, i) => !(s.kind === 'stage' && s.index === i)).map((x) => x.points), ...st.doc.order.filter((id) => !(s.kind === 'section' && s.id === id)).map((id) => st.doc.sections[id]!.shape.points)];
      lines = host.geo.guideLines(others);
      carryStart(s);
    });
    node.on('dragmove', () => {
      const dx = node.x() - start[0];
      const dy = node.y() - start[1];
      const b = { minX: box.minX + dx, minY: box.minY + dy, maxX: box.maxX + dx, maxY: box.maxY + dy };
      const snap = host.geo.snapBox(b, lines, host.geo.guidePx / scale, st.grid);
      node.position({ x: start[0] + dx + snap.dx, y: start[1] + dy + snap.dy });
      carryBy(node.x(), node.y());
      handles.position(node.position());
      drawGuides(snap.guideX, snap.guideY);
      const shape = shapeOfSel(selOf());
      if (shape) showDimension(shape.points.map(([x, y]) => [x + node.x(), y + node.y()] as Pt), shape.kind);
    });
    node.on('dragend', () => {
      const dx = Math.round(node.x());
      const dy = Math.round(node.y());
      node.position({ x: 0, y: 0 });
      handles.position({ x: 0, y: 0 });
      clearGuides();
      carryEnd();
      if (!host.actions.moveShape(selOf(), dx, dy)) syncUi();
    });
  }

  function syncLayout(touchedIds: readonly string[] | 'all', stageTouched: boolean) {
    const doc = st.doc;
    if (stageTouched || touchedIds === 'all') {
      for (const n of stageNodes.splice(0)) {
        n.line.destroy();
        n.label.destroy();
      }
      doc.stage.forEach((s, i) => {
        const line = new Line({ points: flat(s.points), closed: true, fill: COLORS.stage, stroke: COLORS.sectionLine, strokeWidth: 1, strokeScaleEnabled: false, perfectDrawEnabled: false, name: 'stage' });
        bindShapeEvents(line, () => ({ kind: 'stage', index: i }));
        const label = nameLabel({ fontStyle: 'bold' });
        placeLabel(label, s.name || '무대', host.geo.centroid(s.points), s.points);
        layoutLayer.add(line, label);
        stageNodes.push({ line, label });
      });
    }
    const ids = touchedIds === 'all' ? [...new Set([...sectionNodes.keys(), ...doc.order])] : touchedIds;
    for (const id of ids) {
      const s = ownSection(id);
      const cur = sectionNodes.get(id);
      if (!s) {
        cur?.line.destroy();
        cur?.label.destroy();
        sectionNodes.delete(id);
        seatNodes.get(id)?.destroy();
        seatNodes.delete(id);
        continue;
      }
      const [cx, cy] = s.label?.x !== undefined && s.label?.y !== undefined ? [s.label.x, s.label.y] : host.geo.centroid(s.shape.points);
      if (cur) {
        cur.line.points(flat(s.shape.points));
        placeLabel(cur.label, s.name, [cx, cy], s.shape.points);
      } else {
        const line = new Line({ points: flat(s.shape.points), closed: true, fill: COLORS.section, stroke: COLORS.sectionLine, strokeWidth: 1, strokeScaleEnabled: false, perfectDrawEnabled: false, name: 'section' });
        bindShapeEvents(line, () => ({ kind: 'section', id }));
        const label = nameLabel({ stroke: '#ffffff' });
        placeLabel(label, s.name, [cx, cy], s.shape.points);
        layoutLayer.add(line);
        sectionNodes.set(id, { line, label });
        const seats = new Konva.Shape({ listening: false, perfectDrawEnabled: false, sceneFunc: (con) => drawSeats(con._context, id) });
        // 이름은 좌석에 덮이지 않게 좌석 층의 맨 위에 둔다
        seatLayer.add(seats, label);
        seatNodes.set(id, seats);
      }
    }
    stackSections();
    styleNodes();
  }

  /** 구역 차례대로 쌓는다(겹치면 뒤 구역이 위) */
  function stackSections() {
    for (const id of st.doc.order) {
      const n = sectionNodes.get(id);
      n?.line.moveToTop();
      n?.label.moveToTop();
    }
  }

  function styleNodes() {
    const editable = st.step === 1 && st.tool === 'select' && !noEdit();
    stageNodes.forEach(({ line, label }, i) => {
      const on = selected(st.sel, 'stage', i);
      line.stroke(on ? COLORS.sectionSel : COLORS.sectionLine);
      line.strokeWidth(on ? 2 : 1);
      line.listening(st.step === 1);
      line.draggable(editable && on && !isRect(st.doc.stage[i]));
      centerLabel(label);
    });
    for (const [id, n] of sectionNodes) {
      const on = selected(st.sel, 'section', id);
      n.line.stroke(on ? COLORS.sectionSel : COLORS.sectionLine);
      n.line.strokeWidth(on ? 2 : 1);
      n.line.listening(st.step === 1 || st.step === 2);
      n.line.draggable(editable && on && !isRect(ownSection(id)?.shape));
      centerLabel(n.label);
    }
  }

  const isRect = (s: Shape | undefined) => s !== undefined && s.kind === 'RECT' && host.geo.isRectLike(s.points);

  // ---------- 좌석 층 ----------
  function drawOrder(ctx: CanvasRenderingContext2D, seats: readonly { seatId: string; x: number; y: number }[], order: ReadonlyMap<string, number>, r: number) {
    ORDER_COLORS.forEach((color, level) => {
      ctx.beginPath();
      for (const x of seats) if (order.get(x.seatId) === level) ctx.rect(x.x - r, x.y - r, 2 * r, 2 * r);
      ctx.fillStyle = color;
      ctx.fill();
    });
  }
  let seatDrag: Pt | null = null;
  function drawSeats(ctx: CanvasRenderingContext2D, id: string) {
    const s = ownSection(id);
    if (!s) return;
    // 화면에서 너무 작아지면 반지름을 최소 픽셀만큼 키우고, 3px보다 작으면 원 대신 사각형으로 그린다(작은 원은 뭉개진다)
    const r = Math.max(SEAT_R, SEAT_MIN_PX / scale);
    const small = r * scale < 3;
    if (st.autoOrder) return drawOrder(ctx, s.seats, st.autoOrder, r);
    const groups: Record<string, Pt[]> = { seat: [], wheel: [], off: [], mine: [] };
    for (const x of s.seats) {
      const mine = st.seatSel.has(x.seatId);
      const k = mine ? 'mine' : x.unavailable ? 'off' : x.wheelchair ? 'wheel' : 'seat';
      groups[k]!.push(mine && seatDrag ? [x.x + seatDrag[0], x.y + seatDrag[1]] : [x.x, x.y]);
    }
    for (const [k, pts] of Object.entries(groups)) {
      if (pts.length === 0) continue;
      ctx.beginPath();
      for (const [x, y] of pts) {
        if (small) ctx.rect(x - r, y - r, 2 * r, 2 * r);
        else {
          ctx.moveTo(x + r, y);
          ctx.arc(x, y, r, 0, Math.PI * 2);
        }
      }
      ctx.fillStyle = COLORS[k as keyof typeof COLORS];
      ctx.fill();
    }
    if (st.ghost?.sectionId === id) {
      ctx.beginPath();
      for (const p of st.ghost.seats) {
        ctx.moveTo(p.x + r, p.y);
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      }
      ctx.fillStyle = COLORS.ghost;
      ctx.fill();
    }
  }

  // ---------- 조작 층 ----------
  const guideX = new Line({ points: [], stroke: COLORS.guide, strokeWidth: 1, strokeScaleEnabled: false, dash: [4, 4], listening: false, visible: false });
  const guideY = new Line({ points: [], stroke: COLORS.guide, strokeWidth: 1, strokeScaleEnabled: false, dash: [4, 4], listening: false, visible: false });
  const dim = new Text({ text: '', fontSize: 12, fill: COLORS.text, listening: false, visible: false });
  const boxRect = new Rect({ stroke: COLORS.handle, strokeWidth: 1, strokeScaleEnabled: false, dash: [4, 3], fill: 'rgba(37,99,235,0.08)', listening: false, visible: false });
  const draftLine = new Line({ points: [], stroke: COLORS.handle, strokeWidth: 2, strokeScaleEnabled: false, dash: [6, 4], listening: false, visible: false });
  const transformer = new Transformer({ rotateEnabled: true, keepRatio: false, flipEnabled: false, ignoreStroke: true, anchorSize: 10, rotationSnaps: [0, 90, 180, 270], rotationSnapTolerance: 3 });
  const rectProxy = new Rect({ fill: 'rgba(0,0,0,0.001)', stroke: COLORS.sectionSel, strokeWidth: 0, draggable: true, visible: false, name: 'rect-proxy' });
  const handles = new Konva.Group();
  const traceProxy = new Rect({ fill: 'rgba(0,0,0,0.001)', draggable: true, visible: false, name: 'trace-proxy' });
  const traceTransformer = new Transformer({ keepRatio: true, flipEnabled: false, ignoreStroke: true, anchorSize: 10, enabledAnchors: ['top-left', 'top-right', 'bottom-left', 'bottom-right'] });
  const traceMarks = new Konva.Group({ listening: false });
  uiLayer.add(traceProxy, traceTransformer, traceMarks);
  /** 자동 배정 기준점: 열십자와 동그라미. 차례를 보는 동안에만 보이고 끌어서 옮긴다 */
  const focusMark = new Konva.Group({ draggable: true, visible: false, name: 'focus' });
  focusMark.add(new Circle({ radius: 9, stroke: COLORS.guide, strokeWidth: 2, fill: 'rgba(255,255,255,0.7)' }), new Line({ points: [-14, 0, 14, 0], stroke: COLORS.guide, strokeWidth: 2 }), new Line({ points: [0, -14, 0, 14], stroke: COLORS.guide, strokeWidth: 2 }));
  focusMark.on('mousedown touchstart', (e) => {
    e.cancelBubble = true;
  });
  focusMark.on('dragend', () => {
    host.actions.moveFocus(focusMark.x(), focusMark.y());
    syncFocus();
  });
  uiLayer.add(focusMark);
  function syncFocus() {
    const focus = st.autoOrder && st.step === 1 ? host.geo.focusOf(st.doc) : undefined;
    focusMark.visible(focus !== undefined);
    if (focus) focusMark.position(focus);
    focusMark.scale({ x: 1 / scale, y: 1 / scale });
    focusMark.draggable(!noEdit());
    focusMark.moveToTop();
    uiLayer.batchDraw();
  }
  const tracePlace = () => ({ x: traceProxy.x(), y: traceProxy.y(), width: traceProxy.width() * traceProxy.scaleX(), height: traceProxy.height() * traceProxy.scaleY(), rotation: traceProxy.rotation() });
  traceProxy.on('dragmove transform', () => {
    traceNode.setAttrs({ ...tracePlace(), image: traceNode.image() });
    gridLayer.batchDraw();
  });
  traceProxy.on('dragend transformend', () => host.actions.placeTrace(tracePlace()));
  function syncTraceTools() {
    const { trace } = st;
    const isEditing = st.step === 1 && st.tool === 'trace' && trace !== null && !trace.isHidden && !st.saving;
    if (isEditing) traceProxy.setAttrs({ x: trace.x, y: trace.y, width: trace.width, height: trace.height, rotation: trace.rotation, scaleX: 1, scaleY: 1 });
    traceProxy.visible(isEditing);
    traceTransformer.nodes(isEditing ? [traceProxy] : []);
    traceMarks.destroyChildren();
    if (st.tracePoints.length === 2) traceMarks.add(new Line({ points: flat(st.tracePoints), stroke: COLORS.guide, strokeWidth: 2, strokeScaleEnabled: false }));
    for (const [x, y] of st.tracePoints) traceMarks.add(new Circle({ x, y, radius: 5 / scale, fill: COLORS.guide }));
    uiLayer.batchDraw();
  }
  uiLayer.add(guideX, guideY, rectProxy, transformer, handles, dim, boxRect, draftLine);

  function drawGuides(gx?: number, gy?: number) {
    const { width, height } = st.doc.canvas;
    guideX.visible(gx !== undefined);
    guideY.visible(gy !== undefined);
    if (gx !== undefined) guideX.points([gx, 0, gx, height]);
    if (gy !== undefined) guideY.points([0, gy, width, gy]);
    uiLayer.batchDraw();
  }
  function clearGuides() {
    guideX.visible(false);
    guideY.visible(false);
    dim.visible(false);
  }
  function showDimension(pts: readonly Pt[], kind: Shape['kind']) {
    const b = host.geo.bbox(pts);
    dim.text(host.geo.dimensionText(pts, kind));
    dim.fontSize(12 / scale);
    dim.position({ x: b.minX, y: b.minY - 18 / scale });
    dim.visible(true);
  }

  let rectSel: Exclude<CanvasSel, null> | null = null;
  rectProxy.on('dragstart transformstart', () => carryStart(rectSel));
  rectProxy.on('dragmove', () => {
    const shape = shapeOfSel(rectSel);
    if (!shape || !rectSel) return;
    const p = host.geo.rectParams(shape.points);
    const dx = rectProxy.x() - p.x;
    const dy = rectProxy.y() - p.y;
    const b = host.geo.bbox(shape.points);
    const others = [...st.doc.stage.filter((_, i) => !(rectSel!.kind === 'stage' && rectSel!.index === i)).map((x) => x.points), ...st.doc.order.filter((id) => !(rectSel!.kind === 'section' && rectSel!.id === id)).map((id) => st.doc.sections[id]!.shape.points)];
    const snap = host.geo.snapBox({ minX: b.minX + dx, minY: b.minY + dy, maxX: b.maxX + dx, maxY: b.maxY + dy }, host.geo.guideLines(others), host.geo.guidePx / scale, st.grid);
    rectProxy.position({ x: p.x + dx + snap.dx, y: p.y + dy + snap.dy });
    lineOf(rectSel)?.position({ x: dx + snap.dx, y: dy + snap.dy });
    carryBy(dx + snap.dx, dy + snap.dy);
    showDimension(shape.points.map(([x, y]) => [x + dx + snap.dx, y + dy + snap.dy] as Pt), shape.kind);
    drawGuides(snap.guideX, snap.guideY);
  });
  rectProxy.on('dragend', () => {
    clearGuides();
    lineOf(rectSel)?.position({ x: 0, y: 0 });
    carryEnd();
    const shape = shapeOfSel(rectSel);
    if (!rectSel || !shape) return;
    // 끌기는 위치만 바꾼다. 격자 맞춤은 끄는 동안 이미 했다(여기서 크기까지 격자에 맞추면 옮기기가 크기 바꾸기가 된다)
    const p = host.geo.rectParams(shape.points);
    if (!host.actions.moveShape(rectSel, Math.round(rectProxy.x() - p.x), Math.round(rectProxy.y() - p.y))) syncUi();
  });
  const lineOf = (sel: CanvasSel): Line | undefined => nodesOf(sel)?.line;
  rectProxy.on('transform', () => {
    const shape = shapeOfSel(rectSel);
    if (shape) showDimension([[0, 0], [rectProxy.width() * rectProxy.scaleX(), rectProxy.height() * rectProxy.scaleY()]], 'POLYGON');
    dim.position({ x: rectProxy.x(), y: rectProxy.y() - 18 / scale });
    if (shape) {
      const p = host.geo.rectParams(shape.points);
      const to = turning() ? { ...p, x: rectProxy.x(), y: rectProxy.y(), rotation: rectProxy.rotation() } : p;
      lineOf(rectSel)?.setAttrs(motionAttrs(p, to));
      carryTo(p, to);
    }
  });
  /** 크기는 그대로 두고 돌리는 중인가 */
  const turning = () => Math.abs(rectProxy.scaleX() - 1) < 1e-6 && Math.abs(rectProxy.scaleY() - 1) < 1e-6;
  rectProxy.on('transformend', () => {
    clearGuides();
    lineOf(rectSel)?.setAttrs(NO_MOTION);
    carryEnd();
    if (rectSel) commitRect(rectSel);
  });
  function commitRect(sel: Exclude<CanvasSel, null>) {
    const p: RectParams = { x: rectProxy.x(), y: rectProxy.y(), w: rectProxy.width() * rectProxy.scaleX(), h: rectProxy.height() * rectProxy.scaleY(), rotation: rectProxy.rotation() };
    if (st.grid && p.rotation === 0 && !turning()) {
      p.x = host.geo.snapGrid(p.x);
      p.y = host.geo.snapGrid(p.y);
      p.w = Math.max(host.geo.gridCm, host.geo.snapGrid(p.w));
      p.h = Math.max(host.geo.gridCm, host.geo.snapGrid(p.h));
    }
    rectProxy.scale({ x: 1, y: 1 });
    if (!host.actions.setRect(sel, p)) syncUi();
  }

  function handle(x: number, y: number, o: { fill?: string; radius?: number; name: string; drag?: boolean }) {
    return new Circle({ x, y, radius: (o.radius ?? 6) / scale, fill: o.fill ?? '#ffffff', stroke: COLORS.handle, strokeWidth: 1.5, strokeScaleEnabled: false, draggable: o.drag !== false, name: o.name });
  }

  function syncUi() {
    handles.destroyChildren();
    handles.position({ x: 0, y: 0 });
    transformer.nodes([]);
    rectProxy.visible(false);
    rectSel = null;
    const sel = st.sel;
    const shape = shapeOfSel(sel);
    const editable = st.step === 1 && st.tool === 'select' && !noEdit() && shape !== undefined && sel !== null;
    if (editable && sel && shape) {
      if (isRect(shape)) {
        const p = host.geo.rectParams(shape.points);
        rectProxy.setAttrs({ x: p.x, y: p.y, width: p.w, height: p.h, rotation: p.rotation, scaleX: 1, scaleY: 1, visible: true });
        rectSel = sel;
        transformer.nodes([rectProxy]);
      } else if ((shape.kind === 'SECTOR' || shape.kind === 'ARC_BAND') && shape.arc) {
        const a = shape.arc;
        const h = host.geo.arcHandles(a);
        const keys: ('outer' | 'inner' | 'start' | 'end')[] = shape.kind === 'ARC_BAND' ? ['outer', 'inner', 'start', 'end'] : ['outer', 'start', 'end'];
        const arcHandles = new Map<(typeof keys)[number], Circle>();
        for (const k of keys) {
          const c = handle(h[k][0], h[k][1], { name: `arc-${k}`, fill: k === 'start' || k === 'end' ? '#dbeafe' : '#ffffff' });
          c.on('dragmove', () => {
            const next = host.geo.dragArcHandle(a, k, c.x(), c.y());
            lineOf(sel)?.points(flat(host.geo.arcPoints(next)));
            const moved = host.geo.arcHandles(next);
            for (const [other, node] of arcHandles) if (other !== k) node.position({ x: moved[other][0], y: moved[other][1] });
            showDimension(host.geo.arcPoints(next), shape.kind);
          });
          c.on('dragend', () => {
            clearGuides();
            if (!host.actions.setArc(sel, host.geo.dragArcHandle(a, k, c.x(), c.y()))) {
              lineOf(sel)?.points(flat(shape.points));
              layoutLayer.batchDraw();
              syncUi();
            }
          });
          arcHandles.set(k, c);
          handles.add(c);
        }
      } else {
        const pluses: Circle[] = [];
        /** 변마다의 [꼭짓점 더하기] 점은 그 변의 가운데다 */
        const placePluses = (pts: readonly Pt[]) =>
          pluses.forEach((plus, i) => {
            const [x, y] = pts[i]!;
            const [nx, ny] = pts[(i + 1) % pts.length]!;
            plus.position({ x: (x + nx) / 2, y: (y + ny) / 2 });
          });
        shape.points.forEach(([x, y], i) => {
          const c = handle(x, y, { name: 'vertex' });
          c.on('dragmove', () => {
            if (st.grid) c.position({ x: host.geo.snapGrid(c.x()), y: host.geo.snapGrid(c.y()) });
            const next = shape.points.map((p, n): Pt => (n === i ? [c.x(), c.y()] : p));
            lineOf(sel)?.points(flat(next));
            placePluses(next);
            showDimension(next, shape.kind);
          });
          c.on('dragend', () => {
            host.actions.moveVertex(sel, i, c.x(), c.y());
            // 캔버스 밖으로 끌면 문서가 그대로일 수 있다. 끄는 동안 바꾼 그림을 문서의 값으로 되돌린다
            const now = shapeOfSel(sel);
            if (now) lineOf(sel)?.points(flat(now.points));
            syncUi();
          });
          c.on('dblclick dbltap', () => host.actions.removeVertex(sel, i));
          handles.add(c);
          const plus = handle(0, 0, { name: 'add-vertex', radius: 5, fill: '#dbeafe', drag: false });
          plus.on('click tap', (e) => {
            e.cancelBubble = true;
            host.actions.insertVertex(sel, i);
          });
          pluses.push(plus);
          handles.add(plus);
        });
        placePluses(shape.points);
      }
      showDimension(shape.points, shape.kind);
    } else clearGuides();
    uiLayer.batchDraw();
  }

  // ---------- 확대·이동 ----------
  /** 맞춤 배율(캔버스를 칸에 0.95배). 아주 큰 캔버스는 이것이 SCALE_MIN보다 작아도 [전체 보기]가 된다 */
  const fitScale = () => Math.min(stage.width() / st.doc.canvas.width, stage.height() / st.doc.canvas.height) * 0.95;
  const minScale = () => Math.min(SCALE_MIN, fitScale());
  function place(s: number, pos: { x: number; y: number }) {
    scale = Math.min(SCALE_MAX, Math.max(minScale(), s));
    stage.scale({ x: scale, y: scale });
    stage.position(pos);
    styleNodes();
    syncUi();
    syncTraceTools();
    syncFocus();
    stage.batchDraw();
    host.onView?.(scale);
  }
  /** 사람이 확대·이동하기 전에는 컨테이너 크기가 바뀌면 다시 맞춘다 */
  let userView = false;
  function fit() {
    userView = false;
    const { width, height } = st.doc.canvas;
    const s = fitScale();
    place(s, { x: (stage.width() - width * s) / 2, y: (stage.height() - height * s) / 2 });
  }
  function zoomBy(f: number, at?: { x: number; y: number }) {
    userView = true;
    const p = at ?? { x: stage.width() / 2, y: stage.height() / 2 };
    const before = { x: (p.x - stage.x()) / scale, y: (p.y - stage.y()) / scale };
    const s = Math.min(SCALE_MAX, Math.max(minScale(), scale * f));
    place(s, { x: p.x - before.x * s, y: p.y - before.y * s });
  }
  stage.on('wheel', (e) => {
    e.evt.preventDefault();
    const p = stage.getPointerPosition();
    zoomBy(e.evt.deltaY < 0 ? WHEEL_FACTOR : 1 / WHEEL_FACTOR, p ?? undefined);
  });

  // ---------- 누르기·끌기 ----------
  // 도형 고르기(②)와 좌석 다듬기(③)에서는 어디를 끌어도 화면이 움직인다. 고르는 것은 끌지 않고 뗄 때다.
  // 고른 좌석을 끌면 그 좌석을 옮기고, Shift나 [상자로 고르기]로 끌면 상자로 고른다
  let space = false;
  /** 화면을 끄는 중: 잡았을 때의 화면 자리와 포인터 자리 */
  let pan: { x: number; y: number; from: { x: number; y: number }; isMoved: boolean } | null = null;
  /** 방금 화면을 끌었다. 뗄 때 뒤따라 오는 click을 누르기로 보지 않는다 */
  let hasPanned = false;
  /** 누른 자리의 좌석. 끌지 않고 떼면 고른다 */
  let pressedSeat: string | null = null;
  let boxStart: Pt | null = null;
  let seatDragStart: Pt | null = null;
  let drawStart: Pt | null = null;
  let poly: Pt[] = [];
  const onKey = (e: KeyboardEvent) => {
    if (e.code === 'Space' && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement)) space = e.type === 'keydown';
    if (e.type !== 'keydown' || st.tool !== 'polygon') return;
    if (e.key === 'Escape') {
      poly = [];
      draftLine.visible(false);
      uiLayer.batchDraw();
    } else if (e.key === 'Enter' && poly.length >= 3) finishPolygon();
  };
  window.addEventListener('keydown', onKey);
  window.addEventListener('keyup', onKey);

  function finishPolygon() {
    const pts = poly;
    poly = [];
    draftLine.visible(false);
    if (pts.length >= 3) host.actions.addPolygon(pts.map(([x, y]) => [Math.round(x), Math.round(y)] as Pt));
  }

  /** 찍은 점(격자 맞춤, 캔버스 안으로 자른다, ADR-0264 결정 36) */
  const snapPt = (p: { x: number; y: number }): Pt => {
    const { width, height } = st.doc.canvas;
    const x = Math.min(width, Math.max(0, st.grid ? host.geo.snapGrid(p.x) : Math.round(p.x)));
    const y = Math.min(height, Math.max(0, st.grid ? host.geo.snapGrid(p.y) : Math.round(p.y)));
    return [x, y];
  };
  /** 창 좌표 → 세계 좌표(캔버스 밖에서 놓았을 때) */
  const worldOf = (clientX: number, clientY: number) => {
    const r = stage.container().getBoundingClientRect();
    return { x: (clientX - r.left - stage.x()) / scale, y: (clientY - r.top - stage.y()) / scale };
  };

  const startPan = () => {
    const from = stage.getPointerPosition();
    if (from) pan = { x: stage.x(), y: stage.y(), from: { ...from }, isMoved: false };
    syncCursor();
  };
  function syncCursor() {
    stage.container().style.cursor = pan ? 'grabbing' : cursorOf(st.step, st.tool);
  }
  /** 끌지 않고 뗐다: 누른 좌석을 고르고, 빈 곳이면 선택을 푼다 */
  const pickPressed = (shift: boolean) => {
    if (pressedSeat !== null) host.actions.selectSeats([pressedSeat], shift);
    else if (!shift) host.actions.selectSeats([], false);
  };

  stage.on('mousedown touchstart', (e) => {
    const target = e.target;
    hasPanned = false;
    pressedSeat = null;
    const onEmpty = target === stage || target.getLayer() === gridLayer;
    const evt = e.evt as MouseEvent;
    const w = world();
    if (space || evt.button === 1) return startPan();
    if (st.step === 1 && st.tool !== 'select') {
      if (!noEdit() && (st.tool === 'rect' || st.tool === 'stage')) drawStart = snapPt(w);
      return;
    }
    if (st.step === 3) {
      if (st.tool === 'insertSeat') {
        if (!noEdit()) host.actions.insertSeat(w.x, w.y);
        return;
      }
      pressedSeat = host.actions.pickSeat(w.x, w.y);
      if (pressedSeat !== null && st.seatSel.has(pressedSeat) && !evt.shiftKey && !noEdit()) seatDragStart = [w.x, w.y];
      else if (st.tool === 'boxSelect' || evt.shiftKey) boxStart = [w.x, w.y];
      else startPan();
      return;
    }
    if (st.step === 2) return startPan();
    if (st.step === 1 && onEmpty) {
      host.actions.select(null);
      startPan();
    }
  });
  stage.on('mousemove touchmove', () => {
    const w = world();
    if (pan) {
      const at = stage.getPointerPosition();
      if (!at) return;
      const [dx, dy] = [at.x - pan.from.x, at.y - pan.from.y];
      if (!pan.isMoved && Math.hypot(dx, dy) < DRAG_MIN_PX) return;
      pan.isMoved = true;
      hasPanned = true;
      userView = true;
      stage.position({ x: pan.x + dx, y: pan.y + dy });
      stage.batchDraw();
      return;
    }
    if (drawStart) {
      const [x0, y0] = drawStart;
      const [x1, y1] = snapPt(w);
      draftLine.points([x0, y0, x1, y0, x1, y1, x0, y1, x0, y0]);
      draftLine.visible(true);
      uiLayer.batchDraw();
      return;
    }
    if (st.tool === 'polygon' && poly.length > 0) {
      draftLine.points(flat([...poly, snapPt(w)]));
      draftLine.visible(true);
      uiLayer.batchDraw();
      return;
    }
    if (seatDragStart) {
      seatDrag = [Math.round(w.x - seatDragStart[0]), Math.round(w.y - seatDragStart[1])];
      seatLayer.batchDraw();
      return;
    }
    if (boxStart) {
      boxRect.setAttrs({ x: Math.min(boxStart[0], w.x), y: Math.min(boxStart[1], w.y), width: Math.abs(w.x - boxStart[0]), height: Math.abs(w.y - boxStart[1]), visible: true });
      uiLayer.batchDraw();
    }
  });
  /** 끌기·이동·상자·그리기를 끝낸다. 캔버스 밖에서 놓았으면 그 점을 캔버스 안으로 자른 자리에서 끝낸다(ADR-0264 결정 38) */
  const finish = (raw: { x: number; y: number }, shift: boolean) => {
    const { width, height } = st.doc.canvas;
    const w = { x: Math.min(width, Math.max(0, raw.x)), y: Math.min(height, Math.max(0, raw.y)) };
    if (pan) {
      const { isMoved } = pan;
      pan = null;
      syncCursor();
      if (!isMoved && st.step === 3 && st.tool !== 'insertSeat') pickPressed(shift);
      return;
    }
    if (drawStart) {
      const [x0, y0] = drawStart;
      const [x1, y1] = snapPt(w);
      drawStart = null;
      draftLine.visible(false);
      host.actions.addRect(st.tool === 'stage' ? 'stage' : 'section', x0, y0, x1, y1);
      return;
    }
    if (seatDragStart) {
      const d: Pt = [Math.round(w.x - seatDragStart[0]), Math.round(w.y - seatDragStart[1])];
      seatDragStart = null;
      seatDrag = null;
      if (d[0] !== 0 || d[1] !== 0) host.actions.moveSeats(d[0], d[1]);
      else seatLayer.batchDraw();
      return;
    }
    if (boxStart) {
      const [x0, y0] = boxStart;
      boxStart = null;
      boxRect.visible(false);
      uiLayer.batchDraw();
      if (Math.abs(w.x - x0) * scale < DRAG_MIN_PX && Math.abs(w.y - y0) * scale < DRAG_MIN_PX) return pickPressed(shift);
      host.actions.selectSeats(host.actions.boxSeats({ minX: Math.min(x0, w.x), minY: Math.min(y0, w.y), maxX: Math.max(x0, w.x), maxY: Math.max(y0, w.y) }), shift);
    }
  };
  const active = () => pan !== null || drawStart !== null || seatDragStart !== null || boxStart !== null;
  stage.on('mouseup touchend', (e) => finish(world(), (e.evt as MouseEvent).shiftKey === true));
  // 캔버스 밖에서 놓아도 끝낸다(Stage는 제 칸 밖의 놓기를 받지 못한다)
  const onWindowUp = (e: PointerEvent | MouseEvent) => {
    if (active()) finish(worldOf(e.clientX, e.clientY), e.shiftKey);
  };
  window.addEventListener('pointerup', onWindowUp);
  window.addEventListener('mouseup', onWindowUp);
  stage.on('click tap', () => {
    if (hasPanned) return;
    const w = world();
    if (st.step === 1 && st.tool === 'traceScale') host.actions.addTracePoint([w.x, w.y]);
    else if (st.step === 1 && !noEdit() && st.tool === 'polygon') {
      poly.push(snapPt(w));
      if (poly.length >= 2) {
        draftLine.points(flat(poly));
        draftLine.visible(true);
        uiLayer.batchDraw();
      }
    } else if (st.step === 1 && !noEdit() && (st.tool === 'sector' || st.tool === 'arcband')) host.actions.addArc(st.tool === 'sector' ? 'SECTOR' : 'ARC_BAND', w.x, w.y);
    else if (st.step === 2) {
      const id = host.actions.sectionAt(w.x, w.y);
      host.actions.select(id ? { kind: 'section', id } : null);
    }
  });
  stage.on('dblclick dbltap', (ev) => {
    const w = world();
    if (st.step === 1 && st.tool === 'polygon') {
      // 두 번 누름의 두 번째 점은 이미 들어갔다
      poly.pop();
      finishPolygon();
    } else if (st.step === 3) {
      const hit = host.actions.pickSeat(w.x, w.y);
      if (hit) host.actions.selectSeats(host.actions.rowSeats(hit), (ev.evt as MouseEvent).shiftKey === true);
    }
  });

  // ---------- 저장소 구독 ----------
  const unsub = host.subscribe((next, prev) => {
    st = next;
    if (next.rev !== prev.rev || next.doc !== prev.doc) {
      syncLayout(next.touched.sections, next.touched.stage);
      if (next.doc.canvas !== prev.doc.canvas) gridLayer.batchDraw();
    }
    if (next.step !== prev.step || next.tool !== prev.tool || next.sel !== prev.sel || next.locked !== prev.locked || next.saving !== prev.saving || next.rev !== prev.rev) {
      if (next.tool !== 'polygon') {
        poly = [];
        draftLine.visible(false);
      }
      styleNodes();
      syncUi();
    }
    if (next.grid !== prev.grid) gridLayer.batchDraw();
    const hasTraceMoved = next.trace !== prev.trace || next.step !== prev.step;
    if (hasTraceMoved || next.traceImage !== prev.traceImage) syncTrace();
    if (hasTraceMoved || next.tool !== prev.tool || next.tracePoints !== prev.tracePoints || next.saving !== prev.saving) syncTraceTools();
    syncCursor();
    layoutLayer.batchDraw();
    // 좌석 수만 개를 다시 그리는 것은 좌석이나 고른 좌석이 바뀐 때만이다
    if (next.doc !== prev.doc || next.seatSel !== prev.seatSel || next.ghost !== prev.ghost || next.autoOrder !== prev.autoOrder) seatLayer.batchDraw();
    if (next.doc !== prev.doc || next.autoOrder !== prev.autoOrder || next.step !== prev.step || next.locked !== prev.locked || next.saving !== prev.saving) syncFocus();
  });

  const ro = new ResizeObserver(() => {
    stage.size({ width: Math.max(1, el.clientWidth), height: Math.max(1, el.clientHeight) });
    if (userView) stage.batchDraw();
    else fit();
  });
  ro.observe(el);

  syncLayout('all', true);
  syncTrace();
  syncCursor();
  fit();

  return {
    fit,
    zoomBy: (f) => zoomBy(f),
    scale: () => scale,
    toScreen: (x, y) => [stage.x() + x * scale, stage.y() + y * scale],
    destroy() {
      unsub();
      ro.disconnect();
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKey);
      window.removeEventListener('pointerup', onWindowUp);
      window.removeEventListener('mouseup', onWindowUp);
      stage.destroy();
    },
  };
}
