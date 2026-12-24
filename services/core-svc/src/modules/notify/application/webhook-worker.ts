// 웹훅 발송 워커. 5초 [가정]마다 보낼 때가 된 행을 처리한다. 리더 한 대만 돌리는 것은 배포 단계의 Lease 몫이다.
// 한 파드 안에서는 앞선 tick이 끝나기 전에 다음 tick을 시작하지 않는다(#running). 발송이 5초를 넘겨도
// 같은 행을 두 번 집지 않는다. 타이머는 unref라 프로세스 종료를 붙잡지 않는다.
import type { Clock } from '@peaket/platform';
import { WEBHOOK_DUE_BATCH, WebhookDispatcher } from './dispatcher.js';

export class WebhookWorker {
  #timer: NodeJS.Timeout | undefined;
  #running = false;

  constructor(
    private readonly dispatcher: WebhookDispatcher,
    private readonly clock: Clock,
    private readonly intervalMs = 5_000,
    private readonly log: (line: Record<string, unknown>) => void = (line) => console.log(JSON.stringify(line)),
  ) {}

  /** 워커를 켠다. 이미 켜져 있으면 아무것도 하지 않는다(두 번 불러도 타이머는 하나) */
  start(): void {
    if (this.#timer) return;
    this.#timer = setInterval(() => void this.tick(), this.intervalMs);
    this.#timer.unref?.();
  }

  /** 타이머만 끈다. 이미 도는 tick은 끝까지 간다(보내던 웹훅을 중간에 끊지 않는다) */
  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = undefined;
  }

  /** 보낼 때가 된 행을 한 묶음씩 비울 때까지 처리한다. 앞선 tick이 아직 돌고 있으면 이번은 건너뛴다 */
  async tick(): Promise<void> {
    if (this.#running) return;
    this.#running = true;
    try {
      let attempted: number;
      do {
        const result = await this.dispatcher.processDue(new Date(this.clock.now()));
        attempted = result.attempted;
        if (attempted > 0) this.log({ kind: 'webhook-worker', ...result });
      } while (attempted >= WEBHOOK_DUE_BATCH && this.#timer);
    } catch (e) {
      this.log({ kind: 'webhook-worker', error: e instanceof Error ? e.message : String(e) });
    } finally {
      this.#running = false;
    }
  }
}
