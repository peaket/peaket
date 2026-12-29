// 위젯 그래프의 지난 값(openapi OpsWidgetHistory, ADR-0655). 위젯 조회만 싣고, 그 뒤의 점은 화면이 위젯 흐름의 값으로 잇는다.
// 그래서 선 이름은 위젯 값의 칸 이름과 같다. 빈 시각은 0이 아니라 null로 두어 그래프가 끊긴 자리를 보인다.
import type { WidgetHistory } from '../domain/widgets.js';

/** 그래프 점 간격 15초 [가정](15분 창에 61점) */
export const HISTORY_STEP_SECONDS = 15;

export interface HistoryRange {
  readonly fromMs: number;
  readonly toMs: number;
}
interface RangeSample {
  readonly metric: Readonly<Record<string, string>>;
  readonly values?: readonly (readonly [number, string])[];
}

/** 범위 쿼리의 답을 선마다 같은 길이의 점 배열로 편다. 답에 없는 선은 모두 null이다 */
export function widgetHistoryOf(samples: readonly RangeSample[], names: readonly string[], { fromMs, toMs }: HistoryRange): WidgetHistory {
  const length = Math.floor((toMs - fromMs) / (HISTORY_STEP_SECONDS * 1_000)) + 1;
  const lines: Record<string, (number | null)[]> = Object.fromEntries(names.map((name) => [name, new Array<number | null>(length).fill(null)]));
  for (const { metric, values } of samples) {
    const line = lines[metric.part ?? ''];
    if (!line) continue;
    for (const [atSeconds, raw] of values ?? []) {
      const index = Math.round((atSeconds * 1_000 - fromMs) / (HISTORY_STEP_SECONDS * 1_000));
      const v = Number(raw);
      if (index >= 0 && index < length && Number.isFinite(v)) line[index] = v;
    }
  }
  return { from: new Date(fromMs).toISOString(), stepSeconds: HISTORY_STEP_SECONDS, lines };
}
