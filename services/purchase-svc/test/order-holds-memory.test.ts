// 주문 생성의 홀드 확인 시험 대역(inventory MemoryOrderHolds, BUILD_ORDER PRF-161). 운영 RedisOrderHolds·ORDER_HOLD_LUA와 같은 계약인지
// 메모리 좌석 저장소로 본다. 구매 세션의 홀드 좌석 목록은 좌석 저장소의 홀드가 좌석과 함께 쓴 것(MemorySeatEvent.sessionHolds, ADR-0512)이고, 망가지거나 조작된 목록만 시험이 직접 채운다.
// 실제 Valkey로 도는 것은 test-int/order-holds.int.test.ts다. 시각은 주입 가짜 시계다(Redis TIME 대신).
import { fakeClock, uuidv7 } from '@peaket/platform';
import { beforeEach, describe, expect, test } from 'vitest';
import {
  HOLD_TTL_MS,
  MemoryOrderHolds,
  MemorySeatMap,
  MemorySeatStore,
  type OrderHoldCheck,
  type OrderHoldQuery,
  SaleConfigUnavailable,
  seatKeys,
} from '../src/modules/inventory/index.js';
import { ACCOUNT_A, ACCOUNT_B, DAY, held, holdInput, idx, newEvent, ref, SEAT_COUNT, SEAT_DEFS } from './hold-cases.js';
import { type HoldFields, pinnedOrderHoldCases } from './order-hold-cases.js';
import { newJti } from './purchase-session-cases.js';

const NOW = Date.parse('2026-11-05T03:00:00.000Z');
const NOT_FOUND: OrderHoldCheck = { status: 'NOT_FOUND' };
const STORE_UNAVAILABLE: OrderHoldCheck = { status: 'STORE_UNAVAILABLE' };

let clock = fakeClock({ now: NOW });
let seats: MemorySeatStore;
let seatMap: MemorySeatMap;
let down = false;
let holds: MemoryOrderHolds;

beforeEach(() => {
  clock = fakeClock({ now: NOW });
  seats = new MemorySeatStore(clock);
  seatMap = new MemorySeatMap();
  down = false;
  holds = new MemoryOrderHolds({ seats, seatMap, clock, unavailable: () => down });
});

/** 회차를 열고, 구매 세션 하나로 좌석을 실제 홀드 쓰기로 잡는다. 그 세션의 목록은 같은 홀드가 쓴다 */
async function heldWorld(o: { seatIds?: string[]; accountId?: string } = {}) {
  const eventId = newEvent();
  const accountId = o.accountId ?? ACCOUNT_A;
  const seatIds = [...(o.seatIds ?? ['B01', 'A01'])].sort();
  seatMap.put({ eventId, layoutVersion: 'v1', seatCount: SEAT_COUNT, perAccountLimit: 4, saleEndsAtMs: NOW + DAY }, SEAT_DEFS);
  const keepUntilMs = NOW + 2 * DAY;
  await seats.openSale({ eventId, seatCount: SEAT_COUNT, keepUntilMs });
  const jti = newJti();
  const holdId = uuidv7(clock);
  const h = held(await seats.hold(holdInput(eventId, seatIds, { accountId, purchaseSessionId: jti, holdId, keepUntilMs })));
  return { eventId, accountId, jti, holdId, seatIds, heldAtMs: h.heldAtMs };
}
type World = Awaited<ReturnType<typeof heldWorld>>;

const query = (w: World, over: Partial<OrderHoldQuery> = {}): OrderHoldQuery => ({ eventId: w.eventId, purchaseSessionId: w.jti, accountId: w.accountId, holdId: w.holdId, ...over });
const seatOf = (seatId: string) => {
  const d = SEAT_DEFS.find((x) => x.seatId === seatId)!;
  return { seatId, tierId: d.tierId, sectionId: d.sectionId };
};
const holdHash = (w: World, seatId: string) => seats.db.peek(w.eventId)!.holds.get(idx(seatId))!;
/** 그 회차의 구매 세션별 홀드 좌석 목록 */
const listsOf = (w: World) => seats.db.peek(w.eventId)!.sessionHolds;

describe('MemoryOrderHolds.check: 맞는 홀드', () => {
  test('ST28_ FR-010 HL-01 ⑪ 홀드가 함께 쓴 목록에 있고 홀드 Hash의 holdId·owner·psid가 같고 만료 전이면 OK: heldAtMs는 잡은 시각, 좌석은 목록 차례(좌석 ID 오름차순)에 등급·구역을 붙인다', async () => {
    const w = await heldWorld({ seatIds: ['B01', 'A01', 'A02'] });
    expect(await holds.check(query(w))).toEqual({ status: 'OK', heldAtMs: w.heldAtMs, seats: ['A01', 'A02', 'B01'].map(seatOf), limit: 4, kind: 'FAN' });
    expect(w.heldAtMs).toBe(NOW);
  });

  test('BAT051_ limit은 구매 세션 목록 없이 홀드 Hash lim을 읽고, lim이 없으면 undefined다 [ASVS v5.0.0-2.3.2]', async () => {
    const w = await heldWorld({ seatIds: ['A01'] });
    expect(await holds.limit({ ...query(w), seatIds: ['A01'] })).toBe(4);
    delete holdHash(w, 'A01').lim;
    expect(await holds.limit({ ...query(w), seatIds: ['A01'] })).toBeUndefined();
  });

  test('읽기만 한다: 확인 전후로 홀드 Hash·구매 세션의 홀드 목록이 같다 [ASVS v5.0.0-2.3.3]', async () => {
    const w = await heldWorld();
    const shape = () => ({ a: { ...holdHash(w, 'A01') }, b: { ...holdHash(w, 'B01') }, list: structuredClone(listsOf(w).get(w.jti)) });
    const before = shape();
    expect(before.list).toEqual({ holds: new Map([[w.holdId, ['A01', 'B01']]]), first: true, ended: false });
    await holds.check(query(w));
    await holds.check(query(w, { accountId: ACCOUNT_B }));
    expect(shape()).toEqual(before);
  });
});

describe('MemoryOrderHolds.check: NOT_FOUND(가리지 않는다)', () => {
  test('ST28_다른 계정·없는 holdId·다른 구매 세션·다른 회차는 NOT_FOUND다 [ASVS v5.0.0-8.2.2]', async () => {
    const w = await heldWorld();
    expect(await holds.check(query(w, { accountId: ACCOUNT_B }))).toEqual(NOT_FOUND);
    expect(await holds.check(query(w, { holdId: uuidv7(clock) }))).toEqual(NOT_FOUND);
    const other = newJti();
    expect(await holds.check(query(w, { purchaseSessionId: other }))).toEqual(NOT_FOUND);
    // 다른 세션의 목록에 같은 holdId가 적혀 있어도(조작) 홀드 Hash의 psid가 달라 NOT_FOUND다
    listsOf(w).set(other, { holds: new Map([[w.holdId, [...w.seatIds]]]), first: true, ended: false });
    expect(await holds.check(query(w, { purchaseSessionId: other }))).toEqual(NOT_FOUND);
    // 내 목록에 없으면 홀드 Hash가 내 것이어도 NOT_FOUND다. 같은 holdId가 다른 세션의 목록에 있어도 거기서 찾지 않는다
    listsOf(w).get(w.jti)!.holds.delete(w.holdId);
    expect(await holds.check(query(w))).toEqual(NOT_FOUND);
    const otherEvent = newEvent();
    seatMap.put({ eventId: otherEvent, layoutVersion: 'v1', seatCount: SEAT_COUNT, perAccountLimit: 4, saleEndsAtMs: NOW + DAY }, SEAT_DEFS);
    await seats.openSale({ eventId: otherEvent, seatCount: SEAT_COUNT, keepUntilMs: NOW + 2 * DAY });
    expect(await holds.check(query(w, { eventId: otherEvent }))).toEqual(NOT_FOUND);
  });

  test.each([
    ['holdId 빈 글', { holdId: '' }],
    ['holdId에 }', { holdId: 'a}b' }],
    ['holdId 65자', { holdId: 'a'.repeat(65) }],
    ['회차 ID에 }', { eventId: 'e}v' }],
    ['구매 세션 ID에 {', { purchaseSessionId: '{x' }],
  ])('%s처럼 키 조각 모양이 아니면 저장소 장애 흉내보다 먼저 NOT_FOUND다 [ASVS v5.0.0-1.2.4]', async (_label, over) => {
    const w = await heldWorld();
    down = true;
    expect(await holds.check(query(w, over))).toEqual(NOT_FOUND);
  });

  test('만료 시각이 지났으면(exp ≤ 지금) NOT_FOUND다. 좌석 하나만 지나도 NOT_FOUND다', async () => {
    const w = await heldWorld({ seatIds: ['A03', 'A04'] });
    clock.advance(HOLD_TTL_MS - 1);
    expect((await holds.check(query(w))).status).toBe('OK');
    clock.advance(1);
    expect(await holds.check(query(w))).toEqual(NOT_FOUND);
    const w2 = await heldWorld({ seatIds: ['A05', 'A06'] });
    holdHash(w2, 'A06').exp = clock.now();
    expect(await holds.check(query(w2))).toEqual(NOT_FOUND);
  });

  test('좌석 하나의 홀드 Hash가 없거나(일부 해제) 좌석마다 heldAt이 다르면 NOT_FOUND다', async () => {
    const w = await heldWorld({ seatIds: ['A07', 'A08'] });
    holdHash(w, 'A08').heldAt -= 1;
    expect(await holds.check(query(w))).toEqual(NOT_FOUND);
    const w2 = await heldWorld({ seatIds: ['A09', 'A10'] });
    seats.db.peek(w2.eventId)!.holds.delete(idx('A10'));
    expect(await holds.check(query(w2))).toEqual(NOT_FOUND);
  });

  test('L4_홀드 종류(kind)가 FAN이 아니면(PRIORITY 등, 우선 구매 주문은 GAT-135) NOT_FOUND다. 칸이 없어도 NOT_FOUND다', async () => {
    const w = await heldWorld({ seatIds: ['A16', 'A17'] });
    expect(holdHash(w, 'A17').kind).toBe('FAN');
    holdHash(w, 'A17').kind = 'PRIORITY';
    expect(await holds.check(query(w))).toEqual(NOT_FOUND);
    const w2 = await heldWorld({ seatIds: ['A18'] });
    delete (holdHash(w2, 'A18') as Partial<{ kind: string }>).kind;
    expect(await holds.check(query(w2))).toEqual(NOT_FOUND);
  });

  test('목록의 좌석이 좌석맵 판에 없으면 NOT_FOUND다', async () => {
    const w = await heldWorld({ seatIds: ['A11'] });
    // 판을 좌석 A11이 없는 판으로 바꿔 넣는다
    seatMap.put({ eventId: w.eventId, layoutVersion: 'v2', seatCount: SEAT_COUNT, perAccountLimit: 4, saleEndsAtMs: NOW + DAY }, SEAT_DEFS.filter((d) => d.seatId !== 'A11'));
    expect(await holds.check(query(w))).toEqual(NOT_FOUND);
  });
});

/** 우선 구매 보류 하나와 그것을 묻는 질의 */
async function priorityOf(w: World, seatId: string): Promise<OrderHoldQuery> {
  const grantId = uuidv7(clock);
  expect(await seats.holdPriority({ eventId: w.eventId, accountId: w.accountId, grantId, seat: ref(seatId), expiresAtMs: NOW + DAY, keepUntilMs: NOW + 2 * DAY })).toMatchObject({ kind: 'OK' });
  return query(w, { holdId: grantId, priorityGrantId: grantId, prioritySeatId: seatId });
}

pinnedOrderHoldCases(async (seatIds) => {
  const w = await heldWorld({ seatIds });
  return {
    holds,
    query: query(w),
    nowMs: clock.now(),
    heldAtMs: w.heldAtMs,
    set: async (seatId, { pin, ...fields }: HoldFields) => {
      const h = Object.assign(holdHash(w, seatId), fields);
      if (pin === null) delete h.pin;
      else if (pin) h.pin = pin;
    },
    priority: (seatId) => priorityOf(w, seatId),
  };
});

describe('MemoryOrderHolds.check: STORE_UNAVAILABLE와 망가진 값', () => {
  test('좌석맵 판이 없거나, 세대 키가 없거나, 좌석 Redis 장애 흉내(unavailable)면 STORE_UNAVAILABLE이다', async () => {
    const w = await heldWorld();
    down = true;
    expect(await holds.check(query(w))).toEqual(STORE_UNAVAILABLE);
    down = false;
    const noMap = new MemoryOrderHolds({ seats, seatMap: new MemorySeatMap(), clock });
    expect(await noMap.check(query(w))).toEqual(STORE_UNAVAILABLE);
    seats.db.peek(w.eventId)!.epoch = undefined;
    expect(await holds.check(query(w))).toEqual(STORE_UNAVAILABLE);
  });

  test('FR-010 HL-15 ① 판매 설정을 읽지 못하면(SaleConfigUnavailable) 일반 홀드도 우선 구매 보류도 던지지 않고 STORE_UNAVAILABLE이고, 돌아오면 같은 질의가 OK다. 다른 오류는 그대로 던진다', async () => {
    const w = await heldWorld();
    const priority = await priorityOf(w, 'A02');
    let failure: Error | undefined = new SaleConfigUnavailable('status 503');
    const map = {
      resolve: seatMap.resolve.bind(seatMap),
      config: async (eventId: string) => {
        if (failure) throw failure;
        return seatMap.config(eventId);
      },
    };
    const flaky = new MemoryOrderHolds({ seats, seatMap: map, clock });
    for (const q of [query(w), priority]) expect(await flaky.check(q)).toEqual(STORE_UNAVAILABLE);
    const bug = new Error('좌석맵 판이 망가졌다');
    failure = bug;
    for (const q of [query(w), priority]) await expect(flaky.check(q)).rejects.toBe(bug);
    failure = undefined;
    for (const q of [query(w), priority]) expect((await flaky.check(q)).status).toBe('OK');
  });

  test('FR-010 HL-11 ㉓ 회차 슬롯을 통째로 잃으면 세대 키와 목록이 함께 없다: 곧 되살아날 홀드이므로 NOT_FOUND가 아니라 STORE_UNAVAILABLE이다 [S-T26]', async () => {
    const w = await heldWorld();
    expect(await holds.check(query(w))).toMatchObject({ status: 'OK' });
    // 그 회차의 키가 하나도 없는 좌석 저장소. 좌석맵 판은 좌석 Redis 밖에 있어 남는다
    const emptied = new MemorySeatStore(clock);
    const lost = new MemoryOrderHolds({ seats: emptied, seatMap, clock });
    expect(await lost.check(query(w))).toEqual(STORE_UNAVAILABLE);
    // 세대 키는 다시 만들기의 맨 끝에 선다. 그 앞에 다른 키가 먼저 생겨도 같다
    emptied.db.event(w.eventId);
    expect(await lost.check(query(w))).toEqual(STORE_UNAVAILABLE);
  });

  test('FR-010 HL-11 ㉔ 세대 키가 있고 목록에만 없으면 NOT_FOUND다(정말 없는 홀드다). 홀드 Hash가 남아 있어도 같다', async () => {
    const w = await heldWorld();
    listsOf(w).clear();
    expect(holdHash(w, 'A01')).toMatchObject({ holdId: w.holdId, psid: w.jti });
    expect(await holds.check(query(w))).toEqual(NOT_FOUND);
  });

  test('FR-010 HL-11 ㉕ 세대 키를 가장 먼저 본다: 세대 키가 없으면 목록이 망가졌어도, 목록의 좌석이 좌석맵 판에 없어도 STORE_UNAVAILABLE이다 [S-T26]', async () => {
    const broken = await heldWorld({ seatIds: ['A15'] });
    listsOf(broken).get(broken.jti)!.holds.set(broken.holdId, []);
    seats.db.peek(broken.eventId)!.epoch = undefined;
    expect(await holds.check(query(broken))).toEqual(STORE_UNAVAILABLE);
    const noSeat = await heldWorld({ seatIds: ['A11'] });
    seatMap.put({ eventId: noSeat.eventId, layoutVersion: 'v2', seatCount: SEAT_COUNT, perAccountLimit: 4, saleEndsAtMs: NOW + DAY }, SEAT_DEFS.filter((d) => d.seatId !== 'A11'));
    seats.db.peek(noSeat.eventId)!.epoch = undefined;
    expect(await holds.check(query(noSeat))).toEqual(STORE_UNAVAILABLE);
  });

  test('FR-010 HL-11 ㉖ 우선 구매 보류는 목록을 읽지 않으므로 차례가 그대로다: 좌석맵 판에 없는 좌석이면 세대 키가 없어도 NOT_FOUND이고, 판에 있는 좌석인데 세대 키가 없으면 STORE_UNAVAILABLE이다', async () => {
    const w = await heldWorld({ seatIds: ['A01'] });
    const grantId = uuidv7(clock);
    const got = await seats.holdPriority({ eventId: w.eventId, accountId: w.accountId, grantId, seat: ref('A02'), expiresAtMs: NOW + DAY, keepUntilMs: NOW + 2 * DAY });
    expect(got).toMatchObject({ kind: 'OK', seatId: 'A02' });
    const priority = (prioritySeatId: string) => query(w, { holdId: grantId, priorityGrantId: grantId, prioritySeatId });
    // 어느 구매 세션의 목록에도 없지만 답한다
    expect(await holds.check(priority('A02'))).toMatchObject({ status: 'OK', heldAtMs: NOW, seats: [seatOf('A02')], kind: 'PRIORITY', priorityGrantId: grantId });
    seats.db.peek(w.eventId)!.epoch = undefined;
    expect(await holds.check(priority('Z99'))).toEqual(NOT_FOUND);
    expect(await holds.check(priority('A02'))).toEqual(STORE_UNAVAILABLE);
  });

  test('홀드 Hash의 heldAt·exp가 0 이상 정수가 아니면 PEAKET_CORRUPT_KEY {그 hold 키} Error다(STORE_UNAVAILABLE·NOT_FOUND로 숨기지 않는다)', async () => {
    for (const bad of [-5, 1.5, Number.NaN]) {
      const w = await heldWorld({ seatIds: ['A12'] });
      holdHash(w, 'A12').heldAt = bad;
      await expect(holds.check(query(w))).rejects.toThrow(`PEAKET_CORRUPT_KEY ${seatKeys.hold(w.eventId, idx('A12'))}`);
      const w2 = await heldWorld({ seatIds: ['A13'] });
      holdHash(w2, 'A13').exp = bad;
      await expect(holds.check(query(w2))).rejects.toThrow(/CORRUPT_KEY/);
    }
  });

  test('주인이 다른 홀드 Hash는 시각 칸이 망가졌어도 NOT_FOUND다(Lua와 같은 차례: 주인 비교가 형식 검사보다 먼저)', async () => {
    const w = await heldWorld({ seatIds: ['A14'] });
    holdHash(w, 'A14').heldAt = -1;
    expect(await holds.check(query(w, { accountId: ACCOUNT_B }))).toEqual(NOT_FOUND);
  });

  test('구매 세션의 홀드 좌석 목록이 망가졌으면(빈 목록·좌석 ID 모양이 아님·같은 좌석 둘) NOT_FOUND로 숨기지 않고 Error다', async () => {
    for (const broken of [[], ['A15', 'a}b'], ['A15', 'A15']]) {
      const w = await heldWorld({ seatIds: ['A15'] });
      listsOf(w).get(w.jti)!.holds.set(w.holdId, broken);
      const err = await holds.check(query(w)).then(
        (r) => r,
        (e: unknown) => e,
      );
      expect(err, JSON.stringify(broken)).toBeInstanceOf(Error);
      expect(err, JSON.stringify(broken)).not.toBeInstanceOf(TypeError);
    }
  });
});
