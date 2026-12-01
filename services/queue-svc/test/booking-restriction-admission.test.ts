// Q-T59 예매 제한의 입장 확정 집행(queue-svc, GAT-310).
// 정본: docs/features/queue-admission.md §6 '예매 제한 확인'·Q-T59, docs/data.md `q:rst`.
// 사본이 ACTIVE이고 끝 시각 전이면 입장 자리·곧 입장 대기열·전진 기록을 건드리지 않고 403 booking-restricted다.
// 판이 큰 LIFTED가 오면 다시 입장하고, 끝 시각이 지난 ACTIVE는 제한이 아니다.
import { randomUUID } from 'node:crypto';
import { fakeClock } from '@peaket/platform';
import { beforeEach, describe, expect, test } from 'vitest';
import { readAdmissionToken, recordingSignals, signer } from './admission-cases.js';
import { MemoryAdmissionStore } from '../src/modules/admission/adapters/memory-admission-store.js';
import { MemoryBookingRestrictions } from '../src/modules/admission/adapters/memory-booking-restrictions.js';
import { AdmissionError } from '../src/modules/admission/application/admission-error.js';
import { ConfirmAdmission } from '../src/modules/admission/application/confirm-admission.js';
import { MemoryEventSchedules } from '../src/modules/entry/adapters/memory-entry-store.js';
import { DEVICE, JNY, newEvent, openSchedule, PID, tokens } from './support.js';

const NOW = Date.parse('2026-12-02T03:00:00.000Z');
const MINUTE = 60_000;
const DAY = 86_400_000;

let clock: ReturnType<typeof fakeClock>;
let store: MemoryAdmissionStore;
let schedules: MemoryEventSchedules;
let restrictions: MemoryBookingRestrictions;
let app: ConfirmAdmission;
let eventId: string;

const ticketOf = (a: string, seq = 3) => tokens.ticket({ e: eventId, a, d: DEVICE, s: seq, g: 1, seg: Math.floor((seq - 1) / 1000), rq: randomUUID(), jny: JNY });

const confirm = (accountId: string, ticket: string, pid = PID) => app.run({ accountId, pid, sessionId: 'sess-1', eventId, body: { queueTicket: ticket } });

const rejects = async (p: Promise<unknown>, code: AdmissionError['code']) => {
  const e = await p.then(
    () => null,
    (x: unknown) => x,
  );
  expect(e).toBeInstanceOf(AdmissionError);
  expect((e as AdmissionError).code).toBe(code);
};

beforeEach(async () => {
  clock = fakeClock({ now: NOW });
  store = new MemoryAdmissionStore(clock);
  schedules = new MemoryEventSchedules();
  restrictions = new MemoryBookingRestrictions();
  app = new ConfirmAdmission(store, schedules, tokens, signer, recordingSignals(), clock, undefined, undefined, restrictions);
  eventId = newEvent();
  await schedules.set(eventId, openSchedule(NOW));
  // 차례는 1분 전에 왔다: serving 5, 전진 기록에도 같은 값
  store.db.ev(eventId).set('serving', 5);
  store.db.servingLog(eventId).set(String(Math.floor((NOW - MINUTE) / 1000)), 5);
});

describe('Q-T59 예매 제한의 입장 확정 집행', () => {
  test('Q-T59 ① ACTIVE 사본이면 403 booking-restricted이고 입장 자리·곧 입장 대기열·전진 기록이 그대로다', async () => {
    const account = randomUUID();
    await restrictions.apply({ accountId: account, restrictionId: 'r1', state: 'ACTIVE', version: 1, untilMs: NOW + DAY });
    const before = { admitted: store.db.ev(eventId).get('admitted'), soon: store.db.soon(eventId).size, calls: store.db.calls(eventId).size };
    await rejects(confirm(account, ticketOf(account)), 'BOOKING_RESTRICTED');
    expect(store.db.ev(eventId).get('admitted')).toBe(before.admitted);
    expect(store.db.soon(eventId).size).toBe(before.soon);
    expect(store.db.calls(eventId).size).toBe(before.calls);
    expect(store.db.admits(eventId).size).toBe(0);
  });

  test('Q-T59 ② 판이 작은 LIFTED를 늦게 보내면 사본이 바뀌지 않고 계속 막는다', async () => {
    const account = randomUUID();
    await restrictions.apply({ accountId: account, restrictionId: 'r1', state: 'ACTIVE', version: 2, untilMs: NOW + DAY });
    expect(await restrictions.apply({ accountId: account, restrictionId: 'r1', state: 'LIFTED', version: 1 })).toEqual({ changed: false });
    expect(await restrictions.read(account)).toMatchObject({ st: 'ACTIVE', ver: 2 });
    await rejects(confirm(account, ticketOf(account)), 'BOOKING_RESTRICTED');
  });

  test('Q-T59 ③ 판이 큰 LIFTED 뒤에는 차례 안이면 ADMITTED다', async () => {
    const account = randomUUID();
    await restrictions.apply({ accountId: account, restrictionId: 'r1', state: 'ACTIVE', version: 2, untilMs: NOW + DAY });
    expect(await restrictions.apply({ accountId: account, restrictionId: 'r1', state: 'LIFTED', version: 3 })).toEqual({ changed: true });
    const out = await confirm(account, ticketOf(account));
    expect(out.status).toBe('ADMITTED');
    if (out.status === 'ADMITTED') expect(readAdmissionToken(out.admissionToken).claims).toMatchObject({ aud: 'purchase', sub: account });
  });

  test('Q-T59 ④ 끝 시각이 지난 ACTIVE 사본은 제한이 아니다', async () => {
    const account = randomUUID();
    await restrictions.apply({ accountId: account, restrictionId: 'r1', state: 'ACTIVE', version: 1, untilMs: NOW - 1 });
    const out = await confirm(account, ticketOf(account));
    expect(out.status).toBe('ADMITTED');
  });
});
