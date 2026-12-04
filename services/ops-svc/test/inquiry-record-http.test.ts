// F-06-5 ⑭ SCR-045 문의 건 상세의 문의 기록(2026-12-04 kind 확인 결함 K4, 계획 F-06-5 '남은 몫 2026-12-04').
// 정본: openapi getOpsCase·CsCaseDetail.messages("문의 건만. 시간 순 기록")·InquiryMessage(칸 여섯, AGENT authorDisplay '피켓 고객센터', 담당자 이름·계정 ID 없음),
// core.proto SupportCaseService.GetInquiryRecord(inquiry_id = 그 CS 건의 target_ref, acted_by = 조회한 관리 계정, 대상은 INQUIRY와 문의로 접수한 DISPUTE·MINOR_CONTRACT_CANCEL),
// d5 §5.30 "담당자 화면(SCR-045)은 같은 패턴을 가려 보인다"·§7.6 '[우·문의] 문의 기록(시간 순)', docs/security/asvs/support.md '§7②6호' 행,
// docs/security/data-classification.md '고객 문의' 행(저장값은 바꾸지 않고 로그에 내용 출력 금지).
// 계획의 [가정]: 가림은 ops-svc가 응답 전에 한다(바꿀 글 '(계좌번호 가림)', 모든 작성자 본문), authorDisplay FAN '팬'·SYSTEM '피켓', core를 못 읽으면 상세는 200이고 messages 칸이 없다.
// core-svc는 정본 설명자로 띄운 실제 gRPC 서버 대역(support-case-support.ts)이고 ops-svc는 시작 조립과 같은 GrpcSupportCases로 부른다(경계 대역, 업무 로직 가짜 아님).
// 구현 전 트리에서는 상세에 messages가 없고 core GetInquiryRecord를 부르지 않아 행동으로 실패한다.
import * as grpc from '@grpc/grpc-js';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { caseRequest, type OpsRole } from './cs-support.js';
import { ACCOUNT_ID, INQUIRY_ID, supportCaseHarness, type SupportCaseHarness } from './support-case-support.js';

const tsOf = (iso: string) => {
  const ms = Date.parse(iso);
  return { seconds: Math.floor(ms / 1000), nanos: (ms % 1000) * 1_000_000 };
};

const RAW_ACCOUNT = '110-123-456789';
const RAW_ACCOUNT_2 = '9876 543 210';
const FAN_BODY = `환불은 [은행] ${RAW_ACCOUNT} 계좌로 받고 싶습니다.`;
const PROGRESS_BODY = '판매자에게 확인 중입니다. 연락처 010-1234-5678, 예매번호 2026112000042, 주문 ord-1234567890은 그대로 둡니다.';
const SYSTEM_BODY = '답변 뒤 14일 동안 추가 문의가 없으면 문의를 닫습니다.';
const ANSWER_BODY = `말씀하신 ${RAW_ACCOUNT_2} 계좌로 환급을 요청했습니다.`;
const AT = ['2026-11-20T14:30:00.000Z', '2026-11-21T01:00:00.000Z', '2026-11-23T02:00:00.000Z', '2026-11-23T03:15:00.000Z'] as const;

/** core가 돌려주는 문의와 기록(시간 순, core.proto GetInquiryRecordResponse) */
const RECORD = {
  inquiry_id: INQUIRY_ID,
  number: 'Q-2611-0042',
  account_id: ACCOUNT_ID,
  category: 'CANCEL_REFUND',
  order_ref: '2026112000042',
  title: '환불 계좌 문의',
  status: 'INQUIRY_STATUS_ANSWERED',
  created_at: tsOf(AT[0]),
  messages: [
    { message_id: 'msg-1', author_kind: 'INQUIRY_AUTHOR_KIND_FAN', kind: 'INQUIRY_MESSAGE_KIND_MESSAGE', body: FAN_BODY, created_at: tsOf(AT[0]) },
    { message_id: 'msg-2', author_kind: 'INQUIRY_AUTHOR_KIND_AGENT', kind: 'INQUIRY_MESSAGE_KIND_PROGRESS', body: PROGRESS_BODY, created_at: tsOf(AT[1]) },
    { message_id: 'msg-3', author_kind: 'INQUIRY_AUTHOR_KIND_SYSTEM', kind: 'INQUIRY_MESSAGE_KIND_PROGRESS', body: SYSTEM_BODY, created_at: tsOf(AT[2]) },
    { message_id: 'msg-4', author_kind: 'INQUIRY_AUTHOR_KIND_AGENT', kind: 'INQUIRY_MESSAGE_KIND_ANSWER', body: ANSWER_BODY, created_at: tsOf(AT[3]) },
  ],
};

const DISPUTE_INQUIRY = '0194f065-0000-7000-8000-0000000000a3';
const MINOR_INQUIRY = '0194f065-0000-7000-8000-0000000000a4';

let s: SupportCaseHarness;
beforeEach(async () => {
  s = await supportCaseHarness({ record: RECORD });
});
afterEach(async () => {
  await s?.close();
});

async function openInquiry(): Promise<string> {
  const r = await s.h.intake(caseRequest('INQUIRY', { sourceId: INQUIRY_ID, category: 'CANCEL_REFUND' }));
  expect([r.status, r.body.accepted], JSON.stringify(r.body)).toEqual([202, true]);
  return String(r.body.caseId);
}

const recordCalls = () => s.stub.of('GetInquiryRecord');
const unavailableLines = () => s.h.logs.lines().filter((l) => l.event === 'cs-case-inquiry-record-unavailable');

describe('F-06-5 ⑭ 문의 건 상세의 문의 기록', () => {
  test('F-06-5 ⑭ 세부 1 문의 건 상세가 core 기록을 시간 순으로 칸 여섯(messageId·authorKind·authorDisplay·kind·body·createdAt)만 싣고, core에는 inquiry_id = 건의 targetRef·acted_by = 조회한 관리 계정으로 묻는다 [ASVS v5.0.0-8.2.2]', async () => {
    const caseId = await openInquiry();
    const me = s.h.as('cs_agent');
    const r = await s.h.get(me, caseId);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ caseId, kind: 'INQUIRY', targetRef: INQUIRY_ID });
    expect(r.body.messages).toEqual([
      { messageId: 'msg-1', authorKind: 'FAN', authorDisplay: '팬', kind: 'MESSAGE', body: expect.any(String), createdAt: AT[0] },
      { messageId: 'msg-2', authorKind: 'AGENT', authorDisplay: '피켓 고객센터', kind: 'PROGRESS', body: PROGRESS_BODY, createdAt: AT[1] },
      { messageId: 'msg-3', authorKind: 'SYSTEM', authorDisplay: '피켓', kind: 'PROGRESS', body: SYSTEM_BODY, createdAt: AT[2] },
      { messageId: 'msg-4', authorKind: 'AGENT', authorDisplay: '피켓 고객센터', kind: 'ANSWER', body: expect.any(String), createdAt: AT[3] },
    ]);
    const calls = recordCalls();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ inquiry_id: INQUIRY_ID, acted_by: me['x-user-id'] });
  });

  test('F-06-5 ⑭ 세부 2 본문의 계좌번호 꼴은 작성자와 상관없이 (계좌번호 가림)으로 바꾸고 휴대폰·예매번호·ord- 주문번호는 그대로 두며, 응답 원문 어디에도 그 숫자열이 없다 [ASVS v5.0.0-8.2.3]', async () => {
    const caseId = await openInquiry();
    const r = await s.h.svc.http.inject({ method: 'GET', url: `/v1/ops/cases/${caseId}`, headers: s.h.as('cs_agent') });
    expect(r.statusCode).toBe(200);
    const body = JSON.parse(r.payload) as { messages?: Array<{ messageId: string; body: string }> };
    expect((body.messages ?? []).map((m) => [m.messageId, m.body])).toEqual([
      ['msg-1', '환불은 [은행] (계좌번호 가림) 계좌로 받고 싶습니다.'],
      ['msg-2', PROGRESS_BODY],
      ['msg-3', SYSTEM_BODY],
      ['msg-4', '말씀하신 (계좌번호 가림) 계좌로 환급을 요청했습니다.'],
    ]);
    for (const raw of [RAW_ACCOUNT, RAW_ACCOUNT.replace(/-/g, ''), RAW_ACCOUNT_2, RAW_ACCOUNT_2.replace(/ /g, '')]) expect(r.payload).not.toContain(raw);
  });

  test('F-06-5 ⑭ 세부 3 문의가 이어진 세 종류(INQUIRY·DISPUTE·MINOR_CONTRACT_CANCEL)만 기록을 싣고, 다른 종류는 messages 칸이 없고 core를 부르지 않는다', async () => {
    const me = s.h.as('cs_agent');
    const inquiry = await openInquiry();
    const disputed = await s.h.intake(caseRequest('DISPUTE', { sourceId: DISPUTE_INQUIRY, category: 'SELLER_DISPUTE' }));
    expect(disputed.body.accepted, JSON.stringify(disputed.body)).toBe(true);
    const dispute = String(disputed.body.caseId);
    const minor = await s.h.seed('MINOR_CONTRACT_CANCEL', MINOR_INQUIRY);
    for (const caseId of [inquiry, dispute, minor]) {
      const r = await s.h.get(me, caseId);
      expect(r.status, caseId).toBe(200);
      expect((r.body.messages as unknown[] | undefined)?.length, caseId).toBe(4);
    }
    expect(recordCalls().map((c) => c.inquiry_id)).toEqual([INQUIRY_ID, DISPUTE_INQUIRY, MINOR_INQUIRY]);

    for (const [kind, targetRef] of [['REFUND_FAILED', '0194f065-0000-7000-8000-0000000000b1'], ['TICKET_NOT_ISSUED', '0194f065-0000-7000-8000-0000000000b2']] as const) {
      const caseId = await s.h.seed(kind, targetRef);
      const r = await s.h.get(me, caseId);
      expect(r.status, kind).toBe(200);
      expect(Object.keys(r.body), kind).not.toContain('messages');
    }
    expect(recordCalls()).toHaveLength(3);
  });

  test('F-06-5 ⑭ 세부 4 cs_agent·cs_lead·operator·commander가 같은 가린 기록을 보고, 응답에 조회한 관리 계정 ID·팬 계정 ID가 없다 [ASVS v5.0.0-8.2.3]', async () => {
    const caseId = await openInquiry();
    const roles: OpsRole[] = ['cs_agent', 'cs_lead', 'operator', 'commander'];
    const seen: unknown[] = [];
    for (const role of roles) {
      const me = s.h.as(role);
      const r = await s.h.svc.http.inject({ method: 'GET', url: `/v1/ops/cases/${caseId}`, headers: me });
      expect(r.statusCode, role).toBe(200);
      const body = JSON.parse(r.payload) as { messages?: unknown };
      seen.push(body.messages);
      expect(r.payload, role).not.toContain(me['x-user-id']);
      expect(r.payload, role).not.toContain(ACCOUNT_ID);
      expect(r.payload, role).not.toContain(RAW_ACCOUNT);
    }
    expect(Array.isArray(seen[0]) && (seen[0] as unknown[]).length).toBe(4);
    for (const other of seen.slice(1)) expect(other).toEqual(seen[0]);
    expect(recordCalls()).toHaveLength(4);
  });

  test('F-06-5 ⑭ 세부 5 core가 UNAVAILABLE·NOT_FOUND·DEADLINE_EXCEEDED·UNAUTHENTICATED·INTERNAL이면 상세는 200이고 messages 칸이 없으며, 실패마다 경고 cs-case-inquiry-record-unavailable 한 줄에 본문·계정 ID가 없다', async () => {
    const caseId = await openInquiry();
    const me = s.h.as('cs_lead');
    // 멈춤·없는 문의·느린 core(마감 넘김)·내부 토큰 불일치·core 내부 오류(시험 리뷰 TR-04)
    const codes = [grpc.status.UNAVAILABLE, grpc.status.NOT_FOUND, grpc.status.DEADLINE_EXCEEDED, grpc.status.UNAUTHENTICATED, grpc.status.INTERNAL] as const;
    for (const [i, code] of codes.entries()) {
      const expectedLines = i + 1;
      s.stub.set('GetInquiryRecord', { code });
      const r = await s.h.get(me, caseId);
      expect(r.status, String(code)).toBe(200);
      expect(r.body, String(code)).toMatchObject({ caseId, kind: 'INQUIRY', status: 'OPEN' });
      expect(Object.keys(r.body), String(code)).not.toContain('messages');
      expect(unavailableLines(), String(code)).toHaveLength(expectedLines);
    }
    expect(recordCalls()).toHaveLength(codes.length);
    for (const line of unavailableLines()) {
      expect(line).toMatchObject({ level: 'warn', event: 'cs-case-inquiry-record-unavailable' });
      const text = JSON.stringify(line);
      for (const hidden of [ACCOUNT_ID, me['x-user-id']!, RAW_ACCOUNT, '환불은', '판매자에게']) expect(text).not.toContain(hidden);
    }

    // core가 돌아오면 같은 건에 기록이 다시 실린다(칸 없음은 '못 읽음'이지 '기록 없음'이 아니다)
    s.stub.restore('GetInquiryRecord');
    const back = await s.h.get(me, caseId);
    expect((back.body.messages as unknown[] | undefined)?.length).toBe(4);
  });
  test('F-06-5 ⑭ 세부 9 core 기록 줄의 author_kind·kind가 UNSPECIFIED·모르는 값이거나 created_at·message_id가 빈 줄은 내보내지 않고 정상 줄만 차례대로 실으며, 내용·계정 없는 경고 한 줄을 남긴다', async () => {
    // 시험 이의 2 감독 결정 ①(2026-12-04): 계약 열거(openapi InquiryMessage)로 나타낼 수 없는 원천의 계약 위반 줄은 버린다.
    // 기본값으로 바꾸면 팬 글이 담당자·시스템 글로 보여 가림 판단이 틀어진다. 경고는 이벤트 이름과 건 ID·까닭 칸만이다
    const DROPPED = ['작성자 없는 줄 본문', '종류 없는 줄 본문', '모르는 값 줄 본문', '시각 없는 줄 본문', '아이디 없는 줄 본문'];
    s.stub.set('GetInquiryRecord', {
      value: {
        ...RECORD,
        messages: [
          { message_id: 'msg-ok1', author_kind: 'INQUIRY_AUTHOR_KIND_FAN', kind: 'INQUIRY_MESSAGE_KIND_MESSAGE', body: '배송 예정일이 궁금합니다.', created_at: tsOf(AT[0]) },
          { message_id: 'msg-u1', author_kind: 'INQUIRY_AUTHOR_KIND_UNSPECIFIED', kind: 'INQUIRY_MESSAGE_KIND_ANSWER', body: DROPPED[0], created_at: tsOf(AT[0]) },
          { message_id: 'msg-ok2', author_kind: 'INQUIRY_AUTHOR_KIND_AGENT', kind: 'INQUIRY_MESSAGE_KIND_PROGRESS', body: '판매자에게 확인 중입니다.', created_at: tsOf(AT[1]) },
          { message_id: 'msg-u2', author_kind: 'INQUIRY_AUTHOR_KIND_AGENT', kind: 'INQUIRY_MESSAGE_KIND_UNSPECIFIED', body: DROPPED[1], created_at: tsOf(AT[1]) },
          // 열거에 없는 번호(proto3 열린 열거라 그대로 실려 온다)
          { message_id: 'msg-u3', author_kind: 7, kind: 9, body: DROPPED[2], created_at: tsOf(AT[2]) },
          { message_id: 'msg-ok3', author_kind: 'INQUIRY_AUTHOR_KIND_SYSTEM', kind: 'INQUIRY_MESSAGE_KIND_PROGRESS', body: '답변 뒤 14일 동안 추가 문의가 없으면 닫습니다.', created_at: tsOf(AT[2]) },
          { message_id: 'msg-u4', author_kind: 'INQUIRY_AUTHOR_KIND_FAN', kind: 'INQUIRY_MESSAGE_KIND_MESSAGE', body: DROPPED[3] },
          { message_id: '', author_kind: 'INQUIRY_AUTHOR_KIND_FAN', kind: 'INQUIRY_MESSAGE_KIND_MESSAGE', body: DROPPED[4], created_at: tsOf(AT[3]) },
        ],
      },
    });
    const caseId = await openInquiry();
    const me = s.h.as('cs_agent');
    const r = await s.h.svc.http.inject({ method: 'GET', url: `/v1/ops/cases/${caseId}`, headers: me });
    expect(r.statusCode).toBe(200);
    const body = JSON.parse(r.payload) as { messages?: unknown };
    // 정상 줄만, core가 준 차례 그대로
    expect(body.messages).toEqual([
      { messageId: 'msg-ok1', authorKind: 'FAN', authorDisplay: '팬', kind: 'MESSAGE', body: '배송 예정일이 궁금합니다.', createdAt: AT[0] },
      { messageId: 'msg-ok2', authorKind: 'AGENT', authorDisplay: '피켓 고객센터', kind: 'PROGRESS', body: '판매자에게 확인 중입니다.', createdAt: AT[1] },
      { messageId: 'msg-ok3', authorKind: 'SYSTEM', authorDisplay: '피켓', kind: 'PROGRESS', body: '답변 뒤 14일 동안 추가 문의가 없으면 닫습니다.', createdAt: AT[2] },
    ]);
    for (const hidden of [...DROPPED, 'msg-u1', 'msg-u2', 'msg-u3', 'msg-u4', 'UNSPECIFIED']) expect(r.payload).not.toContain(hidden);

    // 경고: 이 읽기에서 그 건의 warn 줄은 하나이고(못 읽음 경고와 다른 이벤트), 칸은 event·caseId·까닭(reason)과 로그 공통 칸뿐이다
    const warns = s.h.logs.lines().filter((l) => l.level === 'warn' && l.caseId === caseId);
    expect(warns).toHaveLength(1);
    const w = warns[0]!;
    expect(typeof w.event === 'string' && w.event.length > 0 && w.event !== 'cs-case-inquiry-record-unavailable', String(w.event)).toBe(true);
    expect(w).toHaveProperty('reason');
    const COMMON = new Set(['level', 'ts', 'msg', 'service', 'env', 'version', 'az', 'pod', 'traceId', 'spanId']);
    expect(Object.keys(w).filter((k) => !COMMON.has(k)).sort()).toEqual(['caseId', 'event', 'reason']);
    const text = JSON.stringify(w);
    for (const hidden of [...DROPPED, '배송 예정일', ACCOUNT_ID, me['x-user-id']!, INQUIRY_ID]) expect(text).not.toContain(hidden);
    expect(unavailableLines()).toHaveLength(0);
  });
});
