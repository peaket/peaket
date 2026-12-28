// 결제대금예치 맞추기(core-svc 릴레이의 리더 반복, ADR-0632). 볼 때가 된 주문마다 보낸 상품의 송장을 결제사에 알리고, 배송 완료와 구매 확정을 받아 적는다.
// 송장을 넣거나 고치면 저장소가 볼 때를 지금으로 당긴다. 주문 하나의 실패가 나머지를 막지 않는다.
import type { Clock } from '@peaket/platform';
import { ESCROW_RETRY_MS, type EscrowSnapshot, escrowUpdateOf, type MerchEscrowPort, type MerchEscrowStore } from '../domain/merch-escrow.js';
import type { ShopLogger } from './shop-signals.js';

/** 한 바퀴에 보는 주문 수 [가정] */
const BATCH = 50;

export class MerchEscrow {
  constructor(private readonly d: { store: MerchEscrowStore; escrow: MerchEscrowPort; clock: Clock; logger: Pick<ShopLogger, 'warn'> }) {}

  async tick(): Promise<{ synced: number; failed: number }> {
    let synced = 0;
    let failed = 0;
    for (const due of await this.d.store.due(this.d.clock.now(), BATCH)) {
      try {
        const snapshot = await this.d.escrow.sync(due.orderId, due.shipments);
        await this.d.store.apply(due.orderId, escrowUpdateOf(due, snapshot, this.d.clock.now()), this.d.clock.now());
        this.#warnAttention(due.orderId, snapshot);
        synced += 1;
      } catch (err) {
        failed += 1;
        this.d.logger.warn({ kind: 'merch-escrow-sync-failed', orderId: due.orderId, err: err instanceof Error ? err.name : 'unknown' }, '결제대금예치 거래를 맞추지 못했다(뒤에 다시 한다)');
        await this.d.store.postpone(due.orderId, this.d.clock.now() + ESCROW_RETRY_MS);
      }
    }
    return { synced, failed };
  }

  /** 사람이 볼 일 */
  #warnAttention(orderId: string, s: EscrowSnapshot): void {
    const { logger } = this.d;
    for (const x of s.shipments) if (x.rejectedCode) logger.warn({ kind: 'merch-escrow-shipment-rejected', severity: 'SEV3', orderId, itemId: x.itemId, code: x.rejectedCode }, '결제사가 송장을 받지 않았다. 구매가 자동으로 확정되지 않는다(택배사와 송장 번호를 확인한다, RB-19)');
    if (s.state === 'CANCEL_REQUESTED') logger.warn({ kind: 'merch-escrow-cancel-requested', severity: 'SEV3', orderId }, '구매자가 결제사에서 구매 취소를 신청했다(구매자와 판매자에게 확인한다, RB-19)');
    if (s.state === 'CANCELED') logger.warn({ kind: 'merch-escrow-canceled', severity: 'SEV2', orderId }, '우리가 취소하지 않은 주문의 예치 거래가 결제사에서 취소됐다(사람이 본다, RB-19)');
  }
}
