// 주문 생성의 홀드 확인 시험 대역(OrderHoldReader, BUILD_ORDER PRF-161). RedisOrderHolds·ORDER_HOLD_LUA(order-hold-lua.ts)와 같은 계약을 따른다:
// 같은 사례에서 같은 결과를 낸다. 시각은 주입 Clock(Redis TIME 대신)이다.
import type { Clock } from '@peaket/platform';
import { heldSeatIdsOf, MAX_SEATS, type SeatRef } from '../domain/hold.js';
import type { OrderHoldCheck, OrderHoldLimitQuery, OrderHoldQuery, OrderHoldReader, SeatCallOptions, SeatMap } from '../domain/ports.js';
import type { MemoryHoldHash, MemorySeatEvent, MemorySeatStore } from './memory-seat-store.js';
import { SaleConfigUnavailable } from '../domain/sale-config.js';
import { heldSeatOf, orderHoldQueryShaped } from './redis-order-holds.js';
import { seatKeys } from './redis-seat-store.js';

export interface MemoryOrderHoldsDeps {
  /** 구매 세션의 홀드 좌석 목록·홀드 Hash·세대 키(db.peek(eventId)의 sessionHolds·holds·epoch) */
  seats: MemorySeatStore;
  seatMap: SeatMap;
  clock: Clock;
  /** 있으면 check가 이 오류를 던지는 대신 STORE_UNAVAILABLE로 답한다(좌석 Redis 장애 흉내) */
  unavailable?: () => boolean;
}

const NOT_FOUND: OrderHoldCheck = { status: 'NOT_FOUND' };
const STORE_UNAVAILABLE: OrderHoldCheck = { status: 'STORE_UNAVAILABLE' };

/** 홀드 Hash의 시각 칸이 0 이상 안전한 정수인가(Lua의 '앞 0 없는 0 이상 10진 정수 글'과 같은 뜻) */
const isMs = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

/** 홀드가 이 질의의 것인가. 일반 홀드는 FAN·세션 일치, 우선 구매 보류는 PRIORITY·권리 ID 일치(psid는 빈 글, GAT-135) */
function isHoldOf(h: MemoryHoldHash, q: OrderHoldQuery): boolean {
  if (h.holdId !== q.holdId || h.owner !== q.accountId) return false;
  if (q.priorityGrantId !== undefined) return h.kind === 'PRIORITY' && h.priorityGrantId === q.priorityGrantId;
  return h.psid === q.purchaseSessionId && h.kind === 'FAN';
}

/**
 * 차례는 RedisOrderHolds와 같다: 모양 → 회차 db의 epoch 없음 STORE_UNAVAILABLE → 목록 sessionHolds.get(구매 세션 ID)의 holds.get(holdId)(없으면 NOT_FOUND. 우선 구매 보류는 앞의 둘을 건너뛴다) → seatMap(config가 없거나 판매 설정을 읽지 못함 STORE_UNAVAILABLE, 좌석 없음 NOT_FOUND)
 * → 회차 db의 epoch 없음 STORE_UNAVAILABLE → 좌석마다 holds.get(색인)의 holdId·owner·psid가 같고 kind가 FAN이며 exp > clock.now()이고 heldAt이 모두 같으면 OK(heldAt), 아니면 NOT_FOUND.
 * 묶인 좌석(pin)은 exp와 heldAt을 견주지 않는다(모두 묶였으면 답의 heldAt은 가장 이른 값).
 * 시각 칸이 망가졌으면 'PEAKET_CORRUPT_KEY {그 hold 키}' Error다(Lua와 같은 차례: 칸 없음·주인 다름 → 형식 → 만료 → heldAt 다름). 아무것도 바꾸지 않는다
 */
export class MemoryOrderHolds implements OrderHoldReader {
  constructor(private readonly deps: MemoryOrderHoldsDeps) {}

  /** 홀드 Hash의 lim(1인 한도). 구매 세션 목록 없이 주문 좌석의 Hash만 읽는다(BAT-051) */
  async limit(q: OrderHoldLimitQuery, _o?: SeatCallOptions): Promise<number | undefined> {
    if (!orderHoldQueryShaped({ eventId: q.eventId, accountId: q.accountId, purchaseSessionId: q.purchaseSessionId, holdId: q.holdId })) return undefined;
    if (!Array.isArray(q.seatIds) || q.seatIds.length < 1 || q.seatIds.length > MAX_SEATS) return undefined;
    const refs = await this.deps.seatMap.resolve(q.eventId, q.seatIds);
    if (refs.some((r) => r === undefined)) return undefined;
    const ev = this.deps.seats.db.peek(q.eventId);
    if (!ev?.epoch) return undefined;
    return this.#heldOf(ev, q, refs as SeatRef[])?.limit;
  }

  /** ORDER_HOLD_LUA의 좌석 확인(검사 2). check와 limit이 같은 Lua를 쓰는 것처럼 이 함수 하나로 본다. 아니면(NOT_FOUND) undefined */
  #heldOf(ev: MemorySeatEvent, q: OrderHoldQuery, seats: readonly SeatRef[]): { heldAt: number; limit: number | undefined } | undefined {
    const now = this.deps.clock.now();
    let heldAt: number | undefined;
    let pinnedAt: number | undefined;
    let limit: number | undefined;
    for (const s of seats) {
      const h = ev.holds.get(s.index);
      if (!h) return undefined;
      if (!isHoldOf(h, q)) return undefined;
      const corrupt = (): Error => new Error(`PEAKET_CORRUPT_KEY ${seatKeys.hold(q.eventId, s.index)}`);
      if (!isMs(h.heldAt) || !isMs(h.exp)) throw corrupt();
      if (h.pin === '1') {
        // 묶인 좌석은 만료도 다른 좌석과의 heldAt 차이도 보지 않는다
        pinnedAt = Math.min(pinnedAt ?? h.heldAt, h.heldAt);
      } else {
        if (h.exp <= now) return undefined;
        if (heldAt === undefined) heldAt = h.heldAt;
        else if (heldAt !== h.heldAt) return undefined;
      }
      if (h.lim !== undefined) {
        if (!Number.isSafeInteger(h.lim) || h.lim < 1) throw corrupt();
        if (limit === undefined) limit = h.lim;
        else if (limit !== h.lim) return undefined;
      }
    }
    return { heldAt: (heldAt ?? pinnedAt)!, limit };
  }

  async check(q: OrderHoldQuery, _o?: SeatCallOptions): Promise<OrderHoldCheck> {
    if (!orderHoldQueryShaped(q)) return NOT_FOUND;
    if (this.deps.unavailable?.()) return STORE_UNAVAILABLE;
    const priority = q.priorityGrantId !== undefined;
    if (priority && (q.holdId !== q.priorityGrantId || q.prioritySeatId === undefined)) return NOT_FOUND;
    let seatIds: readonly string[];
    if (priority) {
      seatIds = [q.prioritySeatId!];
    } else {
      // 목록 읽기 Lua처럼 세대 키부터 본다: 회차 슬롯을 잃고 다시 만드는 중이면 목록이 비어 보여도 없는 홀드가 아니다
      const slot = this.deps.seats.db.peek(q.eventId);
      if (!slot?.epoch) return STORE_UNAVAILABLE;
      const listed = slot.sessionHolds.get(q.purchaseSessionId)?.holds.get(q.holdId);
      if (listed === undefined) return NOT_FOUND;
      // Redis 칸과 같은 글로 이어 같은 규칙으로 나눈다(망가진 목록은 Error)
      seatIds = heldSeatIdsOf(listed.join(','));
    }
    try {
      if (!(await this.deps.seatMap.config(q.eventId))) return STORE_UNAVAILABLE;
    } catch (e) {
      if (e instanceof SaleConfigUnavailable) return STORE_UNAVAILABLE;
      throw e;
    }
    const refs = await this.deps.seatMap.resolve(q.eventId, seatIds);
    if (refs.some((r) => r === undefined)) return NOT_FOUND;
    const seats = refs as SeatRef[];
    const ev = this.deps.seats.db.peek(q.eventId);
    if (!ev?.epoch) return STORE_UNAVAILABLE;
    const held = this.#heldOf(ev, q, seats);
    if (!held) return NOT_FOUND;
    return {
      status: 'OK',
      heldAtMs: held.heldAt,
      seats: seats.map(heldSeatOf),
      ...(held.limit !== undefined ? { limit: held.limit } : {}),
      kind: priority ? 'PRIORITY' : 'FAN',
      ...(priority ? { priorityGrantId: q.priorityGrantId } : {}),
    };
  }
}
