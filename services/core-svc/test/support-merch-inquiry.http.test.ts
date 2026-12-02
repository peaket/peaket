// core support 문의의 굿즈 주문번호 fallback 배선(ADR-0396 결정 7). SupportModule이 티켓·굿즈 확인을 합쳐
// 접수 검증과 상세의 orderSummary에 쓰는지 실제 Fastify 경로로 본다. 값은 가짜 계정·주문이다.
import 'reflect-metadata';
import { createService, fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryBookingRestrictionViews, MemoryFraudAppealViews, MemoryInquiryStore, MemorySupportAppealStore, type InquiryOrders, type MerchInquiryOrders } from '../src/modules/support/index.js';
import { FakeIdentity, fan, quiet } from './support.js';

const NOW = Date.parse('2026-12-03T00:00:00.000Z');
const MERCH = 'M261203000001';
const TOKEN = 'support-merch-token';

class FakePurchase implements InquiryOrders {
  calls = 0;
  async resolve(): Promise<{ summary: string } | null> {
    this.calls += 1;
    return null;
  }
  async resolveMany(): Promise<ReadonlyMap<string, { summary: string }>> {
    return new Map();
  }
}

class FakeMerch implements MerchInquiryOrders {
  calls: string[] = [];
  async resolve(_accountId: string, orderRef: string): Promise<{ summary: string } | null> {
    this.calls.push(orderRef);
    return orderRef === MERCH ? { summary: '공식 응원봉 · 2개 · 결제 완료' } : null;
  }
  async resolveMany(): Promise<ReadonlyMap<string, { summary: string }>> {
    return new Map();
  }
}

const purchase = new FakePurchase();
const merch = new FakeMerch();
const store = new MemoryInquiryStore();
let svc: Awaited<ReturnType<typeof createService>>;

beforeAll(async () => {
  process.env.PEAKET_INTERNAL_TOKEN = TOKEN;
  svc = await createService({
    name: 'core-svc',
    module: AppModule.register({
      memory: true,
      support: {
        appeals: new MemorySupportAppealStore(),
        views: new MemoryFraudAppealViews(),
        restrictions: new MemoryBookingRestrictionViews(),
        inquiries: store,
        orders: purchase,
        merchOrders: merch,
        now: () => NOW,
      },
    }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW }),
    logDestination: quiet(),
    adminAuthz: new FakeIdentity(),
  });
});

afterAll(async () => {
  await svc?.close();
  delete process.env.PEAKET_INTERNAL_TOKEN;
});

const account = randomUUID();
const headers = () => ({ ...fan(account), 'content-type': 'application/json', 'idempotency-key': randomUUID() });
const create = (orderRef: string) =>
  svc.http.inject({
    method: 'POST',
    url: '/v1/inquiries',
    headers: headers(),
    payload: JSON.stringify({ category: 'MERCH', title: '굿즈 주문 문의입니다', body: '배송 예정일을 알고 싶습니다', orderRef }),
  });
const json = (payload: string): Record<string, unknown> => JSON.parse(payload) as Record<string, unknown>;

describe('ADR-0396 core 문의 굿즈 orderRef', () => {
  test('ADR-0396 굿즈 주문번호로 접수하고 상세의 관련 주문 표시를 만든다', async () => {
    purchase.calls = 0;
    merch.calls = [];
    const made = await create(MERCH);
    expect(made.statusCode).toBe(201);
    // `M` + 12자는 굿즈를 먼저 본다
    expect(purchase.calls).toBe(0);
    expect(merch.calls).toEqual([MERCH]);

    const detail = await svc.http.inject({ method: 'GET', url: `/v1/inquiries/${String(json(made.payload).inquiryId)}`, headers: fan(account) });
    expect(detail.statusCode).toBe(200);
    expect(json(detail.payload).orderSummary).toBe('공식 응원봉 · 2개 · 결제 완료');
  });

  test('ADR-0396 없는 굿즈 주문번호는 422 order-ref-invalid다', async () => {
    purchase.calls = 0;
    merch.calls = [];
    const made = await create('M261203999999');
    expect(made.statusCode).toBe(422);
    expect(String((json(made.payload).type as string) ?? '')).toContain('order-ref-invalid');
    // 굿즈에서 못 찾으면 티켓도 한 번 더 본다(둘 다 없으면 422)
    expect(purchase.calls).toBe(1);
    expect(merch.calls).toEqual(['M261203999999']);
  });
});
