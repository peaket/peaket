// 구역별 권장 스캐너 대수(SCR-037 ⑥, O-T63, ADR-0708). 기대 값은 정본의 어림 식(docs/features/offline-gate.md §0)을 손으로 푼 것이다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { recommendedScannersOf } from './scanner-capacity.ts';

test('O-T63 ① 정본 예시: 5만 명이면 79대가 일하고 예비 8대를 더한다. 78대는 10분을 넘긴다', () => {
  // 79대: 분당 632명. 마지막 30분에 (25,000 / 30 - 632) x 30 = 6,040명이 남고 9.6분이다. 78대는 6,280명, 10.1분이다
  assert.deepEqual(recommendedScannersOf(50_000), { total: 87, spare: 8 });
});

test('O-T63 ② 작은 구역도 한 대는 일하고 한 대는 예비다. 1,200장은 두 대로 줄이 10분을 넘지 않는다', () => {
  assert.deepEqual(recommendedScannersOf(1), { total: 2, spare: 1 });
  // 2대: 분당 16명. (20 - 16) x 30 = 120명, 7.5분
  assert.deepEqual(recommendedScannersOf(1_200), { total: 3, spare: 1 });
  // 1대: 분당 8명이면 640장(마지막 분당 10.7명)이 딱 10분이고, 한 장만 많아도 넘는다
  assert.equal(recommendedScannersOf(640).total, 2);
  assert.equal(recommendedScannersOf(641).total, 3);
});

test('O-T63 ③ 표가 없는 구역에는 권장 대수가 없다', () => {
  assert.equal(recommendedScannersOf(0), undefined);
});
