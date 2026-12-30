// 굿즈 주문 소식 알리기(ADR-0681). main.ts가 1분마다 부른다. 릴레이에는 알림을 넣는 DB 역할이 없다.
import type { Clock } from '@peaket/platform';
import { MERCH_NEWS_WINDOW_MS, type MerchOrderNews, type MerchOrderNewsStore, type MerchReturnRequest } from '../domain/merch-order-news.js';
import type { ShopLogger } from './shop-signals.js';

/** 한 바퀴에 보는 소식 수 [가정] */
const LIMIT = 10_000;

export interface MerchOrderNotifier {
  /** 같은 소식은 몇 번 불러도 알림이 한 번이다 */
  merchOrderUpdated(news: MerchOrderNews): Promise<void>;
}

export interface MerchReturnNotifier {
  /** 같은 요청은 몇 번 불러도 알림이 한 번이다 */
  merchReturnRequested(r: MerchReturnRequest): Promise<void>;
}

const keyOf = (n: MerchOrderNews): string => `${n.result}:${n.orderId}:${n.trackingNo ?? n.refundId ?? ''}`;

export class MerchOrderNotices {
  /** 이 파드가 이미 알린 소식. 바퀴마다 같은 주문을 다시 적으려 하지 않게 하고, 하루가 지난 것은 함께 버린다 */
  #told: ReadonlySet<string> = new Set();

  constructor(private readonly d: { store: MerchOrderNewsStore; clock: Clock; logger: Pick<ShopLogger, 'warn'> }) {}

  /** 하루 안에 생긴 소식을 산 사람에게, 반품 요청을 판매자에게 알린다. 알리지 못한 것은 다음 바퀴에 다시 본다 */
  async run(buyer: MerchOrderNotifier, seller: MerchReturnNotifier): Promise<void> {
    const sinceMs = this.d.clock.now() - MERCH_NEWS_WINDOW_MS;
    const told = new Set<string>();
    for (const news of await this.d.store.since(sinceMs, LIMIT)) await this.#once(told, keyOf(news), news.orderId, () => buyer.merchOrderUpdated(news));
    for (const r of await this.d.store.returnsRequestedSince(sinceMs, LIMIT)) await this.#once(told, `RETURN:${r.orderId}:${r.requestedAt.getTime()}`, r.orderId, () => seller.merchReturnRequested(r));
    this.#told = told;
  }

  async #once(told: Set<string>, key: string, orderId: string, tell: () => Promise<void>): Promise<void> {
    try {
      if (!this.#told.has(key)) await tell();
      told.add(key);
    } catch (err) {
      this.d.logger.warn({ kind: 'merch-order-notice', orderId, err: err instanceof Error ? err.name : 'unknown' }, '굿즈 주문 소식을 알리지 못했다(다음 바퀴에 다시 한다)');
    }
  }
}
