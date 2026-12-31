// 운영 티켓 저장소(BUILD_ORDER HOT-160). 발권은 (order_id, issue_generation) PK의 INSERT 경합으로 한 번만 만들고,
// 취소는 티켓 행 FOR UPDATE 안에서 조건을 보고 (cancellation_id, ticket_id) 취소표를 남긴다.
import type { Clock, Database, DbTransaction } from '@peaket/platform';
import { systemClock, writeOutbox } from '@peaket/platform';
import { and, asc, desc, eq, gt, inArray, lt, lte, or, sql } from 'drizzle-orm';
import type { FraudTicketQuery, FraudTicketView, IssueStoreInput, TicketStore } from '../../domain/ports.js';
import {
  type BlockTicketIssuanceResult,
  type CancelTicketOutcome,
  type CancelTicketsInput,
  type EntryRecord,
  type EventCancelInput,
  type EventCancelOutcome,
  type HeldTicket,
  EVENT_CANCEL_ENDED_STATUSES,
  type IssueTicketsResult,
  type ListTicketsInput,
  type ListTicketsResult,
  type NormalizedBlockTicketIssuanceInput,
  type NormalizedVoidOrderTicketsInput,
  type OperatorCancelInput,
  type OperatorCancelOutcome,
  type OperatorCancelResult,
  FAN_CANCEL_REASON,
  operatorCancelResultOf,
  replayOnlyResultOf,
  type ReviewEligibilityTicket,
  isAccountTicket,
  issuedScannerChangeOf,
  type TicketRecord,
  TicketConflictError,
  TicketInputError,
  TicketIssueBlockedError,
  TicketReclaimError,
  type TicketStatus,
  type TransferReclaimOutcome,
  walletCursorOf,
  walletTicketOf,
} from '../../domain/ticket.js';
import { hasAccount, ticket, ticketCancellation, ticketIssue, ticketIssueGuard, ticketOperatorCancellation, type TicketRow, fraudTransferLock, transferOffer, transferReclaim } from './schema.js';
import { TransferOutbox, type TransferEventCodec } from '../../domain/transfer-events.js';
import { TicketEventOutbox, type TicketLifecycleRecord, type TicketLifecycleType } from '../../domain/ticket-event-outbox.js';
import { writeTransferEffects } from './transfer-effects.js';
import { ownershipFreezeAtMs } from '../../domain/entry-time.js';
import { beforeEntryStart } from '../../domain/transfer.js';
import { ensureEventTimes, eventTimes } from './event-entry-time.js';
import { gateFactsOf } from './gate-facts.js';

/** 발권·취소와 같은 트랜잭션에 스캐너 변경 기록을 넣는 포트(offline-gate §6.3) */
export interface ScannerChangeWriter {
  append(tx: DbTransaction, eventId: string, kind: string, payload: Record<string, unknown>): Promise<number>;
}

/** 취소 트랜잭션 안에서 그 티켓의 유효 기기 키를 폐기하는 포트(GAT-140) */
export interface DeviceKeyRevoker {
  revokeActiveInTx(tx: DbTransaction, ticketId: string, nowMs: number): Promise<Uint8Array | undefined>;
}

/** 표를 새로 갖게 된 계정의 활성 입장 기기를 그 표에 잇는 포트(ADR-0685) */
export interface HolderDeviceConnector extends DeviceKeyRevoker {
  /** 발권: 산 사람의 활성 기기를 새 표마다 잇는다 */
  connectIssuedInTx(tx: DbTransaction, i: { readonly ticketIds: readonly string[]; readonly eventId: string; readonly accountId: string; readonly nowMs: number }): Promise<void>;
  /** 보유자 바뀜: 앞 보유자의 키를 폐기하고 새 보유자의 활성 기기를 잇는다 */
  handOverInTx(tx: DbTransaction, i: { readonly ticketId: string; readonly eventId: string; readonly toAccountId: string; readonly nowMs: number }): Promise<void>;
  /** 유효 키를 폐기하고 스캐너에 알린다 */
  revokeAndNotifyInTx(tx: DbTransaction, i: { readonly ticketId: string; readonly eventId: string; readonly nowMs: number }): Promise<void>;
}

export interface DrizzleTicketStoreOptions {
  readonly database: Database;
  /** 없으면 변경 기록을 남기지 않는다(단위 시험·구성 전) */
  readonly changes?: ScannerChangeWriter;
  /** 없으면 기기 키를 폐기하지 않는다(단위 시험·구성 전) */
  readonly deviceKeys?: HolderDeviceConnector;
  /** Outbox ID(uuidv7)를 만드는 시계 */
  readonly clock?: Clock;
  /** trade.tickets 값 코덱. 없으면 JSON 대역(시험) */
  readonly outboxCodec?: TransferEventCodec;
}

/** ticket_cancellation.result의 회차 취소 값(팬 취소의 REFUND_NOW·REFUND_AFTER_CLOSE와 따로 센다) */
const EVENT_CANCELED = 'EVENT_CANCELED';

const statusOf = (v: string): TicketStatus => {
  if (v === 'ISSUED' || v === 'ACTIVE' || v === 'TRANSFER_PENDING' || v === 'CANCEL_REQUESTED' || v === 'REFUNDED' || v === 'FLAGGED' || v === 'VOIDED') return v;
  throw new Error(`알 수 없는 티켓 상태: ${v}`);
};

type Row = TicketRow;

/** 같은 모듈의 다른 저장소도 표 행을 이 모양으로 읽는다 */
export const ticketRecordOf = (r: Row): TicketRecord =>
  hasAccount(r) ? { ...factsOf(r), accountId: r.accountId, payerAccountId: r.payerAccountId, ...paperOf(r) } : { ...factsOf(r), paper: true, ...(r.invitation ? { invitation: true } : {}), accountId: null, payerAccountId: null };

const paperOf = (r: Row) => ({
  ...(r.paperIssuedAt ? { paperIssuedAtMs: r.paperIssuedAt.getTime() } : {}),
  ...(r.paperPrintedAt ? { paperPrintedAtMs: r.paperPrintedAt.getTime() } : {}),
});

/** 주인이 누구든 같은 칸 */
const factsOf = (r: Row) => ({
  ticketId: r.id,
  orderId: r.orderId,
  eventId: r.eventId,
  seatId: r.seatId,
  gateZone: r.gateZone,
  ...(r.seatLabel !== null ? { seatLabel: r.seatLabel } : {}),
  ...(r.bookingNo !== null ? { bookingNo: r.bookingNo } : {}),
  status: statusOf(r.status),
  issueGeneration: Number(r.issueGeneration),
  qrPayload: r.qrPayload,
  keyHash: r.keyHash,
  ...(r.keyRevokedAt ? { keyRevokedAtMs: r.keyRevokedAt.getTime() } : {}),
  transferPending: r.transferPending,
  ...(r.fraudLockCaseId ? { fraudLockCaseId: r.fraudLockCaseId } : {}),
  fraudLockVersion: Number(r.fraudLockVersion),
  version: r.version,
  issuedAtMs: r.createdAt.getTime(),
  ...(r.eventStartsAt ? { eventStartsAtMs: r.eventStartsAt.getTime() } : {}),
});

const valuesOf = (t: TicketRecord) => ({
  id: t.ticketId,
  accountId: t.accountId,
  payerAccountId: t.payerAccountId,
  paper: t.paper === true,
  invitation: t.paper === true && t.invitation === true,
  orderId: t.orderId,
  eventId: t.eventId,
  seatId: t.seatId,
  seatLabel: t.seatLabel ?? null,
  bookingNo: t.bookingNo ?? null,
  gateZone: t.gateZone,
  status: t.status,
  issueGeneration: t.issueGeneration,
  qrPayload: t.qrPayload,
  keyHash: t.keyHash,
  transferPending: t.transferPending,
  fraudLockCaseId: t.fraudLockCaseId ?? null,
  fraudLockVersion: t.fraudLockVersion ?? 0,
  version: t.version,
  eventStartsAt: t.eventStartsAtMs === undefined ? null : new Date(t.eventStartsAtMs),
  createdAt: new Date(t.issuedAtMs),
});

const lifecycleOf = (r: Row): TicketLifecycleRecord => ({ ticketId: r.id, eventId: r.eventId, orderId: r.orderId, accountId: r.accountId, invitation: r.invitation });

/** 조사용 표를 결제자로 찾는다 */
const FRAUD_TICKETS_BY_PAYER_SQL = `select t.id, t.payer_account_id, t.account_id, t.status, t.seat_label,
              exists(select 1 from scan_event s where s.event_id = t.event_id and s.ticket_id = t.id and s.direction = 'IN' and s.result = 'PASS') as entry_recorded
         from ticket t where t.event_id = $1 and t.payer_account_id = any($2::uuid[]) order by t.id`;
/** 자바스크립트의 \s가 빈칸으로 보는 글자. PostgreSQL의 \s는 전각 빈칸·줄바꿈 없는 빈칸을 DB 언어 설정에 따라 빼기도 한다 */
const ANY_SPACE = String.raw`[\s\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]`;
/** 조사용 표를 좌석 이름으로 찾는다. 견주는 식은 도메인의 seatKeyOf와 같아야 한다 */
const FRAUD_TICKETS_BY_SEAT_SQL = `select t.id, t.payer_account_id, t.account_id, t.status, t.seat_label,
              exists(select 1 from scan_event s where s.event_id = t.event_id and s.ticket_id = t.id and s.direction = 'IN' and s.result = 'PASS') as entry_recorded
         from ticket t where t.event_id = $1 and not t.paper and upper(regexp_replace(t.seat_label, '${ANY_SPACE}', '', 'g')) = any($2::text[]) order by t.id`;

export class DrizzleTicketStore implements TicketStore {
  readonly #outbox: TransferOutbox;
  readonly #ticketEvents: TicketEventOutbox;
  constructor(private readonly o: DrizzleTicketStoreOptions) {
    const codec = o.outboxCodec === undefined ? {} : { codec: o.outboxCodec };
    this.#outbox = new TransferOutbox(codec);
    this.#ticketEvents = new TicketEventOutbox(codec);
  }

  async issue(input: IssueStoreInput, candidates: readonly TicketRecord[]): Promise<IssueTicketsResult> {
    return this.o.database.transaction(async (tx) => {
      // 발권 막기와 같은 주문 잠금(ticket_issue_guard 행). 행이 없으면 잠금 자리를 먼저 만든다(BAT-011, ADR-0355 결정 2)
      await tx.insert(ticketIssueGuard).values({ orderId: input.orderId }).onConflictDoNothing({ target: ticketIssueGuard.orderId });
      const [guard] = await tx
        .select({ blockedAt: ticketIssueGuard.blockedAt })
        .from(ticketIssueGuard)
        .where(eq(ticketIssueGuard.orderId, input.orderId))
        .limit(1)
        .for('update');
      if (guard?.blockedAt) throw new TicketIssueBlockedError();
      const inserted = await tx
        .insert(ticketIssue)
        .values({
          orderId: input.orderId,
          issueGeneration: input.issueGeneration,
          eventId: input.eventId,
          payerAccountId: input.paper ? null : input.payerAccountId,
          fingerprint: input.fingerprint,
        })
        .onConflictDoNothing({ target: [ticketIssue.orderId, ticketIssue.issueGeneration] })
        .returning({ orderId: ticketIssue.orderId });
      if (inserted.length === 0) {
        const existing = await tx
          .select()
          .from(ticketIssue)
          .where(and(eq(ticketIssue.orderId, input.orderId), eq(ticketIssue.issueGeneration, input.issueGeneration)))
          .limit(1);
        if (existing[0]?.fingerprint !== input.fingerprint) throw new TicketConflictError('같은 주문·발권 세대에 다른 내용으로 다시 발권할 수 없다');
        const rows = await tx
          .select()
          .from(ticket)
          .where(and(eq(ticket.orderId, input.orderId), eq(ticket.issueGeneration, input.issueGeneration)))
          .orderBy(ticket.seatId);
        return { tickets: rows.map(ticketRecordOf), replayed: true };
      }
      // 부정 예매 양도 잠금이 걸린 계정이 그 회차 표를 새로 사면 발권 때 잠근다(R-T31 ⑬, ADR-0171).
      // 입장 시작은 잠금 행에 없으므로 여기서는 기한만 본다(화면·양도 판정은 activeTransferLock이 입장 시작까지 본다).
      const lock = input.paper ? undefined : await this.#fraudLockOf(tx, input.eventId, input.payerAccountId, input.nowMs ?? Date.now());
      await ensureEventTimes(tx, input.eventId, input.eventStartsAtMs);
      await tx.insert(ticket).values(candidates.map((c) => ({ ...valuesOf(c), ...(lock ? { fraudLockCaseId: lock.caseId, fraudLockVersion: lock.version } : {}) })));
      if (this.o.changes) {
        for (const t of candidates) {
          const change = issuedScannerChangeOf(t);
          await this.o.changes.append(tx, input.eventId, change.kind, change.payload);
        }
      }
      if (!input.paper) await this.o.deviceKeys?.connectIssuedInTx(tx, { ticketIds: candidates.map((t) => t.ticketId), eventId: input.eventId, accountId: input.payerAccountId, nowMs: input.nowMs ?? Date.now() });
      await this.#announce(tx, 'ISSUED', candidates, candidates[0]?.issuedAtMs ?? input.nowMs ?? Date.now());
      return { tickets: candidates, replayed: false };
    });
  }

  /** 발권·환급·무효 사건(분석의 발권 수 ADR-0670, 딸린 부가 상품 환급 ADR-0674). 트랜잭션의 마지막 문장으로 부른다(ADR-0116 결정 3) */
  async #announce(tx: DbTransaction, type: TicketLifecycleType, tickets: readonly TicketLifecycleRecord[], atMs: number): Promise<void> {
    if (tickets.length > 0) await writeOutbox(tx, this.o.clock ?? systemClock, this.#ticketEvents.lifecycle(type, tickets, atMs));
  }

  /** 그 계정에 걸린 그 회차의 부정 예매 양도 잠금. 기한만 본다 */
  async #fraudLockOf(tx: DbTransaction, eventId: string, accountId: string, nowMs: number): Promise<{ caseId: string; version: number } | undefined> {
    const [lock] = await tx
      .select({ caseId: fraudTransferLock.caseId, version: fraudTransferLock.version })
      .from(fraudTransferLock)
      .where(and(eq(fraudTransferLock.eventId, eventId), eq(fraudTransferLock.accountId, accountId), eq(fraudTransferLock.locked, true), gt(fraudTransferLock.expiresAt, new Date(nowMs))))
      .orderBy(desc(fraudTransferLock.version))
      .limit(1);
    return lock;
  }

  /**
   * 주문 단위 발권 막기(BAT-011 HOT-161, ticket.proto BlockTicketIssuance, ADR-0355 결정 2, docs/data.md ticket_issue_guard).
   * 한 트랜잭션에서 guard 행을 잠그고(발권과 같은 차례), 그 주문의 티켓 행을 ID 차례로 잠근 뒤 아직 VOIDED·REFUNDED가 아닌 것을 VOIDED로 바꾸고
   * 키를 폐기한다(스캐너 변경분 TICKET_STATUS). 이미 입장 기록(IN·PASS)이 있는 티켓 수를 함께 돌려준다.
   * 주문 ID로 멱등하다: 다시 부르면 새로 무효로 한 수가 0이고 alreadyEntered는 같다. 뒤에 오는 IssueTickets는 guard 행 때문에 FAILED_PRECONDITION이다
   */
  async blockIssue(input: NormalizedBlockTicketIssuanceInput): Promise<BlockTicketIssuanceResult> {
    const now = new Date(input.nowMs);
    return this.o.database.transaction(async (tx) => {
      // ① guard 행을 만들거나 잠근다(issue와 같은 잠금). 새 행은 곧바로 막힌 표시를 단다
      await tx
        .insert(ticketIssueGuard)
        .values({ orderId: input.orderId, blockedAt: now, reason: input.reason ?? null })
        .onConflictDoNothing({ target: ticketIssueGuard.orderId });
      const [guard] = await tx
        .select({ blockedAt: ticketIssueGuard.blockedAt })
        .from(ticketIssueGuard)
        .where(eq(ticketIssueGuard.orderId, input.orderId))
        .limit(1)
        .for('update');
      if (!guard) throw new Error('발권 막기 guard 행을 잠그지 못했다(코드 오류)');
      // ② 앞선 발권이 만든 잠금 자리(blocked_at 빔)면 지금 막힌 것으로 바꾼다. 이미 막혔으면 처음 사유·시각을 그대로 둔다(멱등)
      if (!guard.blockedAt) {
        await tx.update(ticketIssueGuard).set({ blockedAt: now, reason: input.reason ?? null }).where(eq(ticketIssueGuard.orderId, input.orderId));
      }
      // ③ 그 주문의 티켓을 잠그고 끝나지 않은 것만 무효로 한다(행 잠금 차례는 티켓 ID 차례라 다른 취소·무효와 교착하지 않는다)
      const rows = await tx.select().from(ticket).where(eq(ticket.orderId, input.orderId)).orderBy(asc(ticket.id)).for('update');
      const targets = rows.filter((r) => r.status !== 'VOIDED' && r.status !== 'REFUNDED');
      for (const row of targets) await this.#voidRow(tx, row, input.nowMs);
      // ④ 입장 기록이 있는 티켓 수(다시 불러도 같다). scan_event의 색인 앞 칸(event_id)을 쓰도록 티켓과 event_id로 잇는다(RV-08)
      const entered = await tx.execute(sql`
        select count(distinct s.ticket_id)::int as n
        from ticket t
        join scan_event s on s.ticket_id = t.id and s.event_id = t.event_id
        where t.order_id = ${input.orderId}::uuid and s.direction = 'IN' and s.result = 'PASS'`);
      const alreadyEntered = Number((entered.rows[0] as { n: number | string } | undefined)?.n ?? 0);
      await this.#announce(tx, 'VOIDED', targets.map(lifecycleOf), input.nowMs);
      return { voided: targets.length, alreadyEntered };
    });
  }

  /**
   * FLAGGED 취소 무효(IR-30). 행 잠금 안에서 그 주문·세대의 입장 기록(IN·PASS)을 먼저 세고,
   * 하나도 없으면 아무것도 바꾸지 않는다. 있으면 VOIDED가 아닌 티켓을 VOIDED로 바꾸고 키를 폐기한다(세대 0은 모든 세대)
   */
  async voidAfterEntry(input: NormalizedVoidOrderTicketsInput): Promise<BlockTicketIssuanceResult> {
    return this.o.database.transaction(async (tx) => {
      const conditions = [eq(ticket.orderId, input.orderId)];
      if (input.eventId) conditions.push(eq(ticket.eventId, input.eventId));
      // proto의 '그 세대 이하'를 따른다(IR-30). 세대 0은 모든 세대다.
      if (input.issueGeneration > 0) conditions.push(lte(ticket.issueGeneration, input.issueGeneration));
      if (input.ticketIds !== undefined && input.ticketIds.length > 0) conditions.push(inArray(ticket.id, [...input.ticketIds]));
      const rows = await tx.select().from(ticket).where(and(...conditions)).orderBy(asc(ticket.id)).for('update');
      const alreadyEntered = await this.#enteredCount(tx, rows);
      const targeted = new Set(input.ticketIds ?? []);
      if (alreadyEntered === 0) return { voided: 0, alreadyEntered: 0 };
      // 이미 끝난 티켓은 덮지 않는다. 다만 FLAGGED가 지정한 티켓은 REFUNDED여도 VOIDED로 끝낸다(IR-30).
      const targets = rows.filter((r) => r.status !== 'VOIDED' && (r.status !== 'REFUNDED' || targeted.has(r.id)));
      for (const row of targets) await this.#voidRow(tx, row, input.nowMs);
      await this.#announce(tx, 'VOIDED', targets.map(lifecycleOf), input.nowMs);
      return { voided: targets.length, alreadyEntered };
    });
  }

  /**
   * 입장 전 무효(ADR-0648, ticket.proto only_if_not_entered). 스캔 저장도 같은 표의 행 잠금을 잡으므로, 확인한 뒤 무효로 하는 사이에 입장이 끼어들지 못한다.
   * blockIssue와 달리 주문을 막지 않는다: '다시 뽑기'가 다음 세대로 새 표를 발권한다. 세대는 그 하나만 본다
   */
  async voidBeforeEntry(input: NormalizedVoidOrderTicketsInput): Promise<BlockTicketIssuanceResult> {
    return this.o.database.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(ticket)
        .where(and(eq(ticket.orderId, input.orderId), eq(ticket.issueGeneration, input.issueGeneration), input.eventId === undefined ? undefined : eq(ticket.eventId, input.eventId)))
        .orderBy(asc(ticket.id))
        .for('update');
      const alreadyEntered = await this.#enteredCount(tx, rows);
      if (alreadyEntered > 0) return { voided: 0, alreadyEntered };
      const targets = rows.filter((r) => r.status !== 'VOIDED' && r.status !== 'REFUNDED' && (input.ticketIds === undefined || input.ticketIds.includes(r.id)));
      for (const row of targets) await this.#voidRow(tx, row, input.nowMs);
      await this.#announce(tx, 'VOIDED', targets.map(lifecycleOf), input.nowMs);
      return { voided: targets.length, alreadyEntered: 0 };
    });
  }

  /** 잠근 표 한 장을 무효로 하고 키를 폐기한 뒤 스캐너 변경분을 남긴다 */
  async #voidRow(tx: DbTransaction, row: Row, nowMs: number): Promise<void> {
    const revokedKeyId = await this.o.deviceKeys?.revokeActiveInTx(tx, row.id, nowMs);
    await tx
      .update(ticket)
      .set({ status: 'VOIDED', keyRevokedAt: new Date(nowMs), version: row.version + 1 })
      .where(eq(ticket.id, row.id));
    if (!this.o.changes) return;
    await this.o.changes.append(tx, row.eventId, 'TICKET_STATUS', { v: 1, ticketId: row.id, status: 'VOIDED', version: row.version + 1 });
    if (revokedKeyId) await this.o.changes.append(tx, row.eventId, 'KEY_REVOKED', { v: 1, ticketId: row.id, keyId: Buffer.from(revokedKeyId).toString('base64url') });
  }

  /** 입장 기록(IN·PASS)이 있는 표의 수. scan_event는 회차로 나눈 표라 회차까지 맞춘다 */
  async #enteredCount(tx: DbTransaction, rows: readonly Row[]): Promise<number> {
    if (rows.length === 0) return 0;
    const ids = sql.join(
      rows.map((r) => sql`${r.id}::uuid`),
      sql`, `,
    );
    const entered = await tx.execute(
      sql`select count(distinct s.ticket_id)::int as n from scan_event s join ticket t on t.id = s.ticket_id and t.event_id = s.event_id where t.id in (${ids}) and s.direction = 'IN' and s.result = 'PASS'`,
    );
    return Number((entered.rows[0] as { n: number | string } | undefined)?.n ?? 0);
  }

  async cancel(input: CancelTicketsInput): Promise<readonly CancelTicketOutcome[]> {
    // 확인만(replayOnly): 행을 잠그거나 바꾸지 않고 같은 취소 ID의 기록도 보지 않는다. 끝난 표는 팬 취소 기록을 첫 칸으로 싣는다(리뷰 B2 보충)
    if (input.replayOnly) {
      return this.o.database.transaction(async (tx) => {
        const out: CancelTicketOutcome[] = [];
        for (const ticketId of input.ticketIds) {
          const [row] = await tx.select().from(ticket).where(eq(ticket.id, ticketId)).limit(1);
          const result = replayOnlyResultOf(row ? { orderId: row.orderId, payerAccountId: row.payerAccountId, status: statusOf(row.status) } : undefined, input);
          const first = result === 'ALREADY_CANCELLED' ? await this.#firstFanCancel(tx, ticketId) : undefined;
          out.push({ ticketId, result, ...(first ? { first } : {}) });
        }
        return out;
      });
    }
    return this.o.database.transaction(async (tx) => {
      // 여러 장이면 스캔 묶음·회차 취소와 같이 표 ID 차례로 먼저 잡는다(요청 차례로 잡으면 서로 교착할 수 있다)
      if (input.ticketIds.length > 1) await tx.select({ id: ticket.id }).from(ticket).where(inArray(ticket.id, [...input.ticketIds])).orderBy(asc(ticket.id)).for('update');
      const out: CancelTicketOutcome[] = [];
      const voided: TicketLifecycleRecord[] = [];
      const refunded: TicketLifecycleRecord[] = [];
      for (const ticketId of input.ticketIds) {
        const recorded = await tx
          .select({ result: ticketCancellation.result })
          .from(ticketCancellation)
          .where(and(eq(ticketCancellation.cancellationId, input.cancellationId), eq(ticketCancellation.ticketId, ticketId)))
          .limit(1);
        if (recorded[0]) {
          out.push({ ticketId, result: recorded[0].result as CancelTicketOutcome['result'] });
          continue;
        }
        const rows = await tx.select().from(ticket).where(eq(ticket.id, ticketId)).limit(1).for('update');
        // 같은 cancellation_id가 동시에 들어오면 행 잠금을 기다린 뒤 취소표를 다시 본다(멱등 결과 보존).
        const afterLock = await tx
          .select({ result: ticketCancellation.result })
          .from(ticketCancellation)
          .where(and(eq(ticketCancellation.cancellationId, input.cancellationId), eq(ticketCancellation.ticketId, ticketId)))
          .limit(1);
        if (afterLock[0]) {
          out.push({ ticketId, result: afterLock[0].result as CancelTicketOutcome['result'] });
          continue;
        }
        const result = await this.#cancelOne(tx, input, rows[0], ticketId);
        // 공연이 시작된 뒤의 취소만 표를 VOIDED로 끝낸다(#cancelOne)
        if (result === 'REFUND_AFTER_CLOSE' && rows[0]) voided.push(lifecycleOf(rows[0]));
        if (result === 'REFUND_NOW' && rows[0]) refunded.push(lifecycleOf(rows[0]));
        const first = result === 'ALREADY_CANCELLED' ? await this.#firstFanCancel(tx, ticketId) : undefined;
        out.push({ ticketId, result, ...(first ? { first } : {}) });
      }
      await this.#announce(tx, 'VOIDED', voided, input.nowMs);
      await this.#announce(tx, 'REFUNDED', refunded, input.nowMs);
      return out;
    });
  }

  /**
   * 그 표의 키를 폐기한 팬 취소(ticket_cancellation의 REFUND_NOW·REFUND_AFTER_CLOSE, 가장 이른 것). 운영자 취소·무효로 끝난 표는 없다(리뷰 B2,
   * docs/features/payment.md §4.1 '앞 시도가 티켓 단계만 마친 팬 취소 잇기'). ALREADY_CANCELLED는 ticket_cancellation에 남기지 않으므로 첫 취소가 아니다
   */
  async #firstFanCancel(tx: DbTransaction, ticketId: string): Promise<CancelTicketOutcome['first']> {
    const [row] = await tx
      .select({ cancellationId: ticketCancellation.cancellationId, result: ticketCancellation.result, reason: ticketCancellation.reason, cancelledAt: ticketCancellation.cancelledAt })
      .from(ticketCancellation)
      .where(and(eq(ticketCancellation.ticketId, ticketId), inArray(ticketCancellation.result, ['REFUND_NOW', 'REFUND_AFTER_CLOSE'])))
      .orderBy(asc(ticketCancellation.cancelledAt), asc(ticketCancellation.cancellationId))
      .limit(1);
    // 그 표를 끝낸 기록이 팬 취소(사유 USER)일 때만 잇는다. 일괄 환불 항목·사유 없는 옛 기록은 비운다(다시 보기 R1)
    if (!row || (row.result !== 'REFUND_NOW' && row.result !== 'REFUND_AFTER_CLOSE') || row.reason !== FAN_CANCEL_REASON) return undefined;
    return { cancellationId: row.cancellationId, result: row.result, cancelledAtMs: row.cancelledAt.getTime() };
  }

  async #cancelOne(tx: DbTransaction, input: CancelTicketsInput, row: Row | undefined, ticketId: string): Promise<CancelTicketOutcome['result']> {
    if (!row || row.orderId !== input.orderId) return 'NOT_PAYER_HOLDER';
    if (row.accountId !== input.requestedByAccountId || row.payerAccountId !== input.requestedByAccountId) return 'NOT_PAYER_HOLDER';
    if (row.status === 'TRANSFER_PENDING' || row.transferPending) return 'TRANSFER_PENDING';
    if (row.status === 'REFUNDED' || row.status === 'VOIDED' || row.status === 'CANCEL_REQUESTED' || row.status === 'FLAGGED') return 'ALREADY_CANCELLED';
    const times = await eventTimes(tx, row.eventId, row.eventStartsAt);
    // 두 시각을 모두 모르면 바로 환급으로 답한다: 미룰지는 회차 설정을 아는 purchase-svc 견적이 정한다
    const started = (times.eventStartsAtMs !== undefined || times.entryOpensAtMs !== undefined) && !beforeEntryStart(times, input.nowMs);
    const status: TicketStatus = started ? 'VOIDED' : 'REFUNDED';
    const result: CancelTicketOutcome['result'] = started ? 'REFUND_AFTER_CLOSE' : 'REFUND_NOW';
    const revokedKeyId = await this.o.deviceKeys?.revokeActiveInTx(tx, ticketId, input.nowMs);
    await tx
      .update(ticket)
      .set({ status, keyRevokedAt: new Date(input.nowMs), version: row.version + 1 })
      .where(eq(ticket.id, ticketId));
    await tx.insert(ticketCancellation).values({
      cancellationId: input.cancellationId,
      ticketId,
      orderId: input.orderId,
      result,
      // 그 취소의 사유(다시 보기 R1). 첫 팬 취소 칸은 USER 기록만 싣는다
      ...(input.reason !== undefined ? { reason: input.reason } : {}),
      cancelledAt: new Date(input.nowMs),
    });
    if (this.o.changes) {
      await this.o.changes.append(tx, row.eventId, 'TICKET_STATUS', { v: 1, ticketId, status, version: row.version + 1 });
      await this.o.changes.append(tx, row.eventId, 'KEY_REVOKED', { v: 1, ticketId, keyId: revokedKeyId ? Buffer.from(revokedKeyId).toString('base64url') : null });
    }
    return result;
  }

  /**
   * 부정 예매 운영자 취소(BAT-415 몫 F, 0008 ticket_operator_cancellation, docs/features/transfer-refund.md §7.4).
   * 한 트랜잭션에서 대상 표의 행을 모두 잠그고(FOR UPDATE, 표 ID 차례) 요청 차례로 가른다. 없는 표·다른 회차 표를 만나면 TicketInputError를 던져
   * 앞 표의 변경까지 트랜잭션째 되돌린다. (approval_id, ticket_id) 기록이 있으면 처음 결과를 그대로 준다(잠금 뒤 다시 본다).
   * 팬 취소(cancel)와 같은 행 잠금을 잡으므로 같은 표를 동시에 노려도 하나만 키를 폐기한다
   */
  async operatorCancel(input: OperatorCancelInput): Promise<readonly OperatorCancelOutcome[]> {
    return this.o.database.transaction(async (tx) => {
      // 잠금은 표 ID 차례로 한 번에 잡는다(다른 차례로 겹친 요청과 교착하지 않게). 결과는 요청 차례다
      const locked = await tx
        .select()
        .from(ticket)
        .where(inArray(ticket.id, input.targets.map((t) => t.ticketId)))
        .orderBy(ticket.id)
        .for('update');
      const byId = new Map(locked.map((r) => [r.id, r]));
      const out: OperatorCancelOutcome[] = [];
      const refunded: TicketLifecycleRecord[] = [];
      for (const target of input.targets) {
        const row = byId.get(target.ticketId);
        if (!row || row.eventId !== input.eventId) throw new TicketInputError('없는 표이거나 다른 회차의 표다');
        const recorded = await tx
          .select({ result: ticketOperatorCancellation.result, orderId: ticketOperatorCancellation.orderId, withdrawn: ticketOperatorCancellation.withdrawnTransferOfferId })
          .from(ticketOperatorCancellation)
          .where(and(eq(ticketOperatorCancellation.approvalId, input.approvalId), eq(ticketOperatorCancellation.ticketId, target.ticketId)))
          .limit(1);
        if (recorded[0]) {
          out.push({ ticketId: target.ticketId, result: recorded[0].result as OperatorCancelResult, orderId: recorded[0].orderId, ...(recorded[0].withdrawn ? { withdrawnTransferOfferId: recorded[0].withdrawn } : {}) });
          continue;
        }
        const result = operatorCancelResultOf({ status: statusOf(row.status), accountId: row.accountId }, await this.#entryRecorded(tx, row.eventId, row.id), target.expectedHolderAccountId);
        // 표를 끝내는 같은 트랜잭션에서 진행 중 양도 요청을 FRAUD_LOCK으로 거둔다(불변식 D1, 정본 §7.4 ①)
        const withdrawnOffer = result === 'CANCELED' ? await this.#operatorCancelOne(tx, row, input.nowMs, 'FRAUD_LOCK') : undefined;
        if (result === 'CANCELED') refunded.push(lifecycleOf(row));
        await tx.insert(ticketOperatorCancellation).values({
          approvalId: input.approvalId,
          ticketId: row.id,
          orderId: row.orderId,
          fraudCaseId: input.fraudCaseId,
          result,
          withdrawnTransferOfferId: withdrawnOffer?.offerId ?? null,
          cancelledAt: new Date(input.nowMs),
        });
        out.push({ ticketId: row.id, result, orderId: row.orderId, ...(withdrawnOffer ? { withdrawnTransferOfferId: withdrawnOffer.offerId } : {}) });
      }
      await this.#announce(tx, 'REFUNDED', refunded, input.nowMs);
      return out;
    });
  }

  /**
   * 양도 회수 승인 전에 대조할 값(결제자·보유자·입장 시작·입장 기록 유무·상태)을 읽는다(F-06-3 IR-01).
   * 입장은 들어감(IN)·통과(PASS) 스캔만 센다. 거절·확인·나감은 입장이 아니다.
   */
  async reclaimBasis(input: { ticketId: string; nowMs: number }): Promise<import('../../domain/ticket.js').ReclaimBasis | undefined> {
    const rows = await this.o.database.db.select().from(ticket).where(eq(ticket.id, input.ticketId)).limit(1);
    const row = rows[0];
    if (!row || !hasAccount(row)) return undefined;
    const freezeAt = ownershipFreezeAtMs(await eventTimes(this.o.database.db, row.eventId, row.eventStartsAt));
    return { ticketId: row.id, payerAccountId: row.payerAccountId, holderAccountId: row.accountId, ...(Number.isFinite(freezeAt) ? { entryStartsAtMs: freezeAt } : {}), entryRecorded: await this.#entryRecorded(this.o.database.db as never, row.eventId, row.id), status: statusOf(row.status), eventId: row.eventId, ...(row.seatLabel ? { seatLabel: row.seatLabel } : {}) };
  }

  /**
   * 양도 회수(F-06-3). 표 행 잠금 안에서 입장 기록 → 입장 시작 → 보유자 차례로 다시 보고, 승인 ID로 멱등하게
   * transfer_reclaim 한 행을 남긴다. 동시 요청이 유일 인덱스(23505)에 걸리면 먼저 쓴 행을 다시 읽어 같은 답을 준다.
   */
  async reclaimTransfer(input: { approvalId: string; ticketId: string; expectedPayerAccountId: string; expectedHolderAccountId: string; nowMs: number }): Promise<TransferReclaimOutcome> {
    try {
      return await this.o.database.transaction(async (tx) => {
      const rows = await tx.select().from(ticket).where(eq(ticket.id, input.ticketId)).for('update');
      const row = rows[0];
      if (!row || !hasAccount(row)) throw new TicketReclaimError('NOT_FOUND', '티켓을 찾지 못했습니다');
      const prior = await tx
        .select({ ticketId: transferReclaim.ticketId, payer: transferReclaim.expectedPayerAccountId, holder: transferReclaim.expectedHolderAccountId, previousHolder: transferReclaim.previousHolderAccountId, result: transferReclaim.result })
        .from(transferReclaim)
        .where(eq(transferReclaim.approvalId, input.approvalId))
        .limit(1);
      if (prior[0]) {
        if (prior[0].ticketId !== input.ticketId) throw new TicketReclaimError('ALREADY_EXISTS', '같은 승인 ID에 다른 티켓이 왔습니다');
        if (prior[0].payer !== input.expectedPayerAccountId || prior[0].holder !== input.expectedHolderAccountId) throw new TicketReclaimError('FAILED_PRECONDITION', '같은 승인에 다른 기대 값이 왔습니다');
        return { result: prior[0].result as TransferReclaimOutcome['result'], ticketId: prior[0].ticketId, ...(prior[0].previousHolder ? { previousHolderAccountId: prior[0].previousHolder } : {}) };
      }
      if (row.payerAccountId !== input.expectedPayerAccountId) throw new TicketReclaimError('INVALID_ARGUMENT', '기대 결제자가 표의 결제자와 다릅니다');
      let result: TransferReclaimOutcome['result'];
      let previousHolderAccountId: string | undefined;
      if (await this.#entryRecorded(tx, row.eventId, row.id)) {
        result = 'SKIPPED_ENTRY_RECORDED';
      } else if (!beforeEntryStart(await eventTimes(tx, row.eventId, row.eventStartsAt), input.nowMs)) {
        result = 'SKIPPED_ENTRY_STARTED';
      } else if (row.accountId === row.payerAccountId) {
        result = 'SKIPPED_NOT_TRANSFERRED';
      } else if (row.accountId !== input.expectedHolderAccountId) {
        result = 'SKIPPED_HOLDER_CHANGED';
      } else {
        previousHolderAccountId = row.accountId;
        result = 'RECLAIMED';
        await this.o.deviceKeys?.handOverInTx(tx, { ticketId: row.id, eventId: row.eventId, toAccountId: input.expectedPayerAccountId, nowMs: input.nowMs });
        await tx.update(ticket).set({ accountId: row.payerAccountId, status: 'ACTIVE', transferPending: false, keyRevokedAt: new Date(input.nowMs), version: row.version + 1 }).where(eq(ticket.id, row.id));
      }
      await tx.insert(transferReclaim).values({
        approvalId: input.approvalId,
        ticketId: row.id,
        expectedPayerAccountId: input.expectedPayerAccountId,
        expectedHolderAccountId: input.expectedHolderAccountId,
        previousHolderAccountId: previousHolderAccountId ?? null,
        result,
        createdAt: new Date(input.nowMs),
      });
      if (result === 'RECLAIMED') {
        await writeOutbox(
          tx,
          this.o.clock ?? systemClock,
          this.#ticketEvents.ticketReclaimed({ ticketId: row.id, eventId: row.eventId, orderId: row.orderId, accountId: row.payerAccountId, occurredAtMs: input.nowMs }, input.approvalId),
        );
      }
      return { result, ticketId: row.id, ...(previousHolderAccountId ? { previousHolderAccountId } : {}) };
      });
    } catch (e) {
      if (typeof e === 'object' && e !== null && 'code' in e && (e as { code?: string }).code === '23505') {
        const prior = await this.o.database.db.select({ ticketId: transferReclaim.ticketId, result: transferReclaim.result, previousHolder: transferReclaim.previousHolderAccountId }).from(transferReclaim).where(eq(transferReclaim.approvalId, input.approvalId)).limit(1);
        if (prior[0]?.ticketId === input.ticketId) return { result: prior[0].result as TransferReclaimOutcome['result'], ticketId: prior[0].ticketId, ...(prior[0].previousHolder ? { previousHolderAccountId: prior[0].previousHolder } : {}) };
        throw new TicketReclaimError('ALREADY_EXISTS', '같은 승인 ID에 다른 티켓이 왔습니다');
      }
      throw e;
    }
  }

  async #entryRecorded(tx: DbTransaction, eventId: string, ticketId: string): Promise<boolean> {
    const r = await tx.execute(sql`select 1 from scan_event where event_id = ${eventId}::uuid and ticket_id = ${ticketId}::uuid and direction = 'IN' and result = 'PASS' limit 1`);
    return r.rows.length > 0;
  }

  /**
   * 행 잠금 안: 진행 중 양도 요청을 거두고(사유·결정 시각), 키를 폐기하고, 환급 상태로 바꾼다(스캐너 변경분 TICKET_STATUS·KEY_REVOKED).
   * 거둔 요청 ID를 돌려준다(운영자 취소 기록의 withdrawn_transfer_offer_id, 회차 취소의 transferWithdrawn).
   */
  async #operatorCancelOne(tx: DbTransaction, row: Row, nowMs: number, withdrawReason: 'EVENT_CANCELLED' | 'FRAUD_LOCK'): Promise<{ offerId: string; fromAccountId: string; toAccountId: string } | undefined> {
    const status: TicketStatus = 'REFUNDED';
    const withdrawn = await tx
      .update(transferOffer)
      .set({ status: 'WITHDRAWN', withdrawReason, decidedAt: new Date(nowMs) })
      .where(and(eq(transferOffer.ticketId, row.id), eq(transferOffer.status, 'OFFERED')))
      .returning({ id: transferOffer.id, fromAccountId: transferOffer.fromAccountId, toAccountId: transferOffer.toAccountId });
    const revokedKeyId = await this.o.deviceKeys?.revokeActiveInTx(tx, row.id, nowMs);
    await tx
      .update(ticket)
      .set({ status, transferPending: false, keyRevokedAt: new Date(nowMs), version: row.version + 1 })
      .where(eq(ticket.id, row.id));
    if (this.o.changes) {
      await this.o.changes.append(tx, row.eventId, 'TICKET_STATUS', { v: 1, ticketId: row.id, status, version: row.version + 1 });
      await this.o.changes.append(tx, row.eventId, 'KEY_REVOKED', { v: 1, ticketId: row.id, keyId: revokedKeyId ? Buffer.from(revokedKeyId).toString('base64url') : null });
    }
    const offer = withdrawn[0];
    if (offer) {
      await writeTransferEffects(tx, this.#outbox, this.o.clock ?? systemClock, {
        ticket: { ticketId: row.id, eventId: row.eventId, orderId: row.orderId },
        offerId: offer.id,
        type: 'TRANSFER_WITHDRAWN',
        fromAccountId: offer.fromAccountId,
        toAccountId: offer.toAccountId,
        accountId: offer.fromAccountId,
        reason: withdrawReason === 'EVENT_CANCELLED' ? 'EVENT_CANCELLED' : 'OTHER',
        nowMs,
      });
    }
    return offer === undefined ? undefined : { offerId: offer.id, fromAccountId: offer.fromAccountId, toAccountId: offer.toAccountId };
  }

  /**
   * 회차 취소 표 끝내기(BAT-420 GAT-110 E, R-T24, docs/features/transfer-refund.md §5 '대상 선택과 보류 취소 전환').
   * 한 트랜잭션에서 대상 표의 행을 모두 잠그고(FOR UPDATE, 표 ID 차례) 요청 차례로 가른다. 없는 표·다른 회차 표가 있으면 TicketInputError로
   * 트랜잭션째 되돌린다. (cancellation_id, ticket_id) 기록이 있으면 처음 결과다(잠금 뒤에 본다). 환급·무효인 표는 아무것도 쓰지 않고,
   * 나머지는 진행 중 양도 표시를 끄고 키를 폐기해 환급 상태로 두며 ticket_cancellation(EVENT_CANCELED)을 남긴다. 결제자·보유자·입장·공연 시작은 보지 않는다.
   * 팬 취소(cancel)와 같은 행 잠금을 잡으므로 같은 표를 동시에 노려도 하나만 키를 폐기한다
   */
  async eventCancel(input: EventCancelInput): Promise<readonly EventCancelOutcome[]> {
    return this.o.database.transaction(async (tx) => {
      const locked = await tx
        .select()
        .from(ticket)
        .where(inArray(ticket.id, input.targets.map((t) => t.ticketId)))
        .orderBy(ticket.id)
        .for('update');
      const byId = new Map(locked.map((r) => [r.id, r]));
      for (const target of input.targets) {
        const row = byId.get(target.ticketId);
        if (!row || row.eventId !== input.eventId) throw new TicketInputError('없는 표이거나 다른 회차의 표다');
      }
      const out: EventCancelOutcome[] = [];
      const refunded: TicketLifecycleRecord[] = [];
      for (const target of input.targets) {
        const row = byId.get(target.ticketId)!;
        const base = { ticketId: row.id, orderId: row.orderId, holderAccountId: row.accountId };
        const recorded = await tx
          .select({ result: ticketCancellation.result })
          .from(ticketCancellation)
          .where(and(eq(ticketCancellation.cancellationId, target.cancellationId), eq(ticketCancellation.ticketId, target.ticketId)))
          .limit(1);
        if (recorded[0]) {
          // 다시 부르기: 처음 끝낸 결과다(양도 표시는 그때 껐으므로 이번 호출은 끄지 않았다)
          out.push({ ...base, result: recorded[0].result === EVENT_CANCELED ? 'CANCELED' : 'ALREADY_ENDED', transferWithdrawn: false });
          continue;
        }
        const status = statusOf(row.status);
        if (EVENT_CANCEL_ENDED_STATUSES.has(status)) {
          out.push({ ...base, result: 'ALREADY_ENDED', transferWithdrawn: false });
          continue;
        }
        // 회차 취소도 같은 트랜잭션에서 진행 중 요청을 EVENT_CANCELLED로 거둔다(불변식 D1, 정본 §5)
        const withdrawn = await this.#operatorCancelOne(tx, row, input.nowMs, 'EVENT_CANCELLED');
        refunded.push(lifecycleOf(row));
        await tx.insert(ticketCancellation).values({ cancellationId: target.cancellationId, ticketId: row.id, orderId: row.orderId, result: EVENT_CANCELED, cancelledAt: new Date(input.nowMs) });
        // 옛 표시만 있고 요청 행이 없는 데이터도 '껐다'로 답한다(GAT-110 E2가 보는 지금 뜻 그대로)
        out.push({ ...base, result: 'CANCELED', transferWithdrawn: withdrawn !== undefined || row.transferPending || status === 'TRANSFER_PENDING' });
      }
      await this.#announce(tx, 'REFUNDED', refunded, input.nowMs);
      return out;
    });
  }

  /**
   * 입장 기록 대조(BAT-420 GAT-090 A, P-T19). scan_event의 들어감(IN)·통과(PASS)만 입장으로 세고, 입장 시각은 기기가 찍은 시각(scanned_at_device)의
   * 가장 이른 값이다. 거절·확인·나감은 입장이 아니다. 읽기만 하고 요청 차례로 준다
   */
  async entryRecords(ticketIds: readonly string[]): Promise<readonly EntryRecord[]> {
    const ids = sql.join(
      ticketIds.map((id) => sql`${id}::uuid`),
      sql`, `,
    );
    const r = await this.o.database.db.execute(sql`
      select t.id as ticket_id, min(s.scanned_at_device) as first_in
      from ticket t
      left join scan_event s on s.ticket_id = t.id and s.event_id = t.event_id and s.direction = 'IN' and s.result = 'PASS'
      where t.id in (${ids})
      group by t.id`);
    const found = new Map((r.rows as { ticket_id: string; first_in: Date | string | null }[]).map((x) => [x.ticket_id, x.first_in]));
    return ticketIds.map((ticketId) => {
      if (!found.has(ticketId)) return { ticketId, found: false, entered: false };
      const firstIn = found.get(ticketId);
      if (firstIn === null || firstIn === undefined) return { ticketId, found: true, entered: false };
      return { ticketId, found: true, entered: true, firstEnteredAtMs: new Date(firstIn).getTime() };
    });
  }

  async listReviewEligibility(eventId: string): Promise<readonly ReviewEligibilityTicket[]> {
    const rows = await this.o.database.db
      .select({ accountId: ticket.accountId, payerAccountId: ticket.payerAccountId, orderId: ticket.orderId, status: ticket.status, createdAt: ticket.createdAt })
      .from(ticket)
      .where(and(eq(ticket.eventId, eventId), eq(ticket.paper, false)));
    return rows.flatMap((r) =>
      r.accountId === null || r.payerAccountId === null ? [] : [{ accountId: r.accountId, payerAccountId: r.payerAccountId, orderId: r.orderId, status: statusOf(r.status), issuedAtMs: r.createdAt.getTime() }],
    );
  }

  /** 보유 티켓 확인(ListHeldTickets). 지금 보유자 칸 account_id로 찾는다(ticket_wallet_idx의 앞 칸), 회차·상태는 그 안에서 거른다 */
  async listHeld(accountId: string, eventId: string, statuses: readonly TicketStatus[]): Promise<readonly HeldTicket[]> {
    if (statuses.length === 0) return [];
    const rows = await this.o.database.db
      .select({ id: ticket.id, status: ticket.status })
      .from(ticket)
      .where(and(eq(ticket.accountId, accountId), eq(ticket.eventId, eventId), inArray(ticket.status, [...statuses])))
      .orderBy(asc(ticket.id));
    return rows.map((r) => ({ ticketId: r.id, status: statusOf(r.status) }));
  }

  async listFraudTickets(input: FraudTicketQuery): Promise<readonly FraudTicketView[]> {
    const rows = input.seatKeys
      ? await this.o.database.pool.query(FRAUD_TICKETS_BY_SEAT_SQL, [input.eventId, input.seatKeys])
      : await this.o.database.pool.query(FRAUD_TICKETS_BY_PAYER_SQL, [input.eventId, input.payerAccountIds ?? []]);
    return rows.rows.map((r: any) => ({ ticketId: r.id, payerAccountId: r.payer_account_id, holderAccountId: r.account_id, status: r.status, entryRecorded: r.entry_recorded === true, ...(r.seat_label ? { seatLabel: r.seat_label } : {}) }));
  }

  /**
   * 월렛 목록(최신 발권순). (created_at, id) 키셋으로 한 쪽을 읽고, limit+1건을 읽어 다음 쪽 유무를 가른다.
   * 이 쪽 표들에 지금 OFFERED 요청이 있으면 한 번에 읽어 pendingTransfer로 붙인다.
   */
  async list(input: ListTicketsInput): Promise<ListTicketsResult> {
    const cursor = input.cursor ? decodeCursor(input.cursor) : undefined;
    const where = cursor
      ? and(
          eq(ticket.accountId, input.accountId),
          or(lt(ticket.createdAt, new Date(cursor.issuedAtMs)), and(eq(ticket.createdAt, new Date(cursor.issuedAtMs)), lt(ticket.id, cursor.ticketId))),
        )
      : eq(ticket.accountId, input.accountId);
    const rows = await this.o.database.db
      .select()
      .from(ticket)
      .where(where)
      .orderBy(desc(ticket.createdAt), desc(ticket.id))
      .limit(input.limit + 1);
    const page = rows.slice(0, input.limit);
    const last = page[page.length - 1];
    const nextCursor = rows.length > input.limit && last ? walletCursorOf({ issuedAtMs: last.createdAt.getTime(), ticketId: last.id }) : undefined;
    // 목록 항목의 pendingTransfer: 이 쪽의 표들에 지금 OFFERED 요청이 있으면 한 번에 읽어 붙인다
    const open =
      page.length === 0
        ? []
        : await this.o.database.db
            .select({ ticketId: transferOffer.ticketId, offerId: transferOffer.id, expiresAt: transferOffer.expiresAt })
            .from(transferOffer)
            .where(and(inArray(transferOffer.ticketId, page.map((r) => r.id)), eq(transferOffer.status, 'OFFERED')));
    const openByTicket = new Map(open.map((o) => [o.ticketId, { offerId: o.offerId, expiresAtMs: o.expiresAt.getTime() }]));
    const gateFacts = await gateFactsOf(this.o.database.db, page);
    return {
      tickets: page.map(ticketRecordOf).filter(isAccountTicket).map((t) => {
        const pendingOffer = openByTicket.get(t.ticketId);
        return walletTicketOf({ ...t, ...(pendingOffer === undefined ? {} : { pendingOffer }) }, gateFacts.get(t.ticketId));
      }),
      ...(nextCursor ? { nextCursor } : {}),
    };
  }
}

/** 도메인이 이미 검사한 커서를 저장소에서 다시 푼다. 방어적으로 풀리지 않으면 커서 없이 첫 쪽을 준다 */
function decodeCursor(raw: string): { issuedAtMs: number; ticketId: string } | undefined {
  try {
    const v: unknown = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    if (!Array.isArray(v) || v.length !== 2 || typeof v[0] !== 'number' || typeof v[1] !== 'string') return undefined;
    return { issuedAtMs: v[0], ticketId: v[1] };
  } catch {
    return undefined;
  }
}
