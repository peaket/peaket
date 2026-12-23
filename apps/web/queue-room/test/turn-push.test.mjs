// SCR-007·008 [차례 알림 받기]의 웹 푸시(ADR-0533): 구독 → 지금 참여에 신청, 안 되면 탭 안 알림
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTurnPush } from '../src/live/turn-push.ts';
import { reply } from './harness.mjs';

function setup({ subscribe = true, answers = [], refresh = 'ok' } = {}) {
  const calls = [];
  const timers = [];
  let done = 0;
  const p = createTurnPush({
    subscribe: async () => subscribe,
    net: {
      send: async (url, method) => {
        calls.push(`${method} ${url}`);
        const a = answers.shift() ?? reply(204);
        if (a instanceof Error) throw a;
        return typeof a === 'function' ? a() : a;
      },
    },
    queue: 'https://queue',
    eventId: 'e 1',
    refresh: async () => refresh,
    later: (f, ms) => timers.push({ f, ms }),
    random: () => 0.5,
    onRequested: () => done++,
  });
  return { p, calls, timers, done: () => done };
}
const settle = () => new Promise((r) => setImmediate(r));

test('SCR-008 차례 임박 웹 푸시: 줄에서 켜면 바로 한 번 신청하고, 폴링으로 상태가 되풀이돼도 다시 보내지 않는다', async () => {
  const s = setup();
  s.p.view('waiting');
  await s.p.enable();
  assert.deepEqual(s.calls, ['POST https://queue/v1/queues/e%201/turn-alerts']);
  assert.equal(s.p.on(), true);
  s.p.view('waiting');
  s.p.view('soon');
  await s.p.enable();
  assert.equal(s.calls.length, 1);
  assert.equal(s.timers.length, 0);
  assert.equal(s.done(), 1);
});

test('SCR-007 차례 임박 웹 푸시: 참가 전에 켜면 줄에 든 뒤 5~30초로 흩어 신청한다', async () => {
  const s = setup();
  s.p.view('lobby-join');
  await s.p.enable();
  assert.equal(s.calls.length, 0);
  s.p.view('lobby');
  s.p.view('lobby');
  assert.equal(s.timers.length, 1);
  assert.equal(s.timers[0].ms, 17_500);
  s.timers[0].f();
  await settle();
  assert.equal(s.calls.length, 1);
  assert.equal(s.p.on(), true);
});

test('SCR-008 차례 임박 웹 푸시: 구독 실패·404·503·비로그인·끊김이면 켜지지 않아 탭 안 알림이 맡는다', async () => {
  for (const [o, calls] of [
    [{ subscribe: false }, 0],
    [{ answers: [reply(404)] }, 1],
    [{ answers: [reply(503)] }, 1],
    [{ answers: [reply(401)], refresh: 'rejected' }, 1],
    [{ answers: [new Error('offline')] }, 1],
  ]) {
    const s = setup(o);
    s.p.view('waiting');
    await s.p.enable();
    assert.equal(s.p.on(), false, JSON.stringify(o));
    assert.equal(s.calls.length, calls);
  }
  const refreshed = setup({ answers: [reply(401), reply(204)] });
  refreshed.p.view('waiting');
  await refreshed.p.enable();
  assert.equal(refreshed.p.on(), true);
});

test('SCR-008 차례 임박 웹 푸시: 다시 줄을 서면 새 참여에 다시 신청하고, 앞 참여의 늦은 응답은 새 참여로 치지 않는다', async () => {
  let release;
  const s = setup({ answers: [() => new Promise((r) => (release = () => r(reply(204))))] });
  s.p.view('waiting');
  const first = s.p.enable();
  await settle();
  s.p.view('enter');
  release();
  await first;
  assert.equal(s.p.on(), false);
  s.p.view('waiting');
  assert.equal(s.timers.length, 1);
  s.timers[0].f();
  await settle();
  assert.equal(s.p.on(), true);
  assert.equal(s.calls.length, 2);
});
