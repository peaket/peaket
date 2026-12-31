// 유스케이스: 관제가 추가 오픈을 취소한다(openapi POST /v1/ops/events/{eventId}/extra-open-cancellations, ADR-0707).
// commander가 다시 인증하고 까닭을 적는다. 파트너 취소(extra-opens.ts)와 같은 쓰기를 하고, 파트너 알림함에 까닭을 남긴다.
import { Inject, Injectable, Optional } from '@nestjs/common';
import { CLOCK, type Clock, PLATFORM_LOGGER, type PlatformLogger, ProblemError, uuidv7 } from '@peaket/platform';
import { extraOpenCancelledEntry } from '../../notify/index.js';
import type { ExtraOpenRow, ExtraOpenSide } from '../domain/extra-open.js';
import { OPS_SALE_STORE, type SaleStore, type SaleTx } from '../domain/sale-ports.js';
import { SCALE_CHANGE_REAUTH, type ScaleChangeReauth } from '../domain/scale-change-reauth.js';
import { ApplyExtraOpen } from './apply-extra-open.js';
import { notFound } from './problems.js';
import { requireReauth } from './require-reauth.js';

interface Canceller {
  /** 변경 기록의 ID */
  id: string;
  accountId: string;
  side: ExtraOpenSide;
  reason: string | null;
  now: Date;
}

/**
 * 아직 열리지 않은 예정을 거둔다. 이미 취소됐으면(앞선 요청이 대기열에 닿지 못했을 때의 다시 누르기) 쓰지 않고 그 줄을 준다.
 * 가장 최근 줄만 본다: 예정은 한 회차에 하나고, 지난 추가 오픈은 거둘 것이 없다
 */
export async function cancelExtraOpen(tx: SaleTx, eventId: string, by: Canceller): Promise<{ row: ExtraOpenRow; isNew: boolean }> {
  const [latest] = await tx.extraOpens(eventId);
  if (!latest || latest.opensAt <= by.now) throw new ProblemError({ type: 'extra-open-closed', status: 409, title: '취소할 수 있는 추가 오픈이 없습니다', detail: '예정된 추가 오픈이 없거나 이미 열렸습니다' });
  if (latest.cancelled) return { row: latest, isNew: false };
  const row: ExtraOpenRow = { ...latest, cancelled: { at: by.now, by: by.accountId, side: by.side, reason: by.reason } };
  await tx.cancelExtraOpen(row, {
    id: by.id,
    extraOpenId: row.id,
    eventId,
    promoterId: row.promoterId,
    change: 'CANCELLED',
    opensAt: row.opensAt,
    reason: by.reason,
    changedBy: by.accountId,
    changedByRole: by.side === 'PEAKET' ? 'commander' : 'partner_admin',
    changedAt: by.now,
  });
  return { row, isNew: true };
}

@Injectable()
export class CancelExtraOpenByOps {
  constructor(
    @Inject(OPS_SALE_STORE) private readonly sales: SaleStore,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(SCALE_CHANGE_REAUTH) private readonly reauth: ScaleChangeReauth,
    private readonly apply: ApplyExtraOpen,
    @Optional() @Inject(PLATFORM_LOGGER) private readonly logger?: Pick<PlatformLogger, 'info'>,
  ) {}

  async run(input: { eventId: string; reason: string; accountId: string; sessionId: string; reauthToken: string | undefined }): Promise<ExtraOpenRow> {
    const eventId = input.eventId.toLowerCase();
    const owner = await this.sales.eventOwner(eventId);
    if (!owner) throw notFound();
    await requireReauth(this.reauth, input);
    const now = new Date(this.clock.now());
    const out = await this.sales.withLockedProduction(owner.productionId, owner.tenantId, async (tx) => {
      const cancelled = await cancelExtraOpen(tx, eventId, { id: uuidv7(this.clock), accountId: input.accountId, side: 'PEAKET', reason: input.reason, now });
      if (cancelled.isNew) await this.#tellPartner(tx, cancelled.row, owner.productionId, input.reason, now);
      return cancelled;
    });
    if (out === 'not-found') throw notFound();
    await this.apply.run({ eventId, ...owner });
    this.logger?.info({ event: 'event_extra_open_cancelled', eventId, side: 'PEAKET' }, '관제가 추가 오픈을 취소했다');
    return out.row;
  }

  async #tellPartner(tx: SaleTx, row: ExtraOpenRow, productionId: string, reason: string, now: Date): Promise<void> {
    const st = await tx.state();
    const startsAt = st.events.find((e) => e.eventId === row.eventId)!.startsAt;
    await tx.notifyPartner(extraOpenCancelledEntry({ extraOpenId: row.id, eventId: row.eventId, promoterId: row.promoterId, productionId, productionTitle: st.production.title ?? '', startsAt, openAt: row.opensAt, reason, cancelledAt: now }));
  }
}
