// 유스케이스: 파트너가 회차의 추가 오픈을 보고 등록하고 취소한다(openapi /v1/partner/events/{eventId}/extra-opens·extra-open-cancellations, ADR-0707).
// 공연 행 잠금 안에서 예정 하나와 변경 기록 하나를 쓰고 회차의 판을 올린다. 판이 올라야 대기열이 새 값을 받는다.
import { Inject, Injectable, Optional } from '@nestjs/common';
import { CLOCK, type Clock, PLATFORM_LOGGER, type PlatformLogger, ProblemError, uuidv7 } from '@peaket/platform';
import { checkExtraOpen, type ExtraOpenRow, upcomingExtraOpen } from '../domain/extra-open.js';
import type { EventDraft } from '../domain/registration.js';
import { SALE_STORE, type SaleEventRow, type SaleState, type SaleStore, type SaleTx } from '../domain/sale-ports.js';
import { ApplyExtraOpen, type ExtraOpenTarget } from './apply-extra-open.js';
import { cancelExtraOpen } from './cancel-extra-open.js';
import type { Caller } from './import-seatmap.js';
import { notFound } from './problems.js';
import { assertOpenSlot } from './schedule-checks.js';

@Injectable()
export class ExtraOpens {
  constructor(
    @Inject(SALE_STORE) private readonly sales: SaleStore,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly apply: ApplyExtraOpen,
    @Optional() @Inject(PLATFORM_LOGGER) private readonly logger?: Pick<PlatformLogger, 'info'>,
  ) {}

  /** 최근 것부터 */
  async list(eventId: string, tenantId: string): Promise<ExtraOpenRow[]> {
    const at = await this.#owned(eventId, tenantId);
    return this.sales.extraOpensOf(at.eventId, tenantId);
  }

  async schedule(q: { eventId: string; who: Caller; opensAt: Date }): Promise<ExtraOpenRow> {
    const at = await this.#owned(q.eventId, q.who.tenantId);
    // 판매 승인·오픈 미루기와 같은 잠금이라, 같은 때에 정한 두 오픈이 서로를 못 본 채 붙지 않는다
    const row = await this.sales.withScaleChangeLock(at.tenantId, () => this.sales.withLockedProduction(at.productionId, at.tenantId, (tx) => this.#schedule(tx, at, q)));
    if (row === 'not-found') throw notFound();
    await this.apply.run(at);
    this.logger?.info({ event: 'event_extra_open_scheduled', eventId: at.eventId, opensAt: row.opensAt.toISOString() }, '추가 오픈을 정했다');
    return row;
  }

  async cancel(q: { eventId: string; who: Caller }): Promise<ExtraOpenRow> {
    const at = await this.#owned(q.eventId, q.who.tenantId);
    const now = new Date(this.clock.now());
    const by = { id: uuidv7(this.clock), accountId: q.who.accountId, side: 'PARTNER' as const, reason: null, now };
    const out = await this.sales.withLockedProduction(at.productionId, at.tenantId, (tx) => cancelExtraOpen(tx, at.eventId, by));
    if (out === 'not-found') throw notFound();
    await this.apply.run(at);
    this.logger?.info({ event: 'event_extra_open_cancelled', eventId: at.eventId, side: 'PARTNER' }, '추가 오픈을 취소했다');
    return out.row;
  }

  async #schedule(tx: SaleTx, at: ExtraOpenTarget, q: { who: Caller; opensAt: Date }): Promise<ExtraOpenRow> {
    const st = await tx.state();
    const e = st.events.find((x) => x.eventId === at.eventId);
    if (!e) throw notFound();
    const now = new Date(this.clock.now());
    const upcoming = upcomingExtraOpen(await tx.extraOpens(at.eventId), now);
    // 앞선 요청이 적었지만 대기열에 닿지 못했을 때의 다시 누르기다
    if (upcoming?.opensAt.getTime() === q.opensAt.getTime()) return upcoming;
    if (upcoming) throw new ProblemError({ type: 'extra-open-exists', status: 409, title: '이미 예정된 추가 오픈이 있습니다', detail: '이미 예정된 추가 오픈이 있습니다. 시각을 바꾸려면 먼저 취소해 주세요' });
    const problem = checkExtraOpen({ isOnSale: isOnSale(st), status: e.status, openAt: e.openAt, startsAt: e.startsAt, opensAt: q.opensAt, now });
    if (problem) throw new ProblemError(problem);
    await assertOpenSlot(tx, slotDraft(e, q.opensAt), 0, at.productionId);
    const row: ExtraOpenRow = { id: uuidv7(this.clock), eventId: at.eventId, promoterId: at.tenantId, opensAt: q.opensAt, createdBy: q.who.accountId, createdAt: now, cancelled: null };
    await tx.scheduleExtraOpen(row, { id: uuidv7(this.clock), extraOpenId: row.id, eventId: row.eventId, promoterId: row.promoterId, change: 'SCHEDULED', opensAt: row.opensAt, reason: null, changedBy: row.createdBy, changedByRole: 'partner_admin', changedAt: now });
    return row;
  }

  /** 없는 회차와 남의 회차는 같은 404다 */
  async #owned(eventId: string, tenantId: string): Promise<ExtraOpenTarget> {
    const productionId = await this.sales.eventProduction(eventId, tenantId);
    if (!productionId) throw notFound();
    return { eventId, productionId, tenantId };
  }
}

const isOnSale = (st: SaleState): boolean => st.production.saleApprovedAt !== null && st.production.saleReview !== 'SUSPENDED';

/** 간격과 정비 창은 처음 오픈과 같은 규칙으로 본다. 오픈 시각 자리에 추가 오픈 시각을 넣는다 */
const slotDraft = (e: SaleEventRow, opensAt: Date): EventDraft => ({ ...e, entryOpensAt: e.entryOpensAt ?? undefined, openAt: opensAt, reentryAllowed: false });
