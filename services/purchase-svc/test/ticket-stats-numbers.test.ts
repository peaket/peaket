// TR-13: 표 수 조회 purchase DB 어댑터의 bigint 범위 검사(단위, 실제 DB 통합은 test-int/ticket-stats.int.test.ts).
import type { Database } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { DrizzleTicketStats } from '../src/modules/booking/adapters/db/drizzle-ticket-stats.js';

const E1 = '0193a5f0-0000-7000-8000-0000000000e1';
const statsOf = (n: string) =>
  new DrizzleTicketStats({ database: { pool: { query: async () => ({ rows: [{ event_id: E1, n }] }) } } as unknown as Database });

describe('R-T16 ⑯ 표 수 조회 purchase DB 어댑터 숫자 범위', () => {
  test.each([
    ['sold', '-1'],
    ['sold', '1.5'],
    ['sold', '9007199254740992'],
  ] as const)('R-T16 ⑯ sold의 %s=%s는 RangeError다', async (method, value) => {
    await expect(statsOf(value)[method]('2026-12-01')).rejects.toThrow(/표 수가 범위를 벗어났다/);
  });

  test.each([
    ['refunded', '-1'],
    ['refunded', '1.5'],
    ['refunded', '9007199254740992'],
  ] as const)('R-T16 ⑯ refunded의 %s=%s는 RangeError다', async (method, value) => {
    await expect(statsOf(value)[method]('2026-12-01')).rejects.toThrow(/표 수가 범위를 벗어났다/);
  });
});
