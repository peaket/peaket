// D25-8 바3: 로그인 실패 묶음에 쓰는 브라우저 기기 식별값(docs/frontend.md §3.12, auth-controls §3.1).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { browserDeviceId } from './device-id.ts';

function withStorage(store, run) {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { value: store, configurable: true });
  try {
    return run();
  } finally {
    if (before) Object.defineProperty(globalThis, 'localStorage', before);
    else delete globalThis.localStorage;
  }
}
const memory = (init = {}) => {
  const m = new Map(Object.entries(init));
  return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)) };
};

test('D25-8 바3 ① 처음에는 128비트 값을 만들어 저장하고 다음부터 같은 값을 쓴다', () => {
  const store = memory();
  const [a, b] = withStorage(store, () => [browserDeviceId(), browserDeviceId()]);
  assert.match(a, /^[A-Za-z0-9_-]{22}$/);
  assert.equal(b, a);
  assert.deepEqual([...store.m.keys()], ['peaket.device']);
  assert.notEqual(withStorage(memory(), browserDeviceId), a, '브라우저마다 다르다');
});

test('D25-8 바3 ② 꼴이 틀린 값은 새로 만들고, 저장하지 못하면 보내지 않는다', () => {
  assert.match(withStorage(memory({ 'peaket.device': '<script>' }), browserDeviceId), /^[A-Za-z0-9_-]{22}$/);
  assert.equal(withStorage({ getItem: () => null, setItem: () => {} }, browserDeviceId), undefined);
  assert.equal(withStorage({ getItem: () => { throw new Error('막힘'); }, setItem: () => {} }, browserDeviceId), undefined);
});
