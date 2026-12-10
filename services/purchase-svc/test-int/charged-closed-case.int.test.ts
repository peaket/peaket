// PRF-175(BAT-012) 닫힌 주문 과금 CS 건 후보 표(charged_closed_order_case, purchase 0046)의 실제 PostgreSQL 18 시험.
// 단위 시험(test/prf175-charged-closed-case.test.ts)의 메모리 짝과 같은 약속(주문당 한 행, 열지 않은 것만 차례로, 연 시각은 한 번)을 Drizzle로 본다.
// ops-svc는 부르지 않는다(DB 쪽 후보 표시와 연 표시만 본다).
import { randomUUID } from 'node:crypto';
import { createDatabase, type Database } from '@peaket/platform';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { DrizzleChargedClosedCases } from '../src/modules/booking/index.js';
import { chargedClosedCaseContract } from '../test/charged-closed-case-contract.js';
import { migratePurchase } from '../scripts/migrate.mjs';
import { type PostgresContainer, startPostgres } from './postgres.js';

const BASE = Date.parse('2026-12-03T10:00:00+09:00');

let server: PostgresContainer | undefined;
let database: Database;
let admin: Database;

beforeAll(async () => {
  server = await startPostgres();
  await migratePurchase(server.url);
  database = createDatabase({ url: server.url, profile: 'general', max: 8, applicationName: 'prf175-charged-closed' });
  admin = createDatabase({ url: server.url, profile: 'general', max: 4, applicationName: 'prf175-charged-closed-admin' });
});

afterAll(async () => {
  await Promise.allSettled([database?.close(), admin?.close()]);
  server?.stop();
});

beforeEach(async () => {
  await admin.pool.query('delete from charged_closed_order_case');
  await admin.pool.query('delete from order_item');
  await admin.pool.query('delete from order_event');
  await admin.pool.query('delete from purchase_order');
});

/** 닫힌(FAILED) 주문 한 건을 넣는다. 상태 이력 지연 제약 때문에 한 트랜잭션에 쓴다 */
async function closedOrder(): Promise<string> {
  const orderId = randomUUID();
  const createdAt = new Date(BASE);
  const client = await admin.pool.connect();
  try {
    await client.query('begin');
    await client.query(
      `insert into purchase_order (id, account_id, event_id, status, amount, event_seq, idempotency_key, consent_version, seat_assignment, created_at, hold_id, purchase_session_id)
       values ($1, $2, $3, 'FAILED', 10_000, 1, $4, 'v1', 'PICK', $5, $6, 'ps-prf175')`,
      [orderId, randomUUID(), randomUUID(), randomUUID(), createdAt, randomUUID()],
    );
    await client.query(`insert into order_event (order_id, seq, from_status, to_status, cause, actor, occurred_at) values ($1, 1, null, 'FAILED', 'T8', 'test', $2)`, [orderId, createdAt]);
    await client.query('commit');
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
  return orderId;
}

describe('PRF-175 닫힌 주문 과금 후보 표(0046)', () => {
  test('P-T39 ② PRF-175 ⑥ 같은 주문은 한 행이고(동시 표시도 하나만 true), 열지 않은 후보를 표시 시각 차례로 한도까지 돌려준다', async () => {
    const a = await closedOrder();
    const b = await closedOrder();
    const store = new DrizzleChargedClosedCases(database);
    const marks = await Promise.all([store.mark({ orderId: a, eventType: 'APPROVED', nowMs: BASE }), store.mark({ orderId: a, eventType: 'AWAITING_DEPOSIT', nowMs: BASE + 5 })]);
    expect(marks.filter(Boolean)).toHaveLength(1);
    expect(await store.mark({ orderId: b, eventType: 'AWAITING_DEPOSIT', nowMs: BASE + 10 })).toBe(true);
    const rows = await admin.pool.query<{ n: string }>('select count(*)::text as n from charged_closed_order_case where order_id = $1', [a]);
    expect(rows.rows[0]!.n).toBe('1');
    expect((await store.pending(1)).map((p) => p.orderId)).toEqual([a]);
    expect((await store.pending(10)).map((p) => p.orderId)).toEqual([a, b]);
    expect((await store.pending(10))[1]).toEqual({ orderId: b, eventType: 'AWAITING_DEPOSIT' });
  });

  test('P-T39 ② PRF-175 ⑦ 연 시각은 한 번만 적고, 연 행은 후보에서 빠지며, 없는 주문은 false다', async () => {
    const a = await closedOrder();
    const store = new DrizzleChargedClosedCases(database);
    await store.mark({ orderId: a, eventType: 'APPROVED', nowMs: BASE });
    expect(await store.markOpened(a, BASE + 1_000)).toBe(true);
    expect(await store.markOpened(a, BASE + 2_000)).toBe(false);
    expect(await store.markOpened(randomUUID(), BASE)).toBe(false);
    expect(await store.pending(10)).toEqual([]);
    const row = await admin.pool.query<{ opened: Date }>('select case_opened_at as opened from charged_closed_order_case where order_id = $1', [a]);
    expect(row.rows[0]!.opened.getTime()).toBe(BASE + 1_000);
    // 사건 종류는 과금 사건 둘만 받는다(CHECK)
    const other = await closedOrder();
    await expect(admin.pool.query(`insert into charged_closed_order_case (order_id, event_type, detected_at) values ($1, 'FAILED', now())`, [other])).rejects.toMatchObject({ code: '23514' });
  });

  // PRF-175 시험 리뷰 TR-04(시험 담당 claude-wave-cs-test-prf175): 운영 짝의 약속. 외래 키(23503)는 DB만의 약속이고, 나머지(차례·limit·입력 검사)는
  // PRF-175-FIX FX-10이 같은 계약 시험표(test/charged-closed-case-contract.ts)로 메모리 짝에도 돌린다
  test('P-T39 ② PRF-175 TR-04 없는 주문의 후보 표시는 외래 키 오류(23503)를 그대로 던지고 행을 남기지 않는다(ADR-0400 결정 3 후보 표 쓰기 DB 오류는 그대로 던진다)', async () => {
    const store = new DrizzleChargedClosedCases(database);
    const missing = randomUUID();
    const err = await store.mark({ orderId: missing, eventType: 'APPROVED', nowMs: BASE }).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(Error);
    expect(pgCode(err)).toBe('23503');
    expect((await admin.pool.query<{ n: number }>('select count(*)::int as n from charged_closed_order_case where order_id = $1', [missing])).rows[0]).toEqual({ n: 0 });
  });

  test('P-T39 ② PRF-175 TR-04 같은 표시 시각의 후보 둘은 주문 ID 차례로 돌려준다(포트 약속: 표시 시각·주문 ID 차례)', async () => {
    const x = await closedOrder();
    const y = await closedOrder();
    const store = new DrizzleChargedClosedCases(database);
    // 늦게 만든 주문을 먼저 표시해 넣는 차례가 답 차례를 정하지 않게 한다
    const [first, second] = [x, y].sort();
    await store.mark({ orderId: second!, eventType: 'AWAITING_DEPOSIT', nowMs: BASE });
    await store.mark({ orderId: first!, eventType: 'APPROVED', nowMs: BASE });
    expect(await store.pending(10)).toEqual([
      { orderId: first, eventType: 'APPROVED' },
      { orderId: second, eventType: 'AWAITING_DEPOSIT' },
    ]);
    expect(await store.pending(1)).toEqual([{ orderId: first, eventType: 'APPROVED' }]);
  });

  test('P-T39 ② PRF-175 TR-04 limit 0·UUID 아닌 주문 ID·정수 아닌 시각은 DB에 가기 전에 RangeError이고 행이 생기지 않는다', async () => {
    const a = await closedOrder();
    const store = new DrizzleChargedClosedCases(database);
    await store.mark({ orderId: a, eventType: 'APPROVED', nowMs: BASE });
    await expect(store.pending(0)).rejects.toBeInstanceOf(RangeError);
    await expect(store.mark({ orderId: 'order-1', eventType: 'APPROVED', nowMs: BASE })).rejects.toBeInstanceOf(RangeError);
    const b = await closedOrder();
    await expect(store.mark({ orderId: b, eventType: 'APPROVED', nowMs: BASE + 0.5 })).rejects.toBeInstanceOf(RangeError);
    expect((await admin.pool.query<{ order_id: string }>('select order_id::text as order_id from charged_closed_order_case order by order_id')).rows).toEqual([{ order_id: a }]);
    // limit 1은 경계 안쪽이다
    expect(await store.pending(1)).toEqual([{ orderId: a, eventType: 'APPROVED' }]);
  });
});

// PRF-175-FIX FX-10(시험 담당 claude-wave-cs-test-prf175fix): 단위 시험의 메모리 짝과 같은 계약 시험표를 운영 짝에 돌린다(표는 시험마다 beforeEach가 비운다)
chargedClosedCaseContract('운영 짝 Drizzle', { store: () => new DrizzleChargedClosedCases(database), order: closedOrder });

/** pg 오류 코드(드라이버 오류 또는 그 cause에 실린 것) */
function pgCode(e: unknown): unknown {
  if (typeof e !== 'object' || e === null) return undefined;
  const o = e as { code?: unknown; cause?: unknown };
  if (o.code !== undefined) return o.code;
  return typeof o.cause === 'object' && o.cause !== null ? (o.cause as { code?: unknown }).code : undefined;
}
