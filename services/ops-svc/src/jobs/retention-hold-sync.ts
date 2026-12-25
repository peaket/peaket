// 보전 표시 정비 작업(1분 [가정], ADR-0586): 서비스에 닿지 못한 걸기·풀기를 다시 보내고, 건 지 1년 [가정]이 지난 표시를 알린다.
// 파드마다 돌아도 된다: 걸기·풀기는 같은 값을 다시 보내도 같고, 경보는 표시마다 해마다 한 건이다. 로그에는 건수와 오류 이름만 싣는다.
import type { PlatformLogger } from '@peaket/platform';
import type { RetentionHolds } from '../modules/retention-holds/index.js';

export const RETENTION_HOLD_SYNC_INTERVAL_MS = 60_000;

export class RetentionHoldSyncJob {
  #timer: ReturnType<typeof setInterval> | undefined;
  #running = false;

  constructor(
    private readonly holds: Pick<RetentionHolds, 'syncPending' | 'remindOverdue'>,
    private readonly logger: Pick<PlatformLogger, 'warn'>,
  ) {}

  start(): void {
    if (this.#timer) return;
    this.#timer = setInterval(() => void this.runOnce(), RETENTION_HOLD_SYNC_INTERVAL_MS);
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
      const r = await this.holds.syncPending();
      if (r.failed > 0) this.logger.warn({ event: 'retention-hold-sync-failed', ...r }, '서비스에 닿지 못한 보전 표시가 남았다(다음 바퀴에 다시)');
      await this.holds.remindOverdue();
    } catch (err) {
      this.logger.warn({ event: 'retention-hold-sync-tick-failed', err: err instanceof Error ? err.name : 'unknown' }, '보전 표시 정비 한 바퀴가 실패했다(다음 바퀴에 다시)');
    } finally {
      this.#running = false;
    }
  }
}
