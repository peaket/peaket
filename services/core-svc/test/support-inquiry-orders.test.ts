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
  test('200이면 예매번호·회차·등급 매수·상태를 한 줄로 만들고 내부 토큰을 붙인다', async () => {
    const { client, seen } = clientOf(() => new Response(JSON.stringify(okBody()), { status: 200 }));
    const orders = new HttpInquiryOrders(client, 'internal-token');
    const found = await orders.resolve(ACCOUNT, ORDER_REF);
    expect(found).toEqual({ summary: '겨울 콘서트 · 2026-12-25 19:30 · R석 2매 · 예매 확정' });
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
    expect(await orders.resolve(ACCOUNT, ORDER_REF)).toEqual({ summary: '예매번호 2026120100001 · 2매 · 예매 확정' });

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
});
