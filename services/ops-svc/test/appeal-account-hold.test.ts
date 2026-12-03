// 소명(APPEAL) CS 건의 계정 병합 막기 SetAccountHold(kind APPEAL) 시험(F-06-4 잔여 2026-12-03, GAT-310, ADR-0415).
// 정본: docs/features/transfer-refund.md §7.1 '소명이 들어오는 길'(소명이 열리고 닫힐 때 SetAccountHold kind APPEAL), R-T30 ①·R-T32 ①,
// identity.proto AccountHoldService(source_ref = 그 APPEAL 건 ID, source_version = 건 판, 건 상태 변경과 같은 트랜잭션에 적고 다시 보냄, NOT_FOUND는 다시 보내지 않음),
// docs/data.md cs_case_dispatch(ACCOUNT_HOLD_OPEN·ACCOUNT_HOLD_CLOSE)·appeal_account(ops 0058).
// 실제 건 요청 처리기·CsCases 갱신·CsCaseDispatch를 돌리고, 저장소는 메모리 판(같은 규칙의 PostgreSQL 판은 test-int/restriction-outbox.int.test.ts),
// identity-svc는 같은 포트(AccountHolds)를 구현한 대역이다. 소명 접수 쪽은 실제 FraudActions.receiveObjection을 쓴다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { MemoryOpsAlertStore } from '../src/modules/alerts/index.js';
import { CsCases, CsDispatchCallError, MemoryCsCaseStore, csCaseKit, type AccountHolds } from '../src/modules/cases/index.js';
import { FraudActions, MemoryFraudApprovalStore, MemoryInvestigationStore, type FraudCaseRecord, type FraudClusterMemberRecord } from '../src/modules/investigations/index.js';
import { WeekendHolidayCalendar } from '../src/modules/cases/index.js';

const NOW = Date.parse('2026-12-03T01:00:00.000Z');
const MIN = 60_000;
const ACCOUNT = '0194b230-0000-7000-8000-0000000003a1';
const LEAD = '0194b230-0000-7000-8000-0000000003b1';

type HoldCall = { accountId: string; caseId: string; state: 'OPEN' | 'CLOSED'; version: number; kind: string | undefined };

/** identity-svc AccountHoldService 대역: 받은 호출을 적고, 정한 답(gRPC 상태 이름)으로 실패한다 */
class Holds implements AccountHolds {
  readonly calls: HoldCall[] = [];
  fail: string[] = [];
  async set(i: { accountId: string; caseId: string; state: 'OPEN' | 'CLOSED'; version: number; kind?: 'VERIFICATION_APPEAL' | 'APPEAL' }): Promise<{ changed: boolean }> {
    const code = this.fail.shift();
    if (code !== undefined) throw new CsDispatchCallError(code);
    this.calls.push({ accountId: i.accountId, caseId: i.caseId, state: i.state, version: i.version, kind: i.kind });
    return { changed: true };
  }
}

const harness = () => {
  const store = new MemoryCsCaseStore();
  const holds = new Holds();
  const alerts = new MemoryOpsAlertStore();
  const kit = csCaseKit({ store, alerts, appeals: { holds } });
  const cases = new CsCases({ store, clock: { now: () => NOW + 5 * MIN }, calendar: kit.calendar });
  const open = (appealId: string, category = 'RESTRICTION') =>
    kit.receive.handle({ eventKey: appealId, kind: 'APPEAL', sourceId: appealId, category, createdAt: new Date(NOW).toISOString() }, NOW);
  return { store, holds, kit, cases, open };
};

describe('R-T30 ① 소명 건이 열리고 닫힐 때 SetAccountHold(kind APPEAL)', () => {
  test('R-T30 ① ① 계정 링크가 있는 소명 건이 열리면 한 바퀴에 SetAccountHold(소명한 계정, APPEAL, 건 ID, OPEN, 연 때의 판 1)가 한 번 간다', async () => {
    const h = harness();
    const appealId = randomUUID();
    await h.store.linkAppealAccount({ appealId, accountId: ACCOUNT, nowMs: NOW - MIN });
    const opened = await h.open(appealId);
    expect(opened.result).toBe('opened');
    const caseId = opened.case!.caseId;
    expect((await h.store.dispatchRowsOf(caseId)).map((r) => [r.call, r.sourceVersion, r.state])).toEqual([['ACCOUNT_HOLD_OPEN', 1, 'PENDING']]);
    await h.kit.dispatch.run(NOW);
    expect(h.holds.calls).toEqual([{ accountId: ACCOUNT, caseId, state: 'OPEN', version: 1, kind: 'APPEAL' }]);
    expect((await h.store.dispatchRowsOf(caseId))[0]).toMatchObject({ state: 'APPLIED', result: 'CHANGED' });
    // 같은 eventKey가 다시 와도 건·호출이 늘지 않는다
    expect((await h.open(appealId)).result).toBe('duplicate');
    await h.kit.dispatch.run(NOW + 10 * MIN);
    expect(h.holds.calls).toHaveLength(1);
  });

  test('R-T30 ① ② cs_lead가 건을 해결하면 같은 트랜잭션에 CLOSE가 들어가고 해결한 새 판(2)의 CLOSED가 간다', async () => {
    const h = harness();
    const appealId = randomUUID();
    await h.store.linkAppealAccount({ appealId, accountId: ACCOUNT, nowMs: NOW });
    const caseId = (await h.open(appealId)).case!.caseId;
    await h.kit.dispatch.run(NOW);
    const out = await h.cases.update({ accountId: LEAD, role: 'cs_lead' }, caseId, '"1"', { status: 'RESOLVED', resultNote: '소명 검토 끝, 제한 유지' });
    expect(out.version).toBe(2);
    await h.kit.dispatch.run(NOW + 5 * MIN);
    expect(h.holds.calls.map((c) => [c.state, c.version, c.caseId, c.accountId, c.kind])).toEqual([
      ['OPEN', 1, caseId, ACCOUNT, 'APPEAL'],
      ['CLOSED', 2, caseId, ACCOUNT, 'APPEAL'],
    ]);
  });

  test('R-T30 ① ③ 계정 링크가 건보다 늦으면 보내지 않고 10분 뒤로 미뤘다가, 링크가 오면 그 바퀴에 바로 보낸다', async () => {
    const h = harness();
    const appealId = randomUUID();
    const caseId = (await h.open(appealId)).case!.caseId;
    await h.kit.dispatch.run(NOW);
    expect(h.holds.calls).toEqual([]);
    expect((await h.store.dispatchRowsOf(caseId))[0]).toMatchObject({ state: 'PENDING', attempts: 0, nextAttemptAtMs: NOW + 10 * MIN, lastError: 'APPEAL_ACCOUNT_MISSING' });
    await h.store.linkAppealAccount({ appealId, accountId: ACCOUNT, nowMs: NOW + MIN });
    await h.kit.dispatch.run(NOW + MIN);
    expect(h.holds.calls).toEqual([{ accountId: ACCOUNT, caseId, state: 'OPEN', version: 1, kind: 'APPEAL' }]);
  });

  test('R-T30 ① ④ identity가 NOT_FOUND(없는 계정)면 바로 FAILED이고 다시 보내지 않으며, UNAVAILABLE은 10초 뒤 다시 보낸다', async () => {
    const h = harness();
    const a = randomUUID();
    const b = randomUUID();
    await h.store.linkAppealAccount({ appealId: a, accountId: ACCOUNT, nowMs: NOW });
    await h.store.linkAppealAccount({ appealId: b, accountId: ACCOUNT, nowMs: NOW });
    const caseA = (await h.open(a)).case!.caseId;
    h.holds.fail = ['NOT_FOUND'];
    await h.kit.dispatch.run(NOW);
    expect((await h.store.dispatchRowsOf(caseA))[0]).toMatchObject({ state: 'FAILED', attempts: 1, nextAttemptAtMs: null, lastError: 'NOT_FOUND' });
    const caseB = (await h.open(b, 'FRAUD_CASE')).case!.caseId;
    h.holds.fail = ['UNAVAILABLE'];
    await h.kit.dispatch.run(NOW + MIN);
    expect((await h.store.dispatchRowsOf(caseB))[0]).toMatchObject({ state: 'PENDING', attempts: 1, nextAttemptAtMs: NOW + MIN + 10_000, lastError: 'UNAVAILABLE' });
    await h.kit.dispatch.run(NOW + MIN + 10_000);
    expect(h.holds.calls).toEqual([{ accountId: ACCOUNT, caseId: caseB, state: 'OPEN', version: 1, kind: 'APPEAL' }]);
  });
});

describe('R-T32 ① 소명 접수가 계정 링크를 먼저 적는다', () => {
  const CASE = '0194b230-0000-7000-8000-0000000003c1';
  const EVENT = '0194b230-0000-7000-8000-0000000003c2';
  const memberOf = (accountId: string): FraudClusterMemberRecord => ({
    accountId,
    ticketCount: 1,
    signals: ['LINK_GRAPH'],
    addedBy: 'SYSTEM',
    removedAtMs: null,
    appealResult: 'PENDING',
    appealDueAtMs: NOW + 86_400_000,
    lockExpiresAtMs: null,
    objectionResult: 'NONE',
  });
  const fraudCase = (): FraudCaseRecord => ({
    caseId: CASE,
    eventId: EVENT,
    clusterId: randomUUID(),
    status: 'APPEAL_PENDING',
    reasonCategory: 'MACRO_BOT',
    assigneeId: LEAD,
    cancelDeadlineAtMs: NOW + 10 * 86_400_000,
    appealDueAtMs: NOW + 86_400_000,
    approvalId: null,
    investigatorOpinion: null,
    outcomeLabel: null,
    version: 1,
    createdAtMs: NOW - 86_400_000,
    closedAtMs: null,
    members: [memberOf(ACCOUNT)],
    events: [{ seq: 1, kind: 'CREATED', actorId: LEAD, note: null, detail: null, occurredAtMs: NOW - 86_400_000 }],
  });

  test('R-T32 ① ① FRAUD_CASE 소명 접수는 소명 ID → 계정 링크를 적고, 뒤이은 APPEAL 건(category FRAUD_CASE)의 OPEN이 그 계정으로 간다', async () => {
    const h = harness();
    const store = new MemoryInvestigationStore();
    await store.putCase(fraudCase());
    const actions = new FraudActions({
      store,
      approvals: new MemoryFraudApprovalStore(store),
      schedule: { get: async () => undefined },
      appealAccounts: h.store,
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
      calendar: new WeekendHolidayCalendar(),
      now: () => NOW,
    });
    const appealId = randomUUID();
    expect(await actions.receiveObjection(CASE, { appealId, accountId: ACCOUNT, party: 'PAYER', submittedAt: new Date(NOW).toISOString() })).toMatchObject({ result: 'SUBMITTED', caseId: CASE });
    const caseId = (await h.open(appealId, 'FRAUD_CASE')).case!.caseId;
    await h.kit.dispatch.run(NOW);
    expect(h.holds.calls).toEqual([{ accountId: ACCOUNT, caseId, state: 'OPEN', version: 1, kind: 'APPEAL' }]);
  });

  test('R-T32 ① ② 계정 링크를 적지 못하면 소명을 접수하지 않고 503이다(사건은 바뀌지 않는다)', async () => {
    const store = new MemoryInvestigationStore();
    await store.putCase(fraudCase());
    const actions = new FraudActions({
      store,
      approvals: new MemoryFraudApprovalStore(store),
      schedule: { get: async () => undefined },
      appealAccounts: {
        linkAppealAccount: async () => {
          throw new Error('db down');
        },
      },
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
      calendar: new WeekendHolidayCalendar(),
      now: () => NOW,
    });
    await expect(actions.receiveObjection(CASE, { appealId: randomUUID(), accountId: ACCOUNT, party: 'PAYER', submittedAt: new Date(NOW).toISOString() })).rejects.toMatchObject({ status: 503 });
    expect((await store.getCase(CASE))!.version).toBe(1);
  });
});
