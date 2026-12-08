// 공연 리포트 생성 작업(1분 [가정], docs/features/analytics.md §8.2 '생성 작업', OPS-250).
// 마감이 끝난 단계의 판을 만들고 리포트 버킷에 둔다. 한 바퀴씩만 돌고(겹친 틱은 건너뛴다) 실패해도 다음 바퀴에 다시 한다.
// main.ts는 reportsFromEnv가 켜라고 할 때만 start()한다(버킷·분석 ClickHouse가 없는 staging·prod·demo는 끈다).
import type { PlatformLogger } from '@peaket/platform';
import type { GenerateEventReports } from '../modules/reports/index.js';

export const EVENT_REPORT_GENERATE_TICK_MS = 60_000;

export interface EventReportGenerateJobOptions {
  readonly intervalMs?: number;
  readonly now?: () => number;
}

export class EventReportGenerateJob {
  #timer: ReturnType<typeof setInterval> | undefined;
  #running = false;
  readonly #intervalMs: number;
  readonly #now: () => number;

  constructor(
    private readonly generator: Pick<GenerateEventReports, 'runOnce'>,
    private readonly logger: PlatformLogger,
    o: EventReportGenerateJobOptions = {},
  ) {
    this.#intervalMs = o.intervalMs ?? EVENT_REPORT_GENERATE_TICK_MS;
    this.#now = o.now ?? Date.now;
  }

  start(): void {
    if (this.#timer) return;
    this.#timer = setInterval(() => void this.runOnce(), this.#intervalMs);
    this.#timer.unref?.();
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = undefined;
  }

  async runOnce(): Promise<void> {
    if (this.#running) return;
    this.#running = true;
    try {
      const r = await this.generator.runOnce(this.#now());
      if (r.made > 0 || r.failed > 0) this.logger.info({ event: 'event-report-generated', made: r.made, failed: r.failed }, '공연 리포트 판을 만들었다');
    } catch (err) {
      this.logger.warn({ event: 'event-report-generate-tick-failed', err: err instanceof Error ? err.name : 'unknown' }, '공연 리포트 생성 한 바퀴가 실패했다(다음 바퀴에 다시)');
    } finally {
      this.#running = false;
    }
  }
}
