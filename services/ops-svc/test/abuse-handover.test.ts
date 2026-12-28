// 현장 확인 건을 남용 표시로 넘기기의 감사 내용과 되돌림(GAT-310, R-T56 ③, ADR-0532 결정 3). 권한·동시 실행·승인은 test-int/abuse-handover.int.test.ts가 본다.
// 진짜: AbuseHandover, CsCases, MemoryCsCaseStore(저장소 포트 짝), MemoryAuditChain. 대역: 다른 모듈·서비스의 포트 둘(AbuseConfirmations, GateFlagReviews).
import { beforeEach, expect, test } from 'vitest';
import { MemoryAuditChain } from '../src/modules/audit/index.js';
import { AbuseHandover, CsCases, MemoryCsCaseStore, type AbuseConfirmations, type GateFlagReview } from '../src/modules/cases/index.js';

const NOW = Date.parse('2026-12-23T01:00:00.000Z');
const CASE_ID = '0194f310-0000-7000-8000-000000000001';
const FLAG_ID = '0194f310-0000-7000-8000-000000000002';
const ACCOUNT = '0194f310-0000-7000-8000-000000000003';
const AGENT = { accountId: '0194f310-0000-7000-8000-000000000004', role: 'cs_agent' };
const REVIEW: GateFlagReview = { flagKind: 'DUPLICATE', flagStatus: 'SUSPECT', note: null, resolvedAt: null, ticketId: 't', eventId: 'e', seatLabel: '', gateZone: '', ticketStatus: 'ACTIVE', accountId: ACCOUNT, scans: [], keys: [], transfers: [], override: null };

let audit: MemoryAuditChain;
let store: MemoryCsCaseStore;
let requestIn: AbuseConfirmations['requestIn'];
const handover = () => {
  const clock = { now: () => NOW };
  const confirmations: AbuseConfirmations = { restricted: async () => false, closed: async () => false, requestIn: (tx, i) => requestIn(tx, i) };
  return new AbuseHandover({ cases: new CsCases({ store, clock }), store, clock, reviews: { get: async () => REVIEW }, confirmations: () => confirmations });
};

beforeEach(async () => {
  audit = new MemoryAuditChain();
  store = new MemoryCsCaseStore(audit);
  requestIn = async () => undefined;
  await store.open({ caseId: CASE_ID, kind: 'FLAGGED', targetRef: FLAG_ID, category: 'SUSPECT', nowMs: NOW - 1_000 });
});

test('R-T56 ③ 감사 기록에 누가·무엇을·어느 남용 표시로 넘겼는지가 남고 까닭 본문은 없다', async () => {
  const { result } = await handover().handle(AGENT, CASE_ID, '"1"', '비밀 메모');
  const { entries } = await audit.entriesOfRecord(CASE_ID, { limit: 10 });
  expect(entries).toHaveLength(1);
  expect(entries[0]!.payload).toEqual({
    caseId: CASE_ID,
    kind: 'FLAGGED',
    actorAdminAccountId: AGENT.accountId,
    actorRole: 'cs_agent',
    fromStatus: 'OPEN',
    toStatus: 'RESOLVED',
    fromAssignee: null,
    toAssignee: AGENT.accountId,
    version: 2,
    resultNoteChanged: true,
    action: 'ABUSE_FLAG_HANDOVER',
    abuseFlagCaseId: result.abuseFlag.caseId,
  });
});

test('R-T56 ③ 확인 승인 업무를 만들지 못하면 건·남용 표시·감사가 모두 그대로고, 다시 넘기면 된다', async () => {
  requestIn = async () => {
    throw new Error('승인 업무 저장 실패');
  };
  await expect(handover().handle(AGENT, CASE_ID, '"1"', '까닭')).rejects.toThrow('승인 업무 저장 실패');
  expect(await store.find(CASE_ID)).toMatchObject({ status: 'OPEN', version: 1, assignee: null });
  expect(await store.findOpen('ABUSE_FLAG', ACCOUNT)).toBeUndefined();
  expect((await audit.entriesOfRecord(CASE_ID, { limit: 10 })).entries).toEqual([]);

  requestIn = async () => undefined;
  const { result } = await handover().handle(AGENT, CASE_ID, '"1"', '까닭');
  expect(result.abuseFlag).toEqual({ caseId: (await store.findOpen('ABUSE_FLAG', ACCOUNT))!.caseId, status: 'OPEN' });
});
