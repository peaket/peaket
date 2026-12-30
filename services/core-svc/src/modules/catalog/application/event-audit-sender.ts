// 관제가 회차를 바꾼 기록(규모 올리기, 오픈 미루기)을 ops 감사 기록으로 보내는 공통 틀(ADR-0341 결정 7, docs/api/guidelines.md §8.1).
// 바꾼 요청이 커밋 뒤 한 번 보내고, core relay의 고리가 30분 [가정]마다 남은 것을 다시 보낸다.
// 응답 가르기와 횟수는 판매자 정보 변경 결정(seller-change-audits.ts)과 같다. 바꾼 요청의 응답은 바꾸지 않는다.
import { type Clock, Counter, Gauge, type PlatformLogger, type Registry } from '@peaket/platform';
import type { EventAuditRow, EventAuditStore } from '../domain/event-audit.js';
import { SellerChangeAuditRefused, type SellerChangeAuditSink } from '../domain/promoter-ports.js';
import { SELLER_CHANGE_AUDIT_BATCH } from '../domain/seller-change-audit.js';

export type EventAuditRecord = Parameters<SellerChangeAuditSink['send']>[0];

export interface EventAuditKind<Row> {
  /** 지표와 로그 이름의 앞머리. 예: event_scale_audit */
  readonly prefix: string;
  /** 사람이 읽을 이름. 예: 규모 올리기 */
  readonly label: string;
  recordOf(row: Row): EventAuditRecord;
}

export interface EventAuditDeps<Row extends EventAuditRow> {
  readonly store: EventAuditStore<Row>;
  readonly sink: SellerChangeAuditSink;
  readonly clock: Clock;
  readonly logger?: Pick<PlatformLogger, 'warn'> | undefined;
  readonly registry?: Registry | undefined;
}

export class EventAuditSender<Row extends EventAuditRow> {
  readonly #refused: Counter;
  readonly #failed: Gauge;
  readonly #oldest: Gauge;

  constructor(
    private readonly kind: EventAuditKind<Row>,
    private readonly d: EventAuditDeps<Row>,
  ) {
    const { prefix, label } = kind;
    const refresh = () => this.#refresh();
    this.#refused = new Counter({ name: `${prefix}_refused_total`, help: `ops 감사 받기가 회차 ${label} 기록을 거절한 수`, registers: [] });
    this.#failed = new Gauge({ name: `${prefix}_failed`, help: `거절이 거듭돼 더 보내지 않는 회차 ${label} 기록 수`, registers: [], collect: refresh });
    this.#oldest = new Gauge({ name: `${prefix}_unsent_oldest_seconds`, help: `ops 감사로 아직 보내지 못한 가장 오래된 ${label}의 나이(초, 없으면 0)`, registers: [] });
    // 처음 일어나기 전에도 경보식이 값을 보게 0을 미리 보인다
    this.#refused.inc(0);
    this.#failed.set(0);
    this.#oldest.set(0);
    if (d.registry) this.register(d.registry);
  }

  register(registry: Registry): this {
    for (const m of [this.#refused, this.#failed, this.#oldest]) registry.registerMetric(m);
    return this;
  }

  /** 아직 보내지 못한 줄을 차례로 보낸다. 어떤 실패도 던지지 않는다 */
  async tick(limit: number = SELLER_CHANGE_AUDIT_BATCH): Promise<{ sent: number; refused: number; deferred: number }> {
    const out = { sent: 0, refused: 0, deferred: 0 };
    try {
      for (const row of await this.d.store.unsent(limit)) {
        out[await this.#send(row)] += 1;
      }
    } catch (err) {
      this.#warn(`${this.kind.prefix}_deferred`, undefined, err, `${this.kind.label} 감사 기록을 읽거나 적지 못했다(다음 차례에 다시 본다)`);
    }
    return out;
  }

  /** 한 줄을 보내고 결과를 적는다. 거절이 아닌 실패는 줄을 그대로 두어 다음 차례에 다시 보낸다 */
  async #send(row: Row): Promise<'sent' | 'refused' | 'deferred'> {
    const record = this.kind.recordOf(row);
    try {
      await this.d.sink.send(record);
    } catch (err) {
      if (!(err instanceof SellerChangeAuditRefused)) {
        this.#warn(`${this.kind.prefix}_deferred`, record.eventKey, err, `${this.kind.label} 감사 기록을 ops가 받지 못했다(다음 차례에 다시 보낸다)`);
        return 'deferred';
      }
      this.#refused.inc();
      const n = await this.d.store.refuse(row.id, new Date(this.d.clock.now()));
      this.d.logger?.warn({ event: 'ops_intake_refused', target: 'audit', eventKey: record.eventKey, kind: record.recordType, refusal: err.refusal, count: n.refusedCount, failed: n.failed }, `ops가 ${this.kind.label} 감사 기록을 거절했다`);
      return 'refused';
    }
    await this.d.store.markSent(row.id, new Date(this.d.clock.now()));
    return 'sent';
  }

  async #refresh(): Promise<void> {
    try {
      const b = await this.d.store.backlog();
      this.#failed.set(b.failed);
      this.#oldest.set(b.oldestUnsentAt ? Math.max(0, (this.d.clock.now() - b.oldestUnsentAt.getTime()) / 1000) : 0);
    } catch (err) {
      this.#warn(`${this.kind.prefix}_metrics_failed`, undefined, err, `${this.kind.label} 감사 지표를 읽지 못해 직전 값을 둔다`);
    }
  }

  #warn(event: string, eventKey: string | undefined, err: unknown, msg: string): void {
    this.d.logger?.warn({ event, ...(eventKey ? { eventKey } : {}), err: err instanceof Error ? err.name : 'unknown' }, msg);
  }
}
