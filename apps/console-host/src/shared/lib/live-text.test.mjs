// 모르는 값을 아는 것처럼 적지 않는 작은 글 만들기(위 상태 바 환경·시계, 목록 머리의 수).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { envLabelOf } from './console-env.ts';
import { countText } from './count.ts';
import { kstClockText } from './kst-input.ts';

test("SCR-029 환경 배지는 빌드 값대로이고, 로컬·모르는 환경을 '운영 환경'이라고 적지 않는다", () => {
  assert.equal(envLabelOf('prod', false).label, '운영 환경');
  assert.equal(envLabelOf('local', false).label, '로컬 환경');
  assert.equal(envLabelOf('', true).label, '로컬 환경');
  for (const [env, dev] of [['', false], ['x', true], ['demo', false], ['staging', false], ['ci', false]]) assert.notEqual(envLabelOf(env, dev).label, '운영 환경', env);
});

test("SCR-029 목록을 받지 못했으면 '0건'이 아니라 '—'이고, 앞서 받은 줄이 있으면 그 수를 적는다", () => {
  assert.equal(countText(false, 0), '—');
  assert.equal(countText(true, 0), '0건');
  assert.equal(countText(false, 3), '3건');
  assert.equal(countText(true, 2, '대'), '2대');
});

test('SCR-029 시계는 KST HH:MM:SS다', () => {
  assert.equal(kstClockText(Date.parse('2026-12-22T15:04:05.900Z')), '00:04:05 KST');
});
