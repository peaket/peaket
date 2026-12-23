// 자동 배정이 다음 쪽을 언제까지 묻는지 보는 시험의 조립(S-T19, docs/review/plans/FIX-auto-next-loop-2026-12-23.md §3).
// 단위 시험은 메모리 저장소, 통합 시험은 실제 Valkey 저장소를 넣는다. 쓰임새(HoldSeats)와 후보 목록은 둘 다 진짜다.
import { randomUUID } from 'node:crypto';
import { type FakeClock } from '@peaket/platform';
import { expect } from 'vitest';
import {
  type AutoCondition,
  autoFingerprint,
  type AutoHoldInput,
  type AutoHoldResult,
  HoldError,
  type HoldResponse,
  HoldSeats,
  KEEP_AFTER_SALE_END_MS,
  MemoryPurchaseSessions,
  type MemorySeatDef,
  MemorySeatMap,
  noSeatSignals,
  RecordingHoldAttempts,
  type SeatCallOptions,
  type SeatStore,
} from '../src/modules/inventory/index.js';

const DAY = 86_400_000;

/** 물은 쪽 하나: [첫 후보 묶음 차례, 묶음 수] */
export type Page = readonly [start: number, count: number];

/** 저장소를 그대로 부르면서 물은 쪽만 적는다. beforeAsk·afterAsk는 n번째(0부터) 쪽을 묻기 바로 앞·답을 받은 바로 뒤에 다른 요청을 끼워 넣는 자리다(답은 바꾸지 않는다) */
class PageRecorder implements SeatStore {
  readonly pages: Page[] = [];
  /** 물은 쪽마다 첫 묶음의 첫 좌석 색인. 좌석이 한 줄이라 연석 묶음에서는 묶음 차례와 같다 */
  readonly firstSeats: number[] = [];
  beforeAsk: ((n: number) => Promise<void>) | undefined;
  afterAsk: ((n: number) => Promise<void>) | undefined;
  constructor(private readonly inner: SeatStore) {}
  hold: SeatStore['hold'] = (i, o) => this.inner.hold(i, o);
  replay: SeatStore['replay'] = (i, o) => this.inner.replay(i, o);
  autoCursor: SeatStore['autoCursor'] = (eventId, field) => this.inner.autoCursor(eventId, field);
  openSale: SeatStore['openSale'] = (i) => this.inner.openSale(i);
  async holdAuto(i: AutoHoldInput, o?: SeatCallOptions): Promise<AutoHoldResult> {
    await this.beforeAsk?.(this.pages.length);
    this.pages.push([i.cursor, i.groups.length]);
    this.firstSeats.push(i.groups[0]!.seats[0]!.index);
    const r = await this.inner.holdAuto(i, o);
    await this.afterAsk?.(this.pages.length - 1);
    return r;
  }
}

/** 등급 하나의 좌석 한 줄(R0001부터) */
const row = (tierId: string, count: number, from: number, sectionIndex: number): MemorySeatDef[] =>
  Array.from({ length: count }, (_, i) => ({ seatId: seatId(tierId, i), index: from + i, sectionId: `SEC-${tierId}`, sectionIndex, seatOffset: i, tierId }));

/** 등급 안 차례(0부터)의 좌석 ID */
export const seatId = (tierId: string, i: number): string => `${tierId}${String(i + 1).padStart(4, '0')}`;

/** 희망 조건: R석 한 장(후보 묶음 하나가 좌석 하나) */
export const ONE: AutoCondition = { firstTierId: 'R', count: 1, wheelchair: false, allowSplit: false };

export async function autoNextWorld(store: SeatStore, clock: FakeClock, o: { seats: number; second?: number; auto?: AutoCondition }) {
  const auto = o.auto ?? ONE;
  const eventId = `ev-next-${randomUUID()}`;
  const saleEndsAtMs = clock.now() + DAY;
  const seatCount = o.seats + (o.second ?? 0);
  const map = new MemorySeatMap();
  map.put({ eventId, layoutVersion: 'v1', seatCount, perAccountLimit: 4, saleEndsAtMs }, [...row('R', o.seats, 0, 0), ...row('S', o.second ?? 0, o.seats, 1)]);
  await store.openSale({ eventId, seatCount, keepUntilMs: saleEndsAtMs + KEEP_AFTER_SALE_END_MS });
  const sessions = new MemoryPurchaseSessions();
  const attempts = new RecordingHoldAttempts();
  const recorder = new PageRecorder(store);
  const watched = new HoldSeats(recorder, map, sessions, attempts, clock, noSeatSignals, undefined, undefined, map);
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
    attempts,
    recorder,
    /** 공유 커서의 칸 이름 */
    cursorField: autoFingerprint(auto),
    person,
    /** 물은 쪽을 적는 자동 배정 요청 */
    ask: (who = person()) => watched.execute({ ...who, body: { auto } }),
    /** 물은 쪽을 적지 않는 다른 자동 배정 요청. who를 주면 그 사람이 같은 멱등 키로 다시 보낸 요청이다 */
    other: (who = person()) => plain.execute({ ...who, body: { auto } }),
    /** 다른 사람의 직접 선택 */
    pick: (id: string) => plain.execute({ ...person(), body: { seatIds: [id] } }),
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
