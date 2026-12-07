// 퍼널 단계 approved 셈(OPS-140-S4-S3, F-01-11-s4). 구현 전 시험(test-first)이다.
// 정본: docs/observability.md §5 '처리량 급감 신호'(지표 funnel_stage_total{event_id, stage}, stage approved는 payment-svc가 낸다).
// 계획: docs/review/plans/F-01-11-s4.md §3.1(FunnelStageSignals: new FunnelStageSignals({ stages }), register(registry), count(eventId, stage),
//       UUID 꼴이 아닌 eventId는 세지 않음, 0으로 미리 만들지 않음)·§3.2 표 approved 줄(결제가 처음 승인으로 끝난 커밋 뒤, 승인 실행기 #finish의
//       outcome approved와 결과 모름 해소. outcome already·거절·재시도·eventId null(굿즈, ADR-0299)은 세지 않음, 셈은 커밋 뒤)·§5.4 S3.
// 시험이 정한 연결 자리:
// - 승인 실행기 PaymentConfirmRunner와 결과 모름 해소 PaymentUnknownResolver의 생성자 인자 객체(deps)에 새 선택지 `funnel`로
//   FunnelStageSignals({ stages: ['approved'] })를 넘긴다. 두 실행기는 한 프로세스에서 같은 객체 하나를 나눠 쓴다(한 레지스트리에 같은 이름 지표를 둘 붙일 수 없다).
// - 시작 파일 src/start.ts(두 실행기를 만드는 유일한 파일)는 그 객체를 하나 만들어 서비스 레지스트리(service.metrics.registry)에 붙이고 두 실행기에 funnel로 넘긴다.
// - 웹훅 길(receive-payment-webhook.ts)은 원장을 바꾸지 않고 다음 단독 조회만 당기므로(그 파일 머리 주석) 셀 자리가 없다. 웹훅이 당긴 조회의 승인은 결과 모름 해소가 센다.
// 저장소·결제사는 기존 시험(payment-confirm-runner.test.ts·payment-unknown-resolver.test.ts)과 같은 경계의 짝 가짜(포트를 implements)다. 실행기·답 판정은 진짜다.
// 값은 서비스 지표 묶음(PlatformMetrics)의 긁기 글에서 funnel_stage_total 줄을 읽어 정확한 값까지 본다.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { fakeClock, type FakeClock, FunnelStageSignals, PlatformMetrics } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { PaymentConfirmRunner } from '../src/modules/payment/application/payment-confirm-runner.js';
import { PaymentUnknownResolver } from '../src/modules/payment/application/payment-unknown-resolver.js';
import type { ConfirmFinish, ConfirmJob, ConfirmTarget, PaymentConfirmOutcome } from '../src/modules/payment/domain/confirm-runner.js';
import type { ConfirmResult, FailureCategory, PaymentGatewayPort, PgCapabilities, PgName, QueryResult } from '../src/modules/payment/domain/payment-gateway.js';
import { PgCallGuards, type PgLimitKind, type PgSaturationReason } from '../src/modules/payment/domain/pg-call-guard.js';
import type {
  FinishConfirmResult,
  MarkConfirmSentResult,
  PaymentConfirmJobs,
  PaymentConfirmLog,
  PaymentConfirmSignals,
  PaymentGateways,
  PaymentUnknownLog,
  PaymentUnknownQueries,
  PaymentUnknownSignals,
  PgCallGuardLog,
  PgCallGuardSignals,
  ResolveUnknownResult,
} from '../src/modules/payment/domain/ports.js';
import type { PaymentUnknownQueryOutcome, ResolvedFinish, UnknownQueryJob } from '../src/modules/payment/domain/unknown-resolver.js';

const NOW = Date.parse('2026-12-08T03:00:00.000Z');
/** 회차 ID(UUID 꼴) */
const E1 = '0193f0a1-7c2e-7a00-8000-0000000000e1';
const E2 = '0193f0a1-7c2e-7a00-8000-0000000000e2';
const pay = (n: number): string => `0193f0a1-7c2e-7a00-8000-${String(n).padStart(12, '0')}`;
const order = (n: number): string => `0193f0a1-7c2e-7a00-8001-${String(n).padStart(12, '0')}`;
const AMOUNT = 77_000;
const APPROVED_AT = '2026-12-08T03:00:04.000Z';
const POD = 'payment-svc-pod-funnel';

// ---- 긁기 글 읽기 ----

interface FunnelLine {
  readonly eventId: string;
  readonly stage: string;
  readonly value: number;
}

/** 긁기 글의 funnel_stage_total 줄(라벨이 event_id·stage 둘뿐인지도 본다) */
async function funnelLines(registry: PlatformMetrics['registry']): Promise<FunnelLine[]> {
  const out: FunnelLine[] = [];
  for (const line of (await registry.metrics()).split('\n')) {
    const m = /^funnel_stage_total\{([^}]*)\} (\S+)$/.exec(line);
    if (!m) continue;
    const labels = Object.fromEntries([...m[1]!.matchAll(/(\w+)="([^"]*)"/g)].map((x) => [x[1]!, x[2]!]));
    expect(Object.keys(labels).sort()).toEqual(['event_id', 'stage']);
    out.push({ eventId: labels.event_id!, stage: labels.stage!, value: Number(m[2]) });
  }
  return out.sort((a, b) => `${a.eventId}/${a.stage}`.localeCompare(`${b.eventId}/${b.stage}`));
}

// ---- 짝 가짜(포트를 implements) ----

/** 승인 명령 저장소. finish 답은 차례대로(없으면 APPLIED), 던질 값은 { throws } */
class FakeConfirmJobs implements PaymentConfirmJobs {
  readonly targets = new Map<string, ConfirmTarget>();
  readonly finished: { paymentId: string; finish: ConfirmFinish }[] = [];
  finishResults: (FinishConfirmResult | { readonly throws: unknown })[] = [];

  async claimDue(): Promise<ConfirmJob[]> {
    return [];
  }
  async claimExpired(): Promise<ConfirmJob[]> {
    return [];
  }
  async hasDue(): Promise<boolean> {
    return false;
  }
  async read(paymentId: string): Promise<ConfirmTarget | undefined> {
    return this.targets.get(paymentId);
  }
  async markSent(): Promise<MarkConfirmSentResult> {
    return 'MARKED';
  }
  async finish(t: ConfirmTarget, finish: ConfirmFinish): Promise<FinishConfirmResult> {
    this.finished.push({ paymentId: t.paymentId, finish });
    const next = this.finishResults.shift() ?? 'APPLIED';
    if (typeof next === 'object') throw next.throws;
    return next;
  }
  async reschedule(): Promise<boolean> {
    return true;
  }
  async dropJob(): Promise<boolean> {
    return true;
  }
  async release(): Promise<boolean> {
    return true;
  }
  async releaseLease(): Promise<boolean> {
    return true;
  }
}

/** 단독 조회 저장소. resolve 답은 차례대로(없으면 APPLIED). 이 시험의 갈래가 부르지 않는 쓰기는 던진다 */
class FakeUnknownQueries implements PaymentUnknownQueries {
  readonly resolved: { paymentId: string; finish: ResolvedFinish }[] = [];
  resolveResults: (ResolveUnknownResult | { readonly throws: unknown })[] = [];

  async claimDueQueries(): Promise<UnknownQueryJob[]> {
    return [];
  }
  async hasDueQueries(): Promise<boolean> {
    return false;
  }
  async rescheduleQuery(): Promise<boolean> {
    return true;
  }
  async markAnomalyLogged(): Promise<boolean> {
    return true;
  }
  async markReversalOverdue(): Promise<boolean> {
    throw new Error('이 시험은 입금 오류 확인을 부르지 않는다');
  }
  async finishReversalCheck(): Promise<boolean> {
    throw new Error('이 시험은 입금 오류 확인을 부르지 않는다');
  }
  async reverseDeposit(): Promise<ResolveUnknownResult> {
    throw new Error('이 시험은 입금 되돌림을 부르지 않는다');
  }
  async closeReversedDeposit(): Promise<ResolveUnknownResult> {
    throw new Error('이 시험은 입금 되돌림을 부르지 않는다');
  }
  async finishLateDepositCheck(): Promise<boolean> {
    throw new Error('이 시험은 늦은 입금 확인을 부르지 않는다');
  }
  async markOverdueBatch(): Promise<string[]> {
    return [];
  }
  async resolve(job: UnknownQueryJob, finish: ResolvedFinish): Promise<ResolveUnknownResult> {
    this.resolved.push({ paymentId: job.paymentId, finish });
    const next = this.resolveResults.shift() ?? 'APPLIED';
    if (typeof next === 'object') throw next.throws;
    return next;
  }
}

/** 시뮬레이터 채널의 결제사. 승인·조회 답은 차례대로 */
class FakeGateway implements PaymentGatewayPort {
  readonly pg: PgName = 'SIMULATOR';
  confirmAnswers: ConfirmResult[] = [];
  queryAnswers: QueryResult[] = [];
  capabilities(): PgCapabilities {
    return { serverConfirm: true, confirmDeadlineMs: 600_000, partialCancel: true, webhookSignature: false, idempotencyRetentionMs: 86_400_000, callsPerSecond: 300, redirectCheckout: false };
  }
  async confirm(c: { orderId: string; paymentRef: string; amount: number; idemKey: string }): Promise<ConfirmResult> {
    const next = this.confirmAnswers.shift();
    if (next === undefined) throw new Error(`승인 답을 정하지 않았다: ${c.orderId}`);
    return next;
  }
  async query(paymentRef: string): Promise<QueryResult> {
    const next = this.queryAnswers.shift();
    if (next === undefined) throw new Error(`조회 답을 정하지 않았다: ${paymentRef}`);
    return next;
  }
  checkout(): never {
    throw new Error('이 시험은 결제창 값을 만들지 않는다');
  }
  listTransactions(): never {
    throw new Error('이 시험은 거래 조회를 부르지 않는다');
  }
  cancel(): never {
    throw new Error('이 시험은 취소하지 않는다');
  }
  parseWebhook(): never {
    throw new Error('이 시험은 웹훅을 읽지 않는다');
  }
}

class FakeGateways implements PaymentGateways {
  constructor(private readonly gateway: FakeGateway) {}
  of(pg: PgName): PaymentGatewayPort | undefined {
    return pg === 'SIMULATOR' ? this.gateway : undefined;
  }
}

class QuietConfirmLog implements PaymentConfirmLog {
  amountMismatch(): void {}
  noAdapter(): void {}
  writeFailed(): void {}
  staleAnswer(): void {}
  runError(): void {}
  pgError(): void {}
}

class QuietConfirmSignals implements PaymentConfirmSignals {
  outcome(_pg: PgName, _outcome: PaymentConfirmOutcome): void {}
  declined(_pg: PgName, _category: FailureCategory): void {}
  callSeconds(_pg: PgName, _seconds: number): void {}
  inFlight(_count: number): void {}
  writeFailure(): void {}
}

class QuietUnknownLog implements PaymentUnknownLog {
  amountMismatch(): void {}
  orderMismatch(): void {}
  cancelledAtPg(): void {}
  lateDeposit(): void {}
  overdue(): void {}
  noAdapter(): void {}
  writeFailed(): void {}
  staleAnswer(): void {}
  depositReversed(): void {}
  reversalUnconfirmed(): void {}
  reversalOverdue(): void {}
  reversalNoTime(): void {}
  runError(): void {}
}

class QuietUnknownSignals implements PaymentUnknownSignals {
  outcome(_pg: PgName, _outcome: PaymentUnknownQueryOutcome): void {}
  overdue(): void {}
  inFlight(_count: number): void {}
  writeFailure(): void {}
}

class QuietGuardSignals implements PgCallGuardSignals {
  throttled(_pg: PgName, _first: boolean): void {}
  limit(_pg: PgName, _kind: PgLimitKind, _value: number): void {}
  inflight(_pg: PgName, _count: number): void {}
  saturated(_pg: PgName, _reason: PgSaturationReason): void {}
}

class QuietGuardLog implements PgCallGuardLog {
  throttledFirst(): void {}
}

// ---- 조립 ----

const target = (n: number, over: Partial<ConfirmTarget> = {}): ConfirmTarget => ({
  paymentId: pay(n),
  orderId: order(n),
  eventId: E1,
  attemptNo: 1,
  pg: 'SIMULATOR',
  paymentRef: `ref-${n}`,
  amount: AMOUNT,
  status: 'ACCEPTED',
  authenticatedAtMs: NOW - 60_000,
  confirmSent: false,
  ...over,
});
const job = (n: number): ConfirmJob => ({ paymentId: pay(n), pg: 'SIMULATOR', attempts: 0, owner: POD, leaseUntilMs: NOW + 75_000, hadPreviousOwner: false });
const unknownJob = (n: number, over: Partial<UnknownQueryJob> = {}): UnknownQueryJob => ({
  paymentId: pay(n),
  orderId: order(n),
  eventId: E1,
  attemptNo: 1,
  pg: 'SIMULATOR',
  paymentRef: `ref-${n}`,
  amount: AMOUNT,
  queryAttempts: 1,
  claimedNextQueryAtMs: NOW + 15_000,
  anomalyLogged: false,
  ...over,
});
const approvedAnswer = (over: Partial<ConfirmResult> = {}): ConfirmResult => ({ outcome: 'APPROVED', paymentRef: 'ref', amount: AMOUNT, approvedAt: APPROVED_AT, ...over });
const found = (n: number, over: Partial<Extract<QueryResult, { kind: 'FOUND' }>> = {}): QueryResult => ({
  kind: 'FOUND',
  paymentRef: `ref-${n}`,
  orderRef: order(n),
  status: 'APPROVED',
  amount: AMOUNT,
  balanceAmount: AMOUNT,
  approvedAt: APPROVED_AT,
  ...over,
});

/** 시작 파일처럼 한 프로세스의 두 실행기가 퍼널 셈 하나를 나눠 쓴다 */
function harness() {
  const clock: FakeClock = fakeClock({ now: NOW });
  const metrics = new PlatformMetrics('payment-svc');
  const funnel = new FunnelStageSignals({ stages: ['approved'] });
  expect(funnel.register(metrics.registry)).toBe(funnel);
  const gateway = new FakeGateway();
  const gateways = new FakeGateways(gateway);
  const guards = new PgCallGuards({ gateways, podCount: 1, clock, signals: new QuietGuardSignals(), log: new QuietGuardLog(), bulkheads: { SIMULATOR: 32 } });
  const jobs = new FakeConfirmJobs();
  const queries = new FakeUnknownQueries();
  const sleeps: number[] = [];
  const runner = new PaymentConfirmRunner({
    jobs,
    gateways,
    guards,
    log: new QuietConfirmLog(),
    signals: new QuietConfirmSignals(),
    clock,
    podId: POD,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    funnel,
  });
  const resolver = new PaymentUnknownResolver({ queries, gateways, guards, log: new QuietUnknownLog(), signals: new QuietUnknownSignals(), clock, funnel });
  return { registry: metrics.registry, gateway, jobs, queries, runner, resolver, sleeps };
}

describe('OPS-140-S4-S3 승인 실행기의 approved 셈', () => {
  test('OPS-140-S4-S3 ① 승인 실행기가 결제를 승인으로 끝내면(outcome approved) 그 회차의 approved가 1 오른다', async () => {
    const h = harness();
    h.jobs.targets.set(pay(1), target(1));
    h.gateway.confirmAnswers = [approvedAnswer()];

    await expect(h.runner.runJob(job(1))).resolves.toEqual({ kind: 'FINISHED', status: 'APPROVED', outcome: 'approved' });
    expect(h.jobs.finished.map((f) => [f.paymentId, f.finish.status])).toEqual([[pay(1), 'APPROVED']]);
    expect(await funnelLines(h.registry)).toEqual([{ eventId: E1, stage: 'approved', value: 1 }]);
  });

  test('OPS-140-S4-S3 ② 결제마다 하나씩 세고 회차는 따로 센다(E1 결제 둘 → 2, E2 결제 하나 → 1)', async () => {
    const h = harness();
    h.jobs.targets.set(pay(1), target(1));
    h.jobs.targets.set(pay(2), target(2));
    h.jobs.targets.set(pay(3), target(3, { eventId: E2 }));
    h.gateway.confirmAnswers = [approvedAnswer(), approvedAnswer(), approvedAnswer()];

    for (const n of [1, 2, 3]) await expect(h.runner.runJob(job(n))).resolves.toEqual({ kind: 'FINISHED', status: 'APPROVED', outcome: 'approved' });
    expect(await funnelLines(h.registry)).toEqual([
      { eventId: E1, stage: 'approved', value: 2 },
      { eventId: E2, stage: 'approved', value: 1 },
    ]);
  });

  test('OPS-140-S4-S3 ③ outcome already(결제사가 이미 승인이라고 답함)는 세지 않는다', async () => {
    const h = harness();
    h.jobs.targets.set(pay(1), target(1));
    h.gateway.confirmAnswers = [approvedAnswer({ outcome: 'ALREADY_APPROVED' })];

    await expect(h.runner.runJob(job(1))).resolves.toEqual({ kind: 'FINISHED', status: 'APPROVED', outcome: 'already' });
    expect(await funnelLines(h.registry)).toEqual([]);
  });

  test('OPS-140-S4-S3 ④ 결제사 거절(FAILED)은 세지 않는다', async () => {
    const h = harness();
    h.jobs.targets.set(pay(1), target(1));
    h.gateway.confirmAnswers = [{ outcome: 'DECLINED', paymentRef: 'ref', failureCategory: 'CARD_DECLINED' }];

    await expect(h.runner.runJob(job(1))).resolves.toEqual({ kind: 'FINISHED', status: 'FAILED', outcome: 'declined' });
    expect(await funnelLines(h.registry)).toEqual([]);
  });

  test('OPS-140-S4-S3 ⑤ 처리 중 답으로 다시 미룬 재시도는 세지 않는다', async () => {
    const h = harness();
    h.jobs.targets.set(pay(1), target(1));
    h.gateway.confirmAnswers = [{ outcome: 'IN_PROGRESS', paymentRef: 'ref' }];

    await expect(h.runner.runJob(job(1))).resolves.toMatchObject({ kind: 'RETRY', outcome: 'in_progress' });
    expect(h.jobs.finished).toEqual([]);
    expect(await funnelLines(h.registry)).toEqual([]);
  });

  test('OPS-140-S4-S3 ⑥ eventId가 null인 굿즈 주문(ADR-0299)은 승인으로 끝나도 세지 않는다', async () => {
    const h = harness();
    h.jobs.targets.set(pay(1), target(1, { eventId: null, orderKind: 'MERCH' }));
    h.gateway.confirmAnswers = [approvedAnswer()];

    await expect(h.runner.runJob(job(1))).resolves.toEqual({ kind: 'FINISHED', status: 'APPROVED', outcome: 'approved' });
    expect(await funnelLines(h.registry)).toEqual([]);
  });

  test('OPS-140-S4-S3 ⑦ 커밋하지 못한 승인은 세지 않는다: 원장이 이미 ACCEPTED가 아니면(STALE) 0, 답 반영이 세 번 다 실패하면 0', async () => {
    const h = harness();
    h.jobs.targets.set(pay(1), target(1));
    h.jobs.targets.set(pay(2), target(2));
    h.gateway.confirmAnswers = [approvedAnswer(), approvedAnswer()];
    h.jobs.finishResults = ['STALE', { throws: new Error('연결 끊김') }, { throws: new Error('연결 끊김') }, { throws: new Error('연결 끊김') }];

    await expect(h.runner.runJob(job(1))).resolves.toEqual({ kind: 'STALE' });
    await expect(h.runner.runJob(job(2))).resolves.toEqual({ kind: 'WRITE_FAILED', stage: 'finish' });
    expect(h.jobs.finished.map((f) => f.paymentId)).toEqual([pay(1), pay(2), pay(2), pay(2)]);
    expect(await funnelLines(h.registry)).toEqual([]);
  });
});

describe('OPS-140-S4-S3 결과 모름 해소의 approved 셈', () => {
  test('OPS-140-S4-S3 ⑧ 승인 실행기가 UNKNOWN으로 남긴 결제를 단독 조회가 처음 승인으로 바꾸면 1이다(UNKNOWN 자체는 세지 않는다)', async () => {
    const h = harness();
    h.jobs.targets.set(pay(1), target(1));
    h.gateway.confirmAnswers = [{ outcome: 'UNKNOWN', paymentRef: 'ref' }];

    await expect(h.runner.runJob(job(1))).resolves.toEqual({ kind: 'FINISHED', status: 'UNKNOWN', outcome: 'unknown' });
    expect(await funnelLines(h.registry)).toEqual([]);

    h.gateway.queryAnswers = [found(1)];
    await expect(h.resolver.runJob(unknownJob(1))).resolves.toEqual({ kind: 'RESOLVED', status: 'APPROVED', outcome: 'approved' });
    expect(h.queries.resolved.map((r) => [r.paymentId, r.finish.status])).toEqual([[pay(1), 'APPROVED']]);
    expect(await funnelLines(h.registry)).toEqual([{ eventId: E1, stage: 'approved', value: 1 }]);
  });

  test('OPS-140-S4-S3 ⑨ 두 실행기의 승인은 같은 시계열에 더해진다(실행기 승인 1 + 해소 승인 1 → 2)', async () => {
    const h = harness();
    h.jobs.targets.set(pay(1), target(1));
    h.gateway.confirmAnswers = [approvedAnswer()];
    h.gateway.queryAnswers = [found(2)];

    await h.runner.runJob(job(1));
    await expect(h.resolver.runJob(unknownJob(2))).resolves.toEqual({ kind: 'RESOLVED', status: 'APPROVED', outcome: 'approved' });
    expect(await funnelLines(h.registry)).toEqual([{ eventId: E1, stage: 'approved', value: 2 }]);
  });

  test('OPS-140-S4-S3 ⑩ 해소가 실패로 끝나거나 아직 처리 중이면 세지 않는다', async () => {
    const h = harness();
    h.gateway.queryAnswers = [found(1, { status: 'FAILED' }), found(2, { status: 'IN_PROGRESS' })];

    await expect(h.resolver.runJob(unknownJob(1))).resolves.toEqual({ kind: 'RESOLVED', status: 'FAILED', outcome: 'failed' });
    await expect(h.resolver.runJob(unknownJob(2))).resolves.toEqual({ kind: 'ASKED_AGAIN', outcome: 'still_processing' });
    expect(await funnelLines(h.registry)).toEqual([]);
  });

  test('OPS-140-S4-S3 ⑪ 해소 쓰기가 커밋되지 않으면(STALE·쓰기 실패) 세지 않는다', async () => {
    const h = harness();
    h.gateway.queryAnswers = [found(1), found(2)];
    h.queries.resolveResults = ['STALE', { throws: new Error('연결 끊김') }];

    await expect(h.resolver.runJob(unknownJob(1))).resolves.toEqual({ kind: 'STALE' });
    await expect(h.resolver.runJob(unknownJob(2))).resolves.toEqual({ kind: 'WRITE_FAILED' });
    expect(h.queries.resolved.map((r) => r.paymentId)).toEqual([pay(1), pay(2)]);
    expect(await funnelLines(h.registry)).toEqual([]);
  });

  test('OPS-140-S4-S3 ⑫ eventId가 null인 굿즈 주문은 해소로 승인돼도 세지 않는다', async () => {
    const h = harness();
    h.gateway.queryAnswers = [found(1)];

    await expect(h.resolver.runJob(unknownJob(1, { eventId: null, orderKind: 'MERCH' }))).resolves.toEqual({ kind: 'RESOLVED', status: 'APPROVED', outcome: 'approved' });
    expect(await funnelLines(h.registry)).toEqual([]);
  });
});

// ---- 시작 파일 조립(소스 경계, services/queue-svc/test/reassess-grpc.test.ts 끝 사례와 같은 꼴) ----

/** 주석을 뺀 시작 파일 글 */
const startSource = (): string =>
  readFileSync(fileURLToPath(new URL('../src/start.ts', import.meta.url)), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((l) => !l.trimStart().startsWith('//'))
    .join('\n');

/** `needle(`로 시작하는 호출의 괄호 안 글(짝 괄호까지). 없으면 undefined */
function callArgs(code: string, needle: string): string | undefined {
  const at = code.indexOf(needle);
  if (at < 0) return undefined;
  const open = at + needle.length - 1;
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    if (code[i] === '(') depth += 1;
    else if (code[i] === ')') {
      depth -= 1;
      if (depth === 0) return code.slice(open + 1, i);
    }
  }
  return undefined;
}

/** 인자 객체가 funnel 키로 그 이름을 넘기는가(이름이 funnel이면 줄인 꼴도 된다) */
const passesFunnel = (args: string, name: string): boolean =>
  new RegExp(String.raw`(?:^|[{,\s])funnel\s*:\s*${name}\b`).test(args) || (name === 'funnel' && /(?:^|[{,\s])funnel\s*(?=[,}])/.test(args));

describe('OPS-140-S4-S3 조립', () => {
  test('OPS-140-S4-S3 ⑬ start.ts는 approved 단계만 가진 퍼널 셈 하나를 서비스 레지스트리에 붙이고 승인 실행기와 결과 모름 해소에 funnel로 넘긴다', () => {
    const code = startSource();
    expect(code.match(/new FunnelStageSignals\(/g)).toHaveLength(1);
    const made = /(?:const|let)\s+(\w+)\s*=\s*new FunnelStageSignals\(\s*\{\s*stages:\s*\[\s*['"]approved['"]\s*\]/.exec(code);
    expect(made?.[1]).toMatch(/^\w+$/);
    const name = made![1]!;
    // 따로 붙이든(name.register(...)) 만들며 잇든(new FunnelStageSignals({...}).register(...)) 서비스 레지스트리여야 한다
    const registered =
      new RegExp(String.raw`\b${name}\.register\(\s*service\.metrics\.registry\s*\)`).test(code) ||
      /new FunnelStageSignals\(\s*\{[^)]*\}\s*\)\s*\.register\(\s*service\.metrics\.registry\s*\)/.test(code);
    expect(registered).toBe(true);
    const runnerArgs = callArgs(code, 'new PaymentConfirmRunner(');
    const resolverArgs = callArgs(code, 'new PaymentUnknownResolver(');
    expect(runnerArgs).toBeTypeOf('string');
    expect(resolverArgs).toBeTypeOf('string');
    expect(passesFunnel(runnerArgs!, name)).toBe(true);
    expect(passesFunnel(resolverArgs!, name)).toBe(true);
  });
});
