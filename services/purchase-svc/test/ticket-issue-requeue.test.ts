// F-06-3 T3: 발권 큐 다시 넣기 저장소 시험. SQL은 실제 DB 없이 pool.query 대역으로 모양과 분기를 본다.
import { describe, expect, test } from 'vitest';
import { DrizzleTicketIssueRequeue } from '../src/modules/booking/adapters/db/drizzle-ticket-issue-requeue.js';

const orderId = '01900000-0000-7000-8000-0000000000aa';

function fake(updateCount: number, selectCount: number, row: Record<string, unknown> = {}) {
  const calls: { sql: string; params: unknown[] }[] = [];
  let n = 0;
  const database = {
    pool: {
      query: async (sql: string, params: unknown[]) => {
        calls.push({ sql, params });
        n += 1;
        return { rowCount: n === 1 ? updateCount : selectCount, rows: n === 1 ? [] : [row] };
      },
    },
  };
  return { calls, db: new DrizzleTicketIssueRequeue(database as never) };
}

describe('F-06-3 T3 DrizzleTicketIssueRequeue', () => {
  test('APPROVED 주문의 큐 행을 지금으로 당기면 ok이고 SQL은 APPROVED만 본다', async () => {
    const { calls, db } = fake(1, 0);
    await expect(db.requeue(orderId)).resolves.toBe('ok');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.sql).toContain('next_attempt_at = now()');
    expect(calls[0]!.sql).toContain("o.status = 'APPROVED'");
    expect(calls[0]!.sql).toContain('j.lease_until is null or j.lease_until < now()');
    expect(calls[0]!.params).toEqual([orderId]);
  });

  test('큐 행은 있으나 APPROVED가 아니면 not-approved, 행이 없으면 not-found다', async () => {
    const { db: notApproved } = fake(0, 1, { status: 'CONFIRMED' });
    await expect(notApproved.requeue(orderId)).resolves.toBe('not-approved');
    const { db: missing } = fake(0, 0);
    await expect(missing.requeue(orderId)).resolves.toBe('not-found');
  });

  test('APPROVED이고 실행기가 임대를 쥐고 있으면 건드리지 않고 ok다(중복 실행 방지)', async () => {
    const { db } = fake(0, 1, { status: 'APPROVED', lease_until: new Date(Date.now() + 30_000) });
    await expect(db.requeue(orderId)).resolves.toBe('ok');
  });

  test('UUID가 아닌 주문 ID는 DB에 가지 않고 not-found다', async () => {
    const { calls, db } = fake(1, 0);
    await expect(db.requeue('../etc/passwd')).resolves.toBe('not-found');
    expect(calls).toHaveLength(0);
  });
});
