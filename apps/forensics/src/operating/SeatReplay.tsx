// F-04-17 좌석 리플레이. 정본: docs/features/forensic-replay.md §2.1 '좌석맵 replay 변형'·§2.3·§3.4, d5 §7.17, d2 CMP-021 replay 변형.
// 색과 무늬를 함께 쓰고, 같은 집계를 표로도 보인다. 실제 회차 좌석 배치는 파일에 없어 좌석 번호 격자로 그린다.
// 표에는 상태별 좌석 수와 함께 지금 점등한 좌석 수('고른 영역 좌석')를 둔다(정본 §2.3, F-04-17 2차). 상태 행과 종류가 달라 표 바닥(tfoot)에 둔다.
// F-04-17 3차-가: 끌어서 구역 상자를 고르면 교차 필터 '구역' 조건이 되고(휴대폰은 끌기가 옮기기), 조건 밖 좌석은 흐리게 그린다.
// 확대·축소·옮기기는 소비자 웹 좌석맵과 같은 규칙이다(docs/frontend.md §5.2). 계산은 src/lib/replay/seat-view.ts에 있다.
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { SEAT_STATE, type EventColumns } from '../lib/forensics/events.ts';
import { useLayout } from '../lib/layout.ts';
import { formatOffset } from '../lib/replay/playback.ts';
import {
  cameraLimits,
  centerCamera,
  dimmedSeats,
  FIT_CAMERA,
  IDLE_GESTURE,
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
} from '../lib/replay/seat-view.ts';
import { seatLegend } from '../lib/replay/table.ts';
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
const BOX_STROKE = '#7aa7ff';
const BOX_FILL = 'rgba(122, 167, 255, 0.15)';
const ARROW_PAN: Record<string, { dx: number; dy: number }> = {
  ArrowRight: { dx: -PAN_STEP_RATIO * WIDTH, dy: 0 },
  ArrowLeft: { dx: PAN_STEP_RATIO * WIDTH, dy: 0 },
  ArrowDown: { dx: 0, dy: -PAN_STEP_RATIO * HEIGHT },
  ArrowUp: { dx: 0, dy: PAN_STEP_RATIO * HEIGHT },
};
const HELP_ID = 'fx-map-help';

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
  const gesture = useRef(IDLE_GESTURE);
  const [preview, setPreview] = useState<SeatBox | null>(null);
  const legend = useMemo(() => seatLegend(), []);
  const highlighted = useMemo(() => new Set(highlight), [highlight]);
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
    ctx.fillStyle = BACKGROUND;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    if (seatCount <= 0) return;
    const { scale, tx, ty } = camera;
    const size = grid.cell * scale;
    const patternOf = new Map(legend.map((item) => [item.state, item.pattern]));
    for (let seat = 0; seat < seatCount; seat += 1) {
      const left = (grid.originX + (seat % grid.columns) * grid.cell) * scale + tx;
      const top = (grid.originY + Math.floor(seat / grid.columns) * grid.cell) * scale + ty;
      if (left >= WIDTH || top >= HEIGHT || left + size <= 0 || top + size <= 0) continue;
      // 칸 좌표를 반올림해 칸 사이 틈이 생기지 않게 한다
      const x = Math.round(left);
      const y = Math.round(top);
      const w = Math.round(left + size) - x;
      const h = Math.round(top + size) - y;
      const value = state[seat] ?? SEAT_STATE.EMPTY;
      ctx.fillStyle = COLOR[value] ?? COLOR[SEAT_STATE.EMPTY];
      ctx.fillRect(x, y, w, h);
      drawPattern(ctx, patternOf.get(value) ?? 'solid', x, y, Math.min(w, h));
      if (dimmed[seat] === 1) {
        ctx.fillStyle = DIM_FILL;
        ctx.fillRect(x, y, w, h);
      }
      if (highlighted.has(seat) && w >= 2) {
        ctx.strokeStyle = HIGHLIGHT_STROKE;
        ctx.lineWidth = 2;
        ctx.strokeRect(x + 0.5, y + 0.5, Math.max(1, w - 1), Math.max(1, h - 1));
      }
    }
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
  }, [state, seatCount, legend, highlighted, grid, camera, dimmed, preview]);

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
            aria-label={`좌석 리플레이. ${formatOffset(playheadMs)}의 좌석 상태입니다. 빈 좌석 ${counts[SEAT_STATE.EMPTY]}석, 홀드 ${counts[SEAT_STATE.HELD]}석, 결제 중 ${counts[SEAT_STATE.PAYING]}석, 판매 ${counts[SEAT_STATE.SOLD]}석.`}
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
          {legend.map((item) => (
            <span key={item.state} className="row t-xs muted" style={{ gap: 5 }}>
              <span
                aria-hidden="true"
                data-pattern={item.pattern}
                style={{
                  width: 12,
                  height: 12,
                  borderRadius: 2,
                  border: '1px solid var(--border)',
                  background: COLOR[item.state] ?? COLOR[SEAT_STATE.EMPTY],
                }}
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
          caption="좌석 상태 요약(표로 보기)"
          columns={[
            { key: 'label', label: '상태', value: (row: { label: string }) => row.label },
            { key: 'count', label: '좌석 수', value: (row: { count: number }) => row.count.toLocaleString('ko-KR') },
          ]}
          rows={legend.map((item) => ({ label: item.label, count: counts[item.state] ?? 0 }))}
          foot={[
            { label: '고른 영역 좌석', count: highlighted.size },
            { label: '구역 조건 밖 좌석', count: dimCount },
          ]}
        />
      </div>
    </section>
  );
}
