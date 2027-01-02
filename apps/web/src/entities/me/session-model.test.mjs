// 팬 계정 요약(GET /v1/identity/me) → 화면 값(ADR-0202 결정 1·2·3, BUILD_ORDER HOT-321)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toMember } from './member.ts';
import { shellUserOf } from './session-model.ts';

test('요약을 화면의 로그인한 팬으로: 닉네임 첫 글자(문자소)가 아바타 글자, 가입을 마치기 전이면 표시 이름은 "회원"', () => {
  assert.deepEqual(toMember({ nickname: '지민', signupCompleted: true, verified: true }), {
    name: '지민',
    avatarText: '지',
    verified: true,
    verification: { status: 'valid', until: null },
    signupCompleted: true,
  });
  assert.equal(toMember({ nickname: '👩‍🎤루멘', signupCompleted: true, verified: false }).avatarText, '👩‍🎤');
  const pending = toMember({ nickname: null, signupCompleted: false, verified: false });
  assert.deepEqual([pending.name, pending.avatarText, pending.signupCompleted], ['회원', '회', false]);
});

test('셸 머리 사용자: 받기 전은 빈자리(undefined), 비로그인·모름은 [로그인](null), 로그인이면 계정 메뉴', () => {
  assert.equal(shellUserOf({ status: 'loading' }), undefined);
  assert.equal(shellUserOf({ status: 'guest' }), null);
  assert.equal(shellUserOf({ status: 'unknown' }), null);
  const me = toMember({ nickname: '지민', signupCompleted: true, verified: true });
  assert.deepEqual(shellUserOf({ status: 'member', me }), { name: '지민', avatarText: '지', verified: true });
});
