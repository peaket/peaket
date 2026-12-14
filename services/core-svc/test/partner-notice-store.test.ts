// F-06-3-notice N-T38 C-14: 파트너 알림 원장의 메모리 구현이 공용 계약 사례를 지킨다(시험 담당, 2026-12-14).
// 같은 사례를 실제 PostgreSQL 원장이 test-int/notify-partner.int.test.ts에서 돈다.
import { randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { MemoryPartnerNoticeStore } from '../src/modules/notify/index.js';
import { partnerNoticeCases } from './partner-notice-store-contract.js';

describe('F-06-3 NOTICE N-T38 파트너 알림 원장(메모리)', () => {
  test('F-06-3 NOTICE N-T38 ① C-14 공용 계약 사례가 비어 있지 않다', () => {
    expect(partnerNoticeCases).toHaveLength(7);
  });

  test.each(partnerNoticeCases)('F-06-3 NOTICE N-T38 ①②③ C-14 $name', async ({ run }) => {
    const store = new MemoryPartnerNoticeStore();
    await run({
      store,
      seller: async (email) => {
        const id = randomUUID();
        store.emails.set(id, email);
        return id;
      },
    });
  });
});
