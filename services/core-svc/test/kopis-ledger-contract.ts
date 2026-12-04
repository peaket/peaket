// 원장 읽기 포트 ReconciledLedger의 계약 시험 묶음(R-T16 ③, ADR-0433 결정 2, 계획 docs/review/plans/F-07-16.md §5 '시험 안티패턴').
// 지금은 메모리 대역(MemoryReconciledLedger)만 돈다. 실제 원장 어댑터(남긴 몫 G-1)가 생기면 그 어댑터도 같은 묶음을 통합 시험에서 돈다(행동 짝).
// make()는 시험마다 새 원장과, 그날 대사를 '모든 결제사에서 끝남'으로 만드는 씨앗 함수를 준다.
import { describe, expect, test } from 'vitest';
import type { LedgerDayTotals, ReconciledLedger } from '../src/modules/kopis/index.js';

export interface LedgerUnderTest {
  ledger: ReconciledLedger;
  /** 그날 대사를 끝내고 회차별 합을 둔다 */
  reconcile(reportDate: string, events: readonly LedgerDayTotals[]): Promise<void>;
}

const E1 = '0193a5f0-0000-7000-8000-0000000000e1';
const E2 = '0193a5f0-0000-7000-8000-0000000000e2';
const t = (eventId: string, approvedAmount: number): LedgerDayTotals => ({
  eventId,
  approvedCount: 2,
  ticketCount: 4,
  approvedAmount,
  refundedCount: 1,
  refundedTicketCount: 1,
  refundedAmount: 50_000,
});

export function describeReconciledLedgerContract(label: string, make: () => Promise<LedgerUnderTest>): void {
  describe(`R-T16 ③ 원장 읽기 포트 계약(${label})`, () => {
    test('R-T16 ③ 대사가 끝나지 않은 날은 PENDING이다', async () => {
      const u = await make();
      expect(await u.ledger.day('2026-12-01')).toEqual({ status: 'PENDING' });
    });

    test('R-T16 ③ 대사가 끝난 날은 RECONCILED와 회차별 합을 그대로 준다(다른 날은 여전히 PENDING)', async () => {
      const u = await make();
      await u.reconcile('2026-12-01', [t(E1, 200_000), t(E2, 330_000)]);
      const day = await u.ledger.day('2026-12-01');
      expect(day.status).toBe('RECONCILED');
      const events = day.status === 'RECONCILED' ? [...day.events].sort((a, b) => a.eventId.localeCompare(b.eventId)) : [];
      expect(events).toEqual([t(E1, 200_000), t(E2, 330_000)]);
      expect(await u.ledger.day('2026-12-02')).toEqual({ status: 'PENDING' });
    });

    test('R-T16 ③ 대사가 끝났는데 판매가 없던 날은 RECONCILED와 빈 목록이다', async () => {
      const u = await make();
      await u.reconcile('2026-12-03', []);
      expect(await u.ledger.day('2026-12-03')).toEqual({ status: 'RECONCILED', events: [] });
    });
  });
}
