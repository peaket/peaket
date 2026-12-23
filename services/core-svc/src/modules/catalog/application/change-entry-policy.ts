// 유스케이스: 회차 입장 정책 바꾸기(openapi PUT /v1/partner/events/{eventId}/entry-policy putPartnerEventEntryPolicy, FR-022, POL-018, ADR-0536).
// 재승인 대상이 아니라 event 행을 바로 고친다. 판정 차례(먼저 걸린 것으로 답한다): 소속(404, 보안 사건) → 공연 행 잠금 → 판매 중지(409)
// → If-Match(428·412, event.version) → 지금 값과 같음(바꾸지 않고 200) → 승인 이력이 있는 공연만: 입장이 시작됨(409 ENTRY_STARTED),
// 오픈 뒤 허용 → 불허(409 UNFAVORABLE). 경계(지금 = 그 시각)는 지난 것으로 본다.
// 스캐너는 ticket-svc가 판매 설정 읽기 경로로 이 값을 받아 다음 동기화에 안다(docs/features/offline-gate.md §6.3).
import { Inject, Injectable, Optional } from '@nestjs/common';
import { CLOCK, type Clock, PLATFORM_LOGGER, type PlatformLogger } from '@peaket/platform';
import { CDN_INVALIDATION, type CdnInvalidation } from '../domain/media-ports.js';
import { SALE_STORE, type SaleEventRow, type SaleStore } from '../domain/sale-ports.js';
import { versionOfEtag } from '../domain/seatmap-layout.js';
import type { Caller } from './import-seatmap.js';
import { entryPolicyLocked, type EntryPolicyLock, notFound, preconditionFailed, preconditionRequired, productionSuspended } from './problems.js';

type Logger = Pick<PlatformLogger, 'info' | 'warn'>;

/** 판매가 승인된 적 있는 회차의 정책을 지금 그 값으로 바꾸지 못하는 까닭. 바꿀 수 있으면 null이다 */
function lockOf(row: SaleEventRow, reentryAllowed: boolean, nowMs: number): EntryPolicyLock | null {
  if (nowMs >= (row.entryOpensAt ?? row.startsAt).getTime()) return 'ENTRY_STARTED';
  if (!reentryAllowed && nowMs >= row.openAt.getTime()) return 'UNFAVORABLE';
  return null;
}

@Injectable()
export class ChangeEntryPolicy {
  constructor(
    @Inject(SALE_STORE) private readonly store: SaleStore,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(CDN_INVALIDATION) private readonly cdn: Pick<CdnInvalidation, 'invalidate'>,
    @Optional() @Inject(PLATFORM_LOGGER) private readonly logger?: Logger,
  ) {}

  /** 바꾼 뒤(또는 이미 그 값인) 회차의 판을 준다 */
  async run(q: { eventId: string; who: Caller; ifMatch: string | undefined; reentryAllowed: boolean }): Promise<{ version: number }> {
    const { eventId, who } = q;
    const productionId = await this.store.eventProduction(eventId, who.tenantId);
    const out = productionId === undefined ? 'not-found' : await this.#change(productionId, q);
    if (productionId === undefined || out === 'not-found') {
      this.#log('warn', { kind: 'security', event: 'partner_production_denied', route: 'entry_policy', eventId: eventId.slice(0, 64), tenantId: who.tenantId, accountId: who.accountId }, '회차 입장 정책 바꾸기를 막았다');
      throw notFound();
    }
    if (out.changed) {
      this.#log('info', { event: 'partner_entry_policy_changed', eventId, accountId: who.accountId, reentryAllowed: q.reentryAllowed, version: out.version }, '회차 입장 정책을 바꿨다');
      if (out.isPublic) await this.#invalidatePublicPages(productionId, eventId);
    }
    return { version: out.version };
  }

  #change(productionId: string, q: { eventId: string; who: Caller; ifMatch: string | undefined; reentryAllowed: boolean }) {
    return this.store.withLockedProduction(productionId, q.who.tenantId, async (tx) => {
      const { production, events } = await tx.state();
      const row = events.find((e) => e.eventId === q.eventId);
      if (!row) throw notFound();
      if (production.saleReview === 'SUSPENDED') throw productionSuspended();
      if (q.ifMatch === undefined) throw preconditionRequired();
      if (versionOfEtag(q.ifMatch) !== row.version) throw preconditionFailed();
      const isPublic = production.saleApprovedAt !== null;
      if ((row.reentryAllowed ?? false) === q.reentryAllowed) return { version: row.version, changed: false, isPublic };
      const lock = isPublic ? lockOf(row, q.reentryAllowed, this.clock.now()) : null;
      if (lock !== null) throw entryPolicyLocked(lock);
      const version = row.version + 1;
      await tx.setReentryAllowed(q.eventId, q.reentryAllowed, version);
      return { version, changed: true, isPublic };
    });
  }

  /** 재입장 여부는 공연 상세에 공시하는 판매 조건이다. 비우지 못하면 캐시 수명이 지나야 바뀐다 */
  async #invalidatePublicPages(productionId: string, eventId: string): Promise<void> {
    const tags = [`event:${eventId}`, `production:${productionId}`];
    try {
      await this.cdn.invalidate(tags);
    } catch (err) {
      this.#log('warn', { event: 'cdn_invalidation_failed', productionId, tags, err: err instanceof Error ? err.name : 'unknown' }, '회차 입장 정책을 바꾼 뒤 CDN 태그 무효화에 실패했다');
    }
  }

  #log(level: 'info' | 'warn', line: Record<string, unknown>, message: string): void {
    try {
      this.logger?.[level](line, message);
    } catch {
      // 기록 실패는 응답을 바꾸지 않는다
    }
  }
}
