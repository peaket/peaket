// FIX-payout-cancel-race J-T46: 지급 건을 적고 닫는 저장소 메서드의 계약을 메모리 저장소로 돈다(시험 담당, 2026-12-14).
// 실제 PostgreSQL 짝은 test-int/settlement-cancel-race.int.test.ts가 같은 사례로 돈다.
import { describe, test } from 'vitest';
import { MemorySettlementStore } from '../src/modules/settlement/index.js';
import { intentCases } from './settlement-payout-intent-contract.js';

describe('FIX-payout-cancel-race J-T46 지급 건을 적고 닫는 저장소 계약(메모리)', () => {
  test.each(intentCases.map((c) => [c.name, c.run] as const))('FIX-payout-cancel-race J-T46 %s', async (_name, run) => {
    const store = new MemorySettlementStore();
    await run(store, async (payoutId) => store.retryAudits.filter((r) => r.payoutId === payoutId).length);
  });
});
