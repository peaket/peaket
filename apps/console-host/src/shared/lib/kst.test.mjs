// 화면의 KST 글: 기기 시간대와 상관없이 KST로 적고, 모르는 값은 지어내지 않는다(d5 §3.3 '모르는 값')
import assert from 'node:assert/strict';
import test from 'node:test';
import { kstDate, kstDateTime, kstExact } from './kst.ts';

test('OPS-390 ① UTC 시각을 KST 날짜와 시각으로 적는다', () => {
  assert.equal(kstDate('2026-12-27T15:30:05Z'), '12/28(월)');
  assert.equal(kstDateTime('2026-12-27T15:30:05Z'), '12/28(월) 00:30 KST');
  assert.equal(kstExact('2026-12-27T15:30:05Z'), '2026.12.28(월) 00:30:05 KST');
});

test('OPS-390 ② 값이 없거나 읽지 못하면 줄표다', () => {
  for (const value of [null, undefined, '', '모름']) assert.deepEqual([kstDate(value), kstDateTime(value), kstExact(value)], ['—', '—', '—']);
});
