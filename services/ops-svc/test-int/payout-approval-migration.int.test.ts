// F-06-3-s2b 1단계: ops 0061의 backfill·미러 트리거·사전 점검을 실제 PostgreSQL 18에서 본다.
// 0060까지만 올린 DB(마이그레이션 폴더 사본에서 0061과 그 뒤 번호를 뺀 것)에 옛 payout_approval 행을 넣고 0061을 올린다.
// 정본: docs/review/plans/F-06-3-s2b.md §3.3·§3.4·§3.5·§6.4, docs/devops.md §7.1(확장→이전→축소).
// Docker 시험이다. 시험 단계에서는 작성만 하고, 구현 게이트에서 Docker 잠금을 잡고 돌린다.
import { randomUUID } from 'node:crypto';
import { cpSync, existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runMigrations, type MigrationClient } from '@peaket/platform/migrations';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { type PostgresContainer, startPostgres } from './postgres.js';

const MIGRATIONS = fileURLToPath(new URL('../migrations', import.meta.url));
const S2B_FILE = '0061_payout_approval_shared.sql';
const S2B_SOURCE = join(MIGRATIONS, S2B_FILE);
const HAS_0061 = existsSync(S2B_SOURCE);
const PAYOUT_DATE = '2026-11-20';
const DUE = '2026-11-19T06:00:00.000Z'; // 지급일 2026-11-20 전 영업일(목) 15:00 KST

let container: PostgresContainer | undefined;
let admin: pg.Client;
const dirs: string[] = [];

const missing = (): never => {
  throw new Error(`${S2B_FILE}이 없다. 0061이 backfill·트리거·사전 점검을 만들지 않으면 이 시험은 기준 트리에서 빨간불이다`);
};

/** 파일 이름 앞 네 자리 번호(번호가 없으면 null) */
const numberOf = (name: string): number | null => {
  const m = /^(\d{4})_/.exec(name);
  return m ? Number(m[1]) : null;
};
const S2B_NUMBER = numberOf(S2B_FILE)!;

/**
 * ops 마이그레이션 폴더의 사본. 0061과 그 뒤 번호의 .sql 파일을 모두 빼고 0060까지만 올릴 수 있게 한다.
 * 0061만 빼면 뒤 번호(예 F-04-21-close의 0062)가 먼저 올라가, 나중에 0061을 올릴 때 실행기가 '적용 순서가 파일 순서와 다르다'로 멈춘다(시험 이의 TO-1).
 */
function partialDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ops-s2b-mig-'));
  dirs.push(dir);
  cpSync(MIGRATIONS, dir, { recursive: true });
  for (const name of readdirSync(dir)) {
    const n = numberOf(name);
    if (name.endsWith('.sql') && n !== null && n >= S2B_NUMBER) rmSync(join(dir, name));
  }
  if (existsSync(join(dir, S2B_FILE))) throw new Error(`사본에 ${S2B_FILE}이 남았다`);
  return dir;
}

const asMigrationClient = (client: pg.Client): MigrationClient => ({
  query: async (sql: string, params?: readonly unknown[]) => client.query(sql, params as unknown[] | undefined),
});

async function runDir(url: string, dir: string) {
  const client = new pg.Client({ connectionString: url, application_name: 'ops-svc-s2b-migration-it' });
  await client.connect();
  try {
    return await runMigrations({
      client: asMigrationClient(client),
      dir,
      legacy: { table: 'ops_migration', kind: 'name' },
      log: () => undefined,
    });
  } finally {
    await client.end();
  }
}

async function newDatabase(name: string): Promise<string> {
  await admin.query(`create database ${name}`);
  const base = container!.urlFor('postgres', 'peaket-test').replace(/\/peaket$/, '');
  return `${base}/${name}`;
}

async function connect(url: string): Promise<pg.Client> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  return client;
}

const one = async (client: pg.Client, text: string, params: unknown[] = []): Promise<Record<string, any>> => (await client.query(text, params)).rows[0];
const many = async (client: pg.Client, text: string, params: unknown[] = []): Promise<Array<Record<string, any>>> => (await client.query(text, params)).rows;
const iso = (v: unknown): string => new Date(v as string | number | Date).toISOString();

interface LegacyRow {
  id: string;
  batchId: string;
  requester: string;
  status: string;
  approver: string | null;
  approvedAt: Date | null;
  executedAt: Date | null;
  failure: string | null;
}

async function insertLegacy(client: pg.Client, r: LegacyRow): Promise<void> {
  const t0 = new Date('2026-11-15T01:00:00.000Z');
  await client.query(
    `insert into payout_approval
       (id, batch_id, pg, pg_store, payout_date, amount, statement_count, status, requester_id, requester_role,
        approver_id, reason_text, failure, created_at, updated_at, approved_at, executed_at, version, payee_digest)
     values ($1, $2, 'TOSS', 'STANDARD', $3, $4, 3, $5, $6, 'operator', $7, '원래 요청 사유', $8, $9, $9, $10, $11, 1, $12)`,
    [r.id, r.batchId, PAYOUT_DATE, 24_920_000, r.status, r.requester, r.approver, r.failure, t0, r.approvedAt, r.executedAt, 'b'.repeat(64)],
  );
}

beforeAll(async () => {
  container = await startPostgres();
  admin = await connect(container.url);
});

afterAll(async () => {
  await admin?.end().catch(() => undefined);
  container?.stop();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('S2B-M 0061 마이그레이션(실제 PostgreSQL)', () => {
  test('S2B-M10 0060까지만 올린 DB의 옛 행을 0061이 상태별로 backfill하고, 승인임이 확실한 상태만 투표로 넣는다', async () => {
    if (!HAS_0061) missing();
    const url = await newDatabase('s2b_m10');
    const dir = partialDir();
    const before = await runDir(url, dir);
    expect(before.applied).toContain('0060_restriction_execution_wait.sql');
    expect(before.applied).not.toContain(S2B_FILE);

    const t1 = new Date('2026-11-15T02:00:00.000Z');
    const t2 = new Date('2026-11-15T03:00:00.000Z');
    const row = (status: string, o: { approver?: string | null; approvedAt?: Date | null; executedAt?: Date | null; failure?: string | null } = {}): LegacyRow => ({
      id: randomUUID(),
      batchId: randomUUID(),
      requester: randomUUID(),
      status,
      approver: o.approver === undefined ? randomUUID() : o.approver,
      approvedAt: o.approvedAt === undefined ? t1 : o.approvedAt,
      executedAt: o.executedAt ?? null,
      failure: o.failure ?? null,
    });
    const rows = {
      pending: row('PENDING_APPROVAL', { approver: null, approvedAt: null }),
      executing: row('EXECUTING'),
      done: row('DONE', { executedAt: t2 }),
      failed: row('FAILED', { failure: '지급대행 연결 실패' }),
      approved: row('APPROVED'),
      expired: row('EXPIRED', { failure: 'DEADLINE_PASSED' }),
      rejected: row('REJECTED', { failure: '실패 뒤 반려' }),
    };
    const client = await connect(url);
    try {
      for (const r of Object.values(rows)) await insertLegacy(client, r);
      // 0061을 사본에 더하고 다시 올린다
      cpSync(S2B_SOURCE, join(dir, S2B_FILE));
      const after = await runDir(url, dir);
      expect(after.applied).toEqual([S2B_FILE]);

      const requests = await many(client, "select * from approval_request where kind = 'PAYOUT_BATCH'");
      expect(requests).toHaveLength(7);
      const byId = new Map(requests.map((r) => [r.id, r]));
      // MQ-01: date 칸은 pg 드라이버가 로컬 자정 Date로 바꿔 TZ에 따라 하루가 밀린다. 글자 그대로(::text) 읽어 비교한다
      const detail = new Map((await many(client, 'select *, payout_date::text as payout_date_text from payout_batch_approval')).map((r) => [r.approval_id, r]));
      expect(detail.size).toBe(7);
      for (const [name, r] of Object.entries(rows)) {
        const ar = byId.get(r.id);
        expect(ar, name).toBeDefined();
        expect(ar, name).toMatchObject({
          kind: 'PAYOUT_BATCH',
          target_ref: r.batchId,
          requested_by: r.requester,
          requester_role: 'operator',
          required_approvals: 2,
          reason_code: 'PAYOUT_BATCH',
          reason_text: '원래 요청 사유',
          status: r.status,
          approver_id: r.approver,
          version: 1,
        });
        expect(Number(ar!.amount), name).toBe(24_920_000);
        expect(iso(ar!.due_at), name).toBe(DUE);
        // close_reason은 공용 의미(FAILED·EXPIRED)만 담는다. REJECTED는 반려 사유를 옛 표에 남기지 않는다
        expect(ar!.close_reason, name).toBe(r.status === 'FAILED' || r.status === 'EXPIRED' ? r.failure : null);
        const d = detail.get(r.id);
        expect(d, name).toMatchObject({
          batch_id: r.batchId,
          pg: 'TOSS',
          pg_store: 'STANDARD',
          statement_count: 3,
          payee_digest: 'b'.repeat(64),
          failure: r.failure,
          approved_at: r.approvedAt,
          executed_at: r.executedAt,
        });
        expect(d!.payout_date_text, name).toBe(PAYOUT_DATE);
      }

      // 투표 backfill은 EXECUTING·DONE·FAILED·APPROVED만. EXPIRED·REJECTED·PENDING은 아니다
      const voteIds = (await many(client, 'select request_id, approver_id from approval_vote')).map((v) => v.request_id).sort();
      expect(voteIds).toEqual([rows.approved, rows.done, rows.executing, rows.failed].map((r) => r.id).sort());
      expect(voteIds).not.toContain(rows.rejected.id);
      expect(voteIds).not.toContain(rows.expired.id);

      // 옛 표는 이름·행 그대로다(1단계는 축소하지 않는다)
      expect(await many(client, 'select id from payout_approval')).toHaveLength(7);
    } finally {
      await client.end();
    }
  });

  test('S2B-M11 0061 직후 옛 표 INSERT/UPDATE가 같은 트랜잭션에서 공용 표를 같은 version으로 따라잡는다', async () => {
    if (!HAS_0061) missing();
    const url = await newDatabase('s2b_m11');
    const dir = partialDir();
    await runDir(url, dir);
    cpSync(S2B_SOURCE, join(dir, S2B_FILE));
    expect((await runDir(url, dir)).applied).toEqual([S2B_FILE]);

    const client = await connect(url);
    try {
      const id = randomUUID();
      const batchId = randomUUID();
      const requester = randomUUID();
      const approver = randomUUID();
      const t0 = new Date('2026-11-15T01:00:00.000Z');
      const t1 = new Date('2026-11-15T02:00:00.000Z');
      const t2 = new Date('2026-11-15T03:00:00.000Z');
      await client.query('begin');
      try {
        await client.query(
          `insert into payout_approval
             (id, batch_id, pg, pg_store, payout_date, amount, statement_count, status, requester_id, requester_role,
              approver_id, reason_text, failure, created_at, updated_at, approved_at, executed_at, version)
           values ($1, $2, 'TOSS', 'STANDARD', $3, $4, 3, 'PENDING_APPROVAL', $5, 'operator', null, 'N-1 요청', null, $6, $6, null, null, 1)`,
          [id, batchId, PAYOUT_DATE, 24_920_000, requester, t0],
        );
        expect(await one(client, 'select status, version from approval_request where id = $1', [id])).toMatchObject({ status: 'PENDING_APPROVAL', version: 1 });

        await client.query("update payout_approval set status = 'EXECUTING', approver_id = $2, approved_at = $3, updated_at = $3, version = 2 where id = $1", [id, approver, t1]);
        expect(await one(client, 'select status, version, approver_id from approval_request where id = $1', [id])).toMatchObject({
          status: 'EXECUTING',
          version: 2,
          approver_id: approver,
        });
        expect(await many(client, 'select approver_id from approval_vote where request_id = $1', [id])).toEqual([{ approver_id: approver }]);

        await client.query("update payout_approval set status = 'DONE', executed_at = $2, updated_at = $2, version = 3 where id = $1", [id, t2]);
        expect(await one(client, 'select status, version from approval_request where id = $1', [id])).toMatchObject({ status: 'DONE', version: 3 });
        expect(await one(client, 'select executed_at from payout_batch_approval where approval_id = $1', [id])).toMatchObject({ executed_at: t2 });
        expect(await many(client, 'select approver_id from approval_vote where request_id = $1', [id])).toEqual([{ approver_id: approver }]);
        await client.query('commit');
      } catch (e) {
        await client.query('rollback').catch(() => undefined);
        throw e;
      }

      expect(await one(client, 'select status, version from payout_approval where id = $1', [id])).toMatchObject({ status: 'DONE', version: 3 });
      expect(await one(client, 'select status, version from approval_request where id = $1', [id])).toMatchObject({ status: 'DONE', version: 3 });
    } finally {
      await client.end();
    }
  });

  test('S2B-M12 사전 점검은 approver_id = requester_id인 옛 행에서 멈추고, 자식 표·트리거·backfill을 남기지 않는다', async () => {
    if (!HAS_0061) missing();
    const url = await newDatabase('s2b_m12');
    const dir = partialDir();
    await runDir(url, dir);

    const client = await connect(url);
    try {
      const id = randomUUID();
      const requester = randomUUID();
      await insertLegacy(client, {
        id,
        batchId: randomUUID(),
        requester,
        status: 'PENDING_APPROVAL',
        approver: requester, // 요청자와 승인자가 같은 잘못된 옛 행
        approvedAt: new Date('2026-11-15T02:00:00.000Z'),
        executedAt: null,
        failure: null,
      });

      cpSync(S2B_SOURCE, join(dir, S2B_FILE));
      const failed = await runDir(url, dir).then(
        () => undefined,
        (e: unknown) => e as { code?: string; file?: string; message?: string; cause?: { code?: string; message?: string } },
      );
      expect(failed, '잘못된 옛 행이면 0061이 실패해야 한다').toBeDefined();
      expect(failed!.code).toBe('STATEMENT_FAILED');
      expect(failed!.file).toBe(S2B_FILE);
      // RV-02: 문법 오류·다른 제약이 아니라 사전 점검이 멈춘 것임을 코드와 문구로 확인한다
      expect(failed!.cause?.code, '사전 점검은 RAISE EXCEPTION(P0001)이어야 한다').toBe('P0001');
      expect(failed!.cause?.message ?? '', '사전 점검 문구가 요청자·승인자 같은 행을 가리켜야 한다').toMatch(/approver_id|requester_id/i);

      // 파일 전체가 한 트랜잭션이라 자식 표·트리거·backfill이 모두 되돌아간다
      expect(await one(client, "select to_regclass('public.payout_batch_approval') as t")).toMatchObject({ t: null });
      expect(await one(client, "select count(*)::int as n from pg_trigger where tgname = 'payout_approval_mirror_trg'")).toMatchObject({ n: 0 });
      expect(await one(client, "select count(*)::int as n from approval_request where kind = 'PAYOUT_BATCH'")).toMatchObject({ n: 0 });
      expect(await one(client, 'select count(*)::int as n from peaket_migration where name = $1', [S2B_FILE])).toMatchObject({ n: 0 });
      // 옛 행은 그대로 남아 N-1 앱이 계속 돈다
      expect(await one(client, 'select count(*)::int as n from payout_approval where id = $1', [id])).toMatchObject({ n: 1 });
    } finally {
      await client.end();
    }
  });
});
