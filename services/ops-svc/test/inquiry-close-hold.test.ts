// SCR-045 문의 닫기와 보전 표시(openapi updateOpsCase·putOpsCaseInquiryHold, core.proto SupportCaseService, ADR-0551).
// core-svc는 실제 gRPC 서버 대역이고 ops-svc는 시작 조립과 같은 클라이언트로 부른다.
import * as grpc from '@grpc/grpc-js';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { caseRequest } from './cs-support.js';
import { INQUIRY_ID, supportCaseHarness, type SupportCaseHarness } from './support-case-support.js';

let s: SupportCaseHarness;
beforeEach(async () => {
  s = await supportCaseHarness();
});
afterEach(async () => {
  await s?.close();
});
const problem = (b: Record<string, unknown>): string => String(b.type ?? '').split('/').pop() ?? '';
const open = async (kind: 'INQUIRY' | 'DISPUTE' = 'INQUIRY') => String((await s.h.intake(caseRequest(kind, { sourceId: INQUIRY_ID, category: kind === 'INQUIRY' ? 'OTHER' : 'SELLER_DISPUTE' }))).body.caseId);
const etag = async (caseId: string) => `"${String((await s.h.get(s.h.as('cs_agent'), caseId)).body.version)}"`;
const resolve = async (caseId: string, extra: Record<string, unknown> = {}) => s.h.patch(s.h.as('cs_agent'), caseId, { status: 'RESOLVED', resultNote: '답변으로 마쳤습니다', ...extra }, await etag(caseId));
const hold = async (role: 'cs_agent' | 'cs_lead' | 'operator', caseId: string, body: unknown, ifMatch?: string) => {
  const match = ifMatch ?? (await etag(caseId));
  const r = await s.h.svc.http.inject({ method: 'PUT', url: `/v1/ops/cases/${caseId}/inquiry-hold`, headers: { ...s.h.as(role), 'content-type': 'application/json', ...(match ? { 'if-match': match } : {}) }, payload: JSON.stringify(body) });
  return { status: r.statusCode, body: JSON.parse(r.payload) as Record<string, unknown> };
};

describe('FR-069 문의 닫기(ADR-0551)', () => {
  test('R-T27 닫기 ① 문의 건을 해결하면 core의 문의를 닫고, 담당자가 확인했을 때만 일반 문의로 알린다', async () => {
    const caseId = await open();
    const r = await resolve(caseId, { inquiryGeneral: true });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(s.stub.of('CloseInquiry')).toEqual([expect.objectContaining({ request_id: `case-resolve:${caseId}`, inquiry_id: INQUIRY_ID, general_confirmed: true })]);
    const audit = s.h.audit.entries.filter((e) => e.recordType === 'CS_CASE_UPDATED').at(-1)!;
    expect(audit.payload).toMatchObject({ toStatus: 'RESOLVED', inquiryGeneral: 'true' });

    const dispute = await open('DISPUTE');
    expect((await resolve(dispute)).status).toBe(200);
    expect(s.stub.of('CloseInquiry').at(-1)).toMatchObject({ general_confirmed: false });
  });

  test('R-T27 닫기 ② core가 멈추면 503이고 건은 열린 채 남아 다시 닫을 수 있다. 이미 없는 문의면 건만 해결한다', async () => {
    const caseId = await open();
    s.stub.fail(grpc.status.UNAVAILABLE, 'CloseInquiry');
    const down = await resolve(caseId);
    expect([down.status, problem(down.body)]).toEqual([503, 'support-unavailable']);
    expect((await s.h.get(s.h.as('cs_agent'), caseId)).body.status).toBe('OPEN');
    s.stub.fail(grpc.status.NOT_FOUND, 'CloseInquiry');
    expect((await resolve(caseId)).status).toBe(200);
  });

  test('R-T27 닫기 ③ 일반 문의 확인은 문의 건을 해결할 때만 받고, 상태를 바꾸지 않는 갱신은 문의를 닫지 않는다', async () => {
    const dispute = await open('DISPUTE');
    expect((await resolve(dispute, { inquiryGeneral: true })).status).toBe(400);
    expect((await s.h.patch(s.h.as('cs_agent'), dispute, { status: 'IN_PROGRESS', inquiryGeneral: true }, await etag(dispute))).status).toBe(400);
    expect((await s.h.patch(s.h.as('cs_agent'), dispute, { status: 'IN_PROGRESS' }, await etag(dispute))).status).toBe(200);
    expect(s.stub.of('CloseInquiry')).toHaveLength(0);
  });
});

describe('FR-069 문의 보전 표시(ADR-0551)', () => {
  test('R-T27 보전 ① CS 담당자가 해결한 문의에도 표시하고 풀 수 있고, 감사에 누가 무엇으로 바꿨는지 남는다', async () => {
    const caseId = await open();
    expect((await resolve(caseId)).status).toBe(200);
    expect(await hold('cs_agent', caseId, { hold: 'INVESTIGATION' })).toEqual({ status: 200, body: { hold: 'INVESTIGATION', purgeAt: expect.any(String) } });
    expect((await hold('cs_lead', caseId, { hold: null })).body.hold).toBeNull();
    expect(s.stub.of('SetInquiryRetentionHold').map((c) => [c.inquiry_id, c.hold])).toEqual([[INQUIRY_ID, 'INQUIRY_RETENTION_HOLD_INVESTIGATION'], [INQUIRY_ID, 'INQUIRY_RETENTION_HOLD_UNSPECIFIED']]);
    const rows = s.h.audit.entries.filter((e) => e.recordType === 'CS_INQUIRY_HOLD_SET');
    expect(rows.map((e) => [e.payload!.hold, e.payload!.actorRole])).toEqual([['INVESTIGATION', 'cs_agent'], [null, 'cs_lead']]);
  });

  test('R-T27 보전 ② 다른 역할은 403, 모르는 까닭은 400, 문의가 아닌 건은 409, 지운 문의는 404, core가 멈추면 503이고 감사를 남기지 않는다', async () => {
    const caseId = await open();
    expect((await hold('operator', caseId, { hold: 'DISPUTE' })).status).toBe(403);
    for (const body of [{ hold: 'OTHER' }, {}, { hold: 'DISPUTE', note: 'x' }]) expect((await hold('cs_agent', caseId, body)).status).toBe(400);
    const refund = String((await s.h.intake(caseRequest('REFUND_FAILED', { sourceId: 'refund-9', category: 'REFUND' }))).body.caseId);
    const notInquiry = await hold('cs_agent', refund, { hold: 'DISPUTE' });
    expect([notInquiry.status, problem(notInquiry.body)]).toEqual([409, 'case-not-inquiry']);
    expect(s.stub.of('SetInquiryRetentionHold')).toHaveLength(0);
    s.stub.fail(grpc.status.NOT_FOUND, 'SetInquiryRetentionHold');
    expect((await hold('cs_agent', caseId, { hold: 'DISPUTE' })).status).toBe(404);
    s.stub.fail(grpc.status.UNAVAILABLE, 'SetInquiryRetentionHold');
    expect((await hold('cs_agent', caseId, { hold: 'DISPUTE' })).status).toBe(503);
    expect(s.h.audit.entries.filter((e) => e.recordType === 'CS_INQUIRY_HOLD_SET')).toHaveLength(0);
  });

  test('R-T27 보전 ④ 판이 없으면 428, 옛 판이면 412이고 core를 부르지 않는다. 표시하면 건의 판이 하나 올라간다', async () => {
    const caseId = await open();
    const first = await etag(caseId);
    expect((await hold('cs_agent', caseId, { hold: 'DISPUTE' }, '')).status).toBe(428);
    expect((await hold('cs_agent', caseId, { hold: 'DISPUTE' }, first)).status).toBe(200);
    expect(await etag(caseId)).not.toBe(first);
    expect((await hold('cs_lead', caseId, { hold: null }, first)).status).toBe(412);
    expect(s.stub.of('SetInquiryRetentionHold')).toHaveLength(1);
  });

  test('R-T27 보전 ③ 건 상세가 보전 표시와 지우는 날을 함께 싣는다', async () => {
    const caseId = await open();
    expect((await s.h.get(s.h.as('cs_agent'), caseId)).body.inquiryRetention).toEqual({ hold: null, purgeAt: null });
    s.stub.next('GetInquiryRecord', { value: { inquiry_id: INQUIRY_ID, messages: [], retention_hold: 'INQUIRY_RETENTION_HOLD_DISPUTE', purge_at: { seconds: 1_900_000_000, nanos: 0 } } });
    expect((await s.h.get(s.h.as('cs_agent'), caseId)).body.inquiryRetention).toEqual({ hold: 'DISPUTE', purgeAt: '2030-03-17T17:46:40.000Z' });
  });
});
