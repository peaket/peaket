// 탈퇴와 병합 흐름의 순수 부분 시험. 서버에는 보내지 않는다.
import assert from 'node:assert/strict';
import test from 'node:test';
import { rowsLeft } from './lib/account.mjs';
import { newPerson } from './lib/fan.mjs';

test('LCH-150 탈퇴 흐름의 남은 줄: 계정의 줄이 남은 표만 수와 함께 준다', () => {
  let asked;
  const stage = { rows: (db, sql) => ((asked = { db, sql }), [{ name: 'wish', n: 0 }, { name: 'device', n: 2 }]) };
  assert.deepEqual(rowsLeft(stage, 'identity', ['wish', 'device'], "a'b"), { device: 2 });
  assert.equal(asked.db, 'identity');
  assert.match(asked.sql, /from wish where account_id = 'a''b' union all select 'device' as name/);
});

test('LCH-150 시험 사람: 로그인 수단을 정하지 않으면 카카오이고, 사람마다 계정과 기기가 다르다', () => {
  const [first, second] = [newPerson('fan'), newPerson('fan', 'NAVER')];
  assert.deepEqual([first.provider, second.provider], ['KAKAO', 'NAVER']);
  assert.notEqual(first.providerUserId, second.providerUserId);
  assert.notEqual(first.deviceId, second.deviceId);
});
