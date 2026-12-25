// 내 가려진 후기의 까닭(ADR-0591, POL-024·044)과 프로필 고치기 값.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hiddenReasonText, hiddenUntilText } from './hidden-reviews.ts';
import { profileSaveFailure, savedBookerUpdate } from './profile.ts';

test('U-15 ① 가린 까닭 여섯은 서로 다른 글이고, 모르는 값이나 물려받은 이름에는 까닭을 지어내지 않는다', () => {
  const known = ['NOTICE', 'SAME_CONTENT', 'SAME_AUTHOR', 'FILMING_HOLD', 'RIGHTS_TEMP', 'POLICY'].map(hiddenReasonText);
  assert.equal(new Set(known).size, 6);
  for (const v of [undefined, 'NEW_REASON', 'toString']) assert.match(hiddenReasonText(v), /고객 문의/);
});

test('U-15 ② 임시조치 끝 날짜는 한국 날짜다', () => {
  assert.equal(hiddenUntilText('2026-12-31T15:00:00.000Z'), '1월 1일');
  assert.equal(hiddenUntilText(undefined), undefined);
  assert.equal(hiddenUntilText('x'), undefined);
});

test('U-15 ③ 저장된 예매자 정보: 빈칸은 지우기, 번호는 숫자만, 꼴이 틀리면 보내지 않는다', () => {
  assert.deepEqual(savedBookerUpdate(' 김민지 ', '010-1234-5678'), { savedBookerName: '김민지', savedBookerPhone: '01012345678' });
  assert.deepEqual(savedBookerUpdate('', ''), { savedBookerName: null, savedBookerPhone: null });
  assert.equal(savedBookerUpdate('김민지', '02-123-4567'), null);
});

test('U-15 ④ 프로필 저장 실패는 문제 종류로 까닭을 고르고, 401은 로그인으로 보낸다', () => {
  assert.match(profileSaveFailure({ status: 409, type: 'nickname-taken' }).text, /사용 중/);
  assert.match(profileSaveFailure({ status: 400, type: 'nickname-invalid' }).text, /2~12자/);
  assert.deepEqual(profileSaveFailure({ status: 401 }), { kind: 'login' });
  assert.match(profileSaveFailure({ status: 503, type: 'toString' }).text, /잠시 뒤/);
});
