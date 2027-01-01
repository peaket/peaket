// 유보석과 초대권을 실제 PostgreSQL과 좌석 저장소(Valkey)로 본다(ADR-0710~0713, docs/features/reserved-seats.md §3.3).
// 겹치는 쌍은 여럿을 한꺼번에 보내 순서를 섞는다. 바쁜 PC에서 만들지 않은 시간 초과가 섞이지 않게 연결 마감을 늘렸다.
// 계약은 메모리 구현과 같은 묶음이고, 여기에는 동시에 겹치는 일과 다시 만들기, DB만 볼 수 있는 것을 더한다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createDatabase, createHotRedis, type Database, type HotRedis, systemClock } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migratePurchase } from '../scripts/migrate.mjs';
import { DrizzleTicketStats } from '../src/modules/booking/index.js';
import { DrizzleWalkupSaleStore } from '../src/modules/box-office/index.js';
import { DrizzleEventSale, DrizzleSeatRebuildSource, DrizzleSeatSales, RedisReservedSeatBits, RedisSeatStore, seatKeys, SeatRebuilder, type SeatRef } from '../src/modules/inventory/index.js';
import { createReservedSeats, DrizzleInvitationStore, DrizzleReservedSeatStore, type ReservedSeatEvent, type ReservedSeatProblem, type SeatSpot } from '../src/modules/reserved-seats/index.js';
import { TicketDouble } from '../test/box-office-world.js';
import { reservedAt, reservedSeatBitsContract } from '../test/reserved-seat-bits-contract.js';
import { reservedSeatStoreContract } from '../test/reserved-seat-store-contract.js';
import { SignalsDouble, spot } from '../test/reserved-seats-world.js';
import { patient } from './patient-redis.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { startValkey, type ValkeyContainer } from './valkey.js';

const DAY = 86_400_000;
const PROMOTER = '0194f065-0000-7000-8000-0000000000f1';
const actor = { accountId: '0194f065-0000-7000-8000-00000000a0a1' };

let server: PostgresContainer;
let valkey: ValkeyContainer;
let database: Database;
/** 앱 역할이 읽지 못하는 표(Outbox, 바뀐 기록)를 확인하는 연결 */
let inspect: Database;
let redis: HotRedis;
beforeAll(async () => {
  [server, valkey] = await Promise.all([startPostgres(), startValkey()]);
  await migratePurchase(server.url);
  database = createDatabase({ url: server.url, profile: 'general', max: 12, connectionTimeoutMillis: 30_000, applicationName: 'reserved-seats-int' });
  inspect = createDatabase({ url: server.url, profile: 'general', max: 1, applicationName: 'reserved-seats-admin' });
  redis = patient(await createHotRedis({ url: valkey.url }));
}, 200_000);
afterAll(async () => {
  await database?.close();
  await inspect?.close();
  await redis?.close();
  server?.stop();
  valkey?.stop();
});

const seatOf = (n: number): SeatRef => ({ ...spot(n), index: n });
const bitOf = async (eventId: string, index: number): Promise<boolean> => Number(await redis.command(['GETBIT', seatKeys.bitmap(eventId), String(index)], { key: seatKeys.bitmap(eventId) })) === 1;

const loseRecord = async (eventId: string, index: number): Promise<void> => void (await redis.command(['DEL', seatKeys.hold(eventId, index)], { key: seatKeys.hold(eventId, index) }));

/** 온라인 주문의 판매 예약(Saga가 쓰는 저장소 그대로). 이미 쓰이는 좌석이면 거짓 */
async function sellOnline(eventId: string, seatId: string): Promise<boolean> {
  const reserved = await new DrizzleSeatSales(database).reserve({ eventId, orderId: randomUUID(), seatIds: [seatId], accountId: randomUUID(), limit: 4 });
  return reserved.status === 'RESERVED';
}

/** 우선 구매 보류로 팬의 홀드를 대신한다: 온라인 홀드와 같은 비트맵을 한 번에 확인하고 잡는다 */
async function fanHolds(eventId: string, index: number, nowMs: number): Promise<boolean> {
  const held = await new RedisSeatStore(redis).holdPriority({ eventId, accountId: randomUUID(), grantId: randomUUID(), seat: seatOf(index), expiresAtMs: nowMs + DAY, keepUntilMs: nowMs + DAY });
  return held.kind === 'OK';
}

/** 판매를 연 회차 하나와 진짜 저장소를 이은 쓰임새 */
async function openEvent(o: { opened?: boolean; seatCount?: number } = {}) {
  const eventId = randomUUID();
  const nowMs = Date.now();
  const times: ReservedSeatEvent = { eventId, onlineSaleEndsAtMs: nowMs + 2 * DAY, entryOpensAtMs: nowMs + 3 * DAY - 3_600_000, eventStartsAtMs: nowMs + 3 * DAY };
  const seatCount = o.seatCount ?? 100;
  const seats = new RedisSeatStore(redis);
  const rebuild = new DrizzleSeatRebuildSource(database);
  const reservations = new DrizzleReservedSeatStore({ database, clock: systemClock });
  const invitations = new DrizzleInvitationStore({ database, clock: systemClock });
  const tickets = new TicketDouble();
  const parts = createReservedSeats({
    reservations,
    invitations,
    bits: new RedisReservedSeatBits(redis),
    catalog: {
      event: async () => times,
      spots: async (_eventId, ids): Promise<SeatSpot[]> => ids.map((id) => spot(Number(id.slice(-12)))),
      tiers: async () => [{ tierId: 'R', tierName: 'R석', totalSeats: seatCount }],
      sections: async () => [],
      sectionSpots: async () => [],
      restrictedViewSeatIds: async () => new Set<string>(),
      unmarkedViewSeatIds: async () => new Set(),
      takenSeatIds: async () => new Set(),
    },
    owners: { promoterOf: async () => PROMOTER, eventInfo: async () => ({ promoterId: PROMOTER, endsAtMs: times.eventStartsAtMs + 7_200_000 }) },
    tickets,
    signals: new SignalsDouble(),
    clock: systemClock,
    logger: { info: () => undefined, warn: () => undefined, error: () => undefined },
  });
  const open = async () => {
    await rebuild.markOpened(eventId);
    await seats.openSale({ eventId, seatCount, keepUntilMs: times.eventStartsAtMs });
    await parts.sync.holdBeforeSale(eventId);
  };
  if (o.opened !== false) await open();
  const reserve = (numbers: readonly number[]) => parts.reserve.run({ eventId, tenantId: PROMOTER, actor, seatIds: numbers.map((n) => spot(n).seatId), reason: 'GUEST' });
  return {
    eventId,
    nowMs,
    parts,
    reservations,
    invitations,
    tickets,
    rebuild,
    seats,
    seatCount,
    open,
    reserve,
    /** 이기면 참, 좌석이 막혀 지면 거짓. 다른 오류는 던진다 */
    tryReserve: (numbers: readonly number[]): Promise<boolean> =>
      reserve(numbers).then(
        () => true,
        (e: ReservedSeatProblem) => {
          if (e.type === 'seat-not-reservable') return false;
          throw e;
        },
      ),
    release: async (numbers: readonly number[]) => {
      const reservationIds = (await reservations.list(eventId)).filter((r) => numbers.includes(r.spot.index)).map((r) => r.reservationId);
      return parts.manage.release({ eventId, tenantId: PROMOTER, reservationIds, actor });
    },
    reserved: async () => (await reservations.list(eventId)).map((r) => r.spot.index),
    activeRows: async (n: number): Promise<string[]> =>
      (await database.db.execute(sql`select status from seat_sale where event_id = ${eventId}::uuid and seat_id = ${spot(n).seatId}::uuid and status <> 'RETURNED'`)).rows.map((r) => (r as { status: string }).status),
  };
}

describe('유보석 좌석 저장소(Valkey)', () => {
  reservedSeatBitsContract(async () => {
    const e = await openEvent();
    return { bits: new RedisReservedSeatBits(redis), eventId: e.eventId, nowMs: e.nowMs, fanHolds: (index) => fanHolds(e.eventId, index, e.nowMs), isTaken: (index) => bitOf(e.eventId, index), loseRecord: (index) => loseRecord(e.eventId, index) };
  });

  test('RS-T3 ⑪ 판매를 열지 않은 회차는 준비되지 않았다고 답하고, 유보는 온라인 만료 인덱스와 사건 Stream에 들지 않는다', async () => {
    const bits = new RedisReservedSeatBits(redis);
    const unopened = { eventId: randomUUID(), seats: [reservedAt(1)] };
    expect(await bits.hold({ ...unopened, keepUntilMs: Date.now() + DAY })).toEqual({ result: 'NOT_READY' });
    expect(await bits.release(unopened)).toBe('NOT_READY');
    const { eventId, reserve } = await openEvent();
    await reserve([1]);
    for (const key of [seatKeys.expiry(eventId), seatKeys.stream(eventId)]) expect(Number(await redis.command(['EXISTS', key], { key }))).toBe(0);
    expect(await redis.command(['HGET', seatKeys.hold(eventId, 1), 'kind'], { key: seatKeys.hold(eventId, 1) })).toBe('RESERVED');
  });
});

describe('유보석·초대권 저장소(PostgreSQL)', () => {
  reservedSeatStoreContract(async () => ({
    reservations: new DrizzleReservedSeatStore({ database, clock: systemClock }),
    invitations: new DrizzleInvitationStore({ database, clock: systemClock }),
    sellOnline,
    openSale: (eventId) => new DrizzleSeatRebuildSource(database).markOpened(eventId),
    openBoxOffice: async (eventId) => {
      const office = new DrizzleWalkupSaleStore({ database, clock: systemClock });
      await office.setEnabled({ eventId, enabled: true, actor: {}, nowMs: Date.now() });
      await office.open({ eventId, actor: {}, nowMs: Date.now() });
    },
    cancelEvent,
    accesses: async (eventId) =>
      (await inspect.db.execute(sql`select convert_from(payload, 'UTF8')::jsonb as access from outbox where topic = 'audit.data-accessed'`)).rows.map((r) => (r as { access: { eventId: string } }).access).filter((a) => a.eventId === eventId) as never,
  }));

  test('RS-T19 ① 유보 줄은 경로와 상태가 모두 유보이고 계정이 없어야 한다', async () => {
    const insert = (channel: string, status: string, accountId: string | null) =>
      database.db.execute(sql`insert into seat_sale (event_id, seat_id, order_id, account_id, channel, status) values (${randomUUID()}::uuid, ${randomUUID()}::uuid, ${randomUUID()}::uuid, ${accountId}::uuid, ${channel}, ${status})`);
    await expect(insert('RESERVED', 'SOLD', null)).rejects.toThrow();
    await expect(insert('ONLINE', 'RESERVED', randomUUID())).rejects.toThrow();
    await expect(insert('RESERVED', 'RESERVED', randomUUID())).rejects.toThrow();
    await expect(insert('RESERVED', 'RESERVED', null)).resolves.toMatchObject({ rowCount: 1 });
  });

  test('RS-T11 ⑪ 바뀐 기록에 누가 무엇을 했는지 남고, 이름과 번호는 없다', async () => {
    const e = await openEvent();
    const [seat] = await e.reserve([1]);
    const [invitation] = await e.parts.invitations.issue({ eventId: e.eventId, tenantId: PROMOTER, reservationIds: [seat!.reservationId], recipient: { name: '홍길동', phoneLast4: '1234' }, actor });
    await e.parts.tickets.confirmPrint(invitation!.invitationId, { accountId: actor.accountId, deviceId: 'device-1', eventId: e.eventId });
    const log = (await inspect.db.execute(sql`select kind, actor_account_id::text as who, device_id, detail, reservation_ids::text from seat_reservation_event where event_id = ${e.eventId}::uuid order by occurred_at, id`)).rows;
    expect(log.map((r) => [(r as { kind: string }).kind, (r as { who: string | null }).who])).toEqual([['RESERVED', actor.accountId], ['INVITED', actor.accountId], ['TICKET_ISSUED', null], ['PRINTED', actor.accountId]]);
    expect(JSON.stringify(log)).not.toMatch(/홍길동|1234/);
  });
});

/** ops-svc가 확정해 purchase-svc에 온 회차 취소 */
async function cancelEvent(eventId: string): Promise<void> {
  await database.db.execute(sql`
    insert into event_cancellation_request (id, event_id, kind, status, fault, fan_notice_reason, ruled_by, confirmed_by, created_at, updated_at)
    values (${randomUUID()}::uuid, ${eventId}::uuid, 'CANCEL', 'RUNNING', 'ORGANIZER', '사유', 'a', 'b', now(), now())`);
}

describe('유보와 판매가 겹칠 때', () => {
  test('RS-T2 ② 같은 좌석에 유보와 팬 홀드가 함께 오면 언제나 하나만 이긴다', async () => {
    const e = await openEvent();
    const seats = Array.from({ length: 40 }, (_, n) => n);
    const outcomes = await Promise.all(seats.map((n) => Promise.all([e.tryReserve([n]), fanHolds(e.eventId, n, e.nowMs)])));
    expect(outcomes.filter(([reserved, held]) => reserved === held)).toEqual([]);
    expect(await e.reserved()).toEqual(seats.filter((n) => outcomes[n]![0]));
    // 진 유보는 판매 표에 줄을 남기지 않는다
    for (const n of seats) expect(await e.activeRows(n)).toEqual(outcomes[n]![0] ? ['RESERVED'] : []);
  });

  test('RS-T2 ③ 홀드가 끝난 주문의 판매 예약과 유보가 함께 와도 활성 줄은 하나다', async () => {
    const e = await openEvent();
    const seats = Array.from({ length: 40 }, (_, n) => n);
    const outcomes = await Promise.all(seats.map((n) => Promise.all([e.tryReserve([n]), sellOnline(e.eventId, spot(n).seatId)])));
    expect(outcomes.filter(([reserved, sold]) => reserved === sold)).toEqual([]);
    for (const n of seats) {
      const [reserved] = outcomes[n]!;
      expect(await e.activeRows(n)).toEqual([reserved ? 'RESERVED' : 'PENDING']);
      // 유보가 졌으면 좌석 저장소에서 잡았던 것을 놓는다
      expect(await bitOf(e.eventId, n)).toBe(reserved);
    }
  });

  test('RS-T2 ④ 겹치는 좌석을 두 사람이 함께 유보하면 한쪽만 되고, 진 쪽의 나머지 좌석은 빈다', async () => {
    const e = await openEvent();
    for (let n = 0; n < 60; n += 3) {
      const results = await Promise.all([e.tryReserve([n, n + 1]), e.tryReserve([n + 1, n + 2])]);
      // 되돌리는 중인 좌석을 만나면 둘 다 질 수 있다. 둘 다 이기는 일은 없다
      expect(results.filter(Boolean).length).toBeLessThanOrEqual(1);
      expect(await Promise.all([n, n + 1, n + 2].map((i) => bitOf(e.eventId, i)))).toEqual([results[0], results[0] || results[1], results[1]]);
    }
  });

  test('RS-T2 ⑤ 매표소의 판매와 유보가 함께 와도 활성 줄은 하나다', async () => {
    const e = await openEvent();
    const office = new DrizzleWalkupSaleStore({ database, clock: systemClock });
    await office.setEnabled({ eventId: e.eventId, enabled: true, actor: {}, nowMs: e.nowMs });
    await office.open({ eventId: e.eventId, actor: {}, nowMs: e.nowMs });
    const sellAtOffice = async (n: number): Promise<boolean> => {
      const saleId = randomUUID();
      const { gateZone, label, tierName } = spot(n);
      await office.create({ saleId, eventId: e.eventId, sellerAccountId: randomUUID(), deviceId: 'device-1', seats: [{ ...spot(n), gateZone, label, tierName, price: 50_000 }], amount: 50_000, idempotencyKey: saleId, holdExpiresAtMs: e.nowMs + DAY, nowMs: e.nowMs });
      return (await office.startCollecting({ saleId, actor: {}, nowMs: e.nowMs })) === 'STARTED';
    };
    const seats = Array.from({ length: 20 }, (_, n) => n);
    const outcomes = await Promise.all(seats.map((n) => Promise.all([e.tryReserve([n]), sellAtOffice(n)])));
    expect(outcomes.filter(([reserved, sold]) => reserved === sold)).toEqual([]);
    expect([...(await office.blockedSeatIds({ eventId: e.eventId, entryOpensAtMs: e.nowMs + DAY }))].sort()).toEqual(seats.map((n) => spot(n).seatId).sort());
  });

  test('RS-T3 ⑬ 풀기와 초대권 발행이 함께 오면 하나만 되고, 초대권이 나간 좌석은 유보인 채로 남는다', async () => {
    const e = await openEvent();
    const seats = await e.reserve(Array.from({ length: 20 }, (_, n) => n));
    const outcomes = await Promise.all(
      seats.map(({ reservationId }) =>
        Promise.all([
          e.reservations.release({ eventId: e.eventId, reservationIds: [reservationId], actor, nowMs: e.nowMs }),
          e.invitations.create({ eventId: e.eventId, invitations: [{ invitationId: randomUUID(), reservationId }], recipient: { name: '홍길동' }, limit: 100, personalDataUntilMs: e.nowMs, actor, nowMs: e.nowMs }),
        ]),
      ),
    );
    for (const [released, invited] of outcomes) expect([typeof released === 'string', typeof invited === 'string'].filter(Boolean)).toHaveLength(1);
    expect(await e.invitations.activeCount(e.eventId)).toBe((await e.reserved()).length);
  });

  test('RS-T10 ⑫ 상한까지 함께 발행해도 넘지 않는다', async () => {
    const e = await openEvent();
    const seats = await e.reserve(Array.from({ length: 12 }, (_, n) => n));
    const results = await Promise.all(seats.map(({ reservationId }) => e.invitations.create({ eventId: e.eventId, invitations: [{ invitationId: randomUUID(), reservationId }], recipient: { name: '홍길동' }, limit: 5, personalDataUntilMs: e.nowMs, actor, nowMs: e.nowMs })));
    expect(results.filter((r) => r === 'LIMIT')).toHaveLength(7);
    expect(await e.invitations.activeCount(e.eventId)).toBe(5);
  });

  test('RS-T6 ⑫ 파드 둘이 함께 정한 시각에 풀어도 한 번만 풀리고, 푼 좌석은 팬이 잡는다', async () => {
    const e = await openEvent();
    const atMs = Date.now() + 60_000;
    const seats = await e.reserve(Array.from({ length: 30 }, (_, n) => n));
    await e.reservations.reschedule({ eventId: e.eventId, reservationIds: seats.map((s) => s.reservationId), releaseAtMs: atMs, actor, nowMs: e.nowMs });
    const counts = await Promise.all([1, 2].map(() => e.parts.releaseScheduled.run({ eventId: e.eventId, atMs })));
    expect(counts[0]! + counts[1]!).toBe(30);
    expect(await e.reserved()).toEqual([]);
    expect(await Promise.all([0, 29].map((n) => fanHolds(e.eventId, n, e.nowMs)))).toEqual([true, true]);
  });
});

describe('판매 열기, 다시 만들기, 매진', () => {
  test('RS-T5 ⑩ 판매를 열기 전에 유보한 좌석은 여는 순간 잡혀 있다', async () => {
    const e = await openEvent({ opened: false });
    await e.reserve([3, 5]);
    await e.open();
    expect(await Promise.all([3, 4, 5].map((n) => bitOf(e.eventId, n)))).toEqual([true, false, true]);
    expect(await fanHolds(e.eventId, 3, e.nowMs)).toBe(false);
  });

  test('RS-T5 ⑪ 좌석 저장소를 잃고 다시 만들면 유보석이 되살아나고, 계정이 없는 보유 수를 만들지 않으며, 그 뒤에도 풀 수 있다', async () => {
    const e = await openEvent();
    await e.reserve([1, 2]);
    const held = Array.from({ length: e.seatCount }, (_, n) => seatKeys.hold(e.eventId, n));
    for (const key of [seatKeys.bitmap(e.eventId), seatKeys.epoch(e.eventId), ...held]) await redis.command(['DEL', key], { key });
    const seatMap = { config: async () => ({ eventId: e.eventId, layoutVersion: '1', seatCount: e.seatCount, perAccountLimit: 4, saleEndsAtMs: e.nowMs + DAY }), resolve: async (_: string, ids: readonly string[]) => ids.map((id) => seatOf(Number(id.slice(-12)))) };
    expect(await new SeatRebuilder({ source: e.rebuild, target: e.seats, seatMap, holder: 'pod-1' }).rebuild(e.eventId, { keepUntilMs: e.nowMs + 2 * DAY })).toMatchObject({ result: 'REBUILT', sold: 2, held: 0, skipped: 0 });
    expect(await Promise.all([1, 2, 3].map((n) => bitOf(e.eventId, n)))).toEqual([true, true, false]);
    const quota = seatKeys.quota(e.eventId, 'none');
    expect(Number(await redis.command(['EXISTS', quota], { key: quota }))).toBe(0);
    await e.release([1]);
    expect(await Promise.all([1, 2].map((n) => bitOf(e.eventId, n)))).toEqual([false, true]);
    expect(await fanHolds(e.eventId, 1, e.nowMs)).toBe(true);
  });

  test('RS-T3 ⑮ 연기된 회차의 원래 시작 시각이 지나 좌석 기록이 사라져도, 푼 좌석은 팬이 잡고 팔린 좌석은 그대로다', async () => {
    const e = await openEvent();
    await e.reserve([1]);
    expect(await fanHolds(e.eventId, 2, e.nowMs)).toBe(true);
    expect(await sellOnline(e.eventId, spot(2).seatId)).toBe(true);
    for (const n of [1, 2]) await loseRecord(e.eventId, n);
    await e.release([1]);
    expect(await Promise.all([1, 2].map((n) => bitOf(e.eventId, n)))).toEqual([false, true]);
    expect(await fanHolds(e.eventId, 1, e.nowMs)).toBe(true);
  });

  test('RS-T20 ② 팔린 좌석은 결제가 끝난 줄만 센다. 결제 중인 줄과 유보 줄은 넣지 않는다', async () => {
    const e = await openEvent();
    await e.reserve([1]);
    for (const n of [2, 3]) await sellOnline(e.eventId, spot(n).seatId);
    await inspect.db.execute(sql`update seat_sale set status = 'SOLD' where event_id = ${e.eventId}::uuid and seat_id = ${spot(2).seatId}::uuid`);
    expect(await e.reservations.seatCounts([e.eventId])).toEqual([{ eventId: e.eventId, soldSeats: 1, reserved: [{ sectionId: 'S1', tierId: 'R', seats: 1 }] }]);
  });

  test('RS-T22 ② 유보석이 바뀐 기록에서 등급마다의 늘고 준 수를 읽는다. 막혀서 되돌린 유보는 넣지 않는다', async () => {
    const e = await openEvent();
    const seats = await e.reserve([1, 2, 3]);
    await sellOnline(e.eventId, spot(4).seatId);
    await expect(e.reserve([4, 5])).rejects.toMatchObject({ type: 'seat-not-reservable' });
    await e.parts.manage.release({ eventId: e.eventId, tenantId: PROMOTER, reservationIds: seats.slice(0, 2).map((s) => s.reservationId), actor });
    const never = randomUUID();
    const [changed, none] = await e.reservations.seatChanges([e.eventId, never]);
    expect(changed).toMatchObject({ eventId: e.eventId, revision: 2, changes: [{ tierId: 'R', change: 3 }, { tierId: 'R', change: -2 }] });
    expect(changed!.changes[1]!.atMs).toBeGreaterThanOrEqual(changed!.changes[0]!.atMs);
    expect(none).toEqual({ eventId: never, revision: 0, changes: [] });
  });

  test('RS-T9 ① 매진 판정의 활성 줄 수에 유보석이 들고, 풀면 빠진다', async () => {
    const e = await openEvent({ seatCount: 2 });
    const sales = new DrizzleEventSale({ database, clock: systemClock });
    await e.reserve([0]);
    await sellOnline(e.eventId, spot(1).seatId);
    expect(await sales.activeSaleCount(e.eventId)).toBe(2);
    await e.release([0]);
    expect(await sales.activeSaleCount(e.eventId)).toBe(1);
  });

  test('RS-T17 ① 전산망 하루 표 수에 초대권의 발행과 거둠이 유료 표와 따로 든다. 표가 나오기 전의 초대권은 세지 않는다', async () => {
    const e = await openEvent();
    const issuedAt = Date.parse('2026-12-31T09:00:00.000Z');
    const seats = await e.reserve([1, 2, 3]);
    const created = await e.invitations.create({ eventId: e.eventId, invitations: seats.map((s) => ({ invitationId: randomUUID(), reservationId: s.reservationId })), recipient: { name: '홍길동' }, limit: 10, personalDataUntilMs: issuedAt, actor, nowMs: issuedAt });
    if (typeof created === 'string') throw new Error(created);
    for (const i of created.slice(0, 2)) await e.invitations.saveTicket({ invitationId: i.invitationId, generation: 1, ticketId: randomUUID(), nowMs: issuedAt });
    await e.invitations.end({ invitationId: created[0]!.invitationId, generation: 1, status: 'RECLAIMED', actor, nowMs: issuedAt + DAY });
    const stats = new DrizzleTicketStats({ database });
    expect((await stats.invitations('2026-12-31')).get(e.eventId)).toEqual({ issued: 2, ended: 0 });
    expect((await stats.invitations('2027-01-01')).get(e.eventId)).toEqual({ issued: 0, ended: 1 });
    expect((await stats.sold('2026-12-31')).get(e.eventId)).toBeUndefined();
  });
});
