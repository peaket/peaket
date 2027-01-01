// SCR-055 실제 주문 상세의 표시 규칙 시험(F-07-2 남은 몫, openapi GET /v1/orders/{orderId}·GET /v1/shop/orders/{orderId}).
// 정본: d5 §5.29, docs/frontend.md §4.1 '오류 모양'. 화면은 순수 함수(모델)를 바깥 경계로 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { register } from 'node:module';

register('../../../shared/lib/test-ts-resolve.mjs', import.meta.url);
const {
  cancellationsOf,
  goodsBadgesOf,
  goodsItemsOf,
  orderDetailModeOf,
  paymentText,
  quantityOf,
  seatsText,
  tiersText,
  ticketBadgesOf,
  ticketTitleOf,
  traceIdOf,
  virtualAccountOf,
} = await import('./live.ts');
const { orderFoundOf } = await import('../../../entities/order/found.ts');

const ok = (value) => ({ status: 'fulfilled', value });
const fail = (status, traceId) => ({ status: 'rejected', reason: { status, ...(traceId ? { traceId } : {}) } });
/** 던진 까닭 */
const thrown = (ticket, goods) => {
  try {
    return { returned: orderFoundOf(ticket, goods) };
  } catch (e) {
    return e;
  }
};

const ticket = (over = {}) => ({
  orderId: '0190f3a1-7c2e-7a00-8000-000000000001',
  bookingNumber: '2026101400123',
  eventId: 'evt-1',
  eventTitle: 'LUMEN 콘서트 2026 서울',
  eventStartsAt: '2026-10-25T09:00:00.000Z',
  placeName: '피켓 아레나',
  entryOpensAt: '2026-10-25T07:30:00.000Z',
  tiers: [{ tierName: 'R석', quantity: 2 }],
  seats: [
    { seatLabel: 'R구역 12열 7번', tierName: 'R석', unitPrice: 154000, ticketId: '0190f3a1-7c2e-7a00-8000-0000000000a1' },
    { seatLabel: 'R구역 12열 8번', tierName: 'R석', unitPrice: 154000, ticketId: null },
  ],
  amount: 308000,
  status: 'CONFIRMED',
  issueDelayed: false,
  failureReason: null,
  refundPending: false,
  payment: { method: '카드', cardLast4: '1234', pg: 'TOSS' },
  createdAt: '2026-10-14T03:00:00.000Z',
  ...over,
});

const goods = (over = {}) => ({
  orderId: '0190f3a1-7c2e-7a00-8000-000000000002',
  orderNumber: 'M0192F0AA1234',
  fulfillment: 'DELIVERY',
  status: 'PAID',
  paymentStore: 'STANDARD',
  escrow: false,
  totalAmount: 42000,
  shippingFee: 3000,
  items: [{ itemId: 'itm-1', productId: 'prd-1', name: '응원봉', quantity: 1, status: 'READY', unitPrice: 39000, options: { 색: '화이트' } }],
  delivery: { recipientName: '홍길동', recipientPhoneMasked: '010-****-5678', address: '서울특별시 예시로 10' },
  createdAt: '2026-10-15T03:00:00.000Z',
  ...over,
});

test('WEB-ORD ⑤ 목업 주문 ID만 미리보기 보드이고, 그 밖의 ID는 실제 상세 화면이다', () => {
  assert.equal(orderDetailModeOf(true), 'preview');
  assert.equal(orderDetailModeOf(false), 'live');
});

test('WEB-ORD ⑥ 티켓이면 티켓 상세, 굿즈면 굿즈 상세를 고른다', () => {
  assert.equal(orderFoundOf(ok(ticket()), ok(goods())).kind, 'ticket');
  assert.equal(orderFoundOf(fail(404), ok(goods())).kind, 'goods');
  assert.equal(orderFoundOf(ok(ticket()), fail(404)).kind, 'ticket');
});

test('WEB-ORD ⑦ 둘 다 404면 없는 주문(남의 주문도 같은 404), 401이면 로그인, 403이면 권한 없음, 5xx면 오류 화면이다', () => {
  assert.deepEqual(orderFoundOf(fail(404), fail(404)), { kind: 'notfound' });
  assert.deepEqual(thrown(fail(401), fail(404)), { status: 401 });
  assert.deepEqual(orderFoundOf(fail(403), fail(404)), { kind: 'forbidden' });
  assert.deepEqual(thrown(fail(500, 'trace-1'), fail(404)), { status: 500, traceId: 'trace-1' });
  // 한쪽만 5xx여도 404로 단정하지 않는다(서버 장애를 없는 주문으로 보이지 않는다)
  assert.deepEqual(thrown(fail(404, 'trace-404'), fail(502)), { status: 502 });
  assert.equal(traceIdOf(thrown(fail(404, 'trace-404'), fail(502, 'trace-502'))), 'trace-502');
  assert.equal(traceIdOf(thrown(fail(404), fail(502))), undefined);
  // 연결 실패(status 0)도 오류다
  assert.deepEqual(thrown(fail(0), fail(0)), { status: 0 });
});

test('WEB-ORD ⑧ 배지·제목·입금 안내는 d5 §5.29의 글자를 쓴다', () => {
  assert.deepEqual(ticketBadgesOf(ticket({ status: 'APPROVED', issueDelayed: true }))[0], { text: '결제 완료 · 티켓 발급 중', tone: 'success' });
  assert.ok(ticketBadgesOf(ticket({ refundPending: true })).some((b) => b.text === '환급 보류'));
  assert.ok(ticketBadgesOf(ticket({ status: 'FAILED', failureReason: 'DEPOSIT_OVERDUE' })).some((b) => b.text === '입금 오류'));
  assert.ok(goodsBadgesOf(goods({ escrow: true })).some((b) => b.text === '결제대금예치'));
  assert.equal(ticketTitleOf(ticket()), '예매 확인서');
  assert.equal(ticketTitleOf(ticket({ status: 'AWAITING_DEPOSIT', seats: [] })), '주문 상세');
  assert.deepEqual(virtualAccountOf(ticket({ virtualAccount: { bank: '우리은행', dueAt: '2026-10-23T14:59:00.000Z' } })), {
    bank: '우리은행',
    dueText: '10/23(금) 23:59',
  });
});

test('WEB-ORD ⑨ 좌석·매수·결제 수단은 계약 칸만으로 그린다(카드 전체 번호 없음)', () => {
  assert.equal(seatsText(ticket().seats), 'R구역 12열 7번 · R구역 12열 8번');
  assert.equal(tiersText(ticket().tiers), 'R석 2매');
  assert.equal(quantityOf(ticket({ tiers: [] })), 2);
  assert.equal(paymentText({ method: '카드', cardLast4: '1234' }), '카드(끝 1234)');
  assert.equal(paymentText(null), '결제 전');
  // 서버가 결제 수단을 주지 않은 주문을 결제 전이라고 하지 않는다
  assert.equal(paymentText(undefined), null);
});

test('WEB-ORD ⑩ 굿즈 항목 배지는 수령 방식과 함께 고르고, 취소 이력은 계약 칸을 그대로 옮긴다', () => {
  assert.equal(goodsItemsOf(goods())[0].badge.text, '배송 준비');
  assert.equal(goodsItemsOf(goods({ fulfillment: 'PICKUP' }))[0].badge.text, '수령 대기');
  assert.equal(goodsItemsOf(goods({ fulfillment: 'WALLET' }))[0].badge.text, '사용 가능');
  assert.equal(goodsItemsOf(goods())[0].optionText, '색 화이트');
  assert.equal(
    cancellationsOf(
      ticket({
        cancellations: [
          {
            cancellationId: 'can-1',
            requestedAt: '2026-10-20T05:12:00.000Z',
            deductionAmount: 30800,
            refundAmount: 123200,
            refundDueAt: '2026-10-23T00:00:00.000Z',
            status: 'REFUND_PENDING',
            refundAccountRequired: false,
          },
        ],
      }),
    )[0].statusText,
    '환급 진행 중',
  );
});
