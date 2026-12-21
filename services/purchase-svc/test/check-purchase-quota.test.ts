// 입장 확정 전 1인 한도 확인(purchase-svc gRPC): 좌석맵 판의 perAccountLimit과 purchase_quota.used를 비교하고,
// DrizzleSeatSales.quotaUsed의 읽기와 오류 처리를 고정한다.
import type { Database } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { CheckPurchaseQuota } from '../src/modules/inventory/application/check-purchase-quota.js';
import { DrizzleSeatSales } from '../src/modules/inventory/adapters/db/drizzle-seat-sales.js';

const ACCOUNT = '0190f3a1-7c2e-7a00-8000-0000000000a1';
const EVENT = '0190f3a1-7c2e-7a00-8000-0000000000e1';

describe('CheckPurchaseQuota', () => {
  test('회차 판이 없으면 NOT_READY, purchase_quota 행이 없으면 used 0으로 한도 여유를 답한다', async () => {
    const noConfig = new CheckPurchaseQuota({ config: async () => undefined, quotaUsed: async () => 0 });
    await expect(noConfig.run({ accountId: ACCOUNT, eventId: EVENT })).resolves.toEqual({ kind: 'NOT_READY' });
    const noRow = new CheckPurchaseQuota({ config: async () => ({ perAccountLimit: 4 }), quotaUsed: async () => undefined });
    await expect(noRow.run({ accountId: ACCOUNT, eventId: EVENT })).resolves.toEqual({ kind: 'OK', exhausted: false, limit: 4, used: 0 });
  });

  test('used가 한도에 닿으면 소진, 미만이면 여유가 있다', async () => {
    const make = (used: number) => new CheckPurchaseQuota({ config: async () => ({ perAccountLimit: 2 }), quotaUsed: async () => used });
    await expect(make(1).run({ accountId: ACCOUNT, eventId: EVENT })).resolves.toEqual({ kind: 'OK', exhausted: false, limit: 2, used: 1 });
    await expect(make(2).run({ accountId: ACCOUNT, eventId: EVENT })).resolves.toEqual({ kind: 'OK', exhausted: true, limit: 2, used: 2 });
    await expect(make(3).run({ accountId: ACCOUNT, eventId: EVENT })).resolves.toEqual({ kind: 'OK', exhausted: true, limit: 2, used: 3 });
  });

  test('DrizzleSeatSales.quotaUsed는 purchase_quota.used를 읽고 행이 없으면 undefined, 망가진 값은 던진다', async () => {
    const rows = (list: unknown[]) => ({ db: { execute: async () => ({ rows: list }) } }) as unknown as Database;
    await expect(new DrizzleSeatSales(rows([{ used: 2 }])).quotaUsed({ accountId: ACCOUNT, eventId: EVENT })).resolves.toBe(2);
    await expect(new DrizzleSeatSales(rows([])).quotaUsed({ accountId: ACCOUNT, eventId: EVENT })).resolves.toBeUndefined();
    await expect(new DrizzleSeatSales(rows([{ used: 'bad' }])).quotaUsed({ accountId: ACCOUNT, eventId: EVENT })).rejects.toThrow();
  });
});
