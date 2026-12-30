// 승인된 판매 정책의 취소 공제율이 회차 설정에 실리는가(P-T100, ADR-0695). 주문과 매표소 판매가 이 값을 적는다.
import { fakeClock } from '@peaket/platform';
import { expect, test } from 'vitest';
import { LayoutSeatMap } from '../src/modules/inventory/index.js';
import type { EventSaleConfigOverlay } from '../src/modules/inventory/domain/sale-config.js';

const EVENT = '0194f065-0000-7000-8000-00000000e001';
const OTHER = '0194f065-0000-7000-8000-00000000e002';
const file = {
  perAccountLimit: 4,
  saleEndsAt: '2027-01-10T10:00:00Z',
  tierPrices: { R: 100_000 },
  layout: { layoutVersion: 1, sections: [{ sectionId: 'A', tierId: 'R', seatIndexRange: { from: 0, to: 0 }, seats: [{ seatId: 'A1', index: 0 }] }] },
};
const configWith = async (salePolicy: EventSaleConfigOverlay['salePolicy']) => {
  const overlay: EventSaleConfigOverlay = { rev: 1, perPersonLimit: 4, saleEndsAtMs: Date.parse(file.saleEndsAt), salePolicy, eligLists: [] };
  return new LayoutSeatMap({ source: { load: async () => file }, clock: fakeClock({ now: Date.parse('2026-12-31T00:00:00Z') }), overlay: { get: async () => overlay } }).config(EVENT);
};
const fee = (rounds: 'ALL' | string[], rate: number) => ({ version: 1 as const, name: '공제율', rounds, refundFee: [{ daysLeft: { gte: 7, lte: 9 }, rate }] });

test('P-T100 ⑥ 이 회차에 걸린 공제율 규칙만 회차 설정에 싣고, 없으면 칸을 두지 않는다', async () => {
  expect((await configWith([fee([EVENT], 5), fee([OTHER], 0)]))?.refundFees).toEqual([{ daysLeft: { gte: 7, lte: 9 }, rate: 5 }]);
  expect(await configWith([fee([OTHER], 0)])).not.toHaveProperty('refundFees');
});
