// 운영 양도 저장소(BUILD_ORDER GAT-050·GAT-055). 티켓·양도 요청 행을 FOR UPDATE 안에서 다시 보고,
// 수락은 보유자 변경·보낸 사람 키 폐기·요청 상태를 한 트랜잭션으로 처리한다(docs/features/transfer-refund.md §3.1·§4).
import type { Clock, Database, DbTransaction } from '@peaket/platform';
import { recordErasure, systemClock } from '@peaket/platform';
import { and, asc, desc, eq, gt, inArray, isNull, lt, lte, or, sql, type SQL } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type {
  CreateOfferOutcome,
  DecideOutcome,
  ListTransfersInput,
  ListTransfersResult,
  RecipientLookupClaim,
  RecipientLookupResult,
  ReturnOutcome,
  SetTransferLockInput,
  StoredTransferNotice,
  TransferLockOutcome,
  TransferNoticeStore,
  TransferOfferListRow,
  TransferStore,
  TransferWithdrawalResult,
} from '../../domain/transfer-ports.js';
import {
  acceptRejectionOf,
  createOfferRejectionOf,
  ENDED_STATUSES,
  lockActiveAt,
  lockResultOf,
  ownershipFrozen,
  publicWithdrawReasonOf,
  rejectRejectionOf,
  returnRejectionOf,
  type TransferOfferRecord,
  type TransferStatus,
  type TransferTicketSnapshot,
  withdrawRejectionOf,
} from '../../domain/transfer.js';
import type { TicketStatus, WalletGateFacts } from '../../domain/ticket.js';
import { gateFactsOf } from './gate-facts.js';
import type { EventTimes } from '../../domain/entry-time.js';
import { lockAdmissionDevices } from './drizzle-admission-device-store.js';
import type { HolderDeviceConnector } from './drizzle-ticket-store.js';
import { eventTimes, postponeEvent } from './event-entry-time.js';
import { type AccountTicketRow, fraudTransferLock, hasAccount, ticket, type TicketRow, ticketReturn, transferNotice, transferOffer, transferRecipientLookup, transferWithdrawalRun } from './schema.js';
import { TransferOutbox, type TransferEventCodec } from '../../domain/transfer-events.js';
import { writeTransferEffects } from './transfer-effects.js';

type OfferRow = typeof transferOffer.$inferSelect;

const ticketStatusOf = (v: string): TicketStatus => v as TicketStatus;
const offerStatusOf = (v: string): TransferStatus => v as TransferStatus;

const snapshotOf = (r: AccountTicketRow, times: EventTimes, entryClosesAtMs?: number): TransferTicketSnapshot => ({
  ticketId: r.id,
  accountId: r.accountId,
  payerAccountId: r.payerAccountId,
  eventId: r.eventId,
  status: ticketStatusOf(r.status),
  transferPending: r.transferPending,
  ...(r.paperIssuedAt ? { onPaper: true } : {}),
  gateZone: r.gateZone,
  ...(r.seatLabel === null ? {} : { seatLabel: r.seatLabel }),
  ...(r.bookingNo === null ? {} : { bookingNo: r.bookingNo }),
  ...times,
  ...(entryClosesAtMs === undefined ? {} : { entryClosesAtMs }),
  ...(r.fraudLockCaseId ? { fraudLockCaseId: r.fraudLockCaseId } : {}),
  fraudLockVersion: Number(r.fraudLockVersion),
});

const recordOf = (r: OfferRow): TransferOfferRecord => ({
  offerId: r.id,
  ticketId: r.ticketId,
  fromAccountId: r.fromAccountId,
  toAccountId: r.toAccountId,
  status: offerStatusOf(r.status),
  ...(r.withdrawReason ? { withdrawReason: r.withdrawReason as TransferOfferRecord['withdrawReason'] } : {}),
  expiresAtMs: r.expiresAt.getTime(),
  createdAtMs: r.createdAt.getTime(),
  ...(r.decidedAt ? { decidedAtMs: r.decidedAt.getTime() } : {}),
});

export interface DrizzleTransferStoreOptions {
  readonly database: Database;
  /** 수락·돌려주기 때 보낸 사람의 유효 기기 키를 폐기하고 새 보유자의 활성 기기를 잇는다(없으면 단위 시험) */
  readonly deviceKeys?: HolderDeviceConnector;
  /** Outbox ID(uuidv7)에 쓰는 시계. 없으면 시스템 시계(시험은 가짜 시계) */
  readonly clock?: Clock;
  /** trade.tickets 값 코덱. 없으면 JSON 대역(시험) */
  readonly outboxCodec?: TransferEventCodec;
}

export class DrizzleTransferStore implements TransferStore, TransferNoticeStore {
  readonly #outbox: TransferOutbox;
  constructor(private readonly o: DrizzleTransferStoreOptions) {
    this.#outbox = new TransferOutbox(o.outboxCodec === undefined ? {} : { codec: o.outboxCodec });
  }

  #clock(): Clock {
    return this.o.clock ?? systemClock;
  }

  async ticket(ticketId: string): Promise<TransferTicketSnapshot | undefined> {
    const [row] = await this.o.database.db.select().from(ticket).where(eq(ticket.id, ticketId)).limit(1);
    if (!row || !hasAccount(row)) return undefined;
    return snapshotOf(row, await this.#times(this.o.database.db, row), await this.#entryClose(this.o.database.db, row.eventId));
  }

  async gateFacts(t: { ticketId: string; eventId: string }): Promise<WalletGateFacts> {
    return (await gateFactsOf(this.o.database.db, [{ id: t.ticketId, eventId: t.eventId }])).get(t.ticketId) ?? {};
  }

  async activeTransferLock(eventId: string, payerAccountId: string, nowMs: number): Promise<{ caseId: string; expiresAtMs: number } | undefined> {
    return this.#activeLock(this.o.database.db, eventId, payerAccountId, nowMs);
  }

  /**
   * 양도 요청을 만든다. 한 트랜잭션에서 표 행을 잠그고 기한 지난 요청을 먼저 만료시킨 뒤,
   * 보유자·마감·잠금·진행 중 요청을 다시 본다. 같은 Idempotency-Key(offerId)는 처음 결과를 재생한다.
   */
  async createOffer(offer: TransferOfferRecord, nowMs: number): Promise<CreateOfferOutcome> {
    return this.o.database.transaction(async (tx) => {
      const [existing] = await tx.select().from(transferOffer).where(eq(transferOffer.id, offer.offerId)).limit(1);
      if (existing) return { kind: 'REPLAYED', offer: recordOf(existing) };
      const [row] = await tx.select().from(ticket).where(eq(ticket.id, offer.ticketId)).limit(1).for('update');
      if (!row || !hasAccount(row)) return { kind: 'REJECTED', reason: 'NOT_HOLDER' };
      // 기한 지난 요청을 먼저 만료시켜 표시를 푼다(RV-01). 만료 고리가 늦어도 새 요청·취소가 막히지 않는다.
      // 만료도 여섯 사건의 하나라 같은 트랜잭션에 사건·알림을 남긴다(IR-07).
      const expiring = await tx
        .select()
        .from(transferOffer)
        .where(and(eq(transferOffer.ticketId, row.id), eq(transferOffer.status, 'OFFERED'), lte(transferOffer.expiresAt, new Date(nowMs))))
        .for('update');
      await tx
        .update(transferOffer)
        .set({ status: 'EXPIRED', decidedAt: new Date(nowMs) })
        .where(and(eq(transferOffer.ticketId, row.id), eq(transferOffer.status, 'OFFERED'), lte(transferOffer.expiresAt, new Date(nowMs))));
      const writeExpired = async (): Promise<void> => {
        for (const e of expiring) {
          await writeTransferEffects(tx, this.#outbox, this.#clock(), {
            ticket: { ticketId: row.id, eventId: row.eventId, orderId: row.orderId },
            offerId: e.id,
            type: 'TRANSFER_EXPIRED',
            fromAccountId: e.fromAccountId,
            toAccountId: e.toAccountId,
            accountId: e.fromAccountId,
            nowMs,
          });
        }
      };
      const open = await tx.select({ id: transferOffer.id }).from(transferOffer).where(and(eq(transferOffer.ticketId, row.id), eq(transferOffer.status, 'OFFERED'))).limit(1);
      // 행 잠금을 기다린 뒤 같은 키의 앞 요청이 먼저 들어갔는지 본다(RV-04)
      const [sameKey] = await tx.select().from(transferOffer).where(eq(transferOffer.id, offer.offerId)).limit(1);
      if (sameKey) {
        await writeExpired();
        return { kind: 'REPLAYED', offer: recordOf(sameKey) };
      }
      let fresh: AccountTicketRow = row;
      if (!open[0] && (row.transferPending || row.status === 'TRANSFER_PENDING')) {
        await tx
          .update(ticket)
          .set({ status: row.status === 'TRANSFER_PENDING' ? 'ACTIVE' : row.status, transferPending: false, version: row.version + 1 })
          .where(eq(ticket.id, row.id));
        const [again] = await tx.select().from(ticket).where(eq(ticket.id, row.id)).limit(1);
        if (again && hasAccount(again)) fresh = again;
      }
      const lock = await this.#activeLock(tx, fresh.eventId, fresh.payerAccountId, nowMs);
      const reason = createOfferRejectionOf(snapshotOf(fresh, await this.#times(tx, fresh)), { callerAccountId: offer.fromAccountId, recipientAccountId: offer.toAccountId, nowMs, lockActive: lock !== undefined, entryRecorded: await this.#entryRecorded(tx, fresh.eventId, fresh.id) });
      if (reason) {
        await writeExpired();
        return { kind: 'REJECTED', reason };
      }
      const inserted = await tx
        .insert(transferOffer)
        .values({
          id: offer.offerId,
          ticketId: offer.ticketId,
          fromAccountId: offer.fromAccountId,
          toAccountId: offer.toAccountId,
          status: 'OFFERED',
          expiresAt: new Date(offer.expiresAtMs),
          createdAt: new Date(offer.createdAtMs),
        })
        .onConflictDoNothing()
        .returning({ id: transferOffer.id });
      if (inserted.length === 0) {
        // 같은 키의 동시 요청이거나 다른 요청이 진행 중이다. 같은 키면 처음 결과(REPLAYED), 아니면 409다(RV-04)
        const [sameKey] = await tx.select().from(transferOffer).where(eq(transferOffer.id, offer.offerId)).limit(1);
        await writeExpired();
        if (sameKey) return { kind: 'REPLAYED', offer: recordOf(sameKey) };
        return { kind: 'REJECTED', reason: 'TRANSFER_PENDING' };
      }
      await tx
        .update(ticket)
        .set({ status: 'TRANSFER_PENDING', transferPending: true, version: fresh.version + 1 })
        .where(eq(ticket.id, fresh.id));
      await writeExpired();
      await writeTransferEffects(tx, this.#outbox, this.#clock(), {
        ticket: { ticketId: fresh.id, eventId: fresh.eventId, orderId: fresh.orderId },
        offerId: offer.offerId,
        type: 'TRANSFER_OFFERED',
        fromAccountId: offer.fromAccountId,
        toAccountId: offer.toAccountId,
        accountId: offer.fromAccountId,
        nowMs,
        ...(offer.weakReauth === true ? { weakReauth: true } : {}),
      });
      return { kind: 'CREATED', offer };
    });
  }

  async getOffer(offerId: string): Promise<TransferOfferRecord | undefined> {
    const [row] = await this.o.database.db.select().from(transferOffer).where(eq(transferOffer.id, offerId)).limit(1);
    return row ? recordOf(row) : undefined;
  }

  async openOffer(ticketId: string): Promise<TransferOfferRecord | undefined> {
    const [row] = await this.o.database.db
      .select()
      .from(transferOffer)
      .where(and(eq(transferOffer.ticketId, ticketId), eq(transferOffer.status, 'OFFERED')))
      .limit(1);
    return row ? recordOf(row) : undefined;
  }

  async listOffers(input: ListTransfersInput): Promise<ListTransfersResult> {
    const where = and(
      eq(transferOffer.toAccountId, input.recipientAccountId),
      // 자기 양도(옛 데이터 포함)는 받은 요청 목록에 넣지 않는다. role이 SENDER로 어긋나고 수락하면 재발급 통제를 우회한다
      sql`${transferOffer.fromAccountId} <> ${transferOffer.toAccountId}`,
      input.statuses.length === 0 ? undefined : inArray(transferOffer.status, [...input.statuses]),
      input.cursor === undefined
        ? undefined
        : or(
            lt(transferOffer.createdAt, new Date(input.cursor.createdAtMs)),
            and(eq(transferOffer.createdAt, new Date(input.cursor.createdAtMs)), lt(transferOffer.id, input.cursor.offerId)),
          ),
    );
    const rows = await this.o.database.db
      .select({ offer: transferOffer, eventId: ticket.eventId, seatLabel: ticket.seatLabel })
      .from(transferOffer)
      .innerJoin(ticket, eq(ticket.id, transferOffer.ticketId))
      .where(where)
      .orderBy(desc(transferOffer.createdAt), desc(transferOffer.id))
      .limit(input.limit + 1);
    const page = rows.slice(0, input.limit);
    const last = page[page.length - 1];
    return {
      offers: page.map((r): TransferOfferListRow => ({ ...recordOf(r.offer), eventId: r.eventId, ...(r.seatLabel === null ? {} : { seatLabel: r.seatLabel }) })),
      ...(rows.length > input.limit && last ? { nextCursor: { createdAtMs: last.offer.createdAt.getTime(), offerId: last.offer.id } } : {}),
    };
  }

  async claimLookup(input: { accountId: string; nowMs: number; windowMs: number; limit: number }): Promise<RecipientLookupClaim> {
    return this.o.database.transaction(async (tx) => {
      // 같은 계정의 동시 조회를 한 차례로 만든다(동시 12건이 10·2로 갈리는 시험 T7 ③)
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${input.accountId}::text, 0))`);
      const [counted] = await tx
        .select({
          n: sql<number>`count(*)::int`,
          oldest: sql<Date | string | null>`min(${transferRecipientLookup.lookedUpAt})`,
        })
        .from(transferRecipientLookup)
        .where(
          and(
            eq(transferRecipientLookup.accountId, input.accountId),
            gt(transferRecipientLookup.lookedUpAt, new Date(input.nowMs - input.windowMs)),
            sql`${transferRecipientLookup.result} <> 'LIMITED'`,
          ),
        );
      if (Number(counted?.n ?? 0) >= input.limit) {
        // 한도에 걸린 뒤의 시도는 창(1시간)마다 한 행만 남긴다(ADR-0383 결정의 보충, D25-8 바4). 위 잠금이 같은 계정을 한 차례로 만들어 둘이 들어가지 않는다
        const [logged] = await tx
          .select({ id: transferRecipientLookup.id })
          .from(transferRecipientLookup)
          .where(and(eq(transferRecipientLookup.accountId, input.accountId), gt(transferRecipientLookup.lookedUpAt, new Date(input.nowMs - input.windowMs)), eq(transferRecipientLookup.result, 'LIMITED')))
          .limit(1);
        if (!logged) await tx.insert(transferRecipientLookup).values({ id: randomUUID(), accountId: input.accountId, lookedUpAt: new Date(input.nowMs), result: 'LIMITED' });
        const oldest = counted?.oldest === null || counted?.oldest === undefined ? input.nowMs : new Date(counted.oldest).getTime();
        return { kind: 'LIMITED', retryAfterSeconds: Math.max(1, Math.ceil((oldest + input.windowMs - input.nowMs) / 1000)) };
      }
      const id = randomUUID();
      await tx.insert(transferRecipientLookup).values({ id, accountId: input.accountId, lookedUpAt: new Date(input.nowMs), result: 'UNAVAILABLE' });
      return { kind: 'ALLOWED', lookupId: id };
    });
  }

  async finishLookup(lookupId: string, result: RecipientLookupResult): Promise<void> {
    await this.o.database.db.update(transferRecipientLookup).set({ result }).where(eq(transferRecipientLookup.id, lookupId));
  }

  /**
   * 받는 사람이 양도를 수락한다. 표 → 요청 차례로 행 잠금을 잡고, 이미 수락된 요청은 처음 결과를 재생한다.
   * 같은 표를 노리는 수락이 몰려 풀 대기(server-busy)가 나면 한 트랜잭션도 시작하지 않은 상태라 두 번까지 다시 잡는다.
   */
  async accept(i: { offerId: string; accountId: string; nowMs: number }): Promise<DecideOutcome> {
    // 경합 시험 T3 ④처럼 30개가 한꺼번에 와도 수락 하나가 429로 새지 않게 하는 것이다(운영에서도 같은 뜻).
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await this.o.database.transaction(async (tx) => {
          // 행 잠금 차례는 티켓 → 요청이다. setTransferLock과 같은 차례로 교착을 막는다(RV-02).
          // 요청의 티켓을 한 문장으로 찾으며 바로 잠근다(요청 조회를 앞에 두지 않아 같은 순간에 들어온 수락이 행 잠금을 먼저 잡는다).
          const [t] = await tx
            .select()
            .from(ticket)
            .where(sql`${ticket.id} = (select ticket_id from transfer_offer where id = ${i.offerId})`)
            .limit(1)
            .for('update');
          if (!t) return { kind: 'REJECTED', reason: 'NOT_FOUND' };
          const [offerRow] = await tx.select().from(transferOffer).where(eq(transferOffer.id, i.offerId)).limit(1).for('update');
          if (!offerRow) return { kind: 'REJECTED', reason: 'NOT_FOUND' };
          const current = recordOf(offerRow);
          if (current.toAccountId !== i.accountId) return { kind: 'REJECTED', reason: 'NOT_RECIPIENT' };
          const reason = acceptRejectionOf(current, { accountId: i.accountId, nowMs: i.nowMs, ...(await this.#times(tx, t)) });
          if (reason) return { kind: 'REJECTED', reason };
          // 이미 수락한 요청의 재생은 표 상태와 상관없이 처음 결과다(멱등)
          if (current.status === 'ACCEPTED') return { kind: 'OK', offer: current, replayed: true };
          // 겹친 가드 D2: 요청이 남아 있어도 끝난 표(환급·무효·취소 접수·부정 표시)는 받지 않는다
          if (ENDED_STATUSES.has(ticketStatusOf(t.status))) return { kind: 'REJECTED', reason: 'ALREADY_ENDED' };
          if (t.accountId !== current.fromAccountId) return { kind: 'REJECTED', reason: 'NOT_OFFERED' };
          // 보낸 사람이 이미 들어갔으면 넘기지 않는다: 새 키로 한 장에 두 명이 들어간다(§9 4번). 스캔 수신도 이 표의 행 잠금을 잡아 순서가 정해진다
          if (await this.#entryRecorded(tx, t.eventId, t.id)) return { kind: 'REJECTED', reason: 'ENTRY_STARTED' };
          await tx.update(transferOffer).set({ status: 'ACCEPTED', decidedAt: new Date(i.nowMs) }).where(eq(transferOffer.id, i.offerId));
          await this.o.deviceKeys?.handOverInTx(tx, { ticketId: t.id, eventId: t.eventId, toAccountId: current.toAccountId, nowMs: i.nowMs });
          await tx
            .update(ticket)
            .set({ accountId: current.toAccountId, status: 'ACTIVE', transferPending: false, keyRevokedAt: new Date(i.nowMs), version: t.version + 1 })
            .where(eq(ticket.id, t.id));
          await writeTransferEffects(tx, this.#outbox, this.#clock(), {
            ticket: { ticketId: t.id, eventId: t.eventId, orderId: t.orderId },
            offerId: current.offerId,
            type: 'TRANSFER_ACCEPTED',
            fromAccountId: current.fromAccountId,
            toAccountId: current.toAccountId,
            accountId: current.toAccountId,
            nowMs: i.nowMs,
          });
          return { kind: 'OK', offer: { ...current, status: 'ACCEPTED', decidedAtMs: i.nowMs }, replayed: false };
        });
      } catch (e) {
        const busy = typeof e === 'object' && e !== null && (e as { slug?: unknown }).slug === 'server-busy';
        if (busy && attempt < 2) {
          await new Promise((resolve) => setTimeout(resolve, 20 * (attempt + 1)));
          continue;
        }
        throw e;
      }
    }
  }

  /** 받는 사람이 양도를 거절한다. 표 → 요청 차례로 잠그고, 이미 거절된 요청은 처음 결과를 재생한다 */
  async reject(i: { offerId: string; accountId: string; nowMs: number }): Promise<DecideOutcome> {
    return this.o.database.transaction(async (tx) => {
      const [peek] = await tx.select().from(transferOffer).where(eq(transferOffer.id, i.offerId)).limit(1);
      if (!peek) return { kind: 'REJECTED', reason: 'NOT_FOUND' };
      const [t] = await tx.select().from(ticket).where(eq(ticket.id, peek.ticketId)).limit(1).for('update');
      if (!t) return { kind: 'REJECTED', reason: 'NOT_FOUND' };
      const [offerRow] = await tx.select().from(transferOffer).where(eq(transferOffer.id, i.offerId)).limit(1).for('update');
      if (!offerRow) return { kind: 'REJECTED', reason: 'NOT_FOUND' };
      const offer = recordOf(offerRow);
      const reason = rejectRejectionOf(offer, { accountId: i.accountId, nowMs: i.nowMs, ...(await this.#times(tx, t)) });
      if (reason) return { kind: 'REJECTED', reason };
      if (offer.status === 'REJECTED') return { kind: 'OK', offer, replayed: true };
      await tx.update(transferOffer).set({ status: 'REJECTED', decidedAt: new Date(i.nowMs) }).where(eq(transferOffer.id, i.offerId));
      await tx
        .update(ticket)
        .set({ status: t.status === 'TRANSFER_PENDING' ? 'ACTIVE' : t.status, transferPending: false, version: t.version + 1 })
        .where(eq(ticket.id, t.id));
      await writeTransferEffects(tx, this.#outbox, this.#clock(), {
        ticket: { ticketId: t.id, eventId: t.eventId, orderId: t.orderId },
        offerId: offer.offerId,
        type: 'TRANSFER_REJECTED',
        fromAccountId: offer.fromAccountId,
        toAccountId: offer.toAccountId,
        accountId: offer.fromAccountId,
        nowMs: i.nowMs,
      });
      return { kind: 'OK', offer: { ...offer, status: 'REJECTED', decidedAtMs: i.nowMs }, replayed: false };
    });
  }

  /** 보낸 사람이 요청을 철회한다(사유 SENDER). 이미 철회된 요청은 처음 결과를 재생한다 */
  async withdraw(i: { offerId: string; accountId: string; nowMs: number }): Promise<DecideOutcome> {
    return this.o.database.transaction(async (tx) => {
      const [peek] = await tx.select().from(transferOffer).where(eq(transferOffer.id, i.offerId)).limit(1);
      if (!peek) return { kind: 'REJECTED', reason: 'NOT_FOUND' };
      const [t] = await tx.select().from(ticket).where(eq(ticket.id, peek.ticketId)).limit(1).for('update');
      if (!t) return { kind: 'REJECTED', reason: 'NOT_FOUND' };
      const [offerRow] = await tx.select().from(transferOffer).where(eq(transferOffer.id, i.offerId)).limit(1).for('update');
      if (!offerRow) return { kind: 'REJECTED', reason: 'NOT_FOUND' };
      const offer = recordOf(offerRow);
      const reason = withdrawRejectionOf(offer, { accountId: i.accountId, nowMs: i.nowMs });
      if (reason) return { kind: 'REJECTED', reason };
      if (offer.status === 'WITHDRAWN') return { kind: 'OK', offer, replayed: true };
      await tx.update(transferOffer).set({ status: 'WITHDRAWN', withdrawReason: 'SENDER', decidedAt: new Date(i.nowMs) }).where(eq(transferOffer.id, i.offerId));
      await tx
        .update(ticket)
        .set({ status: t.status === 'TRANSFER_PENDING' ? 'ACTIVE' : t.status, transferPending: false, version: t.version + 1 })
        .where(eq(ticket.id, t.id));
      await writeTransferEffects(tx, this.#outbox, this.#clock(), {
        ticket: { ticketId: t.id, eventId: t.eventId, orderId: t.orderId },
        offerId: offer.offerId,
        type: 'TRANSFER_WITHDRAWN',
        fromAccountId: offer.fromAccountId,
        toAccountId: offer.toAccountId,
        accountId: offer.fromAccountId,
        reason: 'SENDER',
        nowMs: i.nowMs,
      });
      return { kind: 'OK', offer: { ...offer, status: 'WITHDRAWN', withdrawReason: 'SENDER', decidedAtMs: i.nowMs }, replayed: false };
    });
  }

  /**
   * 받은 표를 결제자에게 돌려준다. 표 행 잠금 안에서 입장 기록·동결·보유자를 보고,
   * (계정, Idempotency-Key) 기록을 표 변경과 같은 트랜잭션에 남긴다.
   */
  async returnToPayer(i: { ticketId: string; accountId: string; nowMs: number; idempotencyKey: string }): Promise<ReturnOutcome> {
    return this.o.database.transaction(async (tx) => {
      // 표 행 잠금이 같은 표의 동시 돌려주기를 한 차례로 만든다. 재생은 판정보다 먼저 본다(같은 키·같은 표)
      const [t] = await tx.select().from(ticket).where(eq(ticket.id, i.ticketId)).limit(1).for('update');
      if (!t || !hasAccount(t)) return { kind: 'REJECTED', reason: 'NOT_FOUND' };
      const [recorded] = await tx
        .select({ ticketId: ticketReturn.ticketId })
        .from(ticketReturn)
        .where(and(eq(ticketReturn.accountId, i.accountId), eq(ticketReturn.idempotencyKey, i.idempotencyKey)))
        .limit(1);
      if (recorded) return recorded.ticketId === i.ticketId ? { kind: 'OK', ticketId: recorded.ticketId, replayed: true } : { kind: 'REJECTED', reason: 'IDEMPOTENCY_KEY_REUSED' };
      const entry = await this.#entryRecorded(tx, t.eventId, t.id);
      const entryClose = await this.#entryClose(tx, t.eventId);
      const times = await this.#times(tx, t);
      const reason = returnRejectionOf(snapshotOf(t, times, entryClose), {
        accountId: i.accountId,
        nowMs: i.nowMs,
        ...times,
        ...(entryClose === undefined ? {} : { entryClosesAtMs: entryClose }),
        entryRecorded: entry,
      });
      if (reason) return { kind: 'REJECTED', reason };
      // 기록을 표 변경과 같은 트랜잭션에 쓴다. 쓰기가 실패하면 보유자·키·표시가 모두 되돌아간다(T8 ②)
      const inserted = await tx
        .insert(ticketReturn)
        .values({ idempotencyKey: i.idempotencyKey, accountId: i.accountId, ticketId: t.id, returnedAt: new Date(i.nowMs) })
        .onConflictDoNothing()
        .returning({ ticketId: ticketReturn.ticketId });
      if (inserted.length === 0) {
        // 같은 키로 다른 표를 동시에 돌려준 경우(표 행이 달라 함께 들어왔다)
        const [other] = await tx
          .select({ ticketId: ticketReturn.ticketId })
          .from(ticketReturn)
          .where(and(eq(ticketReturn.accountId, i.accountId), eq(ticketReturn.idempotencyKey, i.idempotencyKey)))
          .limit(1);
        return other && other.ticketId !== i.ticketId ? { kind: 'REJECTED', reason: 'IDEMPOTENCY_KEY_REUSED' } : { kind: 'OK', ticketId: t.id, replayed: true };
      }
      await this.o.deviceKeys?.handOverInTx(tx, { ticketId: t.id, eventId: t.eventId, toAccountId: t.payerAccountId, nowMs: i.nowMs });
      await tx
        .update(ticket)
        .set({ accountId: t.payerAccountId, status: 'ACTIVE', transferPending: false, keyRevokedAt: new Date(i.nowMs), version: t.version + 1 })
        .where(eq(ticket.id, t.id));
      const offerId = await this.#lastOfferId(tx, t.id);
      await writeTransferEffects(tx, this.#outbox, this.#clock(), {
        ticket: { ticketId: t.id, eventId: t.eventId, orderId: t.orderId },
        offerId,
        type: 'TICKET_RETURNED',
        fromAccountId: t.accountId,
        toAccountId: t.payerAccountId,
        accountId: t.payerAccountId,
        nowMs: i.nowMs,
      });
      return { kind: 'OK', ticketId: t.id, replayed: false };
    });
  }

  /** 기한 지난 OFFERED를 EXPIRED로 바꾸고 표시를 푼다. 다른 정비가 잡은 행은 건너뛰고(SKIP LOCKED) limit건까지 본다 */
  async expireOffers(nowMs: number, limit: number): Promise<number> {
    return this.o.database.transaction(async (tx) => {
      const expired = and(eq(transferOffer.status, 'OFFERED'), lte(transferOffer.expiresAt, new Date(nowMs)));
      const due = await tx.select({ ticketId: transferOffer.ticketId }).from(transferOffer).where(expired).orderBy(asc(transferOffer.expiresAt)).limit(limit);
      if (due.length === 0) return 0;
      // 수락·철회와 같이 표 → 요청 차례로 잡는다. 남이 잡은 표는 건너뛰고 다음 틱이 본다
      const free = await tx
        .select({ id: ticket.id })
        .from(ticket)
        .where(inArray(ticket.id, due.map((d) => d.ticketId)))
        .orderBy(asc(ticket.id))
        .for('update', { skipLocked: true });
      if (free.length === 0) return 0;
      const rows = await tx.select().from(transferOffer).where(and(expired, inArray(transferOffer.ticketId, free.map((t) => t.id)))).for('update');
      for (const r of rows) {
        await tx.update(transferOffer).set({ status: 'EXPIRED', decidedAt: new Date(nowMs) }).where(eq(transferOffer.id, r.id));
        // 표시를 끄고 TRANSFER_PENDING이면 ACTIVE로 되돌린다(다른 상태는 그대로)
        await tx.execute(
          sql`update ticket set transfer_pending = false, status = case when status = 'TRANSFER_PENDING' then 'ACTIVE' else status end, version = version + 1 where id = ${r.ticketId}::uuid`,
        );
        const [t] = await tx
          .select({ id: ticket.id, eventId: ticket.eventId, orderId: ticket.orderId })
          .from(ticket)
          .where(eq(ticket.id, r.ticketId))
          .limit(1);
        if (t) {
          await writeTransferEffects(tx, this.#outbox, this.#clock(), {
            ticket: { ticketId: t.id, eventId: t.eventId, orderId: t.orderId },
            offerId: r.id,
            type: 'TRANSFER_EXPIRED',
            fromAccountId: r.fromAccountId,
            toAccountId: r.toAccountId,
            accountId: r.fromAccountId,
            nowMs,
          });
        }
      }
      return rows.length;
    });
  }

  // ---- F-05-11: 연기 철회·탈퇴 참여자 ----

  /** 연기 확정 때 그 회차의 OFFERED를 모두 WITHDRAWN(EVENT_POSTPONED)로 바꾸고 표시를 되돌린다(멱등) */
  async withdrawForEvent(i: { eventId: string; reason: 'EVENT_POSTPONED'; postponedToMs?: number; nowMs: number }): Promise<{ withdrawn: readonly string[] }> {
    return this.o.database.transaction(async (tx) => {
      if (i.postponedToMs !== undefined) await postponeEvent(tx, { eventId: i.eventId, postponedToMs: i.postponedToMs, nowMs: i.nowMs });
      await this.#lockTickets(tx, and(eq(ticket.eventId, i.eventId), sql`exists (select 1 from transfer_offer o where o.ticket_id = ${ticket.id} and o.status = 'OFFERED')`));
      const rows = await tx
        .select({ offer: transferOffer, t: ticket })
        .from(transferOffer)
        .innerJoin(ticket, eq(ticket.id, transferOffer.ticketId))
        .where(and(eq(ticket.eventId, i.eventId), eq(transferOffer.status, 'OFFERED')))
        .orderBy(asc(transferOffer.createdAt), asc(transferOffer.id))
        .for('update');
      const withdrawn: string[] = [];
      for (const { offer, t } of rows) {
        await tx.update(transferOffer).set({ status: 'WITHDRAWN', withdrawReason: i.reason, decidedAt: new Date(i.nowMs) }).where(eq(transferOffer.id, offer.id));
        await this.#releaseTicket(tx, t.id, i.nowMs);
        await writeTransferEffects(tx, this.#outbox, this.#clock(), {
          ticket: { ticketId: t.id, eventId: t.eventId, orderId: t.orderId },
          offerId: offer.id,
          type: 'TRANSFER_WITHDRAWN',
          fromAccountId: offer.fromAccountId,
          toAccountId: offer.toAccountId,
          accountId: offer.fromAccountId,
          reason: 'EVENT_POSTPONED',
          nowMs: i.nowMs,
        });
        withdrawn.push(offer.id);
      }
      return { withdrawn };
    });
  }

  async accountTransfers(i: { accountId: string }): Promise<{ heldReceived: readonly string[]; sentOffers: readonly string[]; receivedOffers: readonly string[] }> {
    const held = await this.o.database.db
      .select({ id: ticket.id, status: ticket.status })
      .from(ticket)
      .where(and(eq(ticket.accountId, i.accountId), sql`${ticket.payerAccountId} <> ${i.accountId}`))
      .orderBy(asc(ticket.id));
    const heldReceived = held.filter((t) => !ENDED_STATUSES.has(ticketStatusOf(t.status))).map((t) => t.id);
    const sent = await this.o.database.db
      .select({ id: transferOffer.id })
      .from(transferOffer)
      .where(and(eq(transferOffer.fromAccountId, i.accountId), eq(transferOffer.status, 'OFFERED')))
      .orderBy(asc(transferOffer.id));
    const received = await this.o.database.db
      .select({ id: transferOffer.id })
      .from(transferOffer)
      .where(and(eq(transferOffer.toAccountId, i.accountId), eq(transferOffer.status, 'OFFERED'), sql`${transferOffer.fromAccountId} <> ${transferOffer.toAccountId}`))
      .orderBy(asc(transferOffer.id));
    return { heldReceived, sentOffers: sent.map((o) => o.id), receivedOffers: received.map((o) => o.id) };
  }

  async returnForAccount(i: { ticketId: string; accountId: string; nowMs: number }): Promise<'RETURNED' | 'FROZEN' | 'ENTRY_RECORDED'> {
    return this.o.database.transaction(async (tx) => {
      const [t] = await tx.select().from(ticket).where(eq(ticket.id, i.ticketId)).limit(1).for('update');
      if (!t || !hasAccount(t) || t.accountId !== i.accountId || t.payerAccountId === i.accountId) throw new Error('돌려줄 받은 표가 아니다');
      if (ENDED_STATUSES.has(ticketStatusOf(t.status))) throw new Error('이미 끝난 표다');
      const entry = await this.#entryRecorded(tx, t.eventId, t.id);
      if (entry) return 'ENTRY_RECORDED';
      const entryClose = await this.#entryClose(tx, t.eventId);
      if (ownershipFrozen(await this.#times(tx, t), entryClose, i.nowMs)) {
        await this.o.deviceKeys?.revokeAndNotifyInTx(tx, { ticketId: t.id, eventId: t.eventId, nowMs: i.nowMs });
        return 'FROZEN';
      }
      await this.o.deviceKeys?.handOverInTx(tx, { ticketId: t.id, eventId: t.eventId, toAccountId: t.payerAccountId, nowMs: i.nowMs });
      await tx
        .update(ticket)
        .set({ accountId: t.payerAccountId, status: 'ACTIVE', transferPending: false, keyRevokedAt: new Date(i.nowMs), version: t.version + 1 })
        .where(eq(ticket.id, t.id));
      const offerId = await this.#lastOfferId(tx, t.id);
      await writeTransferEffects(tx, this.#outbox, this.#clock(), {
        ticket: { ticketId: t.id, eventId: t.eventId, orderId: t.orderId },
        offerId,
        type: 'TICKET_RETURNED',
        fromAccountId: t.accountId,
        toAccountId: t.payerAccountId,
        accountId: t.payerAccountId,
        nowMs: i.nowMs,
      });
      return 'RETURNED';
    });
  }

  async withdrawForAccount(i: { offerId: string; accountId: string; nowMs: number }): Promise<void> {
    await this.o.database.transaction(async (tx) => {
      await this.#lockTickets(tx, sql`${ticket.id} = (select o.ticket_id from transfer_offer o where o.id = ${i.offerId}::uuid)`);
      const [row] = await tx
        .select({ offer: transferOffer, t: ticket })
        .from(transferOffer)
        .innerJoin(ticket, eq(ticket.id, transferOffer.ticketId))
        .where(eq(transferOffer.id, i.offerId))
        .limit(1)
        .for('update');
      if (!row || row.offer.fromAccountId !== i.accountId || row.offer.status !== 'OFFERED') return;
      await tx.update(transferOffer).set({ status: 'WITHDRAWN', withdrawReason: 'ACCOUNT_DELETED', decidedAt: new Date(i.nowMs) }).where(eq(transferOffer.id, i.offerId));
      await this.#releaseTicket(tx, row.t.id, i.nowMs);
      await writeTransferEffects(tx, this.#outbox, this.#clock(), {
        ticket: { ticketId: row.t.id, eventId: row.t.eventId, orderId: row.t.orderId },
        offerId: i.offerId,
        type: 'TRANSFER_WITHDRAWN',
        fromAccountId: row.offer.fromAccountId,
        toAccountId: row.offer.toAccountId,
        accountId: row.offer.fromAccountId,
        reason: 'OTHER',
        nowMs: i.nowMs,
      });
    });
  }

  async rejectForAccount(i: { offerId: string; accountId: string; nowMs: number }): Promise<void> {
    await this.o.database.transaction(async (tx) => {
      await this.#lockTickets(tx, sql`${ticket.id} = (select o.ticket_id from transfer_offer o where o.id = ${i.offerId}::uuid)`);
      const [row] = await tx
        .select({ offer: transferOffer, t: ticket })
        .from(transferOffer)
        .innerJoin(ticket, eq(ticket.id, transferOffer.ticketId))
        .where(eq(transferOffer.id, i.offerId))
        .limit(1)
        .for('update');
      if (!row || row.offer.toAccountId !== i.accountId || row.offer.status !== 'OFFERED') return;
      await tx.update(transferOffer).set({ status: 'REJECTED', decidedAt: new Date(i.nowMs) }).where(eq(transferOffer.id, i.offerId));
      await this.#releaseTicket(tx, row.t.id, i.nowMs);
      await writeTransferEffects(tx, this.#outbox, this.#clock(), {
        ticket: { ticketId: row.t.id, eventId: row.t.eventId, orderId: row.t.orderId },
        offerId: i.offerId,
        type: 'TRANSFER_REJECTED',
        fromAccountId: row.offer.fromAccountId,
        toAccountId: row.offer.toAccountId,
        accountId: row.offer.fromAccountId,
        nowMs: i.nowMs,
      });
    });
  }

  /**
   * 탈퇴 참여자의 정리(IR-15): 받은 표 돌려주기·보낸 요청 철회·받은 요청 거절을 한 트랜잭션으로 한다.
   * 동결이면 키만 폐기하고 PENDING, 입장 기록이면 손대지 않고 PENDING이다. 모두 끝나면 계정의 입장 기기도 지운다(ADR-0493 보완).
   */
  async processAccountWithdrawal(i: { accountId: string; nowMs: number; deadlineAtMs?: number }): Promise<TransferWithdrawalResult> {
    return this.o.database.transaction(async (tx) => {
      await lockAdmissionDevices(tx, i.accountId);
      await this.#lockTickets(
        tx,
        or(
          and(eq(ticket.accountId, i.accountId), sql`${ticket.payerAccountId} <> ${i.accountId}`),
          sql`${ticket.id} in (select o.ticket_id from transfer_offer o where o.status = 'OFFERED' and (o.from_account_id = ${i.accountId}::uuid or o.to_account_id = ${i.accountId}::uuid))`,
        ),
      );
      const held = await tx
        .select()
        .from(ticket)
        .where(and(eq(ticket.accountId, i.accountId), sql`${ticket.payerAccountId} <> ${i.accountId}`))
        .orderBy(asc(ticket.id))
        .for('update');
      const offers = await tx
        .select({ offer: transferOffer, t: ticket })
        .from(transferOffer)
        .innerJoin(ticket, eq(ticket.id, transferOffer.ticketId))
        .where(and(eq(transferOffer.status, 'OFFERED'), or(eq(transferOffer.fromAccountId, i.accountId), eq(transferOffer.toAccountId, i.accountId))))
        .orderBy(asc(transferOffer.id))
        .for('update');
      let returnedTickets = 0;
      let pendingReceivedTickets = 0;
      for (const t of held.filter(hasAccount)) {
        if (ENDED_STATUSES.has(ticketStatusOf(t.status))) continue;
        const entry = await this.#entryRecorded(tx, t.eventId, t.id);
        const entryClose = await this.#entryClose(tx, t.eventId);
        if (entry || ownershipFrozen(await this.#times(tx, t), entryClose, i.nowMs)) {
          if (!entry) await this.o.deviceKeys?.revokeAndNotifyInTx(tx, { ticketId: t.id, eventId: t.eventId, nowMs: i.nowMs });
          pendingReceivedTickets += 1;
          continue;
        }
        await this.o.deviceKeys?.handOverInTx(tx, { ticketId: t.id, eventId: t.eventId, toAccountId: t.payerAccountId, nowMs: i.nowMs });
        await tx
          .update(ticket)
          .set({ accountId: t.payerAccountId, status: 'ACTIVE', transferPending: false, keyRevokedAt: new Date(i.nowMs), version: t.version + 1 })
          .where(eq(ticket.id, t.id));
        const offerId = await this.#lastOfferId(tx, t.id);
        await writeTransferEffects(tx, this.#outbox, this.#clock(), {
          ticket: { ticketId: t.id, eventId: t.eventId, orderId: t.orderId },
          offerId,
          type: 'TICKET_RETURNED',
          fromAccountId: t.accountId,
          toAccountId: t.payerAccountId,
          accountId: t.payerAccountId,
          nowMs: i.nowMs,
        });
        returnedTickets += 1;
      }
      let withdrawnOffers = 0;
      let rejectedOffers = 0;
      for (const { offer, t } of offers) {
        if (offer.fromAccountId === i.accountId) {
          await tx.update(transferOffer).set({ status: 'WITHDRAWN', withdrawReason: 'ACCOUNT_DELETED', decidedAt: new Date(i.nowMs) }).where(eq(transferOffer.id, offer.id));
          await this.#releaseTicket(tx, t.id, i.nowMs);
          await writeTransferEffects(tx, this.#outbox, this.#clock(), {
            ticket: { ticketId: t.id, eventId: t.eventId, orderId: t.orderId },
            offerId: offer.id,
            type: 'TRANSFER_WITHDRAWN',
            fromAccountId: offer.fromAccountId,
            toAccountId: offer.toAccountId,
            accountId: offer.fromAccountId,
            reason: 'OTHER',
            nowMs: i.nowMs,
          });
          withdrawnOffers += 1;
        } else if (offer.toAccountId === i.accountId) {
          await tx.update(transferOffer).set({ status: 'REJECTED', decidedAt: new Date(i.nowMs) }).where(eq(transferOffer.id, offer.id));
          await this.#releaseTicket(tx, t.id, i.nowMs);
          await writeTransferEffects(tx, this.#outbox, this.#clock(), {
            ticket: { ticketId: t.id, eventId: t.eventId, orderId: t.orderId },
            offerId: offer.id,
            type: 'TRANSFER_REJECTED',
            fromAccountId: offer.fromAccountId,
            toAccountId: offer.toAccountId,
            accountId: offer.fromAccountId,
            nowMs: i.nowMs,
          });
          rejectedOffers += 1;
        }
      }
      const state = pendingReceivedTickets === 0 ? 'DONE' : 'PENDING';
      if (state === 'DONE') await this.#eraseAdmissionDevices(tx, i.accountId);
      await tx.insert(transferWithdrawalRun).values({
        id: randomUUID(),
        accountId: i.accountId,
        deadlineAt: i.deadlineAtMs === undefined ? null : new Date(i.deadlineAtMs),
        state,
        returnedTickets,
        withdrawnOffers,
        rejectedOffers,
        pendingReceivedTickets,
        pendingSentOffers: 0,
        pendingReceivedOffers: 0,
        createdAt: new Date(i.nowMs),
      });
      return { state, returnedTickets, withdrawnOffers, rejectedOffers, pendingReceivedTickets, pendingSentOffers: 0, pendingReceivedOffers: 0 };
    });
  }

  /** 계정의 입장 기기(이름·공개키)를 폐기한 것까지 모두 지운다. 티켓별 device_key는 입장 원장의 일부라 티켓과 함께 남는다 */
  async #eraseAdmissionDevices(tx: DbTransaction, accountId: string): Promise<void> {
    const gone = await tx.execute(sql`delete from account_admission_device where account_id = ${accountId} returning device_id`);
    if (gone.rows.length === 0) return;
    const clock = this.#clock();
    await recordErasure(tx, clock, { service: 'ticket-svc', target: 'admission-device', basis: 'WITHDRAWAL', refs: [accountId], erasedAt: clock.now() });
  }

  /** 가장 오래된 탈퇴 PENDING(계정별 마지막 호출이 PENDING)의 나이(초). 없으면 undefined */
  async pendingWithdrawalSeconds(nowMs: number): Promise<number | undefined> {
    const rows = (await this.o.database.db.execute(sql`
      select min(r.created_at) as oldest
      from (
        select distinct on (account_id) account_id, state, created_at
        from transfer_withdrawal_run
        order by account_id, created_at desc, id desc
      ) r
      where r.state = 'PENDING'`)).rows as { oldest: Date | string | null }[];
    const oldest = rows[0]?.oldest;
    if (oldest === null || oldest === undefined) return undefined;
    return Math.max(0, (nowMs - new Date(oldest).getTime()) / 1000);
  }

  /** 보존이 끝나 지운 행을 같은 트랜잭션에서 파기 기록으로 남긴다(ADR-0555) */
  #recordErased(tx: DbTransaction, target: string, rows: readonly { id: string }[]): Promise<void> {
    const clock = this.#clock();
    return recordErasure(tx, clock, { service: 'ticket-svc', target, basis: 'RETENTION_EXPIRED', refs: rows.map((r) => r.id), erasedAt: clock.now() });
  }

  /**
   * 보존 기간(30일 [가정])이 지난 탈퇴 참여자 호출 기록을 지운다(IR-03 정리, IR-15).
   * 계정마다 마지막 한 행은 남긴다: `pendingWithdrawalSeconds`가 그 행을 보므로, 지우면 오래 멈춘 PENDING이 지표에서 사라진다.
   * 한 문장이라 정비가 겹쳐도 같은 행을 두 번 세지 않는다.
   */
  async purgeWithdrawalRuns(beforeMs: number): Promise<number> {
    return this.o.database.transaction(async (tx) => {
      const rows = (await tx.execute(sql`
      with latest as (
        select distinct on (account_id) id
        from transfer_withdrawal_run
        order by account_id, created_at desc, id desc
      )
      delete from transfer_withdrawal_run r
      where r.created_at < ${new Date(beforeMs)}
        and r.id not in (select id from latest)
      returning r.id`)).rows as { id: string }[];
      await this.#recordErased(tx, 'transfer-withdrawal-run', rows);
      return rows.length;
    });
  }

  // ---- transfer_notice 보내기 표(TransferNoticeStore) ----

  /**
   * 보낼 때가 된 알림 행을 SKIP LOCKED로 잡고 lease_until을 밀어 다른 파드가 겹쳐 집지 않게 한다.
   * 잡은 행의 attempts는 이번 보내기를 더한 값이다.
   */
  async claimDue(nowMs: number, limit: number, leaseMs: number): Promise<readonly StoredTransferNotice[]> {
    const rows = (await this.o.database.db.execute(sql`
      with due as (
        select id from transfer_notice
        where sent_at is null and next_attempt_at <= ${new Date(nowMs)}
          and (lease_until is null or lease_until <= ${new Date(nowMs)})
        order by next_attempt_at, created_at
        limit ${limit}
        for update skip locked
      )
      update transfer_notice n
      set attempts = n.attempts + 1, lease_until = ${new Date(nowMs + leaseMs)}
      from due
      where n.id = due.id
      returning n.id, n.type, n.party, n.offer_id, n.ticket_id, n.event_id, n.account_id, n.reason, n.created_at, n.attempts`)).rows as {
      id: string;
      type: string;
      party: string;
      offer_id: string;
      ticket_id: string;
      event_id: string;
      account_id: string;
      reason: string | null;
      created_at: Date | string;
      attempts: number;
    }[];
    return rows.map((r) => ({
      noticeId: r.id,
      type: r.type as StoredTransferNotice['type'],
      party: r.party as StoredTransferNotice['party'],
      offerId: r.offer_id,
      ticketId: r.ticket_id,
      eventId: r.event_id,
      accountId: r.account_id,
      createdAtMs: new Date(r.created_at).getTime(),
      attempts: Number(r.attempts),
      ...(r.reason === null ? {} : { reason: r.reason as NonNullable<StoredTransferNotice['reason']> }),
    }));
  }

  async markSent(noticeId: string, nowMs: number): Promise<void> {
    await this.o.database.db.update(transferNotice).set({ sentAt: new Date(nowMs), leaseUntil: null }).where(and(eq(transferNotice.id, noticeId), isNull(transferNotice.sentAt)));
  }

  async reschedule(noticeId: string, nextAttemptAtMs: number): Promise<void> {
    await this.o.database.db.update(transferNotice).set({ nextAttemptAt: new Date(nextAttemptAtMs), leaseUntil: null }).where(and(eq(transferNotice.id, noticeId), isNull(transferNotice.sentAt)));
  }

  async purgeSent(beforeMs: number): Promise<number> {
    // 보낸 지 7일이 되는 순간 지운다(경계 0ms 포함)
    return this.o.database.transaction(async (tx) => {
      const rows = await tx.delete(transferNotice).where(and(sql`${transferNotice.sentAt} is not null`, lte(transferNotice.sentAt, new Date(beforeMs)))).returning({ id: transferNotice.id });
      await this.#recordErased(tx, 'transfer-notice', rows);
      return rows.length;
    });
  }

  async backlog(): Promise<{ count: number; oldestCreatedAtMs?: number }> {
    const rows = (await this.o.database.db.execute(sql`select count(*)::int as n, min(created_at) as oldest from transfer_notice where sent_at is null`)).rows as { n: number; oldest: Date | string | null }[];
    const n = Number(rows[0]?.n ?? 0);
    const oldest = rows[0]?.oldest;
    return n > 0 && oldest !== null && oldest !== undefined ? { count: n, oldestCreatedAtMs: new Date(oldest).getTime() } : { count: n };
  }

  /**
   * 기한이 지났거나 입장이 시작된 부정 예매 양도 잠금을 풀고, 그 표의 잠금 표시도 지운다. 잠금 행마다 한 번만 고른다: 표와 이으면 표 수만큼
   * 잠금 판이 올라 ops-svc의 다음 판이 '옛 판'으로 무시되고, 표가 없는 잠금은 풀리지 않는다
   */
  async expireFraudLocks(nowMs: number): Promise<number> {
    return this.o.database.transaction(async (tx) => {
      const rows = await tx.execute(sql`
        select l.case_id, l.event_id, l.account_id, l.version
        from fraud_transfer_lock l
        left join event_entry_time e on e.event_id = l.event_id
        where l.locked = true
          and (l.expires_at <= ${new Date(nowMs)} or coalesce(e.entry_opens_at, e.starts_at,
            (select min(t.event_starts_at) from ticket t where t.event_id = l.event_id and t.payer_account_id = l.account_id)) <= ${new Date(nowMs)})
        for update of l skip locked
      `);
      const cases = ((rows as any).rows as any[]).map((r) => r.case_id as string);
      if (cases.length > 0) await this.#lockTickets(tx, inArray(ticket.fraudLockCaseId, cases));
      let n = 0;
      for (const row of (rows as any).rows as any[]) {
        await tx.execute(sql`
          update ticket set fraud_lock_case_id = null, fraud_lock_version = fraud_lock_version + 1, version = version + 1
          where event_id = ${row.event_id}::uuid and payer_account_id = ${row.account_id}::uuid and fraud_lock_case_id = ${row.case_id}::uuid
        `);
        await tx.execute(sql`
          update fraud_transfer_lock set locked = false, version = version + 1, changed_at = ${new Date(nowMs)}
          where case_id = ${row.case_id}::uuid and event_id = ${row.event_id}::uuid and account_id = ${row.account_id}::uuid
        `);
        n += 1;
      }
      return n;
    });
  }

  /**
   * TransferLockService가 사건의 잠금을 계정·표에 반영한다. 같은 사건의 더 큰 판만 반영하고,
   * 잠글 때는 그 표의 진행 중 양도 요청을 FRAUD_LOCK으로 거둔다(ADR-0171·0173).
   */
  async setTransferLock(input: SetTransferLockInput): Promise<readonly TransferLockOutcome[]> {
    return this.o.database.transaction(async (tx) => {
      const out: TransferLockOutcome[] = [];
      const accountIds = [...input.accountIds].sort();
      if (accountIds.length > 0) {
        // 계정이 여럿이면 표 차례가 계정마다 끊긴다. 잠금 행(expireFraudLocks와 같이 표보다 먼저) → 모든 표를 ID 차례로 미리 잡는다
        await tx
          .select({ accountId: fraudTransferLock.accountId })
          .from(fraudTransferLock)
          .where(and(eq(fraudTransferLock.caseId, input.caseId), eq(fraudTransferLock.eventId, input.eventId), inArray(fraudTransferLock.accountId, accountIds)))
          .orderBy(asc(fraudTransferLock.accountId))
          .for('update');
        await this.#lockTickets(tx, and(eq(ticket.eventId, input.eventId), inArray(ticket.payerAccountId, accountIds)));
      }
      for (const accountId of accountIds) {
        const [existing] = await tx
          .select()
          .from(fraudTransferLock)
          .where(and(eq(fraudTransferLock.caseId, input.caseId), eq(fraudTransferLock.eventId, input.eventId), eq(fraudTransferLock.accountId, accountId)))
          .limit(1)
          .for('update');
        // 잠금 행은 같은 사건의 더 큰 판만 반영한다(처음 기한은 늘리지 않는다, ADR-0173 결정 3)
        if (!existing) {
          if (input.locked) {
            await tx.insert(fraudTransferLock).values({
              caseId: input.caseId,
              eventId: input.eventId,
              accountId,
              locked: true,
              version: input.version,
              expiresAt: new Date(input.expiresAtMs ?? input.nowMs),
              changedAt: new Date(input.nowMs),
            });
          }
        } else if (input.version > Number(existing.version)) {
          await tx
            .update(fraudTransferLock)
            .set({ locked: input.locked, version: input.version, changedAt: new Date(input.nowMs) })
            .where(and(eq(fraudTransferLock.caseId, input.caseId), eq(fraudTransferLock.eventId, input.eventId), eq(fraudTransferLock.accountId, accountId)));
        }
        const rows = await tx
          .select()
          .from(ticket)
          .where(and(eq(ticket.eventId, input.eventId), eq(ticket.payerAccountId, accountId)))
          .orderBy(asc(ticket.id))
          .for('update');
        for (const row of rows.filter(hasAccount)) {
          const result = lockResultOf(snapshotOf(row, await this.#times(tx, row)), {
            caseId: input.caseId,
            version: input.version,
            locked: input.locked,
            nowMs: input.nowMs,
            entryRecorded: false,
          });
          if (result === 'LOCKED') out.push(await this.#lockTicket(tx, row, input));
          else if (result === 'UNLOCKED') {
            await tx.update(ticket).set({ fraudLockCaseId: null, fraudLockVersion: input.version, version: row.version + 1 }).where(eq(ticket.id, row.id));
            out.push({ ticketId: row.id, result: 'UNLOCKED' });
          } else if (result === 'UNCHANGED') out.push({ ticketId: row.id, result: row.fraudLockCaseId === input.caseId ? 'LOCKED' : 'UNLOCKED' });
          else out.push({ ticketId: row.id, result });
        }
      }
      return out;
    });
  }

  async lockActive(ticketId: string, nowMs: number): Promise<boolean> {
    const [t] = await this.o.database.db.select({ eventId: ticket.eventId, payer: ticket.payerAccountId }).from(ticket).where(eq(ticket.id, ticketId)).limit(1);
    if (!t || t.payer === null) return false;
    return (await this.#activeLock(this.o.database.db, t.eventId, t.payer, nowMs)) !== undefined;
  }

  /** 그 표의 들어감(IN)·통과(PASS) 스캔이 있는가. 표 행 잠금을 얻은 뒤에 부른다 */
  async #entryRecorded(tx: DbTransaction, eventId: string, ticketId: string): Promise<boolean> {
    return (await tx.execute(sql`select 1 from scan_event where event_id = ${eventId}::uuid and ticket_id = ${ticketId}::uuid and direction = 'IN' and result = 'PASS' limit 1`)).rows.length > 0;
  }

  /** 여러 표를 만지는 처리는 표를 먼저 ID 차례로 잠근다. 회차 취소·스캔 묶음과 같은 차례라 서로 교착하지 않는다 */
  async #lockTickets(tx: DbTransaction, which: SQL | undefined): Promise<void> {
    await tx.select({ id: ticket.id }).from(ticket).where(which).orderBy(asc(ticket.id)).for('update');
  }

  /** 그 표의 회차 시각. 표 행 잠금을 얻은 뒤에 부르면 잠금 뒤의 값이다 */
  #times(db: Database['db'] | DbTransaction, t: Pick<TicketRow, 'eventId' | 'eventStartsAt'>): Promise<EventTimes> {
    return eventTimes(db, t.eventId, t.eventStartsAt);
  }

  /** 그 회차 entry_close.closed_at. 없으면 undefined(도메인이 시작 + 50시간을 쓴다) */
  async #entryClose(db: Database['db'] | DbTransaction, eventId: string): Promise<number | undefined> {
    const r = await db.execute(sql`select closed_at from entry_close where event_id = ${eventId}::uuid limit 1`);
    const row = (r.rows as { closed_at: Date | string }[])[0];
    return row === undefined ? undefined : new Date(row.closed_at).getTime();
  }

  async #lastOfferId(tx: DbTransaction, ticketId: string): Promise<string> {
    const [row] = await tx.select({ id: transferOffer.id }).from(transferOffer).where(eq(transferOffer.ticketId, ticketId)).orderBy(desc(transferOffer.createdAt), desc(transferOffer.id)).limit(1);
    return row?.id ?? ticketId;
  }

  /** 양도 표시를 끄고 TRANSFER_PENDING이면 ACTIVE로 되돌린다(다른 상태는 그대로) */
  async #releaseTicket(tx: DbTransaction, ticketId: string, _nowMs: number): Promise<void> {
    await tx.execute(
      sql`update ticket set transfer_pending = false, status = case when status = 'TRANSFER_PENDING' then 'ACTIVE' else status end, version = version + 1 where id = ${ticketId}::uuid`,
    );
  }

  async #lockTicket(tx: DbTransaction, row: AccountTicketRow, input: SetTransferLockInput): Promise<TransferLockOutcome> {
    const withdrawn = await tx
      .update(transferOffer)
      .set({ status: 'WITHDRAWN', withdrawReason: 'FRAUD_LOCK', decidedAt: new Date(input.nowMs) })
      .where(and(eq(transferOffer.ticketId, row.id), eq(transferOffer.status, 'OFFERED')))
      .returning({ id: transferOffer.id });
    await tx
      .update(ticket)
      .set({
        status: row.status === 'TRANSFER_PENDING' ? 'ACTIVE' : row.status,
        transferPending: false,
        fraudLockCaseId: input.caseId,
        fraudLockVersion: input.version,
        version: row.version + 1,
      })
      .where(eq(ticket.id, row.id));
    return {
      ticketId: row.id,
      result: 'LOCKED',
      ...(withdrawn[0] ? { withdrawnOfferId: withdrawn[0].id } : {}),
      ...(row.accountId !== row.payerAccountId ? { holderAccountId: row.accountId } : {}),
    };
  }

  async #activeLock(db: Database['db'] | DbTransaction, eventId: string, payerAccountId: string, nowMs: number): Promise<{ caseId: string; expiresAtMs: number } | undefined> {
    const rows = await db
      .select({ caseId: fraudTransferLock.caseId, expiresAt: fraudTransferLock.expiresAt })
      .from(fraudTransferLock)
      .where(and(eq(fraudTransferLock.eventId, eventId), eq(fraudTransferLock.accountId, payerAccountId), eq(fraudTransferLock.locked, true)))
      .orderBy(desc(fraudTransferLock.version))
      .limit(1);
    const row = rows[0];
    if (!row) return undefined;
    const [start] = await db
      .select({ eventStartsAt: ticket.eventStartsAt })
      .from(ticket)
      .where(eq(ticket.eventId, eventId))
      .orderBy(asc(ticket.createdAt))
      .limit(1);
    if (!lockActiveAt({ locked: true, expiresAtMs: row.expiresAt.getTime(), nowMs, ...(await eventTimes(db, eventId, start?.eventStartsAt ?? null)) })) return undefined;
    return { caseId: row.caseId, expiresAtMs: row.expiresAt.getTime() };
  }
}
