// 팬 문의가 CS 처리함으로 이어지고 상담원이 답변하는 길(F-06-5, openapi createOpsCaseReply, core.proto SupportCaseService).
// core-svc는 실제 gRPC 서버 대역으로 두고 ops-svc는 시작 조립과 같은 GrpcSupportCases 클라이언트로 부른다.
// 정본: docs/api/openapi.yaml createOpsCaseReply(201 InquiryMessage, 403·404·409·422), docs/api/proto/peaket/core/v1/core.proto,
// docs/data.md 고객 문의, docs/security/data-classification.md(담당자 이름은 팬에게 '피켓 고객센터'로만).
import { randomUUID } from 'node:crypto';
import * as grpc from '@grpc/grpc-js';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { BD3, caseRequest } from './cs-support.js';
import { INQUIRY_ID, supportCaseHarness, type SupportCaseHarness } from './support-case-support.js';

let s: SupportCaseHarness;
beforeEach(async () => {
  s = await supportCaseHarness();
});
afterEach(async () => {
  await s?.close();
});

const problem = (b: Record<string, unknown>): string => String(b.type ?? '').split('/').pop() ?? '';

async function openInquiry(category = 'MERCH'): Promise<string> {
  const r = await s.h.intake(caseRequest('INQUIRY', { sourceId: INQUIRY_ID, category }));
  expect(r.status, JSON.stringify(r.body)).toBe(202);
  expect(r.body.accepted, JSON.stringify(r.body)).toBe(true);
  return String(r.body.caseId);
}

describe('F-06-5 ① INQUIRY 소비와 같은 사건 재수신', () => {
  test('F-06-5 ① support.cases-requested의 INQUIRY가 CS 처리함 건 하나가 되고 같은 사건을 다시 받아도 한 건이다', async () => {
    const body = caseRequest('INQUIRY', { sourceId: INQUIRY_ID, category: 'MERCH' });
    const first = await s.h.intake(body);
    const again = await s.h.intake(body);
    expect([first.status, first.body]).toEqual([202, { accepted: true, caseId: expect.any(String) }]);
    expect(again.body).toEqual({ accepted: true, caseId: first.body.caseId });
    const items = (await s.h.list(s.h.as('cs_agent'), 'kind=INQUIRY')).body.items as Array<Record<string, unknown>>;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ caseId: first.body.caseId, kind: 'INQUIRY', targetRef: INQUIRY_ID, category: 'MERCH', status: 'OPEN', resultDueAt: BD3 });
    expect([await s.h.requests('INQUIRY', 'opened'), await s.h.requests('INQUIRY', 'duplicate')]).toEqual([1, 1]);
  });
});

describe('F-06-5 ③④⑤⑥⑦ 답변 경로', () => {
  test('F-06-5 ③ cs_agent 답변은 201이고 core에 요청 열쇠·관리자 ID가 가며 문의는 ANSWERED가 된다', async () => {
    const caseId = await openInquiry();
    const me = s.h.as('cs_agent');
    const key = randomUUID();
    const r = await s.h.reply(me, caseId, { kind: 'ANSWER', body: '확인했습니다. 배송 예정일은 다음 주 수요일입니다.' }, key);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({ authorKind: 'AGENT', authorDisplay: '피켓 고객센터', kind: 'ANSWER' });
    expect(String(r.body.body)).toContain('다음 주 수요일');
    expect(r.body.actedBy).toBeUndefined();
    expect(r.body.agentId).toBeUndefined();
    const calls = s.stub.of('AddInquiryReply');
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ request_id: key, inquiry_id: INQUIRY_ID, kind: 'INQUIRY_REPLY_KIND_ANSWER', acted_by: me['x-user-id'] });
    expect(s.stub.calls.find((c) => c.method === 'AddInquiryReply')!.md).toMatchObject({
      'x-peaket-internal-grpc-token': expect.any(String),
      'x-peaket-internal-grpc-caller': 'ops-svc',
    });
    expect(s.statusOf()).toBe('INQUIRY_STATUS_ANSWERED');
    expect(s.messagesOf()).toHaveLength(1);
    // ops 건은 계약대로 OPEN에 남고, 닫기는 PATCH status RESOLVED다
    expect((await s.h.get(s.h.as('cs_lead'), caseId)).body).toMatchObject({ status: 'OPEN' });
  });

  test('F-06-5 ③ PROGRESS는 진행 경과로 가고 문의 상태는 IN_PROGRESS다', async () => {
    const caseId = await openInquiry();
    const r = await s.h.reply(s.h.as('cs_agent'), caseId, { kind: 'PROGRESS', body: '판매자에게 확인 중입니다.' }, randomUUID());
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.kind).toBe('PROGRESS');
    expect(s.stub.of('AddInquiryReply')[0]!.kind).toBe('INQUIRY_REPLY_KIND_PROGRESS');
    expect(s.statusOf()).toBe('INQUIRY_STATUS_IN_PROGRESS');
  });

  test('F-06-5 ④ cs_agent만 답변하고 cs_lead·operator·commander·viewer는 403이다(D25-8 바1)', async () => {
    const caseId = await openInquiry();
    for (const role of ['cs_agent'] as const) {
      const r = await s.h.reply(s.h.as(role), caseId, { kind: 'PROGRESS', body: `${role}가 남기는 진행 경과입니다.` }, randomUUID());
      expect(r.status, role).toBe(201);
    }
    const before = s.stub.of('AddInquiryReply').length;
    for (const role of ['cs_lead', 'operator', 'commander', 'viewer'] as const) {
      const r = await s.h.reply(s.h.as(role), caseId, { kind: 'ANSWER', body: '역할 확인을 하는 답변 본문입니다.' }, randomUUID());
      expect(r.status, role).toBe(403);
    }
    expect(s.stub.of('AddInquiryReply')).toHaveLength(before);
  });

  test('F-06-5 ⑤ 없는 건은 404이고 core를 부르지 않는다', async () => {
    const r = await s.h.reply(s.h.as('cs_agent'), '0194f065-0000-7000-8000-00000000ffff', { kind: 'ANSWER', body: '없는 건에 답변을 보내 봅니다.' }, randomUUID());
    expect([r.status, problem(r.body)]).toEqual([404, 'not-found']);
    expect(s.stub.of('AddInquiryReply')).toHaveLength(0);
  });

  test('F-06-5 ⑥ 같은 Idempotency-Key와 같은 본문은 한 번만 보내고 같은 답을 준다', async () => {
    const caseId = await openInquiry();
    const key = randomUUID();
    const body = { kind: 'ANSWER', body: '같은 답변을 두 번 보내도 한 번만 기록합니다.' };
    const a = await s.h.reply(s.h.as('cs_agent'), caseId, body, key);
    const b = await s.h.reply(s.h.as('cs_agent'), caseId, body, key);
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(b.body).toEqual(a.body);
    expect(s.stub.of('AddInquiryReply')).toHaveLength(1);
    expect(s.messagesOf()).toHaveLength(1);
    expect(s.h.audit.entries.filter((e) => e.recordType === 'CS_CASE_REPLIED')).toHaveLength(1);

    // 같은 키에 다른 본문은 422 idempotency-key-reused이고 core를 다시 부르지 않는다
    const reused = await s.h.reply(s.h.as('cs_agent'), caseId, { kind: 'ANSWER', body: '다른 본문입니다.' }, key);
    expect([reused.status, problem(reused.body)]).toEqual([422, 'idempotency-key-reused']);
    expect(s.stub.of('AddInquiryReply')).toHaveLength(1);
  });

  test('F-06-5 ⑦ 답변 한 번에 감사 기록 CS_CASE_REPLIED가 한 줄 남고 본문은 남지 않는다', async () => {
    const caseId = await openInquiry();
    const me = s.h.as('cs_agent');
    const key = randomUUID();
    const secret = '감사에 남으면 안 되는 답변 본문-7731';
    await s.h.reply(me, caseId, { kind: 'ANSWER', body: secret }, key);
    const rows = s.h.audit.entries.filter((e) => e.recordType === 'CS_CASE_REPLIED');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.payload).toMatchObject({ caseId, inquiryId: INQUIRY_ID, replyKind: 'ANSWER', requestId: key, actorAdminAccountId: me['x-user-id'], actorRole: 'cs_agent' });
    expect(JSON.stringify(rows[0]!.payload)).not.toContain(secret);
    expect(rows[0]!.payload!.bodySha256).toEqual(expect.any(String));
  });
});

describe('F-06-5 답변의 거절 사유', () => {
  test('문의가 이어지지 않은 건은 409 case-not-inquiry이고 해결된 건은 409 case-already-resolved다', async () => {
    const refund = await s.h.intake(caseRequest('REFUND_FAILED', { sourceId: 'refund-1', category: 'REFUND' }));
    const notInquiry = await s.h.reply(s.h.as('cs_agent'), String(refund.body.caseId), { kind: 'ANSWER', body: '환급 실패 건에 답변을 보내 봅니다.' }, randomUUID());
    expect([notInquiry.status, problem(notInquiry.body)]).toEqual([409, 'case-not-inquiry']);

    const caseId = await openInquiry();
    const got = await s.h.get(s.h.as('cs_agent'), caseId);
    const patched = await s.h.patch(s.h.as('cs_agent'), caseId, { status: 'RESOLVED', resultNote: '답변으로 해결했습니다.' }, `"${String(got.body.version)}"`);
    expect(patched.status).toBe(200);
    const resolved = await s.h.reply(s.h.as('cs_agent'), caseId, { kind: 'ANSWER', body: '해결한 건에 다시 답변을 보내 봅니다.' }, randomUUID());
    expect([resolved.status, problem(resolved.body)]).toEqual([409, 'case-already-resolved']);
    expect(s.stub.of('AddInquiryReply')).toHaveLength(0);
  });

  test('닫힌 문의는 409 inquiry-closed이고 core가 멈추면 503 support-unavailable이며 성공 감사를 남기지 않는다', async () => {
    const caseId = await openInquiry();
    s.stub.next('AddInquiryReply', { value: { result: 'INQUIRY_REPLY_RESULT_INQUIRY_CLOSED', status: 'INQUIRY_STATUS_CLOSED' } });
    const closed = await s.h.reply(s.h.as('cs_agent'), caseId, { kind: 'ANSWER', body: '닫힌 문의에 답변을 보내 봅니다.' }, randomUUID());
    expect([closed.status, problem(closed.body)]).toEqual([409, 'inquiry-closed']);

    s.stub.restore('AddInquiryReply');
    s.stub.fail(grpc.status.UNAVAILABLE, 'AddInquiryReply');
    const down = await s.h.reply(s.h.as('cs_agent'), caseId, { kind: 'ANSWER', body: 'core가 멈췄을 때 답변을 보내 봅니다.' }, randomUUID());
    expect([down.status, problem(down.body)]).toEqual([503, 'support-unavailable']);
    expect(s.h.audit.entries.filter((e) => e.recordType === 'CS_CASE_REPLIED')).toHaveLength(0);
  });

  test('본문 0자·2,001자와 모르는 종류는 422, Idempotency-Key가 없거나 틀리면 400이다', async () => {
    const caseId = await openInquiry();
    expect((await s.h.reply(s.h.as('cs_agent'), caseId, { kind: 'ANSWER', body: '' }, randomUUID())).status).toBe(422);
    expect((await s.h.reply(s.h.as('cs_agent'), caseId, { kind: 'ANSWER', body: '가'.repeat(2_001) }, randomUUID())).status).toBe(422);
    expect((await s.h.reply(s.h.as('cs_agent'), caseId, { kind: 'NOTE', body: '모르는 종류입니다.' }, randomUUID())).status).toBe(400);
    const noKey = await s.h.svc.http.inject({ method: 'POST', url: `/v1/ops/cases/${caseId}/replies`, headers: { ...s.h.as('cs_agent'), 'content-type': 'application/json' }, payload: JSON.stringify({ kind: 'ANSWER', body: '열쇠 없는 답변 본문입니다.' }) });
    expect(noKey.statusCode).toBe(400);
    const badKey = await s.h.svc.http.inject({ method: 'POST', url: `/v1/ops/cases/${caseId}/replies`, headers: { ...s.h.as('cs_agent'), 'content-type': 'application/json', 'idempotency-key': 'not-a-uuid' }, payload: JSON.stringify({ kind: 'ANSWER', body: '잘못된 열쇠의 답변 본문입니다.' }) });
    expect(badKey.statusCode).toBe(400);
    expect(s.stub.of('AddInquiryReply')).toHaveLength(0);
  });
});
