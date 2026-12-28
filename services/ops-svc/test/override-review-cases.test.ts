// 예외 통과의 사후 검토 건(O-T34 ③⑨~⑫, offline-gate §7.2·§9.1, d5 §7.6, openapi updateOpsCase.overrideReview).
// ticket-svc는 포트 대역이고 실제 gRPC 왕복은 test-int/abuse-handover.int.test.ts 몫이다.
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { GateFlagReview, GateFlagReviews, OverrideReviewResult, OverrideReviews } from '../src/modules/cases/index.js';
import { BD3, caseRequest, csHarness, type CsHarness, type OpsRole } from './cs-support.js';

const OVERRIDE = { reason: 'OVERRIDE_CAMERA', note: '렌즈 깨짐', leadNumber: 2, leadPasses: 5, leadSameReasonPasses: 3 };

/** 먼저 적힌 결과를 지키는 ticket-svc(gate_flag_review.proto RecordOverrideReview) */
class FakeTicket implements GateFlagReviews, OverrideReviews {
  isDown = false;
  isErased = false;
  readonly recorded = new Map<string, { result: OverrideReviewResult; reviewedBy: string }>();
  async get(flagId: string): Promise<GateFlagReview | undefined> {
    if (this.isDown) throw new Error('ticket 503');
    if (this.isErased) return undefined;
    const flagStatus = this.recorded.get(flagId)?.result ?? 'OPEN';
    return { flagKind: 'OVERRIDE_REVIEW', flagStatus, note: null, resolvedAt: null, ticketId: 't', eventId: 'e', seatLabel: 'R구역 7번', gateZone: '동문', ticketStatus: 'ACTIVE', accountId: null, scans: [], keys: [], transfers: [], override: OVERRIDE };
  }
  async record(i: { flagId: string; result: OverrideReviewResult; reviewedBy: string }): Promise<'RECORDED' | 'NOT_FOUND' | 'CONFLICT'> {
    if (this.isDown) throw new Error('ticket 503');
    if (this.isErased) return 'NOT_FOUND';
    const before = this.recorded.get(i.flagId);
    if (!before) this.recorded.set(i.flagId, { result: i.result, reviewedBy: i.reviewedBy });
    return before && before.result !== i.result ? 'CONFLICT' : 'RECORDED';
  }
}

let h: CsHarness;
let ticket: FakeTicket;
beforeEach(async () => {
  ticket = new FakeTicket();
  h = await csHarness({ gateFlagReviews: ticket, overrideReviews: ticket });
});
afterEach(async () => {
  await h.close();
});

async function open(category = 'OVERRIDE_REVIEW'): Promise<{ caseId: string; flagId: string }> {
  const flagId = randomUUID();
  const r = await h.intake(caseRequest('FLAGGED', { sourceId: flagId, category }));
  return { caseId: r.body.caseId!, flagId };
}
const resolve = (caseId: string, body: Record<string, unknown>, o: { role?: OpsRole; ifMatch?: string } = {}) =>
  h.patch(h.as(o.role ?? 'cs_agent'), caseId, { status: 'RESOLVED', resultNote: '사진으로 확인', ...body }, o.ifMatch ?? '"1"');
const typeOf = (body: Record<string, unknown>) => String(body.type).split('/').at(-1);

test('O-T34 ⑨ 기한은 마감 뒤 3영업일이고, 상세에 예외 통과의 사유·메모·책임자 차례가 보인다', async () => {
  const { caseId } = await open();
  const { body } = await h.get(h.as('cs_agent'), caseId);
  expect(body).toMatchObject({ category: 'OVERRIDE_REVIEW', resultDueAt: BD3, entryReview: { state: 'AVAILABLE', flagStatus: 'OPEN', ticketStatus: 'ACTIVE', override: OVERRIDE } });
  expect(body).not.toHaveProperty('abuseHandover');
});

test('O-T34 ⑨ 정상·부적정을 적으면 ticket-svc와 건에 함께 남고, 감사 기록에는 결과만 있고 메모는 없다', async () => {
  for (const [overrideReview, label] of [['OK', '정상'], ['SUSPECT', '부적정']] as const) {
    const { caseId, flagId } = await open();
    const out = await resolve(caseId, { overrideReview });
    expect([out.status, out.body.status, out.body.resultNote]).toEqual([200, 'RESOLVED', `${label}: 사진으로 확인`]);
    const { entries } = await h.audit.entriesOfRecord(caseId, { limit: 10 });
    expect(entries.map((e) => e.payload)).toEqual([expect.objectContaining({ actorRole: 'cs_agent', fromStatus: 'OPEN', toStatus: 'RESOLVED', overrideReview })]);
    expect(JSON.stringify(entries)).not.toContain('사진으로');
    expect(ticket.recorded.get(flagId)).toEqual({ result: overrideReview, reviewedBy: (entries[0]!.payload as { actorAdminAccountId: string }).actorAdminAccountId });
  }
});

test('O-T34 ⑩ ticket-svc에 적지 못하면 건은 열린 채고, 적은 뒤 건 해결만 놓쳤으면 같은 결과로만 이어서 끝낸다', async () => {
  const { caseId, flagId } = await open();
  ticket.isDown = true;
  expect((await resolve(caseId, { overrideReview: 'OK' })).status).toBe(503);
  const detail = await h.get(h.as('cs_agent'), caseId);
  expect([detail.body.status, detail.body.entryReview]).toEqual(['OPEN', { state: 'UNAVAILABLE' }]);

  ticket.isDown = false;
  ticket.recorded.set(flagId, { result: 'OK', reviewedBy: randomUUID() });
  const other = await resolve(caseId, { overrideReview: 'SUSPECT' });
  expect([other.status, typeOf(other.body)]).toEqual([409, 'case-action-not-applicable']);
  expect((await resolve(caseId, { overrideReview: 'OK' })).status).toBe(200);
});

test('O-T34 ⑩ 보존 기한이 지나 표시가 없으면 건만 해결한다', async () => {
  const { caseId } = await open();
  ticket.isErased = true;
  expect((await h.get(h.as('cs_agent'), caseId)).body.entryReview).toEqual({ state: 'NOT_FOUND' });
  expect((await resolve(caseId, { overrideReview: 'OK' })).body.status).toBe('RESOLVED');
});

test('O-T34 ⑪ CS 담당자만 결과를 적는다. 거절된 요청은 ticket-svc를 부르지 않는다', async () => {
  const { caseId } = await open();
  for (const role of ['viewer', 'operator', 'commander'] as const) expect((await resolve(caseId, { overrideReview: 'OK' }, { role })).status, role).toBe(403);
  expect((await resolve(caseId, { overrideReview: 'OK' }, { ifMatch: '"9"' })).status).toBe(412);
  expect((await resolve(caseId, { overrideReview: 'OK', resultNote: ' ' })).status).toBe(422);
  expect((await resolve(caseId, { overrideReview: 'OK', resultNote: '가'.repeat(1_997) })).status).toBe(400);
  expect(ticket.recorded.size).toBe(0);
  expect((await resolve(caseId, { overrideReview: 'OK', resultNote: '가'.repeat(1_996) }, { role: 'cs_lead' })).status).toBe(200);
});

test('O-T34 ⑫ 결과를 고르지 않으면 닫을 수 없고, 다른 건이나 해결이 아닌 갱신에는 결과를 받지 않는다', async () => {
  const { caseId } = await open();
  const plain = await resolve(caseId, {});
  expect([plain.status, typeOf(plain.body)]).toEqual([409, 'case-action-not-applicable']);
  expect((await resolve(caseId, { overrideReview: 'UNDETERMINED' })).status).toBe(400);
  expect((await h.patch(h.as('cs_agent'), caseId, { status: 'IN_PROGRESS', overrideReview: 'OK' }, '"1"')).status).toBe(400);
  expect((await resolve((await open('SUSPECT')).caseId, { overrideReview: 'OK' })).status).toBe(400);
  expect(ticket.recorded.size).toBe(0);
  expect((await h.patch(h.as('cs_agent'), caseId, { status: 'IN_PROGRESS' }, '"1"')).status).toBe(200);
});
