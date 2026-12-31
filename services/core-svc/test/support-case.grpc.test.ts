// F-06-5 ops-svc → core-svc SupportCaseService gRPC 시험(core.proto). 실제 SupportCases·MemoryInquiryStore를 쓴다.
// 정본: docs/api/proto/peaket/core/v1/core.proto SupportCaseService, docs/data.md inquiry·inquiry_message.
import { INTERNAL_GRPC_CALLER_HEADER, INTERNAL_GRPC_TOKEN_HEADER } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, test } from 'vitest';
import {
  caseRequestFor,
  firstInquiryMessage,
  MemoryInquiryStore,
  newInquiry,
  SupportCases,
  supportCaseServiceHandlers,
  type InquiryCategory,
  type InquiryReplyNotice,
} from '../src/modules/support/index.js';

const NOW = Date.parse('2026-12-02T00:00:00.000Z');
const TOKEN = 'support-case-token';
let nowMs = NOW;
let store: MemoryInquiryStore;
let cases: SupportCases;
let notices: InquiryReplyNotice[];

beforeEach(() => {
  nowMs = NOW;
  store = new MemoryInquiryStore();
  notices = [];
  cases = new SupportCases({ store, notifier: { notify: async (i) => void notices.push(i) }, now: () => nowMs });
});

const handlers = () => supportCaseServiceHandlers({ cases, token: TOKEN });
const grpcCall = (method: string, request: Record<string, unknown>, headers: Record<string, string> = { [INTERNAL_GRPC_TOKEN_HEADER]: TOKEN, [INTERNAL_GRPC_CALLER_HEADER]: 'ops-svc' }) => {
  // type-escape: proto-loader 처리기를 서버 없이 부르는 경계다(기존 support gRPC 시험과 같은 방식) F-06-5
  const fn = (handlers() as unknown as Record<string, (call: unknown, cb: (e: unknown, v?: unknown) => void) => void>)[method]!;
  return new Promise<{ e: any; v?: any }>((resolve) =>
    fn({ request, metadata: { get: (k: string) => (headers[k] === undefined ? [] : [headers[k]]) } }, (e, v) => resolve({ e, v })),
  );
};

async function seed(o: { category?: InquiryCategory; orderRef?: string | null; eventId?: string; atMs?: number } = {}) {
  const draft = newInquiry({ accountId: randomUUID(), category: o.category ?? 'MERCH', orderRef: o.orderRef ?? null, eventId: o.eventId ?? null, title: '응원봉 배송이 궁금합니다', nowMs: o.atMs ?? NOW });
  const first = firstInquiryMessage(draft.id, '응원봉 배송 예정일을 알고 싶습니다', NOW);
  await store.createInquiry({ inquiry: draft, message: first, outbox: caseRequestFor(draft, first, false) });
  return { draft, first };
}

describe('SupportCaseService gRPC', () => {
  test('F-06-5 ④ GetInquiryRecord는 문의와 기록을 시간 순으로 주고 없는 문의는 NOT_FOUND다', async () => {
    const { draft, first } = await seed({ orderRef: 'ORDER-1' });
    const r = await grpcCall('GetInquiryRecord', { inquiry_id: draft.id, acted_by: randomUUID() });
    expect(r.e).toBeNull();
    expect(r.v).toMatchObject({ inquiry_id: draft.id, number: expect.stringMatching(/^Q-\d{4}-\d{4}$/), account_id: draft.accountId, category: 'MERCH', order_ref: 'ORDER-1', title: '응원봉 배송이 궁금합니다', status: 'INQUIRY_STATUS_RECEIVED', created_at: { seconds: Math.floor(NOW / 1000), nanos: 0 } });
    expect(r.v.messages).toHaveLength(1);
    expect(r.v.messages[0]).toMatchObject({ message_id: first.id, author_kind: 'INQUIRY_AUTHOR_KIND_FAN', kind: 'INQUIRY_MESSAGE_KIND_MESSAGE', body: '응원봉 배송 예정일을 알고 싶습니다', created_at: { seconds: Math.floor(NOW / 1000), nanos: 0 } });
    expect(r.v.messages[0]).not.toHaveProperty('account_id');

    expect((await grpcCall('GetInquiryRecord', { inquiry_id: randomUUID() })).e).toMatchObject({ code: 5 });
  });

  test('R-T57 ① 답을 기다리는 문의만 오래된 차례로 주고, 유형과 회차로 좁힌다. 문의한 계정은 싣지 않는다', async () => {
    const eventId = randomUUID();
    const later = await seed({ category: 'ENTRY', eventId, atMs: NOW + 2 });
    const first = await seed({ category: 'ENTRY', eventId, atMs: NOW + 1 });
    const merch = await seed({ category: 'MERCH', eventId, atMs: NOW + 3 });
    const answered = await seed({ category: 'ENTRY', eventId, atMs: NOW });
    await seed({ category: 'ENTRY', eventId: randomUUID(), atMs: NOW + 4 });
    await grpcCall('AddInquiryReply', { request_id: 'r-1', inquiry_id: answered.draft.id, kind: 'INQUIRY_REPLY_KIND_ANSWER', body: '답변입니다', acted_by: 'admin-1' });
    const idsOf = async (request: Record<string, unknown>) => (await grpcCall('ListUnansweredInquiries', { limit: 50, ...request })).v.items.map((i: { inquiry_id: string }) => i.inquiry_id);
    expect(await idsOf({ category: 'ENTRY', event_id: eventId })).toEqual([first.draft.id, later.draft.id]);
    expect(await idsOf({ event_id: eventId })).toEqual([first.draft.id, later.draft.id, merch.draft.id]);
    const { v } = await grpcCall('ListUnansweredInquiries', { category: 'ENTRY', event_id: eventId, limit: 1 });
    expect(v).toMatchObject({ has_more: true, items: [{ inquiry_id: first.draft.id, category: 'ENTRY', title: '응원봉 배송이 궁금합니다', answered_before: false }] });
    expect(JSON.stringify(v)).not.toContain(first.draft.accountId);
  });

  test('R-T57 ② [ASVS v5.0.0-2.2.1] 조건이 없거나 모르는 유형·UUID가 아닌 회차·범위 밖 건수면 거절한다', async () => {
    for (const request of [{ limit: 50 }, { category: 'WHAT', limit: 50 }, { event_id: 'x', limit: 50 }, { category: 'ENTRY', limit: 0 }, { category: 'ENTRY', limit: 101 }]) {
      expect((await grpcCall('ListUnansweredInquiries', request)).e, JSON.stringify(request)).toMatchObject({ code: 3 });
    }
    expect((await grpcCall('ListUnansweredInquiries', { category: 'ENTRY', limit: 1 }, { [INTERNAL_GRPC_TOKEN_HEADER]: TOKEN, [INTERNAL_GRPC_CALLER_HEADER]: 'purchase-svc' })).e).toMatchObject({ code: 7 });
  });

  test('F-06-5 ① AddInquiryReply ANSWER는 AGENT 기록을 남기고 상태를 ANSWERED로 바꾼다', async () => {
    const { draft } = await seed();
    const requestId = randomUUID();
    nowMs = NOW + 60_000;
    const r = await grpcCall('AddInquiryReply', { request_id: requestId, inquiry_id: draft.id, kind: 'INQUIRY_REPLY_KIND_ANSWER', body: '확인 결과 내일 출고됩니다', acted_by: randomUUID() });
    expect(r.e).toBeNull();
    expect(r.v.result).toBe('INQUIRY_REPLY_RESULT_RECORDED');
    expect(r.v.status).toBe('INQUIRY_STATUS_ANSWERED');
    expect(r.v.message).toMatchObject({ author_kind: 'INQUIRY_AUTHOR_KIND_AGENT', kind: 'INQUIRY_MESSAGE_KIND_ANSWER', body: '확인 결과 내일 출고됩니다', created_at: { seconds: Math.floor(nowMs / 1000), nanos: 0 } });
    expect(store.rows.get(draft.id)).toMatchObject({ status: 'ANSWERED', answeredAtMs: nowMs });
    expect((await store.messages(draft.id)).map((m) => m.authorKind)).toEqual(['FAN', 'AGENT']);
    expect(store.outbox).toHaveLength(1);
  });

  test('F-06-5 ① [ASVS v5.0.0-16.5.2] 알림 적재가 실패해도 답변은 문의에 남고, 같은 request_id를 다시 보내면 답변은 그대로인 채 알림만 나간다', async () => {
    const { draft } = await seed();
    // 접수와 같은 시각이면 두 글의 차례가 우연히 정해진다
    nowMs = NOW + 60_000;
    let down = true;
    cases = new SupportCases({ store, notifier: { notify: async (i) => { if (down) throw new Error('notify 저장소가 멈췄다'); notices.push(i); } }, now: () => nowMs });
    const reply = { request_id: randomUUID(), inquiry_id: draft.id, kind: 'INQUIRY_REPLY_KIND_ANSWER', body: '확인 결과 내일 출고됩니다', acted_by: randomUUID() };
    expect((await grpcCall('AddInquiryReply', reply)).e).toMatchObject({ code: 13 });
    // 팬은 문의 상세에서 답변을 본다
    expect(store.rows.get(draft.id)).toMatchObject({ status: 'ANSWERED' });
    expect((await store.messages(draft.id)).map((m) => m.body)).toEqual(['응원봉 배송 예정일을 알고 싶습니다', '확인 결과 내일 출고됩니다']);
    down = false;
    expect((await grpcCall('AddInquiryReply', reply)).e).toBeNull();
    expect(await store.messages(draft.id)).toHaveLength(2);
    expect(notices).toHaveLength(1);
  });

  test('F-06-5 ① 답변을 저장하면 접수 번호만 담은 팬 알림을 한 번 부른다', async () => {
    const { draft } = await seed();
    const requestId = randomUUID();
    nowMs = NOW + 60_000;
    const body = '확인 결과 내일 출고됩니다';
    const r = await grpcCall('AddInquiryReply', { request_id: requestId, inquiry_id: draft.id, kind: 'INQUIRY_REPLY_KIND_ANSWER', body, acted_by: 'admin-1' });
    expect(r.e).toBeNull();
    expect(notices).toEqual([{ inquiryId: draft.id, accountId: draft.accountId, number: expect.stringMatching(/^Q-\d{4}-\d{4}$/), replyKind: 'ANSWER', requestId }]);
    // 제목·본문 원문·담당자 ID는 알림으로 넘기지 않는다(notify §4.14)
    expect(JSON.stringify(notices[0])).not.toContain(body);
    expect(JSON.stringify(notices[0])).not.toContain('admin-1');
  });

  test('F-06-5 ② 같은 request_id는 같은 기록을 재생하고 다른 본문은 ALREADY_EXISTS다', async () => {
    const { draft } = await seed();
    const requestId = randomUUID();
    nowMs = NOW + 60_000;
    const first = await grpcCall('AddInquiryReply', { request_id: requestId, inquiry_id: draft.id, kind: 'INQUIRY_REPLY_KIND_ANSWER', body: '확인 결과 내일 출고됩니다', acted_by: 'admin-1' });
    const again = await grpcCall('AddInquiryReply', { request_id: requestId, inquiry_id: draft.id, kind: 'INQUIRY_REPLY_KIND_ANSWER', body: '확인 결과 내일 출고됩니다', acted_by: 'admin-1' });
    expect(again.e).toBeNull();
    expect(again.v.message.message_id).toBe(first.v.message.message_id);
    expect(await store.messages(draft.id)).toHaveLength(2);

    const other = await grpcCall('AddInquiryReply', { request_id: requestId, inquiry_id: draft.id, kind: 'INQUIRY_REPLY_KIND_ANSWER', body: '다른 답변입니다', acted_by: 'admin-1' });
    expect(other.e).toMatchObject({ code: 6 });
    expect(await store.messages(draft.id)).toHaveLength(2);

    const { draft: another } = await seed();
    const cross = await grpcCall('AddInquiryReply', { request_id: requestId, inquiry_id: another.id, kind: 'INQUIRY_REPLY_KIND_ANSWER', body: '확인 결과 내일 출고됩니다', acted_by: 'admin-1' });
    expect(cross.e).toMatchObject({ code: 6 });
  });

  test('F-06-5 ③ CloseInquiry는 CLOSED·closed_at·purge_at을 남기고 닫힌 문의의 답변은 INQUIRY_CLOSED다', async () => {
    const { draft } = await seed();
    nowMs = NOW + 120_000;
    const closed = await grpcCall('CloseInquiry', { request_id: randomUUID(), inquiry_id: draft.id, acted_by: 'admin-1' });
    expect(closed.e).toBeNull();
    expect(closed.v).toMatchObject({ status: 'INQUIRY_STATUS_CLOSED', closed_at: { seconds: Math.floor(nowMs / 1000), nanos: 0 } });
    const purge = new Date(nowMs);
    purge.setUTCFullYear(purge.getUTCFullYear() + 5);
    expect(store.rows.get(draft.id)).toMatchObject({ status: 'CLOSED', closedAtMs: nowMs, purgeAtMs: purge.getTime() });

    const again = await grpcCall('CloseInquiry', { request_id: randomUUID(), inquiry_id: draft.id, acted_by: 'admin-1' });
    expect(again.v).toMatchObject({ status: 'INQUIRY_STATUS_CLOSED', closed_at: { seconds: Math.floor(nowMs / 1000), nanos: 0 } });

    const reply = await grpcCall('AddInquiryReply', { request_id: randomUUID(), inquiry_id: draft.id, kind: 'INQUIRY_REPLY_KIND_PROGRESS', body: '진행 경과입니다', acted_by: 'admin-1' });
    expect(reply.e).toBeNull();
    expect(reply.v).toMatchObject({ result: 'INQUIRY_REPLY_RESULT_INQUIRY_CLOSED', status: 'INQUIRY_STATUS_CLOSED' });
    expect(await store.messages(draft.id)).toHaveLength(1);
  });

  test('F-06-5 ⑤ 토큰·호출자·요청 모양을 확인한다', async () => {
    const { draft } = await seed();
    const body = { request_id: randomUUID(), inquiry_id: draft.id, kind: 'INQUIRY_REPLY_KIND_ANSWER', body: '답변입니다', acted_by: 'admin-1' };
    expect((await grpcCall('AddInquiryReply', body, { [INTERNAL_GRPC_CALLER_HEADER]: 'ops-svc' })).e).toMatchObject({ code: 16 });
    expect((await grpcCall('AddInquiryReply', body, { [INTERNAL_GRPC_TOKEN_HEADER]: 'wrong', [INTERNAL_GRPC_CALLER_HEADER]: 'ops-svc' })).e).toMatchObject({ code: 16 });
    expect((await grpcCall('AddInquiryReply', body, { [INTERNAL_GRPC_TOKEN_HEADER]: TOKEN, [INTERNAL_GRPC_CALLER_HEADER]: 'purchase-svc' })).e).toMatchObject({ code: 7 });

    expect((await grpcCall('AddInquiryReply', { ...body, inquiry_id: 'not-a-uuid' })).e).toMatchObject({ code: 3 });
    expect((await grpcCall('AddInquiryReply', { ...body, request_id: '' })).e).toMatchObject({ code: 3 });
    expect((await grpcCall('AddInquiryReply', { ...body, kind: 'INQUIRY_REPLY_KIND_UNSPECIFIED' })).e).toMatchObject({ code: 3 });
    expect((await grpcCall('AddInquiryReply', { ...body, body: '   ' })).e).toMatchObject({ code: 3 });
    expect((await grpcCall('AddInquiryReply', { ...body, inquiry_id: randomUUID() })).e).toMatchObject({ code: 5 });
  });

  test('F-06-5 ① PROGRESS는 IN_PROGRESS로 두고 ANSWER 뒤 새 답변 시각을 남긴다', async () => {
    const { draft } = await seed();
    nowMs = NOW + 30_000;
    const progress = await grpcCall('AddInquiryReply', { request_id: randomUUID(), inquiry_id: draft.id, kind: 'INQUIRY_REPLY_KIND_PROGRESS', body: '판매자에게 확인 중입니다', acted_by: 'admin-1' });
    expect(progress.v).toMatchObject({ result: 'INQUIRY_REPLY_RESULT_RECORDED', status: 'INQUIRY_STATUS_IN_PROGRESS', message: { kind: 'INQUIRY_MESSAGE_KIND_PROGRESS' } });
    expect(store.rows.get(draft.id)).toMatchObject({ status: 'IN_PROGRESS', answeredAtMs: null });

    nowMs = NOW + 60_000;
    const answer = await grpcCall('AddInquiryReply', { request_id: randomUUID(), inquiry_id: draft.id, kind: 'INQUIRY_REPLY_KIND_ANSWER', body: '확인 결과 내일 출고됩니다', acted_by: 'admin-1' });
    expect(answer.v).toMatchObject({ status: 'INQUIRY_STATUS_ANSWERED', message: { kind: 'INQUIRY_MESSAGE_KIND_ANSWER' } });
    expect(store.rows.get(draft.id)).toMatchObject({ status: 'ANSWERED', answeredAtMs: nowMs });
  });
});
