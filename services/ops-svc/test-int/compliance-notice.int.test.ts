// F-07-11(LCH-160) ops 0040 통보 표의 실제 PostgreSQL 18 통합 시험.
// 정본: docs/data.md §2 takedown_notice·takedown_notice_action, openapi /v1/ops/compliance/notices*, architecture §8.6 2.
// 0040이 실제 DB에 적용되는지, 상태·기한 CHECK와 두 멱등 유일 색인이 도는지, 통보 쓰기와 감사 적재가 한 트랜잭션인지 본다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createDatabase, createService, fakeClock, type Database } from '@peaket/platform';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import type { ComplianceApplyInput, ComplianceWithdrawInput } from '../src/modules/compliance/index.js';
import { FakeIdentity, quiet } from '../test/support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const NOW = Date.parse('2026-11-27T03:00:00.000Z');
const HOUR = 60 * 60 * 1000;
const identity = new FakeIdentity();
const clock = fakeClock({ now: NOW });

const core = {
  applyCalls: [] as ComplianceApplyInput[],
  withdrawCalls: [] as ComplianceWithdrawInput[],
  async applyNotice(input: ComplianceApplyInput) {
    this.applyCalls.push(input);
    const hours = input.deadline === 'H24' ? 24 : 10;
    return { applied: input.reviewIds.length, skipped: 0, deadlineAt: new Date(Date.parse(input.receivedAt) + hours * HOUR).toISOString() };
  },
  async withdrawNotice(input: ComplianceWithdrawInput) {
    this.withdrawCalls.push(input);
    return { restored: 1, sameContentRestored: 1, fingerprintsCleared: 1 };
  },
};

let container: PostgresContainer | undefined;
let db: Database;
let adminDb: pg.Client;
let svc: Awaited<ReturnType<typeof createService>>;

beforeAll(async () => {
  container = await startPostgres();
  await migrateOps(container.url);
  db = createDatabase({ url: container.url, applicationName: 'ops-svc-compliance-notice-it' });
  adminDb = new pg.Client({ connectionString: container.url });
  await adminDb.connect();
  svc = await createService({
    name: 'ops-svc-compliance-notice-it',
    module: AppModule.register({ database: db, nowMs: NOW, compliance: { core } }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: quiet(),
    adminAuthz: identity,
  });
});
afterAll(async () => {
  await svc?.close().catch(() => undefined);
  await adminDb?.end().catch(() => undefined);
  await db?.close().catch(() => undefined);
  container?.stop();
});

const iso = (ms: number) => new Date(ms).toISOString();
const post = (url: string, who: Record<string, string>, payload: unknown, key: string = randomUUID()) =>
  svc.http.inject({ method: 'POST', url, headers: { ...who, 'content-type': 'application/json', 'idempotency-key': key }, payload: JSON.stringify(payload) });
const get = (url: string, who: Record<string, string>) => svc.http.inject({ method: 'GET', url, headers: who });
const json = (r: { payload: string }) => JSON.parse(r.payload) as Record<string, unknown>;

const createBody = (o: { reviewIds?: string[]; summary?: string } = {}) => ({
  requester: 'AGENCY',
  agencyName: '한국콘텐츠진흥원',
  receivedAt: iso(NOW - HOUR),
  deadline: 'H24',
  reviewIds: o.reviewIds ?? [randomUUID(), randomUUID()],
  summary: o.summary ?? '불법 거래 게시물 통보',
});

const noticeRow = async (noticeId: string) =>
  (await adminDb.query<Record<string, unknown>>('select status, deadline, requester, review_ids, taken_down_at, withdrawn_at from takedown_notice where id = $1', [noticeId])).rows[0];
const actionRows = async (noticeId: string) =>
  (await adminDb.query<Record<string, unknown>>('select action, reason, octet_length(request_hash) as hash_len from takedown_notice_action where notice_id = $1 order by created_at', [noticeId])).rows;
const auditTypes = async (noticeId: string) =>
  (await adminDb.query<{ record_type: string }>('select record_type from audit_chain where record_id = $1 order by seq', [noticeId])).rows.map((r) => r.record_type);

const rawNotice = (o: Record<string, unknown> = {}) => ({
  id: randomUUID(),
  requested_by: 'it-operator',
  idempotency_key: randomUUID(),
  request_hash: 'a'.repeat(64),
  requester: 'AGENCY',
  agency_name: '시험기관',
  received_at: iso(NOW - HOUR),
  deadline: 'H24',
  due_at: iso(NOW + 23 * HOUR),
  review_ids: JSON.stringify([randomUUID()]),
  summary: '시험 통보',
  status: 'OPEN',
  created_at: iso(NOW),
  updated_at: iso(NOW),
  ...o,
});

const INSERT_NOTICE = `insert into takedown_notice
  (id, requested_by, idempotency_key, request_hash, requester, agency_name, received_at, deadline, due_at, review_ids, summary, status, created_at, updated_at)
  values ($1::uuid, $2, $3::uuid, $4, $5, $6, $7::timestamptz, $8, $9::timestamptz, $10::jsonb, $11, $12, $13::timestamptz, $14::timestamptz)`;
const noticeParams = (r: ReturnType<typeof rawNotice>) => [r.id, r.requested_by, r.idempotency_key, r.request_hash, r.requester, r.agency_name, r.received_at, r.deadline, r.due_at, r.review_ids, r.summary, r.status, r.created_at, r.updated_at];

const rawAction = (noticeId: string, o: Record<string, unknown> = {}) => ({
  id: randomUUID(),
  notice_id: noticeId,
  action: 'TAKEDOWN',
  idempotency_key: randomUUID(),
  request_hash: Buffer.alloc(32, 7),
  reason: '통보 차단',
  actor_ref: randomUUID(),
  created_at: iso(NOW),
  ...o,
});
const INSERT_ACTION = `insert into takedown_notice_action (id, notice_id, action, idempotency_key, request_hash, reason, actor_ref, created_at)
  values ($1::uuid, $2::uuid, $3, $4::uuid, $5::bytea, $6, $7::uuid, $8::timestamptz)`;
const actionParams = (a: ReturnType<typeof rawAction>) => [a.id, a.notice_id, a.action, a.idempotency_key, a.request_hash, a.reason, a.actor_ref, a.created_at];

/** 감사 체인 머리 행. 감사 실패를 만들려고 잠깐 지웠다가 같은 값으로 되돌린다 */
async function saveAuditHead(): Promise<Record<string, string>> {
  const r = await adminDb.query<Record<string, string>>(
    "select last_seq::text as last_seq, encode(last_hash, 'hex') as last_hash, mac_seq::text as mac_seq, encode(last_mac, 'hex') as last_mac from audit_chain_head where id = 1",
  );
  return r.rows[0]!;
}
async function restoreAuditHead(h: Record<string, string>): Promise<void> {
  await adminDb.query(
    "insert into audit_chain_head (id, last_seq, last_hash, mac_seq, last_mac) values (1, $1::bigint, decode($2, 'hex'), $3::bigint, decode($4, 'hex')) on conflict (id) do update set last_seq = excluded.last_seq, last_hash = excluded.last_hash, mac_seq = excluded.mac_seq, last_mac = excluded.last_mac",
    [h.last_seq, h.last_hash, h.mac_seq, h.last_mac],
  );
}

describe('F-07-11 ops 0040 통보 표(PostgreSQL)', () => {
  test('MIG-02 [ASVS v5.0.0-8.3.1] 통보 등록·차단·철회가 0040 표와 감사 체인에 한 트랜잭션으로 남는다', async () => {
    const operator = identity.ops('operator');
    const body = createBody();
    const created = await post('/v1/ops/compliance/notices', operator, body);
    expect(created.statusCode, created.payload).toBe(201);
    const noticeId = json(created).noticeId as string;

    expect(await noticeRow(noticeId)).toMatchObject({ status: 'OPEN', deadline: 'H24', requester: 'AGENCY', review_ids: body.reviewIds });
    expect(await auditTypes(noticeId)).toEqual(['NOTICE_CREATED']);

    const taken = await post(`/v1/ops/compliance/notices/${noticeId}/takedown`, operator, { reason: '통보 차단 사유' });
    expect(taken.statusCode, taken.payload).toBe(200);
    expect(await noticeRow(noticeId)).toMatchObject({ status: 'TAKEN_DOWN' });
    expect((await noticeRow(noticeId))!.taken_down_at).not.toBeNull();
    expect(await actionRows(noticeId)).toEqual([{ action: 'TAKEDOWN', reason: '통보 차단 사유', hash_len: 32 }]);
    expect(await auditTypes(noticeId)).toEqual(['NOTICE_CREATED', 'NOTICE_TAKEN_DOWN']);
    expect(core.applyCalls.at(-1)).toMatchObject({ noticeId, reviewIds: body.reviewIds, deadline: 'H24', reason: '통보 차단 사유' });

    const withdrawn = await post(`/v1/ops/compliance/notices/${noticeId}/withdrawal`, operator, { reason: '통보 철회 사유' });
    expect(withdrawn.statusCode, withdrawn.payload).toBe(200);
    expect(await noticeRow(noticeId)).toMatchObject({ status: 'WITHDRAWN' });
    expect(await actionRows(noticeId)).toMatchObject([
      { action: 'TAKEDOWN', reason: '통보 차단 사유', hash_len: 32 },
      { action: 'WITHDRAWAL', reason: '통보 철회 사유', hash_len: 32 },
    ]);
    expect(await auditTypes(noticeId)).toEqual(['NOTICE_CREATED', 'NOTICE_TAKEN_DOWN', 'NOTICE_WITHDRAWN']);
    expect(core.withdrawCalls.at(-1)).toMatchObject({ noticeId, reason: '통보 철회 사유' });
  });

  test('MIG-02 ② 상태·기한 CHECK, 두 멱등 유일 색인, ops_app 권한(지우기 없음)이 실제 DB에서 돈다', async () => {
    const applied = (await adminDb.query<{ name: string }>("select name from peaket_migration where name = '0040_compliance_notice.sql'")).rows;
    expect(applied).toEqual([{ name: '0040_compliance_notice.sql' }]);
    // 상태·기한·기관·요약 CHECK
    for (const bad of [{ status: 'CLOSED' }, { deadline: 'H1' }, { requester: 'ETC' }, { agency_name: '' }, { agency_name: '가'.repeat(101) }, { summary: '가'.repeat(2_001) }]) {
      await expect(adminDb.query(INSERT_NOTICE, noticeParams(rawNotice(bad)))).rejects.toMatchObject({ code: '23514' });
    }
    // (requested_by, idempotency_key) 유일
    const first = rawNotice();
    await adminDb.query(INSERT_NOTICE, noticeParams(first));
    await expect(adminDb.query(INSERT_NOTICE, noticeParams(rawNotice({ requested_by: first.requested_by, idempotency_key: first.idempotency_key })))).rejects.toMatchObject({ code: '23505' });

    // action CHECK·사유 길이 CHECK·(notice_id, action, idempotency_key) 유일
    await expect(adminDb.query(INSERT_ACTION, actionParams(rawAction(first.id as string, { action: 'RELEASE' })))).rejects.toMatchObject({ code: '23514' });
    await expect(adminDb.query(INSERT_ACTION, actionParams(rawAction(first.id as string, { reason: '' })))).rejects.toMatchObject({ code: '23514' });
    const action = rawAction(first.id as string);
    await adminDb.query(INSERT_ACTION, actionParams(action));
    await expect(adminDb.query(INSERT_ACTION, actionParams(rawAction(first.id as string, { action: action.action, idempotency_key: action.idempotency_key })))).rejects.toMatchObject({ code: '23505' });

    // 칸 타입: review_ids jsonb, request_hash bytea
    const types = (await adminDb.query<{ table_name: string; column_name: string; data_type: string }>(
      "select table_name, column_name, data_type from information_schema.columns where table_schema = 'public' and ((table_name = 'takedown_notice' and column_name = 'review_ids') or (table_name = 'takedown_notice_action' and column_name = 'request_hash'))",
    )).rows;
    expect(types).toMatchObject([
      { table_name: 'takedown_notice', column_name: 'review_ids', data_type: 'jsonb' },
      { table_name: 'takedown_notice_action', column_name: 'request_hash', data_type: 'bytea' },
    ]);

    // ops_app은 읽기·넣기·고치기만 한다(행 지우기 없음)
    const priv = (await adminDb.query<{ s: boolean; i: boolean; u: boolean; d: boolean }>(
      "select has_table_privilege('ops_app', 'takedown_notice', 'SELECT') as s, has_table_privilege('ops_app', 'takedown_notice', 'INSERT') as i, has_table_privilege('ops_app', 'takedown_notice', 'UPDATE') as u, has_table_privilege('ops_app', 'takedown_notice', 'DELETE') as d",
    )).rows[0]!;
    expect(priv).toEqual({ s: true, i: true, u: true, d: false });
    const privAction = (await adminDb.query<{ s: boolean; i: boolean; d: boolean }>(
      "select has_table_privilege('ops_app', 'takedown_notice_action', 'SELECT') as s, has_table_privilege('ops_app', 'takedown_notice_action', 'INSERT') as i, has_table_privilege('ops_app', 'takedown_notice_action', 'DELETE') as d",
    )).rows[0]!;
    expect(privAction).toEqual({ s: true, i: true, d: false });
    // 감사 적재를 같은 트랜잭션에서 하려면 ops_app이 체인 표에 넣고 머리 행을 고칠 수 있어야 한다
    const privAudit = (await adminDb.query<{ chain: boolean; headSelect: boolean; headUpdate: boolean }>(
      "select has_table_privilege('ops_app', 'audit_chain', 'INSERT') as chain, has_table_privilege('ops_app', 'audit_chain_head', 'SELECT') as \"headSelect\", has_table_privilege('ops_app', 'audit_chain_head', 'UPDATE') as \"headUpdate\"",
    )).rows[0]!;
    expect(privAudit).toEqual({ chain: true, headSelect: true, headUpdate: true });

    await adminDb.query('set role ops_app');
    try {
      const viaApp = rawNotice();
      await adminDb.query(INSERT_NOTICE, noticeParams(viaApp));
      await adminDb.query('update takedown_notice set summary = $2 where id = $1::uuid', [viaApp.id, 'ops_app 고침']);
      await expect(adminDb.query('delete from takedown_notice where id = $1::uuid', [viaApp.id])).rejects.toMatchObject({ code: '42501' });
      await expect(adminDb.query('delete from takedown_notice_action where id = $1::uuid', [action.id])).rejects.toMatchObject({ code: '42501' });
    } finally {
      await adminDb.query('reset role');
    }
  });

  test('MIG-02 ③ 같은 키의 동시 등록은 하나의 통보·감사 기록으로 접힌다', async () => {
    const operator = identity.ops('operator');
    const key = randomUUID();
    const body = createBody();
    const [a, b] = await Promise.all([
      post('/v1/ops/compliance/notices', operator, body, key),
      post('/v1/ops/compliance/notices', operator, body, key),
    ]);
    expect([a.statusCode, b.statusCode], `${a.payload} / ${b.payload}`).toEqual([201, 201]);
    expect(json(a).noticeId).toBe(json(b).noticeId);
    const noticeId = json(a).noticeId as string;
    const rows = (await adminDb.query<{ n: string }>('select count(*) as n from takedown_notice where requested_by = $1 and idempotency_key = $2::uuid', [operator['x-user-id'], key])).rows[0]!;
    expect(Number(rows.n)).toBe(1);
    expect(await auditTypes(noticeId)).toEqual(['NOTICE_CREATED']);
  });

  test('MIG-02 ④ 감사 적재가 실패하면 통보 등록·차단이 503으로 되돌아간다(실제 트랜잭션)', async () => {
    const operator = identity.ops('operator');
    const head = await saveAuditHead();
    await adminDb.query('delete from audit_chain_head where id = 1');
    try {
      // 등록: 감사가 없으면 통보 행도 남지 않는다
      const body = createBody();
      const failed = await post('/v1/ops/compliance/notices', operator, body);
      expect(failed.statusCode).toBe(503);
      expect(json(failed).type).toBe('https://peaket.example/problems/compliance-audit-unavailable');
      const id = json(failed).noticeId;
      expect(id).toBeUndefined();
      const count = (await adminDb.query<{ n: string }>('select count(*) as n from takedown_notice where requested_by = $1 and review_ids = $2::jsonb', [operator['x-user-id'], JSON.stringify(body.reviewIds)])).rows[0]!;
      expect(Number(count.n)).toBe(0);
    } finally {
      await restoreAuditHead(head);
    }

    // 차단: 감사가 없으면 OPEN과 무조치가 그대로 남는다
    const created = await post('/v1/ops/compliance/notices', operator, createBody());
    expect(created.statusCode).toBe(201);
    const noticeId = json(created).noticeId as string;
    const before = await saveAuditHead();
    await adminDb.query('delete from audit_chain_head where id = 1');
    try {
      const key = randomUUID();
      core.applyCalls.length = 0;
      const failed = await post(`/v1/ops/compliance/notices/${noticeId}/takedown`, operator, { reason: '통보 차단' }, key);
      expect(failed.statusCode).toBe(503);
      expect(json(failed).type).toBe('https://peaket.example/problems/compliance-audit-unavailable');
      expect(await noticeRow(noticeId)).toMatchObject({ status: 'OPEN' });
      expect(await actionRows(noticeId)).toHaveLength(0);
      expect(await auditTypes(noticeId)).toEqual(['NOTICE_CREATED']);
    } finally {
      await restoreAuditHead(before);
    }
    expect((await post(`/v1/ops/compliance/notices/${noticeId}/takedown`, operator, { reason: '통보 차단' })).statusCode).toBe(200);
    expect(await actionRows(noticeId)).toMatchObject([{ action: 'TAKEDOWN', reason: '통보 차단' }]);
    expect(await auditTypes(noticeId)).toEqual(['NOTICE_CREATED', 'NOTICE_TAKEN_DOWN']);
  });
});
