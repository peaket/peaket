// OPS-190 입장 확정 경로의 대기 기록 연결 시험. 실제 ConfirmAdmission·메모리 저장소를 쓰고, 원장은 메모리 짝으로 둔다.
import { fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { MemoryAdmissionStore } from '../src/modules/admission/adapters/memory-admission-store.js';
import { ConfirmAdmission } from '../src/modules/admission/application/confirm-admission.js';
import { noAdmissionCounts, noSignals } from '../src/modules/admission/domain/ports.js';
import { MemoryQueueEntryLedger } from '../src/modules/entry-record/adapters/memory-queue-entry-ledger.js';
import { QueueEntryRecorder, type QueueEntryRecordSink } from '../src/modules/entry-record/application/queue-entry-recorder.js';
import { queueEntryIdOf, type QueueEntryRecord } from '../src/modules/entry-record/domain/queue-entry-record.js';
import { MemoryEventSchedules } from '../src/modules/entry/adapters/memory-entry-store.js';
import { signer } from './admission-cases.js';
import { ACCOUNT, DEVICE, JNY, newEvent, openSchedule, PID, tokens } from './support.js';

function harness() {
  const clock = fakeClock({ now: Date.parse('2026-12-03T10:00:00.000Z') });
  const store = new MemoryAdmissionStore(clock);
  const schedules = new MemoryEventSchedules();
  const ledger = new MemoryQueueEntryLedger();
  const records: QueueEntryRecord[] = [];
  const sink: QueueEntryRecordSink = { offer: (r) => (records.push(r), true) };
  const recorder = new QueueEntryRecorder({ ledger, sink, clock, perSecond: 2_000, tickMs: 100 });
  return { clock, store, schedules, ledger, records, recorder };
}

async function world(turnAgoMs: number) {
  const h = harness();
  const eventId = newEvent();
  await h.schedules.set(eventId, openSchedule(h.clock.now()));
  const db = h.store.db;
  db.ev(eventId).set('serving', 200);
  db.servingLog(eventId).set(String(Math.floor((h.clock.now() - turnAgoMs) / 1000)), 200);
  const app = new ConfirmAdmission(h.store, h.schedules, tokens, signer, noSignals, h.clock, undefined, undefined, undefined, noAdmissionCounts, h.recorder);
  const rq = `rq-${eventId}`;
  const ticket = tokens.ticket({ e: eventId, a: ACCOUNT, d: DEVICE, s: 150, g: 1, seg: 0, rq, jny: JNY });
  const id = queueEntryIdOf({ eventId, pid: PID, requestId: rq });
  h.ledger.seed({ eventId, queueEntryId: id, pid: PID, journeyId: JNY, number: 150, entryMode: 'AFTER_OPEN', enteredAtMs: h.clock.now() - 120_000, tokenHash: tokens.hash(ticket), verificationRequired: false });
  return { ...h, eventId, ticket, id, app };
}

describe('OPS-190 입장 확정 대기 기록', () => {
  test('OPS-190 ⑥ Q-T60 ⑦ 입장 확정 성공은 ADMITTED 기록을 한 번 내고 원장에서 지운다. 기록의 여정 ID는 그 대기표의 값이다', async () => {
    const w = await world(60_000);
    const r = await w.app.run({ accountId: ACCOUNT, sessionId: 's', pid: PID, eventId: w.eventId, body: { queueTicket: w.ticket, firstEtaSec: 12 } });
    expect(r.status).toBe('ADMITTED');
    w.recorder.flush();
    expect(w.records).toEqual([expect.objectContaining({ eventId: w.eventId, queueEntryId: w.id, pid: PID, journeyId: JNY, number: 150, admittedAt: w.clock.now(), admissionJti: expect.any(String), firstEtaSec: 12, removeReason: null })]);
    expect(await w.ledger.size(w.eventId)).toBe(0);
  });

  test('OPS-190 ⑦ Q-T60 ⑦ 차례 뒤 15분이 지난 입장 확정은 NO_CONFIRM 기록을 남긴다', async () => {
    const w = await world(16 * 60_000);
    await expect(w.app.run({ accountId: ACCOUNT, sessionId: 's', pid: PID, eventId: w.eventId, body: { queueTicket: w.ticket } })).rejects.toMatchObject({ code: 'EXPIRED' });
    w.recorder.flush();
    expect(w.records).toEqual([expect.objectContaining({ queueEntryId: w.id, journeyId: JNY, removeReason: 'NO_CONFIRM', removedAt: w.clock.now(), admittedAt: null })]);
    expect(await w.ledger.size(w.eventId)).toBe(0);
  });
});
