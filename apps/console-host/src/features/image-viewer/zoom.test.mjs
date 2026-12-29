// 그림 크게 보기의 확대·이동 계산(SCR-048 ⑧)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canMove, clampView, FITTED, fittedSize, MAX_SCALE, moveBy, zoomAt } from './zoom.ts';

const box = { width: 1000, height: 600 };
const fitted = fittedSize({ width: 1280, height: 1706 }, box);

test('SCR-048 ⑧-1 큰 그림은 칸에 맞추고 작은 그림은 늘리지 않는다', () => {
  assert.equal(Math.round(fitted.height), 600);
  assert.equal(Math.round(fitted.width), 450);
  assert.deepEqual(fittedSize({ width: 200, height: 100 }, box), { width: 200, height: 100 });
  assert.deepEqual(fittedSize({ width: 0, height: 0 }, box), { width: 0, height: 0 });
});

test('SCR-048 ⑧-2 가리킨 자리를 그대로 두고 확대하며 1배와 8배를 넘지 않는다', () => {
  const at = { x: 100, y: 50 };
  const zoomed = zoomAt(FITTED, 4, at, fitted, box);
  // 확대 전후로 커서 아래에 있는 그림의 자리가 같다
  assert.equal((at.x - zoomed.x) / zoomed.scale, at.x);
  assert.equal((at.y - zoomed.y) / zoomed.scale, at.y);
  assert.equal(zoomAt(zoomed, 100, at, fitted, box).scale, MAX_SCALE);
  assert.deepEqual(zoomAt(zoomed, 0.01, at, fitted, box), FITTED);
});

test('SCR-048 ⑧-3 칸을 넘친 만큼만 끌 수 있고, 넘치지 않으면 움직이지 않는다', () => {
  assert.equal(canMove(FITTED, fitted, box), false);
  assert.deepEqual(moveBy(FITTED, { x: 300, y: 300 }, fitted, box), FITTED);
  const zoomed = { scale: 2, x: 0, y: 0 };
  assert.equal(canMove(zoomed, fitted, box), true);
  const moved = moveBy(zoomed, { x: 9999, y: 9999 }, fitted, box);
  // 두 배여도 폭(900)은 칸(1000)보다 좁아 옆으로는 가지 않고, 높이는 넘친 1200의 절반까지만 간다
  assert.equal(moved.x, 0);
  assert.equal(Math.round(moved.y), 300);
  assert.deepEqual(clampView({ scale: 1, x: 40, y: 40 }, fitted, box), FITTED);
});
