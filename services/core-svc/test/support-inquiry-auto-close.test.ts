// F-04-15 답변 뒤 14일 [가정] 자동 닫기(docs/data.md inquiry.closed_at, docs/features/README.md '고객 문의').
// ANSWERED이고 answered_at + 14일이 지난 문의만 CLOSED가 되고 purge_at은 닫힌 시각 + 5년(굿즈 문의, ADR-0551)이다.
// 아직 14일이 안 된 답변·추가 문의로 IN_PROGRESS가 된 건·이미 닫힌 건은 그대로다. 두 번째 실행은 0건(멱등)이다.
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, test } from 'vitest';
import {
  caseRequestFor,
  firstInquiryMessage,
  InquiryAutoClose,
  inquiryPurgeAtMs,
  MemoryInquiryStore,
  newInquiry,
  type InquiryRecord,
  type InquiryStatus,
} from '../src/modules/support/index.js';

const NOW = Date.parse('2026-12-02T00:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;
let store: MemoryInquiryStore;
let signalCounts: number[];
let logs: Record<string, unknown>[];

beforeEach(() => {
  store = new MemoryInquiryStore();
  signalCounts = [];
  logs = [];
});

async function seed(o: { answeredAtMs: number; status: InquiryStatus; closedAtMs?: number }): Promise<InquiryRecord> {
  const draft = newInquiry({ accountId: randomUUID(), category: 'MERCH', orderRef: null, title: '자동 닫기 시험 문의', nowMs: NOW - 30 * DAY });
  const first = firstInquiryMessage(draft.id, '자동으로 닫히는지 확인하는 문의 본문입니다', NOW - 30 * DAY);
  const made = await store.createInquiry({ inquiry: draft, message: first, outbox: caseRequestFor(draft, first, false) });
  const next: InquiryRecord = {
    ...made.inquiry,
    status: o.status,
    answeredAtMs: o.answeredAtMs,
    ...(o.closedAtMs === undefined ? {} : { closedAtMs: o.closedAtMs, purgeAtMs: inquiryPurgeAtMs(o.closedAtMs, 5) }),
  };
  await store.update(next);
  return next;
}

const worker = (batch?: number) =>
  new InquiryAutoClose({
    store,
    now: () => NOW,
    batch: batch ?? 500,
    signals: { autoClosed: (n) => void signalCounts.push(n) },
    log: (line) => void logs.push(line),
  });

describe('F-04-15 문의 14일 자동 닫기', () => {
  test('답변 뒤 14일이 지난 ANSWERED만 닫고 purge_at은 닫힌 시각 + 5년(굿즈 문의, ADR-0551)이다', async () => {
    const due = await seed({ answeredAtMs: NOW - 15 * DAY, status: 'ANSWERED' });
    const exact = await seed({ answeredAtMs: NOW - 14 * DAY, status: 'ANSWERED' });
    const fresh = await seed({ answeredAtMs: NOW - 13 * DAY, status: 'ANSWERED' });
    const progress = await seed({ answeredAtMs: NOW - 20 * DAY, status: 'IN_PROGRESS' });
    const closed = await seed({ answeredAtMs: NOW - 20 * DAY, status: 'CLOSED', closedAtMs: NOW - 2 * DAY });

    const report = await worker().run();
    expect(report.closed).toBe(2);
    expect(signalCounts).toEqual([2]);
    expect(logs).toEqual([{ kind: 'support-inquiry-auto-close', closed: 2, cutoffMs: NOW - 14 * DAY }]);

    for (const row of [due, exact]) {
      expect(store.rows.get(row.id)).toMatchObject({ status: 'CLOSED', closedAtMs: NOW, purgeAtMs: inquiryPurgeAtMs(NOW, 5) });
    }
    expect(store.rows.get(fresh.id)).toMatchObject({ status: 'ANSWERED', closedAtMs: null, purgeAtMs: null });
    expect(store.rows.get(progress.id)).toMatchObject({ status: 'IN_PROGRESS' });
    expect(store.rows.get(closed.id)).toMatchObject({ status: 'CLOSED', closedAtMs: NOW - 2 * DAY, purgeAtMs: inquiryPurgeAtMs(NOW - 2 * DAY, 5) });

    // 같은 시각에 다시 돌아도 닫을 문의가 없다(멱등). 지표·로그도 늘지 않는다.
    const again = await worker().run();
    expect(again.closed).toBe(0);
    expect(signalCounts).toEqual([2]);
    expect(logs).toHaveLength(1);
  });

  test('묶음 크기보다 많으면 나눠 닫고, 한 바퀴에 모두 닫는다', async () => {
    const rows = await Promise.all([0, 1, 2].map(() => seed({ answeredAtMs: NOW - 20 * DAY, status: 'ANSWERED' })));
    const report = await worker(1).run();
    expect(report.closed).toBe(3);
    for (const row of rows) expect(store.rows.get(row.id)?.status).toBe('CLOSED');
    expect(signalCounts).toEqual([3]);
  });
});
