// O-T54 SW-06 화면 꺼짐 방지(Screen Wake Lock) 시험(계획 FIX-scanner-web-2026-12-23 §2 app/wake-lock.ts). 정본: docs/features/offline-gate.md §6.2 근무 준비.
// 대역은 W3C Screen Wake Lock의 모양(request('screen') → release 사건이 있는 sentinel)만 흉내 낸다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deferred, settle } from './scanner-fixture.ts';

type Status = 'on' | 'off' | 'unsupported';
interface WakeLockApi {
  request(type: 'screen'): Promise<Sentinel>;
}
interface WakeLockHandle {
  start(): unknown;
  stop(): unknown;
  visible(): unknown;
}
const MODULE = '../src/widgets/live-session/model/wake-lock.ts';
async function create(api: WakeLockApi | undefined) {
  const m = (await import(MODULE).catch(() => ({}))) as { createWakeLock?: (o: { api: WakeLockApi | undefined; onStatus(s: Status): void }) => WakeLockHandle };
  assert.equal(typeof m.createWakeLock, 'function', `${MODULE}의 createWakeLock이 없다`);
  const statuses: Status[] = [];
  return { lock: m.createWakeLock!({ api, onStatus: (s) => void statuses.push(s) }), last: () => statuses.at(-1) };
}
/** 브라우저의 WakeLockSentinel처럼 release()나 시스템 해제 때 release 사건을 낸다 */
class Sentinel extends EventTarget {
  released = false;
  async release(): Promise<void> {
    if (this.released) return;
    this.released = true;
    this.dispatchEvent(new Event('release'));
  }
}
function fakeApi(o: { fail?: () => boolean } = {}) {
  const sentinels: Sentinel[] = [];
  const types: string[] = [];
  const api: WakeLockApi = {
    async request(type) {
      types.push(type);
      if (o.fail?.()) throw new DOMException('배터리 절약', 'NotAllowedError');
      const s = new Sentinel();
      sentinels.push(s);
      return s;
    },
  };
  return { api, sentinels, types };
}

test("O-T54 SW-06 ① start는 'screen' 잠금을 걸고 on을 알리며, stop은 잠금을 풀고 off를 알린다", async () => {
  const f = fakeApi();
  const { lock, last } = await create(f.api);
  lock.start();
  await settle();
  assert.deepEqual(f.types, ['screen']);
  assert.equal(last(), 'on');
  lock.stop();
  await settle();
  assert.equal(f.sentinels[0]!.released, true);
  assert.equal(last(), 'off');
});

test('O-T54 SW-06 ② 시스템이 잠금을 풀면(화면이 가려짐) off이고 다시 보이면 새로 건다. 걸려 있을 때는 겹쳐 걸지 않는다', async () => {
  const f = fakeApi();
  const { lock, last } = await create(f.api);
  lock.start();
  await settle();
  lock.visible();
  await settle();
  assert.equal(f.types.length, 1, '이미 걸려 있다');
  await f.sentinels[0]!.release();
  await settle();
  assert.equal(last(), 'off');
  lock.visible();
  await settle();
  assert.equal(f.types.length, 2);
  assert.equal(last(), 'on');
});

test('O-T54 SW-06 ③ stop 뒤에는 화면이 다시 보여도 걸지 않는다', async () => {
  const f = fakeApi();
  const { lock, last } = await create(f.api);
  lock.start();
  await settle();
  lock.stop();
  await settle();
  lock.visible();
  await settle();
  assert.equal(f.types.length, 1);
  assert.equal(last(), 'off');
});

test('O-T54 SW-06 ④ API가 없으면 unsupported이고, 요청이 거절되면 던지지 않고 off이며 다시 보일 때 다시 해 본다', async () => {
  const none = await create(undefined);
  none.lock.start();
  await settle();
  assert.equal(none.last(), 'unsupported');

  let fail = true;
  const f = fakeApi({ fail: () => fail });
  const { lock, last } = await create(f.api);
  lock.start();
  await settle();
  assert.equal(last(), 'off');
  fail = false;
  lock.visible();
  await settle();
  assert.equal(last(), 'on');
});

test('O-T54 SW-06 ⑤ 잠금을 기다리는 동안 stop하면 늦게 온 잠금을 바로 푼다', async () => {
  const gate = deferred<Sentinel>();
  const { lock, last } = await create({ request: () => gate.promise });
  lock.start();
  lock.stop();
  const late = new Sentinel();
  gate.resolve(late);
  await settle();
  assert.equal(late.released, true);
  assert.equal(last(), 'off');
});
