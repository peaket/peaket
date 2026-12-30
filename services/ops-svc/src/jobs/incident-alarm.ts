// 인시던트 선언 경보 보내기(15초 [가정], ADR-0704). 선언하고 곧 증거 수집기가 데이터베이스 상태를 떠야 해서 간격이 짧다.
// 보낼 것은 부분 색인으로 찾아 평소에는 빈 조회 한 번이다. 보내지 못하면 다음 바퀴에 다시 보낸다.
import type { PlatformLogger } from '@peaket/platform';
import type { SendIncidentAlarms } from '../modules/incidents/index.js';

export const INCIDENT_ALARM_TICK_MS = 15_000;

export class IncidentAlarmJob {
  #timer: ReturnType<typeof setInterval> | undefined;
  #running = false;

  constructor(
    private readonly alarms: Pick<SendIncidentAlarms, 'runOnce'>,
    private readonly logger: PlatformLogger,
    private readonly intervalMs: number = INCIDENT_ALARM_TICK_MS,
  ) {}

  start(): void {
    this.#timer ??= setInterval(() => void this.runOnce(), this.intervalMs);
    this.#timer.unref?.();
  }

  stop(): void {
    clearInterval(this.#timer);
    this.#timer = undefined;
  }

  async runOnce(): Promise<void> {
    if (this.#running) return;
    this.#running = true;
    try {
      const sent = await this.alarms.runOnce();
      if (sent > 0) this.logger.info({ event: 'incident-alarm-sent', sent }, '인시던트 선언 경보를 보냈다');
    } catch (err) {
      this.logger.warn({ event: 'incident-alarm-failed', err: err instanceof Error ? err.name : 'unknown' }, '인시던트 선언 경보를 보내지 못했다(다음 바퀴에 다시)');
    } finally {
      this.#running = false;
    }
  }
}
