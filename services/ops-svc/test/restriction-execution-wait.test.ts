// 예매 제한 승인이 두 곳 반영을 기다려 Done이 되고, 처리 기한(실행 시작 + 1영업일) 뒤 실행 실패가 되는 시험(F-06-4 남은 몫 2026-12-04, GAT-310, ADR-0422 결정 1).
// 정본: docs/features/transfer-refund.md §7.2 T14~T16(두 서비스가 모두 반영해야 Done, 하나라도 실패하면 작업 워커가 다시 보내고 처리 기한 1영업일 안에 끝나지 않으면 T15),
// §7.1 '승인 업무 실행 실패' 행(예매 제한·해제는 1영업일), §7.4 '이용 제한'(identity SetRestrictedCiHold가 먼저 성공한 뒤 걸고 알린다), §11 R-T34 ④⑤,
// ADR-0364 결정 1(영업일 달력)·결정 5(운영 쪽 실패 건의 나눔)·결정 6(다시 승인이 성공하면 시스템이 닫음), ADR-0422 결정 1.
// 실제 FraudActions·RestrictionDispatch·CS 처리함(csCaseKit, CsApprovalFailureCases)을 돌리고, 저장소는 포트를 구현한 메모리 판(MemoryFraudRestrictions·
// MemoryFraudApprovalStore·MemoryInvestigationStore·MemoryCsCaseStore)이다. queue·purchase·identity·알림·라벨·증거·화면 사본은 다른 서비스 경계라 같은 포트를 구현한 대역이다.
// 같은 흐름의 PostgreSQL 판(approval_request.execution_due_at·실제 queue·purchase gRPC)은 test-int/restriction-execution.int.test.ts가 본다.
// 시각: 실행은 금 2026-12-04 15:00 KST이고, 시험 달력은 월 2026-12-07을 공휴일로 둔다(실제 공휴일에 기대지 않는다). 그래서 처리 기한은 화 2026-12-08 15:00 KST다
// (주말만 빼면 월 15:00이 되어 달력을 쓰지 않는 결함이 드러난다).
// 판 번호는 앞선 제한(판 9)이 있는 계정이라 9 → 10 → 11을 지난다(글로 견주는 결함을 잡는다).
// 이름 꼴(시험 리뷰 TR-02·10): ID + 이 시험이 덮는 정본 번호 하나 + 원 숫자가 아닌 시험 번호 '세부 N'(장부는 ID 뒤에 이어진 원 숫자를 모두 세부로 읽는다).
// 시험 리뷰 뒤 보탬(ADR-0422 결정 1, 계획 3086bc44e): 미룬 일은 DONE과 한 트랜잭션 뒤 커밋 뒤 한 번만(실패는 메모만), 계정 여럿은 identity를 먼저 모두,
// 다시 승인(T16)은 승인 만료 due_at 전까지(정각부터 409 approval-not-pending), 마무리는 한 바퀴에 execution_due_at 차례로 50개 [가정].
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, test } from 'vitest';
import { MemoryAuditChain } from '../src/modules/audit/index.js';
import { MemoryOpsAlertStore } from '../src/modules/alerts/index.js';
import { MemoryCsCaseStore, csCaseKit, parseHolidayCalendar, type CsCaseKit } from '../src/modules/cases/index.js';
import {
  FraudActions,
  MemoryFraudApprovalStore,
  MemoryFraudRestrictions,
  MemoryInvestigationStore,
  RestrictionDispatch,
  type FraudBookingRestrictionView,
  type FraudCaseNotifier,
  type FraudCaseRecord,
  type FraudClusterMemberRecord,
  type FraudIdentityHold,
  type FraudLabels,
  type FraudRestrictionCopies,
} from '../src/modules/investigations/index.js';
import { caseRequest, csHarness, type CsHarness } from './cs-support.js';

const kst = (s: string): number => Date.parse(`${s}+09:00`);
const SEC = 1_000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/** 조치 요청: 금 14:00 KST */
const REQUESTED = kst('2026-12-04T14:00:00');
/** 승인(실행 시작): 금 15:00 KST */
const EXEC = kst('2026-12-04T15:00:00');
/** 처리 기한: 실행 시작 + 1영업일(토·일·월 공휴일을 넘긴 화 15:00 KST) */
const DUE = kst('2026-12-08T15:00:00');
/** 기한 정각에 연 실행 실패 건의 결과 기한: 연 때 + 1영업일(수 15:00 KST) */
const FAILURE_CASE_DUE = kst('2026-12-09T15:00:00');
const HOLIDAYS = ['2026-12-07'];
/** 조치 승인 업무 만료: 요청 + 5영업일 [가정, §3.2 이용 제한](화·수·목·금·월) */
const APPROVAL_DUE = kst('2026-12-14T14:00:00');
const UNAVAILABLE = 14;

const CASE = '0194b240-0000-7000-8000-000000000101';
const OTHER_CASE = '0194b240-0000-7000-8000-000000000102';
const EVENT = '0194b240-0000-7000-8000-000000000103';
const A1 = '0194b240-0000-7000-8000-000000000111';
const A2 = '0194b240-0000-7000-8000-000000000112';
const OLD_RESTRICTION = '0194b240-0000-7000-8000-000000000131';
const REQUESTER = '0194b240-0000-7000-8000-000000000121';
const APPROVER = '0194b240-0000-7000-8000-000000000122';
const iso = (ms: number) => new Date(ms).toISOString();
const grpcError = (code: number) => Object.assign(new Error(`grpc ${code}`), { code });

/** 조건으로 기다리는 문: 호출이 문에 닿으면 entered가 풀리고, open() 전까지 그 호출을 붙잡는다 */
class Gate {
  #enter!: () => void;
  #release!: () => void;
  readonly entered = new Promise<void>((r) => (this.#enter = r));
  readonly #released = new Promise<void>((r) => (this.#release = r));
  async pass(): Promise<void> {
    this.#enter();
    await this.#released;
  }
  open(): void {
    this.#release();
  }
}

type Copy = { accountId: string; restrictionId: string; state: 'ACTIVE' | 'LIFTED'; version: number; untilMs: number };

/** 받는 쪽 사본(q:rst·s:rst) 대역: 판이 지금 값보다 클 때만 바꾼다(queue·purchase SetBookingRestriction 규칙) */
class CopyReceiver implements FraudRestrictionCopies {
  readonly copies = new Map<string, Copy>();
  fail: number[] = [];
  /** 켜면 부를 때마다 UNAVAILABLE(서비스가 내려간 상태) */
  down = false;
  calls = 0;
  gate: Gate | undefined;
  async set(i: { accountId: string; caseId?: string; restrictionId: string; state: 'ACTIVE' | 'LIFTED'; version: number; untilMs: number }): Promise<void> {
    this.calls += 1;
    const g = this.gate;
    if (g) {
      this.gate = undefined;
      await g.pass();
    }
    if (this.down) throw grpcError(UNAVAILABLE);
    const code = this.fail.shift();
    if (code !== undefined) throw grpcError(code);
    const cur = this.copies.get(i.accountId);
    if (!cur || cur.version < i.version) this.copies.set(i.accountId, { accountId: i.accountId, restrictionId: i.restrictionId, state: i.state, version: i.version, untilMs: i.untilMs });
  }
}

/** identity-svc SetRestrictedCiHold 대역(장애 주입은 다음 호출 하나를 UNAVAILABLE로 끊는다) */
class IdentityHold implements FraudIdentityHold {
  readonly calls: string[] = [];
  failNext = false;
  /** 이 계정의 다음 호출 하나를 끊는다 */
  readonly failFor = new Set<string>();
  async restrict(i: { accountId: string; caseId: string; version: number; untilMs: number }): Promise<void> {
    this.calls.push(`RESTRICT:${i.accountId}`);
    if (this.failNext || this.failFor.delete(i.accountId)) {
      this.failNext = false;
      throw grpcError(UNAVAILABLE);
    }
  }
  async lift(i: { accountId: string; caseId: string; version: number }): Promise<void> {
    this.calls.push(`LIFT:${i.accountId}`);
  }
}

class Notices implements FraudCaseNotifier {
  readonly actions: string[] = [];
  readonly lifted: string[] = [];
  /** 조치 알림을 부른 횟수(실패 포함) */
  actionAttempts = 0;
  failNextAction = false;
  async holderNotice(): Promise<void> {}
  async actionNotice(i: { accountId: string; action: string }): Promise<void> {
    this.actionAttempts += 1;
    if (this.failNextAction) {
      this.failNextAction = false;
      throw new Error('core notify 장애 주입');
    }
    this.actions.push(`${i.action}:${i.accountId}`);
  }
  async holderResult(): Promise<void> {}
  async objectionDecided(): Promise<void> {}
  async restrictionLifted(i: { accountId: string }): Promise<void> {
    this.lifted.push(i.accountId);
  }
  async transferLockReleased(): Promise<void> {}
  async deadlineNotice(): Promise<void> {}
}

class Labels implements FraudLabels {
  readonly calls: string[] = [];
  async apply(i: { accountIds: readonly string[]; label: string }): Promise<void> {
    this.calls.push(`${i.label}:${i.accountIds.join(',')}`);
  }
}

class Views implements FraudBookingRestrictionView {
  readonly sent: Array<{ accountId: string; state: string; version: number; reasonCode: string }> = [];
  failNext = false;
  async set(i: { accountId: string; restrictionId: string; reasonCode: string; state: 'ACTIVE' | 'LIFTED'; version: number }): Promise<void> {
    if (this.failNext) {
      this.failNext = false;
      throw new Error('core 화면용 사본 장애 주입');
    }
    this.sent.push({ accountId: i.accountId, state: i.state, version: i.version, reasonCode: i.reasonCode });
  }
}

const memberOf = (accountId: string, o: Partial<FraudClusterMemberRecord> = {}): FraudClusterMemberRecord => ({
  accountId,
  ticketCount: 1,
  signals: ['LINK_GRAPH'],
  addedBy: 'SYSTEM',
  removedAtMs: null,
  appealResult: 'REJECTED',
  appealDueAtMs: REQUESTED - HOUR,
  lockExpiresAtMs: null,
  objectionResult: 'NONE',
  ...o,
});

const caseOf = (caseId = CASE, accounts: readonly string[] = [A1]): FraudCaseRecord => ({
  caseId,
  eventId: EVENT,
  clusterId: randomUUID(),
  status: 'APPEAL_PENDING',
  reasonCategory: 'MACRO_BOT',
  assigneeId: REQUESTER,
  cancelDeadlineAtMs: REQUESTED + 20 * DAY,
  appealDueAtMs: REQUESTED - HOUR,
  approvalId: null,
  investigatorOpinion: null,
  outcomeLabel: null,
  version: 1,
  createdAtMs: REQUESTED - DAY,
  closedAtMs: null,
  members: accounts.map((a) => memberOf(a)),
  events: [{ seq: 1, kind: 'CREATED', actorId: REQUESTER, note: null, detail: null, occurredAtMs: REQUESTED - DAY }],
});

/**
 * 한 벌: 저장소는 프로세스 밖(DB)에 있는 것으로 보고, actionsOf()가 같은 저장소로 새 FraudActions·RestrictionDispatch를 만든다(재시작 흉내).
 * priorVersion이면 그 계정에 다른 사건의 옛 제한(판 8 → 풀림 9)을 먼저 둬서 새 제한이 판 10이 된다.
 */
const harness = async (o: { priorVersion?: boolean; accounts?: readonly string[] } = {}) => {
  let now = REQUESTED;
  const clock = { now: () => now, set: (t: number) => void (now = t) };
  const calendar = parseHolidayCalendar(JSON.stringify(HOLIDAYS));
  const store = new MemoryInvestigationStore();
  await store.putCase(caseOf(CASE, o.accounts));
  const approvals = new MemoryFraudApprovalStore(store);
  const rows = new MemoryFraudRestrictions(() => now);
  if (o.priorVersion) {
    await rows.restrict({ accountId: A1, caseId: OTHER_CASE, restrictionId: OLD_RESTRICTION, version: 8, untilMs: REQUESTED + DAY, actedBy: APPROVER, nowMs: REQUESTED - 30 * DAY });
    await rows.lift({ accountId: A1, caseId: OTHER_CASE, restrictionId: OLD_RESTRICTION, version: 9, actedBy: APPROVER, nowMs: REQUESTED - 20 * DAY });
  }
  const queue = new CopyReceiver();
  const purchase = new CopyReceiver();
  const identity = new IdentityHold();
  const notices = new Notices();
  const labels = new Labels();
  const views = new Views();
  const evidence: string[] = [];
  const cases: CsCaseKit = csCaseKit({ store: new MemoryCsCaseStore(new MemoryAuditChain()), alerts: new MemoryOpsAlertStore(), calendar });
  const actionsOf = () =>
    new FraudActions({
      store,
      approvals,
      schedule: { get: async () => undefined },
      restrictions: { identity, queue, purchase, view: views, activeForCase: (caseId) => rows.activeForCase(caseId) },
      restrictionRows: rows,
      restrictionDispatch: new RestrictionDispatch({ store: rows, copies: { queue, purchase } }),
      locks: { set: async () => ({ lockedTicketCount: 0, withdrawnOfferCount: 0, holders: [] }), release: async () => undefined },
      labels,
      notifier: notices,
      evidence: { autoCreate: async (i: { caseId: string }) => void evidence.push(i.caseId) },
      approverIdentity: { designations: async () => [], recentlyRevoked: async () => [] },
      reauth: { verify: async () => ({ accountId: APPROVER, factors: ['TOTP'] }) },
      calendar,
      // ADR-0422 결정 1: 처리 기한 뒤 FAILED가 되면 승인 업무 실행 실패 건을 연다(실제 CS 처리함)
      failureCases: cases.approvalFailures,
      now: () => now,
    });
  const actions = actionsOf();
  const request = async (body: { fraudAction: 'RESTRICT' | 'LIFT_RESTRICTION'; accountIds: string[]; reason: string; restrictionEndsAt?: string }, by: FraudActions = actions, caseId = CASE) =>
    String((await by.request({ accountId: REQUESTER, role: 'cs_lead' }, caseId, { accountRef: REQUESTER, operation: 'FRAUD_ACTION_REQUEST', key: randomUUID(), requestHash: new Uint8Array([1]) }, body)).approvalId);
  /** 다른 사건 하나(계정 하나)를 더 둔다(한 사건의 열린 조치 요청 하나 규칙 때문에 승인 여럿은 사건 여럿이다) */
  const addCase = (caseId: string, accountId: string) => store.putCase(caseOf(caseId, [accountId]));
  const approve = async (approvalId: string, by: FraudActions = actions) => {
    await approvals.recordSummaryView({ approvalId, adminAccountId: APPROVER, nowMs: now });
    return by.approve(approvalId, { accountId: APPROVER, sessionId: 'session', role: 'commander' }, 'reauth-token', { reason: '근거' });
  };
  /** 작업 워커 한 바퀴(RestrictionDispatchJob): 보낼 사본을 보낸 뒤 기다리는 제한 승인을 마무리한다 */
  const tick = async (t: number, by: FraudActions = actions) => {
    clock.set(t);
    await by.dispatchRestrictions(t);
    return by.settleRestrictionExecutions(t);
  };
  // 구현 시험 이의 8: 세부 22는 두 바퀴에 걸친 51건을 세므로 시험이 읽는 한도는 그보다 커야 한다(51번째를 못 보면 시험 결함)
  const failureCases = async () =>
    (await cases.store.list({ statuses: ['OPEN', 'IN_PROGRESS', 'RESOLVED'], kinds: ['APPROVAL_EXECUTION_FAILED'], limit: 100 })).map((c) => ({
      targetRef: c.targetRef,
      category: c.category,
      status: c.status,
      resultDueAtMs: c.resultDueAtMs,
    }));
  const restrict = async (accountIds: string[] = [A1]) => {
    clock.set(REQUESTED);
    const id = await request({ fraudAction: 'RESTRICT', accountIds, reason: '봇', restrictionEndsAt: iso(EXEC + 40 * DAY) });
    clock.set(EXEC);
    return id;
  };
  return { clock, store, approvals, rows, queue, purchase, identity, notices, labels, views, evidence, cases, actionsOf, actions, request, addCase, approve, tick, failureCases, restrict };
};

const newEventsOf = (c: FraudCaseRecord, afterSeq: number) => c.events.filter((e) => e.seq > afterSeq);

describe('R-T34 ⑤ 바로 보내기에서 못 한 반영은 작업 워커를 기다렸다가 Done이 된다(ADR-0422 결정 1)', () => {
  test('R-T34 ⑤ 세부 5 purchase가 한 번 실패하면 승인은 EXECUTING이고 사건·알림·라벨·증거·화면 사본·실패 건은 그대로다. 다음 바퀴에 반영되면 DONE·사건 ACTIONED·조치 알림 계정마다 한 번이다', async () => {
    const h = await harness({ priorVersion: true });
    const approvalId = await h.restrict();
    const before = (await h.store.getCase(CASE))!;
    h.purchase.fail = [UNAVAILABLE];
    const out = await h.approve(approvalId);
    expect([out.status, out.closeReason]).toEqual(['EXECUTING', null]);

    // 미룬 일은 하나도 하지 않았다: 사건 상태 그대로, 기록은 ACTION_APPROVED(approved·waiting) 하나
    const waiting = (await h.store.getCase(CASE))!;
    expect(waiting.status).toBe(before.status);
    expect(newEventsOf(waiting, before.events.at(-1)!.seq).map((e) => [e.kind, e.detail?.approved, e.detail?.waiting])).toEqual([['ACTION_APPROVED', true, true]]);
    expect([h.notices.actions, h.labels.calls, h.evidence, h.views.sent, await h.failureCases()]).toEqual([[], [], [], [], []]);
    // queue는 반영(판 10), purchase는 아직
    const [row] = await h.rows.activeForCase(CASE);
    expect(row).toMatchObject({ accountId: A1, version: 10, untilMs: EXEC + 40 * DAY });
    expect(h.queue.copies.get(A1)).toEqual({ accountId: A1, restrictionId: row!.restrictionId, state: 'ACTIVE', version: 10, untilMs: EXEC + 40 * DAY });
    expect(h.purchase.copies.has(A1)).toBe(false);

    // 다시 보낼 시각(10초 뒤) 전 바퀴는 기다림이다
    expect(await h.tick(EXEC + 9 * SEC)).toEqual({ done: 0, waiting: 1, failed: 0 });
    expect((await h.approvals.get(approvalId))!.status).toBe('EXECUTING');

    expect(await h.tick(EXEC + 10 * SEC)).toEqual({ done: 1, waiting: 0, failed: 0 });
    expect(h.purchase.copies.get(A1)).toEqual(h.queue.copies.get(A1));
    expect((await h.approvals.get(approvalId))).toMatchObject({ status: 'DONE', closeReason: null });
    expect((await h.store.getCase(CASE))!.status).toBe('ACTIONED');
    expect(h.notices.actions).toEqual([`RESTRICT:${A1}`]);
    expect(h.labels.calls).toEqual([`BOT:${A1}`]);
    expect(h.evidence).toEqual([CASE]);
    expect(h.views.sent).toEqual([{ accountId: A1, state: 'ACTIVE', version: 10, reasonCode: 'FRAUD' }]);
    expect(await h.failureCases()).toEqual([]);
    // 끝난 승인은 다음 바퀴에 다시 세지 않는다(알림 한 번)
    expect(await h.tick(EXEC + MIN)).toEqual({ done: 0, waiting: 0, failed: 0 });
    expect(h.notices.actions).toEqual([`RESTRICT:${A1}`]);
  });

  test('R-T34 ⑤ 세부 6 처리 기한 − 1ms 바퀴는 EXECUTING이고, 기한 정각 바퀴는 FAILED(EXECUTION_DEADLINE)·FRAUD_ACTION 실행 실패 건 하나(결과 기한 = 연 때 + 1영업일)다. 한 바퀴 더 돌아도 건은 하나다', async () => {
    const h = await harness();
    const approvalId = await h.restrict();
    h.purchase.fail = Array.from({ length: 30 }, () => UNAVAILABLE);
    expect((await h.approve(approvalId)).status).toBe('EXECUTING');

    expect(await h.tick(DUE - 1)).toEqual({ done: 0, waiting: 1, failed: 0 });
    expect((await h.approvals.get(approvalId))).toMatchObject({ status: 'EXECUTING', closeReason: null });
    expect(await h.failureCases()).toEqual([]);

    expect(await h.tick(DUE)).toEqual({ done: 0, waiting: 0, failed: 1 });
    expect((await h.approvals.get(approvalId))).toMatchObject({ status: 'FAILED', closeReason: 'EXECUTION_DEADLINE' });
    expect(await h.failureCases()).toEqual([{ targetRef: approvalId, category: 'FRAUD_ACTION', status: 'OPEN', resultDueAtMs: FAILURE_CASE_DUE }]);
    // 실패면 걸고 알리지 않는다
    expect([h.notices.actions, h.labels.calls, h.evidence, h.views.sent]).toEqual([[], [], [], []]);

    expect(await h.tick(DUE + 10 * MIN)).toEqual({ done: 0, waiting: 0, failed: 0 });
    expect(await h.failureCases()).toHaveLength(1);
  });

  test('R-T34 ⑤ 세부 6 반대로 처리 기한 − 1ms 바퀴에 반영되면 DONE이고 실행 실패 건은 없다', async () => {
    const h = await harness();
    const approvalId = await h.restrict();
    h.purchase.fail = [UNAVAILABLE];
    expect((await h.approve(approvalId)).status).toBe('EXECUTING');
    expect(await h.tick(DUE - 1)).toEqual({ done: 1, waiting: 0, failed: 0 });
    expect((await h.approvals.get(approvalId))!.status).toBe('DONE');
    expect(await h.tick(DUE)).toEqual({ done: 0, waiting: 0, failed: 0 });
    expect(await h.failureCases()).toEqual([]);
    expect(h.notices.actions).toEqual([`RESTRICT:${A1}`]);
  });

  test('R-T34 ⑤ 세부 7 되돌림: FAILED 뒤 작업 워커가 반영해도 승인은 FAILED·실패 건은 열린 채이고, commander가 다시 승인하면 같은 제한 ID·같은 판으로 바로 DONE이며 실패 건은 시스템이 닫는다', async () => {
    const h = await harness({ priorVersion: true });
    const approvalId = await h.restrict();
    h.purchase.fail = Array.from({ length: 30 }, () => UNAVAILABLE);
    await h.approve(approvalId);
    await h.tick(DUE);
    expect((await h.approvals.get(approvalId))!.status).toBe('FAILED');
    const [row] = await h.rows.activeForCase(CASE);
    expect(row).toMatchObject({ version: 10 });

    // purchase가 살아나 작업 워커가 사본을 반영한다. T15 뒤라 승인은 그대로다
    h.purchase.fail = [];
    expect(await h.tick(DUE + 10 * MIN)).toEqual({ done: 0, waiting: 0, failed: 0 });
    expect(h.purchase.copies.get(A1)).toMatchObject({ restrictionId: row!.restrictionId, state: 'ACTIVE', version: 10 });
    expect((await h.approvals.get(approvalId))!.status).toBe('FAILED');
    expect((await h.failureCases()).map((c) => c.status)).toEqual(['OPEN']);
    expect(h.notices.actions).toEqual([]);

    // T16: 다시 승인. 다시 승인 기간은 승인 만료 due_at(요청 + 5영업일 = APPROVAL_DUE) 전까지라 DUE + 1시간은 그 안이다(세부 19가 경계를 본다)
    h.clock.set(DUE + HOUR);
    const again = await h.approve(approvalId);
    expect(again.status).toBe('DONE');
    const after = await h.rows.activeForCase(CASE);
    expect(after.map((r) => [r.restrictionId, r.version])).toEqual([[row!.restrictionId, 10]]);
    expect((await h.rows.dispatchRowsOf(A1)).map((r) => [r.target, r.restrictionId, r.version, r.state])).toEqual([
      ['QUEUE', row!.restrictionId, 10, 'APPLIED'],
      ['PURCHASE', row!.restrictionId, 10, 'APPLIED'],
    ]);
    expect((await h.failureCases()).map((c) => [c.targetRef, c.status])).toEqual([[approvalId, 'RESOLVED']]);
    expect((await h.store.getCase(CASE))!.status).toBe('ACTIONED');
    expect(h.notices.actions).toEqual([`RESTRICT:${A1}`]);
  });

  test('R-T34 ⑤ 세부 8 재시작 흉내: 승인한 인스턴스를 버리고 같은 저장소로 만든 새 인스턴스의 바퀴가 DONE으로 끝내고, 또 새 인스턴스의 다시 실행도 같은 제한 ID·판이다', async () => {
    // 기다림 → 새 인스턴스가 마무리
    const h = await harness({ priorVersion: true });
    const approvalId = await h.restrict();
    h.purchase.fail = [UNAVAILABLE];
    expect((await h.approve(approvalId)).status).toBe('EXECUTING');
    const restarted = h.actionsOf();
    expect(await h.tick(EXEC + 10 * SEC, restarted)).toEqual({ done: 1, waiting: 0, failed: 0 });
    expect((await h.approvals.get(approvalId))!.status).toBe('DONE');
    expect(h.notices.actions).toEqual([`RESTRICT:${A1}`]);

    // 기한 뒤 FAILED → 메모리에 실행 기록이 없는 새 인스턴스가 다시 실행해도 DB의 제한 행(approval_id)으로 같은 제한 ID·판을 쓴다
    const g = await harness({ priorVersion: true });
    const second = await g.restrict();
    g.purchase.fail = Array.from({ length: 30 }, () => UNAVAILABLE);
    await g.approve(second);
    await g.tick(DUE, g.actionsOf());
    expect((await g.approvals.get(second))!.status).toBe('FAILED');
    const [row] = await g.rows.activeForCase(CASE);
    g.purchase.fail = [];
    g.clock.set(DUE + HOUR);
    const fresh = g.actionsOf();
    expect((await g.approve(second, fresh)).status).toBe('DONE');
    expect((await g.rows.activeForCase(CASE)).map((r) => [r.restrictionId, r.version])).toEqual([[row!.restrictionId, 10]]);
    expect(g.purchase.copies.get(A1)).toMatchObject({ restrictionId: row!.restrictionId, version: 10 });
    expect((await g.failureCases()).map((c) => c.status)).toEqual(['RESOLVED']);
  });

  test('R-T34 ⑤ 세부 9 장애 주입: identity SetRestrictedCiHold가 실패하면 제한 행·보낼 사본이 없고, 작업 워커 바퀴 뒤에도 queue·purchase 호출이 0이며 승인은 FAILED이고 실행 실패 건 하나다', async () => {
    const h = await harness();
    const approvalId = await h.restrict();
    h.identity.failNext = true;
    const out = await h.approve(approvalId);
    expect(out.status).toBe('FAILED');
    expect(h.identity.calls).toEqual([`RESTRICT:${A1}`]);
    // 끊긴 자리(identity) 뒤의 쓰기가 실제로 없었다
    expect(await h.rows.activeForCase(CASE)).toEqual([]);
    expect(await h.rows.dispatchRowsOf(A1)).toEqual([]);
    expect(await h.tick(EXEC + 10 * SEC)).toEqual({ done: 0, waiting: 0, failed: 0 });
    expect(await h.tick(EXEC + 10 * MIN)).toEqual({ done: 0, waiting: 0, failed: 0 });
    expect([h.queue.calls, h.purchase.calls]).toEqual([0, 0]);
    expect([h.queue.copies.size, h.purchase.copies.size]).toEqual([0, 0]);
    expect((await h.approvals.get(approvalId))!.status).toBe('FAILED');
    expect(h.notices.actions).toEqual([]);
    // T15: 실패는 CS 처리함 '승인 업무 실행 실패'(결과 기한 = 연 때 + 1영업일)
    expect(await h.failureCases()).toEqual([{ targetRef: approvalId, category: 'FRAUD_ACTION', status: 'OPEN', resultDueAtMs: DUE }]);
  });

  test('R-T34 ⑤ 세부 10 겹친 가드(마무리 둘): 반영된 기다림 승인을 두 바퀴가 함께 마무리해도 DONE 한 번·조치 알림·라벨·증거·화면 사본 한 번이다', async () => {
    const h = await harness();
    const approvalId = await h.restrict();
    h.purchase.fail = [UNAVAILABLE];
    await h.approve(approvalId);
    h.clock.set(EXEC + 10 * SEC);
    await h.actions.dispatchRestrictions(EXEC + 10 * SEC);
    const other = h.actionsOf();
    const [a, b] = await Promise.all([h.actions.settleRestrictionExecutions(EXEC + 10 * SEC), other.settleRestrictionExecutions(EXEC + 10 * SEC)]);
    expect(a.done + b.done).toBe(1);
    expect(a.failed + b.failed).toBe(0);
    expect((await h.approvals.get(approvalId))!.status).toBe('DONE');
    expect([h.notices.actions, h.labels.calls, h.evidence, h.views.sent.length]).toEqual([[`RESTRICT:${A1}`], [`BOT:${A1}`], [CASE], 1]);
  });

  test('R-T34 ⑤ 세부 10 겹친 가드(다시 승인과 마무리): 기한 뒤 다시 승인이 purchase 반영을 기다리는 사이 바퀴가 돌아도 그 승인을 FAILED로 되돌리지 않는다(다시 실행의 기한은 다시 실행한 때 + 1영업일). 끝나면 DONE 한 번이다', async () => {
    const h = await harness();
    const approvalId = await h.restrict();
    h.purchase.fail = Array.from({ length: 30 }, () => UNAVAILABLE);
    await h.approve(approvalId);
    await h.tick(DUE);
    expect((await h.approvals.get(approvalId))!.status).toBe('FAILED');

    h.purchase.fail = [];
    h.clock.set(DUE + HOUR);
    const gate = new Gate();
    h.purchase.gate = gate;
    const retry = h.approve(approvalId);
    await Promise.race([
      gate.entered,
      retry.then(() => {
        throw new Error('다시 승인이 purchase 사본을 보내지 않고 끝났다');
      }),
    ]);
    // 다시 승인이 purchase 답을 기다리는 동안 바퀴가 돈다: 옛 처리 기한(DUE)은 지났지만 다시 실행의 기한 안이다
    expect(await h.actions.settleRestrictionExecutions(DUE + HOUR)).toEqual({ done: 0, waiting: 1, failed: 0 });
    expect((await h.approvals.get(approvalId))!.status).toBe('EXECUTING');
    gate.open();
    expect((await retry).status).toBe('DONE');
    expect(await h.actions.settleRestrictionExecutions(DUE + HOUR)).toEqual({ done: 0, waiting: 0, failed: 0 });
    expect((await h.approvals.get(approvalId))!.status).toBe('DONE');
    expect(h.notices.actions).toEqual([`RESTRICT:${A1}`]);
    expect((await h.failureCases()).map((c) => c.status)).toEqual(['RESOLVED']);
  });
});

describe('R-T34 ④ 풀기도 두 곳 반영을 기다린다', () => {
  test('R-T34 ④ 세부 2 풀기 중 queue가 한 번 실패하면 EXECUTING이고 사건은 OBJECTED 그대로다. 반영 뒤 DONE·REVERSED·풀림 알림 한 번(판 10 → 11)', async () => {
    const h = await harness({ priorVersion: true });
    expect((await h.approve(await h.restrict())).status).toBe('DONE');
    const c = (await h.store.getCase(CASE))!;
    await h.store.updateCase(
      { ...c, status: 'OBJECTED', version: c.version + 1, members: c.members.map((m) => ({ ...m, actionNotifiedAtMs: EXEC, objectionResult: 'ACCEPTED' as const, objectionDecidedAtMs: EXEC + HOUR })) },
      c.version,
      [],
      {},
    );
    h.clock.set(EXEC + 2 * HOUR);
    const liftId = await h.request({ fraudAction: 'LIFT_RESTRICTION', accountIds: [A1], reason: '이의 인정' });
    h.queue.fail = [UNAVAILABLE];
    const out = await h.approve(liftId);
    expect(out.status).toBe('EXECUTING');
    expect((await h.store.getCase(CASE))!.status).toBe('OBJECTED');
    expect(h.notices.lifted).toEqual([]);
    expect(h.purchase.copies.get(A1)).toMatchObject({ state: 'LIFTED', version: 11 });
    expect(h.queue.copies.get(A1)).toMatchObject({ state: 'ACTIVE', version: 10 });

    expect(await h.tick(EXEC + 2 * HOUR + 10 * SEC)).toEqual({ done: 1, waiting: 0, failed: 0 });
    expect(h.queue.copies.get(A1)).toMatchObject({ state: 'LIFTED', version: 11 });
    expect((await h.approvals.get(liftId))!.status).toBe('DONE');
    expect((await h.store.getCase(CASE))!.status).toBe('REVERSED');
    expect(h.notices.lifted).toEqual([A1]);
    expect(await h.rows.activeForCase(CASE)).toEqual([]);
  });
});

describe('R-T34 ⑤ 세부 11 FRAUD_ACTION 실행 실패 건은 운영 쪽 건이다(ADR-0422 결정 1, ADR-0364 결정 5)', () => {
  let cs: CsHarness | undefined;
  afterEach(async () => {
    await cs?.close();
    cs = undefined;
  });
  const typeOf = (b: Record<string, unknown>) => String(b.type ?? '').split('/').pop();

  test('R-T34 ⑤ 세부 11 cs_agent·cs_lead의 목록에 없고 상세·갱신은 없는 건과 같은 404, operator는 보기만 하고 고치기는 403, commander는 고친다', async () => {
    cs = await csHarness();
    const opened = await cs.intake(caseRequest('APPROVAL_EXECUTION_FAILED', { category: 'FRAUD_ACTION' }));
    expect(opened.body.accepted).toBe(true);
    const id = opened.body.caseId!;
    const missingId = '0194b240-0000-7000-8000-0000000ddddd';
    for (const role of ['cs_agent', 'cs_lead'] as const) {
      const items = (await cs.list(cs.as(role), 'kind=APPROVAL_EXECUTION_FAILED&limit=100')).body.items as Array<{ caseId: string }>;
      expect([role, items.map((i) => i.caseId)]).toEqual([role, []]);
      const missingGet = await cs.get(cs.as(role), missingId);
      const missingPatch = await cs.patch(cs.as(role), missingId, { status: 'IN_PROGRESS' }, '"1"');
      const g = await cs.get(cs.as(role), id);
      const p = await cs.patch(cs.as(role), id, { status: 'IN_PROGRESS' }, '"1"');
      expect([role, g.status, typeOf(g.body), g.body.title]).toEqual([role, 404, typeOf(missingGet.body), missingGet.body.title]);
      expect([role, p.status, typeOf(p.body), p.body.title]).toEqual([role, 404, typeOf(missingPatch.body), missingPatch.body.title]);
    }
    const opList = (await cs.list(cs.as('operator'), 'kind=APPROVAL_EXECUTION_FAILED&limit=100')).body.items as Array<{ caseId: string; category: string }>;
    expect(opList.map((i) => [i.caseId, i.category])).toEqual([[id, 'FRAUD_ACTION']]);
    expect((await cs.get(cs.as('operator'), id)).status).toBe(200);
    const op = await cs.patch(cs.as('operator'), id, { status: 'IN_PROGRESS' }, '"1"');
    expect([op.status, typeOf(op.body)]).toEqual([403, 'case-update-not-allowed']);
    expect((await cs.get(cs.as('commander'), id)).body).toMatchObject({ status: 'OPEN', version: 1 });
    const cmd = await cs.patch(cs.as('commander'), id, { status: 'IN_PROGRESS' }, '"1"');
    expect([cmd.status, cmd.body.status]).toEqual([200, 'IN_PROGRESS']);
  });
});

describe('R-T34 ⑤ 시험 리뷰 뒤 보탬: 다시 승인 기간·계정 여럿·미룬 일 장애·한 바퀴 한도(ADR-0422 결정 1)', () => {
  test('R-T34 ⑤ 세부 19 다시 승인(T16)은 승인 만료 due_at − 1ms에 받아 DONE이고 실행 실패 건을 시스템이 닫는다', async () => {
    const h = await harness();
    const approvalId = await h.restrict();
    h.purchase.down = true;
    expect((await h.approve(approvalId)).status).toBe('EXECUTING');
    await h.tick(DUE);
    expect(await h.approvals.get(approvalId)).toMatchObject({ status: 'FAILED', dueAtMs: APPROVAL_DUE });
    h.purchase.down = false;
    h.clock.set(APPROVAL_DUE - 1);
    expect((await h.approve(approvalId)).status).toBe('DONE');
    expect(h.purchase.copies.get(A1)).toMatchObject({ state: 'ACTIVE', version: 1 });
    expect((await h.failureCases()).map((c) => c.status)).toEqual(['RESOLVED']);
    expect(h.notices.actions).toEqual([`RESTRICT:${A1}`]);
  });

  test('R-T34 ⑤ 세부 19 승인 만료 due_at 정각의 다시 승인은 409 approval-not-pending이고 승인은 EXPIRED, 다시 실행하지 않으며 실행 실패 건은 열린 채다', async () => {
    const h = await harness();
    const approvalId = await h.restrict();
    h.purchase.down = true;
    await h.approve(approvalId);
    await h.tick(DUE);
    expect((await h.approvals.get(approvalId))!.status).toBe('FAILED');
    h.purchase.down = false;
    const purchaseCalls = h.purchase.calls;
    h.clock.set(APPROVAL_DUE);
    await expect(h.approve(approvalId)).rejects.toMatchObject({ status: 409, type: 'approval-not-pending' });
    expect((await h.approvals.get(approvalId))!.status).toBe('EXPIRED');
    expect(h.purchase.calls).toBe(purchaseCalls);
    expect(h.purchase.copies.has(A1)).toBe(false);
    expect((await h.failureCases()).map((c) => c.status)).toEqual(['OPEN']);
    expect(h.notices.actions).toEqual([]);
  });

  test('R-T34 ⑤ 세부 20 계정 둘 가운데 두 번째의 identity가 실패하면 두 계정 모두 제한 행·보낼 사본이 없고 FAILED·실행 실패 건 하나다. identity가 돌아온 뒤 다시 승인하면 계정마다 제한 행 하나(그 계정의 다음 판)·조치 알림 한 번이다', async () => {
    const h = await harness({ priorVersion: true, accounts: [A1, A2] });
    const approvalId = await h.restrict([A1, A2]);
    h.identity.failFor.add(A2);
    expect((await h.approve(approvalId)).status).toBe('FAILED');
    // identity를 먼저 모두 마친다: 첫 계정의 identity는 됐지만 어느 계정의 행·보낼 사본도 쓰지 않았다(A1의 보낼 사본은 앞선 판 9 그대로)
    expect(h.identity.calls).toEqual([`RESTRICT:${A1}`, `RESTRICT:${A2}`]);
    expect(await h.rows.activeForCase(CASE)).toEqual([]);
    expect((await h.rows.dispatchRowsOf(A1)).map((r) => [r.target, r.restrictionState, r.version])).toEqual([
      ['QUEUE', 'LIFTED', 9],
      ['PURCHASE', 'LIFTED', 9],
    ]);
    expect(await h.rows.dispatchRowsOf(A2)).toEqual([]);
    expect([h.queue.calls, h.purchase.calls]).toEqual([0, 0]);
    expect(await h.failureCases()).toEqual([{ targetRef: approvalId, category: 'FRAUD_ACTION', status: 'OPEN', resultDueAtMs: DUE }]);

    // 행이 없는 다시 실행은 처음 실행과 같이 identity부터 건다(ADR-0422 결정 1 '다시 실행')
    h.clock.set(EXEC + HOUR);
    expect((await h.approve(approvalId)).status).toBe('DONE');
    expect((await h.rows.activeForCase(CASE)).map((r) => [r.accountId, r.version]).sort()).toEqual([
      [A1, 10],
      [A2, 1],
    ]);
    expect(h.queue.copies.get(A1)).toMatchObject({ state: 'ACTIVE', version: 10 });
    expect(h.queue.copies.get(A2)).toMatchObject({ state: 'ACTIVE', version: 1 });
    expect([...h.notices.actions].sort()).toEqual([`RESTRICT:${A1}`, `RESTRICT:${A2}`]);
    expect((await h.failureCases()).map((c) => c.status)).toEqual(['RESOLVED']);
  });

  test('R-T34 ⑤ 세부 21 마무리 중 조치 알림이 한 번 실패해도 승인 DONE·사건 ACTIONED는 그대로이고 사건 기록에 NOTICE_FAILED 메모가 남으며, 다음 바퀴에 알림을 다시 하지 않는다', async () => {
    const h = await harness();
    const approvalId = await h.restrict();
    h.purchase.fail = [UNAVAILABLE];
    expect((await h.approve(approvalId)).status).toBe('EXECUTING');
    h.notices.failNextAction = true;
    expect(await h.tick(EXEC + 10 * SEC)).toEqual({ done: 1, waiting: 0, failed: 0 });
    expect((await h.approvals.get(approvalId))!.status).toBe('DONE');
    const c = (await h.store.getCase(CASE))!;
    expect(c.status).toBe('ACTIONED');
    expect(c.events.filter((e) => e.note === 'NOTICE_FAILED').length).toBe(1);
    expect(await h.tick(EXEC + MIN)).toEqual({ done: 0, waiting: 0, failed: 0 });
    expect([h.notices.actionAttempts, h.notices.actions]).toEqual([1, []]);
    expect(await h.failureCases()).toEqual([]);
  });

  test('R-T34 ⑤ 세부 21 화면용 사본이 실패해도 마무리는 DONE·사건 ACTIONED이고 조치 알림은 한 번이다(화면 사본은 Done을 기다리게 하지 않는다)', async () => {
    const h = await harness();
    const approvalId = await h.restrict();
    h.purchase.fail = [UNAVAILABLE];
    await h.approve(approvalId);
    h.views.failNext = true;
    expect(await h.tick(EXEC + 10 * SEC)).toEqual({ done: 1, waiting: 0, failed: 0 });
    expect((await h.approvals.get(approvalId))!.status).toBe('DONE');
    expect((await h.store.getCase(CASE))!.status).toBe('ACTIONED');
    expect(h.notices.actions).toEqual([`RESTRICT:${A1}`]);
    expect(h.views.sent).toEqual([]);
    expect(await h.tick(EXEC + MIN)).toEqual({ done: 0, waiting: 0, failed: 0 });
  });

  test('R-T34 ⑤ 세부 22 기다리는 제한 승인이 51개면 한 바퀴는 execution_due_at 차례로 50개 [가정]만 보고, 기한이 가장 늦은 하나는 다음 바퀴에 처리된다', async () => {
    const h = await harness();
    h.purchase.down = true;
    const ids: string[] = [];
    for (let k = 0; k < 51; k++) {
      const caseId = `0194b240-0000-7000-8000-${String(1000 + k).padStart(12, '0')}`;
      const accountId = `0194b240-0000-7000-8000-${String(2000 + k).padStart(12, '0')}`;
      await h.addCase(caseId, accountId);
      h.clock.set(REQUESTED);
      const id = await h.request({ fraudAction: 'RESTRICT', accountIds: [accountId], reason: '봇', restrictionEndsAt: iso(EXEC + 40 * DAY) }, h.actions, caseId);
      // 실행 시각을 1분씩 늦춰 execution_due_at이 모두 다르다(마지막이 가장 늦다)
      h.clock.set(EXEC + k * MIN);
      expect((await h.approve(id)).status).toBe('EXECUTING');
      ids.push(id);
    }
    // 모든 기한(DUE ~ DUE + 50분)이 지난 바퀴
    expect(await h.tick(DUE + 2 * HOUR)).toEqual({ done: 0, waiting: 0, failed: 50 });
    const statuses = await Promise.all(ids.map(async (id) => (await h.approvals.get(id))!.status));
    expect(statuses).toEqual([...Array.from({ length: 50 }, () => 'FAILED'), 'EXECUTING']);
    expect(await h.tick(DUE + 2 * HOUR + 10 * SEC)).toEqual({ done: 0, waiting: 0, failed: 1 });
    expect((await h.approvals.get(ids[50]!))!.status).toBe('FAILED');
    expect((await h.failureCases()).length).toBe(51);
  });
});

describe('R-T34 ④ 풀기의 처리 기한(ADR-0422 결정 1, 시험 리뷰 TR-06)', () => {
  test('R-T34 ④ 세부 3 풀기도 처리 기한 − 1ms 바퀴는 EXECUTING이고 정각 바퀴는 FAILED(EXECUTION_DEADLINE)·FRAUD_ACTION 실행 실패 건 하나이며, 사건은 OBJECTED 그대로·풀림 알림 0이다', async () => {
    const h = await harness();
    expect((await h.approve(await h.restrict())).status).toBe('DONE');
    const c = (await h.store.getCase(CASE))!;
    await h.store.updateCase(
      { ...c, status: 'OBJECTED', version: c.version + 1, members: c.members.map((m) => ({ ...m, actionNotifiedAtMs: EXEC, objectionResult: 'ACCEPTED' as const, objectionDecidedAtMs: EXEC + HOUR })) },
      c.version,
      [],
      {},
    );
    // 금 17:00 KST에 풀기를 실행한다 → 처리 기한 화 17:00, 실패 건의 결과 기한 수 17:00
    const liftAt = kst('2026-12-04T17:00:00');
    const liftDue = kst('2026-12-08T17:00:00');
    h.clock.set(liftAt);
    const liftId = await h.request({ fraudAction: 'LIFT_RESTRICTION', accountIds: [A1], reason: '이의 인정' });
    h.queue.down = true;
    expect((await h.approve(liftId)).status).toBe('EXECUTING');
    expect(await h.tick(liftDue - 1)).toEqual({ done: 0, waiting: 1, failed: 0 });
    expect((await h.approvals.get(liftId))).toMatchObject({ status: 'EXECUTING', closeReason: null });
    expect(await h.tick(liftDue)).toEqual({ done: 0, waiting: 0, failed: 1 });
    expect(await h.approvals.get(liftId)).toMatchObject({ status: 'FAILED', closeReason: 'EXECUTION_DEADLINE' });
    expect(await h.failureCases()).toEqual([{ targetRef: liftId, category: 'FRAUD_ACTION', status: 'OPEN', resultDueAtMs: kst('2026-12-09T17:00:00') }]);
    expect((await h.store.getCase(CASE))!.status).toBe('OBJECTED');
    expect(h.notices.lifted).toEqual([]);
  });
});
