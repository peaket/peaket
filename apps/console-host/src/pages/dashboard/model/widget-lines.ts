// 위젯 그래프의 선. 처음에는 위젯 조회가 준 지난 15분(openapi OpsWidgetHistory)으로 채우고, 그 뒤로는 위젯 흐름의 값을 이어 붙인다.
// 선 이름은 위젯 값의 칸 이름과 같아서, 새 값에서 같은 이름의 칸을 읽으면 된다.
import { REALTIME_WINDOW_MS, RingChartData, type RealtimePoint } from '@peaket/ds/TimeSeriesChart';

export interface WidgetHistory {
  from: string;
  stepSeconds: number;
  lines: Readonly<Record<string, readonly (number | null)[]>>;
}

export type LinePoints = Readonly<Record<string, readonly RealtimePoint[]>>;

/** 흐름이 이만큼 끊겼다 이어지면 그 사이를 이어 그리지 않고 지난 값을 다시 받는다 */
export const LINE_GAP_MS = 30_000;

export class WidgetLines {
  readonly #data = new RingChartData();
  readonly #names: readonly string[];
  #lastAtMs: number;

  constructor({ from, stepSeconds, lines }: WidgetHistory) {
    this.#names = Object.keys(lines);
    const fromMs = Date.parse(from);
    this.#lastAtMs = fromMs;
    for (const [name, values] of Object.entries(lines)) {
      values.forEach((y, i) => this.#data.push(name, fromMs + i * stepSeconds * 1_000, y));
      this.#lastAtMs = Math.max(this.#lastAtMs, fromMs + (values.length - 1) * stepSeconds * 1_000);
    }
  }

  /** 흐름의 새 값을 잇는다. 이미 가진 시각보다 늦지 않은 값은 버린다. 원천이 끊긴 값은 빈 점이다 */
  push(value: { at?: string }): void {
    const atMs = Date.parse(value.at ?? '');
    if (!Number.isFinite(atMs) || atMs <= this.#lastAtMs) return;
    this.#lastAtMs = atMs;
    for (const name of this.#names) {
      const y = (value as Record<string, unknown>)[name];
      this.#data.push(name, atMs, typeof y === 'number' ? y : null);
    }
  }

  isBehind(value: { at?: string }): boolean {
    return Date.parse(value.at ?? '') - this.#lastAtMs > LINE_GAP_MS;
  }

  /** 그래프 창 안의 점 */
  points(): LinePoints {
    const fromMs = this.#lastAtMs - REALTIME_WINDOW_MS;
    return Object.fromEntries(this.#names.map((name) => [name, this.#data.pointsOf(name).filter((p) => p.x >= fromMs)]));
  }
}
