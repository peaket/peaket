'use client';
// 팬 화면과 같은 그리기 엔진(SeatMapEngine, 메인 스레드)으로 그린 좌석맵. 끌면 움직이고 휠로 확대·축소하며, 구역을 누르면 그 구역으로 확대한다.
// 편집 문서를 팬 좌석맵 파일 모양(SeatMapColumns)으로 바꿔 decodeLayout을 지난 값을 준다(d5 §6.5 '미리보기', FE-T38 ④).
// createSeatMap은 파일 주소를 받아 blob: 주소가 CSP connect-src에 걸리므로 쓰지 않는다(ADR-0264 결정 27).
// 하위 경로(./engine·./layout)로 가져온다(뿌리는 Zod를 쓰는 Worker 메시지 정의까지 싣는다, 결정 42).
import { type CSSProperties, type RefObject, useEffect, useImperativeHandle, useRef } from 'react';
import { SeatMapEngine } from '@peaket/seatmap/engine';
import { LayoutError, type SeatMapColumnsFile } from '@peaket/seatmap/layout';
import type { EditorDoc } from '@/entities/seatmap';
import { previewColumns } from '../model/doc';

/** 지금 보이는 것. empty는 좌석이 없는 배치, error는 풀리지 않는 배치다(이 칸에만 알린다, 결정 40) */
export type PreviewLevel = 'overview' | 'zoomed' | 'seats' | 'empty' | 'error';

export interface PreviewHandle {
  zoomBy: (factor: number) => void;
  fit: () => void;
}

const WHEEL_FACTOR = 1.2;
/** 이만큼 움직이기 전에는 끌기가 아니라 누르기로 본다(px) */
const DRAG_MIN_PX = 4;

function engineFor(canvas: HTMLCanvasElement, doc: EditorDoc): SeatMapEngine {
  return new SeatMapEngine({
    ctx: canvas.getContext('2d') as never,
    width: canvas.clientWidth,
    height: canvas.clientHeight,
    dpr: window.devicePixelRatio || 1,
    theme: document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
    tierNames: Object.fromEntries(doc.priceTiers.map((t) => [t.tierId, t.name])),
    tierRank: doc.priceTiers.map((t) => t.tierId),
  });
}

/** 캔버스의 화소 수를 화면 크기에 맞춘다 */
function fitPixels(canvas: HTMLCanvasElement) {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(canvas.clientWidth * dpr);
  canvas.height = Math.round(canvas.clientHeight * dpr);
}

/** 문서를 담은 엔진. 좌석이 없거나 배치가 풀리지 않으면 그 까닭 */
function loadEngine(canvas: HTMLCanvasElement, doc: EditorDoc, version: number): SeatMapEngine | 'empty' | 'error' {
  const file = previewColumns(doc, version) as SeatMapColumnsFile | undefined;
  if (!file) return 'empty';
  const engine = engineFor(canvas, doc);
  try {
    engine.load(file);
    // 팔기 전이라 받을 재고가 없다. 모든 좌석이 비어 있는 것으로 그린다
    engine.hasState = true;
    return engine;
  } catch (e) {
    if (e instanceof LayoutError) return 'error';
    throw e;
  }
}

/** 끌기·휠·누르기를 엔진에 잇는다. 돌려준 함수가 모두 푼다 */
function bindGestures(canvas: HTMLCanvasElement, engine: SeatMapEngine, redraw: () => void): () => void {
  const off = new AbortController();
  let last: { x: number; y: number } | null = null;
  let travelled = 0;
  const at = (e: MouseEvent) => {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const release = () => {
    last = null;
    canvas.style.cursor = 'grab';
  };
  canvas.style.cursor = 'grab';
  // React의 onWheel은 스크롤을 막지 못한다(passive). 직접 걸어 좌석맵 위에서는 페이지가 함께 움직이지 않게 한다
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const p = at(e);
      engine.zoomBy(e.deltaY < 0 ? WHEEL_FACTOR : 1 / WHEEL_FACTOR, p.x, p.y);
      redraw();
    },
    { passive: false, signal: off.signal },
  );
  canvas.addEventListener(
    'pointerdown',
    (e) => {
      if (e.button !== 0) return;
      canvas.setPointerCapture(e.pointerId);
      last = { x: e.clientX, y: e.clientY };
      travelled = 0;
      canvas.style.cursor = 'grabbing';
    },
    { signal: off.signal },
  );
  canvas.addEventListener(
    'pointermove',
    (e) => {
      if (!last) return;
      const [dx, dy] = [e.clientX - last.x, e.clientY - last.y];
      travelled += Math.hypot(dx, dy);
      last = { x: e.clientX, y: e.clientY };
      engine.panBy(dx, dy);
      redraw();
    },
    { signal: off.signal },
  );
  canvas.addEventListener('pointerup', release, { signal: off.signal });
  canvas.addEventListener('pointercancel', release, { signal: off.signal });
  canvas.addEventListener(
    'click',
    (e) => {
      if (travelled >= DRAG_MIN_PX) return;
      const p = at(e);
      const section = engine.sectionAt(p.x, p.y);
      // 이미 좌석이 보이는 배율에서 누르면 그대로 둔다. 끌어 보던 자리를 잃지 않게 한다
      if (section < 0 || engine.level() === 'seats') return;
      engine.focusSection(section);
      redraw();
    },
    { signal: off.signal },
  );
  return () => off.abort();
}

interface PreviewCanvasProps {
  doc: EditorDoc;
  version: number;
  onLevel: (level: PreviewLevel) => void;
  ref?: RefObject<PreviewHandle | null>;
  style: CSSProperties;
}

export function PreviewCanvas({ doc, version, onLevel, ref, style }: PreviewCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const view = useRef<PreviewHandle | null>(null);

  useImperativeHandle(ref, () => ({ zoomBy: (factor) => view.current?.zoomBy(factor), fit: () => view.current?.fit() }), []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    fitPixels(canvas);
    const engine = loadEngine(canvas, doc, version);
    if (engine === 'empty' || engine === 'error') {
      onLevel(engine);
      return;
    }
    const redraw = () => {
      engine.draw();
      onLevel(engine.level() === 'seats' ? 'seats' : engine.zoom() > 1 ? 'zoomed' : 'overview');
    };
    const change = (move: () => void) => {
      move();
      redraw();
    };
    view.current = { zoomBy: (factor) => change(() => engine.zoomBy(factor)), fit: () => change(() => engine.fitAll()) };
    const unbind = bindGestures(canvas, engine, redraw);
    const resized = new ResizeObserver(() => {
      if (canvas.clientWidth === 0 || canvas.clientHeight === 0) return;
      const wasFit = engine.zoom() <= 1;
      fitPixels(canvas);
      engine.resize(canvas.clientWidth, canvas.clientHeight, window.devicePixelRatio || 1);
      if (wasFit) engine.fitAll();
      redraw();
    });
    resized.observe(canvas);
    redraw();
    return () => {
      resized.disconnect();
      unbind();
      view.current = null;
    };
  }, [doc, version, onLevel]);

  return <canvas ref={canvasRef} role="img" aria-label="좌석맵 미리보기. 끌면 움직이고 구역을 누르면 그 구역으로 확대합니다" style={{ display: 'block', width: '100%', background: 'var(--surface-muted)', borderRadius: 'var(--r-md)', ...style }} />;
}
