// 유스케이스: 승인된 공연의 회차 판매 설정 사본을 만든다(판매 승인 LCH-080, docs/features/seat-hold.md §4, ADR-0327).
// 차례: ① 비취소·판매 종료 전 회차마다 purchase-svc 내부 판매 열기를 시작 시각 오름차순으로 부른다
// ② 열기가 성공(opened·exists)한 회차만, 그리고 이미 판매가 끝난 회차는 사본을 쓴다 ③ 실패한 회차는 쓰지 않아 대기열이 닫힌 채로 남는다.
// queue-svc용 대기열 Redis 사본과 purchase-svc(BAT-051)용 core DB 사본을 함께 쓴다. 정비 일 `sale-config-publish`가 같은 함수로 다시 시도한다.
import { Inject, Injectable, Optional } from '@nestjs/common';
import { CLOCK, type Clock, PLATFORM_LOGGER, type PlatformLogger, ProblemError } from '@peaket/platform';
import { buildEventSaleConfigs, type EventSaleConfig } from '../domain/event-sale-config.js';
import { PG_ASSIGNMENT_PUBLISHER, type PgAssignmentPublisher } from '../domain/pg-assignment-publisher.js';
import { SALE_CONFIG_FACTS, SALE_CONFIG_STORE, type SaleConfigFactsSource, type SaleConfigStore } from '../domain/sale-config-ports.js';
import { SALE_OPEN, type SaleOpen, type SaleOpenResult } from '../domain/sale-open-port.js';
import { SALE_REOPEN, type SaleReopenPort } from '../domain/sale-reopen.js';
import { saleEndsAt } from '../domain/production.js';
import { SALE_STORE, type SaleState, type SaleStore } from '../domain/sale-ports.js';
import { SALE_CONFIG_METRICS, type SaleConfigMetrics } from './sale-config-metrics.js';
import { notFound } from './problems.js';

export interface PublishSaleConfigsResult {
  /** 사본을 쓴 회차 수 */
  events: number;
  rev: number;
  /** 판매 열기를 부르지 못한 회차 수(연결 실패·시간 초과·5xx). 잠시 뒤 다시 부르면 될 수 있다. 좌석맵 판 없음(no-layout)·주소 없음(unwired)은 세지 않는다 */
  openFailed: number;
}

@Injectable()
export class PublishSaleConfigs {
  constructor(
    @Inject(SALE_STORE) private readonly sales: SaleStore,
    @Inject(SALE_CONFIG_STORE) private readonly configs: SaleConfigStore,
    @Inject(SALE_CONFIG_FACTS) private readonly facts: SaleConfigFactsSource,
    @Inject(CLOCK) private readonly clock: Clock,
    @Optional() @Inject(SALE_OPEN) private readonly saleOpen?: SaleOpen,
    @Optional() @Inject(SALE_CONFIG_METRICS) private readonly metrics?: SaleConfigMetrics,
    @Optional() @Inject(PLATFORM_LOGGER) private readonly logger?: Pick<PlatformLogger, 'info' | 'warn'>,
    /** 회차 결제사 지정을 payment에 알린다(F-07-4). 없으면(직접 조립한 시험) 건너뛴다 */
    @Optional() @Inject(PG_ASSIGNMENT_PUBLISHER) private readonly pgPublisher?: PgAssignmentPublisher,
    /** 재승인 뒤 아직 오픈 전인 회차의 판매 중지 표시를 ops에 풀게 한다(F-07-4). 없으면 건너뛴다 */
    @Optional() @Inject(SALE_REOPEN) private readonly saleReopen?: SaleReopenPort,
  ) {}

  /** 승인된 공연 하나의 모든 회차를 쓴다. 승인 전이면 409다 */
  async run(q: { productionId: string; tenantId: string }): Promise<PublishSaleConfigsResult> {
    const st = await this.sales.read(q.productionId, q.tenantId);
    if (!st) throw notFound();
    // 정비 일은 승인 뒤 남은 판매 중지 표시를 다시 풀 기회다(재승인 때와 같은 경로, F-07-4)
    return this.publishState(st, q.tenantId, { reopen: true });
  }

  /**
   * 한 회차의 바뀐 시각을 대기열과 구매 서버에 지금 닿게 한다(오픈 미루기, ADR-0706). 재승인을 기다리는 공연도 공개본으로 쓴다.
   * 사본이 없는 회차(아직 대기열이 닫혀 있다)는 쓸 것이 없어 false다. 닿지 못하면 던진다: 옛 시각에 열릴 수 있어 부른 쪽이 알아야 한다.
   */
  async publishOpenTime(q: { productionId: string; tenantId: string; eventId: string }): Promise<boolean> {
    // 대기열을 먼저 옮긴다. 옛 시각에 열리는 것을 막는 쪽이다
    const config = await this.#putEvent(q);
    if (!config) return false;
    await this.saleOpen?.open({ eventId: config.eventId, productionId: q.productionId, openAtMs: config.opensAtMs, startsAtMs: config.startsAtMs });
    return true;
  }

  /** 한 회차의 지금 설정을 core DB 사본과 대기열에 바로 쓴다(추가 오픈, ADR-0707). 구매 서버는 core DB 사본을 몇 초마다 읽는다. 답과 던지는 때는 publishOpenTime과 같다 */
  async publishEvent(q: { productionId: string; tenantId: string; eventId: string }): Promise<boolean> {
    return (await this.#putEvent(q)) !== undefined;
  }

  async #putEvent(q: { productionId: string; tenantId: string; eventId: string }): Promise<EventSaleConfig | undefined> {
    if (!(await this.configs.get(q.eventId))) return undefined;
    const st = await this.sales.read(q.productionId, q.tenantId);
    if (!st) return undefined;
    const config = buildEventSaleConfigs(st, await this.facts.of([q.eventId]), new Date(this.clock.now())).find((c) => c.eventId === q.eventId);
    if (config) await this.configs.put([config], [{ eventId: config.eventId, startsAtMs: config.startsAtMs }]);
    return config;
  }

  /** 이미 읽은 승인 상태로 쓴다(승인 트랜잭션 직후, 다시 읽지 않는다). reopen은 재승인·정비 때만 참이다 */
  async publishState(st: SaleState, _tenantId: string, o: { readonly reopen?: boolean } = {}): Promise<PublishSaleConfigsResult> {
    if (st.production.saleReview !== 'APPROVED' || st.production.saleApprovedAt === null) {
      throw new ProblemError({ type: 'sale-review-not-approved', status: 409, title: '판매 승인된 공연만 회차 설정을 쓸 수 있습니다' });
    }
    const now = new Date(this.clock.now());
    const live = st.events.filter((e) => e.status !== 'CANCELLED');
    const opening = live.filter((e) => !this.#ended(e, now)).sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime() || (a.eventId < b.eventId ? -1 : 1));
    const opened = new Set<string>();
    let openFailed = 0;
    for (const e of opening) {
      let result: SaleOpenResult | 'error';
      try {
        // 포트를 잇지 않은 직접 조립(단위 시험)은 예전처럼 열기가 끝난 것으로 본다. 운영 조립은 늘 포트를 넘긴다
        result = this.saleOpen ? await this.saleOpen.open({ eventId: e.eventId, productionId: st.production.id, openAtMs: e.openAt.getTime(), startsAtMs: e.startsAt.getTime() }) : 'opened';
      } catch (err) {
        result = 'error';
        openFailed++;
        this.logger?.warn({ event: 'sale_open_failed', productionId: st.production.id, eventId: e.eventId, err: (err as Error).name }, '판매 열기를 부르지 못했다(사본을 쓰지 않아 대기열은 닫힌 채로 남는다)');
      }
      this.metrics?.saleOpen(result);
      if (result === 'opened' || result === 'exists') opened.add(e.eventId);
      else if (result === 'no-layout') this.logger?.warn({ event: 'sale_open_no_layout', productionId: st.production.id, eventId: e.eventId }, '좌석맵 판이 없어 판매 열기를 닫았다(409 sale-not-publishable)');
      else if (result === 'unwired') this.logger?.warn({ event: 'sale_open_unwired', productionId: st.production.id, eventId: e.eventId }, 'purchase-svc 주소가 없어 판매 열기와 사본 쓰기를 하지 않는다');
    }
    // 열기가 실패한 회차는 사본을 쓰지 않는다(대기열 404 = 닫힘, B13). 이미 판매가 끝난 회차는 열지 않지만 정산 원천 사본은 쓴다
    const publishable = live.filter((e) => opened.has(e.eventId) || this.#ended(e, now));
    if (publishable.length === 0) return { events: 0, rev: 0, openFailed };
    const ids = new Set(publishable.map((e) => e.eventId));
    const facts = await this.facts.of([...ids]);
    const configs = buildEventSaleConfigs(st, facts, now).filter((c) => ids.has(c.eventId));
    try {
      await this.configs.put(
        configs,
        configs.map((c) => ({ eventId: c.eventId, startsAtMs: c.startsAtMs })),
      );
      this.metrics?.publish('ok');
    } catch (err) {
      this.metrics?.publish('failed');
      throw err;
    }
    // 승인 때 고정한 회차 결제사 지정을 payment의 event_pg_config 사본에도 쓴다(payment §2.2, F-07-4).
    // 실패해도 승인·사본 쓰기는 그대로이고, 정비 일 sale-config-publish가 같은 함수로 다시 보낸다
    const assignments = publishable.flatMap((e) =>
      e.pgPrimary === undefined ? [] : [{ eventId: e.eventId, primary: e.pgPrimary, ...(e.pgFallback !== undefined ? { fallback: e.pgFallback } : {}), updatedAtMs: now.getTime() }],
    );
    if (assignments.length > 0 && this.pgPublisher) {
      try {
        await this.pgPublisher.publish(assignments);
      } catch (err) {
        this.logger?.warn(
          { event: 'event_pg_assignment_publish_failed', productionId: st.production.id, events: assignments.length, err: (err as Error).name },
          '회차 결제사 지정을 payment에 보내지 못했다(정비 일 sale-config-publish가 다시 보낸다)',
        );
      }
    }
    if (o.reopen === true) await this.#reopenLeftovers(st, now);
    return { events: configs.length, rev: Math.max(0, ...configs.map((c) => c.rev)), openFailed };
  }

  /**
   * 재개 때 남은 회차(production.suspension_leftover_event_ids) 가운데 오픈 시각이 미래로 바뀐 비취소 회차의 판매 중지 표시를 푼다
   * (F-07-4, ADR-0123 결정 5, ADR-0401 결정 2). 남은 회차가 없으면 ops를 부르지 않는다. 오픈 시각이 그대로 지난 회차는 남긴다.
   * 성공한 회차와, 취소·판매 종료·없는 회차(풀 필요가 없음)는 남은 목록에서 뺀다. 실패하면 부른 회차를 남겨 정비 일이 다시 부른다.
   * 승인·사본 쓰기는 이미 끝났으므로 여기 실패는 경고만 남긴다.
   */
  async #reopenLeftovers(st: SaleState, now: Date): Promise<void> {
    const leftover = st.production.suspensionLeftoverEventIds ?? [];
    if (leftover.length === 0) return;
    const byId = new Map(st.events.map((e) => [e.eventId, e]));
    const reopen: string[] = [];
    const settled: string[] = [];
    for (const id of leftover) {
      const e = byId.get(id);
      if (e === undefined || e.status === 'CANCELLED' || this.#ended(e, now)) settled.push(id);
      else if (e.openAt.getTime() > now.getTime()) reopen.push(id);
    }
    // 부를 회차의 차례는 회차 목록(시작 시각 오름차순)을 따른다
    const order = new Map(st.events.map((e, i) => [e.eventId, i]));
    reopen.sort((a, b) => order.get(a)! - order.get(b)!);
    if (reopen.length > 0 && this.saleReopen) {
      try {
        await this.saleReopen.reopen({ productionId: st.production.id, eventIds: reopen });
        settled.push(...reopen);
      } catch (err) {
        this.logger?.warn(
          { event: 'sale_suspension_reopen_failed', productionId: st.production.id, events: reopen.length, err: (err as Error).name },
          '재승인 뒤 판매 중지 표시를 풀지 못했다(정비 일 sale-config-publish가 다시 부른다)',
        );
      }
    }
    if (settled.length === 0) return;
    try {
      await this.sales.withLockedProduction(st.production.id, st.production.promoterId, (tx) => tx.releaseSuspensionLeftovers(settled));
    } catch (err) {
      // 목록을 줄이지 못하면 다음 정비가 같은 회차를 다시 부른다(ops 재개는 멱등이다)
      this.logger?.warn({ event: 'sale_suspension_leftover_release_failed', productionId: st.production.id, events: settled.length, err: (err as Error).name }, '남은 판매 중지 회차 목록을 줄이지 못했다');
    }
  }

  #ended(e: { startsAt: Date }, now: Date): boolean {
    return now.getTime() >= saleEndsAt(e).getTime();
  }
}
