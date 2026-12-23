// 주문 생성의 홀드 확인(OrderHoldReader)이 묶인 좌석을 다루는 계약 사례(docs/features/payment.md §2 '홀드 확인', 계획 FIX-hold-overlap-2026-12-23 §3.4 HL-16).
// 메모리 대역(test/order-holds-memory.test.ts)과 실제 Valkey의 Lua(test-int/order-holds.int.test.ts)에 똑같이 돈다.
//
// 결제 접수로 묶인 좌석(pin '1')은 시간이 흐르지 않으므로 만료(exp)와 잡은 시각(heldAt)을 보지 않는다. 승인을 기다리는 동안 회차를 다시 만들면 두 값이 처음과 다를 수 있다.
// 홀드는 실제 홀드 쓰기로 잡고, 묶임과 두 시각만 홀드 Hash의 칸을 직접 고쳐 만든다(Redis TIME은 바꿀 수 없다).
import { uuidv7, systemClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import type { OrderHoldCheck, OrderHoldQuery, OrderHoldReader } from '../src/modules/inventory/index.js';
import { ACCOUNT_B, SEAT_DEFS } from './hold-cases.js';

/** 홀드 Hash에서 이 사례들이 고치는 칸. null이면 그 칸을 지운다 */
export interface HoldFields {
  pin?: '1' | null;
  heldAt?: number;
  exp?: number;
  lim?: number;
  psid?: string;
  kind?: 'FAN' | 'PRIORITY';
}

export interface OrderHoldWorld {
  holds: OrderHoldReader;
  /** 이 홀드를 묻는 질의(회차·구매 세션·계정·holdId) */
  query: OrderHoldQuery;
  /** 저장소의 지금(ms). 실제 Valkey는 다른 시계라 5초까지 다를 수 있다 */
  nowMs: number;
  heldAtMs: number;
  set(seatId: string, fields: HoldFields): Promise<void>;
  /** 이 계정의 우선 구매 보류 하나를 만들고 그 질의를 돌려준다 */
  priority(seatId: string): Promise<OrderHoldQuery>;
}

const MIN = 60_000;
const NOT_FOUND: OrderHoldCheck = { status: 'NOT_FOUND' };
const seatOf = (seatId: string) => {
  const d = SEAT_DEFS.find((x) => x.seatId === seatId)!;
  return { seatId, tierId: d.tierId, sectionId: d.sectionId };
};

/** @param make 좌석을 1인 한도 4로 잡은 구매 세션 하나 */
export function pinnedOrderHoldCases(make: (seatIds: string[]) => Promise<OrderHoldWorld>): void {
  describe('묶인 좌석의 홀드 확인(HL-16)', () => {
    const ids = ['A01', 'A02', 'A03'];
    /** 좌석 셋의 칸을 차례로 고친 홀드. at은 지금 기준의 앞뒤(ms)를 epoch ms로 바꾼다 */
    async function arranged(fields: (at: (ms: number) => number, w: OrderHoldWorld) => HoldFields[]) {
      const w = await make([...ids]);
      for (const [i, f] of fields((ms) => w.nowMs + ms, w).entries()) await w.set(ids[i]!, f);
      return { ...w, limit: () => w.holds.limit({ ...w.query, seatIds: ids }) };
    }
    const ok = (heldAtMs: number): OrderHoldCheck => ({ status: 'OK', kind: 'FAN', heldAtMs, seats: ids.map(seatOf), limit: 4 });

    test('FR-010 HL-16 ① 모두 묶였으면 만료가 지나도 OK이고 1인 한도도 답한다. 묶임을 풀면 같은 홀드가 NOT_FOUND다 [S-T26]', async () => {
      const w = await arranged((at) => ids.map(() => ({ pin: '1' as const, exp: at(-MIN) })));
      expect(await w.holds.check(w.query)).toEqual(ok(w.heldAtMs));
      expect(await w.limit()).toBe(4);
      for (const id of ids) await w.set(id, { pin: null });
      expect(await w.holds.check(w.query)).toEqual(NOT_FOUND);
      expect(await w.limit()).toBeUndefined();
    });

    test('FR-010 HL-16 ② 모두 묶였으면 heldAt이 좌석마다 달라도 OK이고, 답의 heldAt은 가장 이른 값이다(글이 아니라 수로 견준다)', async () => {
      const w = await arranged(() => [{ pin: '1', heldAt: 1_000 }, { pin: '1', heldAt: 999 }, { pin: '1', heldAt: 20_000 }]);
      expect(await w.holds.check(w.query)).toEqual(ok(999));
      expect(await w.limit()).toBe(4);
    });

    test.each([0, 1, 2])('FR-010 HL-16 ③ 묶이지 않은 좌석이 섞이면(%s번째) 답의 heldAt은 그 좌석의 값이다. 묶인 좌석의 지난 만료와 더 이르거나 늦은 heldAt은 보지 않는다', async (free) => {
      const w = await arranged((at, x) => ids.map((_, i) => (i === free ? {} : { pin: '1' as const, exp: at(-MIN), heldAt: x.heldAtMs + (i === (free + 1) % 3 ? -MIN : MIN) })));
      expect(await w.holds.check(w.query)).toEqual(ok(w.heldAtMs));
      expect(await w.limit()).toBe(4);
    });

    test.each([0, 2])('FR-010 HL-16 ④ 묶이지 않은 좌석의 만료가 지났으면(%s번째) 나머지가 묶였어도 NOT_FOUND이고 한도도 답하지 않는다', async (free) => {
      const w = await arranged((at) => ids.map((_, i) => ({ exp: at(-MIN), ...(i === free ? {} : { pin: '1' as const }) })));
      expect(await w.holds.check(w.query)).toEqual(NOT_FOUND);
      expect(await w.limit()).toBeUndefined();
    });

    test.each([0, 1, 2])('FR-010 HL-16 ⑤ 묶이지 않은 좌석끼리 heldAt이 다르면 묶인 좌석이 어디에(%s번째) 있든 NOT_FOUND이고 한도도 답하지 않는다', async (pinned) => {
      const w = await arranged((_at, x) => ids.map((_, i) => (i === pinned ? { pin: '1' as const } : { heldAt: x.heldAtMs - i })));
      expect(await w.holds.check(w.query)).toEqual(NOT_FOUND);
      expect(await w.limit()).toBeUndefined();
    });

    test('FR-010 HL-16 ⑥ 묶여 있어도 남의 계정·다른 구매 세션·다른 holdId로 물으면 NOT_FOUND이고, 홀드 Hash의 구매 세션이나 종류가 다른 좌석이 하나라도 있으면 NOT_FOUND다 [ASVS v5.0.0-8.2.2]', async () => {
      const pinned = () => arranged((at) => ids.map(() => ({ pin: '1' as const, exp: at(-MIN) })));
      const w = await pinned();
      expect((await w.holds.check(w.query)).status).toBe('OK');
      for (const over of [{ accountId: ACCOUNT_B }, { purchaseSessionId: 'ps-other' }, { holdId: uuidv7(systemClock) }]) {
        expect(await w.holds.check({ ...w.query, ...over }), Object.keys(over)[0]).toEqual(NOT_FOUND);
        expect(await w.holds.limit({ ...w.query, ...over, seatIds: ids }), Object.keys(over)[0]).toBeUndefined();
      }
      for (const f of [{ psid: 'ps-other' }, { kind: 'PRIORITY' as const }]) {
        const x = await pinned();
        await x.set('A03', f);
        expect(await x.holds.check(x.query), Object.keys(f)[0]).toEqual(NOT_FOUND);
      }
    });

    test.each(['heldAt', 'exp'] as const)('FR-010 HL-16 ⑦ 묶인 좌석도 시각 글의 모양은 본다: %s이 0 이상 정수가 아니면 PEAKET_CORRUPT_KEY다(NOT_FOUND나 OK로 숨기지 않는다)', async (field) => {
      const w = await arranged(() => [{ pin: '1' }, { pin: '1', [field]: -5 }, { pin: '1' }]);
      await expect(w.holds.check(w.query)).rejects.toThrow(/PEAKET_CORRUPT_KEY/);
    });

    test('FR-010 HL-16 ⑧ 묶인 좌석도 1인 한도(lim)는 서로 같아야 한다', async () => {
      const w = await arranged(() => [{ pin: '1' }, { pin: '1' }, { pin: '1', lim: 2 }]);
      expect(await w.holds.check(w.query)).toEqual(NOT_FOUND);
      expect(await w.limit()).toBeUndefined();
    });

    test('FR-010 HL-16 ⑨ 우선 구매 보류도 결제 접수로 묶였으면 권리 만료가 지나도 OK다', async () => {
      const w = await make([...ids]);
      const q = await w.priority('A09');
      await w.set('A09', { exp: w.nowMs - MIN });
      expect(await w.holds.check(q)).toEqual(NOT_FOUND);
      await w.set('A09', { pin: '1' });
      expect(await w.holds.check(q)).toMatchObject({ status: 'OK', kind: 'PRIORITY', priorityGrantId: q.priorityGrantId, seats: [seatOf('A09')] });
    });
  });
}
