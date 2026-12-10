// 판매자 정보 변경 결정을 ops 감사 체인에 보낸다(F-07-9-audit, settlement §8 '판매자 정보 변경 결정' 행·§11·§12, J-T43).
// - sendOne: 결정이 커밋된 뒤 Promoters가 한 번 부른다. 결정 응답을 바꾸지 않도록 어떤 실패도 밖으로 던지지 않는다.
// - tick: core relay 리더 고리(seller-change-audit-send)가 30분 [가정]마다 미전송 결정을 50건 [가정]씩 다시 보낸다.
// 두 길 모두 저장된 행으로 본문을 만들어 바이트까지 같다. ops는 같은 사건 키를 체인 한 줄로만 받고, 보낸 시각은 조건부 갱신이라 처음 값만 남는다(J-T43 ⑥).
// 응답 가르기(guidelines §8.1): 끝 → 보낸 시각, 거절 → 거절 수(3번째에 영구 실패), 일시 실패 → 아무것도 바꾸지 않음.
import { Inject, Injectable, Optional } from '@nestjs/common';
import { CLOCK, type Clock, Counter, Gauge, METRICS_REGISTRY, PLATFORM_LOGGER, type PlatformLogger, type Registry } from '@peaket/platform';
import { PROMOTER_STORE, SELLER_CHANGE_AUDIT_SINK, SellerChangeAuditRefused, type PromoterStore, type SellerChangeAuditSink } from '../domain/promoter-ports.js';
import { SELLER_CHANGE_AUDIT_BATCH, sellerChangeAuditEventKey, sellerChangeAuditRecord, type DecidedSellerChange } from '../domain/seller-change-audit.js';

export type SellerChangeAuditOutcome = 'sent' | 'refused' | 'failed' | 'deferred';

type AuditLogger = Pick<PlatformLogger, 'warn'>;

/**
 * 지표 셋(settlement §11). 영구 실패 수와 가장 오래된 미전송 나이는 긁을 때 저장소를 한 번 읽어 낸다(relay 차례 사이에도 나이가 자란다).
 * 읽기에 실패하면 직전 값을 두고 경고만 남긴다(긁기 실패로 번지지 않는다, ops access-review 지표와 같은 꼴)
 */
class SellerChangeAuditMetrics {
  readonly refused = new Counter({ name: 'seller_change_audit_refused_total', help: 'ops 감사 받기가 판매자 정보 결정 기록을 거절한 수(202 accepted false·400·422)', registers: [] });
  readonly #failed: Gauge;
  readonly #unsentOldest: Gauge;
  #inflight: Promise<void> | undefined;

  constructor(
    private readonly store: Pick<PromoterStore, 'sellerChangeAuditBacklog'>,
    private readonly clock: Clock,
    private readonly logger: AuditLogger | undefined,
  ) {
    const refresh = () => this.#refresh();
    this.#failed = new Gauge({ name: 'seller_change_audit_failed', help: '거절 3번으로 영구 실패한 채 남은 판매자 정보 결정 수', registers: [], collect: refresh });
    this.#unsentOldest = new Gauge({ name: 'seller_change_audit_unsent_oldest_seconds', help: 'ops 감사로 아직 보내지 못한 가장 오래된 판매자 정보 결정의 나이(초, 없으면 0)', registers: [], collect: refresh });
    // 처음 일어나기 전에도 경보식이 값을 보게 0을 미리 보인다
    this.refused.inc(0);
    this.#failed.set(0);
    this.#unsentOldest.set(0);
  }

  register(registry: Registry): void {
    for (const m of [this.refused, this.#failed, this.#unsentOldest]) registry.registerMetric(m);
  }

  /** 한 번 긁는 동안 두 게이지가 같은 읽기를 쓴다 */
  #refresh(): Promise<void> {
    this.#inflight ??= (async () => {
      try {
        const b = await this.store.sellerChangeAuditBacklog();
        this.#failed.set(b.failed);
        this.#unsentOldest.set(b.oldestUnsentDecidedAt ? Math.max(0, (this.clock.now() - b.oldestUnsentDecidedAt.getTime()) / 1000) : 0);
      } catch (err) {
        this.logger?.warn({ event: 'seller_change_audit_metrics_failed', err: err instanceof Error ? err.name : 'unknown' }, '판매자 정보 결정 감사 지표를 읽지 못해 직전 값을 둔다');
      } finally {
        this.#inflight = undefined;
      }
    })();
    return this.#inflight;
  }
}

@Injectable()
export class SellerChangeAudits {
  readonly #metrics: SellerChangeAuditMetrics;

  constructor(
    @Inject(PROMOTER_STORE) private readonly store: PromoterStore,
    @Inject(SELLER_CHANGE_AUDIT_SINK) private readonly sink: SellerChangeAuditSink,
    @Inject(CLOCK) private readonly clock: Clock,
    @Optional() @Inject(PLATFORM_LOGGER) private readonly logger?: AuditLogger,
    @Optional() @Inject(METRICS_REGISTRY) registry?: Registry,
  ) {
    this.#metrics = new SellerChangeAuditMetrics(store, clock, logger);
    if (registry) this.register(registry);
  }

  /** 지표 셋을 레지스트리에 붙인다(Nest 조립은 서비스 레지스트리를 받아 스스로, relay는 자기 레지스트리로 부른다) */
  register(registry: Registry): this {
    this.#metrics.register(registry);
    return this;
  }

  /** 결정 하나를 바로 보낸다. 이미 보냈으면 'sent', 영구 실패면 'failed', 결정 전이거나 없는 요청·읽기 실패는 'deferred'(보내지 않음) */
  async sendOne(requestId: string): Promise<SellerChangeAuditOutcome> {
    try {
      const found = await this.store.findSellerChangeAudit(requestId);
      if (!found) return 'deferred';
      if (found.sent) return 'sent';
      if (found.failed) return 'failed';
      return await this.#deliver(found.change);
    } catch (err) {
      this.logger?.warn({ event: 'seller_change_audit_deferred', eventKey: sellerChangeAuditEventKey(requestId), err: err instanceof Error ? err.name : 'unknown' }, '판매자 정보 결정 감사 기록을 지금 보내지 못했다(재전송 고리가 다시 보낸다)');
      return 'deferred';
    }
  }

  /** 재전송 고리 한 차례. 미전송 결정을 결정 시각 차례로 limit개 읽어 하나씩 보낸다 */
  async tick(limit: number = SELLER_CHANGE_AUDIT_BATCH): Promise<{ sent: number; refused: number; failed: number; deferred: number }> {
    const out = { sent: 0, refused: 0, failed: 0, deferred: 0 };
    for (const change of await this.store.listUnsentSellerChangeAudits(limit)) {
      try {
        out[await this.#deliver(change)] += 1;
      } catch (err) {
        // 저장소 쓰기 실패 등: 이 행은 다음 차례에 다시 본다
        this.logger?.warn({ event: 'seller_change_audit_deferred', eventKey: sellerChangeAuditEventKey(change.requestId), err: err instanceof Error ? err.name : 'unknown' }, '판매자 정보 결정 감사 기록을 이번 차례에 보내지 못했다');
        out.deferred += 1;
      }
    }
    return out;
  }

  /** 보내고 결과를 행에 남긴다. 저장소 쓰기 실패는 부른 쪽이 'deferred'로 센다 */
  async #deliver(change: DecidedSellerChange): Promise<SellerChangeAuditOutcome> {
    const record = sellerChangeAuditRecord(change);
    try {
      await this.sink.send(record);
    } catch (err) {
      if (!(err instanceof SellerChangeAuditRefused)) {
        // 일시 실패(무응답·연결·401·429·5xx)는 세지 않는다. 행은 미전송으로 남는다
        this.logger?.warn({ event: 'seller_change_audit_deferred', eventKey: record.eventKey, err: err instanceof Error ? err.name : 'unknown' }, '판매자 정보 결정 감사 기록을 ops가 받지 못했다(재전송 고리가 다시 보낸다)');
        return 'deferred';
      }
      this.#metrics.refused.inc();
      const counted = await this.store.recordSellerChangeAuditRefusal(change.requestId, new Date(this.clock.now()));
      // 사건 키·까닭·횟수만 남긴다(사유 원문·판매자 7항목 값 없음, settlement §8)
      this.logger?.warn(
        { event: 'ops_intake_refused', target: 'audit', eventKey: record.eventKey, kind: record.recordType, refusal: err.refusal, count: counted.refusedCount, failed: counted.failed },
        counted.failed ? 'ops가 같은 감사 기록을 거듭 거절해 더 보내지 않는다(사람이 본다)' : 'ops가 감사 기록을 거절했다',
      );
      return counted.failed ? 'failed' : 'refused';
    }
    await this.store.markSellerChangeAuditSent(change.requestId, new Date(this.clock.now()));
    return 'sent';
  }
}
