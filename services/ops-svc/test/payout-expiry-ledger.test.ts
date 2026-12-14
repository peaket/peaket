// F-06-3 IR-02 U-19: 지급 만료 시도 원장의 메모리 구현이 공용 계약 사례를 지킨다(시험 담당, 2026-12-14).
// 같은 사례를 실제 PostgreSQL 원장이 test-int/payout-expiry-unknown.int.test.ts I-02에서 돈다.
import { describe, expect, test } from 'vitest';
import { MemoryPayoutApprovalStore } from '../src/modules/payouts/index.js';
import { ledgerCases } from './payout-expiry-ledger-contract.js';

describe('F-06-3 IR-02 만료 시도 원장(메모리)', () => {
  test('F-06-3 IR-02 J-T44 ③ U-19 공용 계약 사례가 비어 있지 않다', () => {
    expect(ledgerCases).toHaveLength(16);
  });

  test.each(ledgerCases)('F-06-3 IR-02 J-T44 ③ U-19 $name', async ({ run }) => {
    await run(new MemoryPayoutApprovalStore());
  });
});
