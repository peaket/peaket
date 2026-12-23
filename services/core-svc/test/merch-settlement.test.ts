// 상품 정산 배송비 시험(A1-H4/A2-10): 다품목 주문에서 배송비를 품목마다 더하지 않는다.
// 끝난 환급을 항목과 배송비에 나누는 법과 반품 거절의 기준일(J-T48·J-T49, settlement §4.5, ADR-0538).
import { randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { allocateRefunds, productSettlementItems, settlementBasisDate, type MerchOrderItemRecord, type MerchOrderRecord } from '../src/modules/shop/index.js';

const ORDER = randomUUID();
const order: MerchOrderRecord = {
  orderId: ORDER,
  promoterId: randomUUID(),
  eventId: randomUUID(),
  buyerName: '김민수',
  buyerPhone: '010-1234-5678',
  status: 'PAID',
  pg: 'TOSS',
  pgStore: 'STANDARD',
  shippingFee: 3_000,
  purchaseConfirmedAt: null,
  orderedAt: new Date('2026-10-19T00:00:00Z'),
};
const item = (seatLabel: string): MerchOrderItemRecord => ({
  itemId: randomUUID(),
  orderId: ORDER,
  promoterId: order.promoterId,
  eventId: order.eventId,
  productId: randomUUID(),
  productName: '응원봉',
  quantity: 1,
  unitAmount: 10_000,
  commissionRateBp: 1000,
  status: 'DELIVERED',
  fulfillment: 'DELIVERY',
  seatLabel,
  shippedAt: new Date('2026-10-20T00:00:00Z'),
  deliveredAt: new Date('2026-10-22T00:00:00Z'),
  pickedUpAt: null,
  returnRequestedAt: null,
  returnResolvedAt: null,
  refundedAmount: 0,
  eventEndsAt: null,
  ticketLinked: false,
});

describe('상품 정산 배송비', () => {
  test('10,000원×2 + 배송 3,000원은 23,000원이고 배송비는 한 행에만 붙는다', () => {
    const rows = productSettlementItems([item('A-1'), item('A-2')], order);
    expect(rows).toHaveLength(2);
    expect(rows.reduce((s, r) => s + r.grossAmount, 0)).toBe(23_000);
    expect(rows.filter((r) => r.grossAmount === 13_000)).toHaveLength(1);
    expect(rows.filter((r) => r.grossAmount === 10_000)).toHaveLength(1);
  });

  test('정산 대상이 아닌 첫 품목이 있으면 배송비는 정산 대상 첫 품목에 붙는다', () => {
    const rows = productSettlementItems([item('A-1'), { ...item('A-2'), status: 'CANCELLED' as const }], order);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.grossAmount).toBe(13_000);
  });
});

describe('J-T48 끝난 환급을 항목과 처음 배송비에 나누기', () => {
  const [a, b] = [item('A-1'), item('A-2')].sort((x, y) => x.itemId.localeCompare(y.itemId)) as [MerchOrderItemRecord, MerchOrderItemRecord];
  /** [항목 a, 항목 b, 배송비]의 누적 환급 */
  const split = (refunds: readonly (readonly [items: readonly MerchOrderItemRecord[], amount: number])[], items: readonly MerchOrderItemRecord[] = [a, b]) => {
    const r = allocateRefunds(order, items, refunds.map(([covered, amount], n) => ({ refundId: randomUUID(), orderId: ORDER, itemIds: covered.map((i) => i.itemId), amount, refundedAt: new Date(Date.UTC(2026, 10, 1 + n)) })));
    return [r.byItem.get(a.itemId), r.byItem.get(b.itemId), r.shipping];
  };

  test('J-T48 ⑨ 항목 값을 먼저 채우고 넘는 돈이 배송비다', () => {
    expect(split([[[a, b], 23_000]])).toEqual([10_000, 10_000, 3_000]);
    expect(split([[[a], 10_000]])).toEqual([10_000, 0, 0]);
    expect(split([[[a], 10_000], [[b], 13_000]])).toEqual([10_000, 10_000, 3_000]);
    // 반품 배송비 2,500원을 뺀 전체 반품
    expect(split([[[a, b], 20_500]])).toEqual([10_000, 10_000, 500]);
  });

  test('J-T48 ⑩ 일부 환급은 남은 금액에 비례해 나누고, 끝수까지 더하면 환급액과 같다', () => {
    expect(split([[[a, b], 9_999]])).toEqual([5_000, 4_999, 0]);
    expect(split([[[a], 4_000], [[a, b], 8_000]])).toEqual([7_000, 5_000, 0]);
  });

  test('J-T48 ⑪ 판 금액과 배송비를 넘는 환급은 세지 않고, 환급 기록이 없으면 항목에 적힌 금액을 쓴다', () => {
    expect(split([[[a, b], 99_999]])).toEqual([10_000, 10_000, 3_000]);
    expect(split([], [{ ...a, refundedAmount: 1_500 }, b])).toEqual([1_500, 0, 0]);
  });
});

describe('J-T49 반품 거절로 돌아온 항목의 정산 기준일', () => {
  // 받은 날 2026-10-22, 표의 기준일은 7일이 지난 다음 날인 10-30이다
  const denied = (at: string) => ({ ...item('A-1'), returnResolvedAt: new Date(at) });

  test('J-T49 ⑥ 거절 확정일(KST)이고, 표의 기준일이 더 늦으면 표의 기준일이다', () => {
    expect(settlementBasisDate(item('A-1'), order)).toBe('2026-10-30');
    expect(settlementBasisDate(denied('2026-11-04T14:59:59.999Z'), order)).toBe('2026-11-04');
    expect(settlementBasisDate(denied('2026-11-04T15:00:00.000Z'), order)).toBe('2026-11-05');
    expect(settlementBasisDate(denied('2026-10-25T00:00:00.000Z'), order)).toBe('2026-10-30');
  });

  test('J-T49 ⑦ 에스크로 주문은 거절이 확정돼도 구매 확정 전에는 정산하지 않고, 다시 반품을 다투는 항목도 넣지 않는다', () => {
    const escrow: MerchOrderRecord = { ...order, pgStore: 'ESCROW' };
    expect(settlementBasisDate(denied('2026-11-04T00:00:00.000Z'), escrow)).toBeNull();
    expect(settlementBasisDate(denied('2026-11-04T00:00:00.000Z'), { ...escrow, purchaseConfirmedAt: new Date('2026-11-10T00:00:00.000Z') })).toBe('2026-11-10');
    expect(settlementBasisDate({ ...denied('2026-11-04T00:00:00.000Z'), status: 'DISPUTED' }, order)).toBeNull();
  });
});
