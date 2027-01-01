// 유보석의 규칙과 차례(ADR-0710·0711, docs/features/reserved-seats.md §2~§4). 동시성은 test-int/reserved-seats.int.test.ts가 실제 저장소로 본다.
import { beforeEach, describe, expect, test } from 'vitest';
import { type ReservedSeatProblem, tierSharesOf } from '../src/modules/reserved-seats/index.js';
import { SeatStoreUnavailable } from '../src/modules/inventory/index.js';
import { EVENT, PROMOTER, STARTS_AT } from './box-office-world.js';
import { ADMIN, ON_SALE, type ReservedSeatsWorld, reservedSeatsWorld, spot } from './reserved-seats-world.js';

const refusal = (type: string, detail?: string) => expect.objectContaining<Partial<ReservedSeatProblem>>({ type: type as ReservedSeatProblem['type'], ...(detail !== undefined ? { detail } : {}) });
const HOUR = 3_600_000;

let w: ReservedSeatsWorld;
beforeEach(() => {
  w = reservedSeatsWorld();
});

describe('유보하기', () => {
  test('RS-T1 ① 빈 좌석은 유보되고 팬에게 나간 좌석이 된다', async () => {
    const seats = await w.reserve([3, 1], { reason: 'PROMOTER' });
    expect(seats.map((s) => [s.spot.label, s.reason, s.invited])).toEqual([['R구역 1열 1번', 'PROMOTER', false], ['R구역 1열 3번', 'PROMOTER', false]]);
    expect([w.isTaken(1), w.isTaken(2), w.isTaken(3)]).toEqual([true, false, true]);
  });

  test.each([
    ['팬이 잡은 좌석', (n: number) => w.fanHolds(n)],
    ['입금을 기다리거나 팔린 좌석', (n: number) => w.awaitingDeposit(n)],
    ['이미 유보한 좌석', async (n: number) => void (await w.reserve([n]))],
  ])('RS-T1 ② %s이 섞이면 이름을 알리고 아무것도 유보하지 않는다', async (_name, block) => {
    await block(2);
    const before = await w.reservedNumbers();
    await expect(w.reserve([1, 2])).rejects.toEqual(refusal('seat-not-reservable', 'R구역 1열 2번'));
    expect(await w.reservedNumbers()).toEqual(before);
    expect(w.isTaken(1)).toBe(false);
  });

  test('RS-T1 ③ 막힌 좌석이 넷이면 셋의 이름과 수를 알리고, 팬의 홀드는 그대로 둔다', async () => {
    for (const n of [1, 2, 3, 4]) w.fanHolds(n);
    await expect(w.reserve([1, 2, 3, 4, 5])).rejects.toEqual(refusal('seat-not-reservable', 'R구역 1열 1번, R구역 1열 2번, R구역 1열 3번 등 4석'));
    expect(w.bits.taken.get(`${EVENT}/1`)).toBe('fan-hold');
  });

  test('RS-T1 ④ 판매 대상이 아닌 좌석, 시작된 공연, 취소된 회차에는 유보하지 못한다', async () => {
    await expect(w.reserve([100])).rejects.toEqual(refusal('seat-not-reservable'));
    w.tables.cancelledEvents.add(EVENT);
    await expect(w.reserve([1])).rejects.toEqual(refusal('reserved-seats-closed'));
    w.tables.cancelledEvents.clear();
    w.at(STARTS_AT);
    await expect(w.reserve([1])).rejects.toEqual(refusal('reserved-seats-closed'));
  });

  test('RS-T5 ① 판매를 열기 전에는 기록만 하고, 열 때 좌석 저장소에 켠다', async () => {
    w.tables.opened.clear();
    w.bits.ready = false;
    await w.reserve([1, 2]);
    expect(w.isTaken(1)).toBe(false);
    w.bits.ready = true;
    w.tables.opened.add(EVENT);
    await w.parts.sync.holdBeforeSale(EVENT);
    expect([w.isTaken(1), w.isTaken(2)]).toEqual([true, true]);
    await w.runner();
    expect(w.signals.last.unsyncedOldestSeconds).toBe(0);
  });

  test('RS-T5 ② 여는 동안 좌석 저장소가 준비되지 않으면 판매 열기를 다시 하게 던진다', async () => {
    w.tables.opened.clear();
    await w.reserve([1]);
    w.tables.opened.add(EVENT);
    w.bits.ready = false;
    await expect(w.parts.sync.holdBeforeSale(EVENT)).rejects.toThrow('판매를 열기 전에 유보한 좌석');
  });
});

describe('도중에 멈춤', () => {
  test('RS-T4 ① 좌석 저장소가 다시 만들어지는 중이면 유보하지 않고, 적어 둔 것도 되돌린다', async () => {
    w.bits.ready = false;
    await expect(w.reserve([1])).rejects.toEqual(refusal('seat-store-unavailable'));
    w.bits.ready = true;
    expect(await w.reservedNumbers()).toEqual([]);
    await expect(w.reserve([1])).resolves.toHaveLength(1);
  });

  test('RS-T4 ② 적은 뒤 파드가 죽으면 1분 뒤 실행기가 되돌려 좌석이 막힌 채 남지 않는다', async () => {
    await w.reservations.place({ eventId: EVENT, seats: [{ reservationId: 'r-dead', spot: spot(7) }], reason: 'GUEST', actor: ADMIN, nowMs: ON_SALE });
    await w.bits.hold({ eventId: EVENT, seats: [{ holdId: 'r-dead', seat: spot(7) }], keepUntilMs: STARTS_AT });
    w.at(ON_SALE + 59_000);
    await w.runner();
    expect(w.isTaken(7)).toBe(true);
    w.at(ON_SALE + 61_000);
    await w.runner();
    expect(w.isTaken(7)).toBe(false);
    await expect(w.reserve([7])).resolves.toHaveLength(1);
  });

  test('RS-T4 ③ 푼 뒤 좌석 저장소가 답하지 않으면 실행기가 마저 끄고, 오래 어긋나면 오류를 남긴다', async () => {
    const seats = await w.reserve([1]);
    w.bits.ready = false;
    expect(await w.release(seats)).toBe(1);
    expect(w.isTaken(1)).toBe(true);
    w.at(ON_SALE + 6 * 60_000);
    await w.runner();
    expect(w.signals.last.unsyncedOldestSeconds).toBe(360);
    expect(w.errors).toEqual([expect.objectContaining({ kind: 'reserved-seat-sync', oldestMs: 360_000 })]);
    w.bits.ready = true;
    w.at(ON_SALE + 7 * 60_000);
    await w.runner();
    expect(w.isTaken(1)).toBe(false);
    expect(w.signals.last.unsyncedOldestSeconds).toBe(0);
  });

  test('RS-T3 ③ 연기돼 좌석 기록이 먼저 사라진 좌석도 풀면 빈다. 그사이 팔린 좌석은 실행기가 끄지 않는다', async () => {
    const seats = await w.reserve([1, 2]);
    for (const n of [1, 2]) w.loseRecord(n);
    await w.release(seats.slice(0, 1));
    expect(w.isTaken(1)).toBe(false);

    w.bits.ready = false;
    await w.release(seats.slice(1));
    w.bits.ready = true;
    w.awaitingDeposit(2);
    w.at(ON_SALE + 60_000);
    await w.runner();
    expect(w.isTaken(2)).toBe(true);
  });

  test('RS-T4 ④ 공연이 시작돼 좌석 저장소에서 회차가 사라졌으면 더 맞추지 않는다', async () => {
    const seats = await w.reserve([1]);
    w.bits.ready = false;
    w.at(STARTS_AT + 1);
    await w.release(seats);
    await w.runner();
    expect(w.signals.last.unsyncedOldestSeconds).toBe(0);
  });

  test('RS-T4 ⑤ 되돌리는 일까지 실패해도 처음 오류를 알린다', async () => {
    w.bits.hold = async () => {
      throw new SeatStoreUnavailable('unavailable');
    };
    w.bits.release = async () => {
      throw new Error('되돌리기 실패');
    };
    await expect(w.reserve([1])).rejects.toBeInstanceOf(SeatStoreUnavailable);
  });
});

describe('풀기', () => {
  test('RS-T3 ① 푼 좌석만 비고, 두 번째로 풀면 이미 풀렸다고 알린다', async () => {
    const [first, second] = await w.reserve([1, 2]);
    expect(await w.release([first!])).toBe(1);
    expect([w.isTaken(1), w.isTaken(2)]).toEqual([false, true]);
    await expect(w.release([first!, second!])).rejects.toEqual(refusal('reserved-seat-state-conflict'));
    expect(w.isTaken(2)).toBe(true);
  });

  test('RS-T3 ② 초대권이 나간 좌석이 섞이면 아무것도 풀지 않는다', async () => {
    const seats = await w.reserve([1, 2]);
    await w.invite([seats[0]!]);
    await expect(w.release(seats)).rejects.toEqual(refusal('reserved-seat-invited'));
    expect([w.isTaken(1), w.isTaken(2)]).toEqual([true, true]);
  });

  test('RS-T6 ① 정한 시각이 된 좌석만 풀고, 초대권이 나간 좌석과 뒤 시각의 좌석은 둔다. 다시 불러도 같다', async () => {
    const at = ON_SALE + HOUR;
    const due = await w.reserve([1, 2], { releaseAtMs: at });
    await w.reserve([3], { releaseAtMs: at + 1 });
    await w.reserve([4]);
    await w.invite([due[1]!]);
    const run = () => w.parts.releaseScheduled.run({ eventId: EVENT, atMs: at });
    expect(await run()).toBe(1);
    expect(await run()).toBe(0);
    expect(await w.reservedNumbers()).toEqual([2, 3, 4]);
  });

  test('RS-T6 ② 실행기가 시각이 된 뒤 스스로 푼다. 그 전에는 풀지 않는다', async () => {
    await w.reserve([1], { releaseAtMs: ON_SALE + HOUR });
    w.at(ON_SALE + HOUR - 1);
    await w.runner();
    expect(w.isTaken(1)).toBe(true);
    w.at(ON_SALE + HOUR);
    await w.runner();
    expect(w.isTaken(1)).toBe(false);
  });

  test('RS-T6 ③ 지난 시각이나 공연 시작 뒤의 시각은 받지 않고, 시각을 지우면 저절로 풀리지 않는다', async () => {
    await expect(w.reserve([1], { releaseAtMs: ON_SALE })).rejects.toEqual(refusal('reserved-seat-schedule-invalid'));
    await expect(w.reserve([1], { releaseAtMs: STARTS_AT })).rejects.toEqual(refusal('reserved-seat-schedule-invalid'));
    const seats = await w.reserve([1], { releaseAtMs: ON_SALE + HOUR });
    const change = { eventId: EVENT, tenantId: PROMOTER, reservationIds: seats.map((s) => s.reservationId), actor: ADMIN };
    await expect(w.parts.manage.reschedule({ ...change, releaseAtMs: STARTS_AT })).rejects.toEqual(refusal('reserved-seat-schedule-invalid'));
    const [changed] = await w.parts.manage.reschedule(change);
    expect(changed).not.toHaveProperty('releaseAtMs');
    w.at(ON_SALE + 2 * HOUR);
    await w.runner();
    expect(w.isTaken(1)).toBe(true);
  });

  test('RS-T21 ① 시야 제한으로 유보한 좌석은 좌석맵에 적기 전에는 풀거나 풀 시각을 정하지 못하고, 적으면 된다', async () => {
    const seats = await w.reserve([1, 2], { reason: 'OBSTRUCTED_VIEW' });
    const schedule = () => w.parts.manage.reschedule({ eventId: EVENT, tenantId: PROMOTER, reservationIds: seats.map((s) => s.reservationId), releaseAtMs: ON_SALE + HOUR, actor: ADMIN });
    w.catalog.restrictedView.add(1);
    const refused = refusal('restricted-view-not-marked', 'R구역 1열 2번');
    await expect(w.release(seats)).rejects.toEqual(refused);
    await expect(schedule()).rejects.toEqual(refused);
    await expect(w.reserve([3], { reason: 'OBSTRUCTED_VIEW', releaseAtMs: ON_SALE + HOUR })).rejects.toEqual(refusal('restricted-view-not-marked', 'R구역 1열 3번'));
    expect(await w.reservedNumbers()).toEqual([1, 2]);

    w.catalog.restrictedView.add(2);
    expect(await schedule()).toHaveLength(2);
    expect(await w.release(seats)).toBe(2);
  });

  test('RS-T21 ② 다른 까닭의 유보석은 좌석맵의 표시와 상관없이 풀린다', async () => {
    expect(await w.release(await w.reserve([1], { reason: 'GUEST' }))).toBe(1);
  });

  test('RS-T21 ③ 풀 시각을 정한 뒤 표시를 지운 좌석은 그 시각에 팔지 않고, 손으로 풀게 남긴다', async () => {
    for (const n of [1, 2]) w.catalog.restrictedView.add(n);
    await w.reserve([1, 2], { reason: 'OBSTRUCTED_VIEW', releaseAtMs: ON_SALE + HOUR });
    w.catalog.restrictedView.delete(2);
    w.at(ON_SALE + HOUR);
    await w.runner();
    expect([w.isTaken(1), w.isTaken(2)]).toEqual([false, true]);
    expect((await w.reservations.list(EVENT)).map((s) => s.releaseAtMs)).toEqual([undefined]);
  });

  test('RS-T7 ① 매표소가 열려 있으면 기획사 보유와 현장 판매용만 풀린다', async () => {
    const reasons = ['PROMOTER', 'ON_SITE', 'GUEST', 'GROUP', 'OBSTRUCTED_VIEW', 'EQUIPMENT', 'OTHER_OUTLET', 'OTHER'] as const;
    for (const [n, reason] of reasons.entries()) await w.reserve([n], { reason });
    await w.runner();
    expect(await w.reservedNumbers()).toHaveLength(8);
    w.tables.openBoxOffices.add(EVENT);
    await w.runner();
    expect(await w.reservedNumbers()).toEqual([2, 3, 4, 5, 6, 7]);
    expect([w.isTaken(0), w.isTaken(1), w.isTaken(2)]).toEqual([false, false, true]);
  });
});

describe('보기', () => {
  test('RS-T8 ① 일반 판매가 30%면 경고하지 않고 29%면 경고한다', () => {
    const tiers = [{ tierId: 'R', tierName: 'R석', totalSeats: 100 }];
    const reservedOf = (count: number) => Array.from({ length: count }, (_, n) => ({ spot: spot(n) }));
    expect(tierSharesOf(tiers, reservedOf(70))).toEqual([{ ...tiers[0], reservedSeats: 70, salePercent: 30, belowGuide: false }]);
    expect(tierSharesOf(tiers, reservedOf(71))).toEqual([{ ...tiers[0], reservedSeats: 71, salePercent: 29, belowGuide: true }]);
  });

  test('RS-T8 ② 버림해서 30%로 보여도 실제로 모자라면 경고하고, 비율은 넘치거나 음수가 되지 않는다', () => {
    const reserved = Array.from({ length: 5 }, (_, n) => ({ spot: spot(n) }));
    expect(tierSharesOf([{ tierId: 'R', tierName: 'R석', totalSeats: 7 }], reserved)[0]).toMatchObject({ salePercent: 28, belowGuide: true });
    expect(tierSharesOf([{ tierId: 'R', tierName: 'R석', totalSeats: 3 }], reserved)[0]).toMatchObject({ reservedSeats: 3, salePercent: 0, belowGuide: true });
    expect(tierSharesOf([{ tierId: 'V', tierName: 'V석', totalSeats: 4 }], reserved)[0]).toMatchObject({ reservedSeats: 0, salePercent: 100, belowGuide: false });
  });

  test('RS-T1 ⑤ 구역의 좌석마다 비었는지, 나갔는지, 유보인지 보인다', async () => {
    w.catalog.totalSeats = 3;
    w.fanHolds(0);
    await w.reserve([1]);
    const seats = await w.parts.board.sectionSeats(EVENT, PROMOTER, 'S1');
    expect(seats.map((s) => s.state)).toEqual(['TAKEN', 'RESERVED', 'FREE']);
  });
});
