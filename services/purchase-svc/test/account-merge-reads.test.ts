// F-05-11-merge-purchase 계정 병합 읽기 포트 계약 — 메모리 짝(MemoryAccountMergeReads, T8). 같은 계약을 실제 PostgreSQL 어댑터에
// test-int/account-merge-reads.int.test.ts(T9)가 돌린다. 계획 docs/review/plans/F-05-11-merge-purchase.md §4·§5 T8.
import { MemoryAccountMergeReads } from '../src/modules/booking/adapters/memory-account-merge-reads.js';
import { accountMergeReadsContract } from './account-merge-reads-contract.js';

accountMergeReadsContract('메모리', 'T8', async () => {
  const reads = new MemoryAccountMergeReads();
  return {
    reads,
    putHold: async (h) => {
      reads.putHold({ ...h });
    },
    putOrder: async (o) => {
      reads.putOrder({ ...o });
    },
  };
});
