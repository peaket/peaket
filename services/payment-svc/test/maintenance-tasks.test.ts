// F-01-11-s2 OPS-140: payment-svc 보존 지우기(payment 표 5년) 스펙과 지표 배선.
// 정본: docs/observability.md §5 '정비 잡이 날마다 돌고 지난 행·파티션이 지워진다', docs/data.md §2 '큰 원장 표의 보존 삭제'.
// 실제 DB 삭제·권한은 test-int/payment-retention.int.test.ts(Docker)가 본다. 여기는 가짜 DB로 스펙·지표만 본다.
import { fakeClock, maintenanceMetrics, PlatformMetrics, type Database } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { PAYMENT_RETENTION_MS, PAYMENT_RETENTION_SPEC, paymentRetentionTasks } from '../src/maintenance-tasks.js';

const KST = (iso: string) => Date.parse(`${iso}+09:00`);

/** 지울 행도, 남은 행도 없는 DB(deleteExpiredRows는 트랜잭션에서 0행, overdue는 db에서 0행) */
const emptyDb = (): Database =>
  ({
    transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn({ execute: async () => ({ rows: [] }) }),
    db: { execute: async () => ({ rows: [] }) },
  }) as unknown as Database;

describe('F-01-11-s2 OPS-140 payment 보존', () => {
  test('OPS-140-S2-2 payment 보존 스펙은 표 payment·자식 셋·5×366일이고 작업 이름은 payment-retention·window다', async () => {
    expect(PAYMENT_RETENTION_MS).toBe(5 * 366 * 24 * 60 * 60 * 1000);
    expect(PAYMENT_RETENTION_SPEC).toEqual({
      table: 'payment',
      children: [
        { table: 'payment_event', column: 'payment_id' },
        { table: 'payment_confirm_job', column: 'payment_id' },
        { table: 'payment_cancel', column: 'payment_id' },
      ],
      retentionMs: PAYMENT_RETENTION_MS,
    });

    const registry = new PlatformMetrics('payment-svc').registry;
    const metrics = maintenanceMetrics(registry, 'payment-svc');
    const tasks = paymentRetentionTasks(emptyDb(), fakeClock({ now: KST('2026-11-10T04:30:00') }), metrics);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({ name: 'payment-retention', when: 'window' });

    // 정비 시간에 한 번 돌면 payment 표 라벨로 두 지표가 나온다(지울 행이 없으므로 0)
    await expect(tasks[0]!.run()).resolves.toMatchObject({ deleted: 0, stopped: 'done' });
    const text = await registry.metrics();
    expect(text).toContain('maintenance_retention_incomplete{service="payment-svc",table="payment"} 0');
    expect(text).toContain('maintenance_retention_overdue_seconds{service="payment-svc",table="payment"} 0');
  });
});
