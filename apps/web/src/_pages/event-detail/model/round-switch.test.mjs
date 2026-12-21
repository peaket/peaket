// SCR-002 회차 그 자리 바꾸기(ADR-0500): 주소·제목·누르기 가르기와 받기 조정기(캐시·마지막 고르기·실패 갈래)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRoundLoader, isPlainClick, loginHrefOf, roundPath, signupHrefOf, swappedTitle } from './round-switch.ts';

const plain = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, defaultPrevented: false };

test('ADR-0500 ① 회차 주소·로그인·가입 돌아올 주소는 고른 회차 주소다(로케일 접두 유지)', () => {
  assert.equal(roundPath('e2'), '/events/e2');
  assert.equal(roundPath('e2', 'ja'), '/ja/events/e2');
  assert.equal(roundPath('e2', 'ko'), '/events/e2', '한국어는 접두 없음');
  assert.equal(loginHrefOf('/ja/events/e2', 'ja'), '/ja/login?next=%2Fja%2Fevents%2Fe2');
  assert.equal(loginHrefOf('/events/e2'), '/login?next=%2Fevents%2Fe2');
  assert.equal(signupHrefOf('/events/e2'), '/signup/consent?next=%2Fevents%2Fe2');
});

test('ADR-0500 ② 문서 제목은 회차 일시만 바꾸고, 앞 일시가 없으면 그대로 둔다', () => {
  assert.equal(swappedTitle('뮤지컬 별빛 정원 · 12/25(금) 19:00 · PEAKET', '12/25(금) 19:00', '12/26(토) 19:00'), '뮤지컬 별빛 정원 · 12/26(토) 19:00 · PEAKET');
  assert.equal(swappedTitle('다른 제목', '12/25(금) 19:00', '12/26(토) 19:00'), '다른 제목');
});

test('ADR-0500 ③ 왼쪽 버튼·보조 키 없음만 그 자리 바꾸기다(보조 키·가운데 누르기·이미 막힌 누르기는 보통 링크)', () => {
  assert.equal(isPlainClick(plain), true);
  for (const k of ['metaKey', 'ctrlKey', 'shiftKey', 'altKey', 'defaultPrevented']) assert.equal(isPlainClick({ ...plain, [k]: true }), false, k);
  assert.equal(isPlainClick({ ...plain, button: 1 }), false, '가운데 누르기');
});

/** 손으로 끝내는 받기와 손으로 돌리는 시계 */
function harness() {
  const calls = [];
  const timers = new Map();
  let n = 0;
  const deps = {
    fetchDetail: (id, signal) =>
      new Promise((resolve, reject) => {
        calls.push({ id, resolve, reject, signal });
      }),
    timeoutMs: 5000,
    setTimer: (fn) => {
      n += 1;
      timers.set(n, fn);
      return n;
    },
    clearTimer: (id) => timers.delete(id),
  };
  return { calls, timers, deps, fire: () => [...timers.values()].forEach((f) => f()) };
}

test('ADR-0500 ④ 미리 받기와 고르기는 같은 요청을 나누고, 처음 회차는 받지 않는다', async () => {
  const h = harness();
  const loader = createRoundLoader(h.deps);
  loader.seed('e1', { id: 'e1' });
  assert.deepEqual(await loader.select('e1'), { kind: 'ok', detail: { id: 'e1' } });
  loader.prefetch('e2');
  const picked = loader.select('e2');
  assert.equal(h.calls.length, 1, 'e2는 한 번만 받는다');
  h.calls[0].resolve({ id: 'e2' });
  assert.deepEqual(await picked, { kind: 'ok', detail: { id: 'e2' } });
});

test('ADR-0500 ⑤ 받는 중에 다른 회차를 고르면 앞 고르기는 stale이고 마지막 고르기만 반영한다', async () => {
  const h = harness();
  const loader = createRoundLoader(h.deps);
  const a = loader.select('e2');
  const b = loader.select('e3');
  h.calls[1].resolve({ id: 'e3' });
  h.calls[0].resolve({ id: 'e2' });
  assert.deepEqual(await a, { kind: 'stale' });
  assert.deepEqual(await b, { kind: 'ok', detail: { id: 'e3' } });
});

test('ADR-0500 ⑥ 404·410·빈 변환은 unavailable, 그 밖의 오류·시간 초과는 failed이고 실패는 다시 받는다', async () => {
  const h = harness();
  const loader = createRoundLoader(h.deps);
  const gone = loader.select('e2');
  h.calls[0].reject(Object.assign(new Error('gone'), { status: 410 }));
  assert.deepEqual(await gone, { kind: 'unavailable' });
  const empty = loader.select('e3');
  h.calls[1].resolve(undefined);
  assert.deepEqual(await empty, { kind: 'unavailable' });
  const err = loader.select('e4');
  h.calls[2].reject(Object.assign(new Error('boom'), { status: 503 }));
  assert.deepEqual(await err, { kind: 'failed' });
  const slow = loader.select('e5');
  h.fire();
  assert.deepEqual(await slow, { kind: 'failed' });
  assert.equal(h.calls[3].signal.aborted, true, '시간 초과는 요청을 끊는다');
  await new Promise((r) => setImmediate(r));
  loader.prefetch('e4');
  assert.equal(h.calls.length, 5, '실패한 회차는 다시 받는다');
  loader.prefetch('e2');
  assert.equal(h.calls.length, 5, '없음 결과는 다시 받지 않는다');
});
