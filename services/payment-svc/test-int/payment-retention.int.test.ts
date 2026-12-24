// F-01-11-s2 OPS-140: 실제 payment DB에서 payment 표 5년 보존 지우기와 payment_maintenance 역할 권한을 본다(Docker 필요).
// 정본: docs/observability.md §5, docs/data.md §2 '큰 원장 표의 보존 삭제', 계획 docs/review/plans/F-01-11-s2.md §3.2·§5(OPS-140-S2-3).
// 실행: pnpm --filter @peaket/payment-svc test:integration test-int/payment-retention.int.test.ts (Docker 엔진 필요, 계획·시험 단계에서는 돌리지 않는다).
import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { createDatabase, ensureOutboxPartitions, fakeClock, maintenanceMetrics, PlatformMetrics, uuidv7, type Database } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { anyRef, erasureFunctionAttempts, erasureFunctionRow, EXPECTED_ERASURE_ATTEMPTS } from '../../../packages/platform/test-int/erasure-function.js';
import { migratePayment } from '../scripts/migrate.mjs';
import { PAYMENT_RETENTION_MS, paymentRetentionTasks } from '../src/maintenance-tasks.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const KST = (iso: string) => Date.parse(`${iso}+09:00`);
const NOW = KST('2026-11-10T04:30:00');
const DAY = 24 * 60 * 60 * 1000;
const OLD_AT = NOW - 6 * 366 * DAY;
const BOUNDARY_AT = NOW - PAYMENT_RETENTION_MS;
const RECENT_AT = NOW - 4 * 366 * DAY;
const at = (ms: number) => uuidv7(fakeClock({ now: ms }));

let pgc: PostgresContainer | undefined;
let admin: Database;
let roleDb: Database;

const ROLE_USER = 'payment_retention_login';

beforeAll(async () => {
  pgc = await startPostgres();
  await migratePayment(pgc.url);
  admin = createDatabase({ url: pgc.url, profile: 'general', max: 4, applicationName: 'payment-retention-it-admin' });
  // 지운 결제의 파기 기록 사건을 넣을 파티션(ADR-0555)
  await ensureOutboxPartitions(admin, fakeClock({ now: NOW }));
  // 정비 역할 권한(services/payment-svc/db/roles.sql)을 실제 DB에 적용한다. 운영 실행기와 같은 파일이다
  await admin.pool.query(readFileSync(new URL('../db/roles.sql', import.meta.url), 'utf8'));
  await admin.pool.query(`CREATE USER ${ROLE_USER} PASSWORD 'peaket-test' NOBYPASSRLS NOSUPERUSER; GRANT payment_maintenance TO ${ROLE_USER}`);
  roleDb = createDatabase({ url: pgc.urlFor(ROLE_USER, 'peaket-test'), profile: 'general', max: 2, applicationName: 'payment-retention-it-role' });
}, 240_000);

afterAll(async () => {
  await Promise.allSettled([roleDb?.close(), admin?.close()]);
  pgc?.stop();
});

/** 결제 하나와 자식 셋(payment_event·payment_confirm_job·payment_cancel)을 만든다 */
async function seedPayment(id: string, madeAt: number): Promise<void> {
  const orderId = randomUUID();
  const eventId = randomUUID();
  const attemptId = randomUUID();
  const when = new Date(madeAt);
  await admin.pool.query(
    `insert into payment (id, order_id, event_id, attempt_id, attempt_no, pg, pg_payment_ref, amount, status, idempotency_key, authenticated_at, created_at, approved_at, status_changed_at)
     values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 1, 'SIMULATOR', $5, 1000, 'APPROVED', $6, $7, $7, $7, $7)`,
    [id, orderId, eventId, attemptId, `retention-${id}`, `confirm-${orderId}`, when],
  );
  await admin.pool.query(
    `insert into payment_event (payment_id, seq, event_key, type, exported, occurred_at)
     values ($1::uuid, 1, $2::uuid, 'APPROVED', true, $3)`,
    [id, randomUUID(), when],
  );
  await admin.pool.query(`insert into payment_confirm_job (payment_id, pg, next_attempt_at, attempts) values ($1::uuid, 'SIMULATOR', $2, 0)`, [id, when]);
  await admin.pool.query(
    `insert into payment_cancel (id, payment_id, idempotency_key, attempt, amount, reason, full_cancel, expected_balance, status, created_at, canceled_at)
     values ($1::uuid, $2::uuid, $3, 0, 1000, 'retention test', true, 1000, 'CANCELED', $4, $4)`,
    [randomUUID(), id, `cancel-${id}`, when],
  );
}

const paymentIds = async (ids: string[]): Promise<string[]> =>
  (await admin.pool.query<{ id: string }>('select id::text as id from payment where id = any($1::uuid[]) order by id', [ids])).rows.map((r) => r.id);

const childCounts = async (ids: string[]): Promise<{ events: number; jobs: number; cancels: number }> => {
  const [events, jobs, cancels] = await Promise.all([
    admin.pool.query<{ n: string }>('select count(*)::text as n from payment_event where payment_id = any($1::uuid[])', [ids]),
    admin.pool.query<{ n: string }>('select count(*)::text as n from payment_confirm_job where payment_id = any($1::uuid[])', [ids]),
    admin.pool.query<{ n: string }>('select count(*)::text as n from payment_cancel where payment_id = any($1::uuid[])', [ids]),
  ]);
  return { events: Number(events.rows[0]!.n), jobs: Number(jobs.rows[0]!.n), cancels: Number(cancels.rows[0]!.n) };
};

describe('F-01-11-s2 OPS-140 payment 보존 지우기(실제 DB)', () => {
  test('[ASVS v5.0.0-13.2.2] V-T32 ⑰ payment 정비 역할은 정해 둔 파기 기록만 Outbox에 적고, 결제 사건을 지어내지 못한다', async () => {
    const c = await roleDb.pool.connect();
    try {
      const at = { clock: fakeClock({ now: NOW }), service: 'payment-svc', target: 'payment', ref: anyRef() };
      expect(await erasureFunctionAttempts(c, at)).toEqual(EXPECTED_ERASURE_ATTEMPTS);
      const { good, rolledBack, committed } = await erasureFunctionRow(c, admin.pool, at);
      expect(rolledBack).toEqual([]);
      expect(committed).toEqual([{ topic: 'audit.data-erased', key: 'payment-svc:payment', record: good }]);
      await admin.pool.query("delete from outbox where topic = 'audit.data-erased'");
    } finally {
      c.release();
    }
  });

  test('OPS-140-S2-3 6년 전 결제와 자식만 지워지고 기한 경계·4년 전은 남으며, payment_maintenance 역할로도 같은 일이 성공한다', async () => {
    const oldId = at(OLD_AT);
    const boundaryId = at(BOUNDARY_AT);
    const recentId = at(RECENT_AT);
    await seedPayment(oldId, OLD_AT);
    await seedPayment(boundaryId, BOUNDARY_AT);
    await seedPayment(recentId, RECENT_AT);

    // 1) 정비 연결(여기서는 관리자)로 정비 시간에 payment-retention을 한 번 돌린다
    const registry = new PlatformMetrics('payment-svc').registry;
    const metrics = maintenanceMetrics(registry, 'payment-svc');
    const [task] = paymentRetentionTasks(admin, fakeClock({ now: NOW }), metrics);
    await expect(task!.run()).resolves.toMatchObject({ stopped: 'done' });
    expect(await paymentIds([oldId, boundaryId, recentId])).toEqual([boundaryId, recentId].sort());
    expect(await childCounts([oldId, boundaryId, recentId])).toEqual({ events: 2, jobs: 2, cancels: 2 });
    // V-T32 ① 지운 결제 ID만 같은 트랜잭션에서 파기 기록으로 남는다
    const recorded = async () => (await admin.pool.query<{ payload: Buffer }>("select payload from outbox where topic = 'audit.data-erased' order by seq")).rows.map((r) => JSON.parse(r.payload.toString()) as { target: string; basis: string; refs: string[] });
    expect(await recorded()).toMatchObject([{ target: 'payment', basis: 'RETENTION_EXPIRED', refs: [oldId] }]);
    const text = await registry.metrics();
    expect(text).toContain('maintenance_retention_incomplete{service="payment-svc",table="payment"} 0');
    expect(text).toContain('maintenance_retention_overdue_seconds{service="payment-svc",table="payment"} 0');

    // 2) 같은 일을 payment_maintenance 역할 연결로 돌린다(권한 시험). 새 6년 전 결제 하나만 지운다
    const roleOldId = at(OLD_AT);
    await seedPayment(roleOldId, OLD_AT);
    const roleRegistry = new PlatformMetrics('payment-svc').registry;
    const [roleTask] = paymentRetentionTasks(roleDb, fakeClock({ now: NOW }), maintenanceMetrics(roleRegistry, 'payment-svc'));
    await expect(roleTask!.run()).resolves.toMatchObject({ stopped: 'done' });
    expect(await paymentIds([roleOldId, boundaryId, recentId])).toEqual([boundaryId, recentId].sort());
    expect(await childCounts([roleOldId, boundaryId, recentId])).toEqual({ events: 2, jobs: 2, cancels: 2 });
    expect((await recorded()).map((r) => r.refs)).toEqual([[oldId], [roleOldId]]);
    const roleText = await roleRegistry.metrics();
    expect(roleText).toContain('maintenance_retention_incomplete{service="payment-svc",table="payment"} 0');
    expect(roleText).toContain('maintenance_retention_overdue_seconds{service="payment-svc",table="payment"} 0');
  }, 60_000);
});
