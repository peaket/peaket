// 결제 결과 조회가 서버의 다시 시도 시각(Retry-After)보다 먼저 되묻지 않는지 본다(계획 FIX-api-client-long-retry-2026-12-22 LR-10, ADR-0515, docs/frontend.md §3.6·§4.1).
// 요청 코드(api-client)와 되묻는 실행부를 진짜로 잇는다. 요청 코드가 스스로 다시 보낸 것과 화면이 되물은 것을 가르지 않고 서버가 받은 때만 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import '../../../shared/lib/test-render.mjs';

const { createApiClient } = await import('@peaket/api-client');
const { startResult } = await import('./result-runtime.ts');

const HOUR = 3_600_000;
const SERVER_START = Date.parse('2026-12-22T09:00:00.000Z');
const STEP = 50;
const problem = (status, headers = {}) => new Response(JSON.stringify({ type: 'https://peaket.example/problems/dependency-unavailable', status }), { status, headers: { 'content-type': 'application/problem+json', ...headers } });
const busy = (seconds) => () => problem(503, { 'retry-after': String(seconds) });
const accepted = () => new Response(JSON.stringify({ status: 'ACCEPTED' }), { status: 200, headers: { 'content-type': 'application/json' } });
const httpDate = (ms) => new Date(ms).toUTCString();

/**
 * 결과 화면의 실행부를 연다. answers를 차례로 주고 마지막 답을 되풀이한다. sent에는 서버가 요청을 받은 때(처음부터 잰 ms)가 쌓인다.
 * clockOff는 기기 시계가 서버보다 빠른 정도, elapsed는 접수한 뒤 지난 시간이다. 난수는 0이라 화면의 빠른 간격은 500ms다
 */
function start(t, answers, { clockOff = 0, elapsed = 0, random = () => 0 } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: SERVER_START + clockOff });
  t.mock.method(Math, 'random', () => 0);
  let onVisible;
  const before = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const document = { visibilityState: 'visible', addEventListener: (_type, fn) => (onVisible = fn), removeEventListener() {} };
  Object.defineProperty(globalThis, 'document', { value: document, configurable: true, writable: true });
  const began = Date.now();
  const sent = [];
  const client = createApiClient({
    baseUrls: { api: 'https://api.peaket.example' },
    random,
    fetch: async () => {
      sent.push(Date.now() - began);
      return answers[Math.min(sent.length, answers.length) - 1](SERVER_START + Date.now() - began);
    },
  });
  const run = startResult({ orderId: '0190f3a1-7c2e-7a00-8000-00000000c001', client, refresh: async () => 'ok', acceptedAt: began - elapsed });
  t.after(() => {
    run.stop();
    if (before) Object.defineProperty(globalThis, 'document', before);
    else delete globalThis.document;
  });
  const settle = async () => {
    for (let i = 0; i < 8; i += 1) await new Promise((r) => setImmediate(r));
  };
  return {
    sent,
    settle,
    async pass(ms) {
      await settle();
      for (let left = ms; left > 0; left -= STEP) {
        t.mock.timers.tick(Math.min(left, STEP));
        await settle();
      }
    },
    show(visible) {
      document.visibilityState = visible ? 'visible' : 'hidden';
      onVisible();
    },
  };
}
const gaps = (sent) => sent.slice(1).map((x, i) => x - sent[i]);

test('FE-T4 LR-10 ① 503이 60초 뒤라고 하면 그 전에는 되묻지 않고, 지나면 되묻는다', async (t) => {
  const s = start(t, [busy(60), accepted]);
  await s.pass(59_950);
  assert.deepEqual(s.sent, [0]);
  // 하한 위로 20%까지 퍼뜨려도 된다
  await s.pass(13_500);
  assert.ok(s.sent.length >= 2, '서버가 정한 시각이 지났는데 되묻지 않는다');
});

for (const [n, why, clockOff] of [['②', '한 시간 빠른', HOUR], ['③', '한 시간 느린', -HOUR]]) {
  test(`FE-T4 LR-10 ${n} Retry-After가 HTTP 날짜여도 같다(기기 시계가 ${why} 때, 응답의 Date와 견준다)`, async (t) => {
    const s = start(t, [(now) => problem(503, { 'retry-after': httpDate(now + 30_000), date: httpDate(now) }), accepted], { clockOff });
    await s.pass(29_950);
    assert.deepEqual(s.sent, [0]);
    await s.pass(7_500);
    assert.ok(s.sent.length >= 2, '서버가 정한 시각이 지났는데 되묻지 않는다');
  });
}

for (const [n, why, random] of [['④', '지터 없음', () => 0], ['⑤', '지터 10%', () => 0.5]]) {
  test(`FE-T4 LR-10 ${n} 5초짜리 503이 이어지면 요청 코드가 던진 뒤에도 모든 간격이 5초 이상이다(${why})`, async (t) => {
    const s = start(t, [busy(5)], { random });
    await s.pass(45_000);
    assert.ok(s.sent.length >= 6, `45초에 ${s.sent.length}번만 물었다`);
    for (const [i, gap] of gaps(s.sent).entries()) assert.ok(gap >= 5_000, `${i + 2}번째 요청이 ${gap}ms 만에 나갔다: ${s.sent.join(', ')}`);
  });
}

test('FE-T4 LR-10 ⑥ 2분이 지난 화면을 숨겼다 다시 봐도 서버가 정한 시각보다 먼저 묻지 않는다', async (t) => {
  const s = start(t, [busy(60), accepted], { elapsed: 130_000 });
  s.show(false);
  await s.pass(1_000);
  s.show(true);
  await s.pass(58_900);
  assert.deepEqual(s.sent, [0]);
  await s.pass(43_000);
  assert.ok(s.sent.length >= 2, '다시 보인 화면이 되묻지 않는다');
});

for (const [n, status] of [['⑦', 503], ['⑧', 500], ['⑨', 429]]) {
  test(`FE-T4 LR-10 ${n} ${status}에 Retry-After가 없으면 지금 간격(0.5초) 그대로다`, async (t) => {
    const s = start(t, [() => problem(status)]);
    await s.pass(2_000);
    assert.deepEqual(s.sent, [0, 500, 1_000, 1_500, 2_000]);
  });
}

test('FE-T4 LR-10 ⑩ 429는 지금처럼 Retry-After에 맞춰 되묻는다', async (t) => {
  const s = start(t, [() => problem(429, { 'retry-after': '10' }), accepted]);
  await s.pass(9_950);
  assert.deepEqual(s.sent, [0]);
  await s.pass(50);
  assert.deepEqual(s.sent, [0, 10_000]);
});

test('FE-T4 LR-10 ⑪ 서버가 정한 시각이 없으면 2분이 지난 화면이 다시 보일 때 지금처럼 바로 묻는다', async (t) => {
  const s = start(t, [accepted], { elapsed: 130_000 });
  await s.pass(100);
  s.show(false);
  await s.pass(31_000);
  const before = s.sent.length;
  s.show(true);
  await s.pass(1_000);
  assert.equal(s.sent.length, before + 1);
});
