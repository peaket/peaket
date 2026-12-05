// R-T16 F-07-16 G-2: KOPIS_REPORT_FAILED CS 처리함 건의 eventKey·본문·Outbox 어댑터 시험.
// 정본: transfer-refund §7.1·d5 §7.6(기한 없음), docs/review/plans/F-07-16-g2.md §3.
import { fakeClock, type Database } from '@peaket/platform';
import { CaseRequested } from '@peaket/contracts/asyncapi';
import { describe, expect, test, vi } from 'vitest';

const { outbox, outboxTx } = vi.hoisted(() => ({
  outbox: [] as { topic: string; key: string; payload: Uint8Array }[],
  outboxTx: [] as unknown[],
}));

vi.mock(import('@peaket/platform'), async (importOriginal) => {
  const real = await importOriginal();
  return {
    ...real,
    writeOutbox: async (tx: unknown, _clock: unknown, messages: readonly { topic: string; key: string; payload: Uint8Array }[]) => {
      outboxTx.push(tx);
      outbox.push(...messages);
      return messages.map(() => 'outbox-id');
    },
  };
});

import { kopisReportCaseEventKey, kopisReportCaseRequest, OutboxKopisOverdueCases } from '../src/modules/kopis/index.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const rawOf = (m: { payload: Uint8Array }): Record<string, unknown> => JSON.parse(Buffer.from(m.payload).toString('utf8')) as Record<string, unknown>;

describe('R-T16 F-07-16 G-2 KOPIS_REPORT_FAILED CS 건', () => {
  test('R-T16 고정 입력은 고정 UUID이고, 다른 날짜나 회차는 다른 eventKey다', () => {
    const expected = '08f57742-fb0f-8359-a149-ba3587a323d1';
    expect(kopisReportCaseEventKey('2026-12-01', 'evt-1')).toBe(expected);
    expect(expected).toMatch(UUID);
    expect(kopisReportCaseEventKey('2026-12-02', 'evt-1')).not.toBe(expected);
    expect(kopisReportCaseEventKey('2026-12-01', 'evt-2')).not.toBe(expected);
  });

  test('R-T16 본문 원문은 정확한 일곱 칸이고 계정·결제 정보가 없다', () => {
    const nowMs = Date.parse('2026-12-03T00:00:00.000Z');
    const m = kopisReportCaseRequest({ reportDate: '2026-12-01', eventId: 'evt-1', nowMs });
    expect(m.topic).toBe('support.cases-requested');
    expect(m.key).toBe('2026-12-01:evt-1');
    const raw = rawOf(m);
    expect(raw).toEqual({
      eventKey: '08f57742-fb0f-8359-a149-ba3587a323d1',
      kind: 'KOPIS_REPORT_FAILED',
      sourceId: '2026-12-01:evt-1',
      category: 'REPORT_OVERDUE',
      followUp: false,
      hold: false,
      createdAt: '2026-12-03T00:00:00.000Z',
    });
    expect(Object.keys(raw).sort()).toEqual(['category', 'createdAt', 'eventKey', 'followUp', 'hold', 'kind', 'sourceId']);
    expect(CaseRequested.safeParse(raw).success).toBe(true);
    expect(JSON.stringify(raw)).not.toMatch(/account|payment|amount/i);
  });

  test('R-T16 어댑터는 트랜잭션 콜백의 tx로 Outbox에 한 번 쓴다', async () => {
    outbox.length = 0;
    outboxTx.length = 0;
    const tx = { sentinel: 'tx' };
    const db = { transaction: async (fn: (t: unknown) => Promise<unknown>) => fn(tx) } as unknown as Database;
    const clock = fakeClock({ now: Date.parse('2026-12-03T00:00:00.000Z') });
    await new OutboxKopisOverdueCases(db, clock).raise({ reportDate: '2026-12-01', eventId: 'evt-1' });
    expect(outboxTx).toEqual([tx]);
    expect(outbox).toHaveLength(1);
    expect(rawOf(outbox[0]!)).toMatchObject({ kind: 'KOPIS_REPORT_FAILED', sourceId: '2026-12-01:evt-1', createdAt: '2026-12-03T00:00:00.000Z' });
  });
});
