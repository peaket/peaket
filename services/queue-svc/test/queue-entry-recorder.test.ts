// OPS-190 QueueEntryRecorder 단위 시험(ADR-0398). 원장에서 집어 간 대기만 사건으로 만들고, 15분 만료·매진·판매 종료·초당 제한을 본다.
import { fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { MemoryQueueEntryLedger } from '../src/modules/entry-record/adapters/memory-queue-entry-ledger.js';
import { QueueEntryRecorder, type QueueEntryRecordSink } from '../src/modules/entry-record/application/queue-entry-recorder.js';
import { queueEntryIdOf, type QueueEntryMeta, type QueueEntryRecord } from '../src/modules/entry-record/domain/queue-entry-record.js';

const EVENT = '0190f3a1-7c2e-7a00-8000-000000000401';
const NOW = Date.parse('2026-12-03T10:00:00.000Z');

function meta(n: number, o: Partial<QueueEntryMeta> = {}): QueueEntryMeta {
  const pid = `0190f3a1-7c2e-7a00-8000-00000000050${n}`;
  return {
    eventId: EVENT,
    queueEntryId: queueEntryIdOf({ eventId: EVENT, pid, requestId: `request-${n}` }),
    pid,
    journeyId: `0190f3a1-7c2e-7a00-8000-00000000060${n}`,
    number: n,
    entryMode: 'AFTER_OPEN',
    enteredAtMs: NOW - 60_000,
    tokenHash: `${n}`.padStart(64, 'a'),
    verificationRequired: false,
    ...o,
  };
}

function harness(perSecond = 2_000) {
  const ledger = new MemoryQueueEntryLedger();
  const records: QueueEntryRecord[] = [];
  const dropped: number[] = [];
  const waitEnded: string[] = [];
  const sink: QueueEntryRecordSink = {
    offer(record) {
      records.push(record);
      return true;
    },
  };
  const clock = fakeClock({ now: NOW });
  const recorder = new QueueEntryRecorder({ ledger, sink, clock, perSecond, tickMs: 100, onDropped: (n) => dropped.push(n), onWaitEnded: (eventId) => void waitEnded.push(eventId) });
  return { ledger, records, dropped, waitEnded, clock, recorder };
}

describe('OPS-190 QueueEntryRecorder', () => {
  test('OPS-190 ① 입장 확정은 ADMITTED 한 건을 내고 원장에서 지우며, 같은 대기표를 다시 끝내지 않는다', async () => {
    const h = harness();
    const m = meta(1, { verificationRequired: true });
    h.ledger.seed(m);
    h.ledger.seedVerify(EVENT, m.tokenHash, 'PASSED');
    h.ledger.seedTurn(EVENT, 1, NOW - 1_000);
    expect(await h.recorder.endOne(EVENT, m.queueEntryId, { atMs: NOW, reason: null, admissionJti: 'jti-1', firstEtaSec: 12 })).toBe(true);
    expect(await h.recorder.endOne(EVENT, m.queueEntryId, { atMs: NOW, reason: null, admissionJti: 'jti-1' })).toBe(false);
    await h.recorder.flush();
    expect(h.records).toEqual([
      expect.objectContaining({ eventId: EVENT, queueEntryId: m.queueEntryId, admittedAt: NOW, admissionJti: 'jti-1', firstEtaSec: 12, turnAt: NOW - 1_000, removeReason: null, verifyRoute: 'CHALLENGE_PASSED', eventKey: m.queueEntryId }),
    ]);
    expect(await h.ledger.size(EVENT)).toBe(0);
  });

  test('F-04-20 입장 없이 끝난 대기만 지금 대기에서 한 번씩 뺀다', async () => {
    const h = harness();
    const [noShow, blocked, admitted, left, duplicate] = [1, 2, 3, 4, 5].map((n) => meta(n)) as [QueueEntryMeta, QueueEntryMeta, QueueEntryMeta, QueueEntryMeta, QueueEntryMeta];
    for (const m of [noShow, blocked, admitted, left, duplicate]) h.ledger.seed(m);
    await h.recorder.endOne(EVENT, noShow.queueEntryId, { atMs: NOW, reason: 'NO_CONFIRM' });
    await h.recorder.endOne(EVENT, noShow.queueEntryId, { atMs: NOW, reason: 'NO_CONFIRM' });
    await h.recorder.endOne(EVENT, blocked.queueEntryId, { atMs: NOW, reason: 'BLOCKED' });
    expect(h.waitEnded).toEqual([EVENT, EVENT]);
    // 입장은 입장 수로, 취소와 중복은 그 일을 한 곳에서 센다
    await h.recorder.endOne(EVENT, admitted.queueEntryId, { atMs: NOW, reason: null, admissionJti: 'jti-3' });
    await h.recorder.endOne(EVENT, left.queueEntryId, { atMs: NOW, reason: 'LEFT' });
    await h.recorder.endOne(EVENT, duplicate.queueEntryId, { atMs: NOW, reason: 'DUPLICATE' });
    expect(h.waitEnded).toHaveLength(2);
  });

  test('F-04-20 판매 종료로 끝난 대기는 로비에서 번호를 받은 사람까지 빼고, 번호를 받아 가지 않은 묶음 참가는 빼지 않는다', async () => {
    const h = harness();
    h.ledger.seed(meta(1));
    h.ledger.seed(meta(2, { number: null, entryMode: 'LOBBY' }));
    h.ledger.seed(meta(3, { number: null }));
    expect(await h.recorder.endMany({ eventId: EVENT, reason: 'SALE_END', atMs: NOW, maxNumber: null })).toBe(3);
    expect(h.waitEnded).toHaveLength(2);
  });

  test('OPS-190 ② 매진은 soldOutLastSeq 이하만, 판매 종료는 남은 전부를 끝낸다', async () => {
    const h = harness();
    for (const n of [1, 2, 3]) h.ledger.seed(meta(n));
    expect(await h.recorder.endMany({ eventId: EVENT, reason: 'SOLD_OUT', atMs: NOW, maxNumber: 2 })).toBe(2);
    h.recorder.flush();
    expect(h.records.map((r) => r.removeReason)).toEqual(['SOLD_OUT', 'SOLD_OUT']);
    expect(await h.ledger.size(EVENT)).toBe(1);
    expect(await h.recorder.endMany({ eventId: EVENT, reason: 'SALE_END', atMs: NOW, maxNumber: null })).toBe(1);
    h.recorder.flush();
    expect(h.records.map((r) => r.removeReason)).toEqual(['SOLD_OUT', 'SOLD_OUT', 'SALE_END']);
  });

  test('OPS-190 ③ 스위퍼는 차례 뒤 15분 지난 대기를 NO_CONFIRM으로 끝내고, 아직인 대기는 만료 후보에 넣는다', async () => {
    const h = harness();
    const late = meta(1);
    const fresh = meta(2);
    h.ledger.seed(late);
    h.ledger.seed(fresh);
    h.ledger.seedServing(EVENT, 2);
    h.ledger.seedTurn(EVENT, 1, NOW - 16 * 60_000);
    h.ledger.seedTurn(EVENT, 2, NOW);
    expect(await h.recorder.sweep(EVENT, { nowMs: NOW, graceMs: 15 * 60_000, serving: 2, saleEnded: false, expireAtMs: NOW + 86_400_000 })).toBe(1);
    h.recorder.flush();
    expect(h.records).toEqual([expect.objectContaining({ queueEntryId: late.queueEntryId, removeReason: 'NO_CONFIRM', removedAt: NOW, turnAt: NOW - 16 * 60_000 })]);
    expect(await h.ledger.size(EVENT)).toBe(1);
    // 아직 15분이 안 된 대기는 만료 후보에 들어가고, 15분 뒤 endDue가 끝낸다
    expect(await h.recorder.endDue(EVENT, NOW + 14 * 60_000)).toBe(0);
    expect(await h.recorder.endDue(EVENT, NOW + 16 * 60_000)).toBe(1);
    h.recorder.flush();
    expect(h.records.at(-1)).toMatchObject({ queueEntryId: fresh.queueEntryId, removeReason: 'NO_CONFIRM' });
  });

  test('OPS-190 ④ Q-T38 ③ 판매 종료는 남은 전부를 SALE_END로 끝낸다', async () => {
    const h = harness();
    for (const n of [1, 2]) h.ledger.seed(meta(n));
    expect(await h.recorder.sweep(EVENT, { nowMs: NOW, graceMs: 15 * 60_000, serving: 0, saleEnded: true, expireAtMs: NOW + 86_400_000 })).toBe(2);
    h.recorder.flush();
    expect(h.records.map((r) => r.removeReason)).toEqual(['SALE_END', 'SALE_END']);
    expect(await h.ledger.size(EVENT)).toBe(0);
  });

  test('OPS-190 ⑤ 초당 2건 제한이면 100ms마다 1건씩 내보내고, 남은 큐를 버리지 않는다', async () => {
    const h = harness(2);
    for (const n of [1, 2, 3]) h.ledger.seed(meta(n));
    await h.recorder.endMany({ eventId: EVENT, reason: 'SALE_END', atMs: NOW, maxNumber: null });
    expect(h.recorder.size()).toBe(3);
    expect(h.recorder.flush()).toBe(1);
    expect(h.recorder.size()).toBe(2);
    expect(h.recorder.flush()).toBe(1);
    expect(h.recorder.flush()).toBe(1);
    expect(h.recorder.size()).toBe(0);
    expect(h.records).toHaveLength(3);
    expect(h.dropped).toEqual([]);
  });
});
