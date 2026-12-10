// OPS-190 판매 상태 사건의 대기 기록 연결 시험. ApplySaleChange가 매진·판매 종료 때 남은 대기를 끝내는지 본다.
import { fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { MemoryQueueEntryLedger } from '../src/modules/entry-record/adapters/memory-queue-entry-ledger.js';
import { QueueEntryRecorder, type QueueEntryRecordSink } from '../src/modules/entry-record/application/queue-entry-recorder.js';
import { queueEntryIdOf, type QueueEntryMeta, type QueueEntryRecord } from '../src/modules/entry-record/domain/queue-entry-record.js';
import type { EventSchedule } from '../src/modules/entry/domain/queue.js';
import { ApplySaleChange } from '../src/modules/sale/application/apply-sale-change.js';
import type { SaleStates } from '../src/modules/sale/domain/sale.js';

const EVENT = 'ev-sale-190';
const NOW = Date.parse('2026-12-03T10:00:00.000Z');
const SCHEDULE: EventSchedule = { opensAtMs: NOW - 3_600_000, startsAtMs: NOW + 86_400_000, lobbyShuffle: false, openBatch: false };

function meta(n: number): QueueEntryMeta {
  const pid = `pid-sale-${n}`;
  return {
    eventId: EVENT,
    queueEntryId: queueEntryIdOf({ eventId: EVENT, pid, requestId: `rq-${n}` }),
    pid,
    journeyId: `0190f3a1-7c2e-7a00-8000-00000000080${n}`,
    number: n,
    entryMode: 'AFTER_OPEN',
    enteredAtMs: NOW - 60_000,
    tokenHash: '',
    verificationRequired: false,
  };
}

function harness(state: 'SOLD_OUT' | 'ENDED', soldOutLastSeq?: number) {
  const clock = fakeClock({ now: NOW });
  const ledger = new MemoryQueueEntryLedger();
  const records: QueueEntryRecord[] = [];
  const sink: QueueEntryRecordSink = { offer: (r) => (records.push(r), true) };
  const recorder = new QueueEntryRecorder({ ledger, sink, clock, perSecond: 2_000, tickMs: 100 });
  for (const n of [1, 2, 3]) ledger.seed(meta(n));
  const states: SaleStates = {
    apply: async () => ({ kind: 'APPLIED', current: { state, version: 2 }, ...(soldOutLastSeq !== undefined ? { soldOutLastSeq } : {}) }),
    current: async () => ({ state, version: 2 }),
  };
  const apply = new ApplySaleChange(states, { get: async () => SCHEDULE }, clock, { entryRecord: recorder });
  return { records, recorder, apply };
}

describe('OPS-190 판매 상태 대기 기록', () => {
  test('OPS-190 ⑤ 매진은 soldOutLastSeq 이하만 SOLD_OUT으로 끝낸다', async () => {
    const h = harness('SOLD_OUT', 2);
    await h.apply.run({ eventId: EVENT, status: 'SOLD_OUT', version: 2, soldOutTiers: [], available: 0, held: 0, paying: 0, eventKey: 'k', changedAt: new Date(NOW).toISOString() });
    // ApplySaleChange는 응답을 기다리지 않고 endMany를 시작한다. 큐에 들어갈 때까지 한 번 양보한다
    await new Promise((r) => setTimeout(r, 0));
    h.recorder.flush();
    expect(h.records.map((r) => [r.number, r.removeReason])).toEqual([
      [1, 'SOLD_OUT'],
      [2, 'SOLD_OUT'],
    ]);
  });

  test('OPS-190 ⑤ 판매 종료는 남은 전부를 SALE_END로 끝낸다', async () => {
    const h = harness('ENDED');
    await h.apply.run({ eventId: EVENT, status: 'ENDED', version: 2, soldOutTiers: [], available: 0, held: 0, paying: 0, eventKey: 'k', changedAt: new Date(NOW).toISOString() });
    await new Promise((r) => setTimeout(r, 0));
    h.recorder.flush();
    expect(h.records.map((r) => [r.number, r.removeReason])).toEqual([
      [1, 'SALE_END'],
      [2, 'SALE_END'],
      [3, 'SALE_END'],
    ]);
  });
});
