// 판매자 정보 변경 요청의 결과를 파트너에게 보이기 — 실제 PostgreSQL 통합 시험(J-T45 ②③④⑤⑥, F-07-9-partner-result, ADR-0460).
// 정본: docs/features/settlement.md §6 '판매자 정보 변경 요청의 결과'·§13 J-T45, docs/data.md seller_profile_change, docs/security/authz-matrix.md §5.3.
// 새 마이그레이션 앞까지 올린 DB에 옛 반려를 심고 나머지를 올려, 옛 행이 그대로인지·칸 권한·CHECK·한 시점 읽기·겹친 반려를 본다.
import 'reflect-metadata';
import { createDatabase, createService, ensureOutboxPartitions, fakeClock, systemClock, type Database } from '@peaket/platform';
import { runMigrations } from '@peaket/platform/migrations';
import { randomUUID } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import pgDriver from 'pg';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import { FakeIdentity, quiet, testMedia } from '../test/support.js';
import { RecordingPayoutRegistration } from '../test/payout-registration-double.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { loginFor } from './roles.js';

const NOW = Date.parse('2026-12-14T03:00:00.000Z');
const HOUR = 3_600_000;
const SUFFIX = '_seller_profile_decision_reason_category.sql';
const INTERNAL = '내부메모-7f3a 명의 도용이 의심됩니다';
/** settlement §6 표의 다섯 코드 */
const CATEGORIES = ['EVIDENCE_MISSING', 'EVIDENCE_MISMATCH', 'REGISTRY_MISMATCH', 'DIFFERENT_BUSINESS', 'OTHER'];
/** 파트너 역할이 읽는 칸(계획 §3.2, authz-matrix §5.3) */
const PARTNER_COLUMNS = ['changes', 'decided_at', 'decision_reason_category', 'id', 'promoter_id', 'requested_at', 'status'];
const HIDDEN_COLUMNS = ['decision_reason', 'decided_by', 'audit_sent_at', 'audit_refused_count', 'audit_failed_at'];

let pg: PostgresContainer;
let admin: Database;
let app: Database;
let partner: Database;
let ops: Database;
let svc: Awaited<ReturnType<typeof createService>>;
let partial: string | undefined;
const identity = new FakeIdentity();

interface Outcome {
  requestId: string;
  status: string;
  fields: string[];
  requestedAt: string;
  decidedAt: string;
  reasonCategory: string | null;
}
interface Profile {
  seller: Record<string, unknown>;
  pendingChange: { requestId: string } | null;
  lastDecision: Outcome | null;
}

const OLD = { promoterId: randomUUID(), requestId: randomUUID(), reviewer: randomUUID() };
let oldBefore: { row: Record<string, unknown>; xmin: string };

/** 새 마이그레이션 앞까지만 든 폴더 사본. 새 파일이 아직 없으면 지금 있는 것 모두다 */
function migrationsBeforeCategory(): string {
  const dir = mkdtempSync(join(tmpdir(), 'core-mig-partner-result-'));
  cpSync(fileURLToPath(new URL('../migrations', import.meta.url)), dir, { recursive: true });
  const files = readdirSync(dir).filter((n) => n.endsWith('.sql')).sort();
  const at = files.findIndex((n) => n.endsWith(SUFFIX));
  const keep = at < 0 ? files : files.slice(0, at);
  for (const name of files.filter((n) => !keep.includes(n))) rmSync(join(dir, name));
  const journalPath = join(dir, 'meta', '_journal.json');
  const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as { entries: { tag: string }[] };
  journal.entries = journal.entries.filter((e) => keep.includes(`${e.tag}.sql`));
  writeFileSync(journalPath, JSON.stringify(journal));
  return dir;
}

async function insertPromoter(id: string, legalName: string): Promise<void> {
  await admin.pool.query(
    `insert into promoter (id, legal_name, representative, address, phone, email, business_reg_no, mail_order_report_no, exemption_basis, verified_at)
     values ($1, $2, '김대표', '서울시 마포구 어딘가 1', '02-0000-0001', 'seller@example.test', '123-45-67890', '2026-서울-0001', null, $3)`,
    [id, legalName, new Date('2026-10-01T00:00:00Z')],
  );
}

/** 새 칸을 뺀 그 행의 값과 행 판(xmin). 행을 고치면 xmin이 바뀐다 */
async function oldRow(): Promise<{ row: Record<string, unknown>; xmin: string }> {
  const r = await admin.pool.query<{ row: Record<string, unknown>; xmin: string }>(
    `select to_jsonb(c) - 'decision_reason_category' as row, c.xmin::text as xmin from seller_profile_change c where id = $1`,
    [OLD.requestId],
  );
  if (!r.rows[0]) throw new Error('옛 반려 행이 없다');
  return r.rows[0];
}

beforeAll(async () => {
  pg = await startPostgres();
  partial = migrationsBeforeCategory();
  const client = new pgDriver.Client({ connectionString: pg.url });
  await client.connect();
  try {
    await runMigrations({ client, dir: partial });
  } finally {
    await client.end();
  }
  admin = createDatabase({ url: pg.url, applicationName: 'core-svc-test', max: 6 });
  await insertPromoter(OLD.promoterId, '(주)옛반려');
  await admin.pool.query(
    `insert into seller_profile_change (id, promoter_id, changes, status, requested_at, decided_at, decided_by, decision_reason)
     values ($1, $2, $3::jsonb, 'REJECTED', $4, $5, $6, $7)`,
    [OLD.requestId, OLD.promoterId, JSON.stringify({ items: [{ field: 'address', newValue: '옛 새 주소' }] }), new Date(NOW - 48 * HOUR), new Date(NOW - 24 * HOUR), OLD.reviewer, INTERNAL],
  );
  oldBefore = await oldRow();
  await migrateCore(pg.url);

  await ensureOutboxPartitions(admin, systemClock);
  app = await loginFor(admin, pg, 'core_app_login', 'core_app', 2);
  partner = await loginFor(admin, pg, 'core_partner_login', 'core_partner', 2);
  ops = await loginFor(admin, pg, 'core_ops_login', 'core_ops', 2);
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
  await admin?.close();
  pg?.stop();
  if (partial) rmSync(partial, { recursive: true, force: true });
});

const profileOf = async (tenant: string, role: 'partner_admin' | 'partner_member' = 'partner_admin'): Promise<{ text: string; body: Profile }> => {
  const r = await svc.http.inject({ method: 'GET', url: '/v1/partner/seller-profile', headers: identity.partner(tenant, role) });
  expect(r.statusCode, r.payload).toBe(200);
  return { text: r.payload, body: JSON.parse(r.payload) as Profile };
};
const requestChange = (tenant: string, changes: { field: string; newValue: string }[], headers: Record<string, string> = { ...identity.partner(tenant), 'idempotency-key': randomUUID() }) =>
  svc.http.inject({ method: 'POST', url: '/v1/partner/seller-profile/change-requests', headers: { ...headers, 'content-type': 'application/json' }, payload: JSON.stringify({ changes, evidenceRef: '사업자등록증 2026-12' }) });
const decide = (tenant: string, requestId: string, body: Record<string, unknown>) =>
  svc.http.inject({
    method: 'POST',
    url: `/v1/ops/promoters/${tenant}/seller-profile-change-decisions/${requestId}`,
    headers: { ...identity.ops('operator'), 'content-type': 'application/json' },
    payload: JSON.stringify(body),
  });

async function newPromoter(legalName = '(주)결과공연'): Promise<string> {
  const id = randomUUID();
  await insertPromoter(id, legalName);
  return id;
}
async function inReview(tenant: string, changes: { field: string; newValue: string }[] = [{ field: 'legalName', newValue: '(주)새상호' }]): Promise<string> {
  const r = await requestChange(tenant, changes);
  expect(r.statusCode, r.payload).toBe(202);
  return (JSON.parse(r.payload) as { requestId: string }).requestId;
}
const storedCategory = async (requestId: string): Promise<unknown> =>
  (await admin.pool.query<{ c: string | null }>('select decision_reason_category as c from seller_profile_change where id = $1', [requestId])).rows[0]?.c;

/** 얻지 못해 기다리는 잠금 수(pg_locks). 고정 대기 대신 이 수로 차례를 정한다 */
const waitingLocks = async (user: string): Promise<number> =>
  Number(
    (
      await admin.pool.query<{ n: string }>(
        'select count(distinct l.pid) n from pg_locks l join pg_stat_activity a on a.pid = l.pid where not l.granted and a.usename = $1',
        [user],
      )
    ).rows[0]!.n,
  );

describe('J-T45 ⑥ 옛 반려와 DB가 막는 범주(실제 PostgreSQL)', () => {
  test('J-T45 ⑥ 마이그레이션은 옛 반려 행을 고치지 않고, 파트너 조회는 사유 범주를 null로 보인다', async () => {
    expect(await oldRow()).toEqual(oldBefore);
    expect(await storedCategory(OLD.requestId)).toBeNull();
    const seen = await profileOf(OLD.promoterId);
    expect(seen.body.lastDecision).toEqual({
      requestId: OLD.requestId,
      status: 'REJECTED',
      fields: ['address'],
      requestedAt: new Date(NOW - 48 * HOUR).toISOString(),
      decidedAt: new Date(NOW - 24 * HOUR).toISOString(),
      reasonCategory: null,
    });
    expect([INTERNAL, OLD.reviewer, '옛 새 주소'].filter((v) => seen.text.includes(v))).toEqual([]);
  });

  test('J-T45 ⑥ 목록 밖 범주와 승인·검토 중 행의 범주는 23514이고 반려 행은 다섯 모두 받는다 [ASVS v5.0.0-2.2.1]', async () => {
    const insert = async (status: string, category: string | null) =>
      admin.pool.query(
        `insert into seller_profile_change (id, promoter_id, changes, status, requested_at, decided_at, decided_by, decision_reason, decision_reason_category)
         values ($1, $2, '{"items":[]}'::jsonb, $3, $4, $5, $6, $7, $8)`,
        [randomUUID(), await newPromoter(), status, new Date(NOW), ...(status === 'IN_REVIEW' ? [null, null, null] : [new Date(NOW), randomUUID(), '글']), category],
      );
    for (const category of [...CATEGORIES, null]) expect((await insert('REJECTED', category)).rowCount, String(category)).toBe(1);
    expect((await insert('APPLIED', null)).rowCount).toBe(1);
    expect((await insert('IN_REVIEW', null)).rowCount).toBe(1);
    for (const [status, category] of [['REJECTED', 'FRAUD'], ['REJECTED', 'other'], ['REJECTED', ''], ['APPLIED', 'OTHER'], ['IN_REVIEW', 'OTHER']] as const) {
      await expect(insert(status, category), `${status}/${category}`).rejects.toMatchObject({ code: '23514' });
    }
    // 검증을 마친 제약이다(NOT VALID로 남지 않았다)
    const c = await admin.pool.query<{ convalidated: boolean }>(`select convalidated from pg_constraint where conname = 'seller_profile_change_reason_category_check'`);
    expect(c.rows).toEqual([{ convalidated: true }]);
  });
});

describe('J-T45 ②④ 결과를 고르는 규칙(실제 PostgreSQL)', () => {
  test('J-T45 ②④ 반려 → 다시 요청 → 승인 차례로 가장 최근 요청 하나만 보이고 저장된 범주가 나온다', async () => {
    const tenant = await newPromoter();
    expect((await profileOf(tenant)).body).toHaveProperty('lastDecision', null);
    const first = await inReview(tenant, [{ field: 'legalName', newValue: '(주)새상호' }, { field: 'phone', newValue: '02-7777-1234' }]);
    const rejected = await decide(tenant, first, { decision: 'REJECTED', reason: INTERNAL, reasonCategory: 'REGISTRY_MISMATCH' });
    expect(rejected.statusCode, rejected.payload).toBe(200);
    expect(await storedCategory(first)).toBe('REGISTRY_MISMATCH');
    const admin1 = await profileOf(tenant);
    expect(admin1.body.lastDecision).toEqual({
      requestId: first,
      status: 'REJECTED',
      fields: ['legalName', 'phone'],
      requestedAt: new Date(NOW).toISOString(),
      decidedAt: new Date(NOW).toISOString(),
      reasonCategory: 'REGISTRY_MISMATCH',
    });
    expect(admin1.text).not.toMatch(/내부메모|audit|decidedBy|decisionReason/i);
    expect((await profileOf(tenant, 'partner_member')).body).toEqual(admin1.body);

    // 시계가 서 있어 두 요청의 요청 시각이 같다. 검토 중이 결과보다 먼저다
    const second = await inReview(tenant, [{ field: 'legalName', newValue: '(주)두번째상호' }]);
    expect((await profileOf(tenant)).body).toMatchObject({ pendingChange: { requestId: second }, lastDecision: null });
    // 앞 반려보다 뒤의 요청이 되게 요청 시각을 올린 뒤 승인한다
    await admin.pool.query('update seller_profile_change set requested_at = $2 where id = $1', [second, new Date(NOW + HOUR)]);
    expect((await decide(tenant, second, { decision: 'APPLIED', reason: INTERNAL })).statusCode).toBe(200);
    expect((await profileOf(tenant)).body).toMatchObject({ seller: { legalName: '(주)두번째상호' }, pendingChange: null, lastDecision: { requestId: second, status: 'APPLIED', reasonCategory: null } });
  });

  test('J-T45 ④ 요청 시각이 같은 두 행은 ID가 큰 쪽이다', async () => {
    const [low, high] = [randomUUID(), randomUUID()].sort() as [string, string];
    for (const order of [[0, 1], [1, 0]]) {
      const tenant = await newPromoter();
      const ids = order.map((i) => [low, high][i]!);
      await admin.pool.query('delete from seller_profile_change where id = any($1::uuid[])', [ids]);
      for (const id of ids) {
        await admin.pool.query(
          `insert into seller_profile_change (id, promoter_id, changes, status, requested_at, decided_at, decided_by, decision_reason) values ($1, $2, '{"items":[{"field":"phone","newValue":"02-1"}]}'::jsonb, 'APPLIED', $3, $3, $4, '글')`,
          [id, tenant, new Date(NOW), randomUUID()],
        );
      }
      expect((await profileOf(tenant)).body.lastDecision).toMatchObject({ requestId: high });
    }
  });
});

describe('J-T45 ③ 겹친 반려(실제 PostgreSQL)', () => {
  test('J-T45 ③ 서로 다른 범주의 반려 둘이 같은 행을 함께 기다려도 범주는 하나만 남고 두 응답이 그 값이다', async () => {
    const tenant = await newPromoter();
    const requestId = await inReview(tenant);
    const gate = await admin.pool.connect();
    let both: Promise<Awaited<ReturnType<typeof decide>>[]>;
    try {
      // 파트너 행을 잡아 두 결정이 모두 잠금 앞에 온 것을 본 뒤 놓는다
      await gate.query('begin');
      await gate.query('select id from promoter where id = $1 for update', [tenant]);
      both = Promise.all([
        decide(tenant, requestId, { decision: 'REJECTED', reason: '글 하나', reasonCategory: 'EVIDENCE_MISSING' }),
        decide(tenant, requestId, { decision: 'REJECTED', reason: '글 둘', reasonCategory: 'DIFFERENT_BUSINESS' }),
      ]);
      await vi.waitFor(async () => expect(await waitingLocks('core_ops_login')).toBe(2), { timeout: 20_000, interval: 50 });
      await gate.query('commit');
    } finally {
      // 중간에 실패해도 열린 트랜잭션을 풀에 돌려주지 않는다(커밋한 뒤에는 아무 일도 없다)
      await gate.query('rollback');
      gate.release();
    }
    const results = await both;
    expect(results.map((r) => r.statusCode)).toEqual([200, 200]);
    const kept = await storedCategory(requestId);
    expect(['EVIDENCE_MISSING', 'DIFFERENT_BUSINESS']).toContain(kept);
    expect(results.map((r) => (JSON.parse(r.payload) as Outcome).reasonCategory)).toEqual([kept, kept]);
    expect((await profileOf(tenant)).body.lastDecision).toMatchObject({ requestId, reasonCategory: kept });
    // 나중에 다른 범주로 다시 보내도 저장된 값은 그대로다
    const again = await decide(tenant, requestId, { decision: 'REJECTED', reason: '또 다른 글', reasonCategory: 'OTHER' });
    expect(again.statusCode).toBe(200);
    expect(JSON.parse(again.payload)).toMatchObject({ reasonCategory: kept });
    expect(await storedCategory(requestId)).toBe(kept);
  });
});

describe('J-T45 ⑤ 다른 파트너와 파트너 DB 역할의 칸 권한(실제 PostgreSQL)', () => {
  test('J-T45 ⑤ 다른 파트너의 결과는 응답에도 DB 행에도 보이지 않는다 [ASVS v5.0.0-8.4.1]', async () => {
    const a = await newPromoter('(주)에이');
    const b = await newPromoter('(주)비');
    const requestId = await inReview(a);
    expect((await decide(a, requestId, { decision: 'REJECTED', reason: INTERNAL, reasonCategory: 'OTHER' })).statusCode).toBe(200);
    const seenByB = await profileOf(b);
    expect(seenByB.body).toHaveProperty('lastDecision', null);
    expect(seenByB.text).not.toContain(requestId);

    const idsAs = async (tenantId: string) =>
      partner.transaction(async (tx) => (await tx.execute(sql`select id from seller_profile_change where id = ${requestId}::uuid`)).rows.map((r) => String(r.id)), { tenantId });
    expect(await idsAs(b)).toEqual([]);
    expect(await idsAs(a)).toEqual([requestId]);
  });

  test('J-T45 ⑤ core_partner는 보일 칸 일곱만 읽고, 운영자가 쓴 글·결정한 사람·감사 칸은 자기 행이어도 42501이다 [ASVS v5.0.0-8.2.3]', async () => {
    const tenant = await newPromoter();
    const requestId = await inReview(tenant);
    expect((await decide(tenant, requestId, { decision: 'REJECTED', reason: INTERNAL, reasonCategory: 'OTHER' })).statusCode).toBe(200);
    const read = (column: string) =>
      partner.transaction(async (tx) => (await tx.execute(sql`select ${sql.raw(column)} from seller_profile_change where id = ${requestId}::uuid`)).rows, { tenantId: tenant });
    for (const column of PARTNER_COLUMNS) expect(await read(column), column).toHaveLength(1);
    expect(await read('decision_reason_category')).toEqual([{ decision_reason_category: 'OTHER' }]);
    for (const column of [...HIDDEN_COLUMNS, '*']) await expect(read(column), column).rejects.toMatchObject({ cause: { code: '42501' } });

    const granted = await admin.pool.query<{ column_name: string }>(
      `select column_name from information_schema.column_privileges
       where grantee = 'core_partner' and table_schema = 'public' and table_name = 'seller_profile_change' and privilege_type = 'SELECT' order by column_name`,
    );
    expect(granted.rows.map((r) => r.column_name)).toEqual(PARTNER_COLUMNS);
  });

  test('J-T45 ⑤ 칸 권한을 줄인 뒤에도 파트너는 요청을 넣고 같은 키로 다시 보내면 처음 접수를 받는다', async () => {
    const tenant = await newPromoter();
    const headers = { ...identity.partner(tenant), 'idempotency-key': randomUUID() };
    const changes = [{ field: 'phone', newValue: '02-3333-4444' }];
    const first = await requestChange(tenant, changes, headers);
    expect(first.statusCode, first.payload).toBe(202);
    const replay = await requestChange(tenant, changes, headers);
    expect(replay.statusCode, replay.payload).toBe(202);
    expect((JSON.parse(replay.payload) as { requestId: string }).requestId).toBe((JSON.parse(first.payload) as { requestId: string }).requestId);
    expect((await requestChange(tenant, changes)).statusCode).toBe(409);
  });
});

describe('J-T45 ②④ 한 시점 읽기(실제 PostgreSQL)', () => {
  test('J-T45 ②④ 판매자 값을 읽은 뒤 요청을 읽기 전에 승인이 커밋돼도 옛 상호와 APPLIED가 한 응답에 섞이지 않는다', async () => {
    const tenant = await newPromoter('(주)옛상호');
    const requestId = await inReview(tenant, [{ field: 'legalName', newValue: '(주)새상호' }]);
    const gate = await admin.pool.connect();
    let reading: ReturnType<typeof profileOf>;
    try {
      // 요청 표만 통째로 잠근다: 조회는 판매자 값(promoter)까지 읽고 요청 표 앞에서 멈춘다. 같은 트랜잭션에서 승인을 쓴 뒤 커밋하면
      // 승인이 정확히 두 읽기 사이에 끼어든다(실제 결정 경로는 이 잠금에 막히므로 같은 결과를 SQL로 쓴다)
      await gate.query('begin');
      await gate.query('lock table seller_profile_change in access exclusive mode');
      await gate.query(`update seller_profile_change set status = 'APPLIED', decided_at = $2, decided_by = $3, decision_reason = '승인' where id = $1`, [requestId, new Date(NOW), randomUUID()]);
      await gate.query(`update promoter set legal_name = '(주)새상호' where id = $1`, [tenant]);
      reading = profileOf(tenant);
      await vi.waitFor(async () => expect(await waitingLocks('core_partner_login')).toBe(1), { timeout: 20_000, interval: 50 });
      await gate.query('commit');
    } finally {
      // 중간에 실패해도 열린 트랜잭션을 풀에 돌려주지 않는다(커밋한 뒤에는 아무 일도 없다)
      await gate.query('rollback');
      gate.release();
    }
    const seen = (await reading).body;
    const before = { name: '(주)옛상호', pending: requestId, decided: null };
    const after = { name: '(주)새상호', pending: null, decided: { requestId, status: 'APPLIED' } };
    const got = {
      name: seen.seller.legalName,
      pending: seen.pendingChange?.requestId ?? null,
      decided: seen.lastDecision ? { requestId: seen.lastDecision.requestId, status: seen.lastDecision.status } : null,
    };
    expect([before, after]).toContainEqual(got);
    // 끼어든 승인은 실제로 커밋됐다: 다음 조회는 새 상호와 승인 결과다
    const next = (await profileOf(tenant)).body;
    expect(next).toMatchObject({ seller: { legalName: '(주)새상호' }, pendingChange: null, lastDecision: { requestId, status: 'APPLIED', reasonCategory: null } });
  });
});
