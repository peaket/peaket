// 예매 제한 보낼 사본 지표(F-06-4 잔여 2026-12-03, ADR-0415, ops 0057). registers: []로 만들고 register(registry)로 서비스 레지스트리에 붙인다.
// - ops_booking_restriction_dispatch_total{target,result}(카운터): 반영되면 applied, FAILED로 바뀌는 때 한 번 failed, 그 밖의 실패는 retry,
//   보내는 사이 더 큰 판이 들어와 옛 판의 결과를 적지 않은 것은 stale.
// - ops_booking_restriction_dispatch_backlog{state}(게이지): 작업 워커 한 바퀴 끝의 반영되지 않은 행 수(PENDING·FAILED).
// - ops_restriction_executions_total{kind,result}(카운터, ADR-0422 결정 1): 예매 제한 승인 실행이 두 곳 반영으로 끝남(done)·기다림(waiting)·실행 실패(failed).
import { Counter, Gauge, type Registry } from '@peaket/platform';
import type { RestrictionCopyTarget, RestrictionDispatchSignals, RestrictionExecutionSignals } from '../domain/ports.js';

export class PromRestrictionDispatchSignals implements RestrictionDispatchSignals, RestrictionExecutionSignals {
  readonly #dispatch = new Counter({ name: 'ops_booking_restriction_dispatch_total', help: '예매 제한 집행 사본 보내기 결과 수(applied·retry·failed·stale, ADR-0415)', labelNames: ['target', 'result'], registers: [] });
  readonly #backlog = new Gauge({ name: 'ops_booking_restriction_dispatch_backlog', help: '반영되지 않은 예매 제한 보낼 사본 행 수(PENDING·FAILED, ADR-0415)', labelNames: ['state'], registers: [] });
  readonly #executions = new Counter({ name: 'ops_restriction_executions_total', help: '예매 제한 승인 실행 결과 수(done·waiting·failed, ADR-0422)', labelNames: ['kind', 'result'], registers: [] });

  execution(kind: 'FRAUD_ACTION' | 'BOOKING_RESTRICTION', result: 'done' | 'waiting' | 'failed'): void {
    this.#executions.inc({ kind, result });
  }

  dispatch(target: RestrictionCopyTarget, result: 'applied' | 'retry' | 'failed' | 'stale'): void {
    this.#dispatch.inc({ target, result });
  }

  backlog(b: { readonly pending: number; readonly failed: number }): void {
    this.#backlog.set({ state: 'PENDING' }, b.pending);
    this.#backlog.set({ state: 'FAILED' }, b.failed);
  }

  register(registry: Registry): this {
    registry.registerMetric(this.#dispatch);
    registry.registerMetric(this.#backlog);
    registry.registerMetric(this.#executions);
    return this;
  }
}
