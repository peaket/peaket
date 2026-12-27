// 큰 좌석맵 판을 나눠 해석한다(ADR-0626, docs/features/seat-hold.md §2 '운영 좌석맵 판'). 한 번에 해석한 값과 같아야 한다.
import { fakeClock } from '@peaket/platform';
import { expect, test } from 'vitest';
import { LayoutSeatMap } from '../src/modules/inventory/index.js';
import { parseEventSeatMapFile, parseEventSeatMapFileInTurns } from '../src/modules/inventory/domain/seat-layout.js';

const PER_ROW = 40;
/** 좌석 수가 sizes인 구역들. 열 번째 좌석 뒤에 통로가 있다 */
function file(sizes: readonly number[], version = 7) {
  let next = 0;
  const sections = sizes.map((size, s) => {
    const from = next;
    next += size;
    const seats = Array.from({ length: size }, (_, i) => ({ seatId: `S${s}-${i}`, index: from + i, row: `${Math.floor(i / PER_ROW)}`, x: (i % PER_ROW) * 10 + (i % PER_ROW > 9 ? 40 : 0), y: Math.floor(i / PER_ROW) * 12, ...(i % 97 === 0 ? { unavailable: true } : {}) }));
    return { sectionId: `sec-${s}`, tierId: `t${s}`, seatIndexRange: { from, to: next - 1 }, seats };
  });
  return { perAccountLimit: 4, saleEndsAt: '2026-12-31T00:00:00Z', saleOpensAt: '2026-12-30T00:00:00Z', layout: { layoutVersion: version, autoAssignFocus: { x: 200, y: 0 }, sections } };
}
/** p가 끝날 때까지 이벤트 루프가 돈 횟수 */
async function turnsDuring(p: Promise<unknown>): Promise<number> {
  let done = false;
  let turns = 0;
  void p.finally(() => (done = true)).catch(() => undefined);
  while (!done) {
    await new Promise((r) => setImmediate(r));
    turns += 1;
  }
  return turns;
}

test('나눠 해석한 판은 한 번에 해석한 판과 같고, 구역이 하나여도 사이에 다른 일이 돈다', async () => {
  for (const sizes of [[3], [4_999, 5_001, 6_000], [16_000]]) {
    const parsing = parseEventSeatMapFileInTurns('evt-1', file(sizes));
    const turns = await turnsDuring(parsing);
    expect(await parsing, sizes.join()).toEqual(parseEventSeatMapFile('evt-1', file(sizes)));
    if (sizes[0] !== 3) expect(turns, sizes.join()).toBeGreaterThanOrEqual(3);
  }
});

test('나눠 해석하다 틀린 좌석을 만나도 같은 까닭으로 던진다', async () => {
  const bad = file([12_000]);
  bad.layout.sections[0]!.seats[11_000]!.seatId = 'S0-0';
  await expect(parseEventSeatMapFileInTurns('evt-1', bad)).rejects.toMatchObject({ code: 'SEAT_ID_DUPLICATE' });
});

test('나눠 해석하는 사이 더 새 판이 들어오면 늦게 끝난 옛 판으로 되돌리지 않는다', async () => {
  const served = [file([10], 7), file([16_000], 8), file([10], 9)];
  const map = new LayoutSeatMap({ source: { load: async () => served.shift() }, clock: fakeClock({ now: Date.parse('2026-12-01T00:00:00Z') }) });
  await map.warm(['evt-1']);
  const slow = map.reload('evt-1');
  expect(await map.reload('evt-1')).toBe('ok');
  expect((await map.version('evt-1'))?.layoutVersion, '작은 새 판이 먼저 끝난다').toBe(9);
  expect(await slow).toBe('failed');
  expect((await map.version('evt-1'))?.layoutVersion).toBe(9);
});
