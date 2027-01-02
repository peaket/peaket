// SCR-017 로그인 수단·예매 제한 요약(LCH-150)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { linkedProvidersOf, restrictionSummaryOf } from './account-summary.ts';

const href = (id) => `/my/appeals/${id}`;
const NOW = Date.parse('2027-01-02T00:00:00+09:00');

test('LCH-150 ① 로그인 수단은 서버가 준 것만 연결한 순서로 보인다', () => {
  assert.deepEqual(linkedProvidersOf([{ provider: 'google' }, { provider: 'KAKAO' }, { provider: 'apple' }]), ['google', 'kakao']);
  assert.equal(linkedProvidersOf([]), null);
});

test('LCH-150 ② 예매 제한은 기한 안이면 소명 화면으로 잇고, 지났으면 잇지 않는다', () => {
  const active = { status: 'active', restrictionId: 'r1', reasonCode: 'ABUSE', endsAtMs: Date.parse('2027-02-01T00:00:00+09:00') };
  assert.deepEqual(restrictionSummaryOf({ ...active, appealDueAtMs: Date.parse('2027-01-05T00:00:00+09:00') }, NOW, href), { endsText: '2/1', appealDueText: '1/5', appealHref: '/my/appeals/r1' });
  assert.deepEqual(restrictionSummaryOf({ ...active, appealDueAtMs: NOW - 1 }, NOW, href), { endsText: '2/1' });
});

test('LCH-150 ③ 제한이 없거나 끝났으면 없음, 아직 모르면 없다고 말하지 않는다', () => {
  assert.equal(restrictionSummaryOf({ status: 'none' }, NOW, href), null);
  assert.equal(restrictionSummaryOf({ status: 'active', restrictionId: 'r1', reasonCode: null, endsAtMs: NOW }, NOW, href), null);
  assert.equal(restrictionSummaryOf({ status: 'loading' }, NOW, href), undefined);
});
