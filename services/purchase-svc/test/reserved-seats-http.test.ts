// 유보석·초대권 HTTP 경로의 권한과 응답(ADR-0710~0712, docs/security/asvs/reserved-seats.md, docs/features/reserved-seats.md §8). 역할 가드와 기기 증명은 진짜를 지난다.
import 'reflect-metadata';
import { Writable } from 'node:stream';
import { createService, MemoryDpopReplayStore } from '@peaket/platform';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryPurchaseSessions } from '../src/modules/inventory/index.js';
import { EVENT, PROMOTER } from './box-office-world.js';
import { ADMIN, ON_SALE, reservedSeatsWorld, spot } from './reserved-seats-world.js';
import { Admins, Devices, scannerCaller, Sessions, type Staff } from './scanner-http.js';

const BASE = `/v1/partner/events/${EVENT}`;
const OTHER_EVENT = '0194f065-0000-7000-8000-0000000fffff';
const SCANNER = '/v1/scanner/invitations';
const lead: Staff = { accountId: '0194f065-0000-7000-8000-00000000b001', role: 'gate_lead' };
const seller: Staff = { accountId: '0194f065-0000-7000-8000-00000000b002', role: 'box_office' };
const checker: Staff = { accountId: '0194f065-0000-7000-8000-00000000b003', role: 'gate_staff' };

async function stage() {
  const world = reservedSeatsWorld();
  const [sessions, devices, admins, purchaseSessions] = [new Sessions(), new Devices(), new Admins(), new MemoryPurchaseSessions()];
  const logs: string[] = [];
  const svc = await createService({
    name: 'purchase-svc',
    module: AppModule.register({ memory: true, sessions: purchaseSessions, reservedSeats: world.parts }),
    purchaseSessions,
    env: { PEAKET_ENV: 'ci' },
    clock: world.clock,
    logDestination: new Writable({ write: (chunk, _e, cb) => (logs.push(String(chunk)), cb()) }),
    adminAuthz: admins,
    scanner: { devices, sessions, replay: new MemoryDpopReplayStore(world.clock) },
  });
  /** 역할 판정은 5초 캐시라 역할마다 세션을 나눈다 */
  const partner = async (method: 'GET' | 'POST' | 'PUT', path: string, body?: object, url = BASE) => {
    const r = await svc.http.inject({
      method,
      url: `${url}${path}`,
      headers: { 'x-user-id': ADMIN.accountId, 'x-session-id': JSON.stringify(admins.answer), 'x-user-aud': 'partner', 'x-forwarded-for': '203.0.113.7', ...(body ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { payload: JSON.stringify(body) } : {}),
    });
    return { status: r.statusCode, body: JSON.parse(r.payload) as { type?: string; detail?: string; items: Record<string, unknown>[] } & Record<string, unknown>, cache: r.headers['cache-control'] };
  };
  const reserve = (numbers: readonly number[], over: object = {}) => partner('POST', '/reserved-seats', { seatIds: numbers.map((n) => spot(n).seatId), reason: 'GUEST', ...over });
  const invite = async (n: number, over: object = {}) => {
    const { items } = (await reserve([n])).body;
    return partner('POST', '/invitations', { reservationIds: [items[0]!.reservationId], recipientName: '홍길동', recipientPhoneLast4: '1234', ...over });
  };
  return { svc, world, admins, sessions, logs, partner, reserve, invite, scan: scannerCaller({ svc, sessions, clock: world.clock }), close: () => svc.close() };
}

let s: Awaited<ReturnType<typeof stage>>;
// 첫 조립은 계약 스키마를 모두 읽어 느리다
beforeEach(async () => {
  s = await stage();
}, 30_000);
afterEach(() => s.close());

const typeOf = (r: { body: { type?: unknown } }): string => String(r.body.type).replace('https://peaket.example/problems/', '');

describe('파트너 경로', () => {
  test('RS-T1 ⑬ 유보하면 비율과 목록이 바뀌고, 막힌 좌석은 이름을 알리며 모두 그만둔다', async () => {
    s.world.fanHolds(3);
    expect(await s.reserve([1, 2], { reason: 'PROMOTER', note: '협찬사', releaseAt: '2099-01-01T00:00:00Z' })).toMatchObject({ status: 422, body: { status: 422 } });
    const made = await s.reserve([1, 2], { reason: 'PROMOTER', note: ' 협찬사 ' });
    expect(made).toMatchObject({ status: 201, body: { items: [{ seatId: spot(1).seatId, reason: 'PROMOTER', note: '협찬사', invited: false }, { seatId: spot(2).seatId }] } });
    const blocked = await s.reserve([3, 4]);
    expect([blocked.status, typeOf(blocked), blocked.body.detail]).toEqual([409, 'seat-not-reservable', 'R구역 1열 3번']);
    const board = await s.partner('GET', '/reserved-seats');
    expect(board).toMatchObject({ status: 200, cache: 'no-store', body: { items: [{}, {}], tiers: [{ totalSeats: 100, reservedSeats: 2, salePercent: 98, belowGuide: false }], invitationCount: 0, invitationLimit: 10 } });
    const { items } = (await s.partner('GET', '/reservable-seats?sectionId=S1')).body;
    expect([1, 3, 4].map((n) => items[n]!.state)).toEqual(['RESERVED', 'TAKEN', 'FREE']);
  });

  test('RS-T21 ⑥ 유보석 보기가 좌석맵에 시야 제한을 적었는지 알려 주고, 적지 않은 좌석의 풀기는 이름과 함께 409다', async () => {
    s.world.catalog.restrictedView.add(1);
    const { items } = (await s.reserve([1, 2], { reason: 'OBSTRUCTED_VIEW' })).body;
    expect((await s.partner('GET', '/reserved-seats')).body.items.map((i) => i.restrictedView)).toEqual([true, false]);
    const refused = await s.partner('POST', '/reserved-seat-releases', { reservationIds: items.map((i) => i.reservationId) });
    expect([refused.status, typeOf(refused), refused.body.detail]).toEqual([409, 'restricted-view-not-marked', 'R구역 1열 2번']);
  });

  test('RS-T18 ① [ASVS v5.0.0-8.2.1] 실무자는 유보석을 보기만 하고, 유보·풀기·시각 바꾸기·초대권은 모두 403이다', async () => {
    const reservationId = (await s.reserve([1])).body.items[0]!.reservationId;
    s.admins.answer = { valid: true, role: 'partner_member', tenantId: PROMOTER };
    expect((await s.partner('GET', '/reserved-seats')).status).toBe(200);
    const refused = await Promise.all([
      s.reserve([2]),
      s.partner('POST', '/reserved-seat-releases', { reservationIds: [reservationId] }),
      s.partner('PUT', '/reserved-seat-schedule', { reservationIds: [reservationId], releaseAt: null }),
      s.partner('GET', '/invitations'),
      s.partner('POST', '/invitations', { reservationIds: [reservationId], recipientName: '홍길동' }),
      s.partner('POST', '/invitation-cancellations', { invitationId: reservationId }),
    ]);
    expect(refused.map((r) => r.status)).toEqual([403, 403, 403, 403, 403, 403]);
    expect(await s.world.reservedNumbers()).toEqual([1]);
  });

  test('RS-T18 ② [ASVS v5.0.0-8.2.2] 다른 파트너의 회차와 없는 회차는 같은 404이고, 아무것도 바뀌지 않는다', async () => {
    const reservationId = (await s.reserve([1])).body.items[0]!.reservationId;
    s.admins.answer = { valid: true, role: 'partner_admin', tenantId: '0194f065-0000-7000-8000-0000000000ff' };
    const theirs = await Promise.all([
      s.partner('GET', '/reserved-seats'),
      s.partner('GET', '/reservable-seats?sectionId=S1'),
      s.reserve([2]),
      s.partner('POST', '/reserved-seat-releases', { reservationIds: [reservationId] }),
      s.partner('GET', '/invitations'),
      s.partner('GET', '/reserved-seats', undefined, `/v1/partner/events/${OTHER_EVENT}`),
    ]);
    expect(theirs.map((r) => [r.status, typeOf(r)])).toEqual(theirs.map(() => [404, 'not-found']));
    expect(await s.world.reservedNumbers()).toEqual([1]);
  });

  test('RS-T18 ③ [ASVS v5.0.0-2.2.1] 정한 꼴이 아닌 요청은 400이다: 200석 넘음, 같은 좌석 둘, 모르는 사유, 줄바꿈이 든 이름과 메모, 숫자가 아닌 번호', async () => {
    const bad = await Promise.all([
      s.partner('POST', '/reserved-seats', { seatIds: Array.from({ length: 201 }, (_, n) => spot(n).seatId), reason: 'GUEST' }),
      s.reserve([1, 1]),
      s.reserve([1], { reason: 'VIP' }),
      s.reserve([1], { note: '한 줄\n두 줄' }),
      s.reserve([1], { owner: 'someone' }),
      s.partner('POST', '/invitations', { reservationIds: [spot(1).seatId], recipientName: '홍\t길동' }),
      s.partner('POST', '/invitations', { reservationIds: [spot(1).seatId], recipientName: '홍길동', recipientPhoneLast4: '12a4' }),
    ]);
    expect(bad.map((r) => r.status)).toEqual(bad.map(() => 400));
    expect(await s.world.reservedNumbers()).toEqual([]);
  });

  test('RS-T10 ⑫ 발행한 초대권은 관리자에게 이름까지 보이고, 볼 때마다 접속기록이 남으며, 로그에는 이름과 번호가 없다', async () => {
    const issued = await s.invite(1);
    expect(issued).toMatchObject({ status: 201, body: { items: [{ status: 'ISSUED', recipientName: '홍길동', recipientPhoneLast4: '1234', seatLabel: 'R구역 1열 1번' }] } });
    const listed = await s.partner('GET', '/invitations');
    expect(listed).toMatchObject({ status: 200, cache: 'no-store', body: { items: [{ recipientName: '홍길동' }] } });
    expect(s.world.tables.accesses).toHaveLength(1);
    expect(s.world.tables.accesses[0]).toMatchObject({ actorAccountId: ADMIN.accountId, sourceIp: '203.0.113.7', targetCount: 1 });
    expect(s.logs.join('')).not.toMatch(/홍길동|1234/);
    const invited = await s.partner('POST', '/reserved-seat-releases', { reservationIds: [issued.body.items[0]!.reservationId] });
    expect([invited.status, typeOf(invited)]).toEqual([409, 'reserved-seat-invited']);
    expect(await s.partner('POST', '/invitation-cancellations', { invitationId: issued.body.items[0]!.invitationId })).toMatchObject({ status: 200, body: { status: 'RECLAIMED' } });
  });
});

describe('스캐너 경로', () => {
  test('RS-T11 ⑯ [ASVS v5.0.0-8.2.1] 매표 담당은 가린 이름으로 찾아 뽑고 확인한다. 확인한 표는 현장 책임자만 다시 뽑고, 검표 담당은 아무것도 못 한다', async () => {
    const { invitationId } = (await s.invite(1)).body.items[0]!;
    const one = `${SCANNER}/${String(invitationId)}`;
    const list = await s.scan(seller, 'GET', SCANNER);
    expect(list).toMatchObject({ status: 200, headers: { 'cache-control': 'no-store' }, body: { items: [{ invitationId, recipientMasked: '홍*동', recipientPhoneLast4: '1234', ready: true }] } });
    expect(JSON.stringify(list.body)).not.toContain('홍길동');
    expect((await s.scan(seller, 'GET', `${one}/tickets`)).body).toMatchObject({ items: [{ seatLabel: 'R구역 1열 1번', price: 0, gateZone: '서문' }] });
    expect((await s.scan(seller, 'PUT', `${one}/print-confirmation`)).body).toMatchObject({ printedAt: expect.any(String) as string });

    const again = await s.scan(seller, 'GET', `${one}/tickets`);
    expect([again.status, typeOf(again)]).toEqual([409, 'invitation-state-conflict']);
    expect((await s.scan(seller, 'POST', `${one}/ticket-reissues`, { reason: 'LOST' })).status).toBe(403);
    expect((await s.scan(lead, 'POST', `${one}/ticket-reissues`, { reason: 'LOST' })).status).toBe(200);
    expect(s.world.tickets.voided).toEqual(new Set([`${String(invitationId)}/1`]));

    const byChecker = [await s.scan(checker, 'GET', SCANNER), await s.scan(checker, 'GET', `${one}/tickets`), await s.scan(checker, 'PUT', `${one}/print-confirmation`)];
    expect(byChecker.map((r) => r.status)).toEqual([403, 403, 403]);
  });

  test('RS-T18 ④ [ASVS v5.0.0-8.2.2] 다른 회차에서 근무하는 스태프에게는 이 회차의 초대권이 없다', async () => {
    const { invitationId } = (await s.invite(1)).body.items[0]!;
    s.sessions.eventId = OTHER_EVENT;
    expect((await s.scan(seller, 'GET', SCANNER)).body).toEqual({ items: [] });
    const print = await s.scan(seller, 'GET', `${SCANNER}/${String(invitationId)}/tickets`);
    expect([print.status, typeOf(print)]).toEqual([404, 'not-found']);
  });
});

describe('내부 경로', () => {
  const usage = async (eventIds: string) => {
    const r = await s.svc.http.inject({ method: 'GET', url: `/internal/v1/seat-usage?eventIds=${eventIds}` });
    return { status: r.statusCode, body: JSON.parse(r.payload) as unknown };
  };

  test('RS-T20 ③ 회차마다 파는 좌석, 팔린 좌석, 구역·등급별 유보석을 준다. 좌석맵이 없는 회차는 뺀다', async () => {
    await s.reserve([1, 2]);
    s.world.tables.paid.add(`${EVENT}/${spot(5).seatId}`);
    expect(await usage(`${EVENT},${OTHER_EVENT}`)).toEqual({ status: 200, body: { items: [{ eventId: EVENT, totalSeats: 100, soldSeats: 1, reserved: [{ sectionId: 'S1', tierId: 'R', seats: 2 }] }] } });
  });

  test('RS-T22 ① 회차마다 등급의 유보석이 늘고 준 때를 차례로 준다. 유보한 적이 없는 회차도 판 0으로 준다', async () => {
    const seats = await s.world.reserve([1, 2, 3]);
    s.world.clock.advance(60_000);
    await s.world.release(seats.slice(0, 2));
    const r = await s.svc.http.inject({ method: 'GET', url: `/internal/v1/seat-usage/reserved-changes?eventIds=${EVENT},${OTHER_EVENT}` });
    const at = (ms: number) => new Date(ON_SALE + ms).toISOString();
    expect([r.statusCode, JSON.parse(r.payload)]).toEqual([200, { items: [
      { eventId: EVENT, revision: 2, changes: [{ tierId: 'R', at: at(0), change: 3 }, { tierId: 'R', at: at(60_000), change: -2 }] },
      { eventId: OTHER_EVENT, revision: 0, changes: [] },
    ] }]);
  });

  test('RS-T20 ④ 회차 번호가 아니거나 50개를 넘으면 400이다', async () => {
    expect((await usage('nope')).status).toBe(400);
    expect((await usage(Array.from({ length: 51 }, () => EVENT).join(','))).status).toBe(400);
  });
});
