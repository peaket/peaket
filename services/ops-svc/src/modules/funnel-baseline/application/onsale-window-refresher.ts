// 대형·중형 온세일 윈도우 게이지 갱신(F-01-11-close 계획 §3.3).
// 60초마다 core에서 [지금 − 70분, 지금 + 24시간 + 70분 + 1ms)의 오픈 일정을 읽어 게이지 둘을 0/1로 맞춘다.
// - core 목록을 못 읽은 틱은 아무것도 바꾸지 않는다(이전 값 유지): 잠깐의 실패로 SEV3/SEV2가 서로 뒤집히지 않게 한다
// - ClickHouse를 쓰지 않는다(기준선 갱신과 분리)
import {
  ONSALE_WINDOW_AFTER_MS,
  ONSALE_WINDOW_BEFORE_MS,
  ONSALE_WINDOW_TICK_MS,
  ONSALE_WINDOW_UPCOMING_MS,
  isTicketOpenInProgress,
  type OnsaleWindowGauge,
  onsaleWindowState,
} from '../domain/onsale-window.js';
import type { OnsaleOpensSource } from '../domain/funnel-baseline.js';

export interface OnsaleWindowRefresherDeps {
  readonly opens: OnsaleOpensSource;
  readonly gauge: OnsaleWindowGauge;
  /** 벽시계(ms). 기본 Date.now */
  readonly now?: () => number;
}

export class OnsaleWindowRefresher {
  readonly #deps: OnsaleWindowRefresherDeps;
  readonly #now: () => number;
  #timer: ReturnType<typeof setInterval> | undefined;
  #running = false;

  constructor(deps: OnsaleWindowRefresherDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? Date.now;
  }

  /** 한 번 맞춘다. 거절하지 않는다(core 실패는 이전 값 유지) */
  async tick(): Promise<void> {
    if (this.#running) return;
    this.#running = true;
    try {
      const now = this.#now();
      // core는 반열린 구간이라 끝을 1ms 늘린다. 앞은 창 끝(T+60분) 뒤 여유까지, 뒤는 다가올 지평까지 본다
      const opens = await this.#deps.opens.list(now - (ONSALE_WINDOW_BEFORE_MS + ONSALE_WINDOW_AFTER_MS), now + ONSALE_WINDOW_UPCOMING_MS + ONSALE_WINDOW_BEFORE_MS + ONSALE_WINDOW_AFTER_MS + 1);
      const state = onsaleWindowState(opens, now);
      this.#deps.gauge.set(state.active, state.upcoming);
      this.#deps.gauge.setOpen(isTicketOpenInProgress(opens, now) ? 1 : 0, now);
    } catch {
      // 다음 틱에 다시 한다(이전 게이지 유지)
    } finally {
      this.#running = false;
    }
  }

  /** intervalMs마다 tick을 부른다(첫 틱은 intervalMs 뒤). 이미 돌면 아무것도 하지 않는다 */
  start(intervalMs: number = ONSALE_WINDOW_TICK_MS): void {
    if (this.#timer !== undefined) return;
    this.#timer = setInterval(() => void this.tick(), intervalMs);
    (this.#timer as { unref?: () => void }).unref?.();
  }

  stop(): void {
    if (this.#timer === undefined) return;
    clearInterval(this.#timer);
    this.#timer = undefined;
  }
}
