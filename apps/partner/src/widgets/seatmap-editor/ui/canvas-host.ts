// 편집 캔버스(CMP-051)와 에디터 저장소를 잇는다(ADR-0264 결정 3·4). 캔버스는 저장소를 React 밖에서 구독하고, 손잡이를 놓으면 여기의 함수가 명령 하나를 만든다.
// 좌석 찾기는 격자 색인(@peaket/seatmap/grid buildGrids·hitTest)이고 문서가 바뀌면 다음에 찾을 때 다시 만든다.
import type { CanvasHost, CanvasSel } from '@/features/seatmap-canvas';
import { focusOf } from '../model/auto-order';
import { buildSeatIndex, seatAt, seatsInBoxIndexed, type SeatIndex } from '../model/seat-index';
import { insertSeat, moveSeats, rowSeatIds } from '../model/refine';
import { moveBy, rectMotion, setArcOf, setRectOf, type ShapeEdit } from '../model/section-move';
import {
  arcHandles,
  arcPoints,
  bbox,
  centroid,
  defaultArc,
  dimensionText,
  dragArcHandle,
  GRID_CM,
  GUIDE_SNAP_PX,
  guideLines,
  insertVertex,
  isRectLike,
  moveVertex,
  polygonFromClicks,
  pointInPolygon,
  rectFromDrag,
  rectParams,
  removeVertex,
  snapBox,
  snapGrid,
  withArc,
  withRect,
} from '../model/shapes';
import { addShapeCmd, type EditorStore, focusCmd, seatsCmd, updateSectionCmd, updateStageCmd } from '../model/store';
import { sectionOf, type Shape } from '@/entities/seatmap';

export function canvasHost(store: EditorStore, onView: (scale: number) => void, notify: (text: string) => void): CanvasHost {
  let index: { rev: number; ix: SeatIndex | null } | null = null;
  /** 문서가 바뀌면(rev) 다음에 찾을 때 색인을 다시 만든다 */
  const seatIndex = () => {
    const s = store.getState();
    if (!index || index.rev !== s.rev) index = { rev: s.rev, ix: buildSeatIndex(s.doc) };
    return index.ix;
  };
  const shapeOf = (sel: Exclude<CanvasSel, null>): Shape | undefined => {
    const d = store.getState().doc;
    return sel.kind === 'stage' ? d.stage[sel.index] : sectionOf(d, sel.id)?.shape;
  };
  const putShape = (sel: Exclude<CanvasSel, null>, shape: Shape) => {
    const s = store.getState();
    s.exec(sel.kind === 'stage' ? updateStageCmd(s.doc, sel.index, shape) : updateSectionCmd(s.doc, sel.id, { shape }));
  };
  /** 옮기기·돌리기·모양 바꾸기를 실행한다. 바뀐 것이 없거나 받지 않으면 false(캔버스가 손잡이를 제자리로 돌린다) */
  const run = (edit: ShapeEdit): boolean => {
    if (edit.refused) notify(edit.refused);
    return store.getState().exec(edit.cmd);
  };
  return {
    getState: () => store.getState(),
    subscribe: (fn) => store.subscribe((s, prev) => fn(s, prev)),
    geo: { rectParams, rectMotion, isRectLike, arcHandles, dragArcHandle, arcPoints, bbox, centroid, focusOf, snapBox, guideLines, snapGrid, dimensionText, guidePx: GUIDE_SNAP_PX, gridCm: GRID_CM },
    actions: {
      select: (sel) => store.getState().select(sel),
      moveShape: (sel, dx, dy) => run(moveBy(store.getState().doc, sel, dx, dy)),
      setRect: (sel, p) => run(setRectOf(store.getState().doc, sel, p)),
      setArc: (sel, a) => run(setArcOf(store.getState().doc, sel, a)),
      moveVertex(sel, i, x, y) {
        const sh = shapeOf(sel);
        if (sh) putShape(sel, moveVertex(sh, i, x, y, store.getState().doc.canvas));
      },
      insertVertex(sel, edge) {
        const sh = shapeOf(sel);
        if (sh) putShape(sel, insertVertex(sh, edge));
      },
      removeVertex(sel, i) {
        const sh = shapeOf(sel);
        if (sh) putShape(sel, removeVertex(sh, i));
      },
      addRect(target, x0, y0, x1, y1) {
        const s = store.getState();
        const p = rectFromDrag(x0, y0, x1, y1, s.grid);
        const shape = withRect({ kind: 'RECT', points: [] }, p, s.doc.canvas);
        const id = s.newSectionId();
        if (s.exec(addShapeCmd(s.doc, target, shape, id))) {
          s.select(target === 'stage' ? { kind: 'stage', index: store.getState().doc.stage.length - 1 } : { kind: 'section', id });
          s.setTool('select');
        }
      },
      addPolygon(clicks) {
        const s = store.getState();
        // 찍은 점은 캔버스 안 정수로 잘라 넣는다(ADR-0264 결정 36)
        const points = polygonFromClicks(clicks, s.doc.canvas);
        if (points.length < 3) return notify('꼭짓점을 세 개 이상 찍어 주세요');
        const id = s.newSectionId();
        if (s.exec(addShapeCmd(s.doc, 'section', { kind: 'POLYGON', points }, id))) {
          s.select({ kind: 'section', id });
          s.setTool('select');
        }
      },
      addArc(kind, x, y) {
        const s = store.getState();
        const shape = withArc({ kind, points: [] }, defaultArc(kind, x, y), s.doc.canvas);
        const id = s.newSectionId();
        if (s.exec(addShapeCmd(s.doc, 'section', shape, id))) {
          s.select({ kind: 'section', id });
          s.setTool('select');
        }
      },
      pickSeat: (x, y) => seatAt(seatIndex(), x, y),
      boxSeats: (box) => seatsInBoxIndexed(seatIndex(), box),
      rowSeats: (id) => rowSeatIds(store.getState().doc, id),
      selectSeats: (ids, add) => store.getState().selectSeats(ids, add),
      moveSeats(dx, dy) {
        const s = store.getState();
        const r = moveSeats(s.doc, s.seatSel, dx, dy);
        s.exec(seatsCmd(s.doc, '좌석 옮기기', r.changes));
      },
      insertSeat(x, y) {
        const s = store.getState();
        const id = s.doc.order.find((sid) => pointInPolygon(sectionOf(s.doc, sid)!.shape.points, x, y));
        if (!id) return notify('구역 도형 안을 눌러 좌석을 넣어 주세요');
        const r = insertSeat(s.doc, id, [x, y], s.newSeatId());
        if (r && s.exec(seatsCmd(s.doc, '좌석 넣기', r.changes))) s.selectSeats([r.seat.seatId]);
      },
      sectionAt(x, y) {
        const d = store.getState().doc;
        // 구역은 order 차례대로 위에 그리므로, 겹치면 뒤에 있는(위) 구역을 고른다
        for (let i = d.order.length - 1; i >= 0; i--) {
          const id = d.order[i]!;
          if (pointInPolygon(sectionOf(d, id)!.shape.points, x, y)) return id;
        }
        return null;
      },
      placeTrace(place) {
        const { trace, setTrace } = store.getState();
        if (trace) setTrace({ ...trace, ...place });
      },
      moveFocus(x, y) {
        const s = store.getState();
        s.exec(focusCmd(s.doc, { x, y }));
      },
      addTracePoint: (p) => store.getState().addTracePoint(p),
    },
    onView,
  };
}
