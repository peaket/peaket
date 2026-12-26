// F-04-17 좌석 리플레이. 정본: docs/features/forensic-replay.md §2.1 '좌석맵 replay 변형'·§2.3·§3.4, d5 §7.17, d2 CMP-021 replay 변형.
// 색과 무늬를 함께 쓰고, 같은 집계를 표로도 보인다. 실제 회차 좌석 배치는 파일에 없어 좌석 번호 격자로 그린다.
// 표에는 상태별 좌석 수와 함께 지금 점등한 좌석 수('고른 영역 좌석')를 둔다(정본 §2.3, F-04-17 2차). 상태 행과 종류가 달라 표 바닥(tfoot)에 둔다.
// F-04-17 3차-가: 끌어서 구역 상자를 고르면 교차 필터 '구역' 조건이 되고(휴대폰은 끌기가 옮기기), 조건 밖 좌석은 흐리게 그린다.
// 확대·축소·옮기기는 소비자 웹 좌석맵과 같은 규칙이다(docs/frontend.md §5.2). 계산은 src/lib/replay/seat-view.ts에 있다.
// F-04-17 3차-나: 레이어 [상태][경합][이탈]. [상태]는 경합 표시(앞뒤 1초)를 덧그리고, [경합]·[이탈]은 단계마다 heat.1~3을 칠한다.
// 범례와 표(표로 보기)는 고른 레이어의 것 하나다. 레이어 값은 재생 시각이 바뀔 때만 다시 센다(정본 §3.4 '레이어 값').
import { color as dsColor } from '@peaket/ds/tokens';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { type EventColumns, SEAT_STATE } from '../../../entities/replay/index.ts';
import { useLayout } from '../../../shared/lib/layout.ts';
import { formatOffset } from '../model/playback.ts';
import {
  abandonRatios,
  cameraLimits,
  centerCamera,
  conflictCounts,
  contentionMarks,
  dimmedSeats,
  FIT_CAMERA,
  IDLE_GESTURE,
  layerBuckets,
  layerRows,
  PAN_STEP_RATIO,
  panCamera,
  seatGesture,
  seatGrid,
  sectionsInBox,
  seatSections,
  wheelFactor,
  zoomCamera,
  ZOOM_STEP,
  type SeatBox,
  type SeatCamera,
  type SeatGestureCommand,
  type SeatGestureInput,
  type SeatGrid,
  type SeatLayer,
} from '../model/seat-view.ts';
import { createSeatRaster, lookOf, seatLooks, type SeatLook, type SeatRaster, type SeatSprite } from '../model/seat-raster.ts';
import { seatLegend, type SeatLegendItem } from '../model/table.ts';
import { ReplayTable } from './ReplayTable';

// 그림 크기. 기기 화소 배율로 늘리지 않는다(그림 좌표가 곧 캔버스 화소다)
const WIDTH = 880;
const HEIGHT = 520;
const BACKGROUND = '#171a21';
const COLOR: Record<number, string> = {
  [SEAT_STATE.EMPTY]: '#3a3f4a',
  [SEAT_STATE.HELD]: '#d9a441',
  [SEAT_STATE.PAYING]: '#7aa7ff',
  [SEAT_STATE.SOLD]: '#e5484d',
};
// 조건 밖 좌석은 바탕색을 반투명하게 덮는다. 칸 전체를 덮어 칸 가운데 화소도 바뀌고, 바탕색과 같아지지는 않는다
const DIM_FILL = 'rgba(23, 26, 33, 0.65)';
const HIGHLIGHT_STROKE = '#f4f4f5';
// 경합 표시: 칸 오른쪽 위 삼각형(고른 영역의 굵은 테두리와 모양이 다르다). 크기는 칸 한 변에 대한 비율이다
const CONTENTION_FILL = '#f4f4f5';
const CONTENTION_SIZE_RATIO = 0.45;
// [경합]·[이탈] 단계 색: 단계 0(값 없음)은 빈 좌석 색, 단계 1~3은 데이터 시각화 heat.1~3(그림 바탕이 어두워 다크 화면 값, docs/design/tokens.json)
const STEP_COLOR: readonly string[] = [COLOR[SEAT_STATE.EMPTY], dsColor.dark['heat-1'], dsColor.dark['heat-2'], dsColor.dark['heat-3']];
// 좌석맵 표는 고른 레이어의 집계 하나다(정본 §2.3). 표 이름과 첫 열 이름
const LAYER_TABLE: Record<SeatLayer, { caption: string; header: string; name: string }> = {
  state: { caption: '좌석 상태 요약(표로 보기)', header: '상태', name: '좌석 상태' },
  conflict: { caption: '경합 수별 좌석 수(표로 보기)', header: '단계', name: '경합 수' },
  abandon: { caption: '이탈 비율별 좌석 수(표로 보기)', header: '단계', name: '이탈 비율' },
};
const CONTENTION_LEGEND = '경합 표시(앞뒤 1초)';
const LAYER_BUTTONS: readonly { layer: SeatLayer; label: string }[] = [
  { layer: 'state', label: '상태' },
  { layer: 'conflict', label: '경합' },
  { layer: 'abandon', label: '이탈' },
];
const BOX_STROKE = '#7aa7ff';
const BOX_FILL = 'rgba(122, 167, 255, 0.15)';
const ARROW_PAN: Record<string, { dx: number; dy: number }> = {
  ArrowRight: { dx: -PAN_STEP_RATIO * WIDTH, dy: 0 },
  ArrowLeft: { dx: PAN_STEP_RATIO * WIDTH, dy: 0 },
  ArrowDown: { dx: 0, dy: -PAN_STEP_RATIO * HEIGHT },
  ArrowUp: { dx: 0, dy: PAN_STEP_RATIO * HEIGHT },
};
const HELP_ID = 'fx-map-help';

/** 좌석 상태를 색과 함께 무늬로도 구분한다(d2 CMP-021·CMP-023). 칸이 3px보다 작으면 무늬가 뭉개져 그리지 않는다 */
function drawPattern(ctx: CanvasRenderingContext2D, pattern: string, x: number, y: number, cell: number): void {
  if (cell < 3) return;
  ctx.save();
  ctx.strokeStyle = 'rgba(0,0,0,0.45)';
  ctx.lineWidth = 1;
  if (pattern === 'diagonal-hatch') {
    ctx.beginPath();
    ctx.moveTo(x, y + cell);
    ctx.lineTo(x + cell, y);
    ctx.stroke();
  } else if (pattern === 'cross-hatch') {
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + cell, y + cell);
    ctx.moveTo(x + cell, y);
    ctx.lineTo(x, y + cell);
    ctx.stroke();
  } else if (pattern === 'solid-with-check') {
    ctx.beginPath();
    ctx.moveTo(x + cell * 0.2, y + cell * 0.55);
    ctx.lineTo(x + cell * 0.45, y + cell * 0.8);
    ctx.lineTo(x + cell * 0.82, y + cell * 0.25);
    ctx.stroke();
  }
  ctx.restore();
}

/** 경합 표시를 칸 상자 안 오른쪽 위에 덧그린다 */
function drawContentionMark(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  const size = Math.max(1, Math.round(Math.min(w, h) * CONTENTION_SIZE_RATIO));
  ctx.fillStyle = CONTENTION_FILL;
  ctx.beginPath();
  ctx.moveTo(x + w - size, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + size);
  ctx.closePath();
  ctx.fill();
}

const PATTERN_OF = new Map(seatLegend().map((item) => [item.state, item.pattern]));

/** 칸 하나를 (0, 0)에 그린다. 차례: 레이어 색 → [상태]의 무늬 → 흐림 → [상태]의 경합 표시 → 고른 영역 테두리(계획 §18.4) */
function drawSeat(ctx: CanvasRenderingContext2D, look: SeatLook, w: number, h: number): void {
  ctx.fillStyle = look.stateLayer ? COLOR[look.value] : STEP_COLOR[look.value];
  ctx.fillRect(0, 0, w, h);
  if (look.stateLayer) drawPattern(ctx, PATTERN_OF.get(look.value) ?? 'solid', 0, 0, Math.min(w, h));
  if (look.dimmed) {
    ctx.fillStyle = DIM_FILL;
    ctx.fillRect(0, 0, w, h);
  }
  if (look.marked) drawContentionMark(ctx, 0, 0, w, h);
  if (look.highlighted && w >= 2) {
    ctx.strokeStyle = HIGHLIGHT_STROKE;
    ctx.lineWidth = 2;
    ctx.strokeRect(0.5, 0.5, Math.max(1, w - 1), Math.max(1, h - 1));
  }
}

interface MapRaster {
  image: ImageData;
  pixels: SeatRaster;
  /** 지금 캔버스에 끌던 상자가 덧그려져 있다 */
  boxed: boolean;
}

/** 좌석맵 화소판. 칸 그림은 따로 둔 작은 캔버스에 한 번 그려 화소로 읽는다 */
function createMapRaster(target: CanvasRenderingContext2D): MapRaster {
  const image = target.createImageData(WIDTH, HEIGHT);
  const cell = document.createElement('canvas');
  const ctx = cell.getContext('2d', { willReadFrequently: true })!;
  const read = (w: number, h: number): Uint32Array => new Uint32Array(ctx.getImageData(0, 0, w, h).data.buffer);
  ctx.fillStyle = BACKGROUND;
  ctx.fillRect(0, 0, 1, 1);
  const background = read(1, 1)[0];
  const sprite: SeatSprite = (code, w, h) => {
    // 크기를 넣으면 캔버스가 비고 그리기 값도 처음으로 돌아간다
    cell.width = w;
    cell.height = h;
    drawSeat(ctx, lookOf(code), w, h);
    return read(w, h);
  };
  return { image, pixels: createSeatRaster(new Uint32Array(image.data.buffer), WIDTH, HEIGHT, background, sprite), boxed: false };
}

type StepRow = { label: string; count: number };
/** 고른 레이어의 그림 값. [상태]는 경합 표시 좌석, [경합]·[이탈]은 좌석마다 단계와 단계별 좌석 수다 */
type LayerView =
  | { layer: 'state'; marks: Uint8Array; markCount: number }
  | { layer: 'conflict' | 'abandon'; buckets: Uint8Array; rows: StepRow[] };

/**
 * 고른 레이어의 값을 재생 시각이 바뀔 때만 센다(정본 §3.4 '레이어 값'). 레이어 값은 조건과 상관없이 버리지 않은 사건 전체(keep)로 센다.
 * [상태]에서 매 재생 시각 드는 일은 앞뒤 1초 행만 보는 경합 표시뿐이고, [경합]·[이탈]의 전 행 셈은 그 레이어를 골랐을 때만 한다
 */
function useLayerView(layer: SeatLayer, columns: EventColumns, keep: Uint8Array, seatCount: number, playheadMs: number): LayerView {
  return useMemo(() => {
    if (layer === 'state') {
      const marks = contentionMarks(columns, keep, seatCount, playheadMs);
      return { layer, marks, markCount: marks.reduce((sum, mark) => sum + mark, 0) };
    }
    const values = layer === 'conflict' ? conflictCounts(columns, keep, seatCount, playheadMs) : abandonRatios(columns, keep, seatCount, playheadMs);
    return { layer, buckets: layerBuckets(layer, values), rows: layerRows(layer, values) };
  }, [layer, columns, keep, seatCount, playheadMs]);
}

type LegendItem = { label: string; background: string; pattern?: string };
/** 고른 레이어의 범례(글자로 적는다, 정본 §2.1). [상태]는 네 상태와 경합 표시, [경합]·[이탈]은 단계 넷이다 */
function layerLegend(view: LayerView, states: readonly SeatLegendItem[]): LegendItem[] {
  if (view.layer !== 'state') return view.rows.map((row, bucket) => ({ label: row.label, background: STEP_COLOR[bucket] }));
  const items: LegendItem[] = states.map((item) => ({ label: item.label, background: COLOR[item.state] ?? COLOR[SEAT_STATE.EMPTY], pattern: item.pattern }));
  // 경합 표시 견본: 빈 좌석 칸 오른쪽 위 삼각형
  items.push({ label: CONTENTION_LEGEND, background: `linear-gradient(225deg, ${CONTENTION_FILL} 40%, ${COLOR[SEAT_STATE.EMPTY]} 40%)` });
  return items;
}

/** 화면 좌표를 그림 좌표로 바꾼다(캔버스 테두리 상자 비율) */
function toPicture(canvas: HTMLCanvasElement, clientX: number, clientY: number): { x: number; y: number } {
  const rect = canvas.getBoundingClientRect();
  return { x: ((clientX - rect.left) * WIDTH) / rect.width, y: ((clientY - rect.top) * HEIGHT) / rect.height };
}

/** 구역 조건 글(정본 §2.2 고른 범위 표시). 빈 배열은 '어느 구역도 아님'이다 */
function conditionLabel(sections: readonly number[]): string {
  if (sections.length === 0) return '구역 조건: 고른 구역 없음';
  return `구역 조건: ${[...sections].sort((a, b) => a - b).map((section) => `구역 ${section}`).join(', ')}`;
}

/** 세션(격자)이 바뀌면 카메라를 전체 보기로 되돌리려고 카메라를 그 격자와 함께 둔다 */
function useSeatCamera(grid: SeatGrid): [SeatCamera, (change: (camera: SeatCamera) => SeatCamera) => void] {
  const [view, setView] = useState(() => ({ grid, camera: FIT_CAMERA }));
  const camera = view.grid === grid ? view.camera : FIT_CAMERA;
  const update = useCallback(
    (change: (camera: SeatCamera) => SeatCamera): void =>
      setView((current) => ({ grid, camera: change(current.grid === grid ? current.camera : FIT_CAMERA) })),
    [grid],
  );
  return [camera, update];
}

export function SeatReplay({
  state,
  seatCount,
  playheadMs,
  highlight = [],
  columns,
  keep,
  sections,
  onSelectSections,
}: {
  state: Uint8Array;
  seatCount: number;
  playheadMs: number;
  highlight?: readonly number[];
  columns: EventColumns;
  keep: Uint8Array;
  /** 교차 필터의 구역 조건. undefined면 조건이 없다 */
  sections: readonly number[] | undefined;
  /** 구역 상자·[고르기 지우기]가 구역 조건을 바꾼다(undefined면 조건을 지운다) */
  onSelectSections: (sections: readonly number[] | undefined) => void;
}) {
  const { layout } = useLayout();
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const raster = useRef<MapRaster | null>(null);
  const gesture = useRef(IDLE_GESTURE);
  const [preview, setPreview] = useState<SeatBox | null>(null);
  const [layer, setLayer] = useState<SeatLayer>('state');
  const layerView = useLayerView(layer, columns, keep, seatCount, playheadMs);
  const legend = useMemo(() => seatLegend(), []);
  const highlightCount = useMemo(() => new Set(highlight).size, [highlight]);
  const grid = useMemo(() => seatGrid(seatCount, WIDTH, HEIGHT), [seatCount]);
  const [camera, updateCamera] = useSeatCamera(grid);
  const limits = cameraLimits(camera, grid);
  const seatSectionOf = useMemo(() => seatSections(columns, keep, seatCount), [columns, keep, seatCount]);
  const dimmed = useMemo(() => dimmedSeats(seatSectionOf, sections), [seatSectionOf, sections]);
  const dimCount = useMemo(() => dimmed.reduce((sum, value) => sum + value, 0), [dimmed]);
  const counts = useMemo(() => {
    const out: Record<number, number> = {
      [SEAT_STATE.EMPTY]: 0,
      [SEAT_STATE.HELD]: 0,
      [SEAT_STATE.PAYING]: 0,
      [SEAT_STATE.SOLD]: 0,
    };
    for (let i = 0; i < state.length; i += 1) out[state[i]] = (out[state[i]] ?? 0) + 1;
    return out;
  }, [state]);
  // 휴대폰은 끌기가 옮기기다(교차 필터가 없어 상자의 단일 포인터 길이 없다, 정본 §2.1)
  const gestureMode = layout === 'phone' ? 'pan' : 'box';

  useEffect(() => {
    const element = canvas.current;
    if (element === null) return;
    const ctx = element.getContext('2d');
    if (ctx === null) return;
    raster.current ??= createMapRaster(ctx);
    const map = raster.current;
    const looks =
      layerView.layer === 'state' ? seatLooks(state, dimmed, layerView.marks, highlight) : seatLooks(layerView.buckets, dimmed, null, highlight);
    // 재생 중에는 바뀐 좌석이 없는 프레임이 많다. 끌던 상자를 지울 때는 좌석이 그대로여도 다시 옮긴다
    if (!map.pixels.update(grid, camera, looks) && preview === null && !map.boxed) return;
    ctx.putImageData(map.image, 0, 0);
    map.boxed = preview !== null;
    if (preview !== null) {
      const x = Math.min(preview.x0, preview.x1);
      const y = Math.min(preview.y0, preview.y1);
      const w = Math.abs(preview.x1 - preview.x0);
      const h = Math.abs(preview.y1 - preview.y0);
      ctx.save();
      ctx.fillStyle = BOX_FILL;
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = BOX_STROKE;
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(x, y, w, h);
      ctx.restore();
    }
  }, [state, highlight, grid, camera, dimmed, preview, layerView]);

  // 휠은 포인터 자리를 기준으로 확대·축소한다. 전체 보기에서 축소 쪽이면 막지 않아 페이지가 스크롤된다(React onWheel로는 막지 못한다)
  useEffect(() => {
    const element = canvas.current;
    if (element === null) return;
    const onWheel = (event: WheelEvent): void => {
      const factor = wheelFactor(event.deltaY, event.deltaMode);
      if (factor === 1) return;
      if (factor < 1 && cameraLimits(camera, grid).atFit) return;
      event.preventDefault();
      const at = toPicture(element, event.clientX, event.clientY);
      updateCamera((current) => zoomCamera(current, factor, at.x, at.y, grid));
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [camera, grid, updateCamera]);

  /** 몸짓 계산이 낸 명령을 화면 상태로 옮긴다. 상자를 놓을 때 구역이 없으면 조건을 바꾸지 않는다 */
  const run = (commands: readonly SeatGestureCommand[]): void => {
    for (const command of commands) {
      if (command.type === 'preview') setPreview(command.box);
      else if (command.type === 'box') {
        setPreview(null);
        // 구역 있는 좌석이 없는 상자는 조건을 바꾸지 않는다(정본 §2.1 구역 상자)
        const picked = sectionsInBox(grid, camera, command.box, seatSectionOf);
        if (picked !== null) onSelectSections(picked);
      } else if (command.type === 'press') updateCamera((current) => centerCamera(current, command.x, command.y, grid));
      else if (command.type === 'pan') updateCamera((current) => panCamera(current, command.dx, command.dy, grid));
      else updateCamera((current) => zoomCamera(current, command.factor, command.x, command.y, grid));
    }
  };

  const onPointer = (type: SeatGestureInput['type']) => (event: PointerEvent<HTMLCanvasElement>) => {
    const element = event.currentTarget;
    // 포인터를 잡아 캔버스 밖에서 떼도 뗀 점까지 받는다
    if (type === 'down') element.setPointerCapture(event.pointerId);
    const at = toPicture(element, event.clientX, event.clientY);
    const result = seatGesture(gesture.current, { type, id: event.pointerId, x: at.x, y: at.y }, gestureMode);
    gesture.current = result.state;
    run(result.commands);
  };

  // 화살표는 좌석맵 묶음에 초점이 있을 때만 옮긴다. 옮길 곳이 없으면(전체 보기) 막지 않는다
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const step = ARROW_PAN[event.key];
    if (step === undefined || event.target !== event.currentTarget) return;
    const next = panCamera(camera, step.dx, step.dy, grid);
    if (next.tx === camera.tx && next.ty === camera.ty) return;
    event.preventDefault();
    updateCamera((current) => panCamera(current, step.dx, step.dy, grid));
  };

  // 표 몸통은 고른 레이어의 집계, 바닥은 어느 레이어든 '고른 영역 좌석'·'구역 조건 밖 좌석'이고 [상태]에만 '경합 표시 좌석'을 더한다(계획 §18.4)
  const tableRows: StepRow[] =
    layerView.layer === 'state' ? legend.map((item) => ({ label: item.label, count: counts[item.state] ?? 0 })) : layerView.rows;
  const tableFoot: StepRow[] = [
    { label: '고른 영역 좌석', count: highlightCount },
    { label: '구역 조건 밖 좌석', count: dimCount },
  ];
  if (layerView.layer === 'state') tableFoot.push({ label: '경합 표시 좌석', count: layerView.markCount });

  const help =
    layout === 'phone'
      ? '끌어서 옮깁니다. 누르면 그 자리를 가운데로 옮깁니다'
      : '끌어서 구역을 고릅니다. 누르면 그 자리를 가운데로 옮기고, 화살표로 옮깁니다';

  return (
    <section className="widget" aria-labelledby="fx-map-h">
      <div className="widget-head wrap">
        <h2 className="t-sm fw-b" id="fx-map-h">
          좌석 리플레이
        </h2>
        <span className="mono t-sm">{formatOffset(playheadMs)}</span>
        <div className="seg" role="group" aria-label="레이어">
          {LAYER_BUTTONS.map((item) => (
            <button
              key={item.layer}
              className="seg-item"
              type="button"
              aria-pressed={layer === item.layer}
              onClick={() => setLayer(item.layer)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="actions" role="group" aria-label="좌석맵 확대·축소">
          <button
            className="icon-btn icon-btn-sm"
            type="button"
            aria-label="확대"
            disabled={limits.atMax}
            onClick={() => updateCamera((current) => zoomCamera(current, ZOOM_STEP, WIDTH / 2, HEIGHT / 2, grid))}
          >
            <i className="ic ic-zoom-in" aria-hidden="true" />
          </button>
          <button
            className="icon-btn icon-btn-sm"
            type="button"
            aria-label="축소"
            disabled={limits.atFit}
            onClick={() => updateCamera((current) => zoomCamera(current, 1 / ZOOM_STEP, WIDTH / 2, HEIGHT / 2, grid))}
          >
            <i className="ic ic-zoom-out" aria-hidden="true" />
          </button>
          <button className="btn btn-ghost btn-sm" type="button" disabled={limits.atFit} onClick={() => updateCamera(() => FIT_CAMERA)}>
            전체 보기
          </button>
        </div>
        {sections !== undefined ? (
          <div className="row wrap" style={{ gap: 8, flexBasis: '100%' }}>
            <span className="t-xs">{conditionLabel(sections)}</span>
            <button className="btn btn-ghost btn-sm" type="button" onClick={() => onSelectSections(undefined)}>
              고르기 지우기
            </button>
          </div>
        ) : null}
      </div>
      <div className="widget-body col" style={{ gap: 10 }}>
        <div role="group" aria-label="좌석맵 보기" aria-describedby={HELP_ID} tabIndex={0} onKeyDown={onKeyDown} style={{ borderRadius: 6 }}>
          <canvas
            ref={canvas}
            width={WIDTH}
            height={HEIGHT}
            role="img"
            aria-label={`좌석 리플레이. ${formatOffset(playheadMs)}의 ${LAYER_TABLE[layer].name}입니다. ${tableRows.map((row) => `${row.label} ${row.count}석`).join(', ')}.`}
            style={{ display: 'block', width: '100%', height: 'auto', borderRadius: 6, touchAction: 'none' }}
            onPointerDown={onPointer('down')}
            onPointerMove={onPointer('move')}
            onPointerUp={onPointer('up')}
            onPointerCancel={onPointer('cancel')}
          />
        </div>
        <p className="t-xs muted" id={HELP_ID}>
          {help}
        </p>
        <div className="row wrap" style={{ gap: 12 }}>
          {layerLegend(layerView, legend).map((item) => (
            <span key={item.label} className="row t-xs muted" style={{ gap: 5 }}>
              <span
                aria-hidden="true"
                data-pattern={item.pattern}
                style={{ width: 12, height: 12, borderRadius: 2, border: '1px solid var(--border)', background: item.background }}
              />
              {item.label}
            </span>
          ))}
          <span className="row t-xs muted" style={{ gap: 5 }}>
            <span
              aria-hidden="true"
              style={{ width: 12, height: 12, borderRadius: 2, border: `2px solid ${HIGHLIGHT_STROKE}`, background: 'transparent' }}
            />
            고른 영역
          </span>
          {sections !== undefined ? (
            <span className="row t-xs muted" style={{ gap: 5 }}>
              <span
                aria-hidden="true"
                style={{ width: 12, height: 12, borderRadius: 2, border: '1px solid var(--border)', background: BACKGROUND }}
              />
              구역 조건 밖(흐림)
            </span>
          ) : null}
        </div>
        <ReplayTable
          caption={LAYER_TABLE[layer].caption}
          columns={[
            { key: 'label', label: LAYER_TABLE[layer].header, value: (row: StepRow) => row.label },
            { key: 'count', label: '좌석 수', value: (row: StepRow) => row.count.toLocaleString('ko-KR') },
          ]}
          rows={tableRows}
          foot={tableFoot}
        />
      </div>
    </section>
  );
}
