// F-06-3 T1 결제 뒤 미발권(TICKET_NOT_ISSUED) CS 건 생산자의 실행기 경계 시험(구현 담당, 2026-12-02).
// 정본: docs/features/transfer-refund.md §7.1, ADR-0106, docs/features/payment.md §2 '발권 호출과 재시도 큐의 첫 구현',
// docs/data.md ticket_issue_job. 후보 표시·열기 멱등·실패 뒤 다시 열기·eventKey·HTTP 본문을 메모리 포트로 본다.
import { randomUUID } from 'node:crypto';
import type { ExternalHttpClient } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import {
  HttpTicketNotIssuedNotice,
  TICKET_ISSUE_CASE_BATCH,
  TicketIssueRunner,
  TicketNotIssuedCaseRejected,
  ticketNotIssuedEventKey,
  type TicketIssueJob,
  type TicketIssueJobs,
  type TicketNotIssuedCaseTarget,
} from '../src/modules/booking/index.js';

const NOW = Date.parse('2026-12-02T10:00:00+09:00');
const ORDER = randomUUID();
const OTHER = randomUUID();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const target = (o: Partial<TicketNotIssuedCaseTarget> = {}): TicketNotIssuedCaseTarget => ({
  orderId: ORDER,
  issueGeneration: 0,
  reason: 'DEADLINE_EXCEEDED',
  ...o,
});

class World {
  pending: TicketNotIssuedCaseTarget[] = [];
  opened = new Set<string>();
  openCalls: { orderId: string; issueGeneration: number; reason: string; nowMs: number }[] = [];
  markCalls: string[] = [];
  failOpens = 0;
  readonly signals: string[] = [];
  readonly errors: { what: string; orderId?: string }[] = [];

  readonly csCases = {
    openNotIssued: async (q: { orderId: string; issueGeneration: number; reason: string; nowMs: number }) => {
      this.openCalls.push({ ...q });
      if (this.failOpens > 0) {
        this.failOpens -= 1;
        throw new Error('ops-svc down');
      }
    },
  };

  readonly jobs = {
    pendingNotIssuedCases: async (limit: number) => this.pending.filter((p) => !this.opened.has(`${p.orderId}:${p.issueGeneration}`)).slice(0, limit),
    markNotIssuedCaseOpened: async (orderId: string, nowMs: number) => {
      this.markCalls.push(`${orderId}:${nowMs}`);
      const row = this.pending.find((p) => p.orderId === orderId && !this.opened.has(`${p.orderId}:${p.issueGeneration}`));
      if (!row) return false;
      this.opened.add(`${row.orderId}:${row.issueGeneration}`);
      return true;
    },
    markDelayed: async () => [],
    markOverdue: async () => [ORDER],
    gauges: async () => ({ pending: 0, stopped: 0, oldestAgeSeconds: 0 }),
    claimDue: async () => [] as TicketIssueJob[],
  };

  readonly log = {
    stopped: () => undefined,
    overdue: () => undefined,
    staleAnswer: () => undefined,
    runError: (e: { what: string; orderId?: string }) => this.errors.push({ what: e.what, ...(e.orderId !== undefined ? { orderId: e.orderId } : {}) }),
  };

  readonly signalsPort = {
    jobs: () => undefined,
    attempt: () => undefined,
    delayed: () => undefined,
    overdue: () => undefined,
  };

  readonly clock = { now: () => NOW, monotonicMs: () => NOW };

  runner(caseBatch?: number): TicketIssueRunner {
    return new TicketIssueRunner({
      jobs: this.jobs as unknown as TicketIssueJobs,
      issuer: { issue: async () => [] },
      log: this.log,
      signals: this.signalsPort,
      clock: this.clock,
      csCases: this.csCases,
      csOutbox: { pendingNotIssuedCases: this.jobs.pendingNotIssuedCases, markNotIssuedCaseOpened: this.jobs.markNotIssuedCaseOpened },
      csCaseOpenFailures: { inc: (kind: string) => this.signals.push(kind) },
      ...(caseBatch !== undefined ? { caseBatch } : {}),
    });
  }
}

describe('F-06-3 T1 TICKET_NOT_ISSUED 생산자', () => {
  test('F-06-3 T1 P-T39 ② 후보 하나를 한 번만 열고, ops가 받은 뒤 연 표시를 적어 다시 부르지 않는다', async () => {
    const w = new World();
    w.pending = [target()];
    const runner = w.runner();
    expect(await runner.reopenNotIssuedCases()).toEqual({ opened: 1, failed: 0 });
    expect(w.openCalls).toEqual([{ orderId: ORDER, issueGeneration: 0, reason: 'DEADLINE_EXCEEDED', nowMs: NOW }]);
    expect(w.markCalls).toEqual([`${ORDER}:${NOW}`]);
    expect(await runner.reopenNotIssuedCases()).toEqual({ opened: 0, failed: 0 });
    expect(w.openCalls).toHaveLength(1);
  });

  test('F-06-3 T1 P-T39 ④ 자동 재시도 멈춤(AUTO_RETRY_STOPPED) 신호를 그대로 보내고, 한도까지만 연다', async () => {
    const w = new World();
    w.pending = [target({ reason: 'AUTO_RETRY_STOPPED' }), target({ orderId: OTHER, issueGeneration: 2, reason: 'DEADLINE_EXCEEDED' })];
    const out = await w.runner(1).reopenNotIssuedCases();
    expect(out).toEqual({ opened: 1, failed: 0 });
    expect(w.openCalls).toEqual([{ orderId: ORDER, issueGeneration: 0, reason: 'AUTO_RETRY_STOPPED', nowMs: NOW }]);
    expect(TICKET_ISSUE_CASE_BATCH).toBe(100);
  });

  test('F-06-3 T1 P-T39 ② ops가 받지 못하면 연 표시를 쓰지 않고 지표를 1 올리며, 다음 틱에 다시 연다', async () => {
    const w = new World();
    w.pending = [target()];
    w.failOpens = 1;
    const runner = w.runner();
    expect(await runner.reopenNotIssuedCases()).toEqual({ opened: 0, failed: 1 });
    expect(w.markCalls).toHaveLength(0);
    expect(w.signals).toEqual(['TICKET_NOT_ISSUED']);
    expect(w.errors).toEqual([{ what: 'cases', orderId: ORDER }]);
    expect(await runner.reopenNotIssuedCases()).toEqual({ opened: 1, failed: 0 });
    expect(w.openCalls).toHaveLength(2);
    expect(w.markCalls).toEqual([`${ORDER}:${NOW}`]);
  });

  test('F-06-3 T1 P-T39 ② 발권 실행기 틱이 기한 넘김을 표시한 뒤 같은 틱 끝에서 건을 연다', async () => {
    const w = new World();
    w.pending = [target()];
    const out = await w.runner().tick();
    expect(out).toMatchObject({ claimed: 0, overdue: 1 });
    expect(w.openCalls).toHaveLength(1);
    expect(w.openCalls[0]).toMatchObject({ orderId: ORDER, reason: 'DEADLINE_EXCEEDED' });
  });

  test('F-06-3 T1 P-T39 ② eventKey는 주문·발권 세대마다 고정 UUID이고 세대가 다르면 달라진다', () => {
    expect(ticketNotIssuedEventKey(ORDER)).toMatch(UUID);
    expect(ticketNotIssuedEventKey(ORDER)).toBe(ticketNotIssuedEventKey(ORDER, 0));
    expect(ticketNotIssuedEventKey(ORDER, 1)).not.toBe(ticketNotIssuedEventKey(ORDER, 0));
    expect(ticketNotIssuedEventKey(ORDER, 1)).not.toBe(ticketNotIssuedEventKey(OTHER, 1));
  });
});

describe('F-06-3 T1 TICKET_NOT_ISSUED HTTP 본문', () => {
  const response = (status: number, body: unknown): Response => ({ status, text: async () => JSON.stringify(body) }) as Response;
  const client = (status: number, body: unknown) => {
    const seen: { path?: string; headers?: Record<string, string>; body?: string; timeoutCapMs?: number }[] = [];
    return {
      seen,
      request: async (q: Parameters<ExternalHttpClient['request']>[0]) => {
        seen.push({ path: q.path, ...(q.headers !== undefined ? { headers: q.headers } : {}), ...(typeof q.body === 'string' ? { body: q.body } : {}), ...(q.timeoutCapMs !== undefined ? { timeoutCapMs: q.timeoutCapMs } : {}) });
        return response(status, body);
      },
    };
  };

  test('F-06-3 T1 P-T39 ② kind TICKET_NOT_ISSUED·sourceId 주문 ID·category 신호·eventKey만 보내고 좌석·계정·연락처를 싣지 않는다', async () => {
    const c = client(202, { accepted: true });
    const notice = new HttpTicketNotIssuedNotice(c, 'internal-token');
    await notice.openNotIssued({ orderId: ORDER, issueGeneration: 1, reason: 'DEADLINE_EXCEEDED', nowMs: NOW });
    expect(c.seen).toHaveLength(1);
    expect(c.seen[0]).toMatchObject({
      path: '/internal/v1/cs-cases',
      timeoutCapMs: 5_000,
      headers: { 'content-type': 'application/json', 'x-peaket-internal-token': 'internal-token' },
    });
    expect(JSON.parse(c.seen[0]!.body!)).toEqual({
      eventKey: ticketNotIssuedEventKey(ORDER, 1),
      kind: 'TICKET_NOT_ISSUED',
      sourceId: ORDER,
      category: 'DEADLINE_EXCEEDED',
      createdAt: new Date(NOW).toISOString(),
    });
    expect(c.seen[0]!.body).not.toMatch(/account|seat|phone|email/i);
  });

  test('F-06-3 T1 P-T39 ② ops가 accepted: false나 5xx로 답하면 예외로 알린다(부른 쪽이 다시 연다)', async () => {
    await expect(new HttpTicketNotIssuedNotice(client(202, { accepted: false }), 't').openNotIssued({ orderId: ORDER, issueGeneration: 0, reason: 'AUTO_RETRY_STOPPED', nowMs: NOW })).rejects.toBeInstanceOf(
      TicketNotIssuedCaseRejected,
    );
    await expect(new HttpTicketNotIssuedNotice(client(500, {}), 't').openNotIssued({ orderId: ORDER, issueGeneration: 0, reason: 'DEADLINE_EXCEEDED', nowMs: NOW })).rejects.toMatchObject({ status: 500 });
  });
});
