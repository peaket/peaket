// SCR-037 현장 운영 5초 주기 조회 운전자 시험.
// 시작·주기·수동 새로고침·연타 방지·실패해도 마지막 값 유지·숨은 탭 중단·오래된 값 판정을 가짜 타이머로 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  OPS_STALE_MS,
  createOpsStatusPoller,
  opsStatusFreshnessOf,
} from './ops-poll.ts';

const flush = () => new Promise((resolve) => setImmediate(resolve));

function fakeTimers(start = 1_000) {
  let now = start;
  let id = 0;
  const timers = new Map();
  return {
    timers: {
      setTimeout(fn, ms) {
        id += 1;
        timers.set(id, { fn, at: now + ms });
        return id;
      },
      clearTimeout(handle) {
        timers.delete(handle);
      },
      now: () => now,
    },
    advance(ms) {
      now += ms;
      for (const [handle, timer] of [...timers].sort((a, b) => a[1].at - b[1].at)) {
        if (timer.at > now) continue;
        timers.delete(handle);
        timer.fn();
      }
    },
    count: () => timers.size,
  };
}

test('SCR-037 ③ 5초마다 묻고 stop 뒤에는 더 묻지 않는다', async () => {
  const clock = fakeTimers();
  const states = [];
  let calls = 0;
  const poller = createOpsStatusPoller({
    fetchStatus: async () => {
      calls += 1;
      return { n: calls };
    },
    onChange: (s) => states.push(s),
    errorText: (e) => (e instanceof Error ? e.message : String(e)),
    intervalMs: 5_000,
    timers: clock.timers,
  });

  poller.start();
  await flush();
  assert.equal(calls, 1);
  assert.equal(states.at(-1).data.n, 1);
  assert.equal(states.at(-1).loading, false);
  assert.equal(states.at(-1).failures, 0);
  assert.equal(states.at(-1).updatedAt, 1_000);

  clock.advance(5_000);
  await flush();
  assert.equal(calls, 2);
  assert.equal(states.at(-1).data.n, 2);

  poller.stop();
  clock.advance(5_000);
  await flush();
  assert.equal(calls, 2);
});

test('SCR-037 ③ 실패하면 마지막 값을 지우지 않고 두 번 잇달아 실패하면 오래된 값이다', async () => {
  const clock = fakeTimers();
  const states = [];
  let fail = false;
  const poller = createOpsStatusPoller({
    fetchStatus: async () => {
      if (fail) throw new Error('서버에 연결하지 못했습니다');
      return { n: 1 };
    },
    onChange: (s) => states.push(s),
    errorText: (e) => (e instanceof Error ? e.message : String(e)),
    intervalMs: 5_000,
    timers: clock.timers,
  });

  poller.start();
  await flush();
  assert.equal(states.at(-1).data.n, 1);

  fail = true;
  poller.refresh();
  await flush();
  assert.equal(states.at(-1).data.n, 1, '실패해도 마지막 값을 유지한다');
  assert.equal(states.at(-1).failures, 1);
  assert.match(states.at(-1).error, /서버에 연결하지 못했습니다/);
  assert.equal(opsStatusFreshnessOf(states.at(-1), clock.timers.now()).stale, false);

  poller.refresh();
  await flush();
  assert.equal(states.at(-1).failures, 2);
  assert.equal(opsStatusFreshnessOf(states.at(-1), clock.timers.now()).stale, true);

  fail = false;
  clock.advance(5_000);
  await flush();
  assert.equal(states.at(-1).failures, 0);
  assert.equal(states.at(-1).error, null);
  assert.equal(opsStatusFreshnessOf(states.at(-1), clock.timers.now()).stale, false);
});

test('SCR-037 ③ 조회 중 수동 새로고침 연타는 한 번만 보낸다', async () => {
  const clock = fakeTimers();
  let calls = 0;
  let resolve;
  const poller = createOpsStatusPoller({
    fetchStatus: () => {
      calls += 1;
      return new Promise((r) => {
        resolve = r;
      });
    },
    onChange: () => {},
    errorText: String,
    intervalMs: 5_000,
    timers: clock.timers,
  });
  poller.start();
  poller.refresh();
  poller.refresh();
  assert.equal(calls, 1);
  resolve({ n: 1 });
  await flush();
  poller.refresh();
  assert.equal(calls, 2);
  resolve({ n: 2 });
  await flush();
});

test('SCR-037 ③ 탭이 숨으면 요청을 중단하고 실패로 세지 않으며, 다시 보이면 바로 묻는다', async () => {
  const clock = fakeTimers();
  const states = [];
  let calls = 0;
  const poller = createOpsStatusPoller({
    fetchStatus: (signal) => {
      calls += 1;
      if (calls === 1) {
        return new Promise((_, reject) => {
          signal.addEventListener('abort', () => reject(new Error('aborted')));
        });
      }
      return Promise.resolve({ n: calls });
    },
    onChange: (s) => states.push(s),
    errorText: String,
    intervalMs: 5_000,
    timers: clock.timers,
  });

  poller.start();
  poller.setVisible(false);
  await flush();
  assert.equal(states.at(-1).paused, true);
  assert.equal(states.at(-1).failures, 0, '숨김으로 중단한 요청은 실패가 아니다');
  assert.equal(states.at(-1).interrupted, true);

  poller.setVisible(true);
  await flush();
  assert.equal(calls, 2);
  assert.equal(states.at(-1).data.n, 2);
  assert.equal(states.at(-1).paused, false);
});

test('SCR-037 ③ 15초 넘게 새 값이 없으면 오래된 값이다', () => {
  assert.equal(opsStatusFreshnessOf({ updatedAt: 1_000, failures: 0 }, 1_000 + OPS_STALE_MS).stale, false);
  assert.equal(opsStatusFreshnessOf({ updatedAt: 1_000, failures: 0 }, 1_001 + OPS_STALE_MS).stale, true);
  assert.equal(opsStatusFreshnessOf({ updatedAt: null, failures: 0 }, 99_999).stale, false);
  assert.equal(opsStatusFreshnessOf({ updatedAt: null, failures: 2 }, 10_000).stale, true);
});
