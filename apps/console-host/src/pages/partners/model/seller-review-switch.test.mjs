// F-07-9 T2-12 SCR-065 판매자 정보 변경 검토: 초안이 묶인 요청에만 쓰이고, 다시 누르면 앞 결정·사유·오류를 버리는지 본다.
// 다른 파트너를 고를 때 초안을 버리는 것은 화면이 작업대를 새로 열어 하므로 ui/partner-switch.test.mjs가 눌러 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../../../shared/lib/test-render.mjs';

const { EMPTY_SELLER_REVIEW, beginSellerReview, reviewTargets } = await import('./seller-review.ts');

/** A 파트너 검토를 열고 사유까지 적다가 오류를 본 상태 */
const written = () => ({
  ...beginSellerReview('promoter-a', 'request-a', 'APPLIED'),
  reason: '사업자등록증과 대조했습니다.',
  error: '잠시 뒤 다시 시도해 주세요.',
  fieldErrors: { reason: '사유를 적어 주세요.' },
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

test('J-T45 ⑧ 빈 초안의 범주는 null이고, 다시 누르면 고른 범주를 버린다', () => {
  assert.equal(EMPTY_SELLER_REVIEW.category, null);
  assert.equal(beginSellerReview('promoter-a', 'request-a', 'REJECTED').category, null);
  assert.equal(beginSellerReview('promoter-a', 'request-a', 'APPLIED').category, null);
});
