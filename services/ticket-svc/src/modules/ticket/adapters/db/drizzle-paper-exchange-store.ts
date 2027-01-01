// 온라인 표를 종이로 바꾸는 PostgreSQL 저장소(ADR-0708, 마이그레이션 0054).
// 스캔 저장·취소·양도도 같은 표의 행 잠금을 잡으므로, 확인한 뒤 바꾸는 사이에 입장이나 취소가 끼어들지 못한다.
import { randomUUID } from 'node:crypto';
import { type Clock, type Database, type DbTransaction, systemClock, writeOutbox } from '@peaket/platform';
import { and, asc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import {
  type ExchangeableTicket,
  exchangeableTicketOf,
  firstExchanged,
  latestAccountTickets,
  nextPaperIssuedAtMs,
  type PaperExchangeActor,
  type PaperExchangeOutcome,
  type PaperExchangeRequest,
  type PaperExchangeStore,
  paperExchangeStepOf,
} from '../../domain/paper-exchange.js';
import { type AccountTicketRecord, TicketInputError } from '../../domain/ticket.js';
import { TicketEventOutbox } from '../../domain/ticket-event-outbox.js';
import type { TransferEventCodec } from '../../domain/transfer-events.js';
import { type HolderDeviceConnector, type ScannerChangeWriter, ticketRecordOf } from './drizzle-ticket-store.js';
import { paperExchangeLog, ticket } from './schema.js';

export interface DrizzlePaperExchangeStoreOptions {
  readonly database: Database;
  readonly changes: ScannerChangeWriter;
  readonly deviceKeys: Pick<HolderDeviceConnector, 'revokeAndNotifyInTx'>;
  readonly clock?: Clock;
  /** trade.tickets 값의 부호기. 없으면 JSON(시험) */
  readonly outboxCodec?: TransferEventCodec;
}

export class DrizzlePaperExchangeStore implements PaperExchangeStore {
  readonly #events: TicketEventOutbox;

  constructor(private readonly o: DrizzlePaperExchangeStoreOptions) {
    this.#events = new TicketEventOutbox(o.outboxCodec === undefined ? {} : { codec: o.outboxCodec });
  }

  async exchangeable(q: { orderId: string; eventId: string }): Promise<readonly ExchangeableTicket[]> {
    const rows = await this.o.database.db.select().from(ticket).where(ofOrder(q));
    const tickets = latestAccountTickets(rows.map(ticketRecordOf));
    const entered = await enteredOf(this.o.database.db, q.eventId, tickets);
    return tickets.map((t) => exchangeableTicketOf(t, entered.has(t.ticketId)));
  }

  async exchange(q: PaperExchangeRequest): Promise<PaperExchangeOutcome> {
    return this.o.database.transaction(async (tx) => {
      // 다른 취소·무효와 교착하지 않게 표 ID 차례로 잠근다
      const rows = await tx.select().from(ticket).where(ofOrder(q)).orderBy(asc(ticket.id)).for('update');
      const latest = latestAccountTickets(rows.map(ticketRecordOf));
      const chosen = latest.filter((t) => q.ticketIds.includes(t.ticketId));
      if (chosen.length !== q.ticketIds.length) throw new TicketInputError('그 주문의 표가 아니다');
      const entered = await enteredOf(tx, q.eventId, chosen);
      const isReissue = q.reissueReason !== undefined;
      const steps = chosen.map((t) => ({ ticket: t, view: exchangeableTicketOf(t, entered.has(t.ticketId)) })).map((x) => ({ ...x, step: paperExchangeStepOf(x.view.state, isReissue) }));
      const blocked = steps.filter((x) => x.step === 'BLOCKED');
      if (blocked.length > 0) return { kind: 'BLOCKED', tickets: blocked.map((x) => x.view) };
      const tickets: AccountTicketRecord[] = [];
      for (const { ticket: t, step } of steps) tickets.push(step === 'REPEAT' ? t : await this.#issuePaper(tx, t, q));
      const first = firstExchanged(steps, q);
      // Outbox는 트랜잭션의 마지막 문장이다(ADR-0116 결정 3)
      if (first.length > 0) await writeOutbox(tx, this.o.clock ?? systemClock, this.#events.exchangedToPaper(first, q.nowMs));
      return { kind: 'EXCHANGED', tickets };
    });
  }

  async confirmPrint(q: { eventId: string; ticketIds: readonly string[]; actor: PaperExchangeActor; nowMs: number }): Promise<number> {
    return this.o.database.transaction(async (tx) => {
      const printed = await tx
        .update(ticket)
        .set({ paperPrintedAt: new Date(q.nowMs) })
        .where(and(eq(ticket.eventId, q.eventId), inArray(ticket.id, [...q.ticketIds]), isNotNull(ticket.paperIssuedAt), isNull(ticket.paperPrintedAt)))
        .returning({ id: ticket.id });
      if (printed.length > 0) await tx.insert(paperExchangeLog).values(printed.map(({ id }) => logRowOf({ ...q, ticketId: id, action: 'PRINTED' })));
      return printed.length;
    });
  }

  /** 휴대폰 키를 폐기하고, 새 종이의 발권 시각을 표와 스캐너 변경분과 기록에 남긴다 */
  async #issuePaper(tx: DbTransaction, t: AccountTicketRecord, q: PaperExchangeRequest): Promise<AccountTicketRecord> {
    const paperIssuedAtMs = nextPaperIssuedAtMs(t.paperIssuedAtMs, q.nowMs);
    const version = t.version + 1;
    await this.o.deviceKeys.revokeAndNotifyInTx(tx, { ticketId: t.ticketId, eventId: t.eventId, nowMs: q.nowMs });
    await tx.update(ticket).set({ paperIssuedAt: new Date(paperIssuedAtMs), paperPrintedAt: null, version }).where(eq(ticket.id, t.ticketId));
    // 새 변경 종류를 만들지 않고 상태 변경에 칸을 더한다. 옛 스캐너 앱은 모르는 칸을 버리고 상태만 본다
    await this.o.changes.append(tx, t.eventId, 'TICKET_STATUS', { v: 1, ticketId: t.ticketId, status: t.status, version, paperValidFrom: new Date(paperIssuedAtMs).toISOString() });
    await tx.insert(paperExchangeLog).values(logRowOf({ ...q, ticketId: t.ticketId, action: q.reissueReason === undefined ? 'EXCHANGED' : 'REISSUED' }));
    const { paperPrintedAtMs: _before, ...rest } = t;
    return { ...rest, version, paperIssuedAtMs };
  }
}

const ofOrder = (q: { orderId: string; eventId: string }) => and(eq(ticket.orderId, q.orderId), eq(ticket.eventId, q.eventId));

const logRowOf = (q: { ticketId: string; eventId: string; action: 'EXCHANGED' | 'REISSUED' | 'PRINTED'; reissueReason?: string; actor: PaperExchangeActor; nowMs: number }) => ({
  id: randomUUID(),
  ticketId: q.ticketId,
  eventId: q.eventId,
  action: q.action,
  reason: q.action === 'REISSUED' ? (q.reissueReason ?? null) : null,
  staffAccountId: q.actor.staffAccountId,
  scannerDeviceId: q.actor.deviceId,
  createdAt: new Date(q.nowMs),
});

/** 들어간 기록(IN·PASS)이 있는 표. scan_event는 scanner 모듈 소유라 이름으로만 읽고, 회차로 나눈 표라 회차까지 건다 */
async function enteredOf(db: Database['db'] | DbTransaction, eventId: string, tickets: readonly AccountTicketRecord[]): Promise<ReadonlySet<string>> {
  if (tickets.length === 0) return new Set();
  const ids = sql.join(tickets.map((t) => sql`${t.ticketId}::uuid`), sql`, `);
  const r = await db.execute(sql`select distinct ticket_id from scan_event where event_id = ${eventId}::uuid and ticket_id in (${ids}) and direction = 'IN' and result = 'PASS'`);
  return new Set((r.rows as { ticket_id: string }[]).map((row) => row.ticket_id));
}
