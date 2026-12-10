// support 문의 자동 닫기 지표. 지표는 registers: []로 만들고 register(registry)로 붙인다(PromNotifySignals와 같은 꼴).
import { Counter, type Registry } from '@peaket/platform';
import type { InquiryAutoCloseSignals } from '../domain/ports.js';

export class PromSupportInquirySignals implements InquiryAutoCloseSignals {
  readonly #autoClosed = new Counter({
    name: 'support_inquiry_auto_closed_total',
    help: '답변 뒤 14일 [가정]이 지나 자동으로 닫은 문의 수',
    registers: [],
  });

  register(registry: Registry): this {
    registry.registerMetric(this.#autoClosed);
    return this;
  }

  autoClosed(count: number): void {
    this.#autoClosed.inc(count);
  }
}
