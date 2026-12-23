// 차례 임박 웹 푸시 지표(docs/observability.md §5, ADR-0533)
import { Counter, type Registry } from '@peaket/platform';
import type { TurnAlertResult, TurnAlertSignals } from '../domain/turn-alert.js';

export class PromTurnAlertSignals implements TurnAlertSignals {
  readonly #total = new Counter({ name: 'queue_turn_alerts_total', help: '차례 임박 웹 푸시 신청을 처리한 수(result: handed core로 넘김, late 늦어서 버림, gone 이미 입장·취소, failed 넘기지 못해 다시 봄)', labelNames: ['result'] as const, registers: [] });

  register(registry: Registry): void {
    registry.registerMetric(this.#total);
  }

  count(result: TurnAlertResult, n: number): void {
    this.#total.inc({ result }, n);
  }
}
