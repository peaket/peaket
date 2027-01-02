// 파드 하나가 payment DB에 여는 연결의 합(ADR-0725, docs/data.md §1.1)
import { expect, test } from 'vitest';
import { PAYMENT_BATCH_POOL_MAX, PAYMENT_HOT_POOL_MAX } from '../src/config.js';
import { confirmRunnerDatabaseOptions } from '../src/modules/payment/adapters/db/drizzle-confirm-jobs.js';
import { webhookDatabaseOptions } from '../src/modules/payment/adapters/db/drizzle-webhook-store.js';

test('ADR0725 파드 하나가 여는 연결은 64개까지다. 바꾸면 docs/data.md §1.1의 셈과 PgBouncer max_client_conn을 함께 본다', () => {
  const url = 'postgres://x/y';
  const sum = PAYMENT_HOT_POOL_MAX + PAYMENT_BATCH_POOL_MAX + (confirmRunnerDatabaseOptions(url).max ?? 10) + (webhookDatabaseOptions(url).max ?? 10);
  expect(sum).toBe(64);
});
