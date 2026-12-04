// F-05-11-merge 계정 병합 읽기 포트 계약 — 메모리 짝(MemoryAccountMergeReads, T6). 같은 계약을 실제 PostgreSQL 어댑터에
// test-int/account-merge-reads.int.test.ts(T7)가 돌린다. 계획 docs/review/plans/F-05-11-merge.md §4·§5.
import { MemoryAccountMergeReads } from '../src/modules/ticket/adapters/memory-account-merge-reads.js';
import { accountMergeReadsContract } from './account-merge-reads-contract.js';

accountMergeReadsContract('메모리', 'T6', async () => {
  const reads = new MemoryAccountMergeReads();
  return {
    reads,
    putTicket: async (t) => {
      reads.putTicket({ ...t });
    },
    putEntryClose: async (eventId, closedAtMs) => {
      reads.putEntryClose(eventId, closedAtMs);
    },
  };
});
