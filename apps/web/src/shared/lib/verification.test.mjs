// 휴대폰 본인확인의 유효기간(ADR-0631)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { personalCta, toMember } from '../../entities/me/session-model.ts';
import { verificationOf } from './verification.ts';

const NOW = Date.parse('2026-12-28T00:00:00Z');
const DAY = 86_400_000;
const at = (ms) => new Date(NOW + ms).toISOString();
const statusOf = (v) => verificationOf(v, NOW).status;

test('ADR-0631 ① 유효기간은 끝나는 시각으로 가르고, 30일 안이면 곧 끝남이다. null은 지난 것, 칸이 없는 옛 응답은 유효다', () => {
  assert.equal(statusOf({ verified: false, verificationExpiresAt: at(DAY) }), 'none');
  assert.equal(statusOf({ verified: true, verificationExpiresAt: at(30 * DAY + 1) }), 'valid');
  assert.equal(statusOf({ verified: true, verificationExpiresAt: at(30 * DAY) }), 'soon');
  assert.equal(statusOf({ verified: true, verificationExpiresAt: at(1) }), 'soon');
  assert.equal(statusOf({ verified: true, verificationExpiresAt: at(0) }), 'expired');
  assert.equal(statusOf({ verified: true, verificationExpiresAt: null }), 'expired');
  assert.equal(statusOf({ verified: true }), 'valid');
  assert.equal(verificationOf({ verified: true, verificationExpiresAt: '2027-01-01T16:00:00Z' }, NOW).until, '2027-01-02', '한국 날짜');
});

test('ADR-0631 ② 유효기간이 지난 팬은 공연 상세에서 다시 본인확인하고, 곧 끝나는 팬은 막지 않는다', () => {
  const member = (ms) => ({ status: 'member', me: toMember({ nickname: '지민', signupCompleted: true, verified: true, verificationExpiresAt: at(ms) }, NOW) });
  assert.equal(member(-1).me.verified, false);
  assert.equal(personalCta('queue', member(-1)), 'reverify');
  assert.equal(personalCta('queue', member(DAY)), null);
});
