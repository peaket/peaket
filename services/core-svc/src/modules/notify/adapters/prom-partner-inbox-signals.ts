// 파트너 알림함 지표 partner_inbox_created_total{kind}(docs/features/notify.md §11). 새로 생긴 줄만 센다.
// 이름표는 종류뿐이다. 판매자 ID·공연 ID를 넣지 않는다.
import { Counter, type Registry } from '@peaket/platform';
import type { PartnerInboxKind, PartnerInboxSignals } from '../domain/partner-inbox.js';

export class PromPartnerInboxSignals implements PartnerInboxSignals {
  readonly #created = new Counter({ name: 'partner_inbox_created_total', help: '파트너 콘솔 알림함에 새로 생긴 알림 수(kind: 종류). 겹쳐서 넣지 않은 것은 세지 않는다', labelNames: ['kind'] as const, registers: [] });

  created(kind: PartnerInboxKind): void {
    this.#created.inc({ kind });
  }

  register(registry: Registry): this {
    registry.registerMetric(this.#created);
    return this;
  }
}
