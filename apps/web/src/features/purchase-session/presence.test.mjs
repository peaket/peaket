import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createExpiryCheck, EXPIRY_CHECK_WAIT_MS, startPresenceController } from './controller.ts';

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

test('프레즌스 ③ 좌석·결제 화면은 명시적 닫기와 머리로 나가기에서만 leave를 부르고, 좌석 → 결제 이동·결제창 이동은 이탈로 보내지 않는다', () => {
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
  // 좌석을 잡았거나 결제하는 중에 머리로 나가려 하면 먼저 묻는다(ADR-0635). 묻고 옮기는 동작은 widgets/app-shell/booking-bar.test.mjs가 본다
  assert.match(seats, /confirmLeave: summaryPhase !== 'selecting'/);
  assert.match(checkout, /confirmLeave: phase === 'ready' && !expired/);
  assert.match(runtime, /if \(leaving\) return leaving;/);
});

test('프레즌스 ④ checkNow는 지금 화면 상태를 바로 보내고 답을 기다리며, 멈춘 뒤에는 보내지 않는다', async () => {
  const f = fake(20_000);
  const handle = startPresenceController(f.deps);
  await flush();
  f.sent.length = 0;
  await handle.checkNow();
  assert.deepEqual(f.sent, [[true, false]]);
  f.setVisible(false);
  await flush();
  f.sent.length = 0;
  await handle.checkNow();
  assert.deepEqual(f.sent, [[false, false]]);
  handle();
  await handle.checkNow();
  assert.equal(f.sent.length, 1);
});

function expiryWorld(ask) {
  const w = { now: 1_000, deadline: 1_000, asked: 0, ended: 0 };
  w.check = createExpiryCheck({
    ask: () => {
      w.asked += 1;
      return ask(w);
    },
    deadline: () => w.deadline,
    now: () => w.now,
    onEnd: () => (w.ended += 1),
  });
  return w;
}

test('S-T46 ⑱ 화면 시한이 다 되면 끝내기 전에 서버에 한 번 묻고, 판매 일시정지로 시한이 늘었으면 끝내지 않는다', async () => {
  const w = expiryWorld(async (x) => void (x.deadline = 6_000));
  w.check();
  w.check();
  await flush();
  assert.deepEqual([w.asked, w.ended], [1, 0]);
  w.now = 6_000;
  w.check();
  assert.equal(w.asked, 2, '새 시한마다 다시 묻는다');
});

test('S-T46 ⑲ 시한이 그대로이거나 묻기에 실패하면 바로 끝내고, 답이 늦으면 3초 뒤에 끝낸다', async () => {
  for (const ask of [async () => undefined, async () => Promise.reject(new Error('net'))]) {
    const w = expiryWorld(ask);
    w.check();
    await flush();
    assert.equal(w.ended, 1);
  }
  const slow = expiryWorld(() => new Promise(() => undefined));
  slow.check();
  slow.now += EXPIRY_CHECK_WAIT_MS - 1;
  slow.check();
  assert.equal(slow.ended, 0);
  slow.now += 1;
  slow.check();
  assert.equal(slow.ended, 1);
  const early = expiryWorld(async () => undefined);
  early.now = 999;
  early.check();
  assert.equal(early.asked, 0);
});
