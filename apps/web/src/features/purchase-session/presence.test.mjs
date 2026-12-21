import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startPresenceController } from './controller.ts';

const flush = () => new Promise((resolve) => setImmediate(resolve));

function fake(timeout) {
  let visible = true;
  const docListeners = { visibilitychange: [] };
  const winListeners = { pagehide: [], pageshow: [] };
  let nextId = 1;
  const timers = new Map();
  const doc = {
    get visibilityState() {
      return visible ? 'visible' : 'hidden';
    },
    addEventListener(type, fn) {
      docListeners[type].push(fn);
    },
    removeEventListener(type, fn) {
      docListeners[type] = docListeners[type].filter((x) => x !== fn);
    },
  };
  const win = {
    setTimeout(fn, ms) {
      const id = nextId++;
      timers.set(id, { fn, ms });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    addEventListener(type, fn) {
      winListeners[type].push(fn);
    },
    removeEventListener(type, fn) {
      winListeners[type] = winListeners[type].filter((x) => x !== fn);
    },
  };
  const sent = [];
  const deps = {
    doc,
    win,
    heartbeatMs: timeout,
    send: async (isVisible, keepalive) => {
      sent.push([isVisible, keepalive]);
      return 'ok';
    },
  };
  return {
    deps,
    sent,
    timers,
    setVisible(next) {
      visible = next;
      for (const fn of [...docListeners.visibilitychange]) fn();
    },
    pageHide(persisted = false) {
      for (const fn of [...winListeners.pagehide]) fn({ persisted });
    },
    pageShow() {
      for (const fn of [...winListeners.pageshow]) fn({});
    },
    fireTimer() {
      const first = [...timers.entries()][0];
      assert.ok(first, '예약한 타이머가 있어야 한다');
      timers.delete(first[0]);
      first[1].fn();
    },
    listenerCounts() {
      return [docListeners.visibilitychange.length, winListeners.pagehide.length, winListeners.pageshow.length];
    },
  };
}

test('프레즌스 ① 보이면 바로 true를 보내고 하트비트를 예약하며, 숨김은 keepalive false 신호를 보내고 타이머를 멈춘다', async () => {
  const f = fake(20_000);
  const stop = startPresenceController(f.deps);
  await flush();
  assert.deepEqual(f.sent, [[true, false]]);
  assert.equal([...f.timers.values()][0]?.ms, 20_000);
  f.fireTimer();
  await flush();
  assert.deepEqual(f.sent.at(-1), [true, false]);
  f.setVisible(false);
  await flush();
  assert.deepEqual(f.sent.at(-1), [false, true]);
  assert.equal(f.timers.size, 0);
  f.setVisible(true);
  await flush();
  assert.deepEqual(f.sent.at(-1), [true, false]);
  f.pageHide(true);
  await flush();
  assert.equal(f.sent.at(-1)?.[0], true, 'bfcache pagehide는 숨김 신호를 보내지 않는다');
  f.pageShow();
  await flush();
  assert.deepEqual(f.sent.at(-1), [true, false]);
  stop();
  await flush();
  const count = f.sent.length;
  stop();
  await flush();
  assert.equal(f.sent.length, count, 'stop은 숨김 신호를 보내지 않는다');
  assert.deepEqual(f.listenerCounts(), [0, 0, 0]);
});

test('프레즌스 ② 이름 없는 401은 토큰을 한 번 갱신해 다시 보내고, 거부·종료 응답은 세션 종료 콜백을 부른다', async () => {
  const f = fake(20_000);
  let calls = 0;
  let refresh = 0;
  let ended = 0;
  const stop = startPresenceController({
    ...f.deps,
    refreshToken: async () => {
      refresh += 1;
      return refresh === 1 ? 'ok' : 'rejected';
    },
    onEnded: () => {
      ended += 1;
    },
    send: async (visible) => {
      calls += 1;
      if (calls === 1) return 'refresh';
      if (calls === 2) return 'ok';
      if (!visible) return 'refresh';
      return 'error';
    },
  });
  await flush();
  assert.equal(calls, 2);
  assert.equal(refresh, 1);
  f.setVisible(false);
  await flush();
  assert.equal(refresh, 2);
  assert.equal(ended, 1);
  stop();
  await flush();
  assert.equal(ended, 1);
});

test('프레즌스 ③ 좌석·결제 화면은 명시적 닫기에서만 leave를 부르고, 좌석 → 결제 이동·결제창 이동은 이탈로 보내지 않는다', () => {
  const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
  const seats = read('../../_pages/seats/ui/SeatsLive.tsx');
  const checkout = read('../../_pages/checkout/ui/CheckoutLive.tsx');
  const shell = read('../../../../../packages/ds/src/components/WebShell/WebShell.tsx');
  const runtime = read('../../_pages/seats/model/booking-runtime.ts');
  assert.match(seats, /import\('@\/features\/purchase-session\/presence'\)/);
  assert.match(seats, /onClose: leaveSeats/);
  assert.match(seats, /booking\.leave\(\)/);
  assert.match(seats, /presenceStopRef\.current\?\.\(\)/);
  assert.match(checkout, /import\('@\/features\/purchase-session\/presence'\)/);
  assert.match(checkout, /onClose: leaveCheckout/);
  assert.match(checkout, /backHref: seatsHref/);
  assert.match(shell, /onClose\?: \(\) => void \| Promise<void>/);
  assert.match(shell, /focusClose\(/);
  assert.match(shell, /disabled=\{focusClosing\}/);
  assert.match(runtime, /if \(leaving\) return leaving;/);
});
