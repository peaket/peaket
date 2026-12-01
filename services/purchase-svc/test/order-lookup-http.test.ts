// F-04-15 purchase-svc 내부 GET /internal/v1/orders/by-number/{orderRef}?accountId=.
// 내부 토큰이 없거나 틀리면 401, accountId가 없거나 틀리면 400, 없는 주문·남의 주문·모양이 틀린 예매번호는 모두 404다.
// 성공 응답은 주문 번호·회차·상태·등급별 매수와 표시용 공연명·시각뿐이고 이름·전화번호·좌석 ID는 없다.
import 'reflect-metadata';
import { Writable } from 'node:stream';
import { fakeClock, createService } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import * as booking from '../src/modules/booking/index.js';
import { MemoryPurchaseSessions } from '../src/modules/inventory/index.js';
import { AcceptFakes } from './accept-cases.js';
import { ACCOUNT, CONSENT_VERSION, EVENT, JOURNEY, LOGIN, NOW, OrderFakes, PID, PSID } from './order-cases.js';

const TOKEN = 'f0415-order-lookup-internal';
const ORDER = '0190f3a1-7c2e-7f00-8000-0000000000f1';
const BOOKING = '2026120100001';
const STARTS = Date.parse('2026-12-25T10:30:00.000Z');
const quiet = new Writable({ write: (_c, _e, cb) => cb() });
const clock = fakeClock({ now: NOW });
const fx = new OrderFakes(clock);
fx.sale = { ...fx.sale!, title: '겨울 콘서트', startsAtMs: STARTS, tierNames: { R: 'R석', S: 'S석' } };
const sessions = new MemoryPurchaseSessions();
sessions.open({ sessionId: PSID, accountId: ACCOUNT, eventId: EVENT, journeyId: JOURNEY, loginSessionId: LOGIN, key: Buffer.alloc(32, 7) });

const lookup = {
  calls: [] as { bookingNo: string; accountId: string }[],
  async findByNumber(bookingNo: string, accountId: string) {
    this.calls.push({ bookingNo, accountId });
    if (bookingNo !== BOOKING || accountId !== ACCOUNT) return undefined;
    return { orderId: ORDER, bookingNo: BOOKING, eventId: EVENT, status: 'CONFIRMED' as const, itemCount: 2, tiers: [{ tierId: 'R', quantity: 1 }, { tierId: 'S', quantity: 1 }] };
  },
};

let svc: Awaited<ReturnType<typeof createService>>;
let previousToken: string | undefined;
beforeAll(async () => {
  previousToken = process.env.PEAKET_INTERNAL_TOKEN;
  process.env.PEAKET_INTERNAL_TOKEN = TOKEN;
  svc = await createService({
    name: 'purchase-svc',
    module: AppModule.register({
      memory: true,
      sessions,
      booking: {
        ...fx.ports(),
        ...new AcceptFakes().bookingPorts(),
        consentVersion: CONSENT_VERSION,
        clock,
        orderLookup: lookup,
      } as never,
    }),
    purchaseSessions: sessions,
    env: { PEAKET_ENV: 'ci', PEAKET_INTERNAL_TOKEN: TOKEN },
    clock,
    logDestination: quiet,
  });
});
afterAll(async () => {
  await svc?.close();
  if (previousToken === undefined) delete process.env.PEAKET_INTERNAL_TOKEN;
  else process.env.PEAKET_INTERNAL_TOKEN = previousToken;
});
afterEach(() => {
  lookup.calls = [];
});

const get = (orderRef: string, accountId: string | null = ACCOUNT, token: string | null = TOKEN) => {
  const query = accountId === null ? '' : `?accountId=${encodeURIComponent(accountId)}`;
  return svc.http.inject({
    method: 'GET',
    url: `/internal/v1/orders/by-number/${encodeURIComponent(orderRef)}${query}`,
    headers: token === null ? {} : { 'x-peaket-internal-token': token },
  });
};
const json = (r: { payload: string }) => JSON.parse(r.payload) as Record<string, unknown>;

describe('F-04-15 관련 주문 확인 내부 경로', () => {
  test('성공은 주문 최소 칸만 주고, 남의 주문·없는 주문·모양이 틀린 예매번호는 같은 404다', async () => {
    expect((await get(BOOKING, null)).statusCode).toBe(400);
    expect((await get(BOOKING, 'not-a-uuid')).statusCode).toBe(400);
    expect((await get('123', ACCOUNT)).statusCode).toBe(404);
    expect((await get(BOOKING, randomUUID())).statusCode).toBe(404);
    expect((await get('2026120100999', ACCOUNT)).statusCode).toBe(404);

    const ok = await get(BOOKING);
    expect(ok.statusCode).toBe(200);
    expect(String(ok.headers['cache-control'])).toBe('no-store');
    expect(json(ok)).toEqual({
      orderId: ORDER,
      bookingNo: BOOKING,
      eventId: EVENT,
      status: 'CONFIRMED',
      itemCount: 2,
      eventTitle: '겨울 콘서트',
      eventStartsAt: new Date(STARTS).toISOString(),
      tiers: [
        { tierName: 'R석', quantity: 1 },
        { tierName: 'S석', quantity: 1 },
      ],
    });
    for (const key of ['buyerName', 'buyerPhone', 'name', 'phone', 'seatIds', 'seatNumber', 'accountId']) {
      expect(json(ok)).not.toHaveProperty(key);
    }
    expect(lookup.calls.map((c) => c.bookingNo)).toEqual(['123', BOOKING, '2026120100999', BOOKING]);
    expect(lookup.calls[3]).toEqual({ bookingNo: BOOKING, accountId: ACCOUNT });
  });

  test('내부 토큰이 없거나 틀리면 401이고 운영에서 토큰이 없으면 시작을 막는다', async () => {
    expect((await get(BOOKING, ACCOUNT, null)).statusCode).toBe(401);
    expect((await get(BOOKING, ACCOUNT, 'wrong-token')).statusCode).toBe(401);

    const Guard = booking.OrderLookupTokenGuard as unknown as new (expected?: string, required?: boolean) => { onModuleInit(): void };
    const guard = new Guard(undefined, true);
    expect(() => guard.onModuleInit()).toThrow();
  });

  test('주문 조회를 조립하지 않으면 404다(닫힌 대역)', async () => {
    const empty = await createService({
      name: 'purchase-svc',
      module: AppModule.register({
        memory: true,
        sessions,
        booking: { ...fx.ports(), ...new AcceptFakes().bookingPorts(), consentVersion: CONSENT_VERSION, clock } as never,
      }),
      purchaseSessions: sessions,
      env: { PEAKET_ENV: 'ci' },
      clock,
      logDestination: quiet,
    });
    try {
      const r = await empty.http.inject({ method: 'GET', url: `/internal/v1/orders/by-number/${BOOKING}?accountId=${ACCOUNT}`, headers: { 'x-peaket-internal-token': TOKEN } });
      expect(r.statusCode).toBe(404);
    } finally {
      await empty.close();
    }
  });
});
