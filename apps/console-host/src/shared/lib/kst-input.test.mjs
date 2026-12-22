// KST 입력 칸 변환 시험(SCR-068 홈 구성 '노출 시작 (KST)'). 기기 시간대가 달라도 같은 값이다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fromKstInput, toKstInput } from './kst-input.ts';

test('SCR-068 KST 칸은 UTC보다 9시간 앞선 값을 보이고, 그대로 저장하면 같은 시각이다', () => {
  assert.equal(toKstInput('2026-12-22T00:30:00.000Z'), '2026-12-22T09:30');
  assert.equal(toKstInput('2026-12-22T15:00:00.000Z'), '2026-12-23T00:00');
  assert.equal(fromKstInput(toKstInput('2026-12-22T15:00:00.000Z')), '2026-12-22T15:00:00.000Z');
});

test('SCR-068 칸을 비우거나 읽지 못하는 값이면 예외 없이 알린다', () => {
  assert.equal(fromKstInput(''), null);
  assert.equal(fromKstInput('2026-13-40T99:99'), null);
  assert.equal(toKstInput('x'), '');
});
