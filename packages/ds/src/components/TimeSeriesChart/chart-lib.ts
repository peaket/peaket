// 그래프 부품 둘(TimeSeriesChart·RealtimeChart)이 함께 쓰는 것: Chart.js 늦게 싣기와 선 색.

export type ChartTone = 'primary' | 'success' | 'baseline' | 'warning' | 'danger';

/** 선 색이 든 CSS 변수(키트 13절 차트 색) */
export const TONE_VAR: Record<ChartTone, string> = {
  primary: '--link',
  success: '--success',
  baseline: '--text-muted',
  warning: '--warning',
  danger: '--danger',
};

type ChartEngine = typeof import('./chart-engine');
let engine: Promise<ChartEngine> | null = null;

/** Chart.js를 그래프가 처음 보일 때 한 번만 싣는다 */
export function loadChart(): Promise<ChartEngine> {
  engine ??= import('./chart-engine');
  return engine;
}

/** 캔버스가 놓인 자리의 CSS 변수를 읽는 함수 */
export function cssReader(canvas: HTMLCanvasElement): (name: string) => string {
  const css = getComputedStyle(canvas);
  return (name) => css.getPropertyValue(name).trim();
}

/** #RRGGBB에 불투명도를 붙인다 */
export function withAlpha(color: string, alpha: number): string {
  if (/^#[0-9a-f]{6}$/i.test(color)) return `${color}${Math.round(alpha * 255).toString(16).padStart(2, '0')}`;
  return color;
}
