// 파트너 긴급 공지 지표(ADR-0518, docs/observability.md §5). registers: []로 만들고 register(registry)로 서비스 레지스트리에 붙인다.
import { Counter, type Registry } from '@peaket/platform';

export class PromPartnerNoticeSignals {
  readonly #deliveryFailures = new Counter({
    name: 'ops_partner_notice_delivery_failures_total',
    help: '파트너 긴급 공지를 core-svc로 넘기지 못한 수(공지는 남고 고리가 다시 보낸다, ADR-0518)',
    registers: [],
  });

  /** AppModule partnerNotices.deliveryFailures에 넘기는 몫 */
  readonly deliveryFailures = { inc: (): void => this.#deliveryFailures.inc() };

  constructor() {
    // 처음 실패 전에도 경보식이 값을 보게 0을 미리 보인다
    this.#deliveryFailures.inc(0);
  }

  register(registry: Registry): this {
    registry.registerMetric(this.#deliveryFailures);
    return this;
  }
}
