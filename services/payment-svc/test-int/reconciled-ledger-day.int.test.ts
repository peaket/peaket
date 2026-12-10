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
  approvedAt?: Date;
  failureCategory?: string | null;
}): Promise<string> {
  const id = randomUUID();
  const orderKind = input.orderKind ?? 'TICKET';
  const eventId = orderKind === 'MERCH' ? null : (input.eventId ?? E1);
  await database.pool.query(
    `insert into payment
       (id, order_id, event_id, order_kind, attempt_id, attempt_no, pg, pg_store, pg_payment_ref, amount, status,
        idempotency_key, authenticated_at, status_changed_at, approved_at, failure_category)
     values ($1, $2, $3, $4, $5, 1, 'TOSS', 'STANDARD', $6, $7, $8, $9, $10, $10, $10, $11)`,
    [id, randomUUID(), eventId, orderKind, randomUUID(), `ref-${id}`, input.amount ?? 10_000, input.status ?? 'APPROVED', `confirm-${id}`, input.approvedAt ?? KST('2026-12-01T12:00:00'), input.failureCategory ?? null],
  );
  return id;
}

async function cancel(paymentId: string, amount: number, at: Date, status = 'CANCELED'): Promise<void> {
  await database.pool.query(
    `insert into payment_cancel (id, payment_id, idempotency_key, attempt, amount, reason, full_cancel, expected_balance, status, created_at, canceled_at)
     values ($1, $2, $3, 0, $4, 'test', false, $5, $6, $7, $8)`,
    [randomUUID(), paymentId, `cancel-${randomUUID()}`, amount, amount, status, at, at],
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
});
