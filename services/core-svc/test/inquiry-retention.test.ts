// FR-069 보관 기간이 지난 문의 지우기의 판정과 정비 일(ADR-0551). 실제 표와 권한은 test-int/inquiry-retention.int.test.ts가 본다.
import { randomUUID } from 'node:crypto';
import { fakeClock, INTERNAL_GRPC_CALLER_HEADER, INTERNAL_GRPC_TOKEN_HEADER } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { caseRequestFor, firstInquiryMessage, inquiryPurgeable, inquiryRetentionTask, MemoryInquiryStore, newInquiry, SupportCases, supportCaseServiceHandlers, type InquiryRecord } from '../src/modules/support/index.js';

const NOW = Date.parse('2032-01-10T00:00:00.000Z');
const at = (iso: string) => Date.parse(iso);
const closed = (o: Partial<InquiryRecord>): InquiryRecord => ({
  id: randomUUID(), number: 'Q-2612-0001', accountId: randomUUID(), category: 'OTHER', orderRef: null, eventId: null, title: '보관 기간 시험 문의', createdAtMs: at('2026-12-01T00:00:00Z'),
  status: 'CLOSED', caseId: null, answeredAtMs: null, fanViewedAtMs: null, closedAtMs: at('2026-12-20T00:00:00Z'), purgeAtMs: at('2027-12-20T00:00:00Z'), ...o,
});

describe('FR-069 보관 기간이 지난 문의 지우기', () => {
  test('R-T27 보관 ① 닫혔고 기한이 지난 문의만 지운다. 기한 전, 열린 문의, 분쟁·수사 보전 표시가 있는 문의는 남긴다', () => {
    expect(inquiryPurgeable(closed({}), NOW)).toBe(true);
    expect(inquiryPurgeable(closed({ purgeAtMs: NOW + 1 }), NOW)).toBe(false);
    expect(inquiryPurgeable(closed({ status: 'ANSWERED', closedAtMs: null, purgeAtMs: null }), NOW)).toBe(false);
    for (const retentionHold of ['DISPUTE', 'INVESTIGATION'] as const) expect(inquiryPurgeable(closed({ retentionHold }), NOW), retentionHold).toBe(false);
  });

  test('R-T27 보관 ② purge_at이 잘못 짧아도 주문 문의는 닫힌 뒤 5년, 분쟁 유형은 3년 전에는 지우지 않는다', () => {
    const order = closed({ orderRef: 'ord-1' });
    expect(inquiryPurgeable(order, at('2031-12-19T23:59:59Z'))).toBe(false);
    expect(inquiryPurgeable(order, at('2031-12-20T00:00:00Z'))).toBe(true);
    const dispute = closed({ category: 'SELLER_DISPUTE' });
    expect(inquiryPurgeable(dispute, at('2029-12-19T23:59:59Z'))).toBe(false);
    expect(inquiryPurgeable(dispute, at('2029-12-20T00:00:00Z'))).toBe(true);
  });

  test('R-T27 보관 ③ 정비 일은 묶음을 끝까지 돌고, 멈춤 신호를 받으면 다음 묶음을 시작하지 않는다', async () => {
    const store = new MemoryInquiryStore();
    const kept: string[] = [];
    for (let n = 0; n < 6; n++) {
      const draft = newInquiry({ accountId: randomUUID(), category: 'OTHER', orderRef: null, title: '보관 기간 시험 문의', nowMs: at('2026-12-01T00:00:00Z') + n * 86_400_000 });
      const first = firstInquiryMessage(draft.id, '보관 기간이 지나면 지워지는 문의 본문입니다', draft.createdAtMs);
      const made = await store.createInquiry({ inquiry: draft, message: first, outbox: caseRequestFor(draft, first, false) });
      await store.update(closed({ ...made.inquiry, status: 'CLOSED', closedAtMs: at('2026-12-20T00:00:00Z'), purgeAtMs: at('2027-12-20T00:00:00Z'), ...(n === 5 ? { retentionHold: 'DISPUTE' as const } : {}) }));
      if (n === 5) kept.push(draft.id);
    }
    const task = inquiryRetentionTask(store, fakeClock({ now: NOW }), { batch: 2 });
    expect([task.name, task.when]).toEqual(['inquiry-retention', 'daily']);
    const stopped = new AbortController();
    stopped.abort();
    expect(await task.run(stopped.signal)).toEqual({ purged: 0 });
    expect(await task.run(new AbortController().signal)).toEqual({ purged: 5 });
    expect(await store.get(kept[0]!)).not.toBeNull();
    expect(await store.messages(kept[0]!)).toHaveLength(1);
  });

  test('R-T27 보관 ④ gRPC 보전 표시는 까닭 둘과 풀기만 받고, 모르는 값을 풀기로 읽지 않는다. 없는 문의는 NOT_FOUND다', async () => {
    const store = new MemoryInquiryStore();
    const draft = newInquiry({ accountId: randomUUID(), category: 'OTHER', orderRef: null, title: '보전 표시 시험 문의', nowMs: NOW });
    const first = firstInquiryMessage(draft.id, '보전 표시를 붙이고 푸는 문의 본문입니다', NOW);
    await store.createInquiry({ inquiry: draft, message: first, outbox: caseRequestFor(draft, first, false) });
    const cases = new SupportCases({ store, notifier: { notify: async () => undefined }, now: () => NOW });
    const headers: Record<string, string> = { [INTERNAL_GRPC_TOKEN_HEADER]: 't', [INTERNAL_GRPC_CALLER_HEADER]: 'ops-svc' };
    // type-escape: proto-loader 처리기를 서버 없이 부르는 경계다(support-case.grpc.test.ts와 같은 방식)
    const fn = (supportCaseServiceHandlers({ cases, token: 't' }) as unknown as Record<string, (call: unknown, cb: (e: { code: number } | null, v?: { hold: string }) => void) => void>).SetInquiryRetentionHold!;
    const call = (inquiry_id: string, hold: string) => new Promise<{ code?: number; hold?: string }>((resolve) => fn({ request: { inquiry_id, hold }, metadata: { get: (k: string) => [headers[k]] } }, (e, v) => resolve(e ? { code: e.code } : { hold: v!.hold })));
    expect(await call(draft.id, 'INQUIRY_RETENTION_HOLD_INVESTIGATION')).toEqual({ hold: 'INQUIRY_RETENTION_HOLD_INVESTIGATION' });
    expect(await call(draft.id, '7')).toEqual({ code: 3 });
    expect((await store.get(draft.id))!.retentionHold).toBe('INVESTIGATION');
    expect(await call(draft.id, 'INQUIRY_RETENTION_HOLD_UNSPECIFIED')).toEqual({ hold: 'INQUIRY_RETENTION_HOLD_UNSPECIFIED' });
    expect(await call(randomUUID(), 'INQUIRY_RETENTION_HOLD_DISPUTE')).toEqual({ code: 5 });
  });
});
