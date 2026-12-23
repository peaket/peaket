// POL-037 고지가 네 화면에서 같은 원천을 쓰는지 본다(LCH-170, R-T15, F-07-9 구현 리뷰 IR-01).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { brokerNotice, productBrokerNotice } from './broker-notice.ts';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('R-T15 LCH-170 ① 고지는 환불 처리 주체까지 담고, 빈 상호는 접두사를 만들지 않는다', () => {
  for (const [notice, tail] of [
    [brokerNotice, '예매 취소와 환불은 PEAKET이 처리합니다'],
    [productBrokerNotice, '주문 취소·반품과 환불은 PEAKET이 처리합니다'],
  ]) {
    assert.match(notice('(주)피켓공연'), /^판매자: \(주\)피켓공연\. PEAKET은 통신판매중개자로서 /);
    assert.ok(notice('(주)피켓공연').endsWith(tail));
    assert.match(notice(' '), /^PEAKET은 통신판매중개자로서 /);
  }
});

test('R-T15 LCH-170 ② 예매 확인서·주문 상세·공연 상세·결제가 고지 글을 따로 적지 않고 공용 함수를 쓴다', () => {
  for (const rel of [
    '../../_pages/booking-result/ui/ResultLive.tsx',
    '../../_pages/order-detail/ui/DetailParts.tsx',
    '../../_pages/event-detail/model/content.ts',
    '../../_pages/checkout/model/view.ts',
  ]) {
    const source = read(rel);
    assert.match(source, /shared\/config\/broker-notice/, rel);
    assert.doesNotMatch(source, /통신판매중개자로서/, rel);
  }
  assert.match(read('../../_pages/booking-result/ui/ResultLive.tsx'), /\{brokerNotice\(seller\.legalName\)\}/);
});
