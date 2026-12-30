// 유스케이스: 승인된 적이 없는 공연과 회차 지우기(openapi deletePartnerProduction·deletePartnerEvent, docs/planning/03 §2.14 T13, ADR-0696).
// 공연 행 잠금 안에서 조건을 보고 지운다. 판매 승인도 같은 잠금을 잡으므로 지우는 사이에 승인되지 않는다.
// 다른 자료가 이 회차를 가리키면(판매 자격 명단·판매 정책 규칙·이어진 상품) 함께 지우지 않고, 먼저 정리하도록 까닭을 알린다.
// 파일(이미지 파생본·팬 좌석맵)은 커밋 뒤에 지운다. 지우지 못해도 공연은 지워진 것이고 기록만 남긴다.
import { Inject, Injectable, Optional } from '@nestjs/common';
import { CLOCK, type Clock, PLATFORM_LOGGER, type PlatformLogger } from '@peaket/platform';
import { CATALOG_REPOSITORY, type CatalogRepository, type LayoutFile } from '../domain/ports.js';
import { SALE_STORE, type SaleState, type SaleStore, type SaleTx } from '../domain/sale-ports.js';
import { fanFileKey } from '../domain/seatmap-layout.js';
import { FanFilePublisher } from './fan-file-publisher.js';
import type { Caller } from './import-seatmap.js';
import { notFound, partnerAdminRequired, productionApprovedNotDeletable, productionDeleteBlocked, productionSuspended } from './problems.js';
import { ProductionImages } from './production-images.js';
import { currentRules, refreshListTimes } from './sale-policy.js';

const fanFileKeys = (eventIds: readonly string[], files: readonly LayoutFile[]): string[] => eventIds.flatMap((id) => files.map((f) => fanFileKey(id, f.version, f.where)));

@Injectable()
export class DeleteProduction {
  constructor(
    @Inject(SALE_STORE) private readonly store: SaleStore,
    @Inject(CATALOG_REPOSITORY) private readonly repo: Pick<CatalogRepository, 'layoutFilesFor'>,
    private readonly images: ProductionImages,
    private readonly fanFiles: FanFilePublisher,
    @Inject(CLOCK) private readonly clock: Clock,
    @Optional() @Inject(PLATFORM_LOGGER) private readonly logger?: Pick<PlatformLogger, 'info' | 'warn'>,
  ) {}

  async production(q: { productionId: string; who: Caller }): Promise<void> {
    const layout = await this.repo.layoutFilesFor(q.productionId, q.who.tenantId);
    const deleted = await this.store.withLockedProduction(q.productionId, q.who.tenantId, async (tx) => {
      const st = await tx.state();
      if (st.production.saleApprovedAt !== null) throw productionApprovedNotDeletable();
      // 지운 명단의 사본 지우기 기록도 공연에 매여 있다. 정비 일이 그 사본을 치운 뒤에 지울 수 있다
      if (st.lists.length > 0 || (await tx.hasListDrops())) throw productionDeleteBlocked('ELIGIBILITY_LISTS');
      const eventIds = st.events.map((e) => e.eventId);
      if (await tx.hasLinkedProducts(eventIds)) throw productionDeleteBlocked('LINKED_PRODUCTS');
      return { eventIds, imageIds: await tx.deleteProduction() };
    });
    if (deleted === 'not-found') throw this.#denied('production_delete', q.productionId, q.who);
    this.logger?.info({ event: 'partner_production_deleted', productionId: q.productionId, accountId: q.who.accountId, rounds: deleted.eventIds.length, images: deleted.imageIds.length }, '승인된 적이 없는 공연을 지웠다');
    this.images.discardFiles({ productionId: q.productionId, accountId: q.who.accountId, imageIds: deleted.imageIds });
    await this.#removeFanFiles(q.productionId, fanFileKeys(deleted.eventIds, layout?.files ?? []));
  }

  async round(q: { eventId: string; who: Caller; role: string }): Promise<void> {
    const productionId = await this.store.productionOfRound(q.eventId, q.who.tenantId);
    if (!productionId) throw this.#denied('event_delete', q.eventId, q.who);
    const layout = await this.repo.layoutFilesFor(productionId, q.who.tenantId);
    const deleted = await this.store.withLockedProduction(productionId, q.who.tenantId, async (tx) => {
      const st = await tx.state();
      this.#assertRoundDeletable(st, q.eventId, q.role);
      if (await tx.hasLinkedProducts([q.eventId])) throw productionDeleteBlocked('LINKED_PRODUCTS');
      await this.#deleteRound(tx, st, q.eventId);
    });
    if (deleted === 'not-found') throw this.#denied('event_delete', q.eventId, q.who);
    this.logger?.info({ event: 'partner_event_deleted', productionId, eventId: q.eventId, accountId: q.who.accountId }, '승인된 적이 없는 회차를 지웠다');
    await this.#removeFanFiles(productionId, fanFileKeys([q.eventId], layout?.files ?? []));
  }

  #assertRoundDeletable(st: SaleState, eventId: string, role: string): void {
    const isAdded = st.addedEvents.some((e) => e.eventId === eventId);
    const isRegistered = st.events.some((e) => e.eventId === eventId);
    // 잠그기 전에 본 뒤로 지워졌다
    if (!isAdded && !isRegistered) throw notFound();
    if (st.production.saleReview === 'SUSPENDED') throw productionSuspended();
    if (st.production.saleApprovedAt !== null) {
      if (!isAdded) throw productionApprovedNotDeletable();
      if (role !== 'partner_admin') throw partnerAdminRequired();
    } else if (st.events.length === 1) throw productionDeleteBlocked('LAST_ROUND');
    if (currentRules(st).some((r) => r.rounds !== 'ALL' && r.rounds.includes(eventId))) throw productionDeleteBlocked('SALE_POLICY');
  }

  async #deleteRound(tx: SaleTx, st: SaleState, eventId: string): Promise<void> {
    if (st.production.saleApprovedAt !== null) return tx.dropAddedEvent(eventId);
    await tx.deleteEvent(eventId);
    // 마지막 판매 종료와 가장 이른 오픈이 바뀔 수 있다. 명단의 잠금·파기 시각을 다시 계산한다(ADR-0261 결정 7)
    const events = st.events.filter((e) => e.eventId !== eventId);
    await refreshListTimes(tx, { ...st, events }, st.production.rules, new Date(this.clock.now()));
  }

  async #removeFanFiles(productionId: string, keys: readonly string[]): Promise<void> {
    if (keys.length === 0) return;
    const left = await this.fanFiles.remove(keys);
    if (left > 0) this.logger?.warn({ event: 'seatmap_file_leftover', productionId, count: left }, '지운 회차의 팬 좌석맵 파일이 남았다');
  }

  /** 소속이 아닌 공연·회차를 지우려 했다(실패한 인가 시도로 남긴다, catalog-review 16.3.2) */
  #denied(route: string, targetId: string, who: Caller) {
    this.logger?.warn({ kind: 'security', event: 'partner_production_denied', route, targetId: targetId.slice(0, 64), tenantId: who.tenantId, accountId: who.accountId }, '공연·회차 지우기를 막았다');
    return notFound();
  }
}
