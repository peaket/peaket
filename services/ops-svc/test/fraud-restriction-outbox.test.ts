// 부정 예매 이용 제한 승인 실행과 영속 보낼 사본(ops 0057)의 연결 시험(F-06-4 잔여 2026-12-03, GAT-310, ADR-0415).
// 정본: docs/features/transfer-refund.md §7.4·R-T34(① 두 곳 반영 뒤 Done, ④ 두 곳에서 풀린 뒤 Done, ⑤ ops-svc가 다시 보냄),
// docs/features/queue-admission.md §6 '예매 제한 확인'·'사본을 잃었을 때'(Q-T59 ⑤).
// 실제 FraudActions(승인·실행)와 실제 RestrictionDispatch를 돌리고, 저장소는 포트를 구현한 메모리 판, queue·purchase·identity는 같은 포트의 대역이다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import {
  FraudActions,
  MemoryFraudApprovalStore,
  MemoryFraudRestrictions,
  MemoryInvestigationStore,
  RestrictionDispatch,
  type FraudCaseRecord,
  type FraudClusterMemberRecord,
  type FraudIdentityHold,
  type FraudRestrictionCopies,
} from '../src/modules/investigations/index.js';
import { WeekendHolidayCalendar } from '../src/modules/cases/index.js';

const NOW = Date.parse('2026-12-03T00:00:00.000Z');
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const CASE = '0194b230-0000-7000-8000-000000000101';
const EVENT = '0194b230-0000-7000-8000-000000000102';
const A1 = '0194b230-0000-7000-8000-000000000111';
const REQUESTER = '0194b230-0000-7000-8000-000000000121';
const APPROVER = '0194b230-0000-7000-8000-000000000122';
const iso = (ms: number) => new Date(ms).toISOString();
const grpcError = (code: number) => Object.assign(new Error(`grpc ${code}`), { code });

type Copy = { accountId: string; restrictionId: string; state: 'ACTIVE' | 'LIFTED'; version: number; untilMs: number };

/** 받는 쪽 사본 대역(판이 클 때만 바꾼다) */
class CopyReceiver implements FraudRestrictionCopies {
  readonly copies = new Map<string, Copy>();
  fail: number[] = [];
  calls = 0;
  async set(i: { accountId: string; caseId?: string; restrictionId: string; state: 'ACTIVE' | 'LIFTED'; version: number; untilMs: number }): Promise<void> {
    this.calls += 1;
    const code = this.fail.shift();
    if (code !== undefined) throw grpcError(code);
    const cur = this.copies.get(i.accountId);
    if (!cur || cur.version < i.version) this.copies.set(i.accountId, { accountId: i.accountId, restrictionId: i.restrictionId, state: i.state, version: i.version, untilMs: i.untilMs });
  }
}

class IdentityHold implements FraudIdentityHold {
  readonly calls: string[] = [];
  async restrict(i: { accountId: string; version: number }): Promise<void> {
    this.calls.push(`RESTRICT:${i.accountId}:${i.version}`);
  }
  async lift(i: { accountId: string; version: number }): Promise<void> {
    this.calls.push(`LIFT:${i.accountId}:${i.version}`);
  }
}

const memberOf = (accountId: string, o: Partial<FraudClusterMemberRecord> = {}): FraudClusterMemberRecord => ({
  accountId,
  ticketCount: 1,
  signals: ['LINK_GRAPH'],
  addedBy: 'SYSTEM',
  removedAtMs: null,
  appealResult: 'REJECTED',
  appealDueAtMs: NOW - HOUR,
  lockExpiresAtMs: null,
  objectionResult: 'NONE',
  ...o,
});

const caseOf = (): FraudCaseRecord => ({
  caseId: CASE,
  eventId: EVENT,
  clusterId: randomUUID(),
  status: 'APPEAL_PENDING',
  reasonCategory: 'MACRO_BOT',
  assigneeId: REQUESTER,
  cancelDeadlineAtMs: NOW + 10 * DAY,
  appealDueAtMs: NOW - HOUR,
  approvalId: null,
  investigatorOpinion: null,
  outcomeLabel: null,
  version: 1,
  createdAtMs: NOW - DAY,
  closedAtMs: null,
  members: [memberOf(A1)],
  events: [{ seq: 1, kind: 'CREATED', actorId: REQUESTER, note: null, detail: null, occurredAtMs: NOW - DAY }],
});

const harness = async () => {
  const store = new MemoryInvestigationStore();
  await store.putCase(caseOf());
  const approvals = new MemoryFraudApprovalStore(store);
  const rows = new MemoryFraudRestrictions(() => NOW);
  const queue = new CopyReceiver();
  const purchase = new CopyReceiver();
  const identity = new IdentityHold();
  const dispatch = new RestrictionDispatch({ store: rows, copies: { queue, purchase } });
  const actions = new FraudActions({
    store,
    approvals,
    schedule: { get: async () => undefined },
    restrictions: { identity, queue, purchase, activeForCase: (caseId) => rows.activeForCase(caseId) },
    restrictionRows: rows,
    restrictionDispatch: dispatch,
    locks: { set: async () => ({ lockedTicketCount: 0, withdrawnOfferCount: 0, holders: [] }), release: async () => undefined },
    labels: { apply: async () => undefined },
    notifier: {
      holderNotice: async () => undefined,
      actionNotice: async () => undefined,
      holderResult: async () => undefined,
      objectionDecided: async () => undefined,
      restrictionLifted: async () => undefined,
      transferLockReleased: async () => undefined,
      deadlineNotice: async () => undefined,
    },
    approverIdentity: { designations: async () => [], recentlyRevoked: async () => [] },
    reauth: { verify: async () => ({ accountId: APPROVER, factors: ['TOTP'] }) },
    calendar: new WeekendHolidayCalendar(),
    now: () => NOW,
  });
  const request = async (body: { fraudAction: 'RESTRICT' | 'LIFT_RESTRICTION'; accountIds: string[]; reason: string; restrictionEndsAt?: string }) =>
    String((await actions.request({ accountId: REQUESTER, role: 'cs_lead' }, CASE, { accountRef: REQUESTER, operation: 'FRAUD_ACTION_REQUEST', key: randomUUID(), requestHash: new Uint8Array([1]) }, body)).approvalId);
  const approve = async (approvalId: string) => {
    await approvals.recordSummaryView({ approvalId, adminAccountId: APPROVER, nowMs: NOW });
    return actions.approve(approvalId, { accountId: APPROVER, sessionId: 'session', role: 'commander' }, 'reauth-token', { reason: '근거' });
  };
  return { store, rows, queue, purchase, identity, dispatch, actions, request, approve };
};

describe('R-T34 승인 실행은 제한 행과 보낼 사본을 함께 쓰고 바로 보낸다', () => {
  test('R-T34 ① ① RESTRICT 승인은 ACTIVE 행과 queue·purchase 보낼 사본 둘(같은 판)을 남기고, 둘 다 반영돼 DONE이다', async () => {
    const h = await harness();
    const out = await h.approve(await h.request({ fraudAction: 'RESTRICT', accountIds: [A1], reason: '봇', restrictionEndsAt: iso(NOW + 30 * DAY) }));
    expect(out.status).toBe('DONE');
    const [row] = await h.rows.activeForCase(CASE);
    expect(row).toMatchObject({ accountId: A1, untilMs: NOW + 30 * DAY, version: 1 });
    expect((await h.rows.dispatchRowsOf(A1)).map((r) => [r.target, r.restrictionId, r.restrictionState, r.version, r.endsAtMs, r.state])).toEqual([
      ['QUEUE', row!.restrictionId, 'ACTIVE', 1, NOW + 30 * DAY, 'APPLIED'],
      ['PURCHASE', row!.restrictionId, 'ACTIVE', 1, NOW + 30 * DAY, 'APPLIED'],
    ]);
    expect(h.queue.copies.get(A1)).toEqual({ accountId: A1, restrictionId: row!.restrictionId, state: 'ACTIVE', version: 1, untilMs: NOW + 30 * DAY });
    expect(h.purchase.copies.get(A1)).toEqual(h.queue.copies.get(A1));
    expect(h.identity.calls).toEqual([`RESTRICT:${A1}:1`]);
  });

  // ADR-0422 결정 1로 기대가 바뀌었다: 바로 보내기에서 두 곳 반영을 못 하면 승인은 FAILED가 아니라 EXECUTING으로 작업 워커의 반영을 기다린다
  test('R-T34 ⑤ ④ 바로 보내기에서 purchase가 실패하면 승인은 EXECUTING으로 기다리고 보낼 사본은 PENDING으로 남으며, 작업 워커 한 바퀴가 같은 판으로 반영한다', async () => {
    const h = await harness();
    h.purchase.fail = [14];
    const out = await h.approve(await h.request({ fraudAction: 'RESTRICT', accountIds: [A1], reason: '봇', restrictionEndsAt: iso(NOW + 30 * DAY) }));
    expect([out.status, out.closeReason]).toEqual(['EXECUTING', null]);
    expect((await h.rows.dispatchRowsOf(A1)).find((r) => r.target === 'PURCHASE')).toMatchObject({ state: 'PENDING', attempts: 1, lastError: 'UNAVAILABLE', version: 1 });
    expect(h.purchase.copies.has(A1)).toBe(false);
    // 같은 프로세스가 아니어도(작업 워커) DB에 남은 사본으로 보낸다
    const worker = new RestrictionDispatch({ store: h.rows, copies: { queue: h.queue, purchase: h.purchase } });
    expect(await worker.run(NOW + 10_000)).toEqual({ applied: 1, retried: 0, failed: 0, stale: 0 });
    expect(h.purchase.copies.get(A1)).toMatchObject({ state: 'ACTIVE', version: 1, untilMs: NOW + 30 * DAY });
  });

  test('R-T34 ④ ① LIFT 승인은 행을 LIFTED(판 2)로 바꾸고 같은 판의 LIFTED 사본 둘을 보내 두 곳에서 풀린 뒤 DONE이다', async () => {
    const h = await harness();
    await h.approve(await h.request({ fraudAction: 'RESTRICT', accountIds: [A1], reason: '봇', restrictionEndsAt: iso(NOW + 30 * DAY) }));
    const c = (await h.store.getCase(CASE))!;
    await h.store.updateCase(
      { ...c, status: 'OBJECTED', version: c.version + 1, members: c.members.map((m) => ({ ...m, actionNotifiedAtMs: NOW - 10 * DAY, objectionResult: 'ACCEPTED' as const, objectionDecidedAtMs: NOW - DAY })) },
      c.version,
      [],
      {},
    );
    const out = await h.approve(await h.request({ fraudAction: 'LIFT_RESTRICTION', accountIds: [A1], reason: '이의 인정' }));
    expect(out.status).toBe('DONE');
    expect(await h.rows.activeForCase(CASE)).toEqual([]);
    expect((await h.rows.dispatchRowsOf(A1)).map((r) => [r.target, r.restrictionState, r.version, r.state])).toEqual([
      ['QUEUE', 'LIFTED', 2, 'APPLIED'],
      ['PURCHASE', 'LIFTED', 2, 'APPLIED'],
    ]);
    expect(h.queue.copies.get(A1)).toMatchObject({ state: 'LIFTED', version: 2 });
    expect(h.purchase.copies.get(A1)).toMatchObject({ state: 'LIFTED', version: 2 });
  });

  test('Q-T59 ⑤ ③ 보낼 사본이 조립되면 resendRestrictions는 직접 부르지 않고 ACTIVE 제한을 같은 판으로 다시 넣어 보낸다', async () => {
    const h = await harness();
    await h.approve(await h.request({ fraudAction: 'RESTRICT', accountIds: [A1], reason: '봇', restrictionEndsAt: iso(NOW + 30 * DAY) }));
    h.queue.copies.clear();
    h.purchase.copies.clear();
    expect(await h.actions.resendRestrictions(NOW + 600_000)).toEqual({ resent: 2, failed: 0 });
    expect(h.queue.copies.get(A1)).toMatchObject({ state: 'ACTIVE', version: 1 });
    expect(h.purchase.copies.get(A1)).toMatchObject({ state: 'ACTIVE', version: 1 });
    expect((await h.rows.dispatchRowsOf(A1)).every((r) => r.state === 'APPLIED' && r.version === 1)).toBe(true);
  });
});
