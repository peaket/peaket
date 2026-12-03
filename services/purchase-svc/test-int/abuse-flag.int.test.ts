// 고객 취소 남용 표시의 실제 PostgreSQL 18 시험(F-06-4 남은 몫 2026-12-04, GAT-310, R-T13 ①, ADR-0422 결정 4).
// 실제 order_cancellation 행으로 지난 30일 고객 취소 수를 세는 SQL(DrizzleUserCancellationCounts)과, 판정(CancelAbuseFlags)이 실제 HTTP로
// ops-svc CS 처리함 대역(ops-cs-double.ts, POST /internal/v1/cs-cases)에 남용 표시를 한 번만 보내는지 본다.
// 정본: ADR-0422 결정 4(취소 시각이 지금 − 30 × 24시간보다 뒤인 고객 취소(reason USER)만 센다, 정확히 30일 전은 세지 않는다, 49 이하 → 50 이상에서 한 번),
// docs/data.md order_cancellation.reason, docs/features/transfer-refund.md §7.1 '남용 표시' 행.
import { createHash, randomUUID } from 'node:crypto';
import { createDatabase, createExternalHttpClient, type Database } from '@peaket/platform';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { CancelAbuseFlags, DrizzleUserCancellationCounts, HttpAbuseFlagNotice } from '../src/modules/refund/index.js';
import { migratePurchase } from '../scripts/migrate.mjs';
import { startOpsCsDouble } from './ops-cs-double.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const NOW = Date.parse('2026-12-04T10:00:00+09:00');
const WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const DAY = 86_400_000;

let server: PostgresContainer | undefined;
let database: Database;
let admin: Database;
let ops: Awaited<ReturnType<typeof startOpsCsDouble>>;

const eventKeyOf = (cancellationId: string) => {
  const h = createHash('sha256').update(`abuse-flag:${cancellationId}`).digest('hex').slice(0, 32);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
};

/** 결제자 하나의 확정 주문(취소 행의 외래키 대상) */
async function orderOf(accountId: string): Promise<string> {
  const orderId = randomUUID();
  await admin.pool.query(
    `insert into purchase_order (id, account_id, event_id, status, amount, event_seq, idempotency_key, consent_version, seat_assignment, created_at, hold_id, purchase_session_id)
     values ($1, $2, $3, 'CONFIRMED', 3333300, 1, $4, 'v1', 'PICK', $5, $6, 'ps-f064')`,
    [orderId, accountId, randomUUID(), randomUUID(), new Date(NOW - 40 * DAY), randomUUID()],
  );
  return orderId;
}

/** 그 주문의 취소 행(표마다 하나, 사유·시각을 고른다) */
async function cancellation(orderId: string, reason: 'USER' | 'EVENT_CANCELLED' | 'FRAUD' | 'ACCOUNT_WITHDRAWAL', atMs: number, id = randomUUID()): Promise<string> {
  await admin.pool.query(
    `insert into order_cancellation (id, order_id, ticket_id, reason, days_before, within_24h, deduction_bp, deduction_amount, refund_amount, status, created_at, status_changed_at)
     values ($1, $2, $3, $4, 5, false, 0, 0, 33333, 'REFUNDED', $5, $5)`,
    [id, orderId, randomUUID(), reason, new Date(atMs)],
  );
  return id;
}

beforeAll(async () => {
  server = await startPostgres();
  await migratePurchase(server.url);
  database = createDatabase({ url: server.url, profile: 'general', max: 4, applicationName: 'f064-abuse-flag' });
  admin = createDatabase({ url: server.url, profile: 'general', max: 2, applicationName: 'f064-abuse-flag-admin' });
  ops = await startOpsCsDouble();
}, 180_000);

afterAll(async () => {
  await ops?.close();
  await Promise.allSettled([database?.close(), admin?.close()]);
  server?.stop();
});

beforeEach(async () => {
  await admin.pool.query('delete from order_cancellation');
  await admin.pool.query('delete from purchase_order');
  ops.state.requests.length = 0;
  ops.state.mode = 202;
});

describe('R-T13 ① 실제 order_cancellation으로 센 30일 고객 취소 49 → 50에 남용 표시 한 번', () => {
  test('R-T13 ① 세는 SQL: 정확히 30일 전·창 뒤·다른 사유(EVENT_CANCELLED·FRAUD·ACCOUNT_WITHDRAWAL)·다른 결제자는 세지 않고, 30일 − 1ms 전과 지금은 센다', async () => {
    const payer = randomUUID();
    const order = await orderOf(payer);
    const other = await orderOf(randomUUID());
    await cancellation(order, 'USER', NOW - WINDOW_MS);
    for (let k = 0; k < 47; k++) await cancellation(order, 'USER', NOW - (k + 1) * 60_000);
    for (const reason of ['EVENT_CANCELLED', 'FRAUD', 'ACCOUNT_WITHDRAWAL'] as const) await cancellation(order, reason, NOW - DAY);
    for (let k = 0; k < 5; k++) await cancellation(other, 'USER', NOW - DAY);
    await cancellation(order, 'USER', NOW + 1);
    const counts = new DrizzleUserCancellationCounts(database);
    const ask = () => counts.countSince({ payerAccountId: payer, afterMs: NOW - WINDOW_MS, uptoMs: NOW });
    expect(await ask()).toBe(47);
    await cancellation(order, 'USER', NOW - WINDOW_MS + 1);
    expect(await ask()).toBe(48);
    await cancellation(order, 'USER', NOW);
    expect(await ask()).toBe(49);
  });

  test('R-T13 ① 49장인 결제자의 50장째 고객 취소에 ops CS 처리함으로 ABUSE_FLAG 한 번(내부 토큰·eventKey), 51장째는 보내지 않는다', async () => {
    const payer = randomUUID();
    const order = await orderOf(payer);
    for (let k = 0; k < 49; k++) await cancellation(order, 'USER', NOW - (k + 1) * 3_600_000);
    const client = createExternalHttpClient({ provider: 'ops-svc', baseUrl: ops.url, timeoutCapMs: 5_000 });
    const flags = new CancelAbuseFlags({ counts: new DrizzleUserCancellationCounts(database), notice: new HttpAbuseFlagNotice(client, 'it-token') });

    const fiftieth = await cancellation(order, 'USER', NOW);
    await flags.afterUserCancellation({ accountId: payer, cancellationId: fiftieth, atMs: NOW });
    expect(ops.state.requests.map((r) => [r.token, r.body])).toEqual([
      ['it-token', { eventKey: eventKeyOf(fiftieth), kind: 'ABUSE_FLAG', sourceId: payer, category: 'CANCEL_COUNT', createdAt: new Date(NOW).toISOString() }],
    ]);

    const fiftyFirst = await cancellation(order, 'USER', NOW + 60_000);
    await flags.afterUserCancellation({ accountId: payer, cancellationId: fiftyFirst, atMs: NOW + 60_000 });
    expect(ops.state.requests).toHaveLength(1);
  });

  test('R-T13 ① ops가 503이면 판정이 던지고, 같은 취소로 다시 부르면 같은 eventKey로 한 번 더 보낸다(ops는 eventKey로 한 건만 만든다)', async () => {
    const payer = randomUUID();
    const order = await orderOf(payer);
    for (let k = 0; k < 49; k++) await cancellation(order, 'USER', NOW - (k + 1) * 3_600_000);
    const client = createExternalHttpClient({ provider: 'ops-svc', baseUrl: ops.url, timeoutCapMs: 5_000 });
    const flags = new CancelAbuseFlags({ counts: new DrizzleUserCancellationCounts(database), notice: new HttpAbuseFlagNotice(client, 'it-token') });
    const fiftieth = await cancellation(order, 'USER', NOW);
    ops.state.mode = 503;
    await expect(flags.afterUserCancellation({ accountId: payer, cancellationId: fiftieth, atMs: NOW })).rejects.toThrow();
    ops.state.mode = 202;
    await flags.afterUserCancellation({ accountId: payer, cancellationId: fiftieth, atMs: NOW });
    expect(ops.state.requests.map((r) => r.body.eventKey)).toEqual([eventKeyOf(fiftieth), eventKeyOf(fiftieth)]);
  });
});
