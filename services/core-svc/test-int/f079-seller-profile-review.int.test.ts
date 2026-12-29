// F-07-9 T2 실제 PostgreSQL 통합 시험: 판매자 정보 변경 요청의 운영자 검토(0068).
// 0068이 core_ops에 promoter 7항목 UPDATE를 주는지, 승인 때 저장된 새 값이 실제 행에 반영되고
// seller_profile_change에 결정자·사유·시각이 남는지, 같은 결정 재요청이 한 번만 쓰는지 본다.
import 'reflect-metadata';
import { createDatabase, createService, ensureOutboxPartitions, fakeClock, systemClock, type Database } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import { promoter, sellerProfileChange } from '../src/modules/catalog/adapters/db/schema.js';
import { FakeIdentity, quiet, testMedia } from '../test/support.js';
import { RecordingPayoutRegistration } from '../test/payout-registration-double.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { loginFor } from './roles.js';

const NOW = Date.parse('2026-12-02T03:00:00.000Z');
const A = randomUUID();

let pg: PostgresContainer;
let admin: Database;
let app: Database;
let partner: Database;
let ops: Database;
let svc: Awaited<ReturnType<typeof createService>>;
const identity = new FakeIdentity();

const body = (r: { payload: string }) => JSON.parse(r.payload) as Record<string, unknown>;

const CHANGES = [
  { field: 'legalName', newValue: '(주)피켓공연 새이름' },
  { field: 'representative', newValue: '박대표' },
  { field: 'address', newValue: '서울시 성동구 새 주소 2' },
  { field: 'phone', newValue: '02-1111-2222' },
  { field: 'email', newValue: 'new-seller@example.test' },
  { field: 'businessRegNo', newValue: '111-22-33333' },
  { field: 'mailOrderReportNo', newValue: '2026-서울-9999' },
];

beforeAll(async () => {
  pg = await startPostgres();
  await migrateCore(pg.url);
  admin = createDatabase({ url: pg.url, applicationName: 'core-svc-test', max: 4 });
  await ensureOutboxPartitions(admin, systemClock);
  app = await loginFor(admin, pg, 'core_app_login', 'core_app', 2);
  partner = await loginFor(admin, pg, 'core_partner_login', 'core_partner', 2);
  ops = await loginFor(admin, pg, 'core_ops_login', 'core_ops', 2);

  await admin.db.insert(promoter).values({
    id: A,
    legalName: '(주)피켓공연',
    representative: '김대표',
    address: '서울시 마포구 어딘가 1',
    phone: '02-0000-0001',
    email: 'seller@example.test',
    businessRegNo: '123-45-67890',
    mailOrderReportNo: '2026-서울-0001',
    exemptionBasis: null,
    verifiedAt: new Date('2026-10-01T00:00:00Z'),
  });
  await admin.db.execute(sql`
    insert into promoter_contract (id, promoter_id, commission_rate_bp, guarantee_rate_bp, guarantee_kind, valid_during, approval_id, created_at)
    values (${randomUUID()}::uuid, ${A}::uuid, 1000, 1000, 'DEPOSIT', tstzrange(now(), null, '[)'), null, now())`);

  svc = await createService({
    name: 'core-svc',
    module: AppModule.register({
      database: app,
      notifyDatabase: app,
      partnerDatabase: partner,
      opsDatabase: ops,
      media: testMedia(),
      payoutRegistration: new RecordingPayoutRegistration(),
    }),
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
});

const decide = (requestId: string, decision: 'APPLIED' | 'REJECTED', reason = '사업자등록증과 대조했습니다', role: 'operator' | 'commander' | 'cs_agent' = 'operator', reasonCategory?: string) =>
  svc.http.inject({
    method: 'POST',
    url: `/v1/ops/promoters/${A}/seller-profile-change-decisions/${requestId}`,
    headers: { ...identity.ops(role), 'content-type': 'application/json' },
    payload: JSON.stringify({ decision, reason, ...(reasonCategory ? { reasonCategory } : {}) }),
  });

describe('F-07-9 T2 실제 PostgreSQL(0068)', () => {
  test('F-07-9 T2-09 0068의 core_ops promoter 7항목 UPDATE 권한이 실제로 있다', async () => {
    // 값은 바꾸지 않고 같은 값으로 UPDATE해 칸 권한만 본다. 권한이 없으면 42501이다.
    await expect(ops.db.execute(sql`update promoter set address = address where id = ${A}::uuid`)).resolves.toBeDefined();
    await expect(ops.db.execute(sql`update promoter set commission_rate_bp = commission_rate_bp where id = ${A}::uuid`)).resolves.toBeDefined();
    // 사업자 확인 두 칸은 0166이 더했다(ADR-0665). 신고 면제 사유로는 넓히지 않았다.
    await expect(ops.db.execute(sql`update promoter set verified_at = verified_at, verified_by = verified_by where id = ${A}::uuid`)).resolves.toBeDefined();
    await expect(ops.db.execute(sql`update promoter set exemption_basis = exemption_basis where id = ${A}::uuid`)).rejects.toMatchObject({ cause: { code: '42501' } });
  });

  test('F-07-9 T2-10 승인은 7항목을 실제 행에 반영하고 결정자·사유·시각을 남긴다', async () => {
    const accepted = await svc.http.inject({
      method: 'POST',
      url: '/v1/partner/seller-profile/change-requests',
      headers: { ...identity.partner(A), 'content-type': 'application/json', 'idempotency-key': randomUUID() },
      payload: JSON.stringify({ changes: CHANGES, evidenceRef: '사업자등록증 2026-12' }),
    });
    expect(accepted.statusCode).toBe(202);
    const requestId = body(accepted).requestId as string;

    const reviewer = identity.ops('operator');
    const decided = await svc.http.inject({
      method: 'POST',
      url: `/v1/ops/promoters/${A}/seller-profile-change-decisions/${requestId}`,
      headers: { ...reviewer, 'content-type': 'application/json' },
      payload: JSON.stringify({ decision: 'APPLIED', reason: '  사업자등록증과 대조했습니다  ' }),
    });
    expect(decided.statusCode).toBe(200);
    expect(body(decided)).toMatchObject({
      requestId,
      status: 'APPLIED',
      reason: '사업자등록증과 대조했습니다',
      fields: ['legalName', 'representative', 'address', 'phone', 'email', 'businessRegNo', 'mailOrderReportNo'],
      seller: { legalName: '(주)피켓공연 새이름', representative: '박대표', email: 'new-seller@example.test' },
    });

    const [saved] = await admin.db.select().from(promoter).where(eq(promoter.id, A));
    expect(saved).toMatchObject({
      legalName: '(주)피켓공연 새이름',
      representative: '박대표',
      address: '서울시 성동구 새 주소 2',
      phone: '02-1111-2222',
      email: 'new-seller@example.test',
      businessRegNo: '111-22-33333',
      mailOrderReportNo: '2026-서울-9999',
      // 확인한 세 값이 바뀌어 사업자 확인이 풀렸다(J-T54 ③)
      verifiedAt: null,
    });
    const [change] = await admin.db.select().from(sellerProfileChange).where(eq(sellerProfileChange.id, requestId));
    expect(change).toMatchObject({ status: 'APPLIED', decidedBy: reviewer['x-user-id'], decisionReason: '사업자등록증과 대조했습니다' });
    expect(change?.decidedAt).toBeInstanceOf(Date);

    // 같은 결정 재요청은 같은 200이고 처음 결정 시각·사유를 그대로 준다.
    const again = await svc.http.inject({
      method: 'POST',
      url: `/v1/ops/promoters/${A}/seller-profile-change-decisions/${requestId}`,
      headers: { ...identity.ops('commander'), 'content-type': 'application/json' },
      payload: JSON.stringify({ decision: 'APPLIED', reason: '다른 사유로 다시 보냄' }),
    });
    expect(again.statusCode).toBe(200);
    expect(body(again)).toMatchObject({ status: 'APPLIED', decidedAt: body(decided).decidedAt, reason: '사업자등록증과 대조했습니다' });
    const [stillOne] = await admin.db.select().from(sellerProfileChange).where(eq(sellerProfileChange.id, requestId));
    expect(stillOne?.decidedBy).toBe(reviewer['x-user-id']);

    // 다른 결정은 409, CS는 403이다.
    expect((await decide(requestId, 'REJECTED', '반려')).statusCode).toBe(409);
    const cs = identity.ops('cs_agent');
    const forbidden = await svc.http.inject({
      method: 'POST',
      url: `/v1/ops/promoters/${A}/seller-profile-change-decisions/${requestId}`,
      headers: { ...cs, 'content-type': 'application/json' },
      payload: JSON.stringify({ decision: 'APPLIED', reason: '승인' }),
    });
    expect(forbidden.statusCode).toBe(403);
  });

  test('F-07-9 T2-11 관제 상세는 검토 중 요청을 현재 값과 함께 읽고, CS도 읽기만 한다', async () => {
    const accepted = await svc.http.inject({
      method: 'POST',
      url: '/v1/partner/seller-profile/change-requests',
      headers: { ...identity.partner(A), 'content-type': 'application/json', 'idempotency-key': randomUUID() },
      payload: JSON.stringify({ changes: [{ field: 'phone', newValue: '02-7777-8888' }], evidenceRef: '통신판매업 신고증' }),
    });
    expect(accepted.statusCode).toBe(202);
    const requestId = body(accepted).requestId as string;

    const detail = await svc.http.inject({ method: 'GET', url: `/v1/ops/promoters/${A}`, headers: identity.ops('operator') });
    expect(detail.statusCode).toBe(200);
    expect(body(detail).pendingSellerChange).toMatchObject({ requestId, status: 'IN_REVIEW', evidenceRef: '통신판매업 신고증' });
    expect((body(detail).pendingSellerChange as { changes: unknown[] }).changes).toEqual([{ field: 'phone', newValue: '02-7777-8888' }]);
    expect((body(detail).seller as Record<string, unknown>).phone).toBe('02-1111-2222');

    const csDetail = await svc.http.inject({ method: 'GET', url: `/v1/ops/promoters/${A}`, headers: identity.ops('cs_lead') });
    expect(csDetail.statusCode).toBe(200);
    expect(body(csDetail).pendingSellerChange).toMatchObject({ requestId });

    // 반려하면 값을 바꾸지 않고 대기 요청이 사라진다.
    const rejected = await decide(requestId, 'REJECTED', '신고증이 확인되지 않았습니다', 'operator', 'EVIDENCE_MISSING');
    expect(rejected.statusCode).toBe(200);
    expect(body(rejected)).toMatchObject({ status: 'REJECTED', fields: [], reasonCategory: 'EVIDENCE_MISSING' });
    const after = await svc.http.inject({ method: 'GET', url: `/v1/ops/promoters/${A}`, headers: identity.ops('operator') });
    expect(body(after).pendingSellerChange).toBeNull();
    expect((body(after).seller as Record<string, unknown>).phone).toBe('02-1111-2222');
  });
});
