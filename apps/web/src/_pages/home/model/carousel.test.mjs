// 배너 슬라이드의 자리 계산(SCR-001 ⑥, 소유자 결정 2026-12-14)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { afterWrap, currentIndexOf, movePosition, offsetOf, startPosition, trackOf } from './carousel.ts';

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

test('HOME-CAROUSEL ④ 트랙은 앞뒤에 이웃 복제본을 두어 모든 장이 같은 방향으로 이어지고 경계 미리보기도 채운다', () => {
  assert.deepEqual(trackOf(3).map((s) => [s.key, s.index, s.clone]), [
    ['clone-before-last', 1, true],
    ['clone-last', 2, true],
    ['real-0', 0, false],
    ['real-1', 1, false],
    ['real-2', 2, false],
    ['clone-first', 0, true],
    ['clone-after-first', 1, true],
  ]);
  assert.deepEqual(trackOf(2).map((s) => [s.key, s.index, s.clone]), [
    ['clone-before-last', 0, true],
    ['clone-last', 1, true],
    ['real-0', 0, false],
    ['real-1', 1, false],
    ['clone-first', 0, true],
    ['clone-after-first', 1, true],
  ]);
  assert.deepEqual(trackOf(1), [{ key: 'real-0', index: 0, clone: false }], '한 장이면 복제하지 않는다');
  assert.equal(startPosition(3), 2, '첫 실제 장이 놓인 자리에서 시작한다');
  assert.equal(startPosition(1), 0);
});

test('HOME-CAROUSEL ⑤ 지금 장과 경계 무전환 리셋 자리를 계산한다', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6].map((p) => currentIndexOf(p, 3)), [1, 2, 0, 1, 2, 0, 1]);
  assert.equal(afterWrap(1, 3), 4, '마지막 복제본 → 마지막 실제 장');
  assert.equal(afterWrap(5, 3), 2, '첫 복제본 → 첫 실제 장');
  assert.equal(afterWrap(0, 3), 3, '앞쪽 이웃 복제본 → 그 장의 실제 자리');
  assert.equal(afterWrap(6, 3), 3, '뒤쪽 이웃 복제본 → 그 장의 실제 자리');
  assert.equal(afterWrap(3, 3), null, '가운데는 리셋하지 않는다');
  assert.equal(afterWrap(0, 1), null, '한 장이면 경계가 없다');
});

test('HOME-CAROUSEL ⑥ 이동은 트랙 범위를 넘지 않고 장이 하나면 그대로다', () => {
  assert.equal(movePosition(2, 1, 3), 3);
  assert.equal(movePosition(4, 1, 3), 5);
  assert.equal(movePosition(5, 1, 3), 6);
  assert.equal(movePosition(6, 1, 3), 6, '트랙 끝을 넘기지 않는다');
  assert.equal(movePosition(1, -1, 3), 0);
  assert.equal(movePosition(0, -1, 3), 0);
  assert.equal(movePosition(0, 1, 1), 0, '한 장이면 움직이지 않는다');
});

test('HOME-CAROUSEL ⑦ 경계 복제본 양옆에도 이웃 슬라이드가 있어 미리보기가 비지 않는다', () => {
  for (const n of [2, 3]) {
    const track = trackOf(n);
    const lastReal = n + 1;
    assert.equal(track[lastReal + 1].key, 'clone-first', `${n}장: 마지막 장 다음은 첫 장 복제본`);
    assert.deepEqual(track[lastReal + 2], { key: 'clone-after-first', index: 1, clone: true }, `${n}장: 첫 장 복제본 오른쪽에 다음 장`);
    assert.equal(track[1].key, 'clone-last', `${n}장: 첫 장 앞은 마지막 장 복제본`);
    assert.deepEqual(track[0], { key: 'clone-before-last', index: n - 2, clone: true }, `${n}장: 마지막 장 복제본 왼쪽에 이전 장`);
  }
});
