// 법정 자료 다시 뽑기 정비 작업(5분 [가정], control-tower §9 P7, F-03-8-ops-retry 감독 결정 R-1·R-2).
// 승인 순간 자료 주인이 죽어 APPROVED에 남은 요청을 같은 승인으로 다시 뽑는다. 모든 파드가 앱 안 타이머로 돌고,
// 판 번호 선점(DataRequests.retryExtractions)이 같은 건을 두 파드가 뽑지 않게 한다.
// 한 바퀴씩만 돌고(겹치지 않게) 실패해도 다음 바퀴에 다시 한다. 로그에는 건수와 오류 이름만 싣는다(요청 ID·대상자 값 없음).
import type { PlatformLogger } from '@peaket/platform';
import { DATA_REQUEST_RETRY_INTERVAL_MS, type DataRequests } from '../modules/compliance/index.js';

export class DataRequestExtractRetryJob {
  #timer: ReturnType<typeof setInterval> | undefined;
  #running = false;
  readonly #intervalMs: number;

  constructor(
    private readonly dataRequests: Pick<DataRequests, 'retryExtractions'>,
    private readonly logger: PlatformLogger,
    o: { readonly intervalMs?: number } = {},
  ) {
    this.#intervalMs = o.intervalMs ?? DATA_REQUEST_RETRY_INTERVAL_MS;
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
      const r = await this.dataRequests.retryExtractions();
      if (r.failed > 0) this.logger.warn({ event: 'data-request-extract-retry-failed', picked: r.picked, failed: r.failed }, '다시 뽑지 못한 법정 자료 요청이 APPROVED에 남았다(다음 바퀴에 다시)');
    } catch (err) {
      this.logger.warn({ event: 'data-request-extract-retry-tick-failed', err: err instanceof Error ? err.name : 'unknown' }, '법정 자료 다시 뽑기 한 바퀴가 실패했다(다음 바퀴에 다시)');
    } finally {
      this.#running = false;
    }
  }
}
