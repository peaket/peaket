// F-07-9 T2-12 SCR-065 판매자 정보 변경 검토: 다른 파트너로 바꿀 때 이전 결정·사유·오류·요청 ID를 버리는지 본다.
// 화면은 이 순수 함수들을 그대로 쓴다(ConnectedPage의 selectedId 효과·승인/반려·결정 호출).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EMPTY_SELLER_REVIEW, beginSellerReview, reviewTargets, switchSellerReview } from './seller-review.ts';

/** A 파트너 검토를 열고 사유까지 적다가 오류를 본 상태 */
const written = () => ({
  ...beginSellerReview('promoter-a', 'request-a', 'APPLIED'),
  reason: '사업자등록증과 대조했습니다.',
  error: '잠시 뒤 다시 시도해 주세요.',
  fieldErrors: { reason: '사유를 적어 주세요.' },
});

/** 같은 상태에 반려 사유 범주까지 고른 초안 */
const chosen = () => ({ ...beginSellerReview('promoter-a', 'request-a', 'REJECTED'), category: 'OTHER', reason: '서류가 다릅니다.' });

test('F-07-9 T2-12_A에서_B로_파트너를_바꾸면_검토_결정·사유·오류·요청_ID를_버린다', () => {
  const before = written();
  const after = switchSellerReview(before, 'promoter-b');
  assert.notEqual(after, before);
  assert.deepEqual(after, EMPTY_SELLER_REVIEW);
  assert.equal(after.promoterId, null);
  assert.equal(after.requestId, null);
  assert.equal(after.decision, null);
  assert.equal(after.reason, '');
  assert.equal(after.error, null);
  assert.deepEqual(after.fieldErrors, {});
  assert.equal(after.busy, false);
});

test('F-07-9 T2-12_같은_파트너를_다시_고르면_사유를_지키고_고른_파트너가_없어지면_비운다', () => {
  const before = written();
  assert.equal(switchSellerReview(before, 'promoter-a'), before);
  assert.deepEqual(switchSellerReview(before, null), EMPTY_SELLER_REVIEW);
  assert.deepEqual(switchSellerReview(EMPTY_SELLER_REVIEW, 'promoter-b'), EMPTY_SELLER_REVIEW);
  assert.equal(switchSellerReview(EMPTY_SELLER_REVIEW, null), EMPTY_SELLER_REVIEW);
});

test('F-07-9 T2-12_이전_파트너의_요청_ID로는_새_파트너_결정을_보내지_않는다', () => {
  const draft = beginSellerReview('promoter-a', 'request-a', 'REJECTED');
  assert.equal(reviewTargets(draft, 'promoter-a', 'request-a'), true);
  // A의 요청 ID를 B의 promoter에 보내면 404가 난다(전환 직후 남은 상세로 결정하던 결함).
  assert.equal(reviewTargets(draft, 'promoter-b', 'request-a'), false);
  // 같은 파트너라도 상세가 새 요청으로 바뀌었으면 옛 요청 ID로 보내지 않는다.
  assert.equal(reviewTargets(draft, 'promoter-a', 'request-b'), false);
  assert.equal(reviewTargets(draft, null, 'request-a'), false);
  assert.equal(reviewTargets(EMPTY_SELLER_REVIEW, 'promoter-a', 'request-a'), false);
  assert.equal(reviewTargets({ ...draft, decision: null }, 'promoter-a', 'request-a'), false);
});

test('F-07-9 T2-12_승인·반려를_다시_누르면_이전_사유·오류를_지우고_지금_요청에_묶는다', () => {
  const before = written();
  const next = beginSellerReview('promoter-b', 'request-b', 'REJECTED');
  assert.deepEqual(next, { promoterId: 'promoter-b', requestId: 'request-b', decision: 'REJECTED', category: null, reason: '', error: null, fieldErrors: {}, busy: false });
  assert.notEqual(next.promoterId, before.promoterId);
  assert.notEqual(next.requestId, before.requestId);
  assert.equal(next.reason, '');
  assert.equal(next.error, null);
});

test('J-T45 ⑧ 빈 초안의 범주는 null이고, 파트너를 바꾸거나 다시 누르면 고른 범주를 버리며 같은 파트너면 지킨다', () => {
  assert.equal(EMPTY_SELLER_REVIEW.category, null);
  const before = chosen();
  assert.equal(switchSellerReview(before, 'promoter-b').category, null);
  assert.equal(switchSellerReview(before, null).category, null);
  assert.equal(switchSellerReview(before, 'promoter-a').category, 'OTHER');
  assert.equal(beginSellerReview('promoter-a', 'request-a', 'REJECTED').category, null);
  assert.equal(beginSellerReview('promoter-a', 'request-a', 'APPLIED').category, null);
});
