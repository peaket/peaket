// OPS-190 대기 취소 경로의 LEFT 기록 시험. 실제 LeaveQueue·메모리 저장소를 쓰고, 원장은 메모리 짝으로 둔다.
import { fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { MemoryQueueEntryLedger } from '../src/modules/entry-record/adapters/memory-queue-entry-ledger.js';
import { QueueEntryRecorder, type QueueEntryRecordSink } from '../src/modules/entry-record/application/queue-entry-recorder.js';
import { queueEntryIdOf, type QueueEntryRecord } from '../src/modules/entry-record/domain/queue-entry-record.js';
import { MemoryEntryStore, MemoryEventSchedules } from '../src/modules/entry/adapters/memory-entry-store.js';
import { LeaveQueue } from '../src/modules/entry/application/leave-queue.js';
import { JNY, newEvent, openSchedule, PID } from './support.js';

describe('OPS-190 대기 취소 대기 기록', () => {
  test('OPS-190 ③ 대기 취소는 번호가 실린 LEFT 기록을 한 번 내고 원장에서 지운다', async () => {
    const clock = fakeClock({ now: Date.parse('2026-12-03T10:00:00.000Z') });
    const store = new MemoryEntryStore(clock);
    const schedules = new MemoryEventSchedules();
    const eventId = newEvent();
    const schedule = openSchedule(clock.now());
    await schedules.set(eventId, schedule);
    const requestId = `rq-${eventId}`;
    const expireAtMs = schedule.startsAtMs;
    expect(await store.record({ pid: PID, eventId, requestId, seq: 5, gen: 1, jny: JNY, expireAtMs, ticketHash: 'a'.repeat(64), enteredAtMs: clock.now() - 60_000 })).toEqual({ kind: 'RECORDED' });

    const ledger = new MemoryQueueEntryLedger();
    const records: QueueEntryRecord[] = [];
    const sink: QueueEntryRecordSink = { offer: (r) => (records.push(r), true) };
    const recorder = new QueueEntryRecorder({ ledger, sink, clock, perSecond: 2_000, tickMs: 100 });
    const id = queueEntryIdOf({ eventId, pid: PID, requestId });
    ledger.seed({ eventId, queueEntryId: id, pid: PID, journeyId: JNY, number: 5, entryMode: 'AFTER_OPEN', enteredAtMs: clock.now() - 60_000, tokenHash: '', verificationRequired: false });

    const leave = new LeaveQueue(store, schedules, undefined, undefined, recorder, clock);
    await leave.entry({ eventId, pid: PID });
    recorder.flush();
    expect(records).toEqual([expect.objectContaining({ eventId, queueEntryId: id, number: 5, removeReason: 'LEFT', removedAt: clock.now(), admittedAt: null })]);
    expect(await ledger.size(eventId)).toBe(0);
  });
});
