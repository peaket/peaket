// 홀드 다시 읽기·해제·연장·좌석 바꾸기·세션 끝 닫기 쓰임새(ManageHolds)의 단위 시험(docs/features/seat-hold.md §3 '구매 세션의 홀드 좌석 목록과 첫 홀드 표시'·'홀드 좌석 변경',
// §5 '해제·연장·다시 읽기와 결제 정지 멈춤의 첫 구현', ADR-0512, S-T29·S-T33·S-T6·S-T23, BUILD_ORDER HOT-070·HOT-358 리뷰 V1, 계획 FIX-hold-list-atomic-2026-12-22 HL-03·HL-04·HL-10·HL-11의 단위 몫).
// 좌석 Redis Lua의 판정은 test-int/hold-lifecycle*.int.test.ts·hold-list.int.test.ts가 본다. 여기서는 Lua 밖에서 쓰임새가 정하는 것을 본다: 세션 소유·입장 토큰 계정 대조,
// 목록을 읽는 자리, 결과 → 오류 코드, 목록이 그사이 바뀌었을 때(LIST_CHANGED) 다시 셈하기, 응답 칸, 해제·닫기 뒤 처리.
// 구매 세션 저장소는 진짜 메모리 구현을 감시해 쓰고, 홀드 수명 포트만 대역(fake-hold-lifecycle.ts)이다. 시각은 주입한 가짜 시계다.
import type { SalePolicyRule } from '@peaket/validation/sale-policy';
import { Deadline, type FakeClock, fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import {
  HoldError,
  type HoldExtendResult,
  type HoldGraceResult,
  type HoldReadResult,
  type HoldReleaseReason,
  type HoldReleaseResult,
  ManageHolds,
  type MemorySeatDef,
  MemoryPurchaseSessionStore,
  MemorySeatMap,
  SaleConfigUnavailable,
  SeatStoreUnavailable,
} from '../src/modules/inventory/index.js';
import { claimsOf, ISS, newKey, signAdmission } from './admission-fixtures.js';
import { FakeHoldLifecycle, type LifecycleAnswers, type LifecycleOp, listOf } from './fake-hold-lifecycle.js';
import { logSink } from './log-sink.js';
import { openInput } from './purchase-session-cases.js';
import { watched } from './watched-store.js';

const NOW = Date.parse('2026-11-10T03:00:00.000Z');
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const EVENT = 'ev-manage-1';
const ME = 'acct-me';
const OTHER = 'acct-other';
const JTI = 'ps-1';
const HOLD = 'hold-1';
const R_PRICE = 150_000;
const S_PRICE = 90_000;
const SALE_ENDS = NOW + 3 * DAY;
/** 세션의 최대 체류(입장 토큰 exp). 세션 TTL 25분보다 늦다 */
const MAX_STAY = NOW + 45 * MIN;
const key = newKey('k1');
const keys = new Map([['k1', key.pub]]);

const seat = (seatId: string, index: number, sectionIndex: number, seatOffset: number, tierId: string): MemorySeatDef => ({ seatId, index, sectionId: seatId[0]!, sectionIndex, seatOffset, tierId, label: `${seatId[0]!}구역 ${seatOffset + 1}번` });
/** 등급 R의 A01·A02, 등급 S의 B01·B02 */
const SEATS = [seat('A01', 0, 0, 0, 'R'), seat('A02', 1, 0, 1, 'R'), seat('B01', 2, 1, 0, 'S'), seat('B02', 3, 1, 1, 'S')];
const refOf = (seatId: string) => SEATS.find((s) => s.seatId === seatId)!;

/** 판매 설정을 읽다 실패하게 할 수 있는 좌석맵 판. 읽지 못하면 진짜(LayoutSeatMap)도 config가 SaleConfigUnavailable을 던진다 */
class FailingSeatMap extends MemorySeatMap {
  failure: Error | undefined;
  override async config(eventId: string) {
    if (this.failure) throw this.failure;
    return super.config(eventId);
  }
}

interface WorldOptions {
  prior?: ConstructorParameters<typeof ManageHolds>[0]['prior'];
  /** 홀드 수명 연산의 답(정하지 않은 것은 아래 기본 답) */
  answers?: Partial<LifecycleAnswers>;
  /** 구매 세션을 연 계정(기본 나). null이면 세션을 열지 않는다 */
  owner?: string | null;
  limit?: number;
  saleEndsAtMs?: number;
  salePolicy?: readonly SalePolicyRule[];
  seatAssignment?: 'PICK' | 'AUTO';
  /** 홀드 수명 연산이 답하기 바로 전에 부른다(그사이 시간이 흐르게 할 때) */
  onCall?: (op: LifecycleOp, clock: FakeClock) => void;
  /** 구매 세션 저장소의 메서드를 부르기 바로 전에 부른다(그사이 다른 요청이 끼어들게 할 때). store는 감시하지 않는 저장소다 */
  onSession?: (method: string, store: MemoryPurchaseSessionStore) => void;
}

async function world(o: WorldOptions = {}) {
  const clock = fakeClock({ now: NOW });
  const seatMap = new FailingSeatMap();
  seatMap.put(
    {
      eventId: EVENT,
      layoutVersion: 'v1',
      seatCount: SEATS.length,
      perAccountLimit: o.limit ?? 4,
      saleEndsAtMs: o.saleEndsAtMs ?? SALE_ENDS,
      tierPrices: { R: R_PRICE, S: S_PRICE },
      tierNames: { R: 'R석', S: 'S석' },
      ...(o.salePolicy ? { salePolicy: o.salePolicy } : {}),
      ...(o.seatAssignment ? { seatAssignment: o.seatAssignment } : {}),
    },
    SEATS,
  );
  const store = new MemoryPurchaseSessionStore(clock);
  if (o.owner !== null) expect((await store.open(openInput(clock, JTI, { accountId: o.owner ?? ME, eventId: EVENT, expiresAtMs: MAX_STAY }))).kind).toBe('CREATED');
  /** 구매 세션 저장소가 불린 메서드(차례대로) */
  const sessionCalls: string[] = [];
  /** 홀드 수명 연산과 구매 세션 저장소 호출을 한 줄에 부른 차례대로(저장소 것은 앞에 '세션.'이 붙는다) */
  const timeline: string[] = [];
  const lifecycle = new FakeHoldLifecycle(
    {
      heldSeats: [listOf('A01', 'B01')],
      read: [{ kind: 'OK', expiresAtMs: NOW + 7 * MIN, extended: false, fencingToken: 7, frozen: false }],
      release: [{ kind: 'OK', released: 2 }],
      extend: [{ kind: 'OK', expiresAtMs: NOW + 10 * MIN, fencingToken: 7 }],
      grace: [{ kind: 'OK', expiresAtMs: NOW + 13 * MIN, fencingToken: 7 }],
      amend: [{ kind: 'OK', expiresAtMs: NOW + 7 * MIN, fencingToken: 9 }],
      markOrdered: [{ kind: 'OK', added: 1 }],
      ...o.answers,
    },
    (op) => {
      timeline.push(op);
      o.onCall?.(op, clock);
    },
  );
  /** 주문 만료 고리(onReleased)가 받은 것 */
  const released: { eventId: string; holdIds: string[] }[] = [];
  /** 지표 seat_hold_released_total{reason}에 더한 좌석 수 */
  const counted: [HoldReleaseReason, number][] = [];
  const log = logSink(clock);
  const uc = new ManageHolds({
    lifecycle,
    seatMap,
    sessions: watched(store, sessionCalls, (method) => {
      timeline.push(`세션.${method}`);
      o.onSession?.(method, store);
    }),
    keys,
    issuer: ISS,
    clock,
    onReleased: (e) => void released.push({ eventId: e.eventId, holdIds: [...e.holdIds] }),
    signals: { holdReleased: (reason, seats) => void counted.push([reason, seats]) },
    logger: log.logger,
    ...(o.prior ? { prior: o.prior } : {}),
  });
  /** 부른 차례. 다시 부를 때 세션 상태까지 다시 읽는지는 정본이 정하지 않아 세션 읽기는 뺀다 */
  const order = () => timeline.filter((x) => x !== '세션.read');
  return { clock, seatMap, store, sessionCalls, order, lifecycle, released, counted, log, uc };
}
type World = Awaited<ReturnType<typeof world>>;

const tokenFor = (accountId: string) => signAdmission(key, claimsOf({ nowMs: NOW, jti: JTI, accountId, eventId: EVENT }));
const code = async (p: Promise<unknown>) => p.then(() => 'OK', (e: unknown) => (e instanceof HoldError ? e.code : `던짐: ${String(e)}`));
const action = { accountId: ME, purchaseSessionId: JTI, holdId: HOLD };
const get = { token: tokenFor(ME), accountId: ME, holdId: HOLD };

interface ListedAction {
  name: string;
  /** 그때 부르는 홀드 수명 연산 */
  op: 'read' | 'extend' | 'grace' | 'amend' | 'release';
  /** 부르기 전에 세션을 이 상태로 만든다 */
  prepare?: (w: World) => Promise<unknown>;
  run: (w: World, o?: { deadline?: Deadline }) => Promise<unknown>;
}
const READ: ListedAction = { name: '다시 읽기', op: 'read', run: (w, o) => w.uc.read({ ...get, ...o }) };
const EXTEND: ListedAction = { name: '연장', op: 'extend', run: (w, o) => w.uc.extend({ ...action, ...o }) };
const GRACE: ListedAction = { name: '결제 화면 진입', op: 'grace', run: (w, o) => w.uc.checkoutGrace({ ...action, ...o }) };
/** 진입 3분은 세션당 한 번이라, 이미 쓴 세션이면 홀드를 다시 읽어 답한다 */
const GRACE_USED: ListedAction = { ...GRACE, name: '3분을 이미 쓴 세션의 결제 화면 진입', op: 'read', prepare: (w) => w.store.extendSession(JTI, 'checkout') };
const AMEND: ListedAction = { name: '바꾸기', op: 'amend', run: (w, o) => w.uc.amend({ ...action, change: { add: ['A02'] }, lists: [], ...o }) };
const RELEASE: ListedAction = { name: '해제', op: 'release', run: (w, o) => w.uc.release({ ...action, ...o }) };
/** 목록에서 읽은 좌석으로 Lua를 부르는 동작 전부(seat-hold §3 '본 목록과 같을 때만') */
const LISTED = [READ, EXTEND, GRACE, GRACE_USED, AMEND, RELEASE];

describe('소유 확인 S-T29', () => {
  test('S-T29 구매 세션이 다른 계정의 것이면 해제·연장·바꾸기 모두 SESSION_NOT_FOUND이고 목록도 Lua도 보지 않는다 [ASVS v5.0.0-8.2.2]', async () => {
    const w = await world({ owner: OTHER });
    expect(await code(w.uc.release(action))).toBe('SESSION_NOT_FOUND');
    expect(await code(w.uc.extend(action))).toBe('SESSION_NOT_FOUND');
    expect(await code(w.uc.amend({ ...action, change: { add: ['A02'] }, lists: [] }))).toBe('SESSION_NOT_FOUND');
    expect(w.lifecycle.calls).toEqual([]);
  });
  test.each(LISTED)('S-T29 ② $name: 구매 세션의 목록에 없는 holdId는 HOLD_NOT_FOUND이고 Lua를 부르지 않는다. 세션당 한 번뿐인 시한 늘리기도 쓰지 않는다', async (a) => {
    const w = await world({ answers: { heldSeats: [{ kind: 'NOT_FOUND' }] } });
    await a.prepare?.(w);
    expect(await code(a.run(w))).toBe('HOLD_NOT_FOUND');
    expect(w.order()).toEqual(['heldSeats']);
  });
  test('S-T29 다시 읽기: 입장 토큰의 계정이 요청 계정과 다르면 ADMISSION_INVALID이고 세션·목록·Lua를 보지 않는다', async () => {
    const w = await world({ owner: OTHER });
    expect(await code(w.uc.read({ ...get, token: tokenFor(OTHER) }))).toBe('ADMISSION_INVALID');
    expect(w.sessionCalls).toEqual([]);
    expect(w.lifecycle.calls).toEqual([]);
  });
  test('S-T29 다시 읽기: 토큰은 내 것이어도 세션이 다른 계정의 것이면 SESSION_NOT_FOUND다', async () => {
    const w = await world({ owner: OTHER });
    expect(await code(w.uc.read(get))).toBe('SESSION_NOT_FOUND');
    expect(w.lifecycle.calls).toEqual([]);
  });
  test.each(LISTED)('S-T29 FR-010 HL-10 ① $name: Lua에는 계정·구매 세션·holdId와 목록에 적힌 좌석만, 적힌 차례 그대로 넘긴다(Lua가 그 글로 지금 목록과 견준다. 자동 배정의 목록은 좌석 ID 차례가 아니다)', async (a) => {
    const w = await world({ answers: { heldSeats: [listOf('B01', 'A01')] } });
    await a.prepare?.(w);
    await a.run(w);
    expect(w.lifecycle.targets(a.op)).toEqual([{ eventId: EVENT, accountId: ME, purchaseSessionId: JTI, holdId: HOLD, seats: [refOf('B01'), refOf('A01')] }]);
  });
  test('FR-010 HL-10 ② 다시 읽기·해제·연장·결제 진입·바꾸기 모두 목록을 그 세션의 회차에서 읽고(회차 ID·구매 세션 ID·holdId), 구매 세션 저장소에서는 세션 읽기와 시한 늘리기만 부른다', async () => {
    const w = await world();
    await w.uc.read(get);
    await w.uc.release(action);
    await w.uc.amend({ ...action, change: { add: ['A02'] }, lists: [] });
    await w.uc.checkoutGrace(action);
    await w.uc.extend(action);
    expect(w.lifecycle.args('heldSeats')).toEqual(Array.from({ length: 5 }, () => [EVENT, JTI, HOLD, undefined]));
    expect(w.lifecycle.ops().filter((op) => op !== 'heldSeats')).toEqual(['read', 'release', 'amend', 'grace', 'extend']);
    expect(w.sessionCalls).toEqual(['read', 'read', 'read', 'read', 'extendSession', 'read', 'extendSession']);
  });
});

describe('Lua 결과 → 오류 코드', () => {
  test.each([
    ['NOT_READY', 'NOT_READY'],
    ['NOT_FOUND', 'HOLD_NOT_FOUND'],
    ['PINNED', 'HOLD_IN_PAYMENT'],
  ] as const)('해제 %s는 %s다', async (kind, want) => {
    const w = await world({ answers: { release: [{ kind }] } });
    expect(await code(w.uc.release(action))).toBe(want);
    expect(w.lifecycle.ops()).toEqual(['heldSeats', 'release']);
  });
  test.each([
    ['NOT_READY', 'NOT_READY'],
    ['NOT_FOUND', 'HOLD_NOT_FOUND'],
    ['PINNED', 'HOLD_IN_PAYMENT'],
    ['ALREADY', 'HOLD_ALREADY_EXTENDED'],
  ] as const)('S-T6 연장 %s는 %s다', async (kind, want) => {
    const w = await world({ answers: { extend: [{ kind }] } });
    expect(await code(w.uc.extend(action))).toBe(want);
    expect(w.lifecycle.ops()).toEqual(['heldSeats', 'extend']);
  });
  test('다시 읽기 NOT_FOUND는 HOLD_NOT_FOUND다', async () => {
    const w = await world({ answers: { read: [{ kind: 'NOT_FOUND' }] } });
    expect(await code(w.uc.read(get))).toBe('HOLD_NOT_FOUND');
    expect(w.lifecycle.ops()).toEqual(['heldSeats', 'read']);
  });
  test.each(LISTED)('NFR-015 $name: 목록을 읽다 좌석 Redis 일시 장애를 보면 STORE_UNAVAILABLE(503)이고 Lua도 세션 시한 늘리기도 부르지 않는다', async (a) => {
    const w = await world({ answers: { heldSeats: [new SeatStoreUnavailable(new Error('down'))] } });
    await a.prepare?.(w);
    expect(await code(a.run(w))).toBe('STORE_UNAVAILABLE');
    expect(w.order()).toEqual(['heldSeats']);
  });
  test.each(LISTED)('FR-010 HL-11 ㉑ $name: 목록을 읽을 때 세대 키가 없으면(회차 슬롯을 잃고 다시 만드는 중) NOT_READY(503)다. 곧 되살아날 홀드를 HOLD_NOT_FOUND(404)로 답하지 않고, Lua도 세션 시한 늘리기도 부르지 않는다 [S-T26]', async (a) => {
    const w = await world({ answers: { heldSeats: [{ kind: 'NOT_READY' }] } });
    await a.prepare?.(w);
    expect(await code(a.run(w))).toBe('NOT_READY');
    expect(w.order()).toEqual(['heldSeats']);
  });
  /** 목록을 읽은 뒤 Lua가 가기 전에 회차 슬롯을 잃었다(두 호출 사이의 틈) */
  const lostBetween: { kind: 'NOT_READY' }[] = [{ kind: 'NOT_READY' }];
  test.each(LISTED)('FR-010 HL-11 ㉗ $name: 목록은 읽었는데 그 뒤 Lua가 NOT_READY면(그 틈에 회차 슬롯을 잃음) NOT_READY(503)다. HOLD_NOT_FOUND로 답하지 않고 다시 부르지 않는다 [S-T26]', async (a) => {
    const w = await world({ answers: { read: lostBetween, extend: lostBetween, grace: lostBetween, amend: lostBetween, release: lostBetween } });
    await a.prepare?.(w);
    expect(await code(a.run(w))).toBe('NOT_READY');
    expect(w.lifecycle.ops()).toEqual(['heldSeats', a.op]);
  });
  test.each(LISTED)('FR-010 HL-15 ③ $name: 판매 설정을 읽지 못하면 NOT_READY(503)이고 홀드 Lua도 세션 시한 늘리기도 부르지 않는다. 설정이 돌아오면 같은 요청이 된다', async (a) => {
    const w = await world();
    await a.prepare?.(w);
    const before = await w.store.read(JTI);
    w.seatMap.failure = new SaleConfigUnavailable('status 503');
    expect(await code(a.run(w))).toBe('NOT_READY');
    expect(w.order()).toEqual(['heldSeats']);
    expect(await w.store.read(JTI)).toEqual(before);
    expect([w.released, w.counted]).toEqual([[], []]);
    w.seatMap.failure = undefined;
    expect(await code(a.run(w))).toBe('OK');
    expect(w.lifecycle.args(a.op)).toHaveLength(1);
  });
  test.each(LISTED)('FR-010 HL-15 ④ $name: 판매 설정을 읽다 난 다른 오류는 503으로 숨기지 않고 그대로 던진다', async (a) => {
    const w = await world();
    await a.prepare?.(w);
    const bug = new Error('좌석맵 판이 망가졌다');
    w.seatMap.failure = bug;
    await expect(a.run(w)).rejects.toBe(bug);
    expect(w.order()).toEqual(['heldSeats']);
  });
  test('FR-010 HL-15 ⑤ 목록이 바뀌어 다시 읽는 사이 판매 설정을 읽지 못하게 되어도 NOT_READY이고 Lua를 다시 부르지 않는다', async () => {
    const w = await world({ answers: { read: [{ kind: 'LIST_CHANGED' }] }, onCall: (op) => void (op === 'read' && (w.seatMap.failure = new SaleConfigUnavailable('request'))) });
    expect(await code(w.uc.read(get))).toBe('NOT_READY');
    expect(w.lifecycle.ops()).toEqual(['heldSeats', 'read', 'heldSeats']);
  });
  test('FR-010 HL-11 ㉘ 마지막 좌석 빼기: 해제 Lua가 NOT_READY면 204(null)가 아니라 NOT_READY(503)다. 다시 만들면 되살아날 홀드이므로 풀었다고 답하지 않고, 고리도 지표도 부르지 않는다 [S-T26]', async () => {
    const w = await world({ answers: { heldSeats: [listOf('A01')], release: lostBetween } });
    expect(await code(w.uc.amend({ ...action, change: { remove: ['A01'] }, lists: [] }))).toBe('NOT_READY');
    expect(w.lifecycle.ops()).toEqual(['heldSeats', 'release']);
    expect(w.released).toEqual([]);
    expect(w.counted).toEqual([]);
  });
  test('NFR-003 목록 읽기와 바꾸기가 모두 요청의 남은 시간을 마감으로 받는다(100ms까지). 남은 시간이 5ms 미만이면 아무것도 부르지 않고 DEADLINE_EXCEEDED다', async () => {
    const w = await world();
    await w.uc.amend({ ...action, change: { add: ['A02'] }, lists: [], deadline: Deadline.after(60, w.clock) });
    await w.uc.amend({ ...action, change: { add: ['A02'] }, lists: [], deadline: Deadline.after(5_000, w.clock) });
    expect(w.lifecycle.args('heldSeats').map((a) => a[3])).toEqual([{ deadlineMs: 60 }, { deadlineMs: 100 }]);
    expect(w.lifecycle.args('amend').map((a) => a[3])).toEqual([{ deadlineMs: 60 }, { deadlineMs: 100 }]);
    const late = await world();
    expect(await code(late.uc.amend({ ...action, change: { add: ['A02'] }, lists: [], deadline: Deadline.after(4, late.clock) }))).toBe('DEADLINE_EXCEEDED');
    expect(late.lifecycle.calls).toEqual([]);
  });
});

describe('응답 칸', () => {
  test('S-T6 FR-010 HL-10 ③ 연장 응답은 extendable false이고 새 만료·토큰을 싣고 세션 TTL도 3분 늘린다. 홀드를 세션 상태에 따로 적지 않고 유휴 시한은 세션 TTL까지만 는다', async () => {
    const w = await world();
    const b = await w.uc.extend(action);
    expect(b).toMatchObject({
      holdId: HOLD,
      seatIds: ['A01', 'B01'],
      expiresAt: new Date(NOW + 10 * MIN).toISOString(),
      sessionExpiresAt: new Date(NOW + 28 * MIN).toISOString(),
      extendable: false,
      fencingToken: 7,
    });
    expect(w.sessionCalls).toEqual(['read', 'extendSession']);
    expect(await w.store.read(JTI)).toMatchObject({ sessionExtended: true, sessionExpiresAtMs: NOW + 28 * MIN, idleUntilMs: NOW + 28 * MIN });
  });
  test('세션 연장을 이미 쓴 세션은 새 홀드여도 HOLD_ALREADY_EXTENDED이고 홀드·세션을 건드리지 않는다', async () => {
    const w = await world();
    await w.store.extendSession(JTI, 'user');
    const before = await w.store.read(JTI);
    expect(await code(w.uc.extend(action))).toBe('HOLD_ALREADY_EXTENDED');
    expect(w.lifecycle.args('extend')).toEqual([]);
    expect(w.sessionCalls).not.toContain('extendSession');
    expect(await w.store.read(JTI)).toEqual(before);
  });
  test('S-T6 다시 읽기: 아직 연장하지 않았으면 extendable true, 연장했으면 false다. 세션 연장을 썼으면 새 홀드도 false다', async () => {
    const w = await world({
      answers: {
        read: [
          { kind: 'OK', expiresAtMs: NOW + 7 * MIN, extended: false, fencingToken: 7, frozen: false },
          { kind: 'OK', expiresAtMs: NOW + 7 * MIN, extended: true, fencingToken: 7, frozen: false },
          { kind: 'OK', expiresAtMs: NOW + 7 * MIN, extended: false, fencingToken: 7, frozen: false },
        ],
      },
    });
    expect((await w.uc.read(get)).extendable).toBe(true);
    expect((await w.uc.read(get)).extendable).toBe(false);
    await w.store.extendSession(JTI, 'user');
    expect((await w.uc.read(get)).extendable).toBe(false);
  });
  test('결제 화면 진입 3분: 세션과 홀드를 3분 늘리고, 두 번째부터는 홀드를 그대로 다시 읽어 시간을 더 붙이지 않는다', async () => {
    const w = await world();
    const first = await w.uc.checkoutGrace(action);
    expect(first).toMatchObject({
      expiresAt: new Date(NOW + 13 * MIN).toISOString(),
      sessionExpiresAt: new Date(NOW + 28 * MIN).toISOString(),
      extendable: true,
      fencingToken: 7,
    });
    expect(w.lifecycle.ops()).toEqual(['heldSeats', 'grace']);
    const again = await w.uc.checkoutGrace(action);
    expect(again).toMatchObject({ expiresAt: new Date(NOW + 7 * MIN).toISOString(), sessionExpiresAt: new Date(NOW + 28 * MIN).toISOString() });
    expect(w.lifecycle.ops()).toEqual(['heldSeats', 'grace', 'heldSeats', 'read']);
    expect(w.sessionCalls).toEqual(['read', 'extendSession', 'read']);
  });
  test('S-T23 다시 읽기: 멈춘 홀드만 frozen 칸이 참이고, 아니면 칸이 없다', async () => {
    const w = await world({
      answers: {
        read: [
          { kind: 'OK', expiresAtMs: NOW + 7 * MIN, extended: false, fencingToken: 7, frozen: false },
          { kind: 'OK', expiresAtMs: NOW + 7 * MIN, extended: false, fencingToken: 7, frozen: true },
        ],
      },
    });
    expect(await w.uc.read(get)).not.toHaveProperty('frozen');
    expect((await w.uc.read(get)).frozen).toBe(true);
  });
  test('FE-T51 ⑪ 홀드한 좌석 가운데 시야 제한 좌석에만 표시를 싣는다', async () => {
    const w = await world();
    const config = (await w.seatMap.config(EVENT))!;
    w.seatMap.put(config, SEATS.map((s) => (s.seatId === 'B01' ? { ...s, restrictedView: true } : s)));
    const b = await w.uc.read(get);
    expect(b.seats).toEqual([
      { seatId: 'A01', label: 'A구역 1번', tierId: 'R', tierName: 'R석', price: R_PRICE },
      { seatId: 'B01', label: 'B구역 1번', tierId: 'S', tierName: 'S석', price: S_PRICE, restrictedView: true },
    ]);
  });

  test('좌석이 여럿이면 totalAmount는 좌석 정가의 합이고 좌석마다 이름·등급 이름·정가를 싣는다', async () => {
    const w = await world();
    const b = await w.uc.read(get);
    expect(b.totalAmount).toBe(R_PRICE + S_PRICE);
    expect(b.seats).toEqual([
      { seatId: 'A01', label: 'A구역 1번', tierId: 'R', tierName: 'R석', price: R_PRICE },
      { seatId: 'B01', label: 'B구역 1번', tierId: 'S', tierName: 'S석', price: S_PRICE },
    ]);
  });
});

describe('해제 뒤 처리 S-T33', () => {
  test('S-T33 FR-010 HL-10 ④ 해제하면 주문 만료 고리를 그 홀드로 한 번 부르고 지표를 센다. 목록의 칸을 따로 지우지 않는다(해제 Lua가 지운다)', async () => {
    const w = await world();
    await w.uc.release(action);
    expect(w.released).toEqual([{ eventId: EVENT, holdIds: [HOLD] }]);
    expect(w.counted).toEqual([['user', 2]]);
    expect(w.lifecycle.ops()).toEqual(['heldSeats', 'release']);
    expect(w.sessionCalls).toEqual(['read']);
  });
  test.each(['NOT_FOUND', 'PINNED', 'NOT_READY'] as const)('S-T33 풀지 못했으면(%s) 고리도 지표도 부르지 않는다', async (kind) => {
    const w = await world({ answers: { release: [{ kind }] } });
    await code(w.uc.release(action));
    expect(w.lifecycle.ops()).toEqual(['heldSeats', 'release']);
    expect(w.released).toEqual([]);
    expect(w.counted).toEqual([]);
  });
});

describe('세션이 끝날 때 목록 닫기(closeSession, seat-hold §5 구매 세션 끝, ADR-0512 결정 4)', () => {
  const ended = { eventId: EVENT, sessionId: JTI };
  /** h1은 자동 배정으로 잡은 홀드처럼 목록의 차례가 좌석 ID 차례가 아니다 */
  const two = [
    { holdId: 'h1', seatIds: ['B01', 'A01'] },
    { holdId: 'h2', seatIds: ['A02'] },
  ];

  test.each(['left', 'idle', 'max_stay'] as const)('S-T33 ⑥ FR-010 HL-03 ⑪ 까닭 %s: 그 회차에서 목록을 닫고, 돌려받은 홀드마다 그 계정·구매 세션의 것으로, 목록에 적힌 좌석 차례 그대로 푼다. 지표는 그 까닭, 고리는 푼 홀드 모두로 한 번이다', async (reason) => {
    const w = await world({ answers: { closeSession: [two], release: [{ kind: 'OK', released: 2 }, { kind: 'OK', released: 1 }] } });
    await w.uc.closeSession({ ...ended, accountId: ME, reason });
    expect(w.lifecycle.ops()).toEqual(['closeSession', 'release', 'release']);
    expect(w.lifecycle.args('closeSession')[0]!.slice(0, 2)).toEqual([EVENT, JTI]);
    expect(w.lifecycle.targets('release')).toEqual([
      { eventId: EVENT, holdId: 'h1', accountId: ME, purchaseSessionId: JTI, seats: [refOf('B01'), refOf('A01')] },
      { eventId: EVENT, holdId: 'h2', accountId: ME, purchaseSessionId: JTI, seats: [refOf('A02')] },
    ]);
    expect(w.counted).toEqual([
      [reason, 2],
      [reason, 1],
    ]);
    expect(w.released).toEqual([{ eventId: EVENT, holdIds: ['h1', 'h2'] }]);
    expect(w.log.lines()).toEqual([]);
  });

  test('FR-010 HL-03 ⑫ 까닭을 주지 않으면(COMPLETED, 판매로 간 좌석) 닫기만 하고 돌려받은 홀드를 풀지 않는다', async () => {
    const w = await world({ answers: { closeSession: [two] } });
    await w.uc.closeSession({ ...ended, accountId: ME });
    expect(w.lifecycle.ops()).toEqual(['closeSession']);
    expect(w.released).toEqual([]);
    expect(w.counted).toEqual([]);
  });

  test('FR-010 HL-03 ⑬ 계정을 모르면 소유를 댈 수 없어 닫기만 한다. 돌려받은 홀드가 없어도 닫기는 한다', async () => {
    const unknown = await world({ answers: { closeSession: [two] } });
    await unknown.uc.closeSession({ ...ended, reason: 'left' });
    expect(unknown.lifecycle.ops()).toEqual(['closeSession']);
    const empty = await world({ answers: { closeSession: [[]] } });
    await empty.uc.closeSession({ ...ended, accountId: ME, reason: 'left' });
    expect(empty.lifecycle.ops()).toEqual(['closeSession']);
    expect(empty.released).toEqual([]);
  });

  test('S-T33 ⑥ FR-010 HL-03 ⑭ 좌석이 모두 묶인 홀드(PINNED)와 이미 풀린 홀드(NOT_FOUND)는 건너뛰고 나머지를 푼다', async () => {
    const release: HoldReleaseResult[] = [{ kind: 'PINNED' }, { kind: 'NOT_FOUND' }, { kind: 'OK', released: 1 }];
    const w = await world({ answers: { closeSession: [[...two, { holdId: 'h3', seatIds: ['B02'] }]], release } });
    await w.uc.closeSession({ ...ended, accountId: ME, reason: 'max_stay' });
    expect(w.lifecycle.targets('release').map((t) => t.holdId)).toEqual(['h1', 'h2', 'h3']);
    expect(w.released).toEqual([{ eventId: EVENT, holdIds: ['h3'] }]);
    expect(w.counted).toEqual([['max_stay', 1]]);
  });

  test('S-T33 ⑥ 좌석맵 판에 없는 좌석이 있는 홀드는 Lua를 부르지 않고 경고도 없이 건너뛴다(그 홀드는 만료로 풀린다)', async () => {
    const w = await world({ answers: { closeSession: [[{ holdId: HOLD, seatIds: ['Z99'] }]] } });
    await w.uc.closeSession({ ...ended, accountId: ME, reason: 'left' });
    expect(w.lifecycle.ops()).toEqual(['closeSession']);
    expect(w.log.lines()).toEqual([]);
  });

  test('NFR-015 FR-010 HL-10 ⑤ 닫기가 좌석 Redis 장애로 실패하면 던지지 않고 아무것도 풀지 않으며, 경고 한 줄에 회차 ID와 오류 이름만 남긴다(구매 세션 ID·키 이름·오류 글 없음) [ASVS v5.0.0-16.2.5]', async () => {
    const w = await world({ answers: { closeSession: [new SeatStoreUnavailable(new Error(`connection lost s:{event:${EVENT}}:holds:{${JTI}}`))] } });
    await expect(w.uc.closeSession({ ...ended, accountId: ME, reason: 'left' })).resolves.toBeUndefined();
    expect(w.lifecycle.ops()).toEqual(['closeSession']);
    expect(w.released).toEqual([]);
    expect(w.log.lines()).toEqual([{ level: 'warn', msg: expect.any(String), fields: { eventId: EVENT, errorName: 'SeatStoreUnavailable' } }]);
    const text = w.log.text();
    for (const secret of [JTI, ':holds:', 'connection lost', '좌석 Redis를 잠시']) expect(text, secret).not.toContain(secret);
  });

  test('NFR-015 FR-010 HL-10 ⑥ 망가진 키 같은 일시 장애가 아닌 오류로 닫지 못해도 던지지 않는다', async () => {
    const w = await world({ answers: { closeSession: [new Error(`ERR PEAKET_CORRUPT_KEY s:{event:${EVENT}}:holds:{${JTI}}`)] } });
    await expect(w.uc.closeSession({ ...ended, accountId: ME, reason: 'idle' })).resolves.toBeUndefined();
    expect(w.log.lines().map((l) => l.fields)).toEqual([{ eventId: EVENT, errorName: 'Error' }]);
    expect(w.log.text()).not.toContain(JTI);
  });

  test('NFR-015 FR-010 HL-10 ⑦ 홀드를 풀다 실패해도(일시 장애·망가진 키) 던지지 않고 나머지를 푼다(실패한 홀드는 만료로 풀린다). 경고는 실패마다 한 줄이고 회차 ID와 오류 이름만 있다(키 이름에 든 구매 세션 ID·계정 ID 없음) [ASVS v5.0.0-16.2.5]', async () => {
    const down = new SeatStoreUnavailable(new Error(`connection lost s:{event:${EVENT}}:holds:${JTI}`));
    const corrupt = new Error(`ERR PEAKET_CORRUPT_KEY s:{event:${EVENT}}:quota:${ME}`);
    const w = await world({ answers: { closeSession: [[...two, { holdId: 'h3', seatIds: ['B02'] }]], release: [down, corrupt, { kind: 'OK', released: 1 }] } });
    await expect(w.uc.closeSession({ ...ended, accountId: ME, reason: 'left' })).resolves.toBeUndefined();
    expect(w.lifecycle.targets('release').map((t) => t.holdId)).toEqual(['h1', 'h2', 'h3']);
    expect(w.released).toEqual([{ eventId: EVENT, holdIds: ['h3'] }]);
    expect(w.counted).toEqual([['left', 1]]);
    expect(w.log.lines().map((l) => [l.level, l.fields])).toEqual([
      ['warn', { eventId: EVENT, errorName: 'SeatStoreUnavailable' }],
      ['warn', { eventId: EVENT, errorName: 'Error' }],
    ]);
    const text = w.log.text();
    for (const secret of [JTI, ME, 'h1', 'h2', ':holds:', ':quota:', 'connection lost']) expect(text, secret).not.toContain(secret);
  });
});

describe('예매 제한 403의 같은 처리(releaseSession, payment §2 예매 제한 확인)', () => {
  const who = { eventId: EVENT, accountId: ME, sessionId: JTI };

  test('FR-010 HL-10 ⑧ 그 회차의 목록을 모두 읽어 푼다. 세션이 이어지므로 목록은 닫지 않는다. 지표의 까닭은 restricted다', async () => {
    const w = await world({ answers: { sessionHolds: [[{ holdId: 'h1', seatIds: ['A01'] }, { holdId: 'h2', seatIds: ['B01', 'B02'] }]], release: [{ kind: 'OK', released: 1 }, { kind: 'OK', released: 2 }] } });
    await w.uc.releaseSession(who);
    expect(w.lifecycle.ops()).toEqual(['sessionHolds', 'release', 'release']);
    expect(w.lifecycle.args('sessionHolds')[0]!.slice(0, 2)).toEqual([EVENT, JTI]);
    expect(w.lifecycle.targets('release').map((t) => [t.holdId, t.accountId, t.purchaseSessionId])).toEqual([
      ['h1', ME, JTI],
      ['h2', ME, JTI],
    ]);
    expect(w.counted).toEqual([
      ['restricted', 1],
      ['restricted', 2],
    ]);
    expect(w.released).toEqual([{ eventId: EVENT, holdIds: ['h1', 'h2'] }]);
  });

  test('NFR-015 FR-010 HL-10 ⑨ 목록을 읽지 못해도 던지지 않아 403이 그대로 나간다. 경고에 구매 세션 ID·키 이름이 없다 [ASVS v5.0.0-16.2.5]', async () => {
    const w = await world({ answers: { sessionHolds: [new SeatStoreUnavailable(new Error(`down s:{event:${EVENT}}:holds:{${JTI}}`))] } });
    await expect(w.uc.releaseSession(who)).resolves.toBeUndefined();
    expect(w.lifecycle.ops()).toEqual(['sessionHolds']);
    expect(w.log.lines().map((l) => l.fields)).toEqual([{ eventId: EVENT, errorName: 'SeatStoreUnavailable' }]);
    expect(w.log.text()).not.toContain(JTI);
  });

  test('FR-010 HL-10 ㉙ 목록을 읽은 뒤 바꾸기가 끼어든 홀드(LIST_CHANGED)는 만료에 맡긴다: 다시 읽지도 다시 부르지도 않고, 던지지 않고, 장애가 아니므로 경고도 없다. 나머지 홀드는 이어서 풀고 푼 것만 센다', async () => {
    const held = [
      { holdId: 'h1', seatIds: ['A01'] },
      { holdId: 'h2', seatIds: ['A02'] },
      { holdId: 'h3', seatIds: ['B01'] },
    ];
    const w = await world({ answers: { sessionHolds: [held], release: [{ kind: 'LIST_CHANGED' }, { kind: 'PINNED' }, { kind: 'OK', released: 1 }] } });
    await expect(w.uc.releaseSession(who)).resolves.toBeUndefined();
    expect(w.lifecycle.ops()).toEqual(['sessionHolds', 'release', 'release', 'release']);
    expect(w.lifecycle.targets('release').map((t) => t.holdId)).toEqual(['h1', 'h2', 'h3']);
    expect(w.released).toEqual([{ eventId: EVENT, holdIds: ['h3'] }]);
    expect(w.counted).toEqual([['restricted', 1]]);
    expect(w.log.lines()).toEqual([]);
  });
});

describe('일부만 묶인 홀드를 푸는 두 가지 뜻(seat-hold §5 구매 세션 끝, 계획 FIX-hold-overlap-2026-12-23 §3.2)', () => {
  const holds = [
    { holdId: 'h1', seatIds: ['A01', 'B01'] },
    { holdId: 'h2', seatIds: ['A02'] },
  ];
  /** 해제를 부를 때마다 '묶인 좌석을 두고 나머지를 푼다'(leavePinned)로 불렀나 */
  const leaves = (w: World) => w.lifecycle.args('release').map(([, , o]) => typeof o === 'object' && o !== null && 'leavePinned' in o && o.leavePinned === true);

  test.each(['left', 'idle', 'max_stay'] as const)('S-T33 ⑥ FR-010 HL-14 ① 까닭 %s로 끝난 세션의 홀드는 묶인 좌석을 두고 나머지를 푼다', async (reason) => {
    const w = await world({ answers: { closeSession: [holds] } });
    await w.uc.closeSession({ eventId: EVENT, sessionId: JTI, accountId: ME, reason });
    expect(leaves(w)).toEqual([true, true]);
  });
  test('FR-010 HL-14 ② 예매 제한(403)의 해제도 묶인 좌석을 두고 나머지를 푼다', async () => {
    const w = await world({ answers: { sessionHolds: [holds] } });
    await w.uc.releaseSession({ eventId: EVENT, accountId: ME, sessionId: JTI });
    expect(leaves(w)).toEqual([true, true]);
  });
  test('FR-010 HL-14 ③ 사용자의 해제와 마지막 좌석 빼기는 그렇게 부르지 않는다: 하나라도 묶였으면 홀드 전체가 409다. 남은 시간은 전처럼 마감으로 넘긴다', async () => {
    const w = await world();
    const deadline = () => Deadline.after(60, w.clock);
    await w.uc.release({ ...action, deadline: deadline() });
    await w.uc.amend({ ...action, change: { remove: ['A01', 'B01'] }, lists: [], deadline: deadline() });
    expect(leaves(w)).toEqual([false, false]);
    expect(w.lifecycle.args('release').map((a) => a[2])).toMatchObject([{ deadlineMs: 60 }, { deadlineMs: 60 }]);
  });
});

describe('주문 표시', () => {
  test('S-T23 ③ 주문 표시는 세션의 최대 체류 시각을 넘긴다', async () => {
    const w = await world();
    expect(await w.uc.markOrdered({ eventId: EVENT, accountId: ME, sessionId: JTI, holdId: HOLD, seatIds: ['A01'] })).toBe(true);
    expect(w.lifecycle.args('markOrdered')).toEqual([[{ eventId: EVENT, holdId: HOLD, accountId: ME, purchaseSessionId: JTI, seats: [refOf('A01')] }, MAX_STAY, SALE_ENDS + DAY, undefined]]);
  });
  test('세션이 없으면 표시하지 않고 거짓이다(201은 그대로)', async () => {
    const w = await world({ owner: null });
    expect(await w.uc.markOrdered({ eventId: EVENT, accountId: ME, sessionId: JTI, holdId: HOLD, seatIds: ['A01'] })).toBe(false);
    expect(w.lifecycle.calls).toEqual([]);
  });
});

describe('홀드 좌석 변경 PATCH', () => {
  test('FR-010 HL-10 ⑩ 추가 좌석을 홀드에 넣고 최종 좌석 전체·금액으로 답한다. 바꾼 뒤 목록을 따로 쓰지 않는다(Lua가 좌석과 함께 썼다)', async () => {
    const w = await world({ answers: { heldSeats: [listOf('A01')] } });
    const b = await w.uc.amend({ ...action, change: { add: ['B01'] }, lists: [] });
    expect(b).toMatchObject({
      holdId: HOLD,
      seatIds: ['A01', 'B01'],
      expiresAt: new Date(NOW + 7 * MIN).toISOString(),
      totalAmount: R_PRICE + S_PRICE,
      fencingToken: 9,
      extendable: true,
    });
    expect(w.lifecycle.ops()).toEqual(['heldSeats', 'amend']);
    expect(w.lifecycle.args('amend')).toEqual([
      [{ eventId: EVENT, holdId: HOLD, accountId: ME, purchaseSessionId: JTI, seats: [refOf('A01')] }, { add: [refOf('B01')], remove: [], limit: 4 }, SALE_ENDS + DAY, undefined],
    ]);
    expect(w.sessionCalls).toEqual(['read']);
  });
  test('S-T47 ③ 다시 가입한 사람이 좌석을 더할 때도 앞 계정으로 산 수를 한도에서 빼고, 빼기만 할 때는 막지 않는다', async () => {
    const prior = { countOf: async (_eventId: string, pids: readonly string[]) => (pids.includes('pid-a') ? 3 : 0) };
    const w = await world({ prior, answers: { heldSeats: [listOf('A01'), listOf('A01', 'B01')] } });
    const amend = (change: { add?: string[]; remove?: string[] }, pids?: string[]) => code(w.uc.amend({ ...action, change, lists: [], ...(pids ? { pids } : {}) }));
    expect(await amend({ add: ['B01'], remove: [] }, ['pid-a'])).toBe('QUOTA_EXCEEDED');
    expect(w.lifecycle.ops()).toEqual(['heldSeats']);
    expect(await amend({ remove: ['A01'] }, ['pid-a'])).toBe('OK');
  });
  test('FR-010 HL-10 ⑪ 마지막 좌석 제거는 해제 경로로 가고 null(204)이다. 고리를 부르고, 목록은 해제 Lua가 지우므로 따로 지우지 않는다', async () => {
    const w = await world({ answers: { heldSeats: [listOf('A01')], release: [{ kind: 'OK', released: 1 }] } });
    expect(await w.uc.amend({ ...action, change: { remove: ['A01'] }, lists: [] })).toBeNull();
    expect(w.lifecycle.ops()).toEqual(['heldSeats', 'release']);
    expect(w.released).toEqual([{ eventId: EVENT, holdIds: [HOLD] }]);
    expect(w.counted).toEqual([['user', 1]]);
    expect(w.sessionCalls).toEqual(['read']);
  });
  test.each([
    [{ kind: 'CONFLICT', seatId: 'B01' }, 'CONFLICT'],
    [{ kind: 'REHOLD_WAIT', seatIds: ['B01'], availableAtMs: NOW + 30_000 }, 'REHOLD_WAIT'],
    [{ kind: 'QUOTA_EXCEEDED' }, 'QUOTA_EXCEEDED'],
    [{ kind: 'PINNED' }, 'HOLD_IN_PAYMENT'],
    [{ kind: 'PAUSED' }, 'PAUSED'],
    [{ kind: 'NOT_FOUND' }, 'HOLD_NOT_FOUND'],
    [{ kind: 'NOT_READY' }, 'NOT_READY'],
  ] as const)('Lua 결과 %j → %s', async (result, want) => {
    const amend = result.kind === 'REHOLD_WAIT' ? { ...result, seatIds: [...result.seatIds] } : result;
    const w = await world({ answers: { heldSeats: [listOf('A01')], amend: [amend] } });
    expect(await code(w.uc.amend({ ...action, change: { add: ['B01'] }, lists: [] }))).toBe(want);
    expect(w.lifecycle.args('amend')).toHaveLength(1);
  });
  test('FR-010 HL-03 ⑮ 그사이 세션이 끝나 목록이 닫혔으면(SESSION_ENDED) SESSION_NOT_FOUND(401)이고 다시 부르지 않는다', async () => {
    const w = await world({ answers: { heldSeats: [listOf('A01')], amend: [{ kind: 'SESSION_ENDED' }] } });
    expect(await code(w.uc.amend({ ...action, change: { add: ['B01'] }, lists: [] }))).toBe('SESSION_NOT_FOUND');
    expect(w.lifecycle.ops()).toEqual(['heldSeats', 'amend']);
    expect(w.released).toEqual([]);
  });
  test('판매 종료 뒤 추가는 SALE_ENDED이고 Lua를 부르지 않는다', async () => {
    const w = await world({ saleEndsAtMs: NOW - 1, answers: { heldSeats: [listOf('A01')] } });
    expect(await code(w.uc.amend({ ...action, change: { add: ['B01'] }, lists: [] }))).toBe('SALE_ENDED');
    expect(w.lifecycle.ops()).toEqual(['heldSeats']);
  });
});

describe('같은 세션의 다른 요청이 그사이 목록을 바꿨을 때(LIST_CHANGED, seat-hold §3 본 목록과 같을 때만)', () => {
  const add = (seatIds: string[]) => ({ ...action, change: { add: seatIds }, lists: [] });
  /** 목록이 n번 어긋난 뒤 ok가 되는 답 */
  const after = <T>(n: number, ok: T): (T | { kind: 'LIST_CHANGED' })[] => [...Array.from({ length: n }, () => ({ kind: 'LIST_CHANGED' as const })), ok];
  const always: { kind: 'LIST_CHANGED' }[] = [{ kind: 'LIST_CHANGED' }];
  const readOk: HoldReadResult = { kind: 'OK', expiresAtMs: NOW + 6 * MIN, extended: false, fencingToken: 11, frozen: false };
  const extendOk: HoldExtendResult = { kind: 'OK', expiresAtMs: NOW + 9 * MIN, fencingToken: 11 };
  const graceOk: HoldGraceResult = { kind: 'OK', expiresAtMs: NOW + 9 * MIN, fencingToken: 11 };
  /** 연산에 넘긴 좌석 ID들(부른 차례대로) */
  const seatsPassed = (w: World, op: ListedAction['op']) => w.lifecycle.targets(op).map((t) => t.seats.map((x) => x.seatId));

  test('S-T19 AM-11 자동 배정 회차의 홀드에는 좌석을 골라 더할 수 없고 Lua도 부르지 않는다. 빼기는 된다', async () => {
    const w = await world({ seatAssignment: 'AUTO' });
    expect(await code(w.uc.amend({ ...action, change: { add: ['A02'] }, lists: [] }))).toBe('PICK_NOT_FOR_EVENT');
    expect(w.order()).not.toContain('amend');
    expect(await code(w.uc.amend({ ...action, change: { remove: ['B01'] }, lists: [] }))).toBe('OK');
  });

  test('FR-010 HL-04 ⑪ 바꾸기: 목록부터 다시 읽어 새 목록으로 다시 부르고, 답은 다시 셈한 최종 좌석·금액이다', async () => {
    const w = await world({ answers: { heldSeats: [listOf('A01'), listOf('A01', 'A02')], amend: [{ kind: 'LIST_CHANGED' }, { kind: 'OK', expiresAtMs: NOW + 7 * MIN, fencingToken: 11 }] } });
    const b = await w.uc.amend(add(['B01']));
    expect(b).toMatchObject({ seatIds: ['A01', 'A02', 'B01'], totalAmount: 2 * R_PRICE + S_PRICE, fencingToken: 11 });
    expect(w.lifecycle.ops()).toEqual(['heldSeats', 'amend', 'heldSeats', 'amend']);
    expect(w.lifecycle.targets('amend').map((t) => t.seats.map((s) => s.seatId))).toEqual([['A01'], ['A01', 'A02']]);
  });

  test('FR-010 HL-04 ⑫ 바꾸기: 다시 읽은 목록으로 1인 한도를 다시 본다. 다른 요청이 한도를 채웠으면 QUOTA_EXCEEDED이고 Lua를 다시 부르지 않는다', async () => {
    const w = await world({ limit: 2, answers: { heldSeats: [listOf('A01'), listOf('A01', 'A02')], amend: [{ kind: 'LIST_CHANGED' }] } });
    expect(await code(w.uc.amend(add(['B01'])))).toBe('QUOTA_EXCEEDED');
    expect(w.lifecycle.args('amend')).toHaveLength(1);
  });

  test('FR-010 HL-04 ⑬ 바꾸기: 다시 읽은 목록으로 판매 정책을 다시 본다. 판매하지 않는 등급의 좌석이 들어와 있으면 GRADE_NOT_ON_SALE로 거절하고 Lua를 다시 부르지 않는다', async () => {
    const rules: SalePolicyRule[] = [{ version: 1, name: 'S등급 판매 중지', rounds: 'ALL', rule: { if: { fact: 'grade', eq: 'S' }, then: { deny: 'GRADE_NOT_ON_SALE' } } }];
    const w = await world({ salePolicy: rules, answers: { heldSeats: [listOf('A01'), listOf('A01', 'B01')], amend: [{ kind: 'LIST_CHANGED' }] } });
    const err = await w.uc.amend(add(['A02'])).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HoldError);
    expect(err).toMatchObject({ code: 'SALE_POLICY_DENIED', details: { reason: 'GRADE_NOT_ON_SALE' } });
    expect(w.lifecycle.args('amend')).toHaveLength(1);
  });

  test('FR-010 HL-04 ⑭ 바꾸기: 두 번 어긋나도 세 번째에 맞으면 성공한다. 세 번째도 LIST_CHANGED면 STORE_UNAVAILABLE(503)이고 더 부르지 않는다', async () => {
    const third = await world({ answers: { heldSeats: [listOf('A01')], amend: [{ kind: 'LIST_CHANGED' }, { kind: 'LIST_CHANGED' }, { kind: 'OK', expiresAtMs: NOW + 7 * MIN, fencingToken: 12 }] } });
    expect(await third.uc.amend(add(['B01']))).toMatchObject({ seatIds: ['A01', 'B01'], fencingToken: 12 });
    const never = await world({ answers: { heldSeats: [listOf('A01')], amend: [{ kind: 'LIST_CHANGED' }] } });
    expect(await code(never.uc.amend(add(['B01'])))).toBe('STORE_UNAVAILABLE');
    expect(never.lifecycle.ops()).toEqual(['heldSeats', 'amend', 'heldSeats', 'amend', 'heldSeats', 'amend']);
  });

  test('FR-010 HL-04 ⑮ 바꾸기: 다시 읽었더니 다른 요청이 그 홀드를 풀어 목록에 없으면 HOLD_NOT_FOUND다', async () => {
    const w = await world({ answers: { heldSeats: [listOf('A01'), { kind: 'NOT_FOUND' }], amend: [{ kind: 'LIST_CHANGED' }] } });
    expect(await code(w.uc.amend(add(['B01'])))).toBe('HOLD_NOT_FOUND');
    expect(w.lifecycle.args('amend')).toHaveLength(1);
  });

  test('FR-010 HL-04 ⑯ 마지막 좌석을 빼려다 다른 요청이 좌석을 더했으면, 홀드를 풀지 않고 남은 좌석으로 바꾼다', async () => {
    const w = await world({ answers: { heldSeats: [listOf('A01'), listOf('A01', 'A02')], release: [{ kind: 'LIST_CHANGED' }] } });
    const b = await w.uc.amend({ ...action, change: { remove: ['A01'] }, lists: [] });
    expect(b).toMatchObject({ seatIds: ['A02'], totalAmount: R_PRICE });
    expect(w.lifecycle.ops()).toEqual(['heldSeats', 'release', 'heldSeats', 'amend']);
    expect(w.lifecycle.args('amend')[0]![1]).toMatchObject({ add: [], remove: [refOf('A01')] });
    expect(w.released).toEqual([]);
  });

  test('S-T29 FR-010 HL-04 ⑰ 해제: 목록부터 다시 읽어 새 목록의 좌석으로 푼다. 고리와 지표는 푼 때 한 번이다(좌석이 남지 않는다)', async () => {
    const w = await world({ answers: { heldSeats: [listOf('A01'), listOf('A01', 'A02')], release: [{ kind: 'LIST_CHANGED' }, { kind: 'OK', released: 2 }] } });
    await w.uc.release(action);
    expect(w.lifecycle.ops()).toEqual(['heldSeats', 'release', 'heldSeats', 'release']);
    expect(w.lifecycle.targets('release').map((t) => t.seats.map((s) => s.seatId))).toEqual([['A01'], ['A01', 'A02']]);
    expect(w.released).toEqual([{ eventId: EVENT, holdIds: [HOLD] }]);
    expect(w.counted).toEqual([['user', 2]]);
  });

  test('FR-010 HL-04 ⑱ 해제: 세 번째도 LIST_CHANGED면 STORE_UNAVAILABLE(503)이고 더 부르지 않는다. 고리·지표도 없다', async () => {
    const w = await world({ answers: { heldSeats: [listOf('A01')], release: [{ kind: 'LIST_CHANGED' }] } });
    expect(await code(w.uc.release(action))).toBe('STORE_UNAVAILABLE');
    expect(w.lifecycle.ops()).toEqual(['heldSeats', 'release', 'heldSeats', 'release', 'heldSeats', 'release']);
    expect(w.released).toEqual([]);
    expect(w.counted).toEqual([]);
  });

  test('S-T29 FR-010 HL-04 ⑲ 해제: 다시 읽었더니 다른 요청이 이미 풀어 목록에 없으면 HOLD_NOT_FOUND다', async () => {
    const w = await world({ answers: { heldSeats: [listOf('A01'), { kind: 'NOT_FOUND' }], release: [{ kind: 'LIST_CHANGED' }] } });
    expect(await code(w.uc.release(action))).toBe('HOLD_NOT_FOUND');
    expect(w.lifecycle.args('release')).toHaveLength(1);
    expect(w.released).toEqual([]);
  });

  test('S-T29 FR-010 HL-04 ⑳ 다시 읽기: 목록부터 다시 읽어 새 목록의 좌석·금액으로 답한다(살아 있는 홀드가 404가 되지 않는다)', async () => {
    const w = await world({ answers: { heldSeats: [listOf('A01', 'B01'), listOf('A01', 'A02')], read: after(1, readOk) } });
    expect(await w.uc.read(get)).toMatchObject({ seatIds: ['A01', 'A02'], totalAmount: 2 * R_PRICE, expiresAt: new Date(NOW + 6 * MIN).toISOString(), extendable: true, fencingToken: 11 });
    expect(w.order()).toEqual(['heldSeats', 'read', 'heldSeats', 'read']);
    expect(seatsPassed(w, 'read')).toEqual([
      ['A01', 'B01'],
      ['A01', 'A02'],
    ]);
  });

  test('S-T6 FR-010 HL-04 ㉑ 연장: 목록부터 다시 읽어 지금 좌석 모두를 늘린다(그사이 더한 좌석이 빠지지 않는다). 세션 시한은 홀드를 늘린 뒤 한 번만 늘린다', async () => {
    const w = await world({ answers: { heldSeats: [listOf('A01'), listOf('A01', 'A02')], extend: after(1, extendOk) } });
    expect(await w.uc.extend(action)).toMatchObject({
      seatIds: ['A01', 'A02'],
      totalAmount: 2 * R_PRICE,
      expiresAt: new Date(NOW + 9 * MIN).toISOString(),
      sessionExpiresAt: new Date(NOW + 28 * MIN).toISOString(),
      extendable: false,
      fencingToken: 11,
    });
    expect(w.order()).toEqual(['heldSeats', 'extend', 'heldSeats', 'extend', '세션.extendSession']);
    expect(seatsPassed(w, 'extend')).toEqual([['A01'], ['A01', 'A02']]);
  });

  test('FR-010 HL-04 ㉒ 결제 화면 진입: 세션 시한은 처음 한 번만 늘리고, 홀드 3분 늘리기만 새 목록의 좌석으로 다시 부른다', async () => {
    const w = await world({ answers: { heldSeats: [listOf('A01'), listOf('A01', 'A02')], grace: after(1, graceOk) } });
    expect(await w.uc.checkoutGrace(action)).toMatchObject({
      seatIds: ['A01', 'A02'],
      totalAmount: 2 * R_PRICE,
      expiresAt: new Date(NOW + 9 * MIN).toISOString(),
      sessionExpiresAt: new Date(NOW + 28 * MIN).toISOString(),
      extendable: true,
      fencingToken: 11,
    });
    expect(w.order()).toEqual(['heldSeats', '세션.extendSession', 'grace', 'heldSeats', 'grace']);
    expect(seatsPassed(w, 'grace')).toEqual([['A01'], ['A01', 'A02']]);
  });

  test('FR-010 HL-04 ㉓ 진입 3분을 이미 쓴 세션의 결제 화면 진입(세션을 읽은 뒤 다른 요청이 쓴 것도 같다): 목록부터 다시 읽어 답하고, 홀드도 세션 시한도 더 늘리지 않는다', async () => {
    const answers = { heldSeats: [listOf('A01'), listOf('A01', 'A02')], read: after(1, readOk) };
    const body = { seatIds: ['A01', 'A02'], totalAmount: 2 * R_PRICE, expiresAt: new Date(NOW + 6 * MIN).toISOString(), sessionExpiresAt: new Date(NOW + 28 * MIN).toISOString(), fencingToken: 11 };
    const used = await world({ answers });
    await used.store.extendSession(JTI, 'checkout');
    expect(await used.uc.checkoutGrace(action)).toMatchObject(body);
    expect(used.order()).toEqual(['heldSeats', 'read', 'heldSeats', 'read']);
    const raced = await world({
      answers,
      onSession: (method, store) => {
        if (method === 'extendSession') void store.extendSession(JTI, 'checkout');
      },
    });
    expect(await raced.uc.checkoutGrace(action)).toMatchObject(body);
    expect(raced.order()).toEqual(['heldSeats', '세션.extendSession', 'read', 'heldSeats', 'read']);
  });

  /** 조회·연장·진입의 되풀이를 볼 표: 두 번 어긋난 뒤 맞는 답, 늘 어긋나는 답, 그때 세션 시한을 늘리는 횟수(성공, 503) */
  const retried = [
    { ...READ, third: { read: after(2, readOk) }, never: { read: always }, extends: [0, 0] },
    { ...EXTEND, third: { extend: after(2, extendOk) }, never: { extend: always }, extends: [1, 0] },
    { ...GRACE, third: { grace: after(2, graceOk) }, never: { grace: always }, extends: [1, 1] },
    { ...GRACE_USED, third: { read: after(2, readOk) }, never: { read: always }, extends: [0, 0] },
  ] satisfies (ListedAction & { third: Partial<LifecycleAnswers>; never: Partial<LifecycleAnswers>; extends: [number, number] })[];

  test.each(retried)('FR-010 HL-04 ㉔ $name: 두 번 어긋나도 세 번째에 맞으면 성공한다. 세 번째도 LIST_CHANGED면 STORE_UNAVAILABLE(503)이고 더 부르지 않는다', async (a) => {
    const three = ['heldSeats', a.op, 'heldSeats', a.op, 'heldSeats', a.op];
    const third = await world({ answers: { heldSeats: [listOf('A01')], ...a.third } });
    await a.prepare?.(third);
    expect(await a.run(third)).toMatchObject({ seatIds: ['A01'], fencingToken: 11 });
    expect(third.lifecycle.ops()).toEqual(three);
    expect(third.sessionCalls.filter((m) => m === 'extendSession')).toHaveLength(a.extends[0]);
    const never = await world({ answers: { heldSeats: [listOf('A01')], ...a.never } });
    await a.prepare?.(never);
    expect(await code(a.run(never))).toBe('STORE_UNAVAILABLE');
    expect(never.lifecycle.ops()).toEqual(three);
    expect(never.sessionCalls.filter((m) => m === 'extendSession')).toHaveLength(a.extends[1]);
  });

  test.each(retried)('S-T29 FR-010 HL-04 ㉕ $name: 다시 읽었더니 다른 요청이 그 홀드를 풀어 목록에 없으면 HOLD_NOT_FOUND다', async (a) => {
    const w = await world({ answers: { heldSeats: [listOf('A01'), { kind: 'NOT_FOUND' }], ...a.never } });
    await a.prepare?.(w);
    expect(await code(a.run(w))).toBe('HOLD_NOT_FOUND');
    expect(w.lifecycle.ops()).toEqual(['heldSeats', a.op, 'heldSeats']);
  });

  test.each(LISTED)('FR-010 HL-11 ㉒ $name: 어긋나서 목록을 다시 읽는데 그사이 회차 슬롯을 잃었으면 NOT_READY(503)다. HOLD_NOT_FOUND로 답하지 않고, 그 뒤로 아무것도 부르지 않는다 [S-T26]', async (a) => {
    const w = await world({ answers: { heldSeats: [listOf('A01'), { kind: 'NOT_READY' }], read: always, extend: always, grace: always, amend: always, release: always } });
    await a.prepare?.(w);
    expect(await code(a.run(w))).toBe('NOT_READY');
    expect(w.lifecycle.ops()).toEqual(['heldSeats', a.op, 'heldSeats']);
    expect(w.order().at(-1)).toBe('heldSeats');
    expect(w.released).toEqual([]);
  });

  test.each([
    ['앱이 셈한 최종 좌석이 없을 때', ['A01'], ['heldSeats', 'release']],
    ['Lua가 정말 잡고 있는 좌석이 없다고 답했을 때(EMPTY)', ['A01', 'A02'], ['heldSeats', 'amend', 'release']],
  ] as const)('FR-010 HL-04 ㉖ 마지막 좌석 빼기(%s): 해제가 세 번째도 LIST_CHANGED면 STORE_UNAVAILABLE(503)이고 더 부르지 않는다. 고리·지표도 없다', async (_when, listed, once) => {
    const w = await world({ answers: { heldSeats: [listOf(...listed)], amend: [{ kind: 'EMPTY' }], release: always } });
    expect(await code(w.uc.amend({ ...action, change: { remove: ['A01'] }, lists: [] }))).toBe('STORE_UNAVAILABLE');
    expect(w.lifecycle.ops()).toEqual([...once, ...once, ...once]);
    expect(w.released).toEqual([]);
    expect(w.counted).toEqual([]);
  });

  test.each(LISTED)('NFR-003 FR-010 HL-04 ㉗ $name: 다시 부를 때마다 요청의 남은 시간을 다시 본다(부를 때마다 60ms가 흐르면 마감은 100ms, 40ms). 남은 시간이 없으면 더 부르지 않고 DEADLINE_EXCEEDED다', async (a) => {
    const w = await world({
      answers: { read: always, extend: always, grace: always, amend: always, release: always },
      onCall: (op, clock) => {
        if (op === a.op) clock.advance(60);
      },
    });
    await a.prepare?.(w);
    expect(await code(a.run(w, { deadline: Deadline.after(100, w.clock) }))).toBe('DEADLINE_EXCEEDED');
    expect(w.lifecycle.ops()).toEqual(['heldSeats', a.op, 'heldSeats', a.op]);
    const deadlines = [{ deadlineMs: 100 }, { deadlineMs: 40 }];
    expect(w.lifecycle.args('heldSeats').map((x) => x.at(-1))).toEqual(deadlines);
    expect(w.lifecycle.args(a.op).map((x) => x.at(-1))).toEqual(deadlines);
  });
});
