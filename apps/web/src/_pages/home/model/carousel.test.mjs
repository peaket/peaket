// 배너 슬라이드의 자리 계산(SCR-001 ⑥, 소유자 결정 2026-12-14)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { offsetOf } from './carousel.ts';

test('HOME-CAROUSEL ① 지금 장은 0, 다음 장은 오른쪽(+1), 이전 장은 왼쪽(-1)이다', () => {
  assert.deepEqual([0, 1, 2, 3, 4].map((i) => offsetOf(i, 2, 5)), [-2, -1, 0, 1, 2]);
});

test('HOME-CAROUSEL ② 마지막 장에서 첫 장은 바로 오른쪽, 첫 장에서 마지막 장은 바로 왼쪽이다', () => {
  assert.equal(offsetOf(0, 5, 6), 1);
  assert.equal(offsetOf(5, 0, 6), -1);
});

test('HOME-CAROUSEL ③ 두 장이면 다른 장은 늘 오른쪽이다', () => {
  assert.equal(offsetOf(1, 0, 2), 1);
  assert.equal(offsetOf(0, 1, 2), 1);
});
