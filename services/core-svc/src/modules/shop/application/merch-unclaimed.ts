// 현장 수령 미수령 자동 취소(ADR-0301 결정 5, P-T58, docs/planning/03 용어 '미수령'·§2.13 I2·I16).
// 정비 일 merch-unclaimed-cancel: 매일 10:00 KST [가정] 뒤(그 전이면 미룸), 은행 영업일(주말 건너뜀)에만 일한다. PAID 현장 수령 주문의 READY 항목 가운데
// 그 상품·그 회차의 마지막 시간대가 끝난 날 D의 다음 영업일이 오늘이거나 지났으면 취소하고 환급한다. 재고는 돌리지 않는다.
// 환급을 보내고 다시 부르는 일은 system-refunds.ts가 한다.
import { isBusinessDay, kstDateOf, kstMinuteOfDay } from '../domain/business-day.js';
import { UNCLAIMED_RUN_MINUTE_KST, unclaimedDue } from '../domain/merch-order.js';
import { type SystemRefundDeps, SystemRefunds } from './system-refunds.js';

/** 정비 일 이름 */
export const MERCH_UNCLAIMED_TASK = 'merch-unclaimed-cancel';
/** 한 번에 보는 항목 1,000건 [가정] */
const UNCLAIMED_BATCH = 1_000;

export type MerchUnclaimedDeps = SystemRefundDeps;

export class MerchUnclaimed {
  readonly #refunds: SystemRefunds;

  constructor(private readonly d: MerchUnclaimedDeps) {
    this.#refunds = new SystemRefunds(d);
  }

  /** 정비 일 본체. 10:00 KST 전이면 { deferred: true }, 영업일이 아니면 { skipped: 'not-business-day' } */
  async run(signal?: AbortSignal): Promise<{ deferred: true } | { skipped: 'not-business-day' } | { cancelled: number; refunds: number }> {
    const now = this.d.clock.now();
    if (kstMinuteOfDay(now) < UNCLAIMED_RUN_MINUTE_KST) return { deferred: true };
    if (!isBusinessDay(kstDateOf(now))) return { skipped: 'not-business-day' };
    let cancelled = 0;
    let refunds = 0;
    for (const c of await this.d.store.unclaimedCandidates(now, UNCLAIMED_BATCH)) {
      if (signal?.aborted) break;
      const due = c.items.filter((i) => unclaimedDue(i.lastSlotEndsAtMs, now));
      if (due.length === 0) continue;
      // 결과를 모르는 앞 환급이 있는 항목은 다음 영업일에도 대상이라 풀릴 때까지 날마다 다시 알린다
      const started = await this.#refunds.start(c.orderId, due.map((i) => i.itemId), 'UNCLAIMED');
      if (!started) continue;
      cancelled += started.itemIds.length;
      refunds++;
    }
    return { cancelled, refunds };
  }
}
