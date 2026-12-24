// 만료·판매 종료 뒤 다시 줄 서기(docs/features/queue-admission.md §12 Q-T35 ①④·Q-T38 ⑥, POL-002, ADR-0062 결정 30, ADR-0064).
// 진입과 입장 확정이 같은 사람 키 q:dup을 나눠 쓰는 흐름이라 두 모듈을 함께 돌린다. 메모리 저장소(test/rejoin.test.ts)와 실제 Valkey(test-int/rejoin.int.test.ts)에 같은 사례를 돌린다.
import type { Clock } from '@peaket/platform';
import { expect, test } from 'vitest';
import { AdmissionError } from '../src/modules/admission/application/admission-error.js';
import { ConfirmAdmission } from '../src/modules/admission/application/confirm-admission.js';
import { TURN_GRACE_MS } from '../src/modules/admission/domain/admission.js';
import type { AdmissionStore } from '../src/modules/admission/domain/ports.js';
import { DEFAULT_ENTRY_OPTIONS, EnterQueue, type EnterResult } from '../src/modules/entry/application/enter-queue.js';
import { EntryError } from '../src/modules/entry/application/entry-error.js';
import type { EntryStore, EventSchedules } from '../src/modules/entry/domain/ports.js';
import type { EventSchedule } from '../src/modules/entry/domain/queue.js';
import { recordingSignals, signer } from './admission-cases.js';
import { ACCOUNT, DEVICE, JNY, newEvent, newRequest, openSchedule, PID, preverifyToken, tokens } from './support.js';

export interface RejoinWorld {
  entry: EntryStore;
  admission: AdmissionStore;
  schedules: EventSchedules & { set(eventId: string, s: EventSchedule): Promise<void> };
  clock: Clock;
  setServing(eventId: string, serving: number, atMs: number): Promise<void>;
  dup(pid: string, eventId: string): Promise<string | null>;
  setDup(pid: string, eventId: string, value: string): Promise<void>;
  counter(eventId: string): Promise<number>;
  /** 로비 셔플이 끝난 상태: 표시 batch_done lobby = 1:{인원}:1, 게시, 이 참가 토큰의 결과 번호 */
  publishLobby(eventId: string, size: number, tokenHash: string, seq: number): Promise<void>;
}

export function rejoinCases(name: string, make: () => Promise<RejoinWorld>): void {
  async function world(schedule: Partial<EventSchedule> = {}) {
    const w = await make();
    const eventId = newEvent();
    const now = w.clock.now();
    await w.schedules.set(eventId, openSchedule(now, { opensAtMs: now - 3600_000, lobbyShuffle: false, openBatch: true, ...schedule }));
    const enterQueue = new EnterQueue(w.entry, w.schedules, tokens, w.clock, DEFAULT_ENTRY_OPTIONS);
    const app = new ConfirmAdmission(w.admission, w.schedules, tokens, signer, recordingSignals(), w.clock);
    const enter = async (pid = PID) => (await enterQueue.run({ accountId: ACCOUNT, sessionId: 's', pid, eventId, body: { preverifyToken: preverifyToken(w.clock, eventId), deviceId: DEVICE, entryRequestId: newRequest() } })) as EnterResult;
    const confirm = (body: { queueTicket: string } | { lobbyToken: string }) => app.run({ accountId: ACCOUNT, sessionId: 's', pid: PID, eventId, body });
    /** 이 번호까지 부른 지 16분이 지났다 */
    const calledLongAgo = (serving: number) => w.setServing(eventId, serving, now - TURN_GRACE_MS - 60_000);
    return { w, eventId, now, enter, confirm, calledLongAgo };
  }
  const admissionError = async (p: Promise<unknown>): Promise<AdmissionError> => {
    const e = await p.then(() => null, (x: unknown) => x);
    expect(e).toBeInstanceOf(AdmissionError);
    return e as AdmissionError;
  };

  test(`[${name}] Q-T35 ① 차례 뒤 16분에 입장을 확정하면 410(rejoinAllowed true)이고, 다시 진입하면 그동안 온 사람들 뒤의 맨 뒤 새 번호다`, async () => {
    const a = await world();
    const first = await a.enter();
    expect(first.seq).toBe(1);
    for (const pid of ['pid-b', 'pid-c', 'pid-d']) await a.enter(`${pid}-${a.eventId}`);
    await a.calledLongAgo(2);
    const e = await admissionError(a.confirm({ queueTicket: first.queueTicket }));
    expect([e.code, e.rejoinAllowed]).toEqual(['EXPIRED', true]);
    const again = await a.enter();
    expect(again.seq).toBe(5);
    expect(again.queueTicket).not.toBe(first.queueTicket);
    // 옛 대기표는 새 번호의 사람 키를 지우지 못한다
    await admissionError(a.confirm({ queueTicket: first.queueTicket }));
    expect(await a.w.dup(PID, a.eventId)).toMatch(/^5:/);
  });

  test(`[${name}] Q-T35 ④ 사전 셔플 공연의 로비 참가자도 만료 뒤 다시 진입하면 맨 뒤 새 번호다`, async () => {
    const a = await world({ lobbyShuffle: true, openBatch: false });
    const lobbyToken = tokens.lobby({ e: a.eventId, a: ACCOUNT, d: DEVICE, iat: a.now - 3700_000, jny: JNY });
    const hash = tokens.hash(lobbyToken);
    await a.w.publishLobby(a.eventId, 100, hash, 7);
    await a.w.setDup(PID, a.eventId, `LOBBY:${hash}:rq-1`);
    expect((await a.enter(`pid-late-${a.eventId}`)).seq).toBe(101);
    await a.calledLongAgo(50);
    const e = await admissionError(a.confirm({ lobbyToken }));
    expect([e.code, e.rejoinAllowed]).toEqual(['EXPIRED', true]);
    expect((await a.enter()).seq).toBe(102);
  });

  test(`[${name}] Q-T38 ⑥ 판매 종료 뒤에는 만료된 사람도 다시 줄 서지 못한다: 입장 확정은 sale-ended이고 다시 줄 서기를 허용하지 않으며 진입도 번호를 내지 않는다`, async () => {
    const a = await world();
    const first = await a.enter();
    await a.calledLongAgo(1);
    await a.w.schedules.set(a.eventId, openSchedule(a.now, { opensAtMs: a.now - 3600_000, startsAtMs: a.now + 24 * 3600_000 - 1_000, lobbyShuffle: false, openBatch: true }));
    const e = await admissionError(a.confirm({ queueTicket: first.queueTicket }));
    expect(e.code).toBe('SALE_ENDED');
    expect(e.rejoinAllowed ?? false).toBe(false);
    const again = await a.enter(`pid-new-${a.eventId}`).then(() => null, (x: unknown) => x);
    expect(again).toBeInstanceOf(EntryError);
    expect((again as EntryError).code).toBe('SALE_ENDED');
    expect(await a.w.counter(a.eventId)).toBe(1);
  });
}
