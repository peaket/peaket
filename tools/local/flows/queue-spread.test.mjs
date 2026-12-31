// 순번 나눠 주기 흐름의 순수 부분 시험. 서버에는 보내지 않는다.
import assert from 'node:assert/strict';
import test from 'node:test';
import { fanCountOf, repeatedNumbers } from './lib/queue-spread.mjs';

test('FR-006 겹친 번호 찾기: 두 번 넘게 나온 번호를 한 번씩 준다', () => {
  assert.deepEqual(repeatedNumbers([1, 30_001, 30_002]), []);
  assert.deepEqual(repeatedNumbers([5, 1, 5, 2, 5, 2]), [5, 2]);
});

test('FR-018 줄 설 팬 수: 2명에서 20명까지만 받는다', () => {
  assert.equal(fanCountOf(undefined), 8);
  assert.equal(fanCountOf('20'), 20);
  for (const value of ['1', '21', '3.5', 'x', '']) assert.throws(() => fanCountOf(value), /--fans/, value);
});
