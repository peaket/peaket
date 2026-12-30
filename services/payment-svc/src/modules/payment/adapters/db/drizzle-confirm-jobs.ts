// 승인 명령 저장소의 payment DB 쪽(docs/data.md §5 '승인 실행기'·§5.1, docs/features/payment.md §2 '승인 실행기의 첫 구현', BUILD_ORDER PRF-181)과 단독 조회 저장소('UNKNOWN 해소의 첫 구현', BUILD_ORDER PRF-182, 입금 대기 행은 §6 '입금 확인의 첫 구현', BUILD_ORDER HOT-151).
// drizzle-ticket-issue.ts(purchase-svc)와 같은 꼴이다. 메서드의 약속은 domain/ports.ts PaymentConfirmJobs·PaymentUnknownQueries에 있다.
// 잠금 차례는 payment 행 → payment_confirm_job 행이다(잡기는 명령 행만 잠근다). Outbox는 업무 문장의 마지막에 쓴다(ADR-0116 결정 3).
// 운영은 핫패스 풀이 아니라 실행기 전용 일반 풀(confirmRunnerDatabaseOptions)을 넘긴다.
// 임대·occurred_at·status_changed_at의 '지금'은 앱 시계(DrizzleConfirmJobsOptions.clock)다. SQL now()를 쓰지 않는다.
// 구현에서 정한 것(정본·설계에 없다):
// - read는 트랜잭션 없이 한 문장이다(잠금이 없어 기다릴 일이 없다. 쓰기만 문장 시간 한도를 건다).
// - 잡기의 '임대가 지났다'는 lease_until < 지금이다(같은 시각은 아직 임대 중이다, drizzle-ticket-issue.ts와 같다).
import { type Clock, type Database, type DatabaseOptions, type DbTransaction, uuidv7, writeOutbox } from '@peaket/platform';
import { type SQL, sql } from 'drizzle-orm';
import { type MismatchCancelClaim, mismatchCancelAllowance, MISMATCH_CANCEL_APPROVALS_PER_CANCEL, MISMATCH_CANCEL_CONFIRM_MS, MISMATCH_CANCEL_HOURLY_LIMIT, MISMATCH_CANCEL_WINDOW_MS } from '../../domain/mismatch-cancel.js';
import type { PaymentLedgerStatus, PaymentOrderKind } from '../../domain/confirm-command.js';
import {
  buildPaymentEvent,
  type BuildPaymentEventInput,
  CONFIRM_EXPIRED_SCAN,
  CONFIRM_QUEUED_AFTER_MS,
  CONFIRM_RUNNER_STATEMENT_TIMEOUT_MS,
  CONFIRM_SENT_EVENT_TYPE,
  type ConfirmFinish,
  type ConfirmJob,
  type ConfirmTarget,
  DEPOSIT_REVERSED_EVENT_TYPE,
  paymentEventKafkaKey,
  paymentEventKey,
  type PaymentEventMessage,
} from '../../domain/confirm-runner.js';
import type { PgName } from '../../domain/payment-gateway.js';
import { depositNextQueryAtMs } from '../../domain/virtual-account.js';
import { DEPOSIT_CANCEL_SENT_EVENT_TYPE, type DepositCancelBegin, depositCancelEventKey, type DepositCancelTarget } from '../../domain/deposit-cancel.js';
import {
  canSettleByBalance,
  cancellationIdOf,
  type ClosedCancelReconcile,
  CONFIRMED_CANCEL_BUSY_WINDOW_MS,
  CONFIRMED_CANCEL_MAX_ATTEMPT,
  CONFIRMED_CANCEL_SENT_EVENT_TYPE,
  type ConfirmedCancelBegin,
  confirmedCancelEventKey,
  type ConfirmedCancelFinish,
  confirmedCancelIdemKey,
  type ConfirmedCancelInProgress,
  type ConfirmedCancelKept,
  type ConfirmedCancelRecord,
  type ConfirmedCancelSettle,
  type ConfirmedCancelTarget,
  isConfirmedStatus,
  isSameRefund,
  type PaymentCancelStatus,
  pickLateProcessed,
  settleByBalance,
} from '../../domain/confirmed-cancel.js';
import type { CallBudget, FinishConfirmResult, MarkConfirmSentResult, PaymentConfirmJobs, PaymentDepositCancels, PaymentConfirmedCancels, PaymentEventCodec, PaymentUnknownQueries, RescheduleQueryOptions, ResolveUnknownResult } from '../../domain/ports.js';
import { buildResolvedEvent, RESOLVED_EVENT_TYPE, type ResolvedFinish, UNKNOWN_OVERDUE_MS, UNKNOWN_QUERY_BASE_MS, unknownQueryClaimHoldMs, type UnknownQueryJob } from '../../domain/unknown-resolver.js';
import {
  cancellationIdOfIdemKey,
  PAYMENT_TOOL_DOMAINS,
  type PaymentToolCancelRow,
  type PaymentToolCorrection,
  type PaymentToolCorrectionRecordInput,
  type PaymentToolCorrectionRecordResult,
  type PaymentToolPayment,
  type PaymentToolStore,
} from '../../domain/payment-tool.js';
import { jsonPaymentEventCodec, TRADE_PAYMENTS_TOPIC } from '../payment-events.js';
import { paymentOpsCorrection } from './schema.js';

/**
 * 승인 실행기 전용 DB 풀의 연결 수 24개 [가정](docs/verification.md §4.1 '승인 실행기').
 * BAT-031 진단: 8개로는 100/s에서 read·mark·finish 세 트랜잭션이 줄을 서 mark p95 428ms·finish p95 451ms가 됐다.
 * 실행기 전용 일반 풀이라 핫패스와 경쟁하지 않고, PostgreSQL max_connections 600 안에서 다른 풀과 합쳐도 남는다
 */
export const CONFIRM_RUNNER_DB_MAX = 24;

/** 모든 쓰기 트랜잭션의 격리 수준(서버·역할 기본값에 기대지 않는다)과 문장 시간 한도(요청 밖이라 요청의 남은 시간이 없다) */
const TX = { isolationLevel: 'read committed', statementTimeoutMs: CONFIRM_RUNNER_STATEMENT_TIMEOUT_MS } as const;

const isPositiveInt = (v: number): boolean => Number.isSafeInteger(v) && v >= 1;

/**
 * 승인 실행기의 payment DB(PEAKET_DATABASE_URL) 풀 설정: 일반 풀(연결을 기다린다)·연결 CONFIRM_RUNNER_DB_MAX개·이름 payment-svc-confirm.
 * 결제사가 느려도 승인 명령 접수(핫패스 풀)가 풀 대기 초과를 받지 않게 나눈다(main.ts가 createDatabase에 넘기고 종료 때 닫는다)
 */
export function confirmRunnerDatabaseOptions(url: string): DatabaseOptions {
  return { url, profile: 'general', max: CONFIRM_RUNNER_DB_MAX, applicationName: 'payment-svc-confirm' };
}

export interface DrizzleConfirmJobsOptions {
  /** 운영은 실행기 전용 일반 풀(confirmRunnerDatabaseOptions) */
  readonly database: Database;
  /** 임대·occurred_at·status_changed_at·Outbox ID의 '지금' */
  readonly clock: Clock;
  /** trade.payments 값의 바이트. 기본은 JSON 대역 jsonPaymentEventCodec이다(시험 조립. 운영 조립은 늘 Avro 코덱을 준다) */
  readonly codec?: PaymentEventCodec;
  /**
   * 단독 조회가 잡는 결제. 매표소 단말기 결제(상점 ONSITE)는 다른 주소로 묻고 답이 늦는 까닭도 달라(관객이 카드를 꺼내는 중) 조회 실행기를 따로 둔다(ADR-0648).
   * 없으면 가르지 않는다(단말기 결제를 설정하지 않은 환경)
   */
  readonly queryLane?: 'ONLINE' | 'ONSITE';
}

const LANE_CONDITION: Readonly<Record<NonNullable<DrizzleConfirmJobsOptions['queryLane']>, SQL>> = { ONLINE: sql` and pg_store <> 'ONSITE'`, ONSITE: sql` and pg_store = 'ONSITE'` };

type ClaimRow = {
  payment_id: string;
  attempts: number | string;
  next_attempt_at: Date | string;
  previous_owner: string | null;
  queued_at: Date | string | null;
  /** BAT-032: claimDue가 같은 트랜잭션에서 함께 읽은 원장 값. 기한 지난 행 잡기는 없다(그때는 read로 읽는다) */
  id?: string;
  order_id?: string;
  event_id?: string | null;
  order_kind?: string;
  attempt_no?: number | string;
  pg?: string;
  pg_payment_ref?: string;
  pg_confirm_token?: string | null;
  pg_tx_id?: string | null;
  amount?: number | string;
  status?: string;
  authenticated_at?: Date | string;
  confirm_sent?: boolean;
  entry_opens_at?: Date | string | null;
  virtual_account_allowed?: boolean | null;
  status_changed_at?: Date | string;
};

type TargetRow = {
  id: string;
  order_id: string;
  event_id: string | null;
  order_kind: string;
  attempt_no: number | string;
  pg: string;
  pg_payment_ref: string;
  pg_confirm_token: string | null;
  pg_tx_id: string | null;
  amount: number | string;
  status: string;
  authenticated_at: Date | string;
  confirm_sent: boolean;
  entry_opens_at: Date | string | null;
  virtual_account_allowed: boolean | null;
  status_changed_at: Date | string;
};

type QueryRow = {
  id: string;
  order_id: string;
  event_id: string | null;
  order_kind: string;
  attempt_no: number | string;
  pg: string;
  pg_payment_ref: string;
  pg_tx_id: string | null;
  amount: number | string;
  anomaly_logged_at: Date | string | null;
  amount_mismatch_cancel_at?: Date | string | null;
  query_attempts: number | string;
  status: string;
  deposit_due_at: Date | string | null;
  deposit_notified_at: Date | string | null;
  reversed_at: Date | string | null;
  entry_opens_at: Date | string | null;
  virtual_account_allowed: boolean | null;
  accepted_at: Date | string | null;
};

const msOf = (v: Date | string): number => new Date(v).getTime();

/** payment.order_kind 글 → 주문 종류(칸이 없거나 모르는 값이면 TICKET. CHECK가 두 값만 받는다, ADR-0299 결정 1) */
const orderKindOfRow = (v: string | null | undefined): PaymentOrderKind => (v === 'MERCH' ? 'MERCH' : 'TICKET');

/** TargetRow → ConfirmTarget. read와 claimDue가 같은 규칙을 쓴다(BAT-032) */
function targetOf(row: TargetRow): ConfirmTarget {
  return {
    paymentId: row.id,
    orderId: row.order_id,
    eventId: row.event_id,
    orderKind: orderKindOfRow(row.order_kind),
    attemptNo: Number(row.attempt_no),
    pg: row.pg as PgName,
    paymentRef: row.pg_payment_ref,
    ...(row.pg_confirm_token ? { confirmToken: row.pg_confirm_token } : {}),
    ...(row.pg_tx_id ? { txId: row.pg_tx_id } : {}),
    amount: Number(row.amount),
    status: row.status as PaymentLedgerStatus,
    authenticatedAtMs: msOf(row.authenticated_at),
    confirmSent: row.confirm_sent,
    ...(row.entry_opens_at === null || row.entry_opens_at === undefined ? {} : { entryOpensAtMs: msOf(row.entry_opens_at) }),
    ...(row.virtual_account_allowed === null || row.virtual_account_allowed === undefined ? {} : { virtualAccountAllowed: row.virtual_account_allowed }),
    acceptedAtMs: msOf(row.status_changed_at),
  };
}

/** 잡은 행의 원장 상태(잡을 때 본 상태. 답 반영과 간격 쓰기의 조건이다) */
const sourceOf = (job: UnknownQueryJob): 'UNKNOWN' | 'AWAITING_DEPOSIT' | 'FAILED' | 'APPROVED' => (job.lateDepositCheck ? 'FAILED' : job.reversalCheck !== undefined ? 'APPROVED' : job.deposit === undefined ? 'UNKNOWN' : 'AWAITING_DEPOSIT');

/** 단독 조회 대상의 조건(부분 인덱스 payment_query_due_idx와 같은 글이다. 값 자리가 아니라 문장에 그대로 적어야 인덱스를 쓴다). FAILED 행은 늦은 입금 확인을, APPROVED 행은 입금 오류 확인을 건 행만이다(BUILD_ORDER HOT-152) */
const QUERY_DUE_STATUS = sql.raw(`(status in ('UNKNOWN', 'AWAITING_DEPOSIT') or (status in ('FAILED', 'APPROVED') and next_query_at is not null))`);

/** 자기 임대 조건 SQL 조각(lease_owner·lease_until이 잡을 때 쓴 값과 같다) */
const ownLease = (job: ConfirmJob) => sql`lease_owner = ${job.owner} and lease_until = ${new Date(job.leaseUntilMs)}::timestamptz`;

/** payment 행을 잠그고 상태를 읽는다(잠금 차례의 첫째). 행이 없으면 undefined */
async function lockStatus(tx: DbTransaction, paymentId: string): Promise<PaymentLedgerStatus | undefined> {
  const r = await tx.execute(sql`select status from payment where id = ${paymentId}::uuid for update`);
  return (r.rows[0] as { status: PaymentLedgerStatus } | undefined)?.status;
}

/** 결과 모름을 풀기 전의 원장(payment 행 FOR UPDATE)과 자동 취소를 보냈는지 */
async function lockForResolve(tx: DbTransaction, paymentId: string): Promise<{ status: PaymentLedgerStatus; cancelSent: boolean } | undefined> {
  const r = await tx.execute(sql`select status, amount_mismatch_cancel_at is not null as cancel_sent from payment where id = ${paymentId}::uuid for update`);
  const row = r.rows[0] as { status: PaymentLedgerStatus; cancel_sent: boolean } | undefined;
  return row === undefined ? undefined : { status: row.status, cancelSent: row.cancel_sent };
}

/** 일반 취소의 원장 값(payment 행 FOR UPDATE) */
async function lockLedger(tx: DbTransaction, paymentId: string): Promise<{ status: PaymentLedgerStatus; amount: number; cancelledAmount: number } | undefined> {
  const r = await tx.execute(sql`select status, amount, cancelled_amount from payment where id = ${paymentId}::uuid for update`);
  const row = r.rows[0] as { status: PaymentLedgerStatus; amount: number | string; cancelled_amount: number | string } | undefined;
  return row === undefined ? undefined : { status: row.status, amount: Number(row.amount), cancelledAmount: Number(row.cancelled_amount) };
}
/**
 * 가상계좌 결제인가: 수출 사건 AWAITING_DEPOSIT(T10·T14)이 한 번이라도 있다(docs/features/payment.md §6 '가상계좌였는지', BUILD_ORDER GAT-090).
 * 가상계좌 칸은 입금 확정 때 지워 판정에 쓸 수 없다. payment 행 잠금을 쥔 뒤에 부른다
 */
export async function hasDepositEvent(tx: DbTransaction, paymentId: string): Promise<boolean> {
  const r = await tx.execute(sql`select 1 from payment_event where payment_id = ${paymentId}::uuid and type = 'AWAITING_DEPOSIT' and exported limit 1`);
  return r.rows.length > 0;
}
/** 이 취소 ID의 모든 시도 키(0~상한) */
const attemptKeysOf = (cancellationId: string): string[] => Array.from({ length: CONFIRMED_CANCEL_MAX_ATTEMPT + 1 }, (_, n) => confirmedCancelIdemKey(cancellationId, n));
/** 원장에 더할 취소 행 */
type CancelToApply = { id: string; idemKey: string; attempt: number; amount: number };
type CancelRow = { id: string; idempotency_key: string; amount: number; reason: string; full_cancel: boolean; expected_balance: number | string; status: PaymentCancelStatus; created_at: Date | string; fail_reason: string | null; attempt: number };
/** 이 취소 ID·시도 번호의 payment_cancel 행(lock이면 FOR UPDATE) */
async function readCancelRow(tx: DbTransaction, paymentId: string, idemKey: string, lock = false): Promise<CancelRow | undefined> {
  const r = await tx.execute(sql`
    select id::text as id, idempotency_key, amount, reason, full_cancel, expected_balance, status, created_at, fail_reason, attempt
    from payment_cancel where payment_id = ${paymentId}::uuid and idempotency_key = ${idemKey}${lock ? sql` for update` : sql``}`);
  const row = r.rows[0] as (Omit<CancelRow, 'amount'> & { amount: number | string }) | undefined;
  return row === undefined ? undefined : { ...row, amount: Number(row.amount) };
}
const toApply = (row: CancelRow): CancelToApply => ({ id: row.id, idemKey: row.idempotency_key, attempt: Number(row.attempt), amount: row.amount });
function recordOf(row: CancelRow): ConfirmedCancelRecord {
  return {
    idemKey: row.idempotency_key,
    attempt: Number(row.attempt),
    amount: row.amount,
    reason: row.reason,
    fullCancel: row.full_cancel,
    expectedBalance: Number(row.expected_balance),
    status: row.status,
    createdAtMs: new Date(row.created_at).getTime(),
  };
}
/** 그 결제에서 진행 중인 취소 행의 수. idemKey의 행은 뺀다 */
async function inFlightCancels(tx: DbTransaction, paymentId: string, idemKey: string): Promise<number> {
  const r = await tx.execute(sql`
    select count(*)::int as n from payment_cancel
    where payment_id = ${paymentId}::uuid and status in ('REQUESTED', 'CANCEL_PENDING') and idempotency_key <> ${idemKey}`);
  return Number((r.rows[0] as { n: number | string }).n);
}
/** 이 취소 ID의 어느 시도든 환급을 끝낸(CANCELED) 행이 있는가 */
async function hasCanceledAttempt(tx: DbTransaction, paymentId: string, cancellationId: string): Promise<boolean> {
  const base = confirmedCancelIdemKey(cancellationId);
  const r = await tx.execute(sql`
          select 1 from payment_cancel
          where payment_id = ${paymentId}::uuid and status = 'CANCELED'
            and (idempotency_key = ${base} or starts_with(idempotency_key, ${`${base}-a`}))
          limit 1`);
  return r.rows.length > 0;
}
/** 그 결제에서 진행 중인 다른 취소의 금액과 만든 시각. idemKey의 행은 뺀다 */
async function readOtherPendingCancels(tx: DbTransaction, paymentId: string, idemKey: string): Promise<{ amount: number; createdAtMs: number }[]> {
  const r = await tx.execute(sql`
        select amount, created_at from payment_cancel
        where payment_id = ${paymentId}::uuid and status in ('REQUESTED', 'CANCEL_PENDING') and idempotency_key <> ${idemKey}`);
  return (r.rows as { amount: number | string; created_at: Date | string }[]).map((row) => ({ amount: Number(row.amount), createdAtMs: new Date(row.created_at).getTime() }));
}
/** 그 결제의 닫은 시도(FAILED(SUPERSEDED), 먼저 만든 차례)와 끝난 시도(CANCELED). payment 행 잠금을 쥔 뒤에 부른다 */
async function closedAndFinishedCancels(tx: DbTransaction, paymentId: string): Promise<{ closed: CancelToApply[]; finished: CancelToApply[] }> {
  const r = await tx.execute(sql`
    select id::text as id, idempotency_key, attempt, amount, status from payment_cancel
    where payment_id = ${paymentId}::uuid and (status = 'CANCELED' or (status = 'FAILED' and fail_reason = 'SUPERSEDED'))
    order by created_at, id`);
  const rows = (r.rows as { id: string; idempotency_key: string; attempt: number | string; amount: number | string; status: PaymentCancelStatus }[]).map((row) => ({
    id: row.id,
    idemKey: row.idempotency_key,
    attempt: Number(row.attempt),
    amount: Number(row.amount),
    status: row.status,
  }));
  return { closed: rows.filter((row) => row.status === 'FAILED'), finished: rows.filter((row) => row.status === 'CANCELED') };
}
/** 다음 순번(max(seq) + 1). payment 행 잠금을 쥔 뒤에 부른다(같은 결제의 사건 순번이 겹치지 않게) */
async function nextSeq(tx: DbTransaction, paymentId: string): Promise<number> {
  const r = await tx.execute(sql`select coalesce(max(seq), 0) + 1 as next from payment_event where payment_id = ${paymentId}::uuid`);
  return Number((r.rows[0] as { next: number | string }).next);
}

/** 승인 명령 저장소의 payment DB 구현 */
export class DrizzleConfirmJobs implements PaymentConfirmJobs, PaymentUnknownQueries, PaymentDepositCancels, PaymentConfirmedCancels {
  readonly #codec: PaymentEventCodec;
  readonly #lane: SQL;

  constructor(private readonly o: DrizzleConfirmJobsOptions) {
    this.#codec = o.codec ?? jsonPaymentEventCodec;
    this.#lane = o.queryLane === undefined ? sql`` : LANE_CONDITION[o.queryLane];
  }

  async claimDue(pg: PgName, limit: number, owner: string, leaseMs: number): Promise<ConfirmJob[]> {
    if (!isPositiveInt(limit)) throw new RangeError(`limit은 1 이상의 정수다: ${String(limit)}`);
    if (!isPositiveInt(leaseMs)) throw new RangeError(`leaseMs는 1 이상의 정수다: ${String(leaseMs)}`);
    if (owner === '') throw new RangeError('owner가 빈 글이다');
    const now = this.o.clock.now();
    const at = new Date(now);
    const leaseUntilMs = now + leaseMs;
    const r = await this.#tx((tx) =>
      tx.execute(sql`
        with picked as (
          select payment_id, lease_owner from payment_confirm_job
          where pg = ${pg} and next_attempt_at <= ${at}::timestamptz and (lease_until is null or lease_until < ${at}::timestamptz)
          order by next_attempt_at, payment_id
          limit ${limit}::int
          for update skip locked)
        update payment_confirm_job j
        set lease_owner = ${owner}, lease_until = ${new Date(leaseUntilMs)}::timestamptz, queued_at = coalesce(j.queued_at, case when j.next_attempt_at < ${new Date(now - CONFIRM_QUEUED_AFTER_MS)}::timestamptz then ${at}::timestamptz end)
        from picked p
        join payment pay on pay.id = p.payment_id
        where j.payment_id = p.payment_id
        returning j.payment_id::text as payment_id, j.attempts, j.next_attempt_at, p.lease_owner as previous_owner, j.queued_at,
          pay.id::text as id, pay.order_id::text as order_id, pay.event_id::text as event_id, pay.order_kind, pay.attempt_no, pay.pg, pay.pg_payment_ref, pay.pg_confirm_token, pay.pg_tx_id, pay.amount,
          pay.status, pay.authenticated_at, pay.status_changed_at, pay.entry_opens_at, pay.virtual_account_allowed,
          exists (select 1 from payment_event e where e.payment_id = pay.id and e.type = ${CONFIRM_SENT_EVENT_TYPE}) as confirm_sent`),
    );
    return this.#jobsOf(r.rows as ClaimRow[], pg, owner, leaseUntilMs);
  }

  async claimExpired(pg: PgName, limit: number, owner: string, leaseMs: number, deadlineMs: number): Promise<ConfirmJob[]> {
    if (!isPositiveInt(limit)) throw new RangeError(`limit은 1 이상의 정수다: ${String(limit)}`);
    if (!isPositiveInt(leaseMs)) throw new RangeError(`leaseMs는 1 이상의 정수다: ${String(leaseMs)}`);
    if (!isPositiveInt(deadlineMs)) throw new RangeError(`deadlineMs는 1 이상의 정수다: ${String(deadlineMs)}`);
    if (owner === '') throw new RangeError('owner가 빈 글이다');
    const now = this.o.clock.now();
    const at = new Date(now);
    const leaseUntilMs = now + leaseMs;
    const r = await this.#tx((tx) =>
      // 앞쪽 CONFIRM_EXPIRED_SCAN행만 원장과 대조한다(밀린 표에서 틱마다 표 전체를 조인하지 않게). 기한은 next_attempt_at과 거의 같은 차례로 지나므로 기한 지난 행은 앞쪽에 있다
      tx.execute(sql`
        with head as (
          select payment_id from payment_confirm_job
          where pg = ${pg} and next_attempt_at <= ${at}::timestamptz and (lease_until is null or lease_until < ${at}::timestamptz)
          order by next_attempt_at, payment_id
          limit ${CONFIRM_EXPIRED_SCAN}::int),
        picked as (
          select j.payment_id, j.lease_owner from head h
          join payment_confirm_job j on j.payment_id = h.payment_id
          join payment p on p.id = h.payment_id
          where p.authenticated_at <= ${new Date(now - deadlineMs)}::timestamptz
            and j.next_attempt_at <= ${at}::timestamptz and (j.lease_until is null or j.lease_until < ${at}::timestamptz)
          order by j.next_attempt_at, j.payment_id
          limit ${limit}::int
          for update of j skip locked)
        update payment_confirm_job j
        set lease_owner = ${owner}, lease_until = ${new Date(leaseUntilMs)}::timestamptz, queued_at = coalesce(j.queued_at, case when j.next_attempt_at < ${new Date(now - CONFIRM_QUEUED_AFTER_MS)}::timestamptz then ${at}::timestamptz end)
        from picked p
        where j.payment_id = p.payment_id
        returning j.payment_id::text as payment_id, j.attempts, j.next_attempt_at, p.lease_owner as previous_owner, j.queued_at`),
    );
    return this.#jobsOf(r.rows as ClaimRow[], pg, owner, leaseUntilMs);
  }

  async hasDue(pg: PgName): Promise<boolean> {
    const at = new Date(this.o.clock.now());
    const r = await this.o.database.db.execute(sql`
      select exists (select 1 from payment_confirm_job where pg = ${pg} and next_attempt_at <= ${at}::timestamptz and (lease_until is null or lease_until < ${at}::timestamptz)) as due`);
    return (r.rows[0] as { due: boolean }).due;
  }

  /** RETURNING의 차례는 정해지지 않아 고른 차례(next_attempt_at, 같으면 payment_id)로 다시 맞춘다 */
  #jobsOf(rows: ClaimRow[], pg: PgName, owner: string, leaseUntilMs: number): ConfirmJob[] {
    return rows
      .sort((a, b) => msOf(a.next_attempt_at) - msOf(b.next_attempt_at) || (a.payment_id < b.payment_id ? -1 : a.payment_id > b.payment_id ? 1 : 0))
      .map((row) => {
        const target = row.id === undefined || row.id === null ? undefined : targetOf(row as unknown as TargetRow);
        return {
          paymentId: row.payment_id,
          pg,
          attempts: Number(row.attempts),
          owner,
          leaseUntilMs,
          hadPreviousOwner: row.previous_owner !== null,
          ...(row.queued_at === null ? {} : { queued: true as const }),
          ...(target === undefined ? {} : { target }),
        };
      });
  }

  async read(paymentId: string): Promise<ConfirmTarget | undefined> {
    const r = await this.o.database.db.execute(sql`
      select p.id::text as id, p.order_id::text as order_id, p.event_id::text as event_id, p.order_kind, p.attempt_no, p.pg, p.pg_payment_ref, p.pg_confirm_token, p.pg_tx_id, p.amount, p.status, p.authenticated_at, p.virtual_account_allowed, p.entry_opens_at, p.status_changed_at,
             exists (select 1 from payment_event e where e.payment_id = p.id and e.type = ${CONFIRM_SENT_EVENT_TYPE}) as confirm_sent
      from payment p where p.id = ${paymentId}::uuid`);
    const row = r.rows[0] as TargetRow | undefined;
    if (!row) return undefined;
    return targetOf(row);
  }

  async markSent(job: ConfirmJob): Promise<MarkConfirmSentResult> {
    return this.#tx(async (tx) => {
      if ((await lockStatus(tx, job.paymentId)) !== 'ACCEPTED') return 'STALE';
      const own = await tx.execute(sql`select payment_id from payment_confirm_job where payment_id = ${job.paymentId}::uuid and ${ownLease(job)} for update`);
      if (own.rows.length === 0) return 'LEASE_LOST';
      const sent = await tx.execute(sql`select 1 from payment_event where payment_id = ${job.paymentId}::uuid and type = ${CONFIRM_SENT_EVENT_TYPE} limit 1`);
      if (sent.rows.length > 0) return 'ALREADY';
      const seq = await nextSeq(tx, job.paymentId);
      await tx.execute(sql`
        insert into payment_event (payment_id, seq, event_key, type, exported, occurred_at)
        values (${job.paymentId}::uuid, ${seq}, ${paymentEventKey(job.paymentId, seq)}::uuid, ${CONFIRM_SENT_EVENT_TYPE}, false, ${new Date(this.o.clock.now())}::timestamptz)`);
      return 'MARKED';
    });
  }

  async finish(target: ConfirmTarget, finish: ConfirmFinish): Promise<FinishConfirmResult> {
    return this.#tx(async (tx) => {
      if ((await lockStatus(tx, target.paymentId)) !== 'ACCEPTED') {
        await tx.execute(sql`delete from payment_confirm_job where payment_id = ${target.paymentId}::uuid`);
        return 'STALE';
      }
      const message = await this.#recordResult(tx, target, finish, this.o.clock.now());
      await tx.execute(sql`delete from payment_confirm_job where payment_id = ${target.paymentId}::uuid`);
      // Outbox는 트랜잭션의 마지막 문장이다(ADR-0116 결정 3)
      await writeOutbox(tx, this.o.clock, [{ topic: TRADE_PAYMENTS_TOPIC, key: paymentEventKafkaKey(message), payload: this.#codec.encode(message) }]);
      return 'APPLIED';
    });
  }

  /**
   * 답 반영의 공통 몫(payment 행 잠금을 쥔 뒤): 다음 순번으로 수출 사건을 쓰고 원장을 바꾼다. 승인 실행기의 finish와 UNKNOWN 해소의 resolve가 함께 쓴다.
   * @returns trade.payments 값(Outbox는 부른 쪽이 트랜잭션의 마지막 문장으로 쓴다)
   */
  async #recordResult(tx: DbTransaction, target: BuildPaymentEventInput['target'], finish: ConfirmFinish, now: number): Promise<PaymentEventMessage> {
    const seq = await nextSeq(tx, target.paymentId);
    const message = buildPaymentEvent({ target, finish, seq, nowMs: now });
    await tx.execute(sql`
      insert into payment_event (payment_id, seq, event_key, type, exported, occurred_at)
      values (${target.paymentId}::uuid, ${seq}, ${message.eventKey}::uuid, ${message.type}, true, ${new Date(message.occurredAt)}::timestamptz)`);
    const approvedAt = finish.status === 'APPROVED' ? new Date(finish.approvedAtMs) : null;
    const failureCategory = finish.status === 'FAILED' ? finish.failureCategory : null;
    // 결과가 정해졌을 때만 포트원 토큰을 지운다(UNKNOWN은 조회·재확인이 끝날 때까지 남긴다)
    const clearToken = finish.status !== 'UNKNOWN';
    // 입금 대기만 가상계좌 칸을 쓰고 그 밖의 결과는 모두 비운다(입금 확정·실패 때 지운다, BUILD_ORDER HOT-151)
    const awaiting = finish.status === 'AWAITING_DEPOSIT';
    // 입금 오류 통보를 대조하려고 입금 확정(T16)과 되돌림(T21)은 저장한 해시를 지우지 않는다(BUILD_ORDER HOT-152)
    const keepHash = finish.status === 'APPROVED' || (awaiting && finish.reversed === true);
    const deposit = awaiting ? finish.deposit : undefined;
    // UNKNOWN으로 쓰는 전이가 첫 단독 조회 시각을 함께 쓰고, 입금 대기는 입금 기한 + 10분으로 쓰며, 이 둘을 떠나는 전이가 비운다(BUILD_ORDER PRF-182·HOT-151)
    const nextQueryAt = finish.status === 'UNKNOWN' ? new Date(now + UNKNOWN_QUERY_BASE_MS) : awaiting ? new Date(depositNextQueryAtMs(deposit?.dueAtMs, now)) : null;
    const depositDueAt = deposit?.dueAtMs === undefined ? null : new Date(deposit.dueAtMs);
    // 결제 수단 연결값은 승인을 쓸 때만 채운다(둘은 함께 있거나 함께 빈다, CHECK. BUILD_ORDER HOT-145)
    const paymentMethodRef = message.paymentMethodRef ?? null;
    const cardBin = message.cardBin ?? null;
    await tx.execute(sql`
      update payment
      set status = ${finish.status}, status_changed_at = ${new Date(now)}::timestamptz,
          approved_at = ${approvedAt}::timestamptz, failure_category = ${failureCategory},
          payment_method_ref = ${paymentMethodRef}, card_bin = ${cardBin},
          pg_confirm_token = case when ${clearToken}::boolean then null else pg_confirm_token end,
          next_query_at = ${nextQueryAt}::timestamptz,
          deposit_due_at = ${depositDueAt}::timestamptz,
          deposit_notified_at = null,
          virtual_account_no = ${deposit?.accountNoSealed ?? null},
          virtual_account_bank = ${deposit?.bank ?? null},
          deposit_secret_hash = case when ${keepHash}::boolean then coalesce(${deposit?.secretHash ?? null}::bytea, deposit_secret_hash) else ${deposit?.secretHash ?? null}::bytea end,
          cancelled_amount = case when ${finish.status} = 'CANCELED' then amount else cancelled_amount end,
          -- 승인 중 1시간 표시는 결과 모름의 1시간 표시와 따로 센다
          overdue_at = case when ${finish.status} = 'UNKNOWN' then null else overdue_at end,
          query_attempts = case when ${awaiting}::boolean then 0 else query_attempts end
      where id = ${target.paymentId}::uuid`);
    return message;
  }

  async reschedule(job: ConfirmJob, nextAtMs: number, o: { readonly countRetry: boolean; readonly queued?: boolean; readonly clearSent?: boolean }): Promise<boolean> {
    return this.#tx(async (tx) => {
      const r = await tx.execute(sql`
        update payment_confirm_job set next_attempt_at = ${new Date(nextAtMs)}::timestamptz, lease_owner = null, lease_until = null, attempts = attempts + ${o.countRetry ? 1 : 0}::int,
          queued_at = case when ${o.queued === true}::boolean then coalesce(queued_at, ${new Date(this.o.clock.now())}::timestamptz) else queued_at end
        where payment_id = ${job.paymentId}::uuid and ${ownLease(job)}
        returning payment_id`);
      if (r.rows.length === 0) return false;
      // 임대를 확인한 같은 트랜잭션에서 지운다(순번은 max(seq) + 1이라 지운 뒤 다시 쓰면 같은 순번·같은 키가 된다)
      if (o.clearSent === true) await tx.execute(sql`delete from payment_event where payment_id = ${job.paymentId}::uuid and type = ${CONFIRM_SENT_EVENT_TYPE}`);
      return true;
    });
  }

  async dropJob(job: ConfirmJob): Promise<boolean> {
    const r = await this.#tx((tx) => tx.execute(sql`delete from payment_confirm_job where payment_id = ${job.paymentId}::uuid and ${ownLease(job)} returning payment_id`));
    return r.rows.length > 0;
  }

  async release(job: ConfirmJob): Promise<boolean> {
    const r = await this.#tx((tx) =>
      tx.execute(sql`update payment_confirm_job set lease_owner = null, lease_until = null where payment_id = ${job.paymentId}::uuid and ${ownLease(job)} returning payment_id`),
    );
    return r.rows.length > 0;
  }

  async releaseLease(job: ConfirmJob): Promise<boolean> {
    const r = await this.#tx((tx) =>
      tx.execute(
        sql`update payment_confirm_job set lease_until = ${new Date(this.o.clock.now())}::timestamptz where payment_id = ${job.paymentId}::uuid and ${ownLease(job)} returning payment_id`,
      ),
    );
    return r.rows.length > 0;
  }

  async hasDueQueries(pg: PgName): Promise<boolean> {
    const r = await this.o.database.db.execute(sql`
      select exists (select 1 from payment where ${QUERY_DUE_STATUS} and pg = ${pg}${this.#lane} and next_query_at <= ${new Date(this.o.clock.now())}::timestamptz) as due`);
    return (r.rows[0] as { due: boolean }).due;
  }

  async claimDueQueries(pg: PgName, limit: number): Promise<UnknownQueryJob[]> {
    if (!isPositiveInt(limit)) throw new RangeError(`limit은 1 이상의 정수다: ${String(limit)}`);
    const now = this.o.clock.now();
    return this.#tx(async (tx) => {
      // 상태 목록은 부분 인덱스 조건과 맞도록 값 자리가 아니라 문장에 그대로 적는다. RETURNING 차례가 정해지지 않아 고르기와 밀기를 나눈다(고른 차례를 지키고 간격 식은 도메인 하나다)
      const r = await tx.execute(sql`
        select id::text as id, order_id::text as order_id, event_id::text as event_id, order_kind, attempt_no, pg, pg_payment_ref, pg_tx_id, virtual_account_allowed, amount, anomaly_logged_at, amount_mismatch_cancel_at, query_attempts, status, deposit_due_at, deposit_notified_at, entry_opens_at,
               case when status = 'AWAITING_DEPOSIT' then (select max(e.occurred_at) from payment_event e where e.payment_id = payment.id and e.type = ${DEPOSIT_REVERSED_EVENT_TYPE}) end as reversed_at,
               case when status = 'UNKNOWN' then (select e.occurred_at from payment_event e where e.payment_id = payment.id and e.seq = 1) end as accepted_at
        from payment
        where ${QUERY_DUE_STATUS} and pg = ${pg}${this.#lane} and next_query_at <= ${new Date(now)}::timestamptz
        order by next_query_at
        limit ${limit}::int
        for update skip locked`);
      const rows = r.rows as QueryRow[];
      if (rows.length === 0) return [];
      const jobs = rows.map((row): UnknownQueryJob => {
        const queryAttempts = Number(row.query_attempts) + 1;
        return {
          paymentId: row.id,
          orderId: row.order_id,
          eventId: row.event_id,
          orderKind: orderKindOfRow(row.order_kind),
          attemptNo: Number(row.attempt_no),
          pg: row.pg as PgName,
          paymentRef: row.pg_payment_ref,
          ...(row.pg_tx_id ? { txId: row.pg_tx_id } : {}),
          amount: Number(row.amount),
          queryAttempts,
          claimedNextQueryAtMs: now + unknownQueryClaimHoldMs(queryAttempts, row.pg_payment_ref),
          anomalyLogged: row.anomaly_logged_at !== null,
          ...(row.status === 'AWAITING_DEPOSIT'
            ? { deposit: { ...(row.deposit_due_at === null ? {} : { dueAtMs: msOf(row.deposit_due_at) }), ...(row.deposit_notified_at === null ? {} : { notifiedAtMs: msOf(row.deposit_notified_at) }), ...(row.reversed_at === null ? {} : { reversedAtMs: msOf(row.reversed_at) }) } }
            : {}),
          ...(row.status === 'FAILED' ? { lateDepositCheck: true as const } : {}),
          ...(row.status === 'APPROVED' ? { reversalCheck: row.deposit_notified_at === null ? {} : { notifiedAtMs: msOf(row.deposit_notified_at) } } : {}),
          ...(row.entry_opens_at === null ? {} : { entryOpensAtMs: msOf(row.entry_opens_at) }),
          ...(row.virtual_account_allowed === null ? {} : { virtualAccountAllowed: row.virtual_account_allowed }),
          ...(row.accepted_at === null ? {} : { acceptedAtMs: msOf(row.accepted_at) }),
          ...(row.amount_mismatch_cancel_at ? { mismatchCancelled: true as const } : {}),
        };
      });
      const ids = jobs.map((j) => j.paymentId);
      const nextAts = jobs.map((j) => new Date(j.claimedNextQueryAtMs).toISOString());
      await tx.execute(sql`
        update payment p
        set next_query_at = v.next_at, query_attempts = p.query_attempts + 1, query_touched_at = ${new Date(now)}::timestamptz
        from unnest(${sql.param(ids)}::uuid[], ${sql.param(nextAts)}::timestamptz[]) as v(id, next_at)
        where p.id = v.id`);
      return jobs;
    });
  }

  async rescheduleQuery(job: UnknownQueryJob, nextAtMs: number, o?: RescheduleQueryOptions): Promise<boolean> {
    const attempts = o?.resetAttempts ? sql`0` : sql`query_attempts - ${o?.refundAttempt ? 1 : 0}::int`;
    const declined = o?.cardDeclinedAtMs === undefined ? sql`` : sql`, card_declined_at = ${new Date(o.cardDeclinedAtMs)}::timestamptz`;
    const r = await this.#tx((tx) =>
      tx.execute(sql`
        update payment set next_query_at = ${new Date(nextAtMs)}::timestamptz, query_attempts = ${attempts}${declined}
        where id = ${job.paymentId}::uuid and status = ${sourceOf(job)} and next_query_at = ${new Date(job.claimedNextQueryAtMs)}::timestamptz
        returning id`),
    );
    return r.rows.length > 0;
  }

  async markAnomalyLogged(job: UnknownQueryJob): Promise<boolean> {
    const r = await this.#tx((tx) =>
      tx.execute(sql`
        update payment set anomaly_logged_at = ${new Date(this.o.clock.now())}::timestamptz
        where id = ${job.paymentId}::uuid and status = ${sourceOf(job)} and anomaly_logged_at is null
        returning id`),
    );
    return r.rows.length > 0;
  }

  /** 멈춰 있는가(잠그지 않고 읽는다). 결제사를 한 번 더 부르기 전에 거르는 데만 쓰고, 판정은 claimMismatchCancel이 한다 */
  async mismatchCancelStopped(): Promise<boolean> {
    const r = await this.o.database.db.execute(sql`select stopped or changed_at > clock_timestamp() as stopped from payment_auto_cancel_control where kind = 'AMOUNT_MISMATCH'`);
    return (r.rows[0] as { stopped: boolean } | undefined)?.stopped !== false;
  }

  /**
   * 자동 취소를 부르기 전의 표시(PaymentMismatchCancels.claim). 멈춤 행을 먼저 잠가 파드들이 상한을 차례로 센다.
   * 사람이 멈춤을 푼 시각은 DB 시계이므로 표시·지금·창도 모두 DB 시계로 센다. 파드의 시계가 어긋나도 상한이 새지 않는다.
   * 지금은 행을 잠근 뒤에 읽는다(기다리는 동안 앞 파드가 쓴 표시보다 이르지 않게)
   */
  async claimMismatchCancel(job: UnknownQueryJob): Promise<MismatchCancelClaim> {
    return this.#tx(async (tx) => {
      const locked = await tx.execute(sql`select stopped from payment_auto_cancel_control where kind = 'AMOUNT_MISMATCH' for update`);
      if ((locked.rows[0] as { stopped: boolean } | undefined)?.stopped !== false) return { kind: 'STOPPED' };
      const state = (
        await tx.execute(sql`
          select c.changed_at > t.now as future, c.changed_at > t.from_at as just_released,
                 (select count(*)::int from payment where amount_mismatch_cancel_at >= greatest(t.from_at, c.changed_at)) as sent,
                 (select count(*)::int from (
                    select 1 from payment where status = 'APPROVED' and pg = ${job.pg} and approved_at >= t.from_at
                    limit ${MISMATCH_CANCEL_HOURLY_LIMIT * MISMATCH_CANCEL_APPROVALS_PER_CANCEL}::int) a) as approvals
          from payment_auto_cancel_control c,
               (select n as now, n - ${MISMATCH_CANCEL_WINDOW_MS}::int * interval '1 millisecond' as from_at from (select clock_timestamp() as n) x) t
          where c.kind = 'AMOUNT_MISMATCH'`)
      ).rows[0] as { future: boolean; just_released: boolean; sent: number; approvals: number };
      // 바꾼 시각이 앞날이면 그때까지 보낸 것이 하나도 세이지 않는다
      if (state.future) return { kind: 'STOPPED' };
      const eligible = await tx.execute(sql`select 1 from payment where id = ${job.paymentId}::uuid and status = 'UNKNOWN' and amount_mismatch_cancel_at is null for update`);
      if (eligible.rows.length === 0) return { kind: 'SKIPPED' };
      if (Number(state.sent) >= mismatchCancelAllowance(Number(state.approvals), state.just_released)) {
        await tx.execute(sql`update payment_auto_cancel_control set stopped = true, reason = 'LIMIT', changed_at = clock_timestamp(), changed_by = 'system' where kind = 'AMOUNT_MISMATCH'`);
        return { kind: 'LIMIT' };
      }
      // 밀리초로 반올림한 값이 방금 푼 시각보다 이르면 세이지 않으므로 올림한다
      const marked = await tx.execute(sql`
        update payment set amount_mismatch_cancel_at = date_trunc('milliseconds', clock_timestamp()) + interval '1 millisecond'
        where id = ${job.paymentId}::uuid returning amount_mismatch_cancel_at as at`);
      return { kind: 'CLAIMED', atMs: new Date((marked.rows[0] as { at: Date | string }).at).getTime() };
    });
  }

  /** 결제사가 처리하지 않은 취소의 표시를 지운다. 그 표시 그대로이고 아직 결과 모름일 때만이다 */
  async releaseMismatchCancel(job: UnknownQueryJob, atMs: number): Promise<void> {
    await this.#tx((tx) =>
      tx.execute(sql`
        update payment set amount_mismatch_cancel_at = null
        where id = ${job.paymentId}::uuid and status = 'UNKNOWN' and amount_mismatch_cancel_at = ${new Date(atMs)}::timestamptz and mismatch_cancel_alerted_at is null`),
    );
  }

  async markUnconfirmedMismatchCancels(limit: number): Promise<string[]> {
    const r = await this.#tx((tx) =>
      tx.execute(sql`
        with picked as (
          select id from payment
          where amount_mismatch_cancel_at < clock_timestamp() - ${MISMATCH_CANCEL_CONFIRM_MS}::int * interval '1 millisecond' and status = 'UNKNOWN' and mismatch_cancel_alerted_at is null
          order by amount_mismatch_cancel_at
          limit ${limit}::int
          for update skip locked)
        update payment p set mismatch_cancel_alerted_at = clock_timestamp()
        from picked where p.id = picked.id
        returning p.order_id::text as order_id`),
    );
    return (r.rows as { order_id: string }[]).map((row) => row.order_id);
  }

  async finishLateDepositCheck(job: UnknownQueryJob): Promise<boolean> {
    const r = await this.#tx((tx) =>
      tx.execute(sql`
        update payment set next_query_at = null
        where id = ${job.paymentId}::uuid and status = 'FAILED' and next_query_at = ${new Date(job.claimedNextQueryAtMs)}::timestamptz
        returning id`),
    );
    return r.rows.length > 0;
  }

  async markReversalOverdue(job: UnknownQueryJob): Promise<boolean> {
    const r = await this.#tx((tx) =>
      tx.execute(sql`
        update payment set overdue_at = ${new Date(this.o.clock.now())}::timestamptz
        where id = ${job.paymentId}::uuid and status = 'APPROVED' and overdue_at is null
        returning id`),
    );
    return r.rows.length > 0;
  }

  async finishReversalCheck(job: UnknownQueryJob): Promise<boolean> {
    const r = await this.#tx((tx) =>
      tx.execute(sql`
        update payment set next_query_at = null, deposit_notified_at = null
        where id = ${job.paymentId}::uuid and status = 'APPROVED' and next_query_at = ${new Date(job.claimedNextQueryAtMs)}::timestamptz
        returning id`),
    );
    return r.rows.length > 0;
  }

  async reverseDeposit(job: UnknownQueryJob, finish: Extract<ConfirmFinish, { status: 'AWAITING_DEPOSIT' }>): Promise<ResolveUnknownResult> {
    return this.#tx(async (tx) => {
      if ((await lockStatus(tx, job.paymentId)) !== 'APPROVED') return 'STALE';
      const message = await this.#recordResult(tx, job, finish, this.o.clock.now());
      // Outbox는 트랜잭션의 마지막 문장이다(ADR-0116 결정 3)
      await writeOutbox(tx, this.o.clock, [{ topic: TRADE_PAYMENTS_TOPIC, key: paymentEventKafkaKey(message), payload: this.#codec.encode(message) }]);
      return 'APPLIED';
    });
  }

  async closeReversedDeposit(job: UnknownQueryJob, reversed: Extract<ConfirmFinish, { status: 'AWAITING_DEPOSIT' }>, failed: Extract<ConfirmFinish, { status: 'FAILED' }>): Promise<ResolveUnknownResult> {
    return this.#tx(async (tx) => {
      if ((await lockStatus(tx, job.paymentId)) !== 'APPROVED') return 'STALE';
      const now = this.o.clock.now();
      // 주문 쪽 전이가 T21 → T17 차례라 두 사건을 그 차례로 낸다. Outbox는 트랜잭션의 마지막 문장이다(ADR-0116 결정 3)
      const messages = [await this.#recordResult(tx, job, reversed, now), await this.#recordResult(tx, job, failed, now)];
      await writeOutbox(
        tx,
        this.o.clock,
        messages.map((m) => ({ topic: TRADE_PAYMENTS_TOPIC, key: paymentEventKafkaKey(m), payload: this.#codec.encode(m) })),
      );
      return 'APPLIED';
    });
  }

  async readCancelTarget(paymentId: string, budget?: CallBudget): Promise<DepositCancelTarget | undefined> {
    const r = await this.#tx(
      (tx) =>
        tx.execute(sql`
      select id::text as id, order_id::text as order_id, event_id::text as event_id, order_kind, attempt_no, pg, pg_payment_ref, pg_tx_id, amount
      from payment where id = ${paymentId}::uuid`),
      budget,
    );
    const row = r.rows[0] as Omit<QueryRow, 'anomaly_logged_at' | 'query_attempts' | 'status' | 'deposit_due_at' | 'deposit_notified_at' | 'reversed_at' | 'entry_opens_at'> | undefined;
    if (!row) return undefined;
    return { paymentId: row.id, orderId: row.order_id, eventId: row.event_id, orderKind: orderKindOfRow(row.order_kind), attemptNo: Number(row.attempt_no), pg: row.pg as PgName, paymentRef: row.pg_payment_ref, amount: Number(row.amount), ...(row.pg_tx_id ? { txId: row.pg_tx_id } : {}) };
  }

  async readCancelStatus(paymentId: string, budget?: CallBudget): Promise<PaymentLedgerStatus | undefined> {
    const r = await this.#tx((tx) => tx.execute(sql`select status from payment where id = ${paymentId}::uuid`), budget);
    return (r.rows[0] as { status: PaymentLedgerStatus } | undefined)?.status;
  }

  async beginDepositCancel(target: DepositCancelTarget, cancellationId: string, budget?: CallBudget): Promise<DepositCancelBegin> {
    const key = depositCancelEventKey(target.paymentId, cancellationId);
    return this.#tx(async (tx) => {
      const status = await lockStatus(tx, target.paymentId);
      const r = await tx.execute(sql`select 1 from payment_event where payment_id = ${target.paymentId}::uuid and type = ${DEPOSIT_CANCEL_SENT_EVENT_TYPE} and event_key = ${key}::uuid limit 1`);
      const sent = r.rows.length > 0;
      if (status === 'FAILED' && sent) return 'DONE';
      if (status !== 'AWAITING_DEPOSIT') return 'NOT_WAITING';
      if (!sent) {
        const seq = await nextSeq(tx, target.paymentId);
        await tx.execute(sql`
          insert into payment_event (payment_id, seq, event_key, type, exported, occurred_at)
          values (${target.paymentId}::uuid, ${seq}, ${key}::uuid, ${DEPOSIT_CANCEL_SENT_EVENT_TYPE}, false, ${new Date(this.o.clock.now())}::timestamptz)`);
      }
      return 'BEGUN';
    }, budget);
  }

  async finishDepositCancel(target: DepositCancelTarget, budget?: CallBudget): Promise<ResolveUnknownResult> {
    return this.#tx(async (tx) => {
      if ((await lockStatus(tx, target.paymentId)) !== 'AWAITING_DEPOSIT') return 'STALE';
      const message = await this.#recordResult(tx, target, { status: 'FAILED', result: 'DECLINED', failureCategory: 'DEPOSIT_CANCELED' }, this.o.clock.now());
      // Outbox는 트랜잭션의 마지막 문장이다(ADR-0116 결정 3)
      await writeOutbox(tx, this.o.clock, [{ topic: TRADE_PAYMENTS_TOPIC, key: paymentEventKafkaKey(message), payload: this.#codec.encode(message) }]);
      return 'APPLIED';
    }, budget);
  }

  async readConfirmedCancelTarget(paymentId: string, budget?: CallBudget): Promise<ConfirmedCancelTarget | undefined> {
    const r = await this.#tx(
      (tx) =>
        tx.execute(sql`
      select id::text as id, order_id::text as order_id, event_id::text as event_id, order_kind, pg, pg_payment_ref, pg_tx_id, amount, cancelled_amount, status,
             exists (select 1 from payment_event e where e.payment_id = payment.id and e.type = 'AWAITING_DEPOSIT' and e.exported) as virtual_account
      from payment where id = ${paymentId}::uuid`),
      budget,
    );
    const row = r.rows[0] as { id: string; order_id: string; event_id: string | null; order_kind: string; pg: PgName; pg_payment_ref: string; pg_tx_id: string | null; amount: number | string; cancelled_amount: number | string; status: PaymentLedgerStatus; virtual_account: boolean } | undefined;
    if (!row) return undefined;
    return {
      paymentId: row.id,
      orderId: row.order_id,
      eventId: row.event_id,
      orderKind: orderKindOfRow(row.order_kind),
      pg: row.pg,
      paymentRef: row.pg_payment_ref,
      ...(row.pg_tx_id ? { txId: row.pg_tx_id } : {}),
      amount: Number(row.amount),
      cancelledAmount: Number(row.cancelled_amount),
      status: row.status,
      virtualAccount: row.virtual_account === true,
    };
  }

  /**
   * 0021 payment_cancel 행 만들기·찾기(docs/features/payment.md §4.1 '취소 건 기록과 기대 잔액', BAT-415 몫 P, BAT-425 시도 번호).
   * 잠금 차례는 payment 행 → payment_cancel 행이다(finish와 같다). 같은 취소 ID·시도 번호의 겹친 재시도는 payment 행 잠금으로 줄을 서서 한 행만 만든다.
   * 이미 있는 행의 재시도(replay)에도 같은 결제의 다른 진행 중 행이 10분 안이면 BUSY다(한 번에 하나씩, 3시간 뒤 잔액 대조의 전제).
   * 차례: CANCELED → DONE, FAILED → REJECTED(되살리지 않는다, 리뷰 B3), 그다음 금액·BUSY 검사.
   * BAT-425(ADR-0316): attempt가 1 이상이면 같은 취소 ID의 앞 시도 행 가운데 CANCELED가 있을 때 새 행을 만들지 않고 DONE이다.
   * 가상계좌 판정(BUILD_ORDER GAT-090, docs/features/payment.md §6 '가상계좌였는지'): 같은 잠금 안에서 AWAITING_DEPOSIT 사건을 한 번 읽는다.
   * 가상계좌인데 계좌가 없고 이 취소 ID·시도의 행도 없으면 행·표시를 만들지 않고 ACCOUNT_REQUIRED다(남은 금액 검사 뒤)
   */
  async beginConfirmedCancel(
    target: ConfirmedCancelTarget,
    q: { readonly cancellationId: string; readonly amount?: number; readonly reason: string; readonly hasRefundAccount?: boolean; readonly attempt?: number },
    budget?: CallBudget,
  ): Promise<ConfirmedCancelBegin> {
    const attempt = q.attempt ?? 0;
    const idemKey = confirmedCancelIdemKey(q.cancellationId, attempt);
    return this.#tx(async (tx): Promise<ConfirmedCancelBegin> => {
      const ledger = await lockLedger(tx, target.paymentId);
      if (ledger === undefined) return { status: 'NOT_CONFIRMED' };
      const own = await readCancelRow(tx, target.paymentId, idemKey);
      if (own?.status === 'CANCELED') return { status: 'DONE', cancelledAmount: ledger.cancelledAmount };
      // 거절(FAILED)은 그 건의 끝이다. 되살리지 않고 BUSY·금액 검사보다 먼저 첫 답을 다시 준다(리뷰 B3).
      // 계좌 거절로 끝낸 행은 계좌 대기, 그 밖 업무 거절은 거절이다(같은 취소 ID·같은 시도 = 같은 답, RV-03·BAT-425).
      // SUPERSEDED는 더 뒤 시도가 있으면 거절이고, 없으면 다른 환급이 닫은 것이라 계좌를 다시 받아 새 시도를 연다(ADR-0474 결정 4)
      if (own?.status === 'FAILED') {
        if (own.fail_reason === 'REFUND_ACCOUNT_INVALID') return { status: 'ACCOUNT_REQUIRED' };
        if (own.fail_reason === 'SUPERSEDED' && !(await this.#hasLaterAttempt(tx, target.paymentId, q.cancellationId, attempt))) return { status: 'ACCOUNT_REQUIRED' };
        return { status: 'REJECTED' };
      }
      // 앞 시도가 이미 환급을 끝냈으면 새 시도는 만들지 않는다(같은 취소 ID의 새 시도 = CANCELLED, ADR-0316 B4)
      if (attempt > 0 && (await hasCanceledAttempt(tx, target.paymentId, q.cancellationId))) return { status: 'DONE', cancelledAmount: ledger.cancelledAmount };
      if (own !== undefined && q.amount !== undefined && q.amount !== own.amount) return { status: 'AMOUNT_MISMATCH' };
      if (!isConfirmedStatus(ledger.status)) return { status: 'NOT_CONFIRMED' };
      const now = this.o.clock.now();
      const pending = await readOtherPendingCancels(tx, target.paymentId, idemKey);
      // 10분 안의 진행 중 다른 취소가 있으면 금액과 관계없이 결과 모름이 먼저다(599,999ms는 막고 600,000ms는 막지 않는다)
      if (pending.some((p) => now - p.createdAtMs < CONFIRMED_CANCEL_BUSY_WINDOW_MS)) return { status: 'BUSY' };
      const remaining = ledger.amount - ledger.cancelledAmount;
      const room = remaining - pending.reduce((sum, p) => sum + p.amount, 0);
      const virtualAccount = await hasDepositEvent(tx, target.paymentId);
      if (own !== undefined) return { status: 'BEGUN', record: recordOf(own), replay: true, virtualAccount };
      if (remaining <= 0) return { status: 'NO_BALANCE' };
      if (virtualAccount && q.hasRefundAccount !== true) return { status: 'ACCOUNT_REQUIRED' };
      let amount: number;
      if (q.amount === undefined) {
        // 금액을 비운 요청은 남은 전부에서 10분 지난 진행 중 다른 취소의 합을 뺀 값이다(0 이하면 보내지 않는다)
        if (room <= 0) return { status: 'NO_BALANCE' };
        amount = room;
      } else {
        if (q.amount > room) return { status: 'OVER_REMAINING' };
        amount = q.amount;
      }
      // 금액을 생략한 전액 취소는 진행 중인 다른 취소가 없고(10분 지난 것도 포함) 금액이 남은 전부일 때만이다
      const fullCancel = pending.length === 0 && amount === remaining;
      const record: ConfirmedCancelRecord = { idemKey, attempt, amount, reason: q.reason, fullCancel, expectedBalance: remaining, status: 'REQUESTED', createdAtMs: now };
      await tx.execute(sql`
        insert into payment_cancel (id, payment_id, idempotency_key, attempt, amount, reason, full_cancel, expected_balance, status, created_at)
        values (${uuidv7(this.o.clock)}::uuid, ${target.paymentId}::uuid, ${idemKey}, ${attempt}, ${amount}, ${q.reason}, ${fullCancel}, ${remaining}, 'REQUESTED', ${new Date(now)}::timestamptz)`);
      await this.#recordConfirmedCancelSent(tx, target.paymentId, q.cancellationId, now);
      return { status: 'BEGUN', record, replay: false, virtualAccount };
    }, budget);
  }

  /** 이 취소 ID를 결제사에 보내기 시작했다는 안쪽 사건을 한 번만 남긴다 */
  async #recordConfirmedCancelSent(tx: DbTransaction, paymentId: string, cancellationId: string, nowMs: number): Promise<void> {
    const key = confirmedCancelEventKey(paymentId, cancellationId);
    const sent = await tx.execute(sql`select 1 from payment_event where payment_id = ${paymentId}::uuid and type = ${CONFIRMED_CANCEL_SENT_EVENT_TYPE} and event_key = ${key}::uuid limit 1`);
    if (sent.rows.length > 0) return;
    const seq = await nextSeq(tx, paymentId);
    await tx.execute(sql`
          insert into payment_event (payment_id, seq, event_key, type, exported, occurred_at)
          values (${paymentId}::uuid, ${seq}, ${key}::uuid, ${CONFIRMED_CANCEL_SENT_EVENT_TYPE}, false, ${new Date(nowMs)}::timestamptz)`);
  }

  /** 같은 취소 ID의 더 뒤 시도 행이 있는가 */
  async #hasLaterAttempt(tx: DbTransaction, paymentId: string, cancellationId: string, attempt: number): Promise<boolean> {
    const keys = attemptKeysOf(cancellationId).slice(attempt + 1);
    if (keys.length === 0) return false;
    const r = await tx.execute(sql`select 1 from payment_cancel where payment_id = ${paymentId}::uuid and idempotency_key = any(${sql.param(keys)}::text[]) limit 1`);
    return r.rows.length > 0;
  }

  /**
   * 결제사 성공 반영: 그 행이 CANCELED가 아닐 때 한 번만 cancelled_amount에 행의 금액을 더하고 행을 CANCELED로 바꾼다(같은 트랜잭션, payment 행 잠금 먼저).
   * 다른 환급이 닫은 행(FAILED(SUPERSEDED))이면 쓰지 않고 STALE이다: 값이 같은 다른 환급이 이 전송을 이미 자기 것으로 적었을 수 있다(ADR-0474 결정 10)
   */
  async finishConfirmedCancel(target: ConfirmedCancelTarget, cancellationId: string, budget?: CallBudget, attempt = 0): Promise<ConfirmedCancelFinish> {
    const idemKey = confirmedCancelIdemKey(cancellationId, attempt);
    return this.#tx(async (tx): Promise<ConfirmedCancelFinish> => {
      const ledger = await lockLedger(tx, target.paymentId);
      if (ledger === undefined) return { status: 'STALE', cancelledAmount: target.cancelledAmount };
      const own = await readCancelRow(tx, target.paymentId, idemKey, true);
      if (own === undefined) return { status: 'STALE', cancelledAmount: ledger.cancelledAmount };
      // 겹친 재시도가 먼저 반영했다: 다시 더하지 않는다
      if (own.status === 'CANCELED') return { status: 'APPLIED', cancelledAmount: ledger.cancelledAmount };
      if (own.status === 'FAILED' && own.fail_reason === 'SUPERSEDED') return { status: 'STALE', cancelledAmount: ledger.cancelledAmount };
      const applied = await this.#applyCancelRows(tx, target.paymentId, ledger, [toApply(own)]);
      if (applied === undefined) return { status: 'STALE', cancelledAmount: ledger.cancelledAmount };
      return { status: 'APPLIED', cancelledAmount: applied.cancelledAmount, applied: { remaining: ledger.amount - applied.cancelledAmount, hasClosed: applied.hasClosed } };
    }, budget);
  }

  /**
   * 3시간 지난 재시도·앞 시도의 조회 결과를 결제 행 잠금 안에서 가른다(리뷰 B1, docs/features/payment.md §4.1 '잔액으로 가르는 조건').
   * 차례: 행이 진행 중인지(CANCELED면 이미 반영, 그 밖은 가르지 않음) → canSettleByBalance(지금 원장 잔액 = 기대 잔액, 다른 진행 중 행 0) → settleByBalance.
   * APPLIED면 같은 트랜잭션에서 finishConfirmedCancel처럼 반영한다. 검사와 반영 사이에 다른 반영이 끼지 못한다(같은 잠금).
   */
  async settleConfirmedCancelByQuery(
    target: ConfirmedCancelTarget,
    cancellationId: string,
    balanceAmount: number,
    budget?: CallBudget,
    attempt = 0,
    matchClosed = false,
  ): Promise<ConfirmedCancelSettle> {
    return this.#settleByKey(target, confirmedCancelIdemKey(cancellationId, attempt), balanceAmount, matchClosed, budget);
  }

  /** 앞 시도 행(완성된 멱등키)의 조회 결과를 가른다(BAT-425, ADR-0316) */
  async settlePriorConfirmedCancel(
    target: ConfirmedCancelTarget,
    idemKey: string,
    balanceAmount: number,
    budget?: CallBudget,
    matchClosed = false,
  ): Promise<ConfirmedCancelSettle> {
    return this.#settleByKey(target, idemKey, balanceAmount, matchClosed, budget);
  }

  async #settleByKey(target: ConfirmedCancelTarget, idemKey: string, balanceAmount: number, matchClosed: boolean, budget: CallBudget | undefined): Promise<ConfirmedCancelSettle> {
    return this.#tx(async (tx): Promise<ConfirmedCancelSettle> => {
      const ledger = await lockLedger(tx, target.paymentId);
      if (ledger === undefined) return { status: 'UNDECIDABLE' };
      const own = await readCancelRow(tx, target.paymentId, idemKey, true);
      if (own === undefined) return { status: 'UNDECIDABLE' };
      if (own.status === 'CANCELED') return { status: 'APPLIED', cancelledAmount: ledger.cancelledAmount, added: 0 };
      if ((own.status !== 'REQUESTED' && own.status !== 'CANCEL_PENDING') || !isConfirmedStatus(ledger.status)) return { status: 'UNDECIDABLE' };
      const otherInFlight = await inFlightCancels(tx, target.paymentId, idemKey);
      const record = recordOf(own);
      if (!canSettleByBalance({ ledgerRemaining: ledger.amount - ledger.cancelledAmount, expectedBalance: record.expectedBalance, otherInFlight })) return { status: 'UNDECIDABLE' };
      const settled = settleByBalance(record, balanceAmount);
      if (settled === 'NOT_APPLIED') return { status: 'RESEND' };
      const rows = [toApply(own)];
      if (settled === 'UNKNOWN') {
        // 이 행 하나로 설명되지 않는 잔액: 닫은 시도가 늦게 나가 섞였는지 본다. 같은 환급의 닫은 시도는 빼야 두 번 나간 것을 정상으로 적지 않는다(ADR-0474 결정 10)
        if (!matchClosed) return { status: 'UNDECIDABLE' };
        const { closed, finished } = await closedAndFinishedCancels(tx, target.paymentId);
        if (closed.length === 0) return { status: 'UNDECIDABLE' };
        const late = pickLateProcessed(closed, finished, record.expectedBalance - balanceAmount - record.amount, { except: cancellationIdOf(toApply(own)) });
        // 만든 지 10분 안이면 아직 처리 중일 수 있어 알리지 않는다
        if (late === undefined) return { status: 'UNDECIDABLE', mismatch: this.o.clock.now() - record.createdAtMs >= CONFIRMED_CANCEL_BUSY_WINDOW_MS };
        rows.push(late);
      }
      const applied = await this.#applyCancelRows(tx, target.paymentId, ledger, rows);
      if (applied === undefined) return { status: 'UNDECIDABLE' };
      return { status: 'APPLIED', cancelledAmount: applied.cancelledAmount, added: applied.cancelledAmount - ledger.cancelledAmount };
    }, budget);
  }

  async readFinishedRefund(paymentId: string, cancellationId: string, budget?: CallBudget): Promise<{ readonly cancelledAmount: number } | undefined> {
    const r = await this.#tx(
      (tx) =>
        tx.execute(sql`
        select cancelled_amount from payment
        where id = ${paymentId}::uuid
          and exists (select 1 from payment_cancel c where c.payment_id = payment.id and c.status = 'CANCELED' and c.idempotency_key = any(${sql.param(attemptKeysOf(cancellationId))}::text[]))`),
      budget,
    );
    const row = r.rows[0] as { cancelled_amount: number | string } | undefined;
    return row === undefined ? undefined : { cancelledAmount: Number(row.cancelled_amount) };
  }

  /** 이 결제에 닫은 시도가 있고, 이 취소 ID의 환급은 아직 끝나지 않았는가(ADR-0474 결정 10) */
  async needsClosedCancelReconcile(paymentId: string, cancellationId: string, budget?: CallBudget): Promise<boolean> {
    const r = await this.#tx(
      (tx) =>
        tx.execute(sql`
        select exists (select 1 from payment_cancel where payment_id = ${paymentId}::uuid and status = 'FAILED' and fail_reason = 'SUPERSEDED')
           and not exists (select 1 from payment_cancel where payment_id = ${paymentId}::uuid and status = 'CANCELED' and idempotency_key = any(${sql.param(attemptKeysOf(cancellationId))}::text[])) as needed`),
      budget,
    );
    return (r.rows[0] as { needed: boolean }).needed;
  }

  /**
   * 닫은 시도가 있는 결제의 결제사 잔액을 원장과 맞춘다(ADR-0474 결정 10, docs/features/payment.md §4.1 '닫은 시도가 늦게 처리됐을 때').
   * 차례: 보내려는 시도의 행이 이미 있으면 beginConfirmedCancel에 맡긴다 → 조회하는 사이 다른 취소가 움직였으면 견주지 않는다 → 모자란 금액을 닫은 시도 하나로 설명한다
   */
  async reconcileClosedCancels(
    target: ConfirmedCancelTarget,
    q: { readonly cancellationId: string; readonly idemKey: string; readonly balanceAmount: number; readonly cancelledAmount: number },
    budget?: CallBudget,
  ): Promise<ClosedCancelReconcile> {
    return this.#tx(async (tx): Promise<ClosedCancelReconcile> => {
      const ledger = await lockLedger(tx, target.paymentId);
      if (ledger === undefined) return { status: 'CHANGED' };
      if ((await readCancelRow(tx, target.paymentId, q.idemKey)) !== undefined) return { status: 'MATCHED' };
      if (ledger.cancelledAmount !== q.cancelledAmount || (await inFlightCancels(tx, target.paymentId, q.idemKey)) > 0) return { status: 'CHANGED' };
      const short = ledger.amount - ledger.cancelledAmount - q.balanceAmount;
      if (short === 0) return { status: 'MATCHED' };
      const { closed, finished } = await closedAndFinishedCancels(tx, target.paymentId);
      const late = pickLateProcessed(closed, finished, short, { prefer: q.cancellationId });
      const applied = late === undefined ? undefined : await this.#applyCancelRows(tx, target.paymentId, ledger, [late]);
      if (late === undefined || applied === undefined) return { status: 'MISMATCH' };
      return { status: 'SETTLED', sameRefund: isSameRefund(q.cancellationId, late), cancelledAmount: applied.cancelledAmount };
    }, budget);
  }

  /** 새 계좌 시도 전에 볼 그 결제의 진행 중 행(BAT-425, ADR-0316). 새 키는 뺀다 */
  async findCancelStatus(paymentId: string, idemKey: string, budget?: CallBudget): Promise<PaymentCancelStatus | undefined> {
    const r = await this.#tx(
      (tx) => tx.execute(sql`select status from payment_cancel where payment_id = ${paymentId}::uuid and idempotency_key = ${idemKey}`),
      budget,
    );
    return (r.rows[0] as { status: PaymentCancelStatus } | undefined)?.status;
  }

  async listInProgressCancels(paymentId: string, excludeIdemKey: string, budget?: CallBudget): Promise<readonly ConfirmedCancelInProgress[]> {
    const r = await this.#tx(
      (tx) =>
        tx.execute(sql`
        select idempotency_key, attempt, amount, expected_balance, status, created_at from payment_cancel
        where payment_id = ${paymentId}::uuid and status in ('REQUESTED', 'CANCEL_PENDING') and idempotency_key <> ${excludeIdemKey}
        order by created_at`),
      budget,
    );
    return (r.rows as { idempotency_key: string; attempt: number | string; amount: number | string; expected_balance: number | string; status: 'REQUESTED' | 'CANCEL_PENDING'; created_at: Date | string }[]).map((row) => ({
      idemKey: row.idempotency_key,
      attempt: Number(row.attempt),
      amount: Number(row.amount),
      expectedBalance: Number(row.expected_balance),
      status: row.status,
      createdAtMs: new Date(row.created_at).getTime(),
    }));
  }

  /** 앞 행의 반영으로 이 새 시도가 끝났음을 CANCELED 행으로 남긴다(원장은 더하지 않는다). 같은 시도의 재시도가 다시 보내지 않게 한다 */
  async satisfyWithPriorCancel(
    target: ConfirmedCancelTarget,
    q: { readonly cancellationId: string; readonly attempt?: number; readonly amount?: number; readonly reason: string },
    prior: ConfirmedCancelInProgress,
    budget?: CallBudget,
  ): Promise<{ readonly cancelledAmount: number } | undefined> {
    const attempt = q.attempt ?? 0;
    const idemKey = confirmedCancelIdemKey(q.cancellationId, attempt);
    return this.#tx(async (tx): Promise<{ readonly cancelledAmount: number } | undefined> => {
      const ledger = await lockLedger(tx, target.paymentId);
      if (ledger === undefined) return undefined;
      const own = await readCancelRow(tx, target.paymentId, idemKey);
      if (own !== undefined) return own.status === 'CANCELED' ? { cancelledAmount: ledger.cancelledAmount } : undefined;
      const amount = q.amount ?? prior.amount;
      const expectedBalance = Math.max(prior.expectedBalance, amount);
      const now = new Date(this.o.clock.now());
      const r = await tx.execute(sql`
        insert into payment_cancel (id, payment_id, idempotency_key, attempt, amount, reason, full_cancel, expected_balance, status, created_at, canceled_at)
        values (${uuidv7(this.o.clock)}::uuid, ${target.paymentId}::uuid, ${idemKey}, ${attempt}, ${amount}, ${q.reason}, false, ${expectedBalance}, 'CANCELED', ${now}::timestamptz, ${now}::timestamptz)
        on conflict (payment_id, idempotency_key) do nothing`);
      if ((r.rowCount ?? 0) === 0) {
        const raced = await readCancelRow(tx, target.paymentId, idemKey);
        return raced?.status === 'CANCELED' ? { cancelledAmount: ledger.cancelledAmount } : undefined;
      }
      return { cancelledAmount: ledger.cancelledAmount };
    }, budget);
  }

  /** 앞 시도를 FAILED(SUPERSEDED)로 조건부로 닫는다. REQUESTED만 닫고 CANCEL_PENDING은 그대로 둔다(BAT-425, ADR-0316). 0행이면 false */
  async closeSupersededCancel(paymentId: string, idemKey: string, budget?: CallBudget): Promise<boolean> {
    const r = await this.#tx(
      (tx) =>
        tx.execute(sql`
        update payment_cancel set status = 'FAILED', fail_reason = 'SUPERSEDED'
        where payment_id = ${paymentId}::uuid and idempotency_key = ${idemKey} and status = 'REQUESTED'`),
      budget,
    );
    return (r.rowCount ?? 0) > 0;
  }

  /**
   * 잠금 안에서 그 취소 건들의 금액을 한 번 더하고 행을 CANCELED로 바꾼다. 원장이 일반 취소 상태가 아니거나 결제 금액을 넘으면 아무것도 쓰지 않고 undefined.
   * 실패 까닭도 비운다(0024 CHECK). 닫힌 행(SUPERSEDED)을 넘겨도 되는 것은 잔액으로 맞출 때뿐이다(ADR-0474 결정 10)
   */
  async #applyCancelRows(
    tx: DbTransaction,
    paymentId: string,
    ledger: { status: PaymentLedgerStatus; amount: number; cancelledAmount: number },
    rows: readonly CancelToApply[],
  ): Promise<{ cancelledAmount: number; hasClosed: boolean } | undefined> {
    const total = rows.reduce((sum, row) => sum + row.amount, 0);
    if (!isConfirmedStatus(ledger.status) || ledger.cancelledAmount + total > ledger.amount) return undefined;
    const now = new Date(this.o.clock.now());
    const r = await tx.execute(sql`
      update payment
      set cancelled_amount = cancelled_amount + ${total},
          status = case when cancelled_amount + ${total} >= amount then 'CANCELED' else 'PARTIAL_CANCELED' end,
          status_changed_at = ${now}::timestamptz
      where id = ${paymentId}::uuid and status in ('APPROVED', 'PARTIAL_CANCELED')
      returning cancelled_amount, exists (select 1 from payment_cancel c where c.payment_id = payment.id and c.status = 'FAILED' and c.fail_reason = 'SUPERSEDED') as has_closed`);
    const row = r.rows[0] as { cancelled_amount: number | string; has_closed: boolean } | undefined;
    if (!row) return undefined;
    await tx.execute(sql`update payment_cancel set status = 'CANCELED', fail_reason = null, canceled_at = ${now}::timestamptz where id = any(${sql.param(rows.map((x) => x.id))}::uuid[])`);
    return { cancelledAmount: Number(row.cancelled_amount), hasClosed: row.has_closed };
  }

  /**
   * 결제사 비동기 처리·업무 거절을 그 행에 남긴다. 원장은 그대로다.
   * 끝난(CANCELED) 행과 다른 환급이 닫은(FAILED(SUPERSEDED)) 행은 바꾸지 않고 그 상태를 돌려준다: 겹친 재시도나 조회가 먼저 반영했거나, 닫힌 행을 되살리면 다른 환급과 겹친다(ADR-0474 결정 10)
   */
  async markConfirmedCancel(target: ConfirmedCancelTarget, cancellationId: string, status: 'CANCEL_PENDING' | 'FAILED', budget?: CallBudget, failReason?: 'REFUND_ACCOUNT_INVALID' | 'SUPERSEDED', attempt = 0): Promise<ConfirmedCancelKept | void> {
    const idemKey = confirmedCancelIdemKey(cancellationId, attempt);
    // 까닭은 FAILED에만 싣는다(0023·0024 CHECK)
    const reason = status === 'FAILED' ? (failReason ?? null) : null;
    return this.#tx(async (tx): Promise<ConfirmedCancelKept | void> => {
      const ledger = await lockLedger(tx, target.paymentId);
      const own = await readCancelRow(tx, target.paymentId, idemKey, true);
      if (own === undefined) return;
      if (own.status === 'CANCELED') return { kept: 'CANCELED', cancelledAmount: ledger?.cancelledAmount ?? target.cancelledAmount };
      if (own.status === 'FAILED' && own.fail_reason === 'SUPERSEDED') return { kept: 'SUPERSEDED' };
      await tx.execute(sql`update payment_cancel set status = ${status}, fail_reason = ${reason} where id = ${own.id}::uuid`);
    }, budget);
  }

  async markOverdueBatch(limit: number): Promise<string[]> {
    return this.#markOverdue(limit, sql`'UNKNOWN'`);
  }

  async markStuckApprovals(limit: number): Promise<string[]> {
    return this.#markOverdue(limit, sql`'ACCEPTED'`);
  }

  async #markOverdue(limit: number, status: SQL): Promise<string[]> {
    if (!isPositiveInt(limit)) throw new RangeError(`limit은 1 이상의 정수다: ${String(limit)}`);
    const now = this.o.clock.now();
    const r = await this.#tx((tx) =>
      // 상태는 부분 인덱스 조건과 맞도록 값 자리가 아니라 문장에 그대로 적는다. 잠긴 행을 건너뛰고 overdue_at IS NULL을 보므로 두 파드가 겹쳐도 행마다 한 번이다
      tx.execute(sql`
        with picked as (
          select id from payment
          where status = ${status} and status_changed_at < ${new Date(now - UNKNOWN_OVERDUE_MS)}::timestamptz and overdue_at is null
          order by status_changed_at
          limit ${limit}::int
          for update skip locked)
        update payment p set overdue_at = ${new Date(now)}::timestamptz
        from picked
        where p.id = picked.id
        returning p.order_id::text as order_id`),
    );
    return (r.rows as { order_id: string }[]).map((row) => row.order_id);
  }

  async resolve(job: UnknownQueryJob, finish: ResolvedFinish): Promise<ResolveUnknownResult> {
    return this.#tx(async (tx) => {
      const locked = await lockForResolve(tx, job.paymentId);
      if (locked?.status !== sourceOf(job)) return 'STALE';
      // 잡은 뒤에 다른 파드가 자동 취소를 보냈을 수 있다. 보낸 결제는 전액 취소로만 닫는다(옛 조회 답의 승인을 쓰면 환불된 결제로 발권한다, ADR-0565)
      if (locked.cancelSent && finish.status !== 'CANCELED') return 'STALE';
      const now = this.o.clock.now();
      const message = await this.#recordResult(tx, job, finish, now);
      if (job.deposit !== undefined) {
        // 입금 대기의 끝(T16·T17)은 UNKNOWN 해소가 아니라 해소 기록을 내지 않는다. Outbox는 트랜잭션의 마지막 문장이다(ADR-0116 결정 3)
        await writeOutbox(tx, this.o.clock, [{ topic: TRADE_PAYMENTS_TOPIC, key: paymentEventKafkaKey(message), payload: this.#codec.encode(message) }]);
        return 'APPLIED';
      }
      // 결과 사건 뒤의 순번으로 해소 기록을 남긴다(ADR-0073. 결과 당기기와 주문 쪽 처리기는 RESOLVED를 결과로 보지 않는다)
      const resolved = buildResolvedEvent(job.paymentId, message, message.eventSeq + 1, now);
      await tx.execute(sql`
        insert into payment_event (payment_id, seq, event_key, type, exported, occurred_at)
        values (${job.paymentId}::uuid, ${resolved.eventSeq}, ${resolved.eventKey}::uuid, ${RESOLVED_EVENT_TYPE}, true, ${new Date(now)}::timestamptz)`);
      // Outbox는 트랜잭션의 마지막 문장이다(ADR-0116 결정 3)
      await writeOutbox(
        tx,
        this.o.clock,
        [message, resolved].map((m) => ({ topic: TRADE_PAYMENTS_TOPIC, key: paymentEventKafkaKey(m), payload: this.#codec.encode(m) })),
      );
      return 'APPLIED';
    });
  }

  /** 트랜잭션 하나(READ COMMITTED, 문장 시간 한도 5초 [가정]. budget을 주면 그 남은 시간을 넘지 않는다) */
  #tx<T>(fn: (tx: DbTransaction) => Promise<T>, budget?: CallBudget): Promise<T> {
    if (budget === undefined) return this.o.database.transaction(fn, TX);
    return this.o.database.transaction(fn, { ...TX, statementTimeoutMs: Math.max(1, Math.min(TX.statementTimeoutMs, Math.floor(budget.remainingMs))) });
  }
}

type CorrectionRowDb = {
  approval_id: string;
  domain: string;
  target_id: string;
  order_id: string;
  payment_id: string;
  cancellation_id: string;
  attempt: number | string;
  amount: number | string;
  pg: string;
  result: unknown;
  created_at: Date | string;
  corrected_at: Date | string;
};

function correctionOfRow(row: CorrectionRowDb): PaymentToolCorrection {
  const result = typeof row.result === 'object' && row.result !== null && !Array.isArray(row.result) ? (row.result as Record<string, unknown>) : {};
  return {
    approvalId: row.approval_id,
    domain: PAYMENT_TOOL_DOMAINS.find((d) => d === row.domain) ?? 'TICKET',
    targetId: row.target_id,
    orderId: row.order_id,
    paymentId: row.payment_id,
    cancellationId: row.cancellation_id,
    attempt: Number(row.attempt),
    amount: Number(row.amount),
    pg: row.pg as PgName,
    result,
    createdAtMs: new Date(row.created_at).getTime(),
    correctedAtMs: new Date(row.corrected_at).getTime(),
  };
}

async function readCorrectionByApproval(tx: DbTransaction, approvalId: string): Promise<PaymentToolCorrection | undefined> {
  const r = await tx.execute(sql`
    select approval_id::text as approval_id, domain, target_id::text as target_id, order_id::text as order_id, payment_id::text as payment_id,
           cancellation_id, attempt, amount, pg, result, created_at, corrected_at
    from payment_ops_correction where approval_id = ${approvalId}::uuid`);
  const row = r.rows[0] as CorrectionRowDb | undefined;
  return row === undefined ? undefined : correctionOfRow(row);
}

async function readCorrectionByAttempt(tx: DbTransaction, paymentId: string, cancellationId: string, attempt: number): Promise<PaymentToolCorrection | undefined> {
  const r = await tx.execute(sql`
    select approval_id::text as approval_id, domain, target_id::text as target_id, order_id::text as order_id, payment_id::text as payment_id,
           cancellation_id, attempt, amount, pg, result, created_at, corrected_at
    from payment_ops_correction
    where payment_id = ${paymentId}::uuid and cancellation_id = ${cancellationId} and attempt = ${attempt}`);
  const row = r.rows[0] as CorrectionRowDb | undefined;
  return row === undefined ? undefined : correctionOfRow(row);
}

/**
 * 운영 결제 도구의 payment DB 저장소(ADR-0477 결정 4, FEAT-payment-ops-tools-2026-12-18).
 * 읽기는 일반 풀의 짧은 트랜잭션으로 하고, 원장 보정은 payment 행 FOR UPDATE → payment_cancel 행 FOR UPDATE → 조건 재확인 →
 * payment_ops_correction 넣기 → payment_cancel CANCELED → payment.cancelled_amount 누적 순서의 한 트랜잭션이다.
 * 새 payment_event·Outbox를 만들지 않는다(이미 결제사에서 성공한 취소를 원장에 적는 일이다)
 */
export class DrizzlePaymentToolsStore implements PaymentToolStore {
  constructor(private readonly o: { readonly database: Database }) {}

  async readPayment(q: { readonly orderId?: string; readonly paymentId?: string }): Promise<PaymentToolPayment | undefined> {
    const r = await this.o.database.transaction(async (tx) => {
      const where = q.paymentId !== undefined ? sql`p.id = ${q.paymentId}::uuid` : sql`p.order_id = ${q.orderId}::uuid`;
      return tx.execute(sql`
        select p.id::text as payment_id, p.order_id::text as order_id, p.pg, p.pg_payment_ref, p.amount, p.cancelled_amount, p.status,
               exists (select 1 from payment_event e where e.payment_id = p.id and e.type = 'AWAITING_DEPOSIT' and e.exported) as deposit_event
        from payment p where ${where}`);
    });
    const row = r.rows[0] as
      | { payment_id: string; order_id: string; pg: string; pg_payment_ref: string; amount: number | string; cancelled_amount: number | string; status: string; deposit_event: boolean }
      | undefined;
    if (row === undefined) return undefined;
    const status = row.status as PaymentLedgerStatus;
    return {
      paymentId: row.payment_id,
      orderId: row.order_id,
      pg: row.pg as PgName,
      paymentRef: row.pg_payment_ref,
      amount: Number(row.amount),
      cancelledAmount: Number(row.cancelled_amount),
      status,
      virtualAccountPaid: row.deposit_event === true && (status === 'APPROVED' || status === 'PARTIAL_CANCELED' || status === 'CANCELED'),
    };
  }

  async listCancelRows(paymentId: string): Promise<readonly PaymentToolCancelRow[]> {
    const r = await this.o.database.transaction((tx) =>
      tx.execute(sql`
        select id::text as id, payment_id::text as payment_id, idempotency_key, attempt, amount, status, expected_balance, fail_reason, reason, full_cancel, created_at, canceled_at
        from payment_cancel where payment_id = ${paymentId}::uuid order by created_at, id`),
    );
    return (
      r.rows as {
        id: string;
        payment_id: string;
        idempotency_key: string;
        attempt: number | string;
        amount: number | string;
        status: string;
        expected_balance: number | string;
        fail_reason: string | null;
        reason: string;
        full_cancel: boolean;
        created_at: Date | string;
        canceled_at: Date | string | null;
      }[]
    ).map((row) => {
      const attempt = Number(row.attempt);
      return {
        id: row.id,
        paymentId: row.payment_id,
        idemKey: row.idempotency_key,
        cancellationId: cancellationIdOfIdemKey(row.idempotency_key, attempt),
        attempt,
        amount: Number(row.amount),
        status: row.status as PaymentToolCancelRow['status'],
        expectedBalance: Number(row.expected_balance),
        failReason: row.fail_reason,
        reason: row.reason,
        fullCancel: row.full_cancel === true,
        createdAtMs: new Date(row.created_at).getTime(),
        canceledAtMs: row.canceled_at === null ? null : new Date(row.canceled_at).getTime(),
      };
    });
  }

  async findCorrection(approvalId: string): Promise<PaymentToolCorrection | undefined> {
    return this.o.database.transaction((tx) => readCorrectionByApproval(tx, approvalId));
  }

  async findCorrectionByAttempt(paymentId: string, cancellationId: string, attempt: number): Promise<PaymentToolCorrection | undefined> {
    return this.o.database.transaction((tx) => readCorrectionByAttempt(tx, paymentId, cancellationId, attempt));
  }

  async recordCorrection(input: PaymentToolCorrectionRecordInput): Promise<PaymentToolCorrectionRecordResult> {
    return this.o.database.transaction(async (tx): Promise<PaymentToolCorrectionRecordResult> => {
      const ledger = await lockLedger(tx, input.paymentId);
      if (ledger === undefined) return { status: 'PRECONDITION_FAILED' };
      // 같은 승인 ID·같은 취소 시도의 겹침은 원장 조건보다 먼저 보고한다(이미 반영된 뒤의 재호출도 저장 결과로 답한다)
      const existingApproval = await readCorrectionByApproval(tx, input.approvalId);
      if (existingApproval !== undefined) return { status: 'APPROVAL_CONFLICT', correction: existingApproval };
      const existingAttempt = await readCorrectionByAttempt(tx, input.paymentId, input.cancellationId, input.attempt);
      if (existingAttempt !== undefined) return { status: 'ATTEMPT_CONFLICT' };

      const idemKey = confirmedCancelIdemKey(input.cancellationId, input.attempt);
      const own = await readCancelRow(tx, input.paymentId, idemKey, true);
      if (own === undefined) return { status: 'PRECONDITION_FAILED' };
      if (!isConfirmedStatus(ledger.status)) return { status: 'PRECONDITION_FAILED' };
      if (own.status === 'CANCELED') return { status: 'PRECONDITION_FAILED' };
      if (own.amount !== input.amount) return { status: 'PRECONDITION_FAILED' };
      const chainFinished = await tx.execute(sql`
        select 1 from payment_cancel
        where payment_id = ${input.paymentId}::uuid and idempotency_key = any(${sql.param(attemptKeysOf(input.cancellationId))}::text[]) and status = 'CANCELED'
        limit 1`);
      if (chainFinished.rows.length > 0) return { status: 'PRECONDITION_FAILED' };
      if ((await inFlightCancels(tx, input.paymentId, idemKey)) > 0) return { status: 'PRECONDITION_FAILED' };
      if (ledger.cancelledAmount + own.amount > ledger.amount) return { status: 'PRECONDITION_FAILED' };
      if (ledger.cancelledAmount + own.amount > input.pgCanceledTotal) return { status: 'PRECONDITION_FAILED' };
      if (ledger.cancelledAmount >= input.pgCanceledTotal) return { status: 'PRECONDITION_FAILED' };

      const now = new Date(input.nowMs);
      const newCancelledAmount = ledger.cancelledAmount + own.amount;
      const newStatus: PaymentLedgerStatus = newCancelledAmount >= ledger.amount ? 'CANCELED' : 'PARTIAL_CANCELED';
      const result: Record<string, unknown> = {
        outcome: 'RECORDED',
        approvalId: input.approvalId,
        paymentId: input.paymentId,
        orderId: input.orderId,
        cancellationId: input.cancellationId,
        attempt: input.attempt,
        targetId: input.targetId,
        amount: input.amount,
        paymentStatus: newStatus,
        cancelledAmount: newCancelledAmount,
        rowStatus: 'CANCELED',
        recordedAt: now.toISOString(),
      };
      const inserted = await tx
        .insert(paymentOpsCorrection)
        .values({
          approvalId: input.approvalId,
          domain: input.domain,
          targetId: input.targetId,
          orderId: input.orderId,
          paymentId: input.paymentId,
          cancellationId: input.cancellationId,
          attempt: input.attempt,
          amount: input.amount,
          pg: input.pg,
          result,
          createdAt: now,
          correctedAt: now,
        })
        .onConflictDoNothing()
        .returning({ approvalId: paymentOpsCorrection.approvalId });
      if (inserted.length === 0) {
        const racedApproval = await readCorrectionByApproval(tx, input.approvalId);
        if (racedApproval !== undefined) return { status: 'APPROVAL_CONFLICT', correction: racedApproval };
        const racedAttempt = await readCorrectionByAttempt(tx, input.paymentId, input.cancellationId, input.attempt);
        return racedAttempt === undefined ? { status: 'PRECONDITION_FAILED' } : { status: 'ATTEMPT_CONFLICT' };
      }
      await tx.execute(sql`update payment_cancel set status = 'CANCELED', fail_reason = null, canceled_at = ${now}::timestamptz where id = ${own.id}::uuid`);
      const updated = await tx.execute(sql`
        update payment
        set cancelled_amount = cancelled_amount + ${own.amount},
            status = case when cancelled_amount + ${own.amount} >= amount then 'CANCELED' else 'PARTIAL_CANCELED' end,
            status_changed_at = ${now}::timestamptz
        where id = ${input.paymentId}::uuid and status in ('APPROVED', 'PARTIAL_CANCELED')
        returning cancelled_amount`);
      if (updated.rows.length === 0) throw new Error('원장 보정 조건이 바뀌었다');
      return {
        status: 'RECORDED',
        correction: {
          approvalId: input.approvalId,
          domain: input.domain,
          targetId: input.targetId,
          orderId: input.orderId,
          paymentId: input.paymentId,
          cancellationId: input.cancellationId,
          attempt: input.attempt,
          amount: input.amount,
          pg: input.pg,
          result,
          createdAtMs: input.nowMs,
          correctedAtMs: input.nowMs,
        },
      };
    });
  }
}
