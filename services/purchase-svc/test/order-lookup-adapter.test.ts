// F-04-15 관련 주문 확인 어댑터 시험. SQL은 실제 DB 없이 pool.query 대역으로 모양과 분기를 본다.
// 문의의 orderRef는 예매번호 13자리와 주문 UUID 둘 다 올 수 있어 배치가 둘을 함께 찾아야 한다.
import { describe, expect, test } from 'vitest';
import { DrizzleOrderLookup } from '../src/modules/booking/adapters/db/drizzle-order-lookup.js';

const ACCOUNT = '0194f065-0000-7000-8000-00000000000a';
const EVENT = '0194f065-0000-7000-8000-0000000000e1';
const ORDER = '0190f3a1-7c2e-7f00-8000-0000000000f1';
const ORDER_2 = '0190f3a1-7c2e-7f00-8000-0000000000f2';
const BOOKING = '2026120100001';
const BOOKING_2 = '2026120100002';

function fake() {
  const calls: { sql: string; params: unknown[] }[] = [];
  let n = 0;
  const database = {
    pool: {
      query: async (sql: string, params: unknown[]) => {
        calls.push({ sql, params });
        n += 1;
        if (n === 1) {
          return {
            rows: [
              { id: ORDER, booking_no: BOOKING, event_id: EVENT, status: 'CONFIRMED' },
              { id: ORDER_2, booking_no: BOOKING_2, event_id: EVENT, status: 'CONFIRMED' },
            ],
          };
        }
        return {
          rows: [
            { order_id: ORDER, tier: 'R', quantity: 1 },
            { order_id: ORDER, tier: 'S', quantity: 1 },
            { order_id: ORDER_2, tier: 'R', quantity: 1 },
          ],
        };
      },
    },
  };
  return { calls, reader: new DrizzleOrderLookup(database as never) };
}

describe('F-04-15 DrizzleOrderLookup', () => {
  test('배치는 예매번호와 주문 UUID를 함께 찾고 요청 순서로 한 주문을 한 번만 돌려준다', async () => {
    const { calls, reader } = fake();
    const found = await reader.findByNumbers([BOOKING, ORDER.toUpperCase(), BOOKING_2, BOOKING], ACCOUNT);
    expect(calls).toHaveLength(2);
    expect(calls[0]!.sql).toContain('booking_no = any($1::text[])');
    expect(calls[0]!.sql).toContain('id = any($2::uuid[])');
    expect(calls[0]!.params).toEqual([[BOOKING, BOOKING_2], [ORDER], ACCOUNT]);
    expect(calls[1]!.params).toEqual([[ORDER, ORDER_2]]);
    expect(found).toEqual([
      { orderId: ORDER, bookingNo: BOOKING, eventId: EVENT, status: 'CONFIRMED', itemCount: 2, tiers: [{ tierId: 'R', quantity: 1 }, { tierId: 'S', quantity: 1 }] },
      { orderId: ORDER_2, bookingNo: BOOKING_2, eventId: EVENT, status: 'CONFIRMED', itemCount: 1, tiers: [{ tierId: 'R', quantity: 1 }] },
    ]);
  });

  test('모양이 틀린 ref와 남의 주문은 묻지 않거나 결과에서 빠진다', async () => {
    const empty = fake();
    expect(await empty.reader.findByNumbers(['123', 'not-a-uuid'], ACCOUNT)).toEqual([]);
    expect(empty.calls).toHaveLength(0);

    const { reader } = fake();
    expect(await reader.findByNumber('2026120100999', ACCOUNT)).toBeUndefined();
  });
});
