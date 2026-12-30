// 지급 묶음을 새로 보내지 않는 온세일 창(settlement §5.1 '온세일 때 미루기', ADR-0069 결정 10, ADR-0673).
// 일정을 읽지 못하면 마지막으로 읽은 일정으로 판정하고 지표를 센다(SEV3). 한 번도 읽지 못했으면 미루지 않는다: 지급이 막히는 쪽이 더 나쁘다.
import { onsaleWindowAt, type OnsaleOpen } from '@peaket/onsale-window';
import type { PayoutOnsaleWindow } from '../domain/ports.js';

export interface OnsaleOpensSource {
  opens(nowMs: number): Promise<readonly OnsaleOpen[]>;
}

export class OnsalePayoutWindow implements PayoutOnsaleWindow {
  #last: readonly OnsaleOpen[] = [];

  constructor(
    private readonly source: OnsaleOpensSource,
    private readonly onUnavailable: (e: unknown) => void,
  ) {}

  async endsAt(now: Date): Promise<Date | undefined> {
    const nowMs = now.getTime();
    try {
      this.#last = await this.source.opens(nowMs);
    } catch (e) {
      this.onUnavailable(e);
    }
    const window = onsaleWindowAt(this.#last, nowMs);
    return window && new Date(window.endMs);
  }
}
