// 판매를 시작하지 않은 회차 가르기(SCR-026·027). 판매 상태의 뜻은 openapi PartnerEventDetail.saleStatus가 정본이다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { kstFull, kstFullClock, kstLong } from './kst.ts';
import { saleNotStartedOf, saleNotStartedText } from './sale-start.ts';

const OPEN = '2027-01-10T11:00:00.000Z';
const BEFORE = Date.parse(OPEN) - 1;
const AT = Date.parse(OPEN);
const round = (over = {}) => ({ openAt: OPEN, saleStatus: 'UPCOMING', status: 'SCHEDULED', pending: false, ...over });
const APPROVED = { saleReview: 'APPROVED', hasApprovalHistory: true };
const DRAFT = { saleReview: 'DRAFT', hasApprovalHistory: false };

test('SCR-026 오픈 전 ① 승인된 회차는 오픈 시각까지만 시작 전이다', () => {
  assert.deepEqual(saleNotStartedOf(round(), APPROVED, BEFORE), { reason: 'SCHEDULED', opensAt: OPEN });
  assert.equal(saleNotStartedOf(round(), APPROVED, AT), null);
});

test('SCR-026 오픈 전 ② 서버가 판매를 시작했다고 하면 기기 시계가 늦어도 시작 전이 아니다', () => {
  for (const saleStatus of ['ON_SALE', 'ALL_HELD', 'SOLD_OUT', 'ENDED']) assert.equal(saleNotStartedOf(round({ saleStatus }), APPROVED, BEFORE), null, saleStatus);
});

test('SCR-026 오픈 전 ③ 승인받지 못한 회차는 오픈 시각이 지나도 시작 전이고, 지난 시각은 말하지 않는다', () => {
  assert.deepEqual(saleNotStartedOf(round({ saleStatus: null }), DRAFT, BEFORE), { reason: 'NOT_APPROVED', opensAt: OPEN });
  assert.deepEqual(saleNotStartedOf(round({ saleStatus: null }), DRAFT, AT), { reason: 'NOT_APPROVED', opensAt: null });
  assert.deepEqual(saleNotStartedOf(round({ saleStatus: null, pending: true }), APPROVED, AT), { reason: 'NOT_APPROVED', opensAt: null });
});

test('SCR-026 오픈 전 ④ 판매 중지는 오픈 전에만 시작 전이고, 팔다가 멈춘 회차와 취소된 회차는 아니다', () => {
  const suspended = { saleReview: 'SUSPENDED', hasApprovalHistory: true };
  assert.equal(saleNotStartedOf(round({ saleStatus: null }), suspended, BEFORE)?.reason, 'SUSPENDED');
  assert.equal(saleNotStartedOf(round({ saleStatus: null }), suspended, AT), null);
  assert.equal(saleNotStartedOf(round({ status: 'CANCELLED' }), APPROVED, BEFORE), null);
});

test('SCR-026 오픈 전 ⑤ 언제 시작하는지를 KST 연·월·일로 말한다', () => {
  assert.deepEqual(saleNotStartedText({ reason: 'SCHEDULED', opensAt: OPEN }), { title: '아직 판매를 시작하지 않았습니다', when: '2027년 1월 10일(일) 20:00에 시작합니다.' });
  assert.deepEqual(saleNotStartedText({ reason: 'NOT_APPROVED', opensAt: null }), { title: '판매 승인 전입니다', when: '승인되면 판매를 시작합니다.' });
});

test('SCR-037 시각은 해가 바뀌는 때에도 KST의 연·월·일로 적는다', () => {
  assert.equal(kstLong('2026-12-31T15:00:00Z'), '2027년 1월 1일(금) 00:00');
  assert.equal(kstFull('2026-12-31T15:00:00Z'), '2027.01.01(금) 00:00 KST');
  assert.equal(kstFullClock('2026-12-31T14:59:59Z'), '2026.12.31(목) 23:59:59 KST');
  assert.equal(kstFull(null), '—');
});
