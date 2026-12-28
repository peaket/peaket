// 소명 글 읽기와 결과 돌려주기(ADR-0625, transfer-refund §7.1). 저장소는 메모리, core-svc는 대역이다.
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, test } from 'vitest';
import { MemoryAuditChain } from '../src/modules/audit/index.js';
import { MemoryOpsAlertStore } from '../src/modules/alerts/index.js';
import { csCaseKit, MemoryCsCaseStore, type AppealVerdict, type CsCaseKit } from '../src/modules/cases/index.js';
import { AbuseRestrictions, AppealResults, bookingRestrictionApprovalId, caseAppealsOf, MemoryBookingRestrictionApprovals, type FraudCaseRecord } from '../src/modules/investigations/index.js';

const T0 = Date.parse('2026-12-28T01:00:00.000Z');
const DAY = 86_400_000;
const lead = { accountId: randomUUID(), sessionId: 's', role: 'cs_lead' };

let now: number;
let store: MemoryCsCaseStore;
let kit: CsCaseKit;
let approvals: MemoryBookingRestrictionApprovals;
let audit: MemoryAuditChain;
let sent: { appealId: string; o: AppealVerdict }[];
let core: { down: boolean; known: boolean };
let theCase: Pick<FraudCaseRecord, 'status' | 'events'> | null;
let results: AppealResults;
let abuse: AbuseRestrictions;

const records = {
  async texts(ids: readonly string[]) {
    if (core.down) throw new Error('core 연결 실패');
    return new Map(ids.map((id) => [id, { body: `글 ${id}`, submittedAtMs: T0 }]));
  },
  async record(appealId: string, o: AppealVerdict) {
    if (core.down) throw new Error('core 연결 실패');
    if (core.known) sent.push({ appealId, o });
    return core.known;
  },
};

beforeEach(() => {
  now = T0;
  sent = [];
  core = { down: false, known: true };
  theCase = null;
  store = new MemoryCsCaseStore();
  kit = csCaseKit({ store, alerts: new MemoryOpsAlertStore() });
  approvals = new MemoryBookingRestrictionApprovals();
  audit = new MemoryAuditChain();
  const csCases = {
    find: (id: string) => store.find(id),
    findOpen: (kind: 'APPEAL', ref: string) => store.findOpen(kind, ref),
    resolveAsSystem: (id: string, note: string, at: number) => kit.system.resolveAsSystem(id, note, at),
  };
  results = new AppealResults({ appeals: store, approvals, cases: { getCase: async () => theCase as FraudCaseRecord | null }, csCases, records });
  abuse = new AbuseRestrictions({ approvals, rows: {} as never, copies: {} as never, cases: csCases, appealAccounts: store, appealRecords: records, audit, now: () => now });
});

/** 남용 제한에 소명을 낸다. 승인 업무 ID를 준다 */
async function restrictionAppeal(): Promise<{ appealId: string; approvalId: string }> {
  const appealId = randomUUID();
  const accountId = randomUUID();
  const row = { accountId, restrictionId: randomUUID(), status: 'ACTIVE', untilMs: T0 + 30 * DAY, appealDueAtMs: T0 + 3 * DAY, version: 1 } as never;
  expect(await abuse.receiveAppeal(row, { appealId, accountId, submittedAt: new Date(T0).toISOString() })).toEqual({ result: 'SUBMITTED' });
  await kit.receive.handle({ eventKey: appealId, kind: 'APPEAL', sourceId: appealId, category: 'RESTRICTION', createdAt: new Date(T0).toISOString() }, T0);
  return { appealId, approvalId: bookingRestrictionApprovalId('APPEAL', appealId) };
}

describe('예매 제한 소명', () => {
  test('소명 글은 판단할 cs_lead에게만 보이고, 읽은 사람이 글 없이 감사 기록에 남는다', async () => {
    const { appealId, approvalId } = await restrictionAppeal();
    expect((await abuse.get(approvalId, lead)).restrictionAppeal).toEqual({ submittedAt: new Date(T0).toISOString(), body: `글 ${appealId}`, bodyUnavailable: false });
    expect(audit.entries).toMatchObject([{ recordType: 'RESTRICTION_APPEAL_VIEWED', recordId: approvalId }]);
    expect(JSON.stringify(audit.entries)).not.toContain('글 ');
    for (const role of ['commander', 'cs_agent']) await expect(abuse.get(approvalId, { ...lead, accountId: randomUUID(), role })).rejects.toMatchObject({ status: 404 });
    expect((await abuse.list({ limit: 10 }, lead)).items[0]).not.toHaveProperty('restrictionAppeal');
    core.down = true;
    expect((await abuse.get(approvalId, lead)).restrictionAppeal).toEqual({ submittedAt: null, body: null, bodyUnavailable: true });
  });

  test('판단을 기다리면 보내지 않고, 반려하면 제한 유지와 사유를 한 번 돌려준다', async () => {
    const { appealId, approvalId } = await restrictionAppeal();
    expect(await results.run(now)).toEqual({ reported: 0, failed: 0 });
    now = T0 + 1_000;
    await abuse.reject(approvalId, lead, '취소 기록이 확인되었습니다', undefined);
    expect(await results.run(now)).toEqual({ reported: 1, failed: 0 });
    expect(sent).toEqual([{ appealId, o: { result: 'KEPT', note: '취소 기록이 확인되었습니다', decidedAtMs: now } }]);
    expect(await results.run(now)).toEqual({ reported: 0, failed: 0 });
  });

  test('풀었으면 제한 해제다. core-svc가 멈췄으면 다음 바퀴가 이어서 보낸다', async () => {
    const { approvalId } = await restrictionAppeal();
    await approvals.setStatus({ approvalId, status: 'DONE', from: ['PENDING_APPROVAL'], nowMs: now });
    core.down = true;
    expect(await results.run(now)).toEqual({ reported: 0, failed: 1 });
    core.down = false;
    expect(await results.run(now)).toEqual({ reported: 1, failed: 0 });
    expect(sent[0]!.o).toMatchObject({ result: 'LIFTED', note: null });
  });

  test('소명이 아직 저장되지 않았으면 다시 보내고, 하루가 지나면 그만둔다', async () => {
    const { approvalId } = await restrictionAppeal();
    await approvals.setStatus({ approvalId, status: 'DONE', from: ['PENDING_APPROVAL'], nowMs: now });
    core.known = false;
    expect(await results.run(now)).toEqual({ reported: 0, failed: 0 });
    expect(await store.unreportedAppeals(10)).toHaveLength(1);
    await results.run(T0 + DAY);
    expect(await store.unreportedAppeals(10)).toEqual([]);
  });
});

describe('부정 예매 소명', () => {
  const A = randomUUID();
  const event = (kind: string, detail: Record<string, unknown>, atMs = T0) => ({ seq: 0, kind, actorId: null, note: null, detail, occurredAtMs: atMs });
  const appeal = randomUUID();
  const objection = randomUUID();
  const statement = randomUUID();
  const received = [event('APPEAL_RECEIVED', { party: 'PAYER', appealId: appeal, accountId: A }), event('APPEAL_RECEIVED', { party: 'HOLDER', appealId: statement, accountId: randomUUID() })];

  test('소명과 이의를 저마다의 결정에 잇는다. 이의의 이유만 팬에게 보낼 글이다', () => {
    const events = [
      ...received,
      event('APPEAL_DECIDED', { accountId: A, decision: 'REJECTED', reason: '조사 기록' }, T0 + 1),
      event('OBJECTION_RECEIVED', { party: 'PAYER', appealId: objection, accountId: A }, T0 + 2),
    ];
    const of = (status: FraudCaseRecord['status'], more: typeof events = []) => caseAppealsOf({ status, events: [...events, ...more] }).map((a) => [a.type, a.outcome]);
    const appealed = ['APPEAL', { result: 'REJECTED', note: null, decidedAtMs: T0 + 1 }];
    expect(of('DECISION_PENDING')).toEqual([appealed, ['HOLDER_STATEMENT', null], ['OBJECTION', null]]);
    expect(of('ACTIONED', [event('OBJECTION_DECIDED', { accountId: A, decision: 'ACCEPTED', reason: '확인되었습니다' }, T0 + 3)])).toEqual([
      appealed,
      ['HOLDER_STATEMENT', { result: null, note: null, decidedAtMs: T0 + 3 }],
      ['OBJECTION', { result: 'ACCEPTED', note: '확인되었습니다', decidedAtMs: T0 + 3 }],
    ]);
  });

  test('사건에서 뺀 계정과 정상 종료된 사건의 소명은 판단 없이 끝난다', () => {
    const removed = caseAppealsOf({ status: 'INVESTIGATING', events: [...received, event('MEMBER_REMOVED', { accountId: A }, T0 + 5)] });
    expect(removed.map((a) => a.outcome)).toEqual([{ result: null, note: null, decidedAtMs: T0 + 5 }, null]);
    const cleared = caseAppealsOf({ status: 'CLEARED', events: received });
    expect(cleared.every((a) => a.outcome?.result === null)).toBe(true);
  });

  test('결정이 나면 CS 건을 닫고 돌려준다. 접수되지 않은 소명은 하루 뒤 더 보지 않는다', async () => {
    const source = { kind: 'FRAUD_CASE', ref: randomUUID() } as const;
    const never = randomUUID();
    for (const appealId of [appeal, never]) await store.linkAppealAccount({ appealId, accountId: A, nowMs: T0, source });
    await kit.receive.handle({ eventKey: appeal, kind: 'APPEAL', sourceId: appeal, category: 'FRAUD_CASE', createdAt: new Date(T0).toISOString() }, T0);
    theCase = { status: 'APPEAL_PENDING', events: received };
    await results.run(now);
    expect(await store.findOpen('APPEAL', appeal)).toBeDefined();

    theCase = { status: 'CLEARED', events: [...received, event('APPEAL_DECIDED', { accountId: A, decision: 'ACCEPTED', reason: '가족 예매' }, T0 + 1)] };
    expect(await results.run(now)).toEqual({ reported: 1, failed: 0 });
    expect(sent).toEqual([{ appealId: appeal, o: { result: 'ACCEPTED', note: null, decidedAtMs: T0 + 1 } }]);
    expect(await store.findOpen('APPEAL', appeal)).toBeUndefined();
    expect((await store.unreportedAppeals(10)).map((a) => a.appealId)).toEqual([never]);
    await results.run(T0 + DAY);
    expect(await store.unreportedAppeals(10)).toEqual([]);
  });

  test('양도 회수처럼 따로 돌려주는 소명은 보지 않는다', async () => {
    await store.linkAppealAccount({ appealId: randomUUID(), accountId: A, nowMs: T0 });
    expect(await store.unreportedAppeals(10)).toEqual([]);
  });
});
