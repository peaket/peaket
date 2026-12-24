// 답변 뒤 14일 [가정] 자동 닫기(docs/data.md inquiry.closed_at, docs/features/README.md '고객 문의').
// ANSWERED 문의 가운데 answered_at + 14일이 지난 것을 CLOSED로 바꾸고 purge_at을 닫힌 시각 + 보관 햇수(ADR-0551)로 둔다.
// 서비스 파드의 짧은 반복(기본 10분 [가정])으로 돌며, 저장소의 조건부 UPDATE가 행마다 한 번만 닫으므로
// 여러 파드가 겹쳐 돌아도 결과가 같다(멱등). 한 번에 batch개씩 닫고, 남은 행이 있으면 이어서 닫는다.
import type { InquiryAutoCloseSignals, InquiryStore } from '../domain/ports.js';

export type { InquiryAutoCloseSignals } from '../domain/ports.js';

const DAY = 24 * 60 * 60 * 1000;

/** 답변 뒤 닫기까지 기다리는 기간 [가정](docs/data.md inquiry.closed_at) */
export const INQUIRY_AUTO_CLOSE_AFTER_MS = 14 * DAY;
/** 한 문장으로 닫는 묶음 크기 [가정]. 짧은 트랜잭션으로 잠금을 오래 쥐지 않는다 */
export const INQUIRY_AUTO_CLOSE_BATCH = 500;
/** 반복 간격 [가정]. 14일 경계를 분 단위로 맞출 필요는 없다 */
export const INQUIRY_AUTO_CLOSE_INTERVAL_MS = 10 * 60 * 1000;

export class NoopInquiryAutoCloseSignals implements InquiryAutoCloseSignals {
  autoClosed(_count: number): void {}
}

export interface InquiryAutoCloseDeps {
  readonly store: Pick<InquiryStore, 'closeAnsweredBefore'>;
  readonly now: () => number;
  readonly signals?: InquiryAutoCloseSignals;
  readonly batch?: number;
  readonly log?: (line: Record<string, unknown>, msg?: string) => void;
}

export interface InquiryAutoCloseReport {
  readonly closed: number;
  readonly cutoffMs: number;
}

export class InquiryAutoClose {
  #timer: NodeJS.Timeout | undefined;
  #running = false;

  constructor(private readonly d: InquiryAutoCloseDeps) {}

  start(intervalMs = INQUIRY_AUTO_CLOSE_INTERVAL_MS): void {
    if (this.#timer) return;
    this.#timer = setInterval(() => {
      if (this.#running) return;
      this.#running = true;
      void this.run()
        .catch((e: unknown) => this.d.log?.({ kind: 'support-inquiry-auto-close', error: e instanceof Error ? e.message : String(e) }, '문의 자동 닫기 실패(다음에 다시 한다)'))
        .finally(() => {
          this.#running = false;
        });
    }, intervalMs);
    this.#timer.unref?.();
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = undefined;
  }

  /** 한 바퀴. signal이 끊기면 다음 묶음을 시작하지 않고 지금까지 닫은 수를 돌려준다. */
  async run(signal?: AbortSignal): Promise<InquiryAutoCloseReport> {
    const nowMs = this.d.now();
    const cutoffMs = nowMs - INQUIRY_AUTO_CLOSE_AFTER_MS;
    const batch = this.d.batch ?? INQUIRY_AUTO_CLOSE_BATCH;
    let closed = 0;
    while (!signal?.aborted) {
      const n = await this.d.store.closeAnsweredBefore(cutoffMs, nowMs, batch);
      closed += n;
      if (n < batch) break;
    }
    if (closed > 0) {
      this.d.signals?.autoClosed(closed);
      this.d.log?.({ kind: 'support-inquiry-auto-close', closed, cutoffMs }, '답변 뒤 14일이 지난 문의를 닫았다');
    }
    return { closed, cutoffMs };
  }
}
