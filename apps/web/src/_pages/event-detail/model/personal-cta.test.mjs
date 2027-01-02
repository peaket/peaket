// 공연 상세 예매 버튼을 덮는 개인 상태(ADR-0202 결정 3, ADR-0631)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toMember } from '../../../entities/me/member.ts';
import { personalCta } from './personal-cta.ts';

const NOW = Date.parse('2026-12-28T00:00:00Z');
const DAY = 86_400_000;
const at = (ms) => new Date(NOW + ms).toISOString();

test('공연 상세 예매 버튼의 개인 상태: 들어갈 수 있는 상태에만 덮고, 모르면 덮지 않는다', () => {
  const verified = { status: 'member', me: toMember({ nickname: '지민', signupCompleted: true, verified: true }) };
  const unverified = { status: 'member', me: toMember({ nickname: '지민', signupCompleted: true, verified: false }) };
  const pending = { status: 'member', me: toMember({ nickname: null, signupCompleted: false, verified: false }) };
  for (const phase of ['notYet', 'lobby', 'queue']) {
    assert.equal(personalCta(phase, { status: 'guest' }), 'login', phase);
    assert.equal(personalCta(phase, unverified), 'verify', phase);
    assert.equal(personalCta(phase, pending), 'signup', phase);
    assert.equal(personalCta(phase, verified), null, phase);
    assert.equal(personalCta(phase, { status: 'unknown' }), null, `${phase}: 모르면 진입 경로가 막는다`);
    assert.equal(personalCta(phase, { status: 'loading' }), 'loading', `${phase}: 받기 전은 뼈대`);
  }
  for (const phase of ['closed', 'fifo', 'pending', 'ended', 'cancelled', undefined]) {
    assert.equal(personalCta(phase, { status: 'guest' }), null, String(phase));
    assert.equal(personalCta(phase, unverified), null, String(phase));
    assert.equal(personalCta(phase, { status: 'loading' }), null, String(phase));
  }
});

test('ADR-0631 ② 유효기간이 지난 팬은 공연 상세에서 다시 본인확인하고, 곧 끝나는 팬은 막지 않는다', () => {
  const member = (ms) => ({ status: 'member', me: toMember({ nickname: '지민', signupCompleted: true, verified: true, verificationExpiresAt: at(ms) }, NOW) });
  assert.equal(member(-1).me.verified, false);
  assert.equal(personalCta('queue', member(-1)), 'reverify');
  assert.equal(personalCta('queue', member(DAY)), null);
});
