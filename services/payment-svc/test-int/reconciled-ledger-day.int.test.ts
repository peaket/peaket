// 대사 완료 원장의 payment DB 쪽(R-T16 ⑭, F-07-16 G-1, ADR-0434 결정 4·5).
// 실제 PostgreSQL 18에 payment·payment_cancel·reconciliation_run을 넣고, KST 하루 경계·MERCH 제외·
// DEPOSIT_CANCELED 제외·환급은 canceled_at 날짜로 세는지 본다.
import { randomUUID } from 'node:crypto';
import { createDatabase, type Database } from '@peaket/platform';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migratePayment } from '../scripts/migrate.mjs';
import { DrizzleReconciledLedger } from '../src/modules/payment/adapters/db/drizzle-reconciled-ledger.js';
import { GetReconciledLedgerDay } from '../src/modules/payment/application/reconciled-ledger-day.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const KST = (iso: string) => new Date(`${iso}+09:00`);
const E1 = '0193a5f0-0000-7000-8000-0000000000e1';
const E2 = '0193a5f0-0000-7000-8000-0000000000e2';

let pgc: PostgresContainer;
let database: Database;

beforeAll(async () => {
  pgc = await startPostgres();
  await migratePayment(pgc.url);
  database = createDatabase({ url: pgc.url, applicationName: 'payment-reconciled-ledger-day-int', max: 4 });
}, 180_000);

afterAll(async () => {
  await database?.close().catch(() => {});
  pgc?.stop();
});

beforeEach(async () => {
  await database.pool.query('truncate table payment, payment_cancel, reconciliation_run restart identity cascade');
});

async function run(pg: 'TOSS' | 'PORTONE', date: string, status: 'RUNNING' | 'DONE' | 'FAILED'): Promise<void> {
  await database.pool.query(
    `insert into reconciliation_run (id, pg, recon_date, status, stage, owner, generation, started_at, finished_at)
     values ($1, $2, $3, $4, 'PULLING', 'test', 1, $5, $6)`,
    [randomUUID(), pg, date, status, KST(`${date}T10:00:00`), status === 'DONE' ? KST(`${date}T11:00:00`) : null],
  );
}

async function payment(input: {
  eventId?: string | null;
  orderKind?: 'TICKET' | 'MERCH';
  status?: 'APPROVED' | 'PARTIAL_CANCELED' | 'CANCELED';
  amount?: number;
  cancelledAmount?: number;
  approvedAt?: Date;
  failureCategory?: string | null;
}): Promise<string> {
  const id = randomUUID();
  const orderKind = input.orderKind ?? 'TICKET';
  const eventId = orderKind === 'MERCH' ? null : (input.eventId ?? E1);
  await database.pool.query(
    `insert into payment
       (id, order_id, event_id, order_kind, attempt_id, attempt_no, pg, pg_store, pg_payment_ref, amount, status,
        idempotency_key, authenticated_at, status_changed_at, approved_at, failure_category, cancelled_amount)
     values ($1, $2, $3, $4, $5, 1, 'TOSS', 'STANDARD', $6, $7, $8, $9, $10, $10, $10, $11, $12)`,
    [id, randomUUID(), eventId, orderKind, randomUUID(), `ref-${id}`, input.amount ?? 10_000, input.status ?? 'APPROVED', `confirm-${id}`, input.approvedAt ?? KST('2026-12-01T12:00:00'), input.failureCategory ?? null, input.cancelledAmount ?? 0],
  );
  return id;
}

async function cancel(
  paymentId: string,
  amount: number,
  at: Date,
  status = 'CANCELED',
  input: {
    attempt?: number;
    idempotencyKey?: string;
    createdAt?: Date;
    /** 생략하면 at(기존 시험의 모양 그대로). 진행 중·실패 행은 null을 넘긴다 */
    canceledAt?: Date | null;
    failReason?: string | null;
    fullCancel?: boolean;
    expectedBalance?: number;
  } = {},
): Promise<void> {
  await database.pool.query(
    `insert into payment_cancel (id, payment_id, idempotency_key, attempt, amount, reason, full_cancel, expected_balance, status, created_at, canceled_at, fail_reason)
     values ($1, $2, $3, $4, $5, 'test', $6, $7, $8, $9, $10, $11)`,
    [
      randomUUID(),
      paymentId,
      input.idempotencyKey ?? `cancel-${randomUUID()}`,
      input.attempt ?? 0,
      amount,
      input.fullCancel ?? false,
      input.expectedBalance ?? amount,
      status,
      input.createdAt ?? at,
      input.canceledAt === undefined ? at : input.canceledAt,
      input.failReason ?? null,
    ],
  );
}

const day = async (date: string) => new GetReconciledLedgerDay({ reader: new DrizzleReconciledLedger({ database }), activePgs: ['TOSS', 'PORTONE'] }).execute({ reportDate: date });

describe('R-T16 ⑭ 대사 완료 원장의 payment DB', () => {
  test('R-T16 ⑭ 설정된 결제사가 모두 DONE이면 회차별 승인·환급 금액·건수를 준다', async () => {
    await run('TOSS', '2026-12-01', 'DONE');
    await run('PORTONE', '2026-12-01', 'DONE');
    const a = await payment({ eventId: E1, amount: 10_000 });
    await payment({ eventId: E1, amount: 20_000 });
    const b = await payment({ eventId: E2, amount: 30_000 });
    const c = await payment({ eventId: E2, amount: 30_000, status: 'PARTIAL_CANCELED' });
    await payment({ eventId: E2, amount: 7_000, status: 'CANCELED' });
    await cancel(a, 4_000, KST('2026-12-01T13:00:00'));
    await cancel(b, 5_000, KST('2026-12-01T14:00:00'));
    await cancel(c, 5_000, KST('2026-12-01T15:00:00'));

    expect(await day('2026-12-01')).toEqual({
      reconciled: true,
      events: [
        { eventId: E1, approvedCount: 2, approvedAmount: 30_000, refundedCount: 1, refundedAmount: 4_000 },
        { eventId: E2, approvedCount: 3, approvedAmount: 67_000, refundedCount: 2, refundedAmount: 10_000 },
      ],
    });
  });

  test('R-T16 ⑭ KST 하루 경계를 지키고 MERCH·DEPOSIT_CANCELED·환급 아닌 취소를 뺀다', async () => {
    await run('TOSS', '2026-12-01', 'DONE');
    await run('PORTONE', '2026-12-01', 'DONE');
    const before = await payment({ eventId: E1, amount: 1_000, approvedAt: KST('2026-11-30T23:59:59') });
    const inDay = await payment({ eventId: E1, amount: 2_000, approvedAt: KST('2026-12-01T00:00:00') });
    await payment({ eventId: E1, amount: 3_000, approvedAt: KST('2026-12-02T00:00:00') });
    await payment({ eventId: E1, amount: 4_000, approvedAt: KST('2026-12-01T12:00:00'), failureCategory: 'DEPOSIT_CANCELED' });
    await payment({ orderKind: 'MERCH', amount: 5_000, approvedAt: KST('2026-12-01T12:00:00') });
    await cancel(before, 100, KST('2026-12-01T12:00:00'), 'FAILED');
    await cancel(inDay, 200, KST('2026-12-01T00:00:00'));
    await cancel(inDay, 300, KST('2026-11-30T23:59:59'));

    expect(await day('2026-12-01')).toEqual({
      reconciled: true,
      events: [{ eventId: E1, approvedCount: 1, approvedAmount: 2_000, refundedCount: 1, refundedAmount: 200 }],
    });
  });

  test('R-T16 ⑭ 결제사 하나가 FAILED이거나 행이 없으면 PENDING이다', async () => {
    await run('TOSS', '2026-12-01', 'DONE');
    expect(await day('2026-12-01')).toEqual({ reconciled: false });

    await run('PORTONE', '2026-12-01', 'FAILED');
    expect(await day('2026-12-01')).toEqual({ reconciled: false });
  });

  test('R-T16 ⑭ 승인 뒤 다른 날 환급한 결제는 승인 날의 승인과 환급 날의 환급으로 나뉜다', async () => {
    await run('TOSS', '2026-12-01', 'DONE');
    await run('PORTONE', '2026-12-01', 'DONE');
    await run('TOSS', '2026-12-02', 'DONE');
    await run('PORTONE', '2026-12-02', 'DONE');
    const p = await payment({ eventId: E1, amount: 10_000, approvedAt: KST('2026-12-01T12:00:00') });
    await cancel(p, 10_000, KST('2026-12-02T09:00:00'));

    expect(await day('2026-12-01')).toEqual({
      reconciled: true,
      events: [{ eventId: E1, approvedCount: 1, approvedAmount: 10_000, refundedCount: 0, refundedAmount: 0 }],
    });
    expect(await day('2026-12-02')).toEqual({
      reconciled: true,
      events: [{ eventId: E1, approvedCount: 0, approvedAmount: 0, refundedCount: 1, refundedAmount: 10_000 }],
    });
  });

  test('R-T16 ⑭ 같은 환급의 표시용 CANCELED 행은 같은 날 실제 행과 함께 한 번만 센다', async () => {
    await run('TOSS', '2026-12-01', 'DONE');
    await run('PORTONE', '2026-12-01', 'DONE');
    const p = await payment({ eventId: E1, amount: 100_000, status: 'CANCELED', cancelledAmount: 100_000, approvedAt: KST('2026-12-01T12:00:00') });
    const cancellationId = randomUUID();
    // 실제 환급: 시도 0이 CANCELED가 되며 payment.cancelled_amount에 100,000을 더했다
    await cancel(p, 100_000, KST('2026-12-01T13:00:00'), 'CANCELED', {
      attempt: 0,
      idempotencyKey: `cancel-${cancellationId}`,
    });
    // 표시 행: satisfyWithPriorCancel이 같은 금액·full_cancel=false·expected_balance로 남긴 모양(원장은 더하지 않음)
    await cancel(p, 100_000, KST('2026-12-01T13:00:01'), 'CANCELED', {
      attempt: 1,
      idempotencyKey: `cancel-${cancellationId}-a1`,
    });

    expect(await day('2026-12-01')).toEqual({
      reconciled: true,
      events: [{ eventId: E1, approvedCount: 1, approvedAmount: 100_000, refundedCount: 1, refundedAmount: 100_000 }],
    });
  });

  test('R-T16 ⑭ 앞 시도가 FAILED(SUPERSEDED)로 닫힌 뒤의 시도가 실제 환급이면 한 번 센다', async () => {
    await run('TOSS', '2026-12-01', 'DONE');
    await run('PORTONE', '2026-12-01', 'DONE');
    const p = await payment({ eventId: E1, amount: 100_000, status: 'CANCELED', cancelledAmount: 100_000, approvedAt: KST('2026-12-01T12:00:00') });
    const cancellationId = randomUUID();
    await cancel(p, 100_000, KST('2026-12-01T12:50:00'), 'FAILED', {
      attempt: 0,
      idempotencyKey: `cancel-${cancellationId}`,
      canceledAt: null,
      failReason: 'SUPERSEDED',
    });
    await cancel(p, 100_000, KST('2026-12-01T13:00:00'), 'CANCELED', {
      attempt: 1,
      idempotencyKey: `cancel-${cancellationId}-a1`,
    });

    expect(await day('2026-12-01')).toEqual({
      reconciled: true,
      events: [{ eventId: E1, approvedCount: 1, approvedAmount: 100_000, refundedCount: 1, refundedAmount: 100_000 }],
    });
  });

  test('R-T16 ⑭ 시도 1이 실제 환급이고 시도 2가 표시용 CANCELED 행이면 한 번만 센다', async () => {
    await run('TOSS', '2026-12-01', 'DONE');
    await run('PORTONE', '2026-12-01', 'DONE');
    const p = await payment({ eventId: E1, amount: 100_000, status: 'CANCELED', cancelledAmount: 100_000, approvedAt: KST('2026-12-01T12:00:00') });
    const cancellationId = randomUUID();
    await cancel(p, 100_000, KST('2026-12-01T12:50:00'), 'FAILED', {
      attempt: 0,
      idempotencyKey: `cancel-${cancellationId}`,
      canceledAt: null,
      failReason: 'SUPERSEDED',
    });
    await cancel(p, 100_000, KST('2026-12-01T13:00:00'), 'CANCELED', {
      attempt: 1,
      idempotencyKey: `cancel-${cancellationId}-a1`,
    });
    await cancel(p, 100_000, KST('2026-12-01T13:00:01'), 'CANCELED', {
      attempt: 2,
      idempotencyKey: `cancel-${cancellationId}-a2`,
    });

    expect(await day('2026-12-01')).toEqual({
      reconciled: true,
      events: [{ eventId: E1, approvedCount: 1, approvedAmount: 100_000, refundedCount: 1, refundedAmount: 100_000 }],
    });
  });

  test('R-T16 ⑭ 서로 다른 두 취소 사슬은 금액이 같아도 각각 한 번 센다', async () => {
    await run('TOSS', '2026-12-01', 'DONE');
    await run('PORTONE', '2026-12-01', 'DONE');
    const p = await payment({ eventId: E1, amount: 200_000, status: 'CANCELED', cancelledAmount: 200_000, approvedAt: KST('2026-12-01T12:00:00') });
    const first = randomUUID();
    const second = randomUUID();
    await cancel(p, 100_000, KST('2026-12-01T13:00:00'), 'CANCELED', { attempt: 0, idempotencyKey: `cancel-${first}` });
    await cancel(p, 100_000, KST('2026-12-01T13:00:01'), 'CANCELED', { attempt: 0, idempotencyKey: `cancel-${second}` });

    expect(await day('2026-12-01')).toEqual({
      reconciled: true,
      events: [{ eventId: E1, approvedCount: 1, approvedAmount: 200_000, refundedCount: 2, refundedAmount: 200_000 }],
    });
  });

  test('R-T16 ⑭ 서로 다른 결제가 같은 사슬 열쇠를 써도 각각 한 번 센다', async () => {
    await run('TOSS', '2026-12-01', 'DONE');
    await run('PORTONE', '2026-12-01', 'DONE');
    const first = await payment({ eventId: E1, amount: 100_000, status: 'CANCELED', cancelledAmount: 100_000, approvedAt: KST('2026-12-01T12:00:00') });
    const second = await payment({ eventId: E1, amount: 100_000, status: 'CANCELED', cancelledAmount: 100_000, approvedAt: KST('2026-12-01T12:00:00') });
    const shared = randomUUID();
    // 결제 A: 시도 0이 실제 환급(cancel-{shared})
    await cancel(first, 100_000, KST('2026-12-01T13:00:00'), 'CANCELED', {
      attempt: 0,
      idempotencyKey: `cancel-${shared}`,
    });
    // 결제 B: 같은 키의 시도 0은 닫혔고 시도 1이 실제 환급(cancel-{shared}-a1). 사슬 열쇠는 결제마다 따로다
    await cancel(second, 100_000, KST('2026-12-01T13:00:01'), 'FAILED', {
      attempt: 0,
      idempotencyKey: `cancel-${shared}`,
      canceledAt: null,
      failReason: 'SUPERSEDED',
    });
    await cancel(second, 100_000, KST('2026-12-01T13:00:02'), 'CANCELED', {
      attempt: 1,
      idempotencyKey: `cancel-${shared}-a1`,
    });

    expect(await day('2026-12-01')).toEqual({
      reconciled: true,
      events: [{ eventId: E1, approvedCount: 2, approvedAmount: 200_000, refundedCount: 2, refundedAmount: 200_000 }],
    });
  });

  test('R-T16 ⑭ 다른 날에 생긴 표시용 CANCELED 행은 실제 환급의 날짜를 옮기지 않고 그 날에 세지 않는다', async () => {
    await run('TOSS', '2026-12-01', 'DONE');
    await run('PORTONE', '2026-12-01', 'DONE');
    await run('TOSS', '2026-12-02', 'DONE');
    await run('PORTONE', '2026-12-02', 'DONE');
    const p = await payment({ eventId: E1, amount: 100_000, status: 'CANCELED', cancelledAmount: 100_000, approvedAt: KST('2026-12-01T12:00:00') });
    const cancellationId = randomUUID();
    await cancel(p, 100_000, KST('2026-12-01T23:59:59'), 'CANCELED', {
      attempt: 0,
      idempotencyKey: `cancel-${cancellationId}`,
    });
    await cancel(p, 100_000, KST('2026-12-02T00:00:01'), 'CANCELED', {
      attempt: 1,
      idempotencyKey: `cancel-${cancellationId}-a1`,
    });

    expect(await day('2026-12-01')).toEqual({
      reconciled: true,
      events: [{ eventId: E1, approvedCount: 1, approvedAmount: 100_000, refundedCount: 1, refundedAmount: 100_000 }],
    });
    expect(await day('2026-12-02')).toEqual({ reconciled: true, events: [] });
  });

  test('R-T16 ⑭ 취소 ID가 -a1로 끝나는 사슬의 시도 0 실제 행과 시도 1 표시 행은 한 번만 센다', async () => {
    await run('TOSS', '2026-12-01', 'DONE');
    await run('PORTONE', '2026-12-01', 'DONE');
    const p = await payment({ eventId: E1, amount: 100_000, status: 'CANCELED', cancelledAmount: 100_000, approvedAt: KST('2026-12-01T12:00:00') });
    await cancel(p, 100_000, KST('2026-12-01T13:00:00'), 'CANCELED', {
      attempt: 0,
      idempotencyKey: 'cancel-refund-chain-a1',
    });
    await cancel(p, 100_000, KST('2026-12-01T13:00:01'), 'CANCELED', {
      attempt: 1,
      idempotencyKey: 'cancel-refund-chain-a1-a1',
    });

    expect(await day('2026-12-01')).toEqual({
      reconciled: true,
      events: [{ eventId: E1, approvedCount: 1, approvedAmount: 100_000, refundedCount: 1, refundedAmount: 100_000 }],
    });
  });

  test('R-T16 ⑭ 시도 0 멱등키가 -a1·-a2로 끝나는 다른 두 사슬은 섞지 않는다', async () => {
    await run('TOSS', '2026-12-01', 'DONE');
    await run('PORTONE', '2026-12-01', 'DONE');
    const p = await payment({ eventId: E1, amount: 20_000, status: 'CANCELED', cancelledAmount: 20_000, approvedAt: KST('2026-12-01T12:00:00') });
    await cancel(p, 10_000, KST('2026-12-01T13:00:00'), 'CANCELED', { attempt: 0, idempotencyKey: 'cancel-refund-a1' });
    await cancel(p, 10_000, KST('2026-12-01T13:00:01'), 'CANCELED', { attempt: 0, idempotencyKey: 'cancel-refund-a2' });

    expect(await day('2026-12-01')).toEqual({
      reconciled: true,
      events: [{ eventId: E1, approvedCount: 1, approvedAmount: 20_000, refundedCount: 2, refundedAmount: 20_000 }],
    });
  });

  test('R-T16 ⑭ CANCELED가 아닌 행(REQUESTED·CANCEL_PENDING·FAILED)은 세지 않는다', async () => {
    await run('TOSS', '2026-12-01', 'DONE');
    await run('PORTONE', '2026-12-01', 'DONE');
    const p = await payment({ eventId: E1, amount: 100_000, approvedAt: KST('2026-12-01T12:00:00') });
    const cancellationId = randomUUID();
    const otherId = randomUUID();
    await cancel(p, 100_000, KST('2026-12-01T13:00:00'), 'REQUESTED', {
      attempt: 0,
      idempotencyKey: `cancel-${cancellationId}`,
      canceledAt: null,
    });
    await cancel(p, 100_000, KST('2026-12-01T13:01:00'), 'CANCEL_PENDING', {
      attempt: 1,
      idempotencyKey: `cancel-${cancellationId}-a1`,
      canceledAt: null,
    });
    await cancel(p, 100_000, KST('2026-12-01T13:02:00'), 'FAILED', {
      attempt: 0,
      idempotencyKey: `cancel-${otherId}`,
      canceledAt: null,
    });

    expect(await day('2026-12-01')).toEqual({
      reconciled: true,
      events: [{ eventId: E1, approvedCount: 1, approvedAmount: 100_000, refundedCount: 0, refundedAmount: 0 }],
    });
  });
});
