// F-06-3 T1 결제 뒤 미발권(TICKET_NOT_ISSUED) 생산자의 실제 PostgreSQL 18 시험(구현 담당, 2026-12-02).
// 정본: docs/features/transfer-refund.md §7.1, ADR-0106, docs/features/payment.md §2 '발권 호출과 재시도 큐의 첫 구현',
// docs/data.md ticket_issue_job, purchase 0044. 기한 경계(29:59.999·30:00)·자동 재시도 멈춤·발권된 주문 제외·연 표시 멱등을 본다.
// ticket-svc·ops-svc는 부르지 않는다(DB 쪽 후보 표시와 실행기 열기 경계만 본다).
import { randomUUID } from 'node:crypto';
import { createDatabase, fakeClock, type Database } from '@peaket/platform';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import {
  DrizzleOrderStore,
  DrizzleTicketIssue,
  TicketIssueRunner,
  type TicketIssueJobs,
  type TicketIssueLog,
  type TicketIssueSignals,
} from '../src/modules/booking/index.js';
import { migratePurchase } from '../scripts/migrate.mjs';
import { type PostgresContainer, startPostgres } from './postgres.js';

const MIN = 60_000;
/** 발권 기한 = 승인 + 30분 [가정](docs/data.md ticket_issue_job.issue_due_at) */
const ISSUE_WINDOW_MS = 30 * MIN;
const BASE = Date.parse('2026-12-02T10:00:00+09:00');
const DUE = BASE + ISSUE_WINDOW_MS;

let server: PostgresContainer | undefined;
let database: Database;
let admin: Database;

beforeAll(async () => {
  server = await startPostgres();
  await migratePurchase(server.url);
  database = createDatabase({ url: server.url, profile: 'general', max: 8, applicationName: 'f063-ticket-not-issued' });
  admin = createDatabase({ url: server.url, profile: 'general', max: 4, applicationName: 'f063-ticket-not-issued-admin' });
});

afterAll(async () => {
  await Promise.allSettled([database?.close(), admin?.close()]);
  server?.stop();
});

beforeEach(async () => {
  await admin.pool.query('delete from ticket_issue_job');
  await admin.pool.query('delete from order_item');
  await admin.pool.query('delete from order_event');
  await admin.pool.query('delete from purchase_order');
});

interface Seeded {
  orderId: string;
  accountId: string;
  eventId: string;
  seatId: string;
}

/** APPROVED 주문·이력·항목·발권 큐 한 행을 넣는다(발권 기한 = DUE). 상태 이력 지연 제약 때문에 한 트랜잭션에 쓴다 */
async function seed(o: { generation?: number; dueAtMs?: number } = {}): Promise<Seeded> {
  const orderId = randomUUID();
  const accountId = randomUUID();
  const eventId = randomUUID();
  const seatId = randomUUID();
  const createdAt = new Date(BASE);
  const client = await admin.pool.connect();
  try {
    await client.query('begin');
    await client.query(
      `insert into purchase_order (id, account_id, event_id, status, amount, event_seq, idempotency_key, consent_version, seat_assignment, created_at, hold_id, purchase_session_id)
       values ($1, $2, $3, 'APPROVED', 10_000, 1, $4, 'v1', 'PICK', $5, $6, 'ps-f063')`,
      [orderId, accountId, eventId, randomUUID(), createdAt, randomUUID()],
    );
    await client.query(
      `insert into order_event (order_id, seq, from_status, to_status, cause, actor, occurred_at)
       values ($1, 1, null, 'APPROVED', 'T9', 'test', $2)`,
      [orderId, createdAt],
    );
    await client.query(
      `insert into order_item (order_id, line_no, seat_id, tier, section_id, unit_price)
       values ($1, 1, $2, 'R', 'A', 10_000)`,
      [orderId, seatId],
    );
    await client.query(
      `insert into ticket_issue_job (order_id, event_id, issue_generation, attempts, next_attempt_at, issue_due_at, created_at)
       values ($1, $2, $3, 0, $4, $5, $4)`,
      [orderId, eventId, o.generation ?? 0, createdAt, new Date(o.dueAtMs ?? DUE)],
    );
    await client.query('commit');
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
  return { orderId, accountId, eventId, seatId };
}

function jobsAt(nowMs: number): DrizzleTicketIssue {
  return new DrizzleTicketIssue({ database, store: new DrizzleOrderStore({ clock: fakeClock({ now: nowMs }) }), clock: fakeClock({ now: nowMs }) });
}

describe('F-06-3 T1 TICKET_NOT_ISSUED 후보 표시', () => {
  test('F-06-3 T1 P-T39 ② 발권 기한 29:59.999에는 후보가 없고, 30:00 정각에 한 번 표시한다(경계 양쪽)', async () => {
    const w = await seed();
    const before = jobsAt(DUE - 1);
    expect(await before.markOverdue(100)).toEqual([]);
    expect(await before.pendingNotIssuedCases(100)).toEqual([]);
    const at = jobsAt(DUE);
    expect(await at.markOverdue(100)).toEqual([w.orderId]);
    expect(await at.pendingNotIssuedCases(100)).toEqual([{ orderId: w.orderId, issueGeneration: 0, reason: 'DEADLINE_EXCEEDED' }]);
    // 같은 신호를 다시 내지 않는다(overdue_at·후보 시각을 한 번만 쓴다)
    expect(await at.markOverdue(100)).toEqual([]);
    expect(await at.pendingNotIssuedCases(100)).toHaveLength(1);
  });

  test('F-06-3 T1 P-T39 ④ 자동 재시도 멈춤은 AUTO_RETRY_STOPPED로 표시하고, 뒤의 기한 넘김이 첫 신호를 덮지 않는다', async () => {
    const w = await seed();
    const jobs = jobsAt(DUE);
    expect(await jobs.stop({ orderId: w.orderId, code: 'FAILED_PRECONDITION', leaseUntilMs: undefined })).toBe(true);
    expect(await jobs.pendingNotIssuedCases(100)).toEqual([{ orderId: w.orderId, issueGeneration: 0, reason: 'AUTO_RETRY_STOPPED' }]);
    await admin.pool.query('update ticket_issue_job set overdue_at = null where order_id = $1', [w.orderId]);
    await jobs.markOverdue(100);
    expect(await jobs.pendingNotIssuedCases(100)).toEqual([{ orderId: w.orderId, issueGeneration: 0, reason: 'AUTO_RETRY_STOPPED' }]);
    // P-T39 ④ '결제 취소 0건'(PRF-175 시험 리뷰 TR-03, payment §11): 멈춘 뒤에도 주문은 APPROVED 그대로이고,
    // 결제 취소의 DB 쪽 흔적(환급 행 order_cancellation·보상 행 order_compensation)이 하나도 없다
    expect((await admin.pool.query('select status from purchase_order where id = $1', [w.orderId])).rows).toEqual([{ status: 'APPROVED' }]);
    expect((await admin.pool.query('select count(*)::int as n from order_cancellation where order_id = $1', [w.orderId])).rows[0]).toEqual({ n: 0 });
    expect((await admin.pool.query('select count(*)::int as n from order_compensation where order_id = $1', [w.orderId])).rows[0]).toEqual({ n: 0 });
  });

  test('F-06-3 T1 P-T39 ② 발권된 주문(주문 CONFIRMED·큐 행 없음)은 후보로 만들지 않는다', async () => {
    const w = await seed();
    const jobs = jobsAt(DUE);
    await jobs.markOverdue(100);
    expect(await jobs.pendingNotIssuedCases(100)).toHaveLength(1);
    // 발권 성공과 같은 모양: 주문 CONFIRMED와 큐 행 지우기
    const client = await admin.pool.connect();
    try {
      await client.query('begin');
      await client.query(`update purchase_order set status = 'CONFIRMED', event_seq = 2 where id = $1`, [w.orderId]);
      await client.query(
        `insert into order_event (order_id, seq, from_status, to_status, cause, actor, occurred_at)
         values ($1, 2, 'APPROVED', 'CONFIRMED', 'T18', 'test', $2)`,
        [w.orderId, new Date(BASE + 1_000)],
      );
      await client.query('delete from ticket_issue_job where order_id = $1', [w.orderId]);
      await client.query('commit');
    } finally {
      client.release();
    }
    expect(await jobs.pendingNotIssuedCases(100)).toEqual([]);
  });

  test('F-06-3 T1 P-T39 ② 후보는 주문이 APPROVED일 때만 열리고, 발권 뒤에는 연 표시를 쓰지 않는다', async () => {
    const w = await seed();
    const jobs = jobsAt(DUE);
    await jobs.markOverdue(100);
    expect(await jobs.markNotIssuedCaseOpened(w.orderId, DUE)).toBe(true);
    expect(await jobs.markNotIssuedCaseOpened(w.orderId, DUE)).toBe(false);
    expect(await jobs.pendingNotIssuedCases(100)).toEqual([]);
    // 아직 열지 않은 다른 후보는 발권(큐 행 지우기) 뒤에 열지 않는다
    const other = await seed();
    await jobs.markOverdue(100);
    await admin.pool.query('delete from ticket_issue_job where order_id = $1', [other.orderId]);
    expect(await jobs.markNotIssuedCaseOpened(other.orderId, DUE)).toBe(false);
  });
});

describe('F-06-3 T1 발권 실행기의 TICKET_NOT_ISSUED 건 열기', () => {
  test('F-06-3 T1 P-T39 ② 실행기가 후보를 ops에 한 번 보내고 2xx 뒤에만 연 시각을 적는다(같은 틱 두 번이면 한 번)', async () => {
    const w = await seed();
    const jobs = jobsAt(DUE);
    const opened: string[] = [];
    const openedAt: number[] = [];
    const runner = new TicketIssueRunner({
      jobs: jobs as unknown as TicketIssueJobs,
      issuer: { issue: async () => [] },
      log: { stopped: () => undefined, overdue: () => undefined, staleAnswer: () => undefined, runError: () => undefined } satisfies TicketIssueLog,
      signals: { jobs: () => undefined, attempt: () => undefined, delayed: () => undefined, overdue: () => undefined } satisfies TicketIssueSignals,
      clock: fakeClock({ now: DUE }),
      csCases: {
        openNotIssued: async (q) => {
          opened.push(`${q.orderId}:${q.issueGeneration}:${q.reason}`);
        },
      },
      csOutbox: jobs,
    });
    await jobs.markOverdue(100);
    expect(await runner.reopenNotIssuedCases()).toEqual({ opened: 1, failed: 0 });
    expect(opened).toEqual([`${w.orderId}:0:DEADLINE_EXCEEDED`]);
    await admin.pool.query('select not_issued_case_opened_at from ticket_issue_job where order_id = $1', [w.orderId]);
    const rows = (await admin.pool.query('select not_issued_case_opened_at from ticket_issue_job where order_id = $1', [w.orderId])).rows as { not_issued_case_opened_at: Date | null }[];
    openedAt.push(rows[0]!.not_issued_case_opened_at === null ? 0 : new Date(rows[0]!.not_issued_case_opened_at).getTime());
    expect(openedAt).toEqual([DUE]);
    expect(await runner.reopenNotIssuedCases()).toEqual({ opened: 0, failed: 0 });
    expect(opened).toHaveLength(1);
  });

  test('F-06-3 T1 P-T39 ② ops가 받지 못하면 연 시각을 비워 두고 다음 호출에 같은 후보를 다시 보낸다', async () => {
    const w = await seed();
    const jobs = jobsAt(DUE);
    let calls = 0;
    const runner = new TicketIssueRunner({
      jobs: jobs as unknown as TicketIssueJobs,
      issuer: { issue: async () => [] },
      log: { stopped: () => undefined, overdue: () => undefined, staleAnswer: () => undefined, runError: () => undefined } satisfies TicketIssueLog,
      signals: { jobs: () => undefined, attempt: () => undefined, delayed: () => undefined, overdue: () => undefined } satisfies TicketIssueSignals,
      clock: fakeClock({ now: DUE }),
      csCases: {
        openNotIssued: async () => {
          calls += 1;
          if (calls === 1) throw new Error('ops down');
        },
      },
      csOutbox: jobs,
    });
    await jobs.markOverdue(100);
    expect(await runner.reopenNotIssuedCases()).toEqual({ opened: 0, failed: 1 });
    expect(await jobs.pendingNotIssuedCases(100)).toEqual([{ orderId: w.orderId, issueGeneration: 0, reason: 'DEADLINE_EXCEEDED' }]);
    expect(await runner.reopenNotIssuedCases()).toEqual({ opened: 1, failed: 0 });
    expect(calls).toBe(2);
    expect(await jobs.pendingNotIssuedCases(100)).toEqual([]);
  });
});
