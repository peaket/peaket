// 예매 제한 보낼 사본 작업 워커(10초 [가정], F-06-4 잔여 2026-12-03, ADR-0415, ops 0057 booking_restriction_dispatch).
// 승인 실행이 바로 보내지 못한 queue·purchase 사본을 DB에 남은 행대로 같은 판으로 다시 보낸다. 프로세스가 죽어도 다른 파드·다음 시작이 이어 간다.
// 한 바퀴씩만 돌고(겹치지 않게) 실패해도 다음 바퀴에 다시 한다. 파드 여럿이 함께 돌려도 행 잡기(SKIP LOCKED·claimed_until)가 한쪽만 보내게 한다.
// F-06-4 남은 몫(ADR-0422 결정 1): 보낸 뒤 같은 바퀴에서 두 곳 반영을 기다리는 예매 제한 승인을 마무리한다(Done, 또는 처리 기한 뒤 실행 실패).
// 이어서 난 결정을 팬의 소명 기록에 돌려준다(ADR-0625). 제한을 푼 소명은 두 곳 반영이 끝난 바퀴에 바로 나간다.
// 승인 상태는 EXECUTING일 때만 바꾸므로 파드 여럿이 함께 마무리해도 한 번이다.
import type { PlatformLogger } from '@peaket/platform';
import { RESTRICTION_DISPATCH_TICK_MS, type FraudActions } from '../modules/investigations/index.js';

export class RestrictionDispatchJob {
  #timer: ReturnType<typeof setInterval> | undefined;
  #running = false;

  constructor(
    private readonly actions: Pick<FraudActions, 'dispatchRestrictions' | 'settleRestrictionExecutions' | 'reportAppealResults'>,
    private readonly logger: PlatformLogger,
    private readonly now: () => number = () => Date.now(),
    private readonly intervalMs = RESTRICTION_DISPATCH_TICK_MS,
  ) {}

  start(): void {
    if (this.#timer) return;
    this.#timer = setInterval(() => void this.runOnce(), this.intervalMs);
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
      const t = await this.actions.dispatchRestrictions(this.now());
      if (t.failed > 0) this.logger.warn({ event: 'restriction-dispatch-failed', failed: t.failed, retried: t.retried }, '예매 제한 사본이 반영되지 않은 채 FAILED가 됐다(작업 워커가 계속 보낸다)');
      const s = await this.actions.settleRestrictionExecutions(this.now());
      if (s.failed > 0) this.logger.warn({ event: 'restriction-execution-deadline', failed: s.failed }, '예매 제한 승인이 처리 기한 안에 두 곳에 반영되지 않아 실행 실패가 됐다(CS 처리함 건)');
      await this.actions.reportAppealResults(this.now());
    } catch (err) {
      this.logger.warn({ event: 'restriction-dispatch-tick-failed', err: err instanceof Error ? err.name : 'unknown' }, '예매 제한 보낼 사본 한 바퀴가 실패했다(다음 바퀴에 다시)');
    } finally {
      this.#running = false;
    }
  }
}
