// F-04-18 봇 후보 산점도(CMP-079). 정본: docs/features/forensic-replay.md §2.1·§3.6, d5 §7.17.
// 가로는 first_hold_ms 로그 눈금(10ms~10s), 세로는 entropy(0~1)다. WebGL2가 없으면 2D 표본으로 그린다.
import { useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { CandidatePoint, PointBounds } from '../lib/replay/candidate.ts';
import {
  SAMPLE_CAP,
  SCATTER_X_MAX_MS,
  SCATTER_X_MIN_MS,
  map2dLabel,
  renderPlan,
  samplePoints,
  scatterPosition,
  webgl2Available,
} from '../lib/replay/chart-runtime.ts';

const WIDTH = 440;
const HEIGHT = 260;

/** 축·눈금·대체 그리기 안내를 2D 캔버스에 그린다. 점은 아래 점 캔버스(WebGL2 또는 2D)가 맡는다 */
function drawAxes(ctx: CanvasRenderingContext2D, fallback: boolean, total: number): void {
  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,0.18)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(40, 12);
  ctx.lineTo(40, HEIGHT - 32);
  ctx.lineTo(WIDTH - 10, HEIGHT - 32);
  ctx.stroke();
  ctx.fillStyle = 'rgba(224,228,236,0.75)';
  ctx.font = '10px sans-serif';
  const ticks: readonly [number, string][] = [
    [10, '10ms'],
    [100, '100ms'],
    [1_000, '1s'],
    [10_000, '10s'],
  ];
  for (const [value, label] of ticks) {
    const u = scatterPosition(value, 0).u;
    const x = 40 + u * (WIDTH - 50);
    ctx.fillText(label, x - 12, HEIGHT - 18);
  }
  for (const value of [0, 0.5, 1]) {
    const v = scatterPosition(10, value).v;
    const y = HEIGHT - 32 - v * (HEIGHT - 44);
    ctx.fillText(String(value), 14, y + 3);
  }
  if (fallback) ctx.fillText(`표본 ${Math.min(total, SAMPLE_CAP).toLocaleString('ko-KR')}점`, 46, 20);
  ctx.restore();
}

/** WebGL2가 없을 때 점을 2D로 그린다. 봇 점은 조금 크게 찍어 색만으로 가르지 않는다 */
function draw2dPoints(ctx: CanvasRenderingContext2D, points: readonly CandidatePoint[]): void {
  ctx.save();
  ctx.fillStyle = 'rgba(122,167,255,0.55)';
  for (const point of points) {
    const { u, v } = scatterPosition(point.x, point.y);
    if (!Number.isFinite(u) || !Number.isFinite(v)) continue;
    const x = 40 + u * (WIDTH - 50);
    const y = HEIGHT - 32 - v * (HEIGHT - 44);
    ctx.beginPath();
    ctx.arc(x, y, point.bot ? 2.8 : 2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (shader === null) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS) !== true) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

/** 점은 축에 나란한 네모라 가장자리 다듬기(화소마다 여러 번 그리기)를 끈다. GPU가 없는 기기에서 그 값이 크다(FX-T5). 문맥은 처음 만들 때의 선택을 따른다 */
const POINT_CONTEXT: WebGLContextAttributes = { antialias: false };

/** 점 캔버스에 한 번만 만드는 WebGL2 도구(문맥과 정점 버퍼). 셰이더 만들기는 그리기보다 훨씬 비싸다 */
type PointPainter = WebGL2RenderingContext;

/** 셰이더·프로그램·버퍼를 만들지 못하면 null을 돌려주어 화면이 2D 대체 그리기로 넘어가게 한다 */
function createPainter(canvas: HTMLCanvasElement): PointPainter | null {
  const gl = canvas.getContext('webgl2', POINT_CONTEXT);
  if (gl === null) return null;
  const vertex = compileShader(
    gl,
    gl.VERTEX_SHADER,
    '#version 300 es\nin vec2 position;\nvoid main(){ gl_Position = vec4(position, 0.0, 1.0); gl_PointSize = 2.6; }',
  );
  const fragment = compileShader(
    gl,
    gl.FRAGMENT_SHADER,
    '#version 300 es\nprecision mediump float;\nout vec4 color;\nvoid main(){ color = vec4(0.48, 0.65, 1.0, 0.62); }',
  );
  if (vertex === null || fragment === null) return null;
  const program = gl.createProgram();
  if (program === null) return null;
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  if (gl.getProgramParameter(program, gl.LINK_STATUS) !== true) return null;
  const buffer = gl.createBuffer();
  if (buffer === null) return null;
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  const location = gl.getAttribLocation(program, 'position');
  gl.enableVertexAttribArray(location);
  gl.vertexAttribPointer(location, 2, gl.FLOAT, false, 0, 0);
  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.clearColor(0.09, 0.1, 0.13, 1);
  gl.useProgram(program);
  return gl;
}

function paintPoints(gl: PointPainter, points: readonly CandidatePoint[]): void {
  const positions = new Float32Array(points.length * 2);
  let count = 0;
  for (const point of points) {
    const { u, v } = scatterPosition(point.x, point.y);
    if (!Number.isFinite(u) || !Number.isFinite(v)) continue;
    positions[count * 2] = u * 2 - 1;
    positions[count * 2 + 1] = v * 2 - 1;
    count += 1;
  }
  gl.bufferData(gl.ARRAY_BUFFER, positions.subarray(0, count * 2), gl.DYNAMIC_DRAW);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.drawArrays(gl.POINTS, 0, count);
}

/** 그림 x를 로그 눈금의 first_hold_ms로 되돌린다(그리기 좌표의 역함수) */
function toX(pixel: number): number {
  const position = Math.max(0, Math.min(1, (pixel - 40) / (WIDTH - 50)));
  return SCATTER_X_MIN_MS * (SCATTER_X_MAX_MS / SCATTER_X_MIN_MS) ** position;
}

/** 그림 y를 엔트로피(0~1, 위가 1)로 되돌린다 */
function toY(pixel: number): number {
  const position = Math.max(0, Math.min(1, (HEIGHT - 32 - pixel) / (HEIGHT - 44)));
  return position;
}

export function ScatterPlot({
  points,
  onSelect,
}: {
  points: readonly CandidatePoint[];
  onSelect: (bounds: PointBounds | null) => void;
}) {
  const pointCanvas = useRef<HTMLCanvasElement | null>(null);
  const labelCanvas = useRef<HTMLCanvasElement | null>(null);
  // undefined는 아직 만들지 않음, null은 이 기기에서 만들지 못함(2D 표본)
  const painter = useRef<PointPainter | null | undefined>(undefined);
  const dragStart = useRef<{ x: number; y: number } | null>(null);
  const [fallback, setFallback] = useState(false);

  // 패널의 aria-busy가 풀리는 화면에 새 점도 함께 나오게 그리기를 화면에 내기 전에 한다
  useLayoutEffect(() => {
    const pointElement = pointCanvas.current;
    const labelElement = labelCanvas.current;
    if (pointElement === null || labelElement === null) return;
    const ctx = labelElement.getContext('2d');
    if (ctx === null) return;
    const first = painter.current === undefined;
    if (painter.current === undefined) {
      painter.current = webgl2Available({ getContext: (name) => pointElement.getContext(name, POINT_CONTEXT) }) ? createPainter(pointElement) : null;
      setFallback(painter.current === null);
    }
    const gl = painter.current;
    const sampled = samplePoints(points, renderPlan(points.length, gl !== null));
    if (gl !== null) {
      paintPoints(gl, sampled);
      // 축은 점과 다른 캔버스에 있고 조건과 상관없어 처음 한 번만 그린다
      if (first) drawAxes(ctx, false, points.length);
      return;
    }
    ctx.clearRect(0, 0, WIDTH, HEIGHT);
    draw2dPoints(ctx, sampled);
    drawAxes(ctx, true, points.length);
  }, [points]);

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>): void => {
    const rect = event.currentTarget.getBoundingClientRect();
    dragStart.current = {
      x: ((event.clientX - rect.left) / rect.width) * WIDTH,
      y: ((event.clientY - rect.top) / rect.height) * HEIGHT,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLCanvasElement>): void => {
    const start = dragStart.current;
    dragStart.current = null;
    if (start === null) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const end = {
      x: ((event.clientX - rect.left) / rect.width) * WIDTH,
      y: ((event.clientY - rect.top) / rect.height) * HEIGHT,
    };
    // 한 축이라도 4px 안쪽이면 끌기가 아니라 누르기다. 누르면 고른 영역을 지운다.
    if (Math.abs(end.x - start.x) < 4 || Math.abs(end.y - start.y) < 4) {
      onSelect(null);
      return;
    }
    const x0 = toX(Math.min(start.x, end.x));
    const x1 = toX(Math.max(start.x, end.x));
    const y0 = toY(Math.max(start.y, end.y));
    const y1 = toY(Math.min(start.y, end.y));
    onSelect({ x0, x1, y0, y1 });
  };

  return (
    <div className="col" style={{ gap: 4 }}>
      <div style={{ position: 'relative', width: '100%' }}>
        <canvas
          ref={pointCanvas}
          width={WIDTH}
          height={HEIGHT}
          aria-hidden="true"
          style={{ display: 'block', width: '100%', height: 'auto', borderRadius: 6, background: '#171a21' }}
        />
        <canvas
          ref={labelCanvas}
          width={WIDTH}
          height={HEIGHT}
          role="img"
          aria-label={`봇 후보 산점도. 가로는 입장 확정에서 첫 홀드 시도까지(10ms~10s 로그 눈금), 세로는 포인터 이동 엔트로피입니다. 점 ${points.length.toLocaleString('ko-KR')}개.`}
          onPointerDown={onPointerDown}
          onPointerUp={onPointerUp}
          style={{ position: 'absolute', inset: 0, width: '100%', height: 'auto', touchAction: 'none' }}
        />
      </div>
      {fallback ? <p className="t-xs muted">{map2dLabel()}</p> : null}
    </div>
  );
}
