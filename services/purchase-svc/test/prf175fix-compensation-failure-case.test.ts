// PRF-175-FIX FX-14 세부 1~3(시험 담당 claude-wave-cs-test-prf175fix, 계획 docs/review/plans/PRF-175-FIX.md §1 D14·§3 'purchase D14'·§4 FX-14).
// 보상이 FAILED로 끝나면 보상 실행기 틱 끝이 실패한 보상마다 ops CS 처리함 '환급 실패' 건을 한 번 연다(ADR-0423 결정 9).
// 정본: payment §2 '보상 세 걸음의 첫 구현' 상태 줄('FAILED는 사람이 확인할 때까지 남는다(CS 처리함 건은 PRF-175)'), transfer-refund §7.1 '환급 실패',
// ADR-0423 결정 9(종류 REFUND_FAILED·category COMPENSATION·대상 주문 ID·createdAt = FAILED 시각, 금액·사유 글 없음, 고정 eventKey,
// 2xx·accepted: true를 받은 행만 연 시각, 그 밖에는 지표 purchase_cs_case_open_failures_total{kind="COMPENSATION_FAILED"} 뒤 다음 틱에 같은 eventKey, 한 틱 100건 [가정],
// 내부 토큰·5초 [가정])·결정 6(지표 뜻), ADR-0400 결정 3(같은 꼴의 건 요청 길).
// 실행기(CompensationRunner)와 HTTP 어댑터는 진짜다. 보상 저장소는 CompensationJobs를 implements한 메모리 짝이고 같은 약속(FAILED이면서 건을 열지 않은 행만, 연 시각 한 번)을
// 운영 짝(DrizzleCompensation)으로 test-int/prf175fix-approval-refund.int.test.ts FX-14 세부 5가 본다. ops는 내부 HTTP 경계라 응답을 정한 대역이다(답의 모양은 ops 받는 층 202 { accepted, caseId }).
// 시험이 정한 공개 면(계획 §3에 이름이 없던 것): booking `HttpCompensationFailureNotice(client, internalToken)`의 `open({ orderId, failedAtMs, nowMs })`,
// `CompensationJobs.pendingFailureCases(limit)`의 답 `{ orderId, failedAtMs }[]`, `CompensationRunnerDeps.failureNotice`·`failures`(inc('COMPENSATION_FAILED')).
// 시험 리뷰 반영(review-fix): TR-08 메모리 짝을 계약 시험표(compensation-failure-contract.ts, 세부 8)로 운영 짝과 묶음, TR-09 한 행 실패가 같은 틱의 다른 행을 막지 않음·accepted false·연결 실패.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { PlatformMetrics, type ExternalRequest } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { PromCsCaseSignals } from '../src/modules/refund/index.js';
import { compensationFailureContract } from './compensation-failure-contract.js';
import {
  CompensationRunner,
  HttpCompensationFailureNotice,
  type CompensationCompleteWriteResult,
  type CompensationJobs,
  type CompensationLog,
  type CompensationSignals,
  type OrderCompensation,
} from '../src/modules/booking/index.js';

interface BodyCase {
  name: string;
  reason: string;
  input: { orderId: string; failedAtMs: number };
  body: Record<string, unknown>;
}
const FIXTURE = JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/compensation-failed-case-body.json', import.meta.url)), 'utf8')) as { nowMs: number; cases: BodyCase[] };
const NOW = FIXTURE.nowMs;

/**
 * 보상 상태 표(order_compensation)의 메모리 짝. 기존 칸(claimDue·fenced·compensated·retry·failed)은 compensation-runner.test.ts의 대역과 같은 모양이고,
 * D14의 두 새 칸은 운영 짝과 같은 약속이다: FAILED이면서 건을 열지 않은 행만 FAILED 시각·주문 ID 차례로 limit개(limit < 1은 RangeError), 연 시각은 한 번만
 */
class MemoryCompensationJobs implements CompensationJobs {
  readonly rows = new Map<string, OrderCompensation & { failureCaseOpenedAtMs?: number }>();
  readonly due: string[] = [];
  /** 장애 주입: 후보 읽기가 DB 오류 */
  failPending: Error | undefined;
  /** 장애 주입: 연 시각 쓰기를 이 횟수만큼 DB 오류로 */
  failMarkOpened = 0;

  add(row: Partial<OrderCompensation> & { orderId: string; status: OrderCompensation['status'] }): void {
    this.rows.set(row.orderId, { reason: 'EVENT_CANCELLED', attempts: 1, startedAtMs: NOW - 3_600_000, updatedAtMs: NOW - 60_000, ...row });
  }

  async candidates(): Promise<readonly string[]> {
    return [];
  }
  async start(): Promise<{ readonly status: 'CREATED' }> {
    return { status: 'CREATED' };
  }
  async claimDue(_limit: number, leaseMs: number, nowMs: number): Promise<readonly OrderCompensation[]> {
    return this.due.splice(0).map((orderId) => {
      const row = { ...this.rows.get(orderId)!, leaseUntilMs: nowMs + leaseMs };
      this.rows.set(orderId, row);
      return row;
    });
  }
  async get(orderId: string): Promise<OrderCompensation | undefined> {
    return this.rows.get(orderId);
  }
  async fenced(input: { readonly orderId: string; readonly nowMs: number }): Promise<boolean> {
    const row = this.rows.get(input.orderId);
    if (!row) return false;
    this.rows.set(input.orderId, { ...row, status: 'FENCED', fencedAtMs: input.nowMs, updatedAtMs: input.nowMs });
    return true;
  }
  async compensated(input: { readonly orderId: string; readonly nowMs: number }): Promise<CompensationCompleteWriteResult> {
    const row = this.rows.get(input.orderId);
    if (!row) return { status: 'LEASE_LOST' };
    this.rows.set(input.orderId, { ...row, status: 'COMPENSATED', compensatedAtMs: input.nowMs, updatedAtMs: input.nowMs });
    return { status: 'COMPENSATED' };
  }
  async retry(): Promise<boolean> {
    return true;
  }
  async failed(input: { readonly orderId: string; readonly code: string; readonly nowMs: number }): Promise<boolean> {
    const row = this.rows.get(input.orderId);
    if (!row) return false;
    this.rows.set(input.orderId, { ...row, status: 'FAILED', lastError: input.code, updatedAtMs: input.nowMs });
    return true;
  }
  async release(): Promise<boolean> {
    return true;
  }
  async gauges(): Promise<{ readonly pending: number; readonly failed: number }> {
    return { pending: 0, failed: 0 };
  }

  async pendingFailureCases(limit: number): Promise<readonly { orderId: string; failedAtMs: number }[]> {
    if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError(`limit은 1 이상의 정수다: ${String(limit)}`);
    if (this.failPending) throw this.failPending;
    return [...this.rows.values()]
      .filter((r) => r.status === 'FAILED' && r.failureCaseOpenedAtMs === undefined)
      .sort((a, b) => a.updatedAtMs - b.updatedAtMs || (a.orderId < b.orderId ? -1 : a.orderId > b.orderId ? 1 : 0))
      .slice(0, limit)
      .map((r) => ({ orderId: r.orderId, failedAtMs: r.updatedAtMs }));
  }
  async markFailureCaseOpened(orderId: string, nowMs: number): Promise<boolean> {
    if (this.failMarkOpened > 0) {
      this.failMarkOpened -= 1;
      throw Object.assign(new Error('connection terminated unexpectedly'), { code: '57P01' });
    }
    const row = this.rows.get(orderId);
    if (!row || row.status !== 'FAILED' || row.failureCaseOpenedAtMs !== undefined) return false;
    this.rows.set(orderId, { ...row, failureCaseOpenedAtMs: nowMs });
    return true;
  }
}

/** ops 답 하나: 상태·본문 글, 또는 요청 함수가 던지는 연결 실패 */
type OpsAnswer = { status: number; text: string } | { throws: Error };
/** ops 내부 HTTP 대역: 받은 요청을 그대로 적고, 답을 차례로 준다(다 쓰면 마지막 답) */
function opsDouble(...answers: OpsAnswer[]) {
  const sent: ExternalRequest[] = [];
  let i = 0;
  const client = {
    request: async (r: ExternalRequest) => {
      sent.push(r);
      const a = answers[Math.min(i, answers.length - 1)]!;
      i += 1;
      if ('throws' in a) throw a.throws;
      return new Response(a.text, { status: a.status });
    },
  };
  return { sent, client, bodies: () => sent.map((r) => JSON.parse(String(r.body)) as Record<string, unknown>) };
}
const ACCEPTED = { status: 202, text: `{"accepted":true,"caseId":"${randomUUID()}"}` };

/** 실제 지표(purchase_cs_case_open_failures_total{kind="COMPENSATION_FAILED"}) */
function failureMetric() {
  const metrics = new PlatformMetrics('purchase-svc');
  const failures = new PromCsCaseSignals().register(metrics.registry);
  const value = async (): Promise<number> => {
    const line = (await metrics.registry.metrics()).split('\n').find((l) => l.startsWith('purchase_cs_case_open_failures_total{kind="COMPENSATION_FAILED"}'));
    return Number(line?.split(' ').at(-1) ?? Number.NaN);
  };
  return { failures, value };
}

/** 실제 보상 실행기(발권 막기·결제 취소 걸음은 기록 대역)에 건 요청 어댑터를 꽂는다 */
function runnerOf(jobs: MemoryCompensationJobs, client: { request(r: ExternalRequest): Promise<Response> }, failures?: PromCsCaseSignals) {
  const steps: string[] = [];
  const runErrors: string[] = [];
  const log: CompensationLog = {
    failed: () => undefined,
    entered: () => undefined,
    stale: () => undefined,
    runError: (q) => void runErrors.push(q.stage),
  };
  const signals: CompensationSignals = { result: () => undefined, jobs: () => undefined };
  // 새 선택 칸(계획 §3 purchase D14)은 따로 만든 값으로 펼친다: 구현 전 조립에도 기존 칸은 그대로다
  const failureWiring = { failureNotice: new HttpCompensationFailureNotice(client, 'it-token'), ...(failures ? { failures } : {}) };
  const runner = new CompensationRunner({
    jobs,
    fence: {
      run: async ({ orderId }) => {
        steps.push(`fence:${orderId}`);
        await jobs.fenced({ orderId, nowMs: NOW });
        return { blocked: true, alreadyEntered: 0 };
      },
    },
    cancel: {
      run: async ({ orderId }) => {
        steps.push(`cancel:${orderId}`);
        await jobs.compensated({ orderId, nowMs: NOW });
      },
    },
    log,
    signals,
    clock: { now: () => NOW },
    ...failureWiring,
  });
  return { runner, steps, runErrors };
}

const seedFixture = (jobs: MemoryCompensationJobs) => {
  for (const c of FIXTURE.cases) jobs.add({ orderId: c.input.orderId, status: 'FAILED', reason: c.reason, updatedAtMs: c.input.failedAtMs, lastError: 'REJECTED' });
};

describe('PRF-175-FIX FX-14 보상 실패 CS 건 요청', () => {
  test('P-T39 ③ PRF-175-FIX FX-14 세부 1 FAILED 보상 둘(사유 EVENT_CANCELLED·EXCEPTION)은 보상 실행기 틱 한 번에 건 요청 둘이고 본문은 짝 표(종류 REFUND_FAILED·category COMPENSATION·대상 주문·createdAt = FAILED 시각·고정 eventKey, 금액·사유 글 없음)와 같으며, 2xx면 연 시각을 적어 다음 틱에는 0이다(ADR-0423 결정 9)', async () => {
    expect(FIXTURE.cases.map((c) => c.reason)).toEqual(['EVENT_CANCELLED', 'EXCEPTION']);
    const jobs = new MemoryCompensationJobs();
    seedFixture(jobs);
    const ops = opsDouble(ACCEPTED);
    const { runner } = runnerOf(jobs, ops.client);
    await runner.tick();
    expect(ops.bodies()).toEqual(FIXTURE.cases.map((c) => c.body));
    for (const r of ops.sent) expect(r).toMatchObject({ method: 'POST', path: '/internal/v1/cs-cases', timeoutCapMs: 5_000, headers: expect.objectContaining({ 'x-peaket-internal-token': 'it-token' }) });
    expect(FIXTURE.cases.map((c) => jobs.rows.get(c.input.orderId)!.failureCaseOpenedAtMs)).toEqual([NOW, NOW]);
    await runner.tick();
    expect(ops.sent).toHaveLength(2);
  });

  test('P-T39 ③ PRF-175-FIX FX-14 세부 2 한 틱은 100건까지다: 열지 않은 FAILED 보상 101건이면 첫 틱 100건·다음 틱 1건·그다음 0건이고 주문마다 한 번씩 연다', async () => {
    const jobs = new MemoryCompensationJobs();
    const ids = Array.from({ length: 101 }, () => randomUUID());
    for (const [i, orderId] of ids.entries()) jobs.add({ orderId, status: 'FAILED', updatedAtMs: NOW - 10_000 + i });
    const ops = opsDouble(ACCEPTED);
    const { runner } = runnerOf(jobs, ops.client);
    await runner.tick();
    expect(ops.sent).toHaveLength(100);
    await runner.tick();
    expect(ops.sent).toHaveLength(101);
    await runner.tick();
    expect(ops.sent).toHaveLength(101);
    expect(new Set(ops.bodies().map((b) => b.sourceId))).toEqual(new Set(ids));
  });

  test.each([
    ['ops 503', { status: 503, text: '{}' }],
    ['내부 토큰 거절 401', { status: 401, text: '{"accepted":true}' }],
    ['2xx인데 JSON 아님', { status: 202, text: 'not-json' }],
    ['2xx인데 accepted 칸 없음', { status: 202, text: `{"caseId":"${randomUUID()}"}` }],
    ['2xx인데 accepted: false', { status: 202, text: '{"accepted":false}' }],
    ['연결 실패(요청 함수가 던짐)', { throws: Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:443'), { code: 'ECONNREFUSED' }) }],
  ] as const)('P-T39 ③ PRF-175-FIX FX-14 세부 3 ops 답이 %s이면 연 시각을 비워 두고 지표 COMPENSATION_FAILED가 0 → 1이며, 다음 틱에 같은 eventKey로 다시 보내 2xx를 받으면 연다', async (_name, answer) => {
    const jobs = new MemoryCompensationJobs();
    const c = FIXTURE.cases[1]!;
    jobs.add({ orderId: c.input.orderId, status: 'FAILED', reason: c.reason, updatedAtMs: c.input.failedAtMs });
    const metric = failureMetric();
    const ops = opsDouble(answer, ACCEPTED);
    const { runner } = runnerOf(jobs, ops.client, metric.failures);
    expect(await metric.value()).toBe(0);
    await runner.tick();
    expect(ops.bodies()).toEqual([c.body]);
    expect(jobs.rows.get(c.input.orderId)!.failureCaseOpenedAtMs).toBeUndefined();
    expect(await metric.value()).toBe(1);
    await runner.tick();
    expect(ops.bodies()).toEqual([c.body, c.body]);
    expect(jobs.rows.get(c.input.orderId)!.failureCaseOpenedAtMs).toBe(NOW);
    expect(await metric.value()).toBe(1);
  });

  test('P-T39 ③ PRF-175-FIX FX-14 세부 3 ops가 받았는데 연 시각 쓰기가 실패하면 연 것으로 두지 않고 다음 틱에 같은 eventKey로 다시 보낸다(ops가 한 건으로 모은다)', async () => {
    const jobs = new MemoryCompensationJobs();
    const c = FIXTURE.cases[0]!;
    jobs.add({ orderId: c.input.orderId, status: 'FAILED', reason: c.reason, updatedAtMs: c.input.failedAtMs });
    jobs.failMarkOpened = 1;
    const ops = opsDouble(ACCEPTED);
    const { runner } = runnerOf(jobs, ops.client);
    await runner.tick();
    expect(jobs.failMarkOpened).toBe(0);
    expect(jobs.rows.get(c.input.orderId)!.failureCaseOpenedAtMs).toBeUndefined();
    await runner.tick();
    expect(ops.bodies()).toEqual([c.body, c.body]);
    expect(jobs.rows.get(c.input.orderId)!.failureCaseOpenedAtMs).toBe(NOW);
  });

  test('P-T39 ③ PRF-175-FIX FX-14 세부 3 후보 읽기가 DB 오류여도 틱은 던지지 않고 같은 틱의 보상 걸음(발권 막기 → 결제 취소)은 그대로 돌며, DB가 돌아오면 다음 틱에 건을 연다', async () => {
    const jobs = new MemoryCompensationJobs();
    const c = FIXTURE.cases[0]!;
    jobs.add({ orderId: c.input.orderId, status: 'FAILED', reason: c.reason, updatedAtMs: c.input.failedAtMs });
    const started = randomUUID();
    jobs.add({ orderId: started, status: 'STARTED', reason: 'EXCEPTION' });
    jobs.due.push(started);
    jobs.failPending = Object.assign(new Error('connection terminated unexpectedly'), { code: '57P01' });
    const ops = opsDouble(ACCEPTED);
    const { runner, steps } = runnerOf(jobs, ops.client);
    await expect(runner.tick()).resolves.toMatchObject({ claimed: 1, compensated: 1 });
    expect(steps).toEqual([`fence:${started}`, `cancel:${started}`]);
    expect(ops.sent).toEqual([]);
    jobs.failPending = undefined;
    await runner.tick();
    expect(ops.bodies()).toEqual([c.body]);
  });
});

// 시험 리뷰 TR-09: 계획 §3 '한 행 실패는 그 행만 다음 틱'. 첫 행에서 던져 틱 끝 열기를 멈추면 뒤 행이 굶는다
describe('PRF-175-FIX FX-14 한 행 실패와 다른 행', () => {
  test('P-T39 ③ PRF-175-FIX FX-14 세부 3 후보 둘에 ops 답이 [503, 202 accepted]면 같은 틱에 요청 둘을 보내 첫 행만 연 시각이 비고 둘째는 열리며, 다음 틱에는 첫 행만 같은 eventKey로 다시 보낸다', async () => {
    const jobs = new MemoryCompensationJobs();
    seedFixture(jobs);
    const [first, second] = FIXTURE.cases;
    const ops = opsDouble({ status: 503, text: '{}' }, ACCEPTED);
    const { runner } = runnerOf(jobs, ops.client);
    await runner.tick();
    expect(ops.bodies()).toEqual([first!.body, second!.body]);
    expect([jobs.rows.get(first!.input.orderId)!.failureCaseOpenedAtMs, jobs.rows.get(second!.input.orderId)!.failureCaseOpenedAtMs]).toEqual([undefined, NOW]);
    await runner.tick();
    expect(ops.bodies()).toEqual([first!.body, second!.body, first!.body]);
    expect(jobs.rows.get(first!.input.orderId)!.failureCaseOpenedAtMs).toBe(NOW);
  });
});

// 시험 리뷰 TR-08: 운영 짝(DrizzleCompensation)과 같은 계약 시험표를 메모리 짝에 돌린다
let contractJobs = new MemoryCompensationJobs();
compensationFailureContract('메모리 짝', {
  store: () => (contractJobs = new MemoryCompensationJobs()),
  seed: async (status, atMs) => {
    const orderId = randomUUID();
    contractJobs.add({ orderId, status, reason: 'EXCEPTION', updatedAtMs: atMs });
    return orderId;
  },
});
