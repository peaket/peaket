// 오픈 전 대기실(로비)에 있던 사람들이 한꺼번에 받은 번호를 관제 1초 집계의 진입으로 센다(F-04-20, docs/streaming.md §4.1).
// 로비의 번호는 queue-svc 진입 Lua와 admission-ctrl 리더 가운데 먼저 온 쪽이 정해, 진입 요청을 세는 줄로는 잡히지 않는다.
// 그래서 번호가 정해졌다는 표시를 읽어 회차마다 한 건을 낸다. 파드마다 내도 eventKey가 같아 실시간 표는 한 번만 센다.
import type { Clock } from '@peaket/platform';
import type { EventSchedules, LobbyMarks, WithdrawnKeys } from './modules/entry/index.js';

/** 표시를 보는 주기 [가정]. 관제의 대기 인원이 로비 사람만큼 늦게 오르는 시간이기도 하다 */
export const LOBBY_COUNT_EVERY_MS = 2_000;

export interface LobbyEntryCounterDeps {
  readonly events: Pick<WithdrawnKeys, 'activeEvents'>;
  readonly schedules: EventSchedules;
  readonly marks: LobbyMarks;
  /** 집계에 낸다. 내지 못했으면 false(다음 주기에 다시 한다) */
  readonly report: (i: { eventId: string; size: number; openedAtMs: number }) => boolean;
  readonly clock: Clock;
  readonly everyMs?: number;
  readonly logger?: { warn(obj: object, msg?: string): void };
}

export class LobbyEntryCounter {
  #timer: NodeJS.Timeout | undefined;
  #running = false;
  /** 이 파드가 이미 낸 회차. 진행 중인 회차만 남긴다 */
  #reported = new Set<string>();

  constructor(private readonly d: LobbyEntryCounterDeps) {}

  async run(): Promise<void> {
    const now = this.d.clock.now();
    const active = await this.d.events.activeEvents(now);
    this.#reported = new Set(active.filter((id) => this.#reported.has(id)));
    for (const eventId of active) {
      if (this.#reported.has(eventId)) continue;
      try {
        if (await this.#settle(eventId, now)) this.#reported.add(eventId);
      } catch (err) {
        this.#warn(err, '로비가 받은 번호를 세지 못했다(다음 주기에 다시 한다)', eventId);
      }
    }
  }

  /** 이 회차를 더 볼 필요가 없으면 true */
  async #settle(eventId: string, now: number): Promise<boolean> {
    const schedule = await this.d.schedules.get(eventId);
    if (!schedule?.lobbyShuffle || now < schedule.opensAtMs) return false;
    const size = await this.d.marks.numbered(eventId);
    if (size === null) return false;
    return size === 0 || this.d.report({ eventId, size, openedAtMs: schedule.opensAtMs });
  }

  start(): void {
    if (this.#timer) return;
    this.#timer = setInterval(() => void this.#tick(), this.d.everyMs ?? LOBBY_COUNT_EVERY_MS);
    this.#timer.unref?.();
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = undefined;
  }

  async #tick(): Promise<void> {
    if (this.#running) return;
    this.#running = true;
    try {
      await this.run();
    } catch (err) {
      this.#warn(err, '로비 번호 세기 실패');
    } finally {
      this.#running = false;
    }
  }

  #warn(err: unknown, message: string, eventId?: string): void {
    this.d.logger?.warn({ ...(eventId ? { eventId } : {}), err: err instanceof Error ? err.message : String(err) }, message);
  }
}
