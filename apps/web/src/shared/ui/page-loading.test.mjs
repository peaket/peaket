// 화면 전환·조회 중 맨 텍스트만 보이던 자리가 PageLoadingSkeleton(카드 스켈레톤)으로 남는지 소스로 확인한다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const skeleton = read('./PageLoadingSkeleton.tsx');

const routeLoaders = [
  '../../_pages/compensation/ui/CompensationLiveLoader.tsx',
  '../../_pages/refund-account/ui/RefundAccountLiveLoader.tsx',
  '../../_pages/staff-home/ui/StaffHomeLiveLoader.tsx',
  '../../_pages/ticket-cancel/ui/TicketCancelLiveLoader.tsx',
  '../../_pages/ticket-transfer/ui/TicketTransferLiveLoader.tsx',
  '../../_pages/transfer-offer/ui/TransferOfferLiveLoader.tsx',
  '../../_pages/order-detail/ui/LiveOrderDetailLoader.tsx',
];

const livePages = [
  '../../_pages/compensation/ui/CompensationLive.tsx',
  '../../_pages/refund-account/ui/RefundAccountLive.tsx',
  '../../_pages/ticket-cancel/ui/TicketCancelLive.tsx',
  '../../_pages/ticket-transfer/ui/TicketTransferLive.tsx',
  '../../_pages/transfer-offer/ui/TransferOfferLive.tsx',
  '../../_pages/order-detail/ui/LiveOrderDetail.tsx',
  '../../_pages/appeal/ui/AppealLive.tsx',
  '../../_pages/appeal/ui/FraudAppealLive.tsx',
  '../../_pages/inquiry-detail/ui/InquiryDetailLive.tsx',
  '../../_pages/inquiries/ui/InquiryListLive.tsx',
  '../../_pages/likes/ui/LikesLive.tsx',
  '../../_pages/likes/ui/AlertsLive.tsx',
];

test('전환·조회 로더는 카드 스켈레톤을 쓰고 맨 불러오는 중 글자를 보이지 않는다', () => {
  assert.match(skeleton, /SkeletonGroup/);
  assert.match(skeleton, /label=\{label\}/);
  assert.match(skeleton, /variant="text"/);
  assert.doesNotMatch(skeleton, /<p[^>]*>/);
  for (const rel of [...routeLoaders, ...livePages]) {
    const source = read(rel);
    assert.match(source, /PageLoadingSkeleton/, `${rel}가 PageLoadingSkeleton을 쓰지 않는다`);
    assert.doesNotMatch(source, /<p[^>]*>\s*[^<{}]*불러오는 중/, `${rel}에 맨 불러오는 중 글이 남았다`);
  }
});

test('상품 결제 결과의 주문 상세 대기도 스켈레톤 묶음을 쓴다', () => {
  const result = read('../../_pages/shop-checkout/ui/ShopResultLive.tsx');
  assert.match(result, /SkeletonGroup label="주문 정보를 불러오는 중"/);
  assert.match(result, /Skeleton variant="text"/);
});
