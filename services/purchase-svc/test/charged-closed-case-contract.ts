// PRF-175-FIX FX-10(시험 담당 claude-wave-cs-test-prf175fix, 계획 docs/review/plans/PRF-175-FIX.md §1 D10·§4): 닫힌 주문 과금 후보 표(ChargedClosedCaseOutbox)의 계약 시험표.
// 같은 표를 메모리 짝(test/prf175-charged-closed-case.test.ts의 MemoryChargedClosedCases)과 운영 짝(DrizzleChargedClosedCases, test-int/charged-closed-case.int.test.ts)에 돌린다
// (PRF-175 시험 리뷰 TR-04·넘길 결함 10, 안티패턴 TA-C09 '진짜와 짝이 없는 가짜').
// 약속의 출처: ADR-0400 결정 3(주문마다 후보 한 번, 2xx를 받은 행만 연 시각, 한 틱 상한), purchase 0046 charged_closed_order_case(주문 ID 기본 키),
// 포트 주석 src/modules/booking/domain/ports.ts ChargedClosedCaseOutbox(표시 시각·주문 ID 차례, 이미 적혔거나 후보가 아니면 false)와 운영 짝의 입력 검사(UUID·정수 시각·limit ≥ 1).
// 주문 외래 키(없는 주문 23503)는 DB만의 약속이라 운영 짝 시험(TR-04)에만 있다.
import { randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import type { ChargedClosedCaseOutbox } from '../src/modules/booking/index.js';

export interface ChargedClosedCaseContractSubject {
  /** 후보가 없는 저장소(운영 짝은 시험마다 표를 비운 DB) */
  store(): ChargedClosedCaseOutbox;
  /** 후보를 남길 수 있는 주문 ID 하나(운영 짝은 실제 닫힌 주문 행을 넣는다) */
  order(): Promise<string>;
}

const BASE = Date.parse('2026-12-04T10:00:00+09:00');

export function chargedClosedCaseContract(name: string, subject: ChargedClosedCaseContractSubject): void {
  describe(`PRF-175-FIX FX-10 후보 표 계약 시험표(${name})`, () => {
    test(`P-T39 ② PRF-175-FIX FX-10 세부 1 (${name}) 같은 주문은 한 행이다: 두 번째 표시는 false이고 첫 사건 종류·시각이 남는다`, async () => {
      const s = subject.store();
      const a = await subject.order();
      expect(await s.mark({ orderId: a, eventType: 'APPROVED', nowMs: BASE })).toBe(true);
      expect(await s.mark({ orderId: a, eventType: 'AWAITING_DEPOSIT', nowMs: BASE + 5 })).toBe(false);
      expect(await s.pending(10)).toEqual([{ orderId: a, eventType: 'APPROVED' }]);
    });

    test(`P-T39 ② PRF-175-FIX FX-10 세부 2 (${name}) 열지 않은 후보만 표시 시각 차례로 돌려주고, 연 시각은 한 번만 적으며 후보가 아닌 주문은 false다`, async () => {
      const s = subject.store();
      const a = await subject.order();
      const b = await subject.order();
      await s.mark({ orderId: b, eventType: 'AWAITING_DEPOSIT', nowMs: BASE + 10 });
      await s.mark({ orderId: a, eventType: 'APPROVED', nowMs: BASE });
      expect(await s.pending(10)).toEqual([
        { orderId: a, eventType: 'APPROVED' },
        { orderId: b, eventType: 'AWAITING_DEPOSIT' },
      ]);
      expect(await s.markOpened(a, BASE + 1_000)).toBe(true);
      expect(await s.markOpened(a, BASE + 2_000)).toBe(false);
      expect(await s.markOpened(randomUUID(), BASE)).toBe(false);
      expect(await s.pending(10)).toEqual([{ orderId: b, eventType: 'AWAITING_DEPOSIT' }]);
    });

    test(`P-T39 ② PRF-175-FIX FX-10 세부 3 (${name}) 같은 표시 시각의 후보 둘은 주문 ID 차례다(넣은 차례와 상관없다)`, async () => {
      const s = subject.store();
      const [first, second] = [await subject.order(), await subject.order()].sort();
      await s.mark({ orderId: second!, eventType: 'AWAITING_DEPOSIT', nowMs: BASE });
      await s.mark({ orderId: first!, eventType: 'APPROVED', nowMs: BASE });
      expect(await s.pending(10)).toEqual([
        { orderId: first, eventType: 'APPROVED' },
        { orderId: second, eventType: 'AWAITING_DEPOSIT' },
      ]);
    });

    test(`P-T39 ② PRF-175-FIX FX-10 세부 4 (${name}) limit 경계: 1은 한 행(안쪽)이고 0은 RangeError다`, async () => {
      const s = subject.store();
      const a = await subject.order();
      const b = await subject.order();
      await s.mark({ orderId: a, eventType: 'APPROVED', nowMs: BASE });
      await s.mark({ orderId: b, eventType: 'APPROVED', nowMs: BASE + 1 });
      expect(await s.pending(1)).toEqual([{ orderId: a, eventType: 'APPROVED' }]);
      await expect(s.pending(0)).rejects.toBeInstanceOf(RangeError);
    });

    test(`P-T39 ② PRF-175-FIX FX-10 세부 5 (${name}) UUID가 아닌 주문 ID·정수가 아닌 시각의 표시는 RangeError이고 행이 생기지 않는다. 연 표시는 UUID가 아니면 false, 정수 아닌 시각이면 RangeError다`, async () => {
      const s = subject.store();
      const b = await subject.order();
      await expect(s.mark({ orderId: 'order-1', eventType: 'APPROVED', nowMs: BASE })).rejects.toBeInstanceOf(RangeError);
      await expect(s.mark({ orderId: b, eventType: 'APPROVED', nowMs: BASE + 0.5 })).rejects.toBeInstanceOf(RangeError);
      expect(await s.pending(10)).toEqual([]);
      await s.mark({ orderId: b, eventType: 'APPROVED', nowMs: BASE });
      expect(await s.markOpened('order-1', BASE)).toBe(false);
      await expect(s.markOpened(b, BASE + 0.5)).rejects.toBeInstanceOf(RangeError);
      expect(await s.pending(10)).toEqual([{ orderId: b, eventType: 'APPROVED' }]);
    });
  });
}
