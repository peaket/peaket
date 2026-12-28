// 반품의 뒷일(ADR-0628): 확인된 반품의 환급 만들기, 늦은 반품을 CS에 넘기기, CS의 판단 적기, 팬에게 알리기.
// 환급을 결제사에 보내고 다시 부르는 일은 MerchRefundRetry가 한다(merch_refund kind RETURN).
import { type Clock, uuidv7 } from '@peaket/platform';
import { type MerchReturnFact, type MerchReturnStore, RETURN_NOTICE_WINDOW_MS, type ReturnDecision, type ReturnUpdate } from '../domain/merch-return.js';
import type { ShopLogger } from './shop-signals.js';

/** 한 바퀴에 보는 주문·반품 수 [가정] */
const BATCH = 100;

export interface ReturnNotices {
  /** 같은 소식은 몇 번 불러도 알림이 한 번이다 */
  returnUpdated(u: ReturnUpdate): Promise<void>;
}

export class MerchReturns {
  constructor(private readonly d: { store: MerchReturnStore; clock: Clock; logger: Pick<ShopLogger, 'warn'> }) {}

  /** 릴레이 리더의 한 바퀴. 주문 하나의 실패가 나머지를 막지 않는다 */
  async tick(): Promise<{ refunds: number; cases: number }> {
    let refunds = 0;
    for (const orderId of await this.d.store.ordersToRefund(BATCH)) {
      try {
        if (await this.d.store.openRefund(orderId, uuidv7(this.d.clock), this.d.clock.now())) refunds += 1;
      } catch (err) {
        this.d.logger.warn({ kind: 'merch-return-refund', orderId, err: err instanceof Error ? err.name : 'unknown' }, '반품 환급을 만들지 못했다(다음 바퀴에 다시 한다)');
      }
    }
    const now = this.d.clock.now();
    return { refunds, cases: (await this.d.store.openDelayCases(now, BATCH)) + (await this.d.store.openLateRefundCases(now, BATCH)) };
  }

  find(itemId: string): Promise<MerchReturnFact | undefined> {
    return this.d.store.find(itemId);
  }

  decide(itemId: string, decision: ReturnDecision): Promise<'OK' | 'NOT_FOUND' | 'CONFLICT'> {
    return this.d.store.decide({ itemId, decision, nowMs: this.d.clock.now() });
  }

  /** 하루 안에 생긴 소식을 알린다. 알림이 실패한 소식은 다음 바퀴에 다시 본다 */
  async notify(notices: ReturnNotices): Promise<void> {
    for (const u of await this.d.store.updatesSince(this.d.clock.now() - RETURN_NOTICE_WINDOW_MS, 1_000)) {
      try {
        await notices.returnUpdated(u);
      } catch (err) {
        this.d.logger.warn({ kind: 'merch-return-notice', orderId: u.orderId, err: err instanceof Error ? err.name : 'unknown' }, '반품 소식을 알리지 못했다(다음 바퀴에 다시 한다)');
      }
    }
  }
}
