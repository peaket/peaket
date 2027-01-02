import { describe, expect, test } from 'vitest';
import { consumerDatabaseOptions, paymentConsumerDatabaseOptions } from '../src/consumers.js';
import { HOT_CONNECT_TIMEOUT_DEFAULT_MS, HOT_CONNECT_TIMEOUT_ENV, hotConnectTimeoutMsFromEnv, PURCHASE_HOT_POOL_MAX } from '../src/db-pool.js';
import { orderExpiryDatabaseOptions } from '../src/modules/booking/adapters/db/drizzle-order-expiry.js';
import { paymentPullDatabaseOptions } from '../src/modules/booking/adapters/db/drizzle-payment-pull.js';
import { paymentStatusWaitTableDatabaseOptions } from '../src/modules/booking/adapters/db/drizzle-payment-status.js';
import { sagaDatabaseOptions } from '../src/modules/booking/adapters/db/drizzle-saga.js';
import { ticketIssueDatabaseOptions } from '../src/modules/booking/adapters/db/drizzle-ticket-issue.js';
import { saleStateDatabaseOptions } from '../src/modules/inventory/adapters/db/drizzle-event-sale.js';

describe('purchase-svc 핫패스 DB 풀 설정(BAT-034)', () => {
  test('환경 값이 없거나 비면 기본 250ms다', () => {
    expect(HOT_CONNECT_TIMEOUT_DEFAULT_MS).toBe(250);
    expect(hotConnectTimeoutMsFromEnv({})).toBe(250);
    expect(hotConnectTimeoutMsFromEnv({ [HOT_CONNECT_TIMEOUT_ENV]: '' })).toBe(250);
  });

  test('1~5,000의 정수를 받는다', () => {
    expect(hotConnectTimeoutMsFromEnv({ [HOT_CONNECT_TIMEOUT_ENV]: '100' })).toBe(100);
    expect(hotConnectTimeoutMsFromEnv({ [HOT_CONNECT_TIMEOUT_ENV]: '250' })).toBe(250);
    expect(hotConnectTimeoutMsFromEnv({ [HOT_CONNECT_TIMEOUT_ENV]: '5000' })).toBe(5000);
  });

  test('정수가 아니거나 범위 밖이면 시작하지 않는다', () => {
    for (const raw of ['0', '-1', '1.5', 'abc', '5001']) {
      expect(() => hotConnectTimeoutMsFromEnv({ [HOT_CONNECT_TIMEOUT_ENV]: raw })).toThrow(HOT_CONNECT_TIMEOUT_ENV);
    }
  });

  test('ADR0725 파드 하나가 여는 연결은 126개까지다. 바꾸면 docs/data.md §1.1의 셈과 PgBouncer max_client_conn을 함께 본다', () => {
    const pools = [consumerDatabaseOptions, paymentConsumerDatabaseOptions, orderExpiryDatabaseOptions, paymentPullDatabaseOptions, paymentStatusWaitTableDatabaseOptions, sagaDatabaseOptions, ticketIssueDatabaseOptions, saleStateDatabaseOptions].map((of) => of('postgres://x/y').max ?? 10);
    expect(pools.reduce((sum, max) => sum + max, PURCHASE_HOT_POOL_MAX)).toBe(126);
  });
});
