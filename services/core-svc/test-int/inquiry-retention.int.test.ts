// FR-069 보관 기간이 지난 문의 지우기(실제 PostgreSQL 18, 정비 역할 core_maintenance의 연결, ADR-0551, 이행 0110·0111).
import { createDatabase, type Database, systemClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { caseRequestFor, DrizzleInquiryRetentionStore, DrizzleInquiryStore, firstInquiryMessage, newInquiry, type InquiryCategory } from '../src/modules/support/index.js';
import { startPostgres, type PostgresContainer } from './postgres.js';
import { loginFor } from './roles.js';

let container: PostgresContainer;
let admin: Database;
let app: Database;
let maint: Database;
let store: DrizzleInquiryStore;
const NOW = Date.now();

beforeAll(async () => {
  container = await startPostgres();
  await migrateCore(container.url);
  admin = createDatabase({ url: container.url, applicationName: 'core-svc-inquiry-retention-int', max: 2 });
  app = await loginFor(admin, container, 'core_app_inquiry_retention', 'core_app', 2);
  maint = await loginFor(admin, container, 'core_maintenance_inquiry_retention', 'core_maintenance', 2);
  store = new DrizzleInquiryStore(app, systemClock);
}, 180_000);
afterAll(async () => {
  await maint?.close();
  await app?.close();
  await admin?.close();
  container?.stop();
});

/** 닫힌 지 closedDaysAgo일이고 purge_at은 어제인 문의 하나 */
async function closedInquiry(o: { closedDaysAgo: number; category?: InquiryCategory; orderRef?: string }): Promise<string> {
  const draft = newInquiry({ accountId: randomUUID(), category: o.category ?? 'OTHER', orderRef: o.orderRef ?? null, title: '보관 기간 시험 문의', nowMs: NOW });
  const first = firstInquiryMessage(draft.id, '보관 기간이 지나면 지워지는 문의 본문입니다', NOW);
  await store.createInquiry({ inquiry: draft, message: first, outbox: caseRequestFor(draft, first, false) });
  await admin.pool.query("update inquiry set status = 'CLOSED', closed_at = now() - make_interval(days => $2), purge_at = now() - interval '1 day' where id = $1", [draft.id, o.closedDaysAgo]);
  return draft.id;
}
const left = async (ids: readonly string[]) => new Set((await admin.pool.query('select id::text as id from inquiry where id = any($1::uuid[])', [ids])).rows.map((r) => String(r.id)));

describe('FR-069 문의 보관과 보전(실제 PostgreSQL)', () => {
  test('R-T27 보관-int ① 기한이 지난 문의를 기록과 함께 지우고, 법정 보존과 분쟁·수사 보전에 걸린 문의는 남긴다', async () => {
    const general = await closedInquiry({ closedDaysAgo: 370 });
    const disputeDue = await closedInquiry({ closedDaysAgo: 3 * 366 + 1, category: 'SELLER_DISPUTE' });
    const orderDue = await closedInquiry({ closedDaysAgo: 5 * 366 + 1, orderRef: 'ord-1' });
    const disputeKept = await closedInquiry({ closedDaysAgo: 3 * 365 - 5, category: 'SELLER_DISPUTE' });
    const orderKept = await closedInquiry({ closedDaysAgo: 5 * 365 - 5, orderRef: 'ord-2' });
    const heldDispute = await closedInquiry({ closedDaysAgo: 5 * 366 + 1 });
    const heldInvestigation = await closedInquiry({ closedDaysAgo: 5 * 366 + 1 });
    await store.setRetentionHold(heldDispute, 'DISPUTE', NOW);
    await store.setRetentionHold(heldInvestigation, 'INVESTIGATION', NOW);
    const notDue = await closedInquiry({ closedDaysAgo: 370 });
    await admin.pool.query("update inquiry set purge_at = now() + interval '1 day' where id = $1", [notDue]);

    const retention = new DrizzleInquiryRetentionStore(maint);
    const purged = await retention.purgeExpired(NOW, 100);
    expect(new Set(purged)).toEqual(new Set([general, disputeDue, orderDue]));
    // 파기 기록(ADR-0555)이 같은 트랜잭션의 Outbox에 남고 원문은 없다
    const records = (await admin.pool.query("select payload from outbox where topic = 'audit.data-erased'")).rows.map((r) => JSON.parse(String(r.payload)) as Record<string, unknown>);
    expect(records).toEqual([expect.objectContaining({ service: 'core-svc', target: 'inquiry', basis: 'RETENTION_EXPIRED', refKind: 'ROW' })]);
    expect(new Set(records[0]!.refs as string[])).toEqual(new Set(purged));
    expect(JSON.stringify(records)).not.toContain('시험 문의');
    const kept = [disputeKept, orderKept, heldDispute, heldInvestigation, notDue];
    expect(await left([general, disputeDue, orderDue, ...kept])).toEqual(new Set(kept));
    expect((await admin.pool.query('select 1 from inquiry_message where inquiry_id = any($1::uuid[])', [purged])).rows).toHaveLength(0);
    expect((await admin.pool.query('select 1 from inquiry_message where inquiry_id = any($1::uuid[])', [kept])).rows).toHaveLength(kept.length);

    // 보전 표시를 풀면 다음 정비가 지운다
    await store.setRetentionHold(heldDispute, null, NOW);
    expect(await retention.purgeExpired(NOW, 100)).toEqual([heldDispute]);
    expect(await retention.purgeExpired(NOW, 100)).toEqual([]);
  });

  test('R-T27 보관-int ② 파기 기록을 적지 못하면 지우기도 되돌리고, 한 번에 limit개까지만 지운다(ADR-0555)', async () => {
    const ids = [await closedInquiry({ closedDaysAgo: 370 }), await closedInquiry({ closedDaysAgo: 371 }), await closedInquiry({ closedDaysAgo: 372 })];
    const broken = new DrizzleInquiryRetentionStore(maint, async () => {
      throw new Error('기록 실패');
    });
    await expect(broken.purgeExpired(NOW, 100)).rejects.toThrow('기록 실패');
    expect((await left(ids)).size).toBe(3);
    expect(await new DrizzleInquiryRetentionStore(maint).purgeExpired(NOW, 2)).toHaveLength(2);
    expect((await left(ids)).size).toBe(1);
  });

  test('R-T27 보관-int ③ 정비 역할은 제목·계정·본문을 읽지 못하고, 앱 역할은 문의를 지우지 못하며, 모르는 보전 까닭은 받지 않는다', async () => {
    const id = await closedInquiry({ closedDaysAgo: 10 });
    const code = async (p: Promise<unknown>) => p.then(() => 'ok', (e: { code?: string }) => e.code);
    expect(await code(maint.pool.query('select title from inquiry limit 1'))).toBe('42501');
    expect(await code(maint.pool.query('select account_id from inquiry limit 1'))).toBe('42501');
    expect(await code(maint.pool.query('select body from inquiry_message limit 1'))).toBe('42501');
    expect(await code(app.pool.query('delete from inquiry where id = $1', [id]))).toBe('42501');
    expect(await code(app.pool.query("update inquiry set retention_hold = 'OTHER', retention_hold_at = now() where id = $1", [id]))).toBe('23514');
    expect(await code(app.pool.query("update inquiry set retention_hold = 'DISPUTE' where id = $1", [id]))).toBe('23514');
    const { rows } = await admin.pool.query("select convalidated from pg_constraint where conname = 'inquiry_retention_hold_check'");
    expect(rows).toEqual([{ convalidated: true }]);
  });

  test('R-T27 보관-int ④ 같은 까닭으로 다시 표시하면 처음 표시한 시각이 남는다', async () => {
    const id = await closedInquiry({ closedDaysAgo: 10 });
    const holdAt = async () => new Date((await admin.pool.query('select retention_hold_at as at from inquiry where id = $1', [id])).rows[0]!.at as Date).getTime();
    expect((await store.setRetentionHold(id, 'DISPUTE', NOW))!.retentionHold).toBe('DISPUTE');
    await store.setRetentionHold(id, 'DISPUTE', NOW + 5_000);
    expect(await holdAt()).toBe(NOW);
    await store.setRetentionHold(id, 'INVESTIGATION', NOW + 9_000);
    expect(await holdAt()).toBe(NOW + 9_000);
    expect(await store.setRetentionHold(randomUUID(), 'DISPUTE', NOW)).toBeNull();
  });
});
