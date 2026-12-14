// 판매자 정보 변경 결정의 감사 보내기 칸 — 실제 PostgreSQL 통합 시험(J-T43 ⑥⑦, F-07-9-audit).
// 정본: docs/data.md seller_profile_change(audit_sent_at·audit_refused_count·audit_failed_at)·§5 '결정 겹침·감사 두 번 보내기' 행,
// docs/features/settlement.md §12·§13 J-T43 ⑥⑦. 계획 docs/review/plans/F-07-9-audit.md §4.3(마이그레이션·부분 인덱스 이름)·§5(저장소 메서드).
// 마이그레이션 뒤 칸·기본값·CHECK·부분 인덱스가 있는지, core_ops 연결로 결정 → 미전송 목록 → 보낸 시각·거절 수·영구 실패 시각을 고칠 수 있는지,
// 두 연결이 보낸 시각을 겹쳐 써도 처음 값이 남는지, 파트너 판매자 정보 응답에 감사 칸이 없는지 본다.
import 'reflect-metadata';
import { createDatabase, createService, ensureOutboxPartitions, fakeClock, systemClock, type Database } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import { DrizzlePromoterStore } from '../src/modules/catalog/index.js';
import { FakeIdentity, quiet, testMedia } from '../test/support.js';
import { RecordingPayoutRegistration } from '../test/payout-registration-double.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { loginFor } from './roles.js';

const NOW = Date.parse('2026-12-08T03:00:00.000Z');
const HOUR = 3_600_000;

let pg: PostgresContainer;
let admin: Database;
let app: Database;
let partner: Database;
let ops: Database;
let ops2: Database;
let svc: Awaited<ReturnType<typeof createService>>;
const identity = new FakeIdentity();

beforeAll(async () => {
  pg = await startPostgres();
  await migrateCore(pg.url);
  admin = createDatabase({ url: pg.url, applicationName: 'core-svc-test', max: 4 });
  await ensureOutboxPartitions(admin, systemClock);
  app = await loginFor(admin, pg, 'core_app_login', 'core_app', 2);
  partner = await loginFor(admin, pg, 'core_partner_login', 'core_partner', 2);
  ops = await loginFor(admin, pg, 'core_ops_login', 'core_ops', 2);
  // 겹쳐 쓰기를 보려고 core_ops의 두 번째 연결(다른 풀)을 둔다
  ops2 = await loginFor(admin, pg, 'core_ops_login2', 'core_ops', 2);
  svc = await createService({
    name: 'core-svc',
    module: AppModule.register({ database: app, notifyDatabase: app, partnerDatabase: partner, opsDatabase: ops, media: testMedia(), payoutRegistration: new RecordingPayoutRegistration() }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW }),
    logDestination: quiet(),
    adminAuthz: identity,
  });
}, 180_000);

afterAll(async () => {
  await svc?.close();
  await app?.close();
  await partner?.close();
  await ops?.close();
  await ops2?.close();
  await admin?.close();
  pg?.stop();
});

/** 파트너 하나(판매자 7항목 채움)와 첫 계약, 검토 중 판매자 정보 변경 요청 하나를 심는다 */
async function seedInReview(changes: unknown = { items: [{ field: 'phone', newValue: '02-1111-2222' }], evidenceRef: '통신판매업 신고증' }): Promise<{ promoterId: string; requestId: string }> {
  const promoterId = randomUUID();
  const requestId = randomUUID();
  await admin.db.execute(sql`
    insert into promoter (id, legal_name, representative, address, phone, email, business_reg_no, mail_order_report_no, exemption_basis, verified_at)
    values (${promoterId}::uuid, ${`(주)감사${promoterId.slice(0, 6)}`}, '김대표', '서울시 마포구 어딘가 1', '02-0000-0001', 'seller@example.test', '123-45-67890', '2026-서울-0001', null, ${new Date('2026-10-01T00:00:00Z')}::timestamptz)`);
  await admin.db.execute(sql`
    insert into promoter_contract (id, promoter_id, commission_rate_bp, guarantee_rate_bp, guarantee_kind, valid_during, approval_id, created_at)
    values (${randomUUID()}::uuid, ${promoterId}::uuid, 1000, 1000, 'DEPOSIT', tstzrange(now(), null, '[)'), null, now())`);
  await admin.db.execute(sql`
    insert into seller_profile_change (id, promoter_id, changes, status, requested_at)
    values (${requestId}::uuid, ${promoterId}::uuid, ${JSON.stringify(changes)}::jsonb, 'IN_REVIEW', ${new Date(NOW - 2 * HOUR)}::timestamptz)`);
  return { promoterId, requestId };
}

const opsStore = () => new DrizzlePromoterStore(ops, fakeClock({ now: NOW }));
const ops2Store = () => new DrizzlePromoterStore(ops2, fakeClock({ now: NOW }));

/** core_ops 연결로 결정한다(감사 보내기는 응용 층 몫이라 저장소는 보내지 않는다) */
async function decide(row: { promoterId: string; requestId: string }, at: number, decision: 'APPLIED' | 'REJECTED' = 'APPLIED', reviewer = randomUUID()) {
  const out = await opsStore().decideSellerChange({ promoterId: row.promoterId, requestId: row.requestId, decision, reason: '서류와 대조했습니다', ...(decision === 'REJECTED' ? { reasonCategory: 'OTHER' as const } : {}), reviewer: { accountId: reviewer, role: 'operator' }, now: new Date(at) });
  expect(out).toMatchObject({ kind: 'decided', status: decision });
  return reviewer;
}

/** 슈퍼유저로 그 행의 감사 칸을 읽는다 */
async function auditColumns(requestId: string): Promise<{ sentAt: Date | null; refusedCount: number; failedAt: Date | null }> {
  const r = await admin.pool.query<{ audit_sent_at: Date | null; audit_refused_count: number; audit_failed_at: Date | null }>(
    'select audit_sent_at, audit_refused_count, audit_failed_at from seller_profile_change where id = $1',
    [requestId],
  );
  const row = r.rows[0];
  if (!row) throw new Error(`행이 없다: ${requestId}`);
  return { sentAt: row.audit_sent_at, refusedCount: Number(row.audit_refused_count), failedAt: row.audit_failed_at };
}

/** 미전송 목록 가운데 이 시험이 심은 행만(같은 DB의 다른 시험 행을 빼고) 차례대로 */
async function unsentOf(ids: string[]): Promise<string[]> {
  const listed = await opsStore().listUnsentSellerChangeAudits(500);
  return listed.map((r) => r.requestId).filter((id) => ids.includes(id));
}

describe('J-T43 ⑦ 마이그레이션 뒤 감사 칸과 core_ops 갱신(실제 PostgreSQL)', () => {
  test('J-T43 ⑦ seller_profile_change에 감사 칸 셋(기본값·NULL 여부)·거절 수 CHECK·미전송 부분 인덱스가 있다', async () => {
    const cols = await admin.pool.query<{ column_name: string; data_type: string; is_nullable: string; column_default: string | null }>(
      `select column_name, data_type, is_nullable, column_default from information_schema.columns
       where table_schema = 'public' and table_name = 'seller_profile_change' and column_name like 'audit%' order by column_name`,
    );
    expect(cols.rows).toEqual([
      { column_name: 'audit_failed_at', data_type: 'timestamp with time zone', is_nullable: 'YES', column_default: null },
      { column_name: 'audit_refused_count', data_type: 'integer', is_nullable: 'NO', column_default: '0' },
      { column_name: 'audit_sent_at', data_type: 'timestamp with time zone', is_nullable: 'YES', column_default: null },
    ]);

    // 새로 쓴 행은 기본값이다(결정 트랜잭션이 쓸 것이 늘지 않는다)
    const row = await seedInReview();
    expect(await auditColumns(row.requestId)).toEqual({ sentAt: null, refusedCount: 0, failedAt: null });
    // 거절 수는 0 이상이다
    await expect(admin.pool.query('update seller_profile_change set audit_refused_count = -1 where id = $1', [row.requestId])).rejects.toMatchObject({ code: '23514' });

    const idx = await admin.pool.query<{ indexdef: string }>(`select indexdef from pg_indexes where schemaname = 'public' and indexname = 'seller_profile_change_audit_unsent_idx'`);
    expect(idx.rows).toHaveLength(1);
    const def = idx.rows[0]!.indexdef;
    expect(def).toContain('ON public.seller_profile_change USING btree (decided_at)');
    expect(def).toContain(' WHERE ');
    for (const cond of ['(decided_at IS NOT NULL)', '(audit_sent_at IS NULL)', '(audit_failed_at IS NULL)']) expect(def, cond).toContain(cond);
  });

  test('J-T43 ⑦ core_ops 연결로 미전송 결정을 결정 시각·ID 차례로 읽고(검토 중 제외) 보낸 시각·거절 수·영구 실패 시각을 고친다', async () => {
    const late = await seedInReview();
    const early = await seedInReview({ items: [{ field: 'legalName', newValue: '(주)새상호' }, { field: 'email', newValue: 'new@example.test' }], evidenceRef: '사업자등록증' });
    const midA = await seedInReview();
    const midB = await seedInReview();
    const open = await seedInReview();
    const ids = [late, early, midA, midB, open].map((r) => r.requestId);

    // 결정 차례와 결정 시각 차례를 어긋나게 둔다
    await decide(late, NOW + 2 * HOUR);
    const earlyReviewer = await decide(early, NOW, 'REJECTED');
    await decide(midA, NOW + HOUR);
    await decide(midB, NOW + HOUR);
    const [midLo, midHi] = [midA.requestId, midB.requestId].sort();

    expect(await unsentOf(ids)).toEqual([early.requestId, midLo, midHi, late.requestId]);
    const listed = (await opsStore().listUnsentSellerChangeAudits(500)).find((r) => r.requestId === early.requestId);
    expect(listed).toEqual({
      requestId: early.requestId,
      promoterId: early.promoterId,
      status: 'REJECTED',
      changes: { items: [{ field: 'legalName', newValue: '(주)새상호' }, { field: 'email', newValue: 'new@example.test' }], evidenceRef: '사업자등록증' },
      decidedAt: new Date(NOW),
      decidedBy: earlyReviewer,
      decisionReason: '서류와 대조했습니다',
    });

    // 보낸 시각을 채우면 목록에서 빠진다
    const sentAt = new Date(NOW + 3 * HOUR);
    await opsStore().markSellerChangeAuditSent(early.requestId, sentAt);
    expect(await auditColumns(early.requestId)).toEqual({ sentAt, refusedCount: 0, failedAt: null });

    // 거절 셋: 1·2는 아직 보내고, 3번째에 영구 실패 시각이 차며 목록에서 빠진다
    const at = (n: number) => new Date(NOW + (3 + n) * HOUR);
    expect(await opsStore().recordSellerChangeAuditRefusal(midLo!, at(1))).toEqual({ refusedCount: 1, failed: false });
    expect(await opsStore().recordSellerChangeAuditRefusal(midLo!, at(2))).toEqual({ refusedCount: 2, failed: false });
    expect(await auditColumns(midLo!)).toEqual({ sentAt: null, refusedCount: 2, failedAt: null });
    expect(await unsentOf(ids)).toEqual([midLo, midHi, late.requestId]);
    expect(await opsStore().recordSellerChangeAuditRefusal(midLo!, at(3))).toEqual({ refusedCount: 3, failed: true });
    expect(await auditColumns(midLo!)).toEqual({ sentAt: null, refusedCount: 3, failedAt: at(3) });

    expect(await unsentOf(ids)).toEqual([midHi, late.requestId]);
    expect(await auditColumns(open.requestId)).toEqual({ sentAt: null, refusedCount: 0, failedAt: null });
  });

  test('J-T43 ⑦ 파트너 판매자 정보 응답(core_partner)에는 감사 칸이 없다 [ASVS v5.0.0-16.2.5]', async () => {
    const row = await seedInReview();
    const r = await svc.http.inject({ method: 'GET', url: '/v1/partner/seller-profile', headers: identity.partner(row.promoterId) });
    expect(r.statusCode).toBe(200);
    const body = JSON.parse(r.payload) as Record<string, unknown>;
    // 검토 중 요청이 응답에 실려 있어야 감사 칸이 새지 않았다는 확인이 뜻을 가진다
    expect(body.pendingSellerChange).toMatchObject({ requestId: row.requestId, status: 'IN_REVIEW' });
    expect(r.payload).not.toMatch(/audit/i);
  });
});

describe('J-T43 ⑥ 보낸 시각 겹쳐 쓰기(실제 PostgreSQL)', () => {
  test('J-T43 ⑥ 보낸 시각은 처음 값만 남는다(차례로 두 번, 두 연결이 겹쳐 쓰기)', async () => {
    // 차례로 두 번: 두 번째는 바꾸지 않는다
    const seq = await seedInReview();
    await decide(seq, NOW);
    const t1 = new Date(NOW + HOUR);
    await opsStore().markSellerChangeAuditSent(seq.requestId, t1);
    await ops2Store().markSellerChangeAuditSent(seq.requestId, new Date(NOW + 2 * HOUR));
    expect(await auditColumns(seq.requestId)).toEqual({ sentAt: t1, refusedCount: 0, failedAt: null });

    // 두 연결이 겹쳐 쓴다: 둘 다 오류 없이 끝나고 남은 값은 둘 가운데 하나이며, 그 뒤 쓰기도 그 값을 바꾸지 않는다
    const both = await seedInReview();
    await decide(both, NOW);
    const a = new Date(NOW + HOUR);
    const b = new Date(NOW + HOUR + 1_000);
    await Promise.all([opsStore().markSellerChangeAuditSent(both.requestId, a), ops2Store().markSellerChangeAuditSent(both.requestId, b)]);
    const kept = (await auditColumns(both.requestId)).sentAt;
    expect([a.getTime(), b.getTime()]).toContain(kept?.getTime());
    await opsStore().markSellerChangeAuditSent(both.requestId, new Date(NOW + 5 * HOUR));
    expect((await auditColumns(both.requestId)).sentAt).toEqual(kept);
    expect(await unsentOf([seq.requestId, both.requestId])).toEqual([]);
  });
});
