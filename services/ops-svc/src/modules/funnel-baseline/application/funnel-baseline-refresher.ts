// 퍼널 기준선 게이지 갱신(OPS-140, 계획 docs/review/plans/F-01-11-s4.md §3.3 '도는 법'·'실패 동작').
// 틱마다 core에서 오픈 시각이 [지금 − 90분, 지금 + 30분]인 회차를 읽는다. 새 회차는 골드에서 기준선을 한 번 구해 게이지로 내고(다시 묻지 않는다),
// 목록에서 빠진 회차의 두 시계열은 지운다.
// - core 목록을 못 읽은 틱은 아무것도 바꾸지 않는다(이미 낸 게이지 유지)
// - 골드를 못 읽은 회차는 게이지를 내지 않고 다음 틱에 다시 묻는다(기본값을 지어내 '골드에서 읽음'처럼 보이지 않게. 규칙이 게이지 없음을 0.8로 메운다)
// - 규모가 없는(null) 회차는 골드를 묻지 않고 기본값이다
import {
  BASELINE_WINDOW_AFTER_MS,
  BASELINE_WINDOW_BEFORE_MS,
  type BaselineGauge,
  type BaselineRatios,
  type BaselineSource,
  chooseBaseline,
  FUNNEL_TRANSITIONS,
  type OnsaleOpensSource,
  openDateOf,
} from '../domain/funnel-baseline.js';

export interface FunnelBaselineRefresherDeps {
  readonly opens: OnsaleOpensSource;
  readonly baselines: BaselineSource;
  readonly gauge: BaselineGauge;
  /** 벽시계(ms). 기본 Date.now */
  readonly now?: () => number;
}

export class FunnelBaselineRefresher {
  readonly #deps: FunnelBaselineRefresherDeps;
  readonly #now: () => number;
  /** 게이지를 낸 회차와 그 값 */
  readonly #known = new Map<string, BaselineRatios>();
  #timer: ReturnType<typeof setInterval> | undefined;
  #running = false;

  constructor(deps: FunnelBaselineRefresherDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? Date.now;
  }

  /** 한 번 맞춘다. 거절하지 않는다 */
  async tick(): Promise<void> {
    if (this.#running) return;
    this.#running = true;
    try {
      await this.#refresh();
    } catch {
      // 다음 틱에 다시 한다
    } finally {
      this.#running = false;
    }
  }

  /** intervalMs마다 tick을 부른다(첫 틱은 intervalMs 뒤). 이미 돌면 아무것도 하지 않는다 */
  start(intervalMs: number): void {
    if (this.#timer !== undefined) return;
    this.#timer = setInterval(() => void this.tick(), intervalMs);
    (this.#timer as { unref?: () => void }).unref?.();
  }

  stop(): void {
    if (this.#timer === undefined) return;
    clearInterval(this.#timer);
    this.#timer = undefined;
  }

  async #refresh(): Promise<void> {
    const now = this.#now();
    let opens;
    try {
      // core는 반열린 구간 [from, to)라 끝을 1ms 늘려 지금 + 30분을 넣는다
      opens = await this.#deps.opens.list(now - BASELINE_WINDOW_BEFORE_MS, now + BASELINE_WINDOW_AFTER_MS + 1);
    } catch {
      return;
    }
    const inWindow = new Set(opens.map((o) => o.eventId));
    for (const eventId of [...this.#known.keys()]) {
      if (inWindow.has(eventId)) continue;
      this.#deps.gauge.remove(eventId);
      this.#known.delete(eventId);
    }
    for (const open of opens) {
      if (this.#known.has(open.eventId)) continue;
      let ratios: BaselineRatios;
      if (open.scale === null) {
        ratios = chooseBaseline([]);
      } else {
        try {
          ratios = chooseBaseline(await this.#deps.baselines.medians({ scale: open.scale, openDate: openDateOf(open.opensAtMs) }));
        } catch {
          continue;
        }
      }
      for (const transition of FUNNEL_TRANSITIONS) this.#deps.gauge.set(open.eventId, transition, ratios[transition]);
      this.#known.set(open.eventId, ratios);
    }
  }
}
