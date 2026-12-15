// TR-13: 대사 완료 원장 payment DB 어댑터의 bigint 범위 검사(단위, 실제 DB 통합은 test-int/reconciled-ledger-day.int.test.ts).
import type { Database } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { DrizzleReconciledLedger } from '../src/modules/payment/adapters/db/drizzle-reconciled-ledger.js';

const E1 = '0193a5f0-0000-7000-8000-0000000000e1';
const dbOf = (row: Record<string, unknown>) => ({ pool: { query: async () => ({ rows: [row] }) } }) as unknown as Database;
const ledgerOf = (row: Record<string, unknown>) => new DrizzleReconciledLedger({ database: dbOf(row) });

describe('R-T16 ⑭ 대사 완료 원장 payment DB 어댑터 숫자 범위', () => {
  test.each([
    ['approved_count', '-1'],
    ['approved_count', '9007199254740992'],
    ['approved_amount', '-1'],
    ['approved_amount', '9007199254740992'],
    ['refunded_count', '-1'],
    ['refunded_count', '9007199254740992'],
    ['refunded_amount', '-1'],
    ['refunded_amount', '9007199254740992'],
  ] as const)('R-T16 ⑭ %s=%s는 RangeError다', async (field, value) => {
    const row = { event_id: E1, approved_count: '1', approved_amount: '100', refunded_count: '1', refunded_amount: '100', [field]: value };
    await expect(ledgerOf(row).totals('2026-12-01')).rejects.toThrow(/대사 원장 숫자가 범위를 벗어났다/);
  });
});
