// 이 파드가 회차마다 좌석 저장소를 쓸 수 있는지 본다(ADR-0121 결정 2 '파드마다 판단한다', docs/features/seat-hold.md §9).
// admission-ctrl은 이 값이 1이면 그 회차의 입장 목표를 절반으로 줄이고, 값이 없으면 '입력 없음'으로 자동 조절을 멈춘다(ADR-0226 결정 4).
// 그래서 장애 때 1을 내는 것만으로는 모자라고, 멀쩡할 때도 회차마다 0을 계속 내야 한다.
// - 1초마다 회차 목록의 회차마다 세대 칸이 있는지 읽는다. 읽지 못하거나 세대 칸이 없으면(다시 만들기 전) 홀드도 503이므로 1이다.
// - 홀드가 503으로 끝나면 바로 1이다. 메모리가 가득 차면 읽기는 되고 쓰기만 실패하므로 읽기만으로는 알 수 없다.
import type { Clock } from '@peaket/platform';
import { SeatStoreUnavailable } from '../domain/hold.js';
import type { SeatExpiries, SeatRebuildTarget, SeatStore } from '../domain/ports.js';
import type { SeatAvailabilitySignals } from '../domain/seat-availability.js';

/** 확인 간격. 만료 반복이 회차 목록을 읽는 간격과 같다 */
export const SEAT_AVAILABILITY_TICK_MS = 1_000;
/** 홀드가 실패한 뒤 1을 지키는 가장 짧은 시간 [가정]. 제어 입력 긁기 간격(5초 [가정])보다 짧으면 긁기 사이에 0으로 돌아가 보이지 않는다 */
export const SEAT_UNAVAILABLE_MIN_MS = 5_000;

export interface SeatAvailabilityDeps {
  store: Pick<SeatExpiries, 'saleEvents'> & Pick<SeatRebuildTarget, 'isReady'>;
  signals: SeatAvailabilitySignals;
  clock: Clock;
}

/** 홀드를 잡는 세 길. 이 가운데 하나라도 저장소 장애로 끝나면 그 회차는 미루는 중이다 */
const HOLD_METHODS = ['hold', 'holdAuto', 'holdPriority'] as const;

export class SeatAvailability {
  /** 지금 지표를 내는 회차 */
  readonly #known = new Set<string>();
  /** 회차 → 홀드가 저장소 장애로 마지막으로 실패한 시각 */
  readonly #failedAt = new Map<string, number>();
  #timer: NodeJS.Timeout | undefined;
  #running: Promise<void> | undefined;

  constructor(private readonly deps: SeatAvailabilityDeps) {}

  /** 저장소의 홀드 결과를 듣는다. 저장소의 동작과 오류는 바꾸지 않는다 */
  listen<S extends Partial<Pick<SeatStore, (typeof HOLD_METHODS)[number]>>>(store: S): S {
    for (const name of HOLD_METHODS) {
      const original = store[name] as ((i: { eventId: string }, ...rest: unknown[]) => Promise<unknown>) | undefined;
      if (typeof original !== 'function') continue;
      const heard = async (i: { eventId: string }, ...rest: unknown[]): Promise<unknown> => {
        try {
          return await original.call(store, i, ...rest);
        } catch (err) {
          if (err instanceof SeatStoreUnavailable) this.#holdFailed(i.eventId);
          throw err;
        }
      };
      Object.defineProperty(store, name, { value: heard, configurable: true, writable: true });
    }
    return store;
  }

  /** 회차 목록의 회차만 1로 올린다. 토큰이 가리키는 아무 회차나 라벨로 만들지 않는다 */
  #holdFailed(eventId: string): void {
    if (!this.#known.has(eventId)) return;
    this.#failedAt.set(eventId, this.deps.clock.now());
    this.deps.signals.set(eventId, true);
  }

  /** 한 번 확인한다. 던지지 않는다 */
  async tick(): Promise<void> {
    const { store, signals, clock } = this.deps;
    let events: string[];
    try {
      events = await store.saleEvents();
    } catch {
      // 목록은 다른 샤드에 있을 수 있다. 못 읽어도 알던 회차는 계속 확인한다
      events = [...this.#known];
    }
    const listed = new Set(events);
    for (const id of [...this.#known]) {
      if (listed.has(id)) continue;
      this.#known.delete(id);
      this.#failedAt.delete(id);
      signals.forget(id);
    }
    await Promise.all(
      events.map(async (id) => {
        const ready = await store.isReady(id).catch(() => false);
        const failedAt = this.#failedAt.get(id);
        const holding = failedAt !== undefined && clock.now() - failedAt < SEAT_UNAVAILABLE_MIN_MS;
        if (!holding) this.#failedAt.delete(id);
        this.#known.add(id);
        signals.set(id, !ready || holding);
      }),
    );
  }

  /** 반복을 켠다. 앞 확인이 끝나지 않았으면 그 번은 건너뛴다 */
  start(): void {
    if (this.#timer) return;
    const run = (): void => {
      this.#running ??= this.tick().finally(() => (this.#running = undefined));
    };
    run();
    this.#timer = setInterval(run, SEAT_AVAILABILITY_TICK_MS);
    this.#timer.unref();
  }

  async stop(): Promise<void> {
    clearInterval(this.#timer);
    this.#timer = undefined;
    await this.#running;
  }
}
