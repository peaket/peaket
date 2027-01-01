// 좌석 색 + 무늬(docs/design/tokens.json seat·pattern, docs/design/d2-design-system.md §1 '색만으로 가르지 않는다'·§5 대비, CMP-023, BUILD_ORDER HOT-110).
// 상태마다 색 토큰과 무늬를 함께 쓴다. 무늬는 좌석이 6 CSS px 이상일 때 그린다(그보다 작으면 보이지 않는다. 고를 수 있는 배율은 24px 이상, §5.11).
// 무늬 잉크: 체크(mine)·휠체어 아이콘은 그 모드의 glyph 토큰(토큰 설명), 빗금·X·점은 두 모드의 glyph 토큰(#ffffff·#16171b) 가운데 칠한 색과
// 대비가 큰 쪽이다. 같은 모드의 좌석 색만으로는 다크의 빗금·점이 3:1에 못 미쳐서다(2026-11-04 HOT-110, 모든 상태 3:1 이상을 시험한다).
import { color, pattern, seatColor, type SeatPattern, type SeatState } from '@peaket/ds/tokens';
import { FLAG } from './layout';
import { STATE } from './wire';

export type ColorMode = keyof typeof seatColor;

/** Canvas 2D에서 쓰는 것만(메인 스레드 캔버스·OffscreenCanvas 모두. 시험은 가짜로 바꾼다) */
export interface Ctx2D {
  fillStyle: string | CanvasGradient | CanvasPattern;
  strokeStyle: string | CanvasGradient | CanvasPattern;
  lineWidth: number;
  globalCompositeOperation?: string;
  font: string;
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  strokeRect(x: number, y: number, w: number, h: number): void;
  beginPath(): void;
  closePath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  arc(x: number, y: number, r: number, a0: number, a1: number): void;
  fill(): void;
  stroke(): void;
  fillText(text: string, x: number, y: number): void;
}

/** 무늬를 그리는 가장 작은 좌석 크기(CSS px) */
export const PATTERN_MIN_PX = 6;

/**
 * Worker 상태·플래그·내 선택 → 토큰 상태 이름. 판매 제외(EXCLUDED)가 가장 먼저이고, 판매·선택 불가(스냅샷 점유, 3)는 내가 골랐어도 판매 모양이다
 * (고른 사이 남이 판 좌석에 체크를 남기지 않는다). 내 좌석(mine)은 가능·다른 분 선택(서버는 내 홀드도 홀드로 보낸다)보다 앞선다.
 * 휠체어석은 가능할 때 wheelchair로 칠하고, 다른 상태에서는 그 상태로 칠한 뒤 휠체어 표시를 겹친다(drawSeat의 marks, CMP-023).
 */
export function seatState(state: number, attr: number, mine: boolean, recentlyReleased = false): SeatState {
  const flags = attr >> 4;
  if (flags & FLAG.EXCLUDED) return 'unavailable';
  if (state === STATE.SOLD || state === STATE.UNAVAILABLE) return 'sold';
  // 방금 놓은 좌석은 아직 스냅샷 비트가 HELD로 남아 있어도 풀린 좌석으로 보인다(다시 잡기 대기 30초)
  if (recentlyReleased) return 'recently-released';
  if (mine) return 'mine';
  if (state === STATE.HELD) return 'held-by-others';
  return flags & FLAG.WHEELCHAIR ? 'wheelchair' : 'available';
}

export interface SeatStyle {
  state: SeatState;
  /** 진한 테두리 색 */
  color: string;
  /** 연한 안쪽 배경색 */
  fill: string;
  pattern: SeatPattern;
  /** 무늬·표시를 그리는 진한 색 */
  ink: string;
}

/** WCAG 상대 휘도 대비. 색은 토큰 값처럼 #rrggbb 여섯 자리 꼴만 받는다 */
export function contrastRatio(a: string, b: string): number {
  const lum = (h: string) => {
    const v = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
    return 0.2126 * v[0]! + 0.7152 * v[1]! + 0.0722 * v[2]!;
  };
  const x = lum(a);
  const y = lum(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** #rrggbb 두 색을 섞는다(t=0이면 a, 1이면 b) */
function mixHex(a: string, b: string, t: number): string {
  const channel = (i: number) => {
    const av = parseInt(a.slice(i, i + 2), 16);
    const bv = parseInt(b.slice(i, i + 2), 16);
    return Math.round(av + (bv - av) * t)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${channel(1)}${channel(3)}${channel(5)}`;
}

/** 안쪽 배경을 상태 색으로 살짝 물들일 비율(연한 회색 계열 상태는 조금 더 진하게 남긴다) */
const FILL_MIX: Record<SeatState, number> = {
  available: 0.12,
  'held-by-others': 0.32,
  mine: 0.12,
  sold: 0.14,
  unavailable: 0.42,
  wheelchair: 0.12,
  'recently-released': 0.05,
};

/** 바탕과 안쪽 배경 양쪽에 3:1 이상이 되게, 밝은 상태 색은 글자색 쪽으로 섞어 진한 테두리로 만든다 */
function strongBorder(base: string, surface: string, fill: string, ink: string): string {
  for (let t = 0; t <= 1.0001; t += 0.1) {
    const mixed = mixHex(base, ink, t);
    if (contrastRatio(mixed, surface) >= 3 && contrastRatio(mixed, fill) >= 3) return mixed;
  }
  return ink;
}

/**
 * 상태 하나의 색·무늬·잉크를 고른다. 테두리는 상태 색(어두운 바탕에서도 3:1 이상이 되게 필요하면 글자색 쪽으로 섞는다),
 * 안쪽 배경은 그 상태 색을 바탕색에 아주 옅게 섞은 색, 무늬는 테두리와 같은 진한 색이다.
 */
export function seatStyle(s: SeatState, mode: ColorMode): SeatStyle {
  // 색은 상태와 모드로만 정해진다. 그리기는 좌석마다(한 구역 2,000석) 부르므로 대비를 매번 다시 재면 변경분 반영이 0.6~1.3초로 밀렸다(2026-12-25, S-T21)
  return (STYLES[mode][s] ??= makeSeatStyle(s, mode));
}

/** 한 번 고른 색을 상태·모드마다 쥔다 */
const STYLES: Record<ColorMode, Partial<Record<SeatState, SeatStyle>>> = { light: {}, dark: {} };

function makeSeatStyle(s: SeatState, mode: ColorMode): SeatStyle {
  const palette = seatColor[mode];
  const c = color[mode];
  const base = s === 'recently-released' ? palette.available : palette[s];
  const fill = mixHex(c.surface, base, FILL_MIX[s]);
  const border = strongBorder(base, c.surface, fill, c.text);
  return { state: s, color: border, fill, pattern: pattern.seat[s], ink: border };
}

/** 휠체어 표시: 바퀴(원)와 등받이(선) */
function wheelchairMark(ctx: Ctx2D, ink: string, sx: number, sy: number, q: number): void {
  ctx.strokeStyle = ink;
  ctx.beginPath();
  ctx.arc(sx + q / 4, sy + q / 3, q * 0.6, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(sx - q / 3, sy - q);
  ctx.lineTo(sx - q / 3, sy);
  ctx.stroke();
}

/** 시야 제한 표시: 채운 세모. 색을 못 가려도 모양으로 안다. 가운데에 다른 표시가 있으면 오른쪽 아래에 작게 둔다 */
function restrictedViewMark(ctx: Ctx2D, st: SeatStyle, sx: number, sy: number, q: number): void {
  const isCenterFree = st.pattern === 'solid' || st.pattern === 'outline';
  const h = isCenterFree ? q * 0.9 : q * 0.5;
  const x = isCenterFree ? sx : sx + q * 0.7;
  const y = isCenterFree ? sy : sy + q * 0.7;
  ctx.fillStyle = st.ink;
  ctx.beginPath();
  ctx.moveTo(x, y - h);
  ctx.lineTo(x + h, y + h * 0.7);
  ctx.lineTo(x - h, y + h * 0.7);
  ctx.closePath();
  ctx.fill();
}

/** 좌석의 속성 표시(상태와 겹쳐 그린다) */
export interface SeatMarks {
  /** 휠체어석인데 다른 상태로 칠했다 */
  readonly wheelchair?: boolean;
  readonly restrictedView?: boolean;
}

/** 투명한 구역 비트맵에서 좌석 하나를 지운다. 가장자리 반투명 화소가 덧칠할 때마다 진해지지 않게 반 화소 넓게 지운다 */
export function eraseSeat(ctx: Ctx2D, sx: number, sy: number, size: number): void {
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fillStyle = '#000000';
  ctx.beginPath();
  ctx.arc(sx, sy, size / 2 + 0.5, 0, Math.PI * 2);
  ctx.closePath();
  ctx.fill();
  ctx.globalCompositeOperation = 'source-over';
}

/**
 * 좌석 하나를 화면 좌표(sx, sy 중심, 지름 size CSS px)에 원으로 그린다(ctx는 DPR이 반영된 변환 상태여야 한다).
 * 사각형이 아니라 원인 까닭은 좌석이 50cm 칸의 80%(지름 40cm)일 때 이웃 좌석과 틈이 보이고, 상태가 색·무늬·글리프로
 * 구분되는 점 모양이 좌석 범례(CMP-023)·편집 캔버스(CMP-051)와 같기 때문이다.
 * marks는 상태 위에 겹쳐 그리는 속성이다
 */
export function drawSeat(ctx: Ctx2D, st: SeatStyle, sx: number, sy: number, size: number, marks: SeatMarks = {}): void {
  const r = size / 2;
  const lw = Math.max(1, Math.min(2.5, size * 0.12));
  // 1) 연한 안쪽 배경
  ctx.fillStyle = st.fill;
  ctx.beginPath();
  ctx.arc(sx, sy, r, 0, Math.PI * 2);
  ctx.closePath();
  ctx.fill();
  // 2) 무늬·표시(작은 좌석에서는 생략)
  if (size >= PATTERN_MIN_PX) {
    ctx.strokeStyle = st.ink;
    ctx.fillStyle = st.ink;
    ctx.lineWidth = Math.max(1, size / 12);
    const q = size / 3;
    switch (st.pattern) {
      case 'diagonal-hatch': // 빗금 한 줄(다른 분 선택)
        ctx.beginPath();
        ctx.moveTo(sx - q, sy + q);
        ctx.lineTo(sx + q, sy - q);
        ctx.stroke();
        break;
      case 'cross-hatch': // X(판매·선택 불가)
        ctx.beginPath();
        ctx.moveTo(sx - q, sy - q);
        ctx.lineTo(sx + q, sy + q);
        ctx.moveTo(sx + q, sy - q);
        ctx.lineTo(sx - q, sy + q);
        ctx.stroke();
        break;
      case 'solid-with-check': // 체크(내 좌석)
        ctx.beginPath();
        ctx.moveTo(sx - q, sy);
        ctx.lineTo(sx - q / 3, sy + q * 0.8);
        ctx.lineTo(sx + q, sy - q * 0.7);
        ctx.stroke();
        break;
      case 'dotted': // 가운데 점(판매 제외)
        ctx.beginPath();
        ctx.arc(sx, sy, Math.max(1, size / 10), 0, Math.PI * 2);
        ctx.fill();
        break;
      case 'solid-with-icon':
        wheelchairMark(ctx, st.ink, sx, sy, q);
        break;
      case 'solid':
      case 'outline':
        break;
    }
    if (marks.wheelchair && st.pattern !== 'solid-with-icon') wheelchairMark(ctx, st.ink, sx, sy, q);
    if (marks.restrictedView) restrictedViewMark(ctx, st, sx, sy, q);
  }
  // 3) 진한 테두리
  ctx.strokeStyle = st.color;
  ctx.lineWidth = lw;
  ctx.beginPath();
  ctx.arc(sx, sy, Math.max(0, r - lw / 2), 0, Math.PI * 2);
  ctx.closePath();
  ctx.stroke();
}
