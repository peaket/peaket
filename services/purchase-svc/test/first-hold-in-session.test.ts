// 새 홀드의 첫 홀드 표시와 구매 세션의 홀드 좌석 목록(HoldSeats, docs/features/seat-hold.md §3 '구매 세션의 홀드 좌석 목록과 첫 홀드 표시'·'시도 하나의 내용', ADR-0512, S-T35, ADR-0171, OPS-140,
// 계획 FIX-hold-list-atomic-2026-12-22 HL-09). 홀드 Lua가 좌석과 목록을 한 번에 쓰고 '이 세션의 첫 홀드인가'를 돌려준다. HoldSeats는 그 값을 시도 기록 HELD의 firstHeldInSession과
// 퍼널 first_hold에 쓸 뿐이고, 홀드 뒤에 저장소를 더 부르지 않는다. 그래서 '좌석은 잡혔는데 목록에 없다'가 생기지 않는다.
// 저장소는 메모리 구현(진짜 Lua와 같은 계약 사례를 돈다, test/hold-cases.ts)을 감시해 쓰고, 시각은 주입한 가짜 시계다.
// 쓰임새는 Nest 의존 주입(InventoryModule과 같은 토큰)으로 만든다. 생성자 인자 차례에 기대지 않는다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { CLOCK, Deadline, fakeClock } from '@peaket/platform';
import { afterEach, describe, expect, test } from 'vitest';
import {
  type AutoHoldInput,
  type AutoHoldResult,
  HOLD_ATTEMPTS,
  HOLD_FUNNEL,
  type HoldAttemptRecord,
  type HoldCommand,
  HoldError,
  type HoldFunnel,
  type HoldInput,
  type HoldResult,
  HoldSeats,
  MemoryPurchaseSessions,
  MemorySeatMap,
  MemorySeatStore,
  PURCHASE_SESSIONS,
  RecordingHoldAttempts,
  SEAT_MAP,
  SEAT_MAP_AUTO,
  SEAT_SIGNALS,
  SEAT_STORE,
  type SeatCallOptions,
  type SeatSignals,
  type SeatStore,
  SeatStoreUnavailable,
} from '../src/modules/inventory/index.js';
import { ACCOUNT_A, ACCOUNT_B, DAY, newEvent, ref, SEAT_COUNT, SEAT_DEFS } from './hold-cases.js';

const NOW = Date.parse('2026-11-04T03:00:00.000Z');
const MIN = 60_000;
const KEY = Buffer.alloc(32, 7);
const JNY_A = '0190f3a1-7c2e-7a00-8000-0000000000aa';
const JNY_B = '0190f3a1-7c2e-7a00-8000-0000000000bb';
const SALE_ENDS = NOW + 2 * DAY;
/** 희망 조건: R석 연석 두 장 */
const AUTO = { firstTierId: 'R', count: 2, wheelchair: false, allowSplit: false } as const;

/**
 * 메모리 좌석 저장소를 그대로 부르면서 부른 메서드와 넘겨받은 입력을 적는다. afterHold는 저장소가 다 쓴 뒤, 답이 앱에 닿기 전에 부른다.
 * refusal을 두면 홀드 둘(직접·자동)은 저장소를 부르지 않고 그 거절을 답한다
 */
class WatchedSeatStore implements SeatStore {
  readonly calls: string[] = [];
  readonly holds: HoldInput[] = [];
  readonly autos: AutoHoldInput[] = [];
  refusal: { kind: 'SESSION_ENDED' } | undefined;
  constructor(
    private readonly inner: MemorySeatStore,
    private readonly afterHold: () => void,
  ) {}
  async hold(i: HoldInput, o?: SeatCallOptions): Promise<HoldResult> {
    this.calls.push('hold');
    this.holds.push(i);
    if (this.refusal) return this.refusal;
    const r = await this.inner.hold(i, o);
    this.afterHold();
    return r;
  }
  async holdAuto(i: AutoHoldInput, o?: SeatCallOptions): Promise<AutoHoldResult> {
    this.calls.push('holdAuto');
    this.autos.push(i);
    if (this.refusal) return this.refusal;
    const r = await this.inner.holdAuto(i, o);
    this.afterHold();
    return r;
  }
  replay: SeatStore['replay'] = async (i, o) => {
    this.calls.push('replay');
    return this.inner.replay(i, o);
  };
  autoCursor: SeatStore['autoCursor'] = async (eventId, field) => {
    this.calls.push('autoCursor');
    return this.inner.autoCursor(eventId, field);
  };
  takenSeats: SeatStore['takenSeats'] = async (eventId, o) => {
    this.calls.push('takenSeats');
    return this.inner.takenSeats(eventId, o);
  };
  openSale: SeatStore['openSale'] = async (i) => {
    this.calls.push('openSale');
    return this.inner.openSale(i);
  };
}

const contexts: INestApplicationContext[] = [];
afterEach(async () => {
  for (const c of contexts.splice(0)) await c.close();
});

interface WorldOptions {
  limit?: number;
  /** 저장소가 홀드를 다 쓴 뒤 시계를 이만큼(ms) 보낸다(홀드에 걸린 시간) */
  holdTakes?: number;
  /** 앞의 홀드 몇 번은 저장소가 쓴 뒤 응답을 잃는다(앱은 좌석 Redis 일시 장애를 본다) */
  loseResponses?: number;
}

async function world(o: WorldOptions = {}) {
  const clock = fakeClock({ now: NOW, monotonic: 50 });
  const inner = new MemorySeatStore(clock);
  let toLose = o.loseResponses ?? 0;
  const store = new WatchedSeatStore(inner, () => {
    if (o.holdTakes) clock.advance(o.holdTakes);
    if (toLose > 0) {
      toLose -= 1;
      throw new SeatStoreUnavailable(new Error('응답을 잃었다'));
    }
  });
  const seatMap = new MemorySeatMap();
  const sessions = new MemoryPurchaseSessions();
  const attempts = new RecordingHoldAttempts();
  /** 퍼널이 센 것(회차, 단계) */
  const funnel: [string, string][] = [];
  const holdFunnel: HoldFunnel = { count: (eventId, stage) => void funnel.push([eventId, stage]) };
  /** 503으로 미룬 홀드로 센 까닭(지표 seat_hold_deferred_total) */
  const deferred: string[] = [];
  const signals: SeatSignals = { luaError: () => undefined, holdDeferred: (reason) => void deferred.push(reason) };
  const eventId = newEvent();
  seatMap.put({ eventId, layoutVersion: 'v1', seatCount: SEAT_COUNT, perAccountLimit: o.limit ?? 4, saleEndsAtMs: SALE_ENDS }, SEAT_DEFS);
  await inner.openSale({ eventId, seatCount: SEAT_COUNT, keepUntilMs: SALE_ENDS + DAY });
  sessions.open({ sessionId: 'ps-a', accountId: ACCOUNT_A, eventId, journeyId: JNY_A, loginSessionId: 'ls-a', key: KEY });
  sessions.open({ sessionId: 'ps-b', accountId: ACCOUNT_B, eventId, journeyId: JNY_B, loginSessionId: 'ls-b', key: KEY });
  const context = await NestFactory.createApplicationContext(
    {
      module: class HoldSeatsUnderTest {},
      providers: [
        HoldSeats,
        { provide: SEAT_STORE, useValue: store },
        { provide: SEAT_MAP, useValue: seatMap },
        { provide: SEAT_MAP_AUTO, useExisting: SEAT_MAP },
        { provide: PURCHASE_SESSIONS, useValue: sessions },
        { provide: HOLD_ATTEMPTS, useValue: attempts },
        { provide: CLOCK, useValue: clock },
        { provide: HOLD_FUNNEL, useValue: holdFunnel },
        { provide: SEAT_SIGNALS, useValue: signals },
      ],
    },
    // 조립이 틀리면 프로세스를 끝내지 않고 시험의 실패로 던지게 한다
    { logger: false, abortOnError: false },
  );
  contexts.push(context);
  const uc = context.get(HoldSeats);
  const send = (body: HoldCommand['body'], c: Partial<HoldCommand> = {}) => uc.execute({ eventId, accountId: ACCOUNT_A, purchaseSessionId: 'ps-a', idempotencyKey: randomUUID(), body, ...c });
  const run = (seatIds: readonly string[], c: Partial<HoldCommand> = {}) => send({ seatIds }, c);
  const auto = (c: Partial<HoldCommand> = {}) => send({ auto: AUTO }, c);
  const asB: Partial<HoldCommand> = { accountId: ACCOUNT_B, purchaseSessionId: 'ps-b' };
  const ev = () => inner.db.event(eventId);
  /** 그 구매 세션의 홀드 좌석 목록(holdId → 좌석 ID들, 적은 차례). 저장소가 좌석과 함께 쓴 것이다 */
  const list = (jti: string) => [...(ev().sessionHolds.get(jti)?.holds ?? new Map<string, string[]>())];
  return { clock, store, attempts, funnel, deferred, eventId, run, auto, asB, ev, list };
}

/** 시도 기록에 firstHeldInSession 칸이 없는지(값이 undefined인 칸도 없어야 한다) */
const hasNoFirstHeld = (a: HoldAttemptRecord) => expect(Object.keys(a)).not.toContain('firstHeldInSession');

async function rejects(p: Promise<unknown>, code: string): Promise<void> {
  const e = await p.then(
    () => null,
    (x: unknown) => x,
  );
  expect(e).toBeInstanceOf(HoldError);
  expect((e as HoldError).code).toBe(code);
}

describe('HoldSeats: 첫 홀드 표시와 퍼널', () => {
  test('ST35_ADR0171_ FR-010 HL-09 ① 새 홀드(HELD)마다 시도 기록에 firstHeldInSession이 실린다: 세션의 첫 홀드는 true, 둘째 새 홀드는 false다. 퍼널 first_hold는 true일 때 한 번이고, 목록에는 홀드마다 좌석 ID들이 남는다', async () => {
    const w = await world();
    const first = await w.run(['A02', 'A01']);
    const second = await w.run(['B03']);
    expect(first.seatIds).toEqual(['A01', 'A02']);
    expect(w.attempts.records).toHaveLength(2);
    expect(w.attempts.records[0]).toMatchObject({ result: 'HELD', purchaseSessionId: 'ps-a', seatIds: ['A02', 'A01'], heldAtMs: NOW, firstHeldInSession: true });
    expect(w.attempts.records[1]).toMatchObject({ result: 'HELD', seatIds: ['B03'], firstHeldInSession: false });
    expect(w.funnel).toEqual([[w.eventId, 'first_hold']]);
    expect(w.list('ps-a')).toEqual([
      [first.holdId, ['A01', 'A02']],
      [second.holdId, ['B03']],
    ]);
  });

  test('ST35_ FR-050 FR-010 HL-09 ② 자동 배정도 같다: 첫 홀드면 true이고 뒤의 직접 선택은 false다. 첫 홀드 값 말고 시도 기록의 다른 칸(배정 결과·잡은 시각·등급·구역·여정 ID·걸린 시간)은 그대로다', async () => {
    const w = await world({ holdTakes: 7 });
    const r = await w.auto();
    expect(w.attempts.records).toEqual([
      {
        eventId: w.eventId,
        accountId: ACCOUNT_A,
        purchaseSessionId: 'ps-a',
        journeyId: JNY_A,
        mode: 'AUTO',
        seatIds: ['A01', 'A02'],
        tierId: 'R',
        sectionId: 'SEC-A',
        result: 'HELD',
        autoResult: 'FIRST',
        heldAtMs: NOW,
        firstHeldInSession: true,
        occurredAtMs: NOW + 7,
        latencyMs: 7,
      },
    ]);
    expect(w.list('ps-a')).toEqual([[r.holdId, ['A01', 'A02']]]);
    await w.run(['B01']);
    expect(w.attempts.records[1]).toMatchObject({ mode: 'PICK', result: 'HELD', firstHeldInSession: false });
    expect(w.funnel).toEqual([[w.eventId, 'first_hold']]);
  });

  test('ST35_ FR-010 HL-09 ③ 첫 홀드 표시는 구매 세션마다 따로다: 다른 계정의 구매 세션도 첫 새 홀드는 true이고, 목록은 각자의 세션에 남는다', async () => {
    const w = await world();
    const a = await w.run(['A01']);
    const b = await w.run(['A05'], w.asB);
    expect(w.attempts.records.map((x) => [x.purchaseSessionId, x.result, x.firstHeldInSession])).toEqual([
      ['ps-a', 'HELD', true],
      ['ps-b', 'HELD', true],
    ]);
    expect(w.funnel).toEqual([
      [w.eventId, 'first_hold'],
      [w.eventId, 'first_hold'],
    ]);
    expect(w.list('ps-a')).toEqual([[a.holdId, ['A01']]]);
    expect(w.list('ps-b')).toEqual([[b.holdId, ['A05']]]);
  });

  test('ST24_ST35_ FR-010 HL-09 ④ 멱등 재생(IDEM_REPLAY)은 처음 201을 그대로 주고, 시도 기록도 퍼널도 목록도 늘리지 않는다(직접·자동 모두)', async () => {
    const w = await world();
    const pick = randomUUID();
    const auto = randomUUID();
    const first = await w.run(['A01', 'A02'], { idempotencyKey: pick });
    const second = await w.auto({ idempotencyKey: auto });
    expect(await w.run(['A02', 'A01'], { idempotencyKey: pick })).toEqual(first);
    expect(await w.auto({ idempotencyKey: auto })).toEqual(second);
    expect(w.attempts.records.map((x) => [x.mode, x.result, x.firstHeldInSession])).toEqual([
      ['PICK', 'HELD', true],
      ['AUTO', 'HELD', false],
    ]);
    expect(w.funnel).toEqual([[w.eventId, 'first_hold']]);
    expect(w.list('ps-a')).toEqual([
      [first.holdId, ['A01', 'A02']],
      [second.holdId, second.seatIds],
    ]);
  });

  test('ST35_ FR-010 HL-09 ⑤ 거절(CONFLICT·LIMIT·RECENTLY_RELEASED·ERROR)의 시도 기록에는 firstHeldInSession 칸이 없고 퍼널을 세지 않는다. 첫 홀드 표시도 쓰이지 않아 뒤의 첫 새 홀드가 true다', async () => {
    const w = await world({ limit: 2 });
    await w.run(['A01'], w.asB);
    await rejects(w.run(['A01']), 'CONFLICT');
    await rejects(w.run(['A02', 'A03', 'A04']), 'QUOTA_EXCEEDED');
    w.ev().rel.set(ACCOUNT_A, new Map([[ref('A06').index, NOW + 30_000]]));
    await rejects(w.run(['A06']), 'REHOLD_WAIT');
    await rejects(w.run(['Z99']), 'INVALID_SEAT');
    const mine = w.attempts.records.filter((x) => x.accountId === ACCOUNT_A);
    expect(mine.map((x) => x.result)).toEqual(['CONFLICT', 'LIMIT', 'RECENTLY_RELEASED', 'ERROR']);
    for (const x of mine) hasNoFirstHeld(x);
    expect(w.funnel).toHaveLength(1);
    await w.run(['A02']);
    expect(w.attempts.records.at(-1)).toMatchObject({ accountId: ACCOUNT_A, result: 'HELD', firstHeldInSession: true });
    expect(w.funnel).toHaveLength(2);
  });

  test('ST24_ST35_ FR-010 HL-09 ⑥ 응답만 잃은 첫 홀드는 503과 시도 기록 ERROR이고, 같은 키로 다시 보내면 잡힌 홀드를 처음 201로 받는다. 표시는 이미 써졌으므로 그 세션의 첫 홀드는 셈에서 빠진다: 재생은 기록이 없고 다음 새 홀드는 false다', async () => {
    const w = await world({ loseResponses: 1 });
    const key = randomUUID();
    await rejects(w.run(['A01'], { idempotencyKey: key }), 'STORE_UNAVAILABLE');
    const again = await w.run(['A01'], { idempotencyKey: key });
    expect(again.seatIds).toEqual(['A01']);
    const next = await w.run(['A02']);
    expect(w.attempts.records.map((x) => [x.result, x.firstHeldInSession])).toEqual([
      ['ERROR', undefined],
      ['HELD', false],
    ]);
    hasNoFirstHeld(w.attempts.records[0]!);
    expect(w.funnel).toEqual([]);
    expect(w.list('ps-a')).toEqual([
      [again.holdId, ['A01']],
      [next.holdId, ['A02']],
    ]);
  });
});

describe('HoldSeats: 홀드 뒤에 저장소를 더 부르지 않는다(홀드 p99 50ms 예산, guidelines §5)', () => {
  test('NFR003_ FR-010 HL-09 ⑦ 새 홀드든 거절이든 저장소 호출은 그 홀드가 마지막이다. 좌석이 여럿이어도 홀드 하나는 호출 하나다', async () => {
    const w = await world();
    await w.run(['A03', 'A01', 'B02', 'A02']);
    expect(w.store.calls).toEqual(['hold']);
    w.store.calls.length = 0;
    await w.auto({ ...w.asB });
    expect(w.store.calls).toEqual(['autoCursor', 'holdAuto']);
    w.store.calls.length = 0;
    await rejects(w.run(['A01'], w.asB), 'CONFLICT');
    expect(w.store.calls).toEqual(['hold']);
  });

  test('NFR003_ FR-010 HL-09 ⑧ 홀드가 끝난 뒤 남은 시간이 거의 없어도(3ms) 201이고 firstHeldInSession과 퍼널을 잃지 않는다', async () => {
    const w = await world({ holdTakes: 3 });
    const r = await w.run(['A01'], { deadline: Deadline.after(6, w.clock) });
    expect(r.seatIds).toEqual(['A01']);
    expect(w.attempts.records).toHaveLength(1);
    expect(w.attempts.records[0]).toMatchObject({ result: 'HELD', firstHeldInSession: true });
    expect(w.funnel).toEqual([[w.eventId, 'first_hold']]);
  });
});

describe('HoldSeats: 목록의 수명과 끝난 세션', () => {
  /** 운영의 세션처럼 세션 TTL(25분)이 최대 체류보다 이르다. 세션은 연장과 결제 화면 진입으로 TTL 뒤에도 더 산다 */
  const session = (eventId: string, maxStayUntilMs: number) => ({ sessionId: 'ps-a', accountId: ACCOUNT_A, eventId, journeyId: JNY_A, maxStayUntilMs, sessionExpiresAtMs: NOW + 25 * MIN });

  test('FR-010 HL-09 ⑨ 저장소에 넘기는 목록의 수명 sessionKeepUntilMs는 세션 TTL이 아니라 최대 체류 + 60초다(직접·자동 모두). 최대 체류를 모르는 세션 대역이면 회차 키의 수명(판매 종료 + 1일)과 같다', async () => {
    const w = await world();
    const maxStay = NOW + 41 * MIN + 7;
    await w.run(['A01'], { session: session(w.eventId, maxStay) });
    await w.auto({ session: session(w.eventId, maxStay) });
    expect(w.store.holds[0]).toMatchObject({ sessionKeepUntilMs: maxStay + 60_000, keepUntilMs: SALE_ENDS + DAY });
    expect(w.store.autos[0]).toMatchObject({ sessionKeepUntilMs: maxStay + 60_000, keepUntilMs: SALE_ENDS + DAY });
    await w.run(['B01'], w.asB);
    await w.auto(w.asB);
    expect(w.store.holds[1]).toMatchObject({ sessionKeepUntilMs: SALE_ENDS + DAY, keepUntilMs: SALE_ENDS + DAY });
    expect(w.store.autos[1]).toMatchObject({ sessionKeepUntilMs: SALE_ENDS + DAY, keepUntilMs: SALE_ENDS + DAY });
  });

  test('S-T33 ⑥ FR-010 HL-09 ⑩ 저장소가 SESSION_ENDED(그사이 세션이 끝났다)를 답하면 직접이든 자동이든 401(SESSION_NOT_FOUND)이다. 다시 부르지 않고, 시도 기록은 ERROR 하나씩이며 퍼널도 503 미룸 지표도 세지 않는다', async () => {
    const w = await world();
    w.store.refusal = { kind: 'SESSION_ENDED' };
    await rejects(w.run(['A01']), 'SESSION_NOT_FOUND');
    await rejects(w.auto(), 'SESSION_NOT_FOUND');
    expect(w.store.calls).toEqual(['hold', 'autoCursor', 'holdAuto']);
    expect(w.attempts.records.map((x) => [x.mode, x.result, x.seatIds, x.heldAtMs])).toEqual([
      ['PICK', 'ERROR', ['A01'], undefined],
      ['AUTO', 'ERROR', [], undefined],
    ]);
    for (const x of w.attempts.records) hasNoFirstHeld(x);
    expect(w.funnel).toEqual([]);
    expect(w.deferred).toEqual([]);
  });

  test('S-T33 ⑥ FR-010 HL-09 ⑪ 닫힌 목록에 늦게 닿은 홀드는 직접이든 자동이든 아무 좌석도 잡지 않고 401이다. 다른 세션은 그 좌석을 잡는다', async () => {
    const w = await world();
    w.ev().sessionHolds.set('ps-a', { holds: new Map(), first: false, ended: true });
    await rejects(w.run(['A01']), 'SESSION_NOT_FOUND');
    await rejects(w.auto(), 'SESSION_NOT_FOUND');
    expect(w.ev().bits.size).toBe(0);
    expect(w.ev().quota.size).toBe(0);
    expect(w.list('ps-a')).toEqual([]);
    expect((await w.run(['A01'], w.asB)).seatIds).toEqual(['A01']);
  });
});
