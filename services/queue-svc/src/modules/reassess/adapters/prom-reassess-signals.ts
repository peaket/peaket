// queue-svc 재평가 격리 지표(F-04-21-consume, docs/streaming.md §9, docs/observability.md §5·§8).
// queue_reassess_isolations_total{result}: isolated·not_waiting·already_isolated·cap_reached. eventKey·대기표 해시는 라벨로 쓰지 않는다.
import { Counter, type Registry } from '@peaket/platform';
import type { IsolationResult } from '../domain/reassess.js';

const LABEL: Readonly<Record<IsolationResult, string>> = {
  ISOLATED: 'isolated',
  NOT_WAITING: 'not_waiting',
  ALREADY_ISOLATED: 'already_isolated',
  CAP_REACHED: 'cap_reached',
};

export class PromReassessSignals {
  readonly #isolations = new Counter({
    name: 'queue_reassess_isolations_total',
    help: '재평가 대기 격리 결과(result: isolated·not_waiting·already_isolated·cap_reached)',
    labelNames: ['result'] as const,
    registers: [],
  });

  register(registry: Registry): void {
    registry.registerMetric(this.#isolations);
  }

  isolation(result: IsolationResult | string): void {
    const label = (LABEL as Readonly<Record<string, string>>)[result];
    if (label !== undefined) this.#isolations.inc({ result: label });
  }
}
