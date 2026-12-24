// F-04-15 고객 문의 답변 팬 알림(notify §4.14, docs/features/README.md '고객 문의').
// support gRPC AddInquiryReply가 실제 NotificationIntake로 이메일·웹 푸시 작업과 알림함 한 줄을 만들고,
// 같은 request_id를 다시 받아도 작업·알림함이 늘지 않는다. 작업 변수에 문의 제목·본문 원문은 없다.
import { INTERNAL_GRPC_CALLER_HEADER, INTERNAL_GRPC_TOKEN_HEADER } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, test } from 'vitest';
import {
  caseRequestFor,
  firstInquiryMessage,
  IntakeInquiryReplyNotifier,
  MemoryInquiryStore,
  newInquiry,
  SupportCases,
  supportCaseServiceHandlers,
} from '../src/modules/support/index.js';
import {
  MemoryFanNotifyStore,
  MemoryNotificationInboxStore,
  MemoryNotificationIntakeWriter,
  notificationInboxItemView,
  NotificationIntake,
} from '../src/modules/notify/index.js';

const NOW = Date.parse('2026-12-02T00:00:00.000Z');
const TOKEN = 'support-inquiry-notify-token';
let nowMs = NOW;
let store: MemoryInquiryStore;
let fanStore: MemoryFanNotifyStore;
let inbox: MemoryNotificationInboxStore;
let cases: SupportCases;

beforeEach(() => {
  nowMs = NOW;
  store = new MemoryInquiryStore();
  fanStore = new MemoryFanNotifyStore();
  inbox = new MemoryNotificationInboxStore();
  const intake = new NotificationIntake({
    store: fanStore,
    jobWriter: new MemoryNotificationIntakeWriter(fanStore, inbox),
    clock: { now: () => nowMs, monotonicMs: () => nowMs },
    optOutKey: 'test-opt-out-key',
  });
  cases = new SupportCases({ store, notifier: new IntakeInquiryReplyNotifier(intake), now: () => nowMs });
});

async function seed() {
  const draft = newInquiry({ accountId: randomUUID(), category: 'MERCH', orderRef: null, title: '응원봉 배송이 궁금합니다', nowMs: NOW });
  const first = firstInquiryMessage(draft.id, '응원봉 배송 예정일을 알고 싶습니다', NOW);
  await store.createInquiry({ inquiry: draft, message: first, outbox: caseRequestFor(draft, first, false) });
  return draft;
}

function grpcCall(request: Record<string, unknown>) {
  const handlers = supportCaseServiceHandlers({ cases, token: TOKEN }) as unknown as Record<string, (call: unknown, cb: (e: unknown, v?: unknown) => void) => void>;
  return new Promise<{ e: any; v?: any }>((resolve) =>
    handlers.AddInquiryReply!(
      { request, metadata: { get: (k: string) => (k === INTERNAL_GRPC_TOKEN_HEADER ? [TOKEN] : k === INTERNAL_GRPC_CALLER_HEADER ? ['ops-svc'] : []) } },
      (e, v) => resolve({ e, v }),
    ),
  );
}

describe('F-04-15 문의 답변 팬 알림', () => {
  test('답변 한 번에 이메일·웹 푸시 작업과 알림함 한 줄이 생기고, 같은 request_id 재시도는 늘지 않는다 [ASVS v5.0.0-1.3.11]', async () => {
    const draft = await seed();
    const requestId = randomUUID();
    const body = '확인 결과 내일 출고됩니다';
    nowMs = NOW + 60_000;

    const first = await grpcCall({ request_id: requestId, inquiry_id: draft.id, kind: 'INQUIRY_REPLY_KIND_ANSWER', body, acted_by: 'admin-1' });
    expect(first.e).toBeNull();
    expect(first.v).toMatchObject({ result: 'INQUIRY_REPLY_RESULT_RECORDED', status: 'INQUIRY_STATUS_ANSWERED' });

    // 응답을 잃어 ops가 같은 request_id로 다시 보낸 경우: 기록은 재생되고 알림은 중복 키가 거른다.
    const again = await grpcCall({ request_id: requestId, inquiry_id: draft.id, kind: 'INQUIRY_REPLY_KIND_ANSWER', body, acted_by: 'admin-1' });
    expect(again.e).toBeNull();
    expect(again.v).toMatchObject({ result: 'INQUIRY_REPLY_RESULT_RECORDED' });

    expect([...fanStore.jobs.keys()].sort()).toEqual([`INQUIRY_REPLIED:${draft.id}:${requestId}:${draft.accountId}:EMAIL`, `INQUIRY_REPLIED:${draft.id}:${requestId}:${draft.accountId}:WEB_PUSH`]);
    expect(fanStore.jobs.size).toBe(2);
    expect(fanStore.dedup.size).toBe(2);
    expect(inbox.rows.size).toBe(1);

    const row = [...inbox.rows.values()][0]!;
    expect(row).toMatchObject({ kind: 'INQUIRY_REPLIED', category: 'SUPPORT', targetRef: draft.id, accountId: draft.accountId });
    expect(row.vars).toEqual({ replyKind: 'ANSWER', number: expect.stringMatching(/^Q-\d{4}-\d{4}$/), url: `/help/inquiries/${draft.id}` });
    expect(JSON.stringify(row.vars)).not.toContain(body);
    expect(JSON.stringify(row.vars)).not.toContain('응원봉 배송이 궁금합니다');

    const view = notificationInboxItemView(row);
    expect(view).toMatchObject({ category: 'SUPPORT', kind: 'INQUIRY_REPLIED', title: '문의에 답변이 등록되었습니다', url: `/help/inquiries/${draft.id}` });
    expect(view.body).toContain(`접수 번호 ${row.vars.number}`);
    expect(view.body).not.toContain(body);

    for (const job of fanStore.jobs.values()) {
      expect(JSON.stringify(job.vars)).not.toContain(body);
      expect(JSON.stringify(job.vars)).not.toContain('응원봉 배송이 궁금합니다');
      expect(job.vars).not.toHaveProperty('title');
      expect(job.vars).not.toHaveProperty('body');
    }
  });

  test('진행 경과도 같은 종류로 한 번 알리고 제목이 다르다', async () => {
    const draft = await seed();
    nowMs = NOW + 30_000;
    const progress = await grpcCall({ request_id: randomUUID(), inquiry_id: draft.id, kind: 'INQUIRY_REPLY_KIND_PROGRESS', body: '판매자에게 확인 중입니다', acted_by: 'admin-1' });
    expect(progress.e).toBeNull();
    expect(inbox.rows.size).toBe(1);
    const view = notificationInboxItemView([...inbox.rows.values()][0]!);
    expect(view.title).toBe('문의 진행 경과가 등록되었습니다');
    expect(view.body).toContain('진행 경과를');

    nowMs = NOW + 60_000;
    const answer = await grpcCall({ request_id: randomUUID(), inquiry_id: draft.id, kind: 'INQUIRY_REPLY_KIND_ANSWER', body: '확인 결과 내일 출고됩니다', acted_by: 'admin-1' });
    expect(answer.e).toBeNull();
    expect(inbox.rows.size).toBe(2);
    expect(fanStore.jobs.size).toBe(4);
  });
});
