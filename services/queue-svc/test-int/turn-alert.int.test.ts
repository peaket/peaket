// Q-T74 차례 임박 웹 푸시의 실제 Valkey 통합 시험(ADR-0533). 진입·취소·입장·셔플 결과는 제품 저장소와 docs/data.md §3의 키로 만든다.
import { createHotRedis, type HotRedis, systemClock } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { leavingOf, leftOf } from '../src/modules/entry/domain/queue.js';
import { RedisEntryStore } from '../src/modules/entry/adapters/redis-entry-store.js';
import { keys, MemoryEventSchedules } from '../src/modules/entry/index.js';
import { queueEntryIdOf } from '../src/modules/entry-record/index.js';
import { RedisStateSnapshots } from '../src/modules/state/index.js';
import { RequestTurnAlert } from '../src/modules/turn-alert/application/request-turn-alert.js';
import { RedisTurnAlertStore, type TurnAlert, TurnAlertWorker } from '../src/modules/turn-alert/index.js';
import { ACCOUNT, JNY, newEvent, newRequest, openSchedule } from '../test/support.js';
import { startValkey, type ValkeyContainer } from './valkey.js';

let valkey: ValkeyContainer;
let redis: HotRedis;
let store: RedisEntryStore;
const schedules = new MemoryEventSchedules();
const expireAtMs = Date.now() + 3_600_000;
const HASH = 'a'.repeat(64);
const alertsKey = (e: string) => `q:{event:${e}}:turnalert`;

beforeAll(async () => {
  valkey = await startValkey();
  redis = await createHotRedis({ url: valkey.url });
  store = new RedisEntryStore(redis);
});
afterAll(async () => {
  await redis?.close();
  valkey?.stop();
});

const cmd = (key: string, name: string, ...args: (string | number)[]) => redis.command([name, key, ...args.map(String)], { key });

/** 1초에 10명씩 serving 100까지 온 회차. 번호는 seq까지 나갔다 */
async function movingEvent(seq = 5_000): Promise<string> {
  const e = newEvent();
  await schedules.set(e, openSchedule(Date.now()));
  await cmd(keys.seq(e), 'SET', seq);
  await cmd(keys.serving(e), 'SET', 100);
  const sec = Math.floor(Date.now() / 1000);
  for (let i = 1; i <= 25; i++) await cmd(keys.servingLog(e), 'ZADD', Math.max(1, 100 - 10 * (12 - i)), sec - 12 + i);
  return e;
}

async function join(e: string, pid: string, seq: number, ticketHash = HASH): Promise<string> {
  const requestId = newRequest();
  expect(await store.record({ pid, eventId: e, requestId, seq, gen: 1, jny: JNY, expireAtMs, ticketHash })).toEqual({ kind: 'RECORDED' });
  return requestId;
}

function system(e: string) {
  const sent: TurnAlert[] = [];
  const make = (pod: string) =>
    new TurnAlertWorker({
      store: new RedisTurnAlertStore(redis, pod),
      snapshots: new RedisStateSnapshots(redis),
      schedules,
      events: { activeEvents: async () => [e] },
      clock: systemClock,
      sender: { send: async (_e, alerts) => void sent.push(...alerts) },
    });
  const request = new RequestTurnAlert(new RedisTurnAlertStore(redis, 'web'), schedules);
  /** 잠금을 풀고 한 바퀴 */
  const round = async () => {
    await cmd(`q:{event:${e}}:turnalert_lock`, 'DEL');
    await make('pod-a').run();
  };
  return { sent, make, round, ask: (pid: string) => request.run({ eventId: e, accountId: ACCOUNT, pid }) };
}

describe('Q-T74 차례 임박 웹 푸시 [Valkey]', () => {
  test('Q-T74 ⑬ 신청한 사람에게 한 번, 신청하지 않은 사람과 먼 사람에게는 0번이다', async () => {
    const e = await movingEvent();
    const t = system(e);
    const requestId = await join(e, 'near', 150);
    await join(e, 'silent', 151);
    await join(e, 'far', 4_900);
    expect(await t.ask('near')).toBe('OK');
    expect(await t.ask('near')).toBe('OK');
    expect(await t.ask('far')).toBe('OK');
    await t.round();
    await t.round();
    expect(t.sent.map((a) => a.queueEntryId)).toEqual([queueEntryIdOf({ eventId: e, pid: 'near', requestId })]);
    expect(Number(await cmd(alertsKey(e), 'ZCARD'))).toBe(1);
    expect(Number(await cmd(alertsKey(e), 'PTTL'))).toBeGreaterThan(0);
  });

  test('Q-T74 ⑭ 두 파드가 함께 돌아도 잠금을 잡은 하나만 넘긴다', async () => {
    const e = await movingEvent();
    const t = system(e);
    for (let i = 0; i < 20; i++) {
      await join(e, `p${i}`, 101 + i);
      await t.ask(`p${i}`);
    }
    await Promise.all([t.make('pod-a').run(), t.make('pod-b').run()]);
    expect(t.sent).toHaveLength(20);
  });

  test('Q-T74 ⑮ 이미 입장했거나 취소했거나 번호가 빠졌거나 차례 뒤 15분이 지났으면 0번이다', async () => {
    const e = await movingEvent();
    const t = system(e);
    await join(e, 'admitted', 150);
    await join(e, 'left', 151);
    await join(e, 'removed', 152);
    await join(e, 'late', 5);
    for (const pid of ['admitted', 'left', 'removed', 'late']) expect(await t.ask(pid)).toBe('OK');

    await cmd(keys.adm('admitted', e), 'SET', `${HASH}:x`);
    const held = (await store.readHeld({ pid: 'left', eventId: e }))!;
    await store.swapHeld({ pid: 'left', eventId: e, from: held.value, to: leavingOf(held) });
    await store.leaveNumber({ eventId: e, seq: 151, ticketHash: HASH, expireAtMs });
    await store.swapHeld({ pid: 'left', eventId: e, from: leavingOf(held), to: leftOf(held) });
    await store.markRemoved({ eventId: e, seq: 152, expireAtMs });
    await cmd(keys.servingLog(e), 'ZADD', 5, Math.floor(Date.now() / 1000) - 15 * 60 - 1);

    await t.round();
    expect(t.sent).toEqual([]);
    expect(Number(await cmd(alertsKey(e), 'EXISTS'))).toBe(0);
    expect(await t.ask('admitted')).toBe('ALREADY_ADMITTED');
    expect(await t.ask('left')).toBe('ENTRY_NOT_FOUND');
  });

  test('Q-T74 ⑯ 로비에서 신청하면 셔플 결과의 번호로, 추가 검증 중이면 통과한 뒤에 보낸다', async () => {
    const e = await movingEvent();
    const t = system(e);
    const lobbyHash = 'b'.repeat(64);
    const requestId = newRequest();
    expect(await store.recordLobby({ pid: 'lobby', eventId: e, requestId, tokenHash: lobbyHash, jny: JNY, expireAtMs })).toBe('RECORDED');
    expect(await t.ask('lobby')).toBe('OK');
    const checkedHash = 'c'.repeat(64);
    await join(e, 'checking', 160, checkedHash);
    await store.markVerifying({ eventId: e, seq: 160, ticketHash: checkedHash, atMs: Date.now(), reason: 'INTERACTION', expireAtMs, verifyExpireAtMs: expireAtMs });
    expect(await t.ask('checking')).toBe('OK');

    await t.round();
    expect(t.sent).toEqual([]);

    await cmd(keys.lobbyResult(lobbyHash), 'SET', '170:1');
    await cmd(keys.batchDone(e), 'HSET', 'pub:lobby', Date.now());
    await t.round();
    expect(t.sent.map((a) => a.queueEntryId)).toEqual([queueEntryIdOf({ eventId: e, pid: 'lobby', requestId })]);

    await cmd(keys.verify(e), 'HSET', checkedHash, `PASSED:${Date.now()}`);
    await t.round();
    expect(t.sent).toHaveLength(2);
  });

  test('Q-T74 ⑰ 다시 줄을 선 사람은 옛 신청으로 받지 않고, 새로 신청하면 새 참여로 받는다', async () => {
    const e = await movingEvent();
    const t = system(e);
    await join(e, 'again', 150);
    await t.ask('again');
    await cmd(keys.dup('again', e), 'DEL');
    const next = await join(e, 'again', 155);
    await t.round();
    expect(t.sent).toEqual([]);
    await t.ask('again');
    await t.round();
    expect(t.sent.map((a) => a.queueEntryId)).toEqual([queueEntryIdOf({ eventId: e, pid: 'again', requestId: next })]);
  });
});
