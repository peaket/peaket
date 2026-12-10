// PRF-175-FIX FX-14 세부 8(시험 리뷰 TR-08 반영, 시험 담당 claude-wave-cs-test-prf175fix): 보상 실패 CS 건 후보(order_compensation.failure_case_opened_at)의 계약 시험표.
// 같은 표를 메모리 짝(test/prf175fix-compensation-failure-case.test.ts의 MemoryCompensationJobs)과 운영 짝(DrizzleCompensation, test-int/prf175fix-approval-refund.int.test.ts)에 돌린다
// (안티패턴 TA-C09 '진짜와 짝이 없는 가짜', 같은 묶음 FX-10의 charged-closed-case-contract.ts와 같은 꼴).
// 약속의 출처: ADR-0423 결정 9(FAILED이면서 건을 열지 않은 행만 후보, 2xx를 받은 행만 연 시각을 한 번, 한 틱 상한), 계획 §3 'purchase D14'(pendingFailureCases(limit)·markFailureCaseOpened(orderId, nowMs)),
// 시험이 정한 모양(답 { orderId, failedAtMs }[], FAILED 시각 차례·같으면 주문 ID 차례, limit < 1은 RangeError — FX-10 후보 표와 같은 규칙).
import { describe, expect, test } from 'vitest';

/** 보상 실패 후보 저장소의 두 면(구현 전이라 booking 포트 이름 대신 모양으로 묶는다) */
export interface CompensationFailureCaseStore {
  pendingFailureCases(limit: number): Promise<readonly { readonly orderId: string; readonly failedAtMs: number }[]>;
  markFailureCaseOpened(orderId: string, nowMs: number): Promise<boolean>;
}

export interface CompensationFailureContractSubject {
  /** 보상 행이 없는 저장소(운영 짝은 시험마다 표를 비운 DB) */
  store(): CompensationFailureCaseStore;
  /** 그 상태의 보상 행 하나를 만들고 주문 ID를 돌려준다. FAILED면 실패를 쓴 시각이 atMs다 */
  seed(status: 'STARTED' | 'FENCED' | 'COMPENSATED' | 'FAILED', atMs: number): Promise<string>;
}

const BASE = Date.parse('2026-12-04T10:00:00+09:00');

export function compensationFailureContract(name: string, subject: CompensationFailureContractSubject): void {
  describe(`PRF-175-FIX FX-14 보상 실패 후보 계약 시험표(${name})`, () => {
    test(`P-T39 ③ PRF-175-FIX FX-14 세부 8 (${name}) FAILED이면서 건을 열지 않은 행만 후보이고(STARTED·FENCED·COMPENSATED 제외) FAILED 시각 차례이며, 연 시각은 한 번만 적고 비FAILED·없는 주문은 false다`, async () => {
      const s = subject.store();
      const started = await subject.seed('STARTED', BASE - 5_000);
      await subject.seed('FENCED', BASE - 4_000);
      const compensated = await subject.seed('COMPENSATED', BASE - 3_000);
      const later = await subject.seed('FAILED', BASE - 1_000);
      const earlier = await subject.seed('FAILED', BASE - 2_000);
      expect(await s.pendingFailureCases(10)).toEqual([
        { orderId: earlier, failedAtMs: BASE - 2_000 },
        { orderId: later, failedAtMs: BASE - 1_000 },
      ]);
      expect(await s.markFailureCaseOpened(earlier, BASE)).toBe(true);
      expect(await s.markFailureCaseOpened(earlier, BASE + 1_000)).toBe(false);
      expect(await s.markFailureCaseOpened(started, BASE)).toBe(false);
      expect(await s.markFailureCaseOpened(compensated, BASE)).toBe(false);
      expect(await s.markFailureCaseOpened('0194f175-0000-7000-8000-0000000000ff', BASE)).toBe(false);
      expect(await s.pendingFailureCases(10)).toEqual([{ orderId: later, failedAtMs: BASE - 1_000 }]);
    });

    test(`P-T39 ③ PRF-175-FIX FX-14 세부 8 (${name}) 같은 FAILED 시각의 후보 둘은 주문 ID 차례이고, limit 1은 한 행(안쪽)·0은 RangeError다`, async () => {
      const s = subject.store();
      const [first, second] = [await subject.seed('FAILED', BASE), await subject.seed('FAILED', BASE)].sort();
      expect(await s.pendingFailureCases(10)).toEqual([
        { orderId: first, failedAtMs: BASE },
        { orderId: second, failedAtMs: BASE },
      ]);
      expect(await s.pendingFailureCases(1)).toEqual([{ orderId: first, failedAtMs: BASE }]);
      await expect(s.pendingFailureCases(0)).rejects.toBeInstanceOf(RangeError);
    });
  });
}
