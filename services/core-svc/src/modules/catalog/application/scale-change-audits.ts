// 회차 규모 올리기를 ops 감사 기록으로 보낸다(POL-030, ADR-0341 결정 7, docs/api/guidelines.md §8.1).
// 규모를 올린 요청이 커밋 뒤 한 번 보내고, core relay의 고리(scale-change-audit-send)가 30분 [가정]마다 남은 것을 다시 보낸다.
// 응답 가르기와 횟수는 판매자 정보 변경 결정(seller-change-audits.ts)과 같다. 규모 올리기의 응답은 바꾸지 않는다.
import { Inject, Injectable, Optional } from '@nestjs/common';
import { CLOCK, type Clock, Counter, Gauge, METRICS_REGISTRY, PLATFORM_LOGGER, type PlatformLogger, type Registry } from '@peaket/platform';
import { SELLER_CHANGE_AUDIT_SINK, SellerChangeAuditRefused, type SellerChangeAuditSink } from '../domain/promoter-ports.js';
import { SCALE_CHANGE_AUDIT_STORE, scaleChangeAuditRecord, type ScaleChangeAuditStore, type ScaleChangeRow } from '../domain/scale-change-audit.js';
import { SELLER_CHANGE_AUDIT_BATCH } from '../domain/seller-change-audit.js';

type AuditLogger = Pick<PlatformLogger, 'warn'>;

@Injectable()
export class ScaleChangeAudits {
  readonly #refused = new Counter({ name: 'event_scale_audit_refused_total', help: 'ops 감사 받기가 회차 규모 올리기 기록을 거절한 수', registers: [] });
  readonly #failed: Gauge;
  readonly #oldest: Gauge;

  constructor(
    @Inject(SCALE_CHANGE_AUDIT_STORE) private readonly store: ScaleChangeAuditStore,
    @Inject(SELLER_CHANGE_AUDIT_SINK) private readonly sink: SellerChangeAuditSink,
    @Inject(CLOCK) private readonly clock: Clock,
    @Optional() @Inject(PLATFORM_LOGGER) private readonly logger?: AuditLogger,
    @Optional() @Inject(METRICS_REGISTRY) registry?: Registry,
  ) {
    const refresh = () => this.#refresh();
    this.#failed = new Gauge({ name: 'event_scale_audit_failed', help: '거절이 거듭돼 더 보내지 않는 회차 규모 올리기 기록 수', registers: [], collect: refresh });
    this.#oldest = new Gauge({ name: 'event_scale_audit_unsent_oldest_seconds', help: 'ops 감사로 아직 보내지 못한 가장 오래된 규모 올리기의 나이(초, 없으면 0)', registers: [] });
    // 처음 일어나기 전에도 경보식이 값을 보게 0을 미리 보인다
    this.#refused.inc(0);
    this.#failed.set(0);
    this.#oldest.set(0);
    if (registry) this.register(registry);
  }

  register(registry: Registry): this {
    for (const m of [this.#refused, this.#failed, this.#oldest]) registry.registerMetric(m);
    return this;
  }

  /** 아직 보내지 못한 줄을 차례로 보낸다. 어떤 실패도 던지지 않는다 */
  async tick(limit: number = SELLER_CHANGE_AUDIT_BATCH): Promise<{ sent: number; refused: number; deferred: number }> {
    const out = { sent: 0, refused: 0, deferred: 0 };
    try {
      for (const row of await this.store.unsent(limit)) {
        out[await this.#send(row)] += 1;
      }
    } catch (err) {
      this.#warn('event_scale_audit_deferred', undefined, err, '규모 올리기 감사 기록을 읽거나 적지 못했다(다음 차례에 다시 본다)');
    }
    return out;
  }

  /** 한 줄을 보내고 결과를 적는다. 거절이 아닌 실패는 줄을 그대로 두어 다음 차례에 다시 보낸다 */
  async #send(row: ScaleChangeRow): Promise<'sent' | 'refused' | 'deferred'> {
    const record = scaleChangeAuditRecord(row);
    try {
      await this.sink.send(record);
    } catch (err) {
      if (!(err instanceof SellerChangeAuditRefused)) {
        this.#warn('event_scale_audit_deferred', record.eventKey, err, '규모 올리기 감사 기록을 ops가 받지 못했다(다음 차례에 다시 보낸다)');
        return 'deferred';
      }
      this.#refused.inc();
      const n = await this.store.refuse(row.id, new Date(this.clock.now()));
      this.logger?.warn({ event: 'ops_intake_refused', target: 'audit', eventKey: record.eventKey, kind: record.recordType, refusal: err.refusal, count: n.refusedCount, failed: n.failed }, 'ops가 규모 올리기 감사 기록을 거절했다');
      return 'refused';
    }
    await this.store.markSent(row.id, new Date(this.clock.now()));
    return 'sent';
  }

  async #refresh(): Promise<void> {
    try {
      const b = await this.store.backlog();
      this.#failed.set(b.failed);
      this.#oldest.set(b.oldestUnsentAt ? Math.max(0, (this.clock.now() - b.oldestUnsentAt.getTime()) / 1000) : 0);
    } catch (err) {
      this.#warn('event_scale_audit_metrics_failed', undefined, err, '규모 올리기 감사 지표를 읽지 못해 직전 값을 둔다');
    }
  }

  #warn(event: string, eventKey: string | undefined, err: unknown, msg: string): void {
    this.logger?.warn({ event, ...(eventKey ? { eventKey } : {}), err: err instanceof Error ? err.name : 'unknown' }, msg);
  }
}
