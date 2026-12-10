// 예매 제한 집행 사본 다시 보내기 10분 [가정] 작업(Q-T59 ⑤, docs/data.md `q:rst`·`s:rst`).
// 장애 전환으로 대기열·구매 Redis 사본이 사라져도 ops DB의 ACTIVE 제한을 같은 판으로 다시 세운다.
// 실패는 다음 바퀴에 다시 하고, 한 바퀴가 실패해도 작업은 멈추지 않는다.
// 보낼 사본(ops 0057, ADR-0415)이 조립되면 직접 부르지 않고 같은 판으로 그 표에 다시 넣은 뒤 한 바퀴 보낸다(못 보낸 것은 RestrictionDispatchJob이 잇는다).
import type { PlatformLogger } from '@peaket/platform';
import type { FraudActions } from '../modules/investigations/index.js';

export const RESTRICTION_RESEND_INTERVAL_MS = 600_000;

export class RestrictionResendJob {
  #timer: ReturnType<typeof setInterval> | undefined;
  constructor(
    private readonly actions: Pick<FraudActions, 'resendRestrictions'>,
    private readonly logger: PlatformLogger,
    private readonly intervalMs = RESTRICTION_RESEND_INTERVAL_MS,
  ) {}

  start(): void {
    if (this.#timer) return;
    this.#timer = setInterval(() => {
      void this.actions
        .resendRestrictions()
        .then((r) => {
          if (r.failed > 0) this.logger.warn({ failed: r.failed, resent: r.resent }, '예매 제한 사본 다시 보내기 일부 실패');
        })
        .catch((err: unknown) => this.logger.warn({ err }, '예매 제한 사본 다시 보내기 실패'));
    }, this.intervalMs);
    this.#timer.unref?.();
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = undefined;
  }
}
