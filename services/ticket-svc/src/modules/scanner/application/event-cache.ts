// 회차 하나의 비싼 집계를 짧게 들고 있는 캐시. 같은 회차를 여러 화면이 함께 물으면 저장소는 한 번만 읽는다.
import type { Clock } from '@peaket/platform';

const MAX_EVENTS = 4_096;

export class EventCache<T> {
  readonly #values = new Map<string, { until: number; value: T }>();
  readonly #loading = new Map<string, Promise<T>>();

  constructor(
    private readonly clock: Clock,
    private readonly ttlMs: number,
  ) {}

  /** 들고 있는 값이 살아 있으면 그 값, 아니면 load로 읽어 둔다. 읽기에 실패하면 들고 있지 않는다 */
  async read(eventId: string, load: () => Promise<T>): Promise<T> {
    const hit = this.#values.get(eventId);
    if (hit && this.clock.now() < hit.until) return hit.value;
    const running = this.#loading.get(eventId);
    if (running) return running;
    const loading = load()
      .then((value) => {
        this.#keep(eventId, value);
        return value;
      })
      .finally(() => this.#loading.delete(eventId));
    this.#loading.set(eventId, loading);
    return loading;
  }

  #keep(eventId: string, value: T): void {
    // 지웠다 다시 넣어 가장 오래전에 읽은 회차가 맨 앞에 오게 한다
    this.#values.delete(eventId);
    this.#values.set(eventId, { until: this.clock.now() + this.ttlMs, value });
    while (this.#values.size > MAX_EVENTS) {
      const oldest = this.#values.keys().next().value;
      if (oldest === undefined) return;
      this.#values.delete(oldest);
    }
  }
}
