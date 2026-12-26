// 밑그림의 자리와 축척(ADR-0608 결정 2).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calibrateTrace, placeTrace } from './trace.ts';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} ≠ ${b}`);
/** 밑그림의 비율 좌표(u, v) → 캔버스 좌표 */
const at = (t, u, v) => {
  const a = (t.rotation * Math.PI) / 180;
  const [x, y] = [u * t.width, v * t.height];
  return [t.x + x * Math.cos(a) - y * Math.sin(a), t.y + x * Math.sin(a) + y * Math.cos(a)];
};

test('ADR-0608 SM-12 처음에는 비율 그대로 캔버스 안에 가운데로 깐다', () => {
  assert.deepEqual(placeTrace({ width: 2000, height: 1000 }, { width: 8000, height: 6000 }), { x: 0, y: 1000, width: 8000, height: 4000, rotation: 0, opacity: 0.5, isHidden: false });
});

test('ADR-0608 SM-13 두 점의 실제 거리를 넣으면 돌린 밑그림에서도 그 두 점이 그만큼 떨어지고 첫 점과 비율은 그대로다', () => {
  for (const rotation of [0, 33, -120]) {
    const t = { ...placeTrace({ width: 2000, height: 1000 }, { width: 8000, height: 6000 }), rotation };
    const [from, to] = [at(t, 0.2, 0.3), at(t, 0.7, 0.9)];
    const next = calibrateTrace(t, [from, to], 2500);
    const [a, b] = [at(next, 0.2, 0.3), at(next, 0.7, 0.9)];
    near(Math.hypot(b[0] - a[0], b[1] - a[1]), 2500);
    near(a[0], from[0]);
    near(a[1], from[1]);
    near(next.width / next.height, 2);
  }
  const t = placeTrace({ width: 10, height: 10 }, { width: 100, height: 100 });
  assert.equal(calibrateTrace(t, [[1, 1], [1, 1]], 100), undefined);
  assert.equal(calibrateTrace(t, [[1, 1], [2, 1]], 0), undefined);
});
