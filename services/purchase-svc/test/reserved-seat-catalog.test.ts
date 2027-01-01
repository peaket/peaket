// 유보석이 읽는 회차 시각·좌석·등급(LayoutReservedSeatCatalog, docs/features/reserved-seats.md §3.1·§3.4). 좌석맵 판을 실제 LayoutSeatMap으로 읽는다.
import { fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { LayoutSeatMap } from '../src/modules/inventory/index.js';
import { LayoutBoxOfficeCatalog } from '../src/modules/box-office/index.js';
import { LayoutReservedSeatCatalog } from '../src/modules/reserved-seats/index.js';

const EVENT = 'ev-1';
const SALE_ENDS = '2026-12-01T09:00:00.000Z';
const HOUR = 3_600_000;
const seat = (seatId: string, index: number, over: object = {}) => ({ seatId, index, ...over });
const layout = {
  perAccountLimit: 2,
  saleEndsAt: SALE_ENDS,
  layout: {
    layoutVersion: 7,
    sections: [
      { sectionId: 'a', tierId: 'R', gateZone: '동문', seatIndexRange: { from: 0, to: 2 }, seats: [seat('A1', 0, { label: '1층 A구역 3열 1번' }), seat('A2', 1, { label: '1층 A구역 3열 2번', tierId: 'VIP' }), seat('A3', 2, { label: '1층 A구역 3열 3번', unavailable: true })] },
      { sectionId: 'b', tierId: 'R', seatIndexRange: { from: 8, to: 9 }, seats: [seat('B1', 8), seat('B2', 9)] },
    ],
  },
};
/** bitmap: 좌석 저장소가 준 비트맵. 없으면 좌석 저장소가 준비되지 않았다 */
const catalogOf = (bitmap?: Buffer) =>
  new LayoutReservedSeatCatalog({
    seatMap: new LayoutSeatMap({ source: { load: async (eventId) => (eventId === EVENT ? layout : undefined) }, clock: fakeClock({ now: Date.parse('2026-11-01T00:00:00Z') }) }),
    counts: { read: async () => (bitmap ? { kind: 'OK', bitmap, held: 0 } : { kind: 'NOT_READY' }) },
    startsAtOf: (saleEndsAtMs) => saleEndsAtMs + HOUR,
  });

/** 매표소와 초대권이 종이에 적을 표시. 판 좌석은 나중에 판매 제외가 돼도 읽는다 */
test('BX-T32 ④ 시야 제한을 좌석맵에서 읽고, 판 뒤 판매 제외가 된 좌석도 놓치지 않는다', async () => {
  const marked = structuredClone(layout);
  for (const s of marked.layout.sections[0]!.seats) if (s.seatId !== 'A1') Object.assign(s, { restrictedView: true });
  const seatMap = new LayoutSeatMap({ source: { load: async () => ({ ...marked, tierPrices: { R: 10_000, VIP: 20_000 } }) }, clock: fakeClock({ now: Date.parse('2026-11-01T00:00:00Z') }) });
  const deps = { seatMap, counts: { read: async () => ({ kind: 'OK' as const, bitmap: Buffer.alloc(2), held: 0 }) }, startsAtOf: (ms: number) => ms };
  const boxOffice = new LayoutBoxOfficeCatalog(deps);
  expect((await boxOffice.freeSeats(EVENT))?.map((s) => [s.seatId, s.restrictedView])).toEqual([['A1', undefined], ['A2', true], ['B1', undefined], ['B2', undefined]]);
  for (const catalog of [boxOffice, new LayoutReservedSeatCatalog(deps)]) expect(await catalog.restrictedViewSeatIds(EVENT, ['A1', 'A2', 'A3'])).toEqual(new Set(['A2', 'A3']));
});

describe('LayoutReservedSeatCatalog', () => {
  test('RS-T1 ⑭ 회차 시작이 설정에 없으면 판매 종료에서 계산하고, 입장 시작도 없으면 회차 시작으로 본다. 모르는 회차는 없다', async () => {
    const endsAt = Date.parse(SALE_ENDS);
    expect(await catalogOf().event(EVENT)).toEqual({ eventId: EVENT, onlineSaleEndsAtMs: endsAt, entryOpensAtMs: endsAt + HOUR, eventStartsAtMs: endsAt + HOUR });
    expect(await catalogOf().event('ev-2')).toBeUndefined();
  });

  test('RS-T1 ⑮ 배치에서 판매 제외한 좌석은 고를 목록에도, 유보할 좌석에도, 등급의 좌석 수에도 없다', async () => {
    const catalog = catalogOf();
    expect((await catalog.sectionSpots(EVENT, 'a')).map((s) => [s.seatId, s.index, s.tierId, s.gateZone, s.label])).toEqual([
      ['A1', 0, 'R', '동문', '1층 A구역 3열 1번'],
      ['A2', 1, 'VIP', '동문', '1층 A구역 3열 2번'],
    ]);
    expect(await catalog.spots(EVENT, ['A1', 'A3'])).toBeUndefined();
    expect(Object.fromEntries((await catalog.tiers(EVENT)).map((t) => [t.tierId, t.totalSeats]))).toEqual({ R: 3, VIP: 1 });
  });

  test('RS-T8 ⑧ 구역 이름은 좌석 이름에서 열 앞까지다. 좌석 이름이 없는 배치는 구역 번호를 쓴다', async () => {
    expect(await catalogOf().sections(EVENT)).toEqual([{ sectionId: 'a', name: '1층 A구역' }, { sectionId: 'b', name: 'b' }]);
  });

  test('RS-T1 ⑯ 비트맵에서 켜진 좌석만 이미 나간 좌석이고, 좌석 저장소가 준비되지 않았으면 모른다고 한다', async () => {
    // 색인 1과 8이 켜졌다(가장 높은 비트가 색인 0)
    const catalog = catalogOf(Buffer.of(0b0100_0000, 0b1000_0000));
    const spots = [...(await catalog.sectionSpots(EVENT, 'a')), ...(await catalog.sectionSpots(EVENT, 'b'))];
    expect(await catalog.takenSeatIds(EVENT, spots)).toEqual(new Set(['A2', 'B1']));
    expect(await catalogOf().takenSeatIds(EVENT, spots)).toBeUndefined();
  });
});
