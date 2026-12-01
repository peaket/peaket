// SCR-015 결제 값 시험: 결제창 복귀 값·접수 본문·결제 상태 폴링 단계·실패 구분.
// 정본: openapi PaymentAccept·ShopPaymentStatus·getShopOrderPaymentStatus 응답표, docs/frontend.md §3.6.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  acceptBodyOf,
  nextShopPollMs,
  parseShopReturn,
  readShopAcceptRecord,
  readShopOrderRecord,
  shopResultPhaseOf,
  shopStatusOutcome,
  virtualAccountText,
  writeShopAcceptRecord,
  writeShopOrderRecord,
} from './payment.ts';

const memory = () => {
  const m = new Map();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => m.set(k, v),
    removeItem: (k) => m.delete(k),
  };
};

test('SCR-015 결제 ④ 결제창 복귀 주소를 토스·포트원·실패·없음으로 가른다', () => {
  assert.deepEqual(parseShopReturn('?order=o-1&pg=TOSS&paymentKey=pk&amount=48000'), {
    kind: 'success',
    orderId: 'o-1',
    body: { pg: 'TOSS', paymentKey: 'pk', amount: 48000 },
  });
  assert.deepEqual(parseShopReturn('?order=o-2&pg=SIMULATOR&paymentKey=pk&amount=1'), {
    kind: 'success',
    orderId: 'o-2',
    body: { pg: 'SIMULATOR', paymentKey: 'pk', amount: 1 },
  });
  assert.deepEqual(parseShopReturn('?order=o-3&paymentId=pay-1&paymentToken=pt&txId=tx'), {
    kind: 'success',
    orderId: 'o-3',
    body: { pg: 'PORTONE', paymentId: 'pay-1', paymentToken: 'pt', txId: 'tx' },
  });
  assert.deepEqual(parseShopReturn('?order=o-4&code=PAY_PROCESS_CANCELED'), { kind: 'fail', orderId: 'o-4', cancelled: true });
  assert.deepEqual(parseShopReturn('?order=o-4&code=CARD_DECLINED'), { kind: 'fail', orderId: 'o-4', cancelled: false });
  assert.deepEqual(parseShopReturn('?order=o-5'), { kind: 'none' });
  assert.deepEqual(parseShopReturn(''), { kind: 'none' });
  assert.deepEqual(parseShopReturn('?order=o-1&paymentKey=pk&amount=x'), { kind: 'none' });

  assert.deepEqual(acceptBodyOf({ pg: 'TOSS', paymentKey: 'pk', amount: 1 }, 'a-1'), { pg: 'TOSS', paymentKey: 'pk', amount: 1, attemptId: 'a-1' });
  assert.deepEqual(acceptBodyOf({ pg: 'TOSS', paymentKey: 'pk', amount: 1 }), { pg: 'TOSS', paymentKey: 'pk', amount: 1 });
});

test('SCR-015 결제 ④ 결제 상태를 확인 중·입금 대기·완료·실패·불명으로 가른다', () => {
  assert.equal(shopResultPhaseOf('ACCEPTED', 0), 'checking');
  assert.equal(shopResultPhaseOf('ACCEPTED', 60_001), 'checkingLong');
  assert.equal(shopResultPhaseOf('UNKNOWN', 0), 'unknown');
  assert.equal(shopResultPhaseOf('UNKNOWN', 60_001), 'unknownLong');
  assert.equal(shopResultPhaseOf('PAID', 0), 'paid');
  assert.equal(shopResultPhaseOf('AWAITING_DEPOSIT', 0), 'awaitingDeposit');
  assert.equal(shopResultPhaseOf('FAILED', 0), 'failed');

  assert.equal(nextShopPollMs('paid', 0, true), null);
  assert.equal(nextShopPollMs('failed', 0, true), null);
  assert.equal(nextShopPollMs('checking', 0, false), null);
  assert.equal(nextShopPollMs('checking', 0, true, () => 0), 800);
  assert.equal(nextShopPollMs('checking', 60_000, true), 2_000);
  assert.equal(nextShopPollMs('checkingLong', 120_000, true), 10_000);
  assert.equal(nextShopPollMs('unknownLong', 10 * 60_000, true), null, '10분이 지나면 묻지 않는다');

  assert.equal(shopStatusOutcome({ status: 401 }).kind, 'refresh');
  assert.equal(shopStatusOutcome({ status: 404 }).kind, 'gone');
  assert.equal(shopStatusOutcome({ status: 409, type: 'payment-not-accepted' }).kind, 'notAccepted');
  assert.equal(shopStatusOutcome({ status: 409, type: 'order-expired' }).kind, 'expired');
  assert.deepEqual(shopStatusOutcome({ status: 429, retryAfterSeconds: 3 }), { kind: 'retry', retryAfterSeconds: 3 });
  assert.equal(shopStatusOutcome({ status: 504 }).kind, 'retry');

  assert.equal(virtualAccountText({ bank: '○○은행', accountNumber: '123-45-678' }), '○○은행 123-45-678');
  assert.equal(virtualAccountText({}), undefined);
});

test('SCR-015 결제 ④ 접수 멱등 키와 장바구니 줄 기록은 저장소에 남고 깨진 값은 버린다', () => {
  const s = memory();
  writeShopAcceptRecord(s, 'o-1', { key: 'k1', at: 100 });
  assert.deepEqual(readShopAcceptRecord(s, 'o-1'), { key: 'k1', at: 100 });
  s.setItem('peaket.shop.accept.o-2', '{}');
  assert.equal(readShopAcceptRecord(s, 'o-2'), null);

  writeShopOrderRecord(s, 'o-1', { groupId: 'g1', lineIds: ['l1', 'l2'], at: 100 });
  assert.deepEqual(readShopOrderRecord(s, 'o-1'), { groupId: 'g1', lineIds: ['l1', 'l2'], at: 100 });
  s.setItem('peaket.shop.order.o-2', '{"groupId":"g","lineIds":[1]}');
  assert.equal(readShopOrderRecord(s, 'o-2'), null);
});
