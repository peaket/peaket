// 몰린 문의 묶어 답하기(R-T57, openapi listOpsUnansweredInquiries·createOpsInquiryGroupReply, ADR-0709).
// core-svc는 정본 설명자로 띄운 gRPC 서버 대역이고 ops-svc는 시작 조립 그대로다(support-case-support.ts).
import * as grpc from '@grpc/grpc-js';
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { caseRequest } from './cs-support.js';
import { supportCaseHarness, type SupportCaseHarness } from './support-case-support.js';

let s: SupportCaseHarness;
beforeEach(async () => {
  s = await supportCaseHarness();
});
afterEach(async () => {
  await s?.close();
});

type Headers = Record<string, string>;
const BODY = '입장은 공연 시작 90분 전부터 합니다. 표의 QR을 보여 주세요.';
const slugOf = (b: Record<string, unknown>): string => String(b.type ?? '').split('/').pop() ?? '';

async function send(who: Headers, body: unknown, key = randomUUID()) {
  const r = await s.h.svc.http.inject({ method: 'POST', url: '/v1/ops/inquiry-group-replies', headers: { ...who, 'content-type': 'application/json', 'idempotency-key': key }, payload: JSON.stringify(body) });
  const parsed = JSON.parse(r.payload) as Record<string, unknown>;
  return { status: r.statusCode, body: parsed, results: ((parsed.results ?? []) as { result: string }[]).map((x) => x.result) };
}
async function candidates(who: Headers, query: string) {
  const r = await s.h.svc.http.inject({ method: 'GET', url: `/v1/ops/unanswered-inquiries?${query}`, headers: who });
  return { status: r.statusCode, body: JSON.parse(r.payload) as Record<string, unknown> };
}
async function openCase(category = 'ENTRY', kind: Parameters<typeof caseRequest>[0] = 'INQUIRY'): Promise<{ caseId: string; inquiryId: string }> {
  const inquiryId = randomUUID();
  const r = await s.h.intake(caseRequest(kind, { eventKey: randomUUID(), sourceId: inquiryId, category }));
  return { caseId: String(r.body.caseId), inquiryId };
}
const requestsFor = (inquiryId: string) => s.stub.of('AddInquiryReply').filter((r) => r.inquiry_id === inquiryId);

describe('R-T57 묶어 답하기', () => {
  test('R-T57 ④ 고른 건마다 답변이 따로 남고, 감사에는 같은 묶음 표시가 남는다', async () => {
    const [a, b] = [await openCase(), await openCase()];
    const key = randomUUID();
    const r = await send(s.h.as('cs_agent'), { caseIds: [a.caseId, b.caseId], body: BODY }, key);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.results).toEqual([a, b].map(({ caseId }) => ({ caseId, result: 'SENT' })));
    for (const { inquiryId } of [a, b]) expect(s.messagesOf(inquiryId).map((m) => [m.kind, m.body])).toEqual([['ANSWER', BODY]]);
    expect(s.stub.of('AddInquiryReply').every((q) => q.only_if_unanswered === true)).toBe(true);
    const { entries } = await s.h.audit.entriesOfRecord(a.caseId, { limit: 10 });
    expect(entries.map((e) => e.payload)).toEqual([expect.objectContaining({ caseId: a.caseId, inquiryId: a.inquiryId, groupKey: key })]);
  });

  test('R-T57 ⑤ 이미 답했거나 닫힌 문의, 묶어 답할 수 없는 건은 건너뛰고 나머지는 보낸다', async () => {
    const [answered, closed, ok] = [await openCase(), await openCase(), await openCase()];
    const automated = await openCase('AUTOMATED_DECISION');
    const dispute = await openCase('SELLER_DISPUTE', 'DISPUTE');
    const skipped = (result: string) => ({ value: { result: `INQUIRY_REPLY_RESULT_${result}`, status: 'INQUIRY_STATUS_ANSWERED' } });
    const answers = new Map([[answered.inquiryId, skipped('INQUIRY_ANSWERED')], [closed.inquiryId, skipped('INQUIRY_CLOSED')]]);
    const recorded = { value: { result: 'INQUIRY_REPLY_RESULT_RECORDED', status: 'INQUIRY_STATUS_ANSWERED', message: { message_id: randomUUID(), author_kind: 'INQUIRY_AUTHOR_KIND_AGENT', kind: 'INQUIRY_MESSAGE_KIND_ANSWER', body: BODY, created_at: { seconds: 1_796_000_000, nanos: 0 } } } };
    s.stub.set('AddInquiryReply', (req) => answers.get(String(req.inquiry_id)) ?? recorded);
    const r = await send(s.h.as('cs_agent'), { caseIds: [answered, closed, automated, dispute, ok].map((c) => c.caseId).concat(randomUUID()), body: BODY });
    expect(r.results).toEqual(['ALREADY_ANSWERED', 'CLOSED', 'NOT_ALLOWED', 'NOT_ALLOWED', 'SENT', 'NOT_ALLOWED']);
    expect(s.stub.of('AddInquiryReply').map((q) => q.inquiry_id).sort()).toEqual([answered.inquiryId, closed.inquiryId, ok.inquiryId].sort());
  });

  test('R-T57 ⑥ 일부가 실패해도 나머지는 가고, 같은 키로 다시 보내면 실패한 건만 새로 나간다', async () => {
    const [a, b] = [await openCase(), await openCase()];
    const body = { caseIds: [a.caseId, b.caseId], body: BODY };
    const key = randomUUID();
    s.downFor.add(b.inquiryId);
    expect((await send(s.h.as('cs_agent'), body, key)).results).toEqual(['SENT', 'FAILED']);
    s.downFor.clear();
    expect((await send(s.h.as('cs_agent'), body, key)).results).toEqual(['SENT', 'SENT']);
    expect(requestsFor(a.inquiryId), '이미 보낸 건은 다시 부르지 않는다').toHaveLength(1);
    expect(new Set(requestsFor(b.inquiryId).map((r) => r.request_id)).size, '실패한 건은 같은 요청 번호로 다시 보낸다').toBe(1);
    expect([s.messagesOf(a.inquiryId).length, s.messagesOf(b.inquiryId).length]).toEqual([1, 1]);
  });

  test('R-T57 ⑦ [ASVS v5.0.0-8.2.1] CS 담당자만 보내고, 50건을 넘거나 겹치거나 글이 비었으면 아무것도 보내지 않는다', async () => {
    const { caseId } = await openCase();
    for (const role of ['cs_lead', 'operator', 'commander', 'viewer'] as const) expect((await send(s.h.as(role), { caseIds: [caseId], body: BODY })).status, role).toBe(403);
    const agent = s.h.as('cs_agent');
    for (const body of [
      { caseIds: Array.from({ length: 51 }, () => randomUUID()), body: BODY },
      { caseIds: [caseId, caseId.toUpperCase()], body: BODY },
      { caseIds: [], body: BODY },
      { caseIds: [caseId], body: '  ' },
      { caseIds: [caseId], body: '가'.repeat(2_001) },
    ]) {
      const r = await send(agent, body);
      expect([r.status, slugOf(r.body)]).toEqual([400, 'invalid-body']);
    }
    expect(s.stub.of('AddInquiryReply')).toEqual([]);
  });

  test('R-T57 ⑧ 목록은 처리함에 열린 건이 있는 문의만, 제목의 계좌번호를 가려서 준다', async () => {
    const waiting = await openCase();
    const row = (inquiryId: string, title: string) => ({ inquiry_id: inquiryId, number: 'Q-2612-0001', category: 'ENTRY', title, created_at: { seconds: 1_796_000_000, nanos: 0 }, answered_before: false });
    s.stub.set('ListUnansweredInquiries', () => ({ value: { items: [row(waiting.inquiryId, '환불 계좌 110-234-567890 입니다'), row(randomUUID(), '아직 처리함에 없는 문의')], has_more: true } }));
    const eventId = randomUUID();
    const r = await candidates(s.h.as('cs_agent'), `category=ENTRY&eventId=${eventId}`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toEqual({ items: [{ caseId: waiting.caseId, number: 'Q-2612-0001', category: 'ENTRY', title: '환불 계좌 (계좌번호 가림) 입니다', createdAt: new Date(1_796_000_000_000).toISOString(), isFollowUp: false }], hasMore: true });
    expect(s.stub.of('ListUnansweredInquiries')).toEqual([{ category: 'ENTRY', event_id: eventId, limit: 50 }]);
  });

  test('R-T57 ⑨ 조건이 없거나 묶어 답할 수 없는 유형이면 400, 문의 서비스가 답하지 않으면 503이다', async () => {
    const agent = s.h.as('cs_agent');
    for (const query of ['', 'category=AUTOMATED_DECISION', 'category=SELLER_DISPUTE', 'eventId=x', 'category=ENTRY&who=me']) {
      const r = await candidates(agent, query);
      expect([r.status, slugOf(r.body)], query).toEqual([400, 'invalid-query']);
    }
    for (const role of ['cs_lead', 'operator'] as const) expect((await candidates(s.h.as(role), 'category=ENTRY')).status, role).toBe(403);
    s.stub.set('ListUnansweredInquiries', () => ({ code: grpc.status.UNAVAILABLE }));
    const r = await candidates(agent, 'category=ENTRY');
    expect([r.status, slugOf(r.body)]).toEqual([503, 'support-unavailable']);
  });
});
