// 고객 취소 남용 표시의 실제 PostgreSQL 18 시험(F-06-4 남은 몫 2026-12-04, GAT-310, R-T13 ①, ADR-0422 결정 4, 시험 리뷰 TR-01 뒤 고침).
// 실제 order_cancellation 행으로 지난 30일 고객 취소 수를 세고(countSince) 훑기 차례로 읽는(listSince) SQL(DrizzleUserCancellationCounts)과,
// 판정·훑기(CancelAbuseFlags)가 실제 HTTP로 ops-svc CS 처리함 대역(ops-cs-double.ts, POST /internal/v1/cs-cases)에 남용 표시를 보내는지 본다.
// 정본: ADR-0422 결정 4(창 (C − 30 × 24시간, C]의 고객 취소(reason USER, VOIDED 아님)만 센다, 정확히 30일 전은 세지 않는다, 앞선 셈 < 50 ≤ 이번 셈이면 넘음,
// 훑기는 (created_at, id) 차례·지금 − 1분 앞선 것·못 보낸 넘음은 다음 바퀴에 같은 eventKey), docs/data.md order_cancellation, transfer-refund §7.1 '남용 표시' 행.
// 시험이 정한 모양: listSince의 uptoMs는 그 시각을 포함하고, after는 (created_at, id)보다 뒤인 것이다.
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
const MIN = 60_000;
const HOUR = 3_600_000;

let server: PostgresContainer | undefined;
let database: Database;
let admin: Database;
let ops: Awaited<ReturnType<typeof startOpsCsDouble>>;

const eventKeyOf = (cancellationId: string) => {
  const h = createHash('sha256').update(`abuse-flag:${cancellationId}`).digest('hex').slice(0, 32);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-${'89ab'[Number.parseInt(h[16]!, 16) & 3]}${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

/** 결제자 하나의 확정 주문(취소 행의 외래키 대상). 주문 행과 이력 행(order_event)을 한 트랜잭션에 넣는다(주문 이력 검사, approval-refund.int.test.ts와 같다) */
async function orderOf(accountId: string): Promise<string> {
  const orderId = randomUUID();
  const createdAt = new Date(NOW - 40 * DAY);
  const client = await admin.pool.connect();
  try {
    await client.query('begin');
    await client.query(
      `insert into purchase_order (id, account_id, event_id, status, amount, event_seq, idempotency_key, consent_version, seat_assignment, created_at, hold_id, purchase_session_id)
       values ($1, $2, $3, 'CONFIRMED', 3333300, 1, $4, 'v1', 'PICK', $5, $6, 'ps-f064')`,
      [orderId, accountId, randomUUID(), randomUUID(), createdAt, randomUUID()],
    );
    await client.query(`insert into order_event (order_id, seq, from_status, to_status, cause, actor, occurred_at) values ($1, 1, null, 'CONFIRMED', 'T1', 'test', $2)`, [orderId, createdAt]);
    await client.query('commit');
  } catch (e) {
    await client.query('rollback').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
  return orderId;
}

/** 그 주문의 취소 행(표마다 하나, 사유·시각을 고른다) */
async function cancellation(orderId: string, reason: 'USER' | 'EVENT_CANCELLED' | 'FRAUD' | 'ACCOUNT_WITHDRAWAL', atMs: number, id: string = randomUUID(), status: 'REFUNDED' | 'VOIDED' = 'REFUNDED'): Promise<string> {
  await admin.pool.query(
    `insert into order_cancellation (id, order_id, ticket_id, reason, days_before, within_24h, deduction_bp, deduction_amount, refund_amount, status, created_at, status_changed_at)
     values ($1, $2, $3, $4, 5, false, 0, 0, 33333, $6, $5, $5)`,
    [id, orderId, randomUUID(), reason, new Date(atMs), status],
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
  await admin.pool.query('delete from order_event');
  await admin.pool.query('delete from purchase_order');
  ops.state.requests.length = 0;
  ops.state.mode = 202;
});

describe('R-T13 ① 실제 order_cancellation으로 센 30일 고객 취소 49 → 50에 남용 표시 한 번', () => {
  test('R-T13 ① 세는 SQL: 정확히 30일 전·창 뒤·다른 사유(EVENT_CANCELLED·FRAUD·ACCOUNT_WITHDRAWAL)·VOIDED 취소·다른 결제자는 세지 않고, 30일 − 1ms 전과 지금은 센다', async () => {
    const payer = randomUUID();
    const order = await orderOf(payer);
    const other = await orderOf(randomUUID());
    await cancellation(order, 'USER', NOW - WINDOW_MS);
    for (let k = 0; k < 47; k++) await cancellation(order, 'USER', NOW - (k + 1) * 60_000);
    for (const reason of ['EVENT_CANCELLED', 'FRAUD', 'ACCOUNT_WITHDRAWAL'] as const) await cancellation(order, reason, NOW - DAY);
    await cancellation(order, 'USER', NOW - DAY, randomUUID(), 'VOIDED');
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

  test('R-T13 ① 훑기 SQL(listSince): 고객 취소(USER, VOIDED 아님)만 (created_at, id) 차례로, 커서보다 뒤이고 uptoMs 이하인 것을 limit개까지 결제자와 함께 준다', async () => {
    const payer = randomUUID();
    const order = await orderOf(payer);
    const sameTime = NOW - 2 * DAY;
    const ids = ['0194b245-0000-7000-8000-000000000001', '0194b245-0000-7000-8000-000000000002', '0194b245-0000-7000-8000-000000000003'];
    for (const id of [ids[2]!, ids[0]!, ids[1]!]) await cancellation(order, 'USER', sameTime, id);
    const later = await cancellation(order, 'USER', NOW - MIN);
    const edge = await cancellation(order, 'USER', NOW);
    await cancellation(order, 'EVENT_CANCELLED', NOW - HOUR);
    await cancellation(order, 'USER', NOW - HOUR, randomUUID(), 'VOIDED');
    await cancellation(order, 'USER', NOW + 1);
    const counts = new DrizzleUserCancellationCounts(database);
    const all = await counts.listSince({ after: null, uptoMs: NOW, limit: 10 });
    expect(all).toEqual([
      ...ids.map((cancellationId) => ({ cancellationId, accountId: payer, atMs: sameTime })),
      { cancellationId: later, accountId: payer, atMs: NOW - MIN },
      { cancellationId: edge, accountId: payer, atMs: NOW },
    ]);
    // 커서는 (created_at, id)보다 뒤인 것: 같은 시각의 두 번째 다음부터
    expect((await counts.listSince({ after: { atMs: sameTime, cancellationId: ids[1]! }, uptoMs: NOW, limit: 2 })).map((r: { cancellationId: string }) => r.cancellationId)).toEqual([ids[2]!, later]);
    // uptoMs는 그 시각까지(지금 − 1분 − 1ms면 1분 전 취소는 빠진다)
    expect((await counts.listSince({ after: null, uptoMs: NOW - MIN - 1, limit: 10 })).map((r: { cancellationId: string }) => r.cancellationId)).toEqual(ids);
  });

  test('R-T13 ① 훑기: ops가 한 번 503을 준 넘음은 다음 바퀴에 같은 eventKey로 한 번 더 보내 받아지고, 그 뒤 바퀴는 다시 보내지 않는다', async () => {
    const payer = randomUUID();
    const order = await orderOf(payer);
    for (let k = 0; k < 49; k++) await cancellation(order, 'USER', NOW - 10 * DAY + k * 60_000);
    const crossing = await cancellation(order, 'USER', NOW - 2 * 3_600_000);
    const client = createExternalHttpClient({ provider: 'ops-svc', baseUrl: ops.url, timeoutCapMs: 5_000 });
    let t = NOW;
    const flags = new CancelAbuseFlags({ counts: new DrizzleUserCancellationCounts(database), notice: new HttpAbuseFlagNotice(client, 'it-token'), now: () => t });
    ops.state.mode = 503;
    expect(await flags.sweep({ nowMs: NOW })).toEqual({ sent: 0, rejected: 1, unreachable: 0, dropped: 0 });
    ops.state.mode = 202;
    t = NOW + 10 * 60_000;
    expect(await flags.sweep({ nowMs: t })).toEqual({ sent: 1, rejected: 0, unreachable: 0, dropped: 0 });
    t = NOW + 20 * 60_000;
    expect(await flags.sweep({ nowMs: t })).toEqual({ sent: 0, rejected: 0, unreachable: 0, dropped: 0 });
    expect(ops.state.requests.map((r) => [r.token, r.body.kind, r.body.sourceId, r.body.eventKey])).toEqual([
      ['it-token', 'ABUSE_FLAG', payer, eventKeyOf(crossing)],
      ['it-token', 'ABUSE_FLAG', payer, eventKeyOf(crossing)],
    ]);
  });
});
