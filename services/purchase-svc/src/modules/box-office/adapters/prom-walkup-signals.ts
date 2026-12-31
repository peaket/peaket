// 매표소 지표(docs/features/box-office.md §10, docs/observability.md). 이름표에 회차·담당자·판매 번호를 싣지 않는다.
// 밀린 일의 값은 모든 파드가 같은 데이터베이스에서 읽으므로 경보식은 max()로 본다.
import { Counter, Gauge, type Registry } from '@peaket/platform';
import type { WalkupSignals } from '../domain/ports.js';

export class PromWalkupSignals implements WalkupSignals {
  readonly #opens = new Counter({ name: 'walkup_open_total', help: '매표소 열기 요청의 결과(result: opened 열림, blocked 온라인 판매가 남았거나 시각이 아니라 막힘)', labelNames: ['result'] as const, registers: [] });
  readonly #conflicts = new Counter({ name: 'walkup_sale_conflict_total', help: '매표소가 좌석을 놓친 수(stage: hold 잡기에서 겹침, payment 결제 시작에서 데이터베이스가 막음)', labelNames: ['stage'] as const, registers: [] });
  readonly #collecting = new Gauge({ name: 'walkup_collecting_oldest_seconds', help: '결제 결과를 가장 오래 모르는 매표소 판매의 나이(초). 없으면 0', registers: [] });
  readonly #refunding = new Gauge({ name: 'walkup_refund_oldest_seconds', help: '환불 결과를 가장 오래 모르는 매표소 판매의 나이(초). 없으면 0', registers: [] });
  readonly #refused = new Gauge({ name: 'walkup_refund_refused', help: '결제사가 거절해 돌려주지 못한 채 남은 매표소 환불 수', registers: [] });
  readonly #lateToOpen = new Gauge({ name: 'walkup_late_to_open_events', help: '파트너가 켰는데 입장 시작 1시간 전까지 매표소를 열지 못한 회차 수(공연 시작 전까지 센다)', registers: [] });

  readonly #bookerChecks = new Counter({ name: 'paper_exchange_booker_checks_total', help: '종이로 바꾸려고 예매자를 견준 결과(result: matched 맞음, mismatched 틀림, limited 여러 번 틀려 막힘)', labelNames: ['result'] as const, registers: [] });

  constructor() {
    // 처음 일이 생기기 전에도 경보식이 값을 보게 한다
    for (const result of ['opened', 'blocked'] as const) this.#opens.inc({ result }, 0);
    for (const result of ['matched', 'mismatched', 'limited'] as const) this.#bookerChecks.inc({ result }, 0);
    for (const stage of ['hold', 'payment'] as const) this.#conflicts.inc({ stage }, 0);
  }

  register(registry: Registry): this {
    for (const metric of [this.#opens, this.#conflicts, this.#collecting, this.#refunding, this.#refused, this.#lateToOpen, this.#bookerChecks]) registry.registerMetric(metric);
    return this;
  }

  opened(result: 'opened' | 'blocked'): void {
    this.#opens.inc({ result });
  }

  seatConflict(stage: 'hold' | 'payment'): void {
    this.#conflicts.inc({ stage });
  }

  bookerChecked(result: 'matched' | 'mismatched' | 'limited'): void {
    this.#bookerChecks.inc({ result });
  }

  backlog(q: Parameters<WalkupSignals['backlog']>[0]): void {
    this.#collecting.set(q.collectingOldestSeconds);
    this.#refunding.set(q.refundOldestSeconds);
    this.#refused.set(q.refusedRefunds);
    this.#lateToOpen.set(q.lateToOpenEvents);
  }
}
