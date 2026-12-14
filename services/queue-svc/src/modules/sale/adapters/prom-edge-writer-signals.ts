// 쓰기 함수를 부른 결과의 지표(docs/observability.md §5 '엣지 매진 표시 신호'). 함수를 잇지 않은 환경에서도 모든 결과를 0으로 낸다.
import { Counter, type Registry } from '@peaket/platform';
import { EDGE_WRITER_RESULTS, type EdgeWriterResult } from './lambda-edge-sale-flags.js';

export class PromEdgeWriterSignals {
  readonly #calls = new Counter({ name: 'queue_edge_writer_calls_total', help: '엣지 매진 표시 쓰기 함수를 부른 결과', labelNames: ['result'] as const, registers: [] });

  constructor() {
    for (const result of EDGE_WRITER_RESULTS) this.#calls.inc({ result }, 0);
  }

  register(registry: Registry): void {
    registry.registerMetric(this.#calls);
  }

  called(result: EdgeWriterResult): void {
    this.#calls.inc({ result });
  }
}
