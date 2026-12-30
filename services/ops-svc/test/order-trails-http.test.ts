// 주문 이력 찾기의 받는 층(openapi getOpsOrderTrail, SCR-031 ③, ADR-0679). 원천(purchase-svc gRPC)과의 왕복은 test-int/order-trail.int.test.ts가 본다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Module } from '@nestjs/common';
import { createService, fakeClock } from '@peaket/platform';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { OrderTrailsModule, type OrderTrail } from '../src/modules/order-trails/index.js';
import { FakeIdentity, quiet } from './support.js';

const ORDER_ID = randomUUID();
const TRAIL: OrderTrail = {
  order: { orderId: ORDER_ID, bookingNo: '2026123100001', accountId: randomUUID(), eventId: randomUUID(), status: 'CONFIRMED', amount: 1_000, createdAt: '2026-12-31T00:00:00.000Z', failureReason: null, seats: [] },
  statusChanges: [],
  paymentAttempts: [],
  cancellations: [],
  seatUses: [],
};
const identity = new FakeIdentity();
const asked: string[] = [];
let answer: () => Promise<OrderTrail | undefined>;
let svc: Awaited<ReturnType<typeof createService>>;

@Module({})
class Root {}

const get = (ref: string, role: Parameters<FakeIdentity['ops']>[0] = 'viewer') => svc.http.inject({ method: 'GET', url: `/v1/ops/order-trails/${ref}`, headers: identity.ops(role) });

beforeAll(async () => {
  const trails = {
    find: (ref: string) => {
      asked.push(ref);
      return answer();
    },
  };
  svc = await createService({ name: 'ops-svc-order-trails', module: { module: Root, imports: [OrderTrailsModule.register(trails)] }, env: { PEAKET_ENV: 'ci' }, clock: fakeClock({ now: 0 }), logDestination: quiet(), adminAuthz: identity });
});
afterAll(async () => {
  await svc.close();
});

test('SCR-031 ③-5 관제의 모든 역할이 예매번호나 주문 ID로 찾고, 답은 저장하지 않는다', async () => {
  answer = async () => TRAIL;
  for (const role of ['viewer', 'operator', 'commander', 'cs_agent', 'cs_lead'] as const) expect((await get('2026123100001', role)).statusCode, role).toBe(200);
  const res = await get(ORDER_ID);
  expect(res.json()).toEqual(TRAIL);
  expect(res.headers['cache-control']).toBe('no-store');
});

test('SCR-031 ③-6 ASVS-2.2.1 번호 모양이 아니면 묻지 않고 400이고, 없는 주문은 404, 읽지 못하면 없다고 하지 않고 503이다', async () => {
  asked.length = 0;
  for (const bad of ['123', '20261231000011', 'abc', '%27%20or%201=1']) expect((await get(bad)).statusCode, bad).toBe(400);
  expect(asked).toEqual([]);
  answer = async () => undefined;
  expect((await get(ORDER_ID)).statusCode).toBe(404);
  answer = () => Promise.reject(new Error('purchase down'));
  const res = await get(ORDER_ID);
  expect(res.statusCode).toBe(503);
  expect(res.json<{ type: string }>().type).toContain('order-trail-unavailable');
});
