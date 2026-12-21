// 로그인이 필요한 화면의 문지기(소유자 피드백 2026-12-21, ADR-0065 결정 8)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memberGate } from './member-gate.ts';

const live = { apiAvailable: true, preview: false };
const member = { status: 'member', me: { name: '지민' } };

test('MEMBER-GATE ① 비로그인은 로그인 화면으로, 받는 중은 숨기고, 회원·모름은 그린다', () => {
  assert.equal(memberGate({ status: 'guest' }, live), 'login');
  assert.equal(memberGate({ status: 'loading' }, live), 'wait');
  assert.equal(memberGate(member, live), 'show');
  // 5xx·연결 실패는 세션이 끝난 것으로 보지 않는다(화면의 '잠시 뒤 다시' 안내를 따른다)
  assert.equal(memberGate({ status: 'unknown' }, live), 'show');
});

test('MEMBER-GATE ② 팬 API가 없는 미리보기 빌드와 ?state= 미리보기는 비로그인이어도 그린다', () => {
  assert.equal(memberGate({ status: 'guest' }, { apiAvailable: false, preview: false }), 'show');
  assert.equal(memberGate({ status: 'guest' }, { apiAvailable: true, preview: true }), 'show');
});
