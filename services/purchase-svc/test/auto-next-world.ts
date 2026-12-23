// 자동 배정이 다음 쪽을 언제까지 묻고(docs/review/plans/FIX-auto-next-loop-2026-12-23.md §3), 못 찾으면 남은 자리를 어떻게 찾는지
// (docs/review/plans/FIX-auto-leftover-2026-12-23.md §3) 보는 시험의 조립(S-T19).
// 단위 시험은 메모리 저장소, 통합 시험은 실제 Valkey 저장소를 넣는다. 쓰임새(HoldSeats)와 후보 목록은 둘 다 진짜다.
import { randomUUID } from 'node:crypto';
import { type Deadline, type FakeClock, type HotPathMetrics } from '@peaket/platform';
import type { SalePolicyRule } from '@peaket/validation/sale-policy';
import { expect } from 'vitest';
import {
  type AutoCondition,
  autoFingerprint,
  type AutoHoldInput,
  type AutoHoldResult,
  HoldError,
  type HoldFunnel,
  type HoldResponse,
  HoldSeats,
  KEEP_AFTER_SALE_END_MS,
  MemoryPurchaseSessions,
  type MemorySeatDef,
  MemorySeatMap,
  noSeatSignals,
  RecordingHoldAttempts,
  type SeatCallOptions,
  type SeatSignals,
  type SeatStore,
} from '../src/modules/inventory/index.js';

const DAY = 86_400_000;

/** 물은 쪽 하나: [첫 후보 묶음 차례, 묶음 수] */
export type Page = readonly [start: number, count: number];

/**
 * 저장소를 그대로 부르면서 물은 쪽과 비트맵 읽기만 적는다. beforeAsk·afterAsk는 n번째(0부터) 쪽을 묻기 바로 앞·답을 받은 바로 뒤,
 * beforeRead·afterRead는 n번째 비트맵 읽기의 바로 앞·뒤에 다른 요청을 끼워 넣는 자리다(답은 바꾸지 않는다). cursorFails·readFails는 그 읽기의 장애다
 */
class PageRecorder implements SeatStore {
  readonly pages: Page[] = [];
  /** 물은 쪽마다 첫 묶음의 첫 좌석 색인. 좌석이 한 줄이라 연석 묶음에서는 묶음 차례와 같다 */
  readonly firstSeats: number[] = [];
  /** 물은 쪽마다 후보 묶음의 첫 좌석 색인 전부(띄엄띄엄 고른 쪽을 볼 때) */
  readonly groupSeats: number[][] = [];
  /** 물은 쪽마다 후보 묶음이 넘긴 좌석 색인(넘긴 차례 그대로) */
  readonly groupIndexes: number[][][] = [];
  /** 비트맵을 읽을 때마다 그때까지 물은 쪽 수. 첫 값 앞의 쪽은 이어 찾기가 물은 것이다 */
  readonly readAt: number[] = [];
  /** 비트맵 읽기와 쪽 묻기에 넘어온 호출 마감 */
  readonly readOptions: (SeatCallOptions | undefined)[] = [];
  readonly askOptions: (SeatCallOptions | undefined)[] = [];
  cursorFails: Error | undefined;
  readFails: Error | undefined;
  beforeRead: ((n: number) => Promise<void>) | undefined;
  afterRead: ((n: number) => Promise<void>) | undefined;
  beforeAsk: ((n: number, i: AutoHoldInput) => Promise<void>) | undefined;
  afterAsk: ((n: number) => Promise<void>) | undefined;
  constructor(private readonly inner: SeatStore) {}
  hold: SeatStore['hold'] = (i, o) => this.inner.hold(i, o);
  replay: SeatStore['replay'] = (i, o) => this.inner.replay(i, o);
  autoCursor: SeatStore['autoCursor'] = async (eventId, field) => {
    if (this.cursorFails) throw this.cursorFails;
    return this.inner.autoCursor(eventId, field);
  };
  takenSeats: SeatStore['takenSeats'] = async (eventId, o) => {
    const n = this.readAt.length;
    this.readAt.push(this.pages.length);
    this.readOptions.push(o);
    if (this.readFails) throw this.readFails;
    await this.beforeRead?.(n);
    const taken = await this.inner.takenSeats(eventId, o);
    await this.afterRead?.(n);
    return taken;
  };
  openSale: SeatStore['openSale'] = (i) => this.inner.openSale(i);
  async holdAuto(i: AutoHoldInput, o?: SeatCallOptions): Promise<AutoHoldResult> {
    await this.beforeAsk?.(this.pages.length, i);
    this.pages.push([i.cursor, i.groups.length]);
    this.firstSeats.push(i.groups[0]!.seats[0]!.index);
    this.groupSeats.push(i.groups.map((g) => g.seats[0]!.index));
    this.groupIndexes.push(i.groups.map((g) => g.seats.map((s) => s.index)));
    this.askOptions.push(o);
    const r = await this.inner.holdAuto(i, o);
    await this.afterAsk?.(this.pages.length - 1);
    return r;
  }
}

/** 등급 하나의 좌석 한 줄(R0001부터). indexOf는 줄에서 i번째 좌석의 색인, spacing은 이웃한 좌석의 거리다 */
const row = (tierId: string, count: number, indexOf: (i: number) => number, sectionIndex: number, spacing = 1): MemorySeatDef[] =>
  Array.from({ length: count }, (_, i) => ({ seatId: seatId(tierId, i), index: indexOf(i), sectionId: `SEC-${tierId}`, sectionIndex, seatOffset: i * spacing, tierId }));

/** 등급 안 차례(0부터)의 좌석 ID */
export const seatId = (tierId: string, i: number): string => `${tierId}${String(i + 1).padStart(4, '0')}`;

/** 희망 조건: R석 한 장(후보 묶음 하나가 좌석 하나) */
export const ONE: AutoCondition = { firstTierId: 'R', count: 1, wheelchair: false, allowSplit: false };

export interface AutoNextOptions {
  seats: number;
  second?: number;
  auto?: AutoCondition;
  signals?: SeatSignals;
  hotPath?: HotPathMetrics;
  funnel?: HoldFunnel;
  /** 회차의 1인 한도(기본 4) */
  perAccountLimit?: number;
  /** 판매 정책 규칙 */
  salePolicy?: readonly SalePolicyRule[];
  /** 구매 세션의 최대 체류. 주면 받는 층처럼 이미 읽은 세션을 요청(ask)에 함께 넘긴다(시험용 세션 저장소는 이 값을 돌려주지 않는다) */
  maxStayUntilMs?: number;
  /** R석 줄에서 i번째 좌석의 색인(기본은 i). 색인이 띄엄띄엄하거나 거꾸로인 판을 만든다. S석과 함께 쓰지 않는다 */
  seatIndex?: (i: number) => number;
  /** R석이 한 칸씩 떨어져 연석이 하나도 없는 판이다 */
  apart?: boolean;
}

export async function autoNextWorld(store: SeatStore, clock: FakeClock, o: AutoNextOptions) {
  const auto = o.auto ?? ONE;
  const eventId = `ev-next-${randomUUID()}`;
  const saleEndsAtMs = clock.now() + DAY;
  const map = new MemorySeatMap();
  const defs = [...row('R', o.seats, o.seatIndex ?? ((i) => i), 0, o.apart ? 2 : 1), ...row('S', o.second ?? 0, (i) => o.seats + i, 1)];
  const seatCount = Math.max(...defs.map((d) => d.index)) + 1;
  map.put({ eventId, layoutVersion: 'v1', seatCount, perAccountLimit: o.perAccountLimit ?? 4, saleEndsAtMs, ...(o.salePolicy ? { salePolicy: o.salePolicy, saleConfigRev: 1 } : {}) }, defs);
  await store.openSale({ eventId, seatCount, keepUntilMs: saleEndsAtMs + KEEP_AFTER_SALE_END_MS });
  const sessions = new MemoryPurchaseSessions();
  const attempts = new RecordingHoldAttempts();
  const recorder = new PageRecorder(store);
  const watched = new HoldSeats(recorder, map, sessions, attempts, clock, o.signals ?? noSeatSignals, undefined, o.hotPath, map, o.funnel);
  const plain = new HoldSeats(store, map, sessions, new RecordingHoldAttempts(), clock, noSeatSignals, undefined, undefined, map);
  let people = 0;
  /** 새 계정 하나와 그 요청의 멱등 키 */
  const person = () => {
    const n = ++people;
    const accountId = `acct-${eventId}-${n}`;
    const purchaseSessionId = `ps-${eventId}-${n}`;
    sessions.open({ sessionId: purchaseSessionId, accountId, eventId, journeyId: `jny-${n}`, loginSessionId: `ls-${n}`, key: Buffer.alloc(32, 7) });
    return { eventId, accountId, purchaseSessionId, idempotencyKey: randomUUID() };
  };
  return {
    eventId,
    saleEndsAtMs,
    /** 판의 좌석(R석 다음 S석, 좌석 색인 차례) */
    defs,
    attempts,
    recorder,
    /** 공유 커서의 칸 이름 */
    cursorField: autoFingerprint(auto),
    person,
    /** 물은 쪽을 적는 자동 배정 요청 */
    ask: async (who = person(), deadline?: Deadline) => {
      const session = o.maxStayUntilMs === undefined ? undefined : await sessions.get(who.purchaseSessionId);
      return watched.execute({ ...who, body: { auto }, ...(deadline ? { deadline } : {}), ...(session ? { session: { ...session, maxStayUntilMs: o.maxStayUntilMs } } : {}) });
    },
    /** 물은 쪽을 적지 않는 다른 자동 배정 요청. who를 주면 그 사람이 같은 멱등 키로 다시 보낸 요청이다 */
    other: (who = person()) => plain.execute({ ...who, body: { auto } }),
    /** 다른 사람의 직접 선택. who를 주면 그 사람이 그 멱등 키로 고른 것이다 */
    pick: (id: string, who = person()) => plain.execute({ ...who, body: { seatIds: [id] } }),
  };
}

export type AutoNextWorld = Awaited<ReturnType<typeof autoNextWorld>>;

/** 물은 쪽의 시작·개수와, 그 쪽에 실제로 담긴 첫 후보까지 본다 */
export function expectPages(w: AutoNextWorld, pages: readonly Page[]): void {
  expect(w.recorder.pages).toEqual(pages);
  expect(w.recorder.firstSeats).toEqual(pages.map(([start]) => start));
}

/** 409 manual-selection-required로 끝나는지 본다 */
export async function expectManual(p: Promise<HoldResponse>): Promise<void> {
  await expect(p).rejects.toBeInstanceOf(HoldError);
  await expect(p).rejects.toMatchObject({ code: 'MANUAL_SELECTION_REQUIRED' });
}

/** 좌석 비트맵에서 찬 좌석의 색인(0부터 count 앞까지). 없는 바이트는 빈 것이다 */
export const takenIndexes = (taken: Uint8Array, count: number): number[] =>
  Array.from({ length: count }, (_, i) => i).filter((i) => Math.floor((taken[Math.floor(i / 8)] ?? 0) / 2 ** (7 - (i % 8))) % 2 === 1);

/** 비트맵이 want 바이트와 같은지 본다. 끝에 붙은 0 바이트는 있어도 없어도 같은 뜻이다 */
export function expectSameBits(taken: Uint8Array, want: readonly number[]): void {
  const bytes = [...taken];
  while (bytes.length > want.length && bytes.at(-1) === 0) bytes.pop();
  expect(bytes).toEqual([...want]);
}
