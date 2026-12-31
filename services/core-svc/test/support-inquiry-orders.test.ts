// F-04-15 고객 문의의 관련 주문 확인 HTTP 어댑터.
// purchase-svc 내부 경로의 모양(경로·쿼리·내부 토큰)과 200/404/실패의 뜻을 실제 응답 경계에서 본다.
// 404는 '이 계정의 주문이 아니다'(null), 그 밖의 실패·모양 오류는 503 order-lookup-unavailable이다.
import { type ExternalRequest, ProblemError } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { HttpInquiryOrders } from '../src/modules/support/index.js';

const ACCOUNT = randomUUID();
const ORDER_REF = '2026120100001';

function clientOf(answer: () => Response | Promise<Response>) {
  const seen: Record<string, unknown>[] = [];
  return {
    seen,
    client: {
      async request(r: ExternalRequest) {
        seen.push(r as unknown as Record<string, unknown>);
        return answer();
      },
    },
  };
}

const okBody = (over: Record<string, unknown> = {}) => ({
  orderId: randomUUID(),
  bookingNo: ORDER_REF,
  eventId: randomUUID(),
  status: 'CONFIRMED',
  itemCount: 2,
  eventTitle: '겨울 콘서트',
  eventStartsAt: '2026-12-25T10:30:00.000Z',
  tiers: [{ tierName: 'R석', quantity: 2 }],
  ...over,
});

async function caught(p: Promise<unknown>): Promise<ProblemError> {
  const e = await p.then(
    () => undefined,
    (err: unknown) => err,
  );
  expect(e).toBeInstanceOf(ProblemError);
  return e as ProblemError;
}

describe('F-04-15 HttpInquiryOrders', () => {
  test('200이면 예매번호·회차·등급 매수·상태를 한 줄로 만들고 내부 토큰을 붙인다 [ASVS v5.0.0-1.3.6]', async () => {
    const eventId = randomUUID();
    const { client, seen } = clientOf(() => new Response(JSON.stringify(okBody({ eventId })), { status: 200 }));
    const orders = new HttpInquiryOrders(client, 'internal-token');
    const found = await orders.resolve(ACCOUNT, ORDER_REF);
    expect(found).toEqual({ summary: '겨울 콘서트 · 2026-12-25 19:30 · R석 2매 · 예매 확정', eventId });
    expect(seen[0]).toMatchObject({
      method: 'GET',
      path: '/internal/v1/orders/by-number/{orderRef}',
      params: { orderRef: ORDER_REF },
      query: { accountId: ACCOUNT },
      headers: { 'x-peaket-internal-token': 'internal-token' },
      timeoutCapMs: 300,
    });
  });

  test('공연명이 없으면 예매번호로 시작하고, 404는 남의 주문·없는 주문이라 null이다', async () => {
    const { client } = clientOf(() => new Response(JSON.stringify(okBody({ eventTitle: undefined, eventStartsAt: undefined, tiers: [] })), { status: 200 }));
    const orders = new HttpInquiryOrders(client);
    expect(await orders.resolve(ACCOUNT, ORDER_REF)).toMatchObject({ summary: '예매번호 2026120100001 · 2매 · 예매 확정' });

    const missing = clientOf(() => new Response('', { status: 404 }));
    expect(await new HttpInquiryOrders(missing.client).resolve(ACCOUNT, ORDER_REF)).toBeNull();
  });

  test('원천 실패·모양 오류·연결 실패는 503 order-lookup-unavailable이다', async () => {
    const failed = clientOf(() => new Response('', { status: 503 }));
    const e1 = await caught(new HttpInquiryOrders(failed.client).resolve(ACCOUNT, ORDER_REF));
    expect(e1).toMatchObject({ status: 503 });

    const malformed = clientOf(() => new Response(JSON.stringify({ bookingNo: ORDER_REF }), { status: 200 }));
    const e2 = await caught(new HttpInquiryOrders(malformed.client).resolve(ACCOUNT, ORDER_REF));
    expect(e2).toMatchObject({ status: 503 });

    const offline = clientOf(() => {
      throw new Error('connect ECONNREFUSED');
    });
    const e3 = await caught(new HttpInquiryOrders(offline.client).resolve(ACCOUNT, ORDER_REF));
    expect(e3).toMatchObject({ status: 503 });
  });

  test('resolveMany는 한 번의 POST로 묻고 중복을 하나로 줄이며 예매번호·주문 UUID를 모두 표시로 바꾼다', async () => {
    const other = '2026120100002';
    const orderId = randomUUID();
    const { client, seen } = clientOf(
      () =>
        new Response(
          JSON.stringify({
            items: [
              okBody({ orderId }),
              okBody({ bookingNo: other, eventTitle: '봄 콘서트', eventStartsAt: undefined, tiers: [{ tierName: 'S석', quantity: 1 }], itemCount: 1 }),
              okBody({ bookingNo: '2026120100999' }),
            ],
          }),
          { status: 200 },
        ),
    );
    const orders = new HttpInquiryOrders(client, 'internal-token');
    const uuidRef = orderId.toUpperCase();
    const found = await orders.resolveMany(ACCOUNT, [ORDER_REF, other, uuidRef, ORDER_REF]);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      method: 'POST',
      path: '/internal/v1/orders/summaries',
      headers: { 'content-type': 'application/json', 'x-peaket-internal-token': 'internal-token' },
      timeoutCapMs: 300,
    });
    expect(JSON.parse(String(seen[0]!.body))).toEqual({ accountId: ACCOUNT, orderRefs: [ORDER_REF, other, uuidRef] });
    expect(found.size).toBe(3);
    expect(found.get(ORDER_REF)).toEqual({ summary: '겨울 콘서트 · 2026-12-25 19:30 · R석 2매 · 예매 확정' });
    // 주문 UUID로 접수한 문의도 같은 주문의 표시를 받는다(대소문자는 가리지 않는다).
    expect(found.get(uuidRef)).toEqual({ summary: '겨울 콘서트 · 2026-12-25 19:30 · R석 2매 · 예매 확정' });
    expect(found.get(other)).toEqual({ summary: '봄 콘서트 · S석 1매 · 예매 확정' });
    expect(found.has('2026120100999')).toBe(false);
  });

  test('resolveMany 빈 목록은 부르지 않고, 실패·모양 오류는 503이다', async () => {
    let calls = 0;
    const empty = await new HttpInquiryOrders({
      async request() {
        calls += 1;
        return new Response('', { status: 200 });
      },
    }).resolveMany(ACCOUNT, []);
    expect(empty.size).toBe(0);
    expect(calls).toBe(0);

    const failed = clientOf(() => new Response('', { status: 503 }));
    expect((await caught(new HttpInquiryOrders(failed.client).resolveMany(ACCOUNT, [ORDER_REF]))).status).toBe(503);

    const malformed = clientOf(() => new Response(JSON.stringify({ items: [{ bookingNo: ORDER_REF }] }), { status: 200 }));
    expect((await caught(new HttpInquiryOrders(malformed.client).resolveMany(ACCOUNT, [ORDER_REF]))).status).toBe(503);

    const notArray = clientOf(() => new Response(JSON.stringify({}), { status: 200 }));
    expect((await caught(new HttpInquiryOrders(notArray.client).resolveMany(ACCOUNT, [ORDER_REF]))).status).toBe(503);

    const offline = clientOf(() => {
      throw new Error('connect ECONNREFUSED');
    });
    expect((await caught(new HttpInquiryOrders(offline.client).resolveMany(ACCOUNT, [ORDER_REF]))).status).toBe(503);
  });
});
