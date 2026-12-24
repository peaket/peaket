// R-T32 부정 예매 사건 소명(F-06-4, GAT-310). ops 쪽 접수·연결을 본다.
// 정본: docs/features/transfer-refund.md §7.1 '부정 예매 사건의 소명', §11 R-T32, ADR-0171·0173, POL-046.
// core-svc support의 POST /v1/appeals(kind FRAUD_CASE)는 이 ops 내부 경로로 온다. 화면용 사본·알림 발송은 F-04-15가 맡았다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { FraudActions, MemoryFraudApprovalStore, MemoryInvestigationStore, type FraudCaseRecord, type FraudClusterMemberRecord, type FraudRestrictionRows, type FraudRestrictionState } from '../src/modules/investigations/index.js';
import { WeekendHolidayCalendar } from '../src/modules/cases/index.js';
import { BASE_ISO, BD3, caseRequest, csHarness, type CsHarness } from './cs-support.js';

const NOW = Date.parse('2026-12-02T00:00:00.000Z');
const HOUR = 3_600_000;
const DAY = 86_400_000;
const CASE = '0194b230-0000-7000-8000-000000000001';
const EVENT = '0194b230-0000-7000-8000-000000000002';
const A1 = '0194b230-0000-7000-8000-000000000011';
const B1 = '0194b230-0000-7000-8000-000000000012';
const REQUESTER = '0194b230-0000-7000-8000-000000000021';
const iso = (ms: number) => new Date(ms).toISOString();

const memberOf = (accountId: string, o: Record<string, unknown> = {}): FraudClusterMemberRecord =>
  ({
    accountId,
    ticketCount: 1,
    signals: ['LINK_GRAPH'],
    addedBy: 'SYSTEM',
    removedAtMs: null,
    appealResult: 'NOT_REQUESTED',
    appealDueAtMs: null,
    lockExpiresAtMs: null,
    objectionResult: 'NONE',
    ...o,
  }) as FraudClusterMemberRecord;

const caseOf = (o: Partial<FraudCaseRecord> = {}): FraudCaseRecord =>
  ({
    caseId: CASE,
    eventId: EVENT,
    clusterId: randomUUID(),
    status: 'APPEAL_PENDING',
    reasonCategory: 'MACRO_BOT',
    assigneeId: REQUESTER,
    cancelDeadlineAtMs: NOW + 10 * DAY,
    appealDueAtMs: NOW + DAY,
    approvalId: null,
    investigatorOpinion: null,
    outcomeLabel: null,
    version: 1,
    createdAtMs: NOW - DAY,
    closedAtMs: null,
    members: [memberOf(A1)],
    events: [{ seq: 1, kind: 'CREATED', actorId: REQUESTER, note: null, detail: null, occurredAtMs: NOW - DAY }],
    ...o,
  }) as FraudCaseRecord;

/** 제한 ID → 사건. ops DB booking_restriction의 caseOfRestriction 대역이다 */
class Rows implements FraudRestrictionRows {
  readonly byRestriction = new Map<string, { caseId: string; accountId: string }>();
  async restrict(i: { version: number }): Promise<FraudRestrictionState> {
    return { version: i.version };
  }
  async lift(i: { version: number }): Promise<FraudRestrictionState> {
    return { version: i.version };
  }
  async activeForCase(): Promise<readonly never[]> {
    return [];
  }
  async caseOfRestriction(restrictionId: string) {
    return this.byRestriction.get(restrictionId);
  }
}

const harness = async (c: FraudCaseRecord = caseOf()) => {
  const store = new MemoryInvestigationStore();
  const approvals = new MemoryFraudApprovalStore(store);
  const rows = new Rows();
  const decided: Record<string, unknown>[] = [];
  const copies: Record<string, unknown>[] = [];
  const actions = new FraudActions({
    store,
    approvals,
    schedule: { get: async () => undefined },
    restrictions: {
      identity: { restrict: async () => undefined, lift: async () => undefined },
      queue: { set: async () => undefined },
      purchase: { set: async () => undefined },
      activeForCase: async () => [],
    },
    restrictionRows: rows,
    copies: { set: async (i) => void copies.push(i) },
    tickets: { listForAction: async () => [{ ticketId: '0194b230-0000-7000-8000-000000000031', payerAccountId: A1, holderAccountId: B1, status: 'ISSUED', entryRecorded: false }] },
    locks: { set: async () => ({ lockedTicketCount: 0, withdrawnOfferCount: 0, holders: [] }), release: async () => undefined },
    labels: { apply: async () => undefined },
    notifier: {
      holderNotice: async () => undefined,
      actionNotice: async () => undefined,
      holderResult: async () => undefined,
      objectionDecided: async (i) => void decided.push(i),
      restrictionLifted: async () => undefined,
      transferLockReleased: async () => undefined,
      deadlineNotice: async () => undefined,
    },
    calendar: new WeekendHolidayCalendar(),
    now: () => NOW,
  });
  await store.putCase(c);
  return { actions, store, rows, decided, approvals, copies };
};

describe('R-T32 부정 예매 사건 소명(ops)', () => {
  let h: CsHarness;
  beforeEach(async () => {
    h = await csHarness();
  });
  afterEach(async () => {
    await h.close();
  });

  test('R-T32 ④ 조사관 지정이 없는 CS 담당자에게 FRAUD_CASE 건은 없는 건과 같은 404이고, 지정된 조사관에게만 보인다', async () => {
    const investigator = h.as('cs_lead');
    const investigatorId = String(investigator['x-user-id']);
    const r = await h.intake({ ...caseRequest('APPEAL', { category: 'FRAUD_CASE', createdAt: BASE_ISO }), assignee: investigatorId });
    expect(r.status).toBe(202);
    expect(r.body.accepted).toBe(true);
    const caseId = r.body.caseId!;

    const mine = await h.get(investigator, caseId);
    expect(mine.status).toBe(200);
    expect(mine.body).toMatchObject({ kind: 'APPEAL', category: 'FRAUD_CASE', assignee: investigatorId, resultDueAt: BD3 });

    const other = h.as('commander');
    expect((await h.get(other, caseId)).status).toBe(404);
    const list = await h.list(other, 'limit=100');
    expect((list.body.items as Array<{ caseId: string }>).some((x) => x.caseId === caseId)).toBe(false);
    const mineList = await h.list(investigator, 'limit=100');
    expect((mineList.body.items as Array<{ caseId: string }>).some((x) => x.caseId === caseId)).toBe(true);
  });

  test('R-T32 ① 소명 요청을 받은 팬이 기한 안에 내면 소명 접수(SUBMITTED)로 사건 기록을 남긴다', async () => {
    const x = await harness();
    expect(await x.actions.receiveObjection(CASE, { appealId: randomUUID(), accountId: A1, party: 'PAYER', submittedAt: iso(NOW) })).toMatchObject({ result: 'SUBMITTED', caseId: CASE, assigneeId: REQUESTER });
    const c = await x.store.getCase(CASE);
    expect(c!.members[0]).toMatchObject({ appealResult: 'SUBMITTED' });
    expect(c!.events.at(-1)).toMatchObject({ kind: 'APPEAL_RECEIVED', detail: { party: 'PAYER', accountId: A1 } });
    expect(x.copies.find((v) => v.accountId === A1)).toMatchObject({ party: 'PAYER', state: 'SUBMITTED', caseId: CASE, version: c!.version });
  });

  test('R-T32 ② AZ-T15 ⑥ 소명 요청을 받지 않은 계정은 409 fraud-case-state이고 사건이 바뀌지 않는다', async () => {
    const x = await harness();
    await expect(x.actions.receiveObjection(CASE, { appealId: randomUUID(), accountId: B1, party: 'PAYER', submittedAt: iso(NOW) })).rejects.toMatchObject({ status: 409, type: 'fraud-case-state' });
    expect((await x.store.getCase(CASE))!.members[0]).toMatchObject({ appealResult: 'NOT_REQUESTED' });
  });

  test('R-T32 ③ 기한이 지난 소명은 EXPIRED로 닫고 알린다', async () => {
    const x = await harness(caseOf({ appealDueAtMs: NOW - 1 }));
    expect(await x.actions.receiveObjection(CASE, { appealId: randomUUID(), accountId: A1, party: 'PAYER', submittedAt: iso(NOW) })).toMatchObject({ result: 'EXPIRED', caseId: CASE, assigneeId: REQUESTER });
    expect((await x.store.getCase(CASE))!.members[0]).toMatchObject({ appealResult: 'EXPIRED' });
    expect(x.decided.at(-1)).toMatchObject({ decision: 'REJECTED', reason: '기한 경과' });
  });

  test('R-T32 ⑤ 조치 뒤(ACTIONED) 같은 대상으로 내면 이의로 받아 OBJECTED가 된다', async () => {
    const x = await harness(caseOf({ status: 'ACTIONED', members: [memberOf(A1, { actionNotifiedAtMs: NOW - 10 * DAY })] }));
    expect(await x.actions.receiveObjection(CASE, { appealId: randomUUID(), accountId: A1, party: 'PAYER', submittedAt: iso(NOW) })).toMatchObject({ result: 'ACCEPTED', caseId: CASE, assigneeId: REQUESTER });
    const c = await x.store.getCase(CASE);
    expect(c!.status).toBe('OBJECTED');
    expect(c!.members[0]).toMatchObject({ objectionResult: 'SUBMITTED' });
  });

  test('R-T32 ⑥ 사유 FRAUD 예매 제한 ID로 낸 소명은 그 제한의 사건에 이어지고, 다른 계정은 404다', async () => {
    const x = await harness();
    const restrictionId = randomUUID();
    x.rows.byRestriction.set(restrictionId, { caseId: CASE, accountId: A1 });
    expect(await x.actions.receiveRestrictionAppeal(restrictionId, { appealId: randomUUID(), accountId: A1, submittedAt: iso(NOW) })).toMatchObject({ result: 'SUBMITTED', caseId: CASE, assigneeId: REQUESTER });
    expect((await x.store.getCase(CASE))!.events.at(-1)).toMatchObject({ kind: 'APPEAL_RECEIVED', detail: { accountId: A1 } });
    await expect(x.actions.receiveRestrictionAppeal(restrictionId, { appealId: randomUUID(), accountId: B1, submittedAt: iso(NOW) })).rejects.toMatchObject({ status: 404, type: 'not-found' });
  });

  test('R-T32 ⑦ 받은 사람 알림을 받은 계정의 진술은 사건 상태·사건 계정의 소명 상태를 바꾸지 않는다', async () => {    const x = await harness(caseOf({ status: 'ACTIONED', members: [memberOf(A1, { actionNotifiedAtMs: NOW - 10 * DAY })] }));
    expect(await x.actions.receiveObjection(CASE, { appealId: randomUUID(), accountId: B1, party: 'HOLDER', submittedAt: iso(NOW) })).toMatchObject({ result: 'HOLDER_STATEMENT', caseId: CASE, assigneeId: REQUESTER });
    const c = await x.store.getCase(CASE);
    expect(c!.status).toBe('ACTIONED');
    expect(c!.members[0]).toMatchObject({ appealResult: 'NOT_REQUESTED', objectionResult: 'NONE' });
    expect(c!.events.at(-1)).toMatchObject({ kind: 'APPEAL_RECEIVED', detail: { party: 'HOLDER', accountId: B1 } });
    expect(x.copies.filter((v) => v.accountId === B1)).toEqual([expect.objectContaining({ party: 'HOLDER', caseId: CASE })]);
    expect(x.copies.some((v) => v.accountId === B1 && v.party === 'PAYER')).toBe(false);
  });

  test('R-T34 ⑥ 사유 FRAUD 이용 제한이 1년을 넘으면 422 restriction-too-long이고 승인 업무가 생기지 않는다', async () => {
    const x = await harness(caseOf({ members: [memberOf(A1, { appealResult: 'REJECTED' })] }));
    const before = await x.approvals.list({ status: ['PENDING_APPROVAL'], limit: 100 });
    await expect(
      x.actions.request(
        { accountId: REQUESTER, role: 'cs_lead' },
        CASE,
        { accountRef: REQUESTER, operation: 'FRAUD_ACTION_REQUEST', key: randomUUID(), requestHash: new Uint8Array([1]) },
        { fraudAction: 'RESTRICT', accountIds: [A1], reason: '봇', restrictionEndsAt: iso(NOW + 366 * DAY) },
      ),
    ).rejects.toMatchObject({ status: 422, type: 'restriction-too-long' });
    expect(await x.approvals.list({ status: ['PENDING_APPROVAL'], limit: 100 })).toHaveLength(before.length);
  });
});
