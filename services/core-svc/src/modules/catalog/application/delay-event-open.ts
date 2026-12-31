// 유스케이스: 관제가 회차의 오픈을 뒤로 미룬다(openapi POST /v1/ops/events/{eventId}/open-delays, ADR-0706).
// commander가 다시 인증하고 사유와 파트너 확인을 적는다. 공연 행 잠금 안에서 규칙을 보고 회차·기록·파트너 알림을 함께 쓴 뒤, 새 시각을 대기열에 닿게 한다.
// 대기열에 닿지 못하면 옛 시각에 열릴 수 있으므로 성공이라고 답하지 않는다. 같은 시각으로 다시 부르면 그 일만 다시 한다.
import { Inject, Injectable, Optional } from '@nestjs/common';
import { CLOCK, type Clock, PLATFORM_LOGGER, type PlatformLogger, ProblemError, uuidv7 } from '@peaket/platform';
import { salePhases } from '@peaket/validation/sale-policy';
import { eventOpenDelayedEntry } from '../../notify/index.js';
import { CDN_INVALIDATION, type CdnInvalidation } from '../domain/media-ports.js';
import { checkOpenDelay } from '../domain/open-delay.js';
import { saleEndsAt } from '../domain/production.js';
import type { EventDraft } from '../domain/registration.js';
import { SCALE_CHANGE_REAUTH, type ScaleChangeReauth } from '../domain/scale-change-reauth.js';
import { OPS_SALE_STORE, type SaleEventRow, type SaleState, type SaleStore, type SaleTx } from '../domain/sale-ports.js';
import { HomeCacheInvalidator } from './home-cache.js';
import { OpenDelayAudits } from './open-delay-audits.js';
import { notFound } from './problems.js';
import { PublishSaleConfigs } from './publish-sale-configs.js';
import { requireReauth } from './require-reauth.js';
import { assertOpenSlot } from './schedule-checks.js';

export interface OpenDelayInput {
  eventId: string;
  openAt: Date;
  reason: string;
  partnerConfirmation: string;
  accountId: string;
  sessionId: string;
  /** X-Reauth-Token */
  reauthToken: string | undefined;
}

@Injectable()
export class DelayEventOpen {
  constructor(
    @Inject(OPS_SALE_STORE) private readonly sales: SaleStore,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(SCALE_CHANGE_REAUTH) private readonly reauth: ScaleChangeReauth,
    private readonly publish: PublishSaleConfigs,
    @Optional() @Inject(CDN_INVALIDATION) private readonly cdn?: Pick<CdnInvalidation, 'invalidate'>,
    @Optional() private readonly homeCache?: HomeCacheInvalidator,
    @Optional() private readonly audits?: OpenDelayAudits,
    @Optional() @Inject(PLATFORM_LOGGER) private readonly logger?: Pick<PlatformLogger, 'info' | 'warn'>,
  ) {}

  async run(input: OpenDelayInput): Promise<{ openAt: string }> {
    const eventId = input.eventId.toLowerCase();
    const owner = await this.sales.eventOwner(eventId);
    if (!owner) throw notFound();
    await requireReauth(this.reauth, input);
    const target = { eventId, productionId: owner.productionId, tenantId: owner.tenantId };
    // 규모 올리기·판매 승인과 같은 잠금이라 오픈 간격을 함께 본다
    const out = await this.sales.withScaleChangeLock(owner.tenantId, () => this.sales.withLockedProduction(owner.productionId, owner.tenantId, (tx) => this.#move(tx, input, target)));
    if (out === 'not-found') throw notFound();
    await this.#reach(target);
    await this.#refreshCaches(target);
    // 보내지 못해도 relay의 고리가 다시 보낸다
    await this.audits?.tick(1);
    this.logger?.info({ event: 'event_open_delayed', eventId, result: out, openAt: input.openAt.toISOString() }, '회차 오픈을 미뤘다');
    return { openAt: input.openAt.toISOString() };
  }

  async #move(tx: SaleTx, input: OpenDelayInput, at: { eventId: string; tenantId: string; productionId: string }): Promise<'moved' | 'same'> {
    const st = await tx.state();
    const e = st.events.find((x) => x.eventId === at.eventId);
    if (!e) throw notFound();
    // 앞선 요청이 시각은 옮겼지만 대기열에 닿지 못했을 때의 다시 누르기다
    if (e.openAt.getTime() === input.openAt.getTime()) return 'same';
    const now = new Date(this.clock.now());
    const isOnSale = st.production.saleApprovedAt !== null && st.production.saleReview !== 'SUSPENDED';
    const problem = checkOpenDelay({ isOnSale, status: e.status, openAt: e.openAt, startsAt: e.startsAt, toOpenAt: input.openAt, now });
    if (problem) throw new ProblemError(problem);
    if (losesPresale(st, e, input.openAt)) {
      throw new ProblemError({ type: 'open-delay-breaks-presale', status: 422, title: '선예매 기간이 사라지는 시각으로는 미룰 수 없습니다', detail: '선예매 기간이 사라집니다. 파트너가 판매 정책의 선예매 기간을 먼저 고쳐야 합니다' });
    }
    const draft: EventDraft = { ...e, entryOpensAt: e.entryOpensAt ?? undefined, openAt: input.openAt, reentryAllowed: false };
    await assertOpenSlot(tx, draft, 0, at.productionId);
    const id = uuidv7(this.clock);
    await tx.delayOpen({ id, eventId: at.eventId, promoterId: at.tenantId, fromOpenAt: e.openAt, toOpenAt: input.openAt, reason: input.reason, partnerConfirmation: input.partnerConfirmation, changedBy: input.accountId, changedAt: now });
    await tx.notifyPartner(
      eventOpenDelayedEntry({
        delayId: id,
        promoterId: at.tenantId,
        productionId: at.productionId,
        productionTitle: st.production.title ?? '',
        startsAt: e.startsAt,
        fromOpenAt: e.openAt,
        openAt: input.openAt,
        reason: input.reason,
        delayedAt: now,
      }),
    );
    return 'moved';
  }

  async #reach(at: { eventId: string; productionId: string; tenantId: string }): Promise<void> {
    try {
      await this.publish.publishOpenTime(at);
    } catch (cause) {
      this.logger?.warn({ event: 'event_open_delay_not_reached', eventId: at.eventId, err: cause instanceof Error ? cause.name : 'unknown' }, '미룬 오픈 시각이 대기열이나 구매 서버에 닿지 못했다');
      throw new ProblemError({
        type: 'open-delay-not-reached',
        status: 503,
        title: '새 오픈 시각이 대기열에 아직 닿지 못했습니다', detail: '새 오픈 시각을 적었지만 대기열에 아직 닿지 못했습니다. 같은 시각으로 바로 다시 눌러 주세요',
        retryAfterSeconds: 1,
        cause,
      });
    }
  }

  /** 공연 상세와 홈이 옛 시각을 보이지 않게 한다. 실패해도 캐시 수명이 지나면 맞는다 */
  async #refreshCaches(at: { eventId: string; productionId: string }): Promise<void> {
    const tags = [`event:${at.eventId}`, `production:${at.productionId.toLowerCase()}`];
    try {
      await this.cdn?.invalidate(tags);
    } catch (err) {
      this.logger?.warn({ event: 'cdn_invalidate_failed', tags, err: err instanceof Error ? err.name : 'unknown' }, '오픈을 미룬 뒤 CDN 태그를 무효화하지 못했다(캐시 수명이 지나면 풀린다)');
    }
    await this.homeCache?.invalidate('EVENT_RESCHEDULED');
  }
}

/** 새 오픈이 선예매 창의 끝을 넘겨, 명단에 든 사람만 사던 시간이 없어지는가 */
function losesPresale(st: SaleState, e: SaleEventRow, openAt: Date): boolean {
  const presales = (at: Date) => salePhases(st.production.rules, e.eventId, { openAt: at, saleEndsAt: saleEndsAt(e), perPersonLimit: e.perPersonLimit }).filter((p) => p.kind === 'PRESALE').length;
  return presales(openAt) < presales(e.openAt);
}
