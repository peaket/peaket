// F-06-3-s2b2 판 A 통합 시험의 공용 무대(payout-approval-cutover·audit-payout-source가 함께 쓴다).
// 정본: docs/review/plans/F-06-3-s2b2.md §3·§5, ADR-0465, docs/data.md '지급 승인 공용 경로'.
// 두 표가 같은지는 두 길로 본다: 이 파일이 따로 적은 열아홉 칸 대조(값을 그대로 보인다)와 제품의 대조 파일 db/payout-legacy-compare.sql(0행).
import { randomUUID } from 'node:crypto';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runMigrations, type MigrationClient, type RunMigrationsOptions } from '@peaket/platform/migrations';
import pg from 'pg';
import { expect } from 'vitest';
import type { AuditRecord } from '../src/modules/audit/audit.js';
import type { PayoutApprovalRecord } from '../src/modules/payouts/index.js';

export const MIGRATIONS = fileURLToPath(new URL('../migrations', import.meta.url));
const COMPARE_FILE = fileURLToPath(new URL('../db/payout-legacy-compare.sql', import.meta.url));
/** v1.0.0 태그에 든 마지막 ops 마이그레이션(git ls-tree v1.0.0 services/ops-svc/migrations/) */
export const V1_LAST_MIGRATION = '0064_fraud_graph_node.sql';
/** 번호는 합치는 차례로 정해지므로 이름 끝으로 찾는다(계획 §2) */
export const FOLLOW_SUFFIX = '_payout_approval_follow.sql';

const KST = (local: string): number => Date.parse(`${local}+09:00`);
export const T0 = KST('2026-11-16T10:00:00.123');
export const PAYOUT_DATE = '2026-11-20';
export const MINUTE = 60_000;

const sqlFiles = (): string[] => readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort();

/** 따라쓰기 마이그레이션 파일 이름. 없거나 둘이면 시험이 빨강이다 */
export function followMigration(): string {
  const found = sqlFiles().filter((f) => f.endsWith(FOLLOW_SUFFIX));
  if (found.length !== 1) throw new Error(`ops 마이그레이션 *${FOLLOW_SUFFIX}이 하나여야 한다: ${found.length}개`);
  return found[0]!;
}

const asMigrationClient = (client: pg.Client): MigrationClient => ({
  query: async (text: string, params?: readonly unknown[]) => client.query(text, params as unknown[] | undefined),
});

/** keep이 고른 파일만 든 사본 폴더로 올린다. 차례의 앞부분만 올린 DB(앞 판의 DB)를 만들 때 쓴다 */
export async function migrateOnly(url: string, keep: (file: string) => boolean, over: Partial<RunMigrationsOptions> = {}): Promise<string[]> {
  const dir = mkdtempSync(join(tmpdir(), 'ops-s2b2-mig-'));
  const client = new pg.Client({ connectionString: url, application_name: 'ops-s2b2-migrate' });
  try {
    cpSync(MIGRATIONS, dir, { recursive: true });
    for (const f of sqlFiles()) if (!keep(f)) rmSync(join(dir, f));
    await client.connect();
    const result = await runMigrations({ client: asMigrationClient(client), dir, legacy: { table: 'ops_migration', kind: 'name' }, log: () => undefined, ...over });
    return result.applied;
  } finally {
    await client.end().catch(() => undefined);
    rmSync(dir, { recursive: true, force: true });
  }
}

export async function connect(url: string, applicationName?: string): Promise<pg.Client> {
  const client = new pg.Client({ connectionString: url, ...(applicationName ? { application_name: applicationName } : {}) });
  await client.connect();
  return client;
}

export type Cells = Record<string, unknown>;
export const rowsOf = async (c: pg.Client, text: string, params: unknown[] = []): Promise<Cells[]> => (await c.query<Cells>(text, params)).rows;

// ── 승인 기록과 감사 글 ────────────────────────────────────────────────────
export const REQUESTER = randomUUID();
export const COMMANDER = randomUUID();
export const SECOND_COMMANDER = randomUUID();

export const pending = (over: Partial<PayoutApprovalRecord> = {}): PayoutApprovalRecord => ({
  approvalId: randomUUID(),
  batchId: randomUUID(),
  pg: 'TOSS',
  pgStore: 'ESCROW',
  payoutDate: PAYOUT_DATE,
  amount: 2_500_000_000,
  statementCount: 3,
  payeeDigest: 'a'.repeat(64),
  status: 'PENDING_APPROVAL',
  requesterId: REQUESTER,
  requesterRole: 'operator',
  approverId: null,
  reasonText: '지급 묶음 승인 요청',
  failure: null,
  createdAt: new Date(T0),
  updatedAt: new Date(T0),
  approvedAt: null,
  executedAt: null,
  version: 1,
  ...over,
});

// 앱이 만드는 다음 상태와 같은 칸만 바꾼다(v1.0.0과 지금의 application/payout-approvals.ts approve·reject, v1.0.0 expireDue)
const next = (r: PayoutApprovalRecord, over: Partial<PayoutApprovalRecord>, minutes: number): PayoutApprovalRecord => ({
  ...r,
  ...over,
  updatedAt: new Date(T0 + minutes * MINUTE),
  version: r.version + 1,
});
export const executing = (r: PayoutApprovalRecord, minutes: number, approverId = COMMANDER): PayoutApprovalRecord =>
  next(r, { status: 'EXECUTING', approverId, approvedAt: new Date(T0 + minutes * MINUTE) }, minutes);
export const done = (r: PayoutApprovalRecord, minutes: number): PayoutApprovalRecord => next(r, { status: 'DONE', executedAt: new Date(T0 + minutes * MINUTE) }, minutes);
export const failed = (r: PayoutApprovalRecord, minutes: number): PayoutApprovalRecord => next(r, { status: 'FAILED', failure: '지급대행을 시작할 수 없습니다' }, minutes);
export const rejected = (r: PayoutApprovalRecord, minutes: number, approverId = COMMANDER): PayoutApprovalRecord =>
  next(r, { status: 'REJECTED', approverId, reasonText: '금액 확인 필요' }, minutes);
export const expired = (r: PayoutApprovalRecord, minutes: number): PayoutApprovalRecord => next(r, { status: 'EXPIRED', failure: 'DEADLINE_PASSED' }, minutes);

const RECORD_TYPE: Readonly<Record<Exclude<PayoutApprovalRecord['status'], 'APPROVED'>, string>> = {
  PENDING_APPROVAL: 'PAYOUT_APPROVAL_REQUESTED',
  EXECUTING: 'PAYOUT_BATCH_EXECUTING',
  DONE: 'PAYOUT_BATCH_DONE',
  FAILED: 'PAYOUT_BATCH_FAILED',
  REJECTED: 'PAYOUT_APPROVAL_REJECTED',
  EXPIRED: 'PAYOUT_APPROVAL_EXPIRED',
};

/** 그 상태로 넘어갈 때 앱이 남기는 감사 기록(v1.0.0 payout-approvals.ts의 payoutBase와 갈래별 칸) */
export function auditOf(r: PayoutApprovalRecord, extra: Record<string, unknown> = {}): AuditRecord {
  if (r.status === 'APPROVED') throw new Error('APPROVED는 앱이 쓰지 않는 상태라 감사 기록이 없다');
  const base = { batchId: r.batchId, pg: r.pg, pgStore: r.pgStore, payoutDate: r.payoutDate, amount: r.amount, statementCount: r.statementCount, requesterId: r.requesterId };
  const own: Record<string, unknown> =
    r.status === 'PENDING_APPROVAL'
      ? { reasonText: r.reasonText }
      : r.status === 'FAILED'
        ? { failure: r.failure }
        : r.status === 'REJECTED'
          ? { reason: r.reasonText }
          : r.status === 'EXPIRED'
            ? { closeReason: 'DEADLINE_PASSED', postponedPayoutDate: '2026-11-23' }
            : {};
  return { recordType: RECORD_TYPE[r.status], recordId: r.approvalId, payload: { ...base, ...own, status: r.status, ...extra }, nowMs: r.updatedAt.getTime() };
}

/** 수기 포트원 실행 감사(v1.0.0 recordPortoneExecution). record_id가 승인 ID가 아니라 묶음 ID다 */
export const portoneAudit = (batchId: string, amount: number, nowMs = T0): AuditRecord => ({
  recordType: 'PAYOUT_PORTONE_EXECUTION',
  recordId: batchId,
  payload: { batchId, bulkPayoutId: 'bulk-1', pg: 'PORTONE', status: 'SUBMITTED', amount, statementCount: 3, basis: 'PORTONE_CONSOLE', actorRef: COMMANDER },
  nowMs,
});

// ── 두 표 대조 ─────────────────────────────────────────────────────────────
const LEGACY_ROWS = `
  select id::text as id, batch_id::text as batch_id, batch_id::text as target_ref, pg, pg_store, payout_date::text as payout_date, amount::text as amount,
         statement_count, status, requester_id::text as requester_id, requester_role, approver_id::text as approver_id, reason_text, failure,
         created_at::text as created_at, updated_at::text as updated_at, approved_at::text as approved_at, executed_at::text as executed_at, version, payee_digest
    from payout_approval order by id`;
const SHARED_ROWS = `
  select r.id::text as id, d.batch_id::text as batch_id, r.target_ref, d.pg, d.pg_store, d.payout_date::text as payout_date, r.amount::text as amount,
         d.statement_count, r.status, r.requested_by::text as requester_id, r.requester_role, r.approver_id::text as approver_id, r.reason_text, d.failure,
         r.created_at::text as created_at, r.updated_at::text as updated_at, d.approved_at::text as approved_at, d.executed_at::text as executed_at, r.version, d.payee_digest
    from approval_request r left join payout_batch_approval d on d.approval_id = r.id where r.kind = 'PAYOUT_BATCH' order by r.id`;

export const legacyRows = (c: pg.Client): Promise<Cells[]> => rowsOf(c, LEGACY_ROWS);
export const sharedRows = (c: pg.Client): Promise<Cells[]> => rowsOf(c, SHARED_ROWS);

/** 제품의 대조 파일을 읽기 전용 트랜잭션에서 돌린다(RB-24가 사람에게 시키는 그대로). 쓰는 문장이 섞이면 25006으로 실패한다 */
export async function compareFile(c: pg.Client): Promise<Cells[]> {
  if (!existsSync(COMPARE_FILE)) throw new Error('services/ops-svc/db/payout-legacy-compare.sql이 없다(계획 §3.4)');
  const text = readFileSync(COMPARE_FILE, 'utf8');
  await c.query('begin read only');
  try {
    const rows = await rowsOf(c, text);
    return rows.map((r) => ({ approval_id: String(r.approval_id), difference: r.difference })).sort((a, b) => `${a.approval_id}${String(a.difference)}`.localeCompare(`${b.approval_id}${String(b.difference)}`));
  } finally {
    await c.query('rollback');
  }
}

/** 두 표가 행 수·모든 칸까지 같고(rows개) 대조 파일도 0행이다 */
export async function expectSameTables(c: pg.Client, rows: number): Promise<void> {
  const legacy = await legacyRows(c);
  expect(legacy).toHaveLength(rows);
  expect(legacy).toEqual(await sharedRows(c));
  expect(await compareFile(c)).toEqual([]);
}

/** 지급 승인이 닿는 네 표와 감사 사슬의 모든 칸 */
export async function snapshot(c: pg.Client): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {};
  for (const t of ['approval_request', 'payout_batch_approval', 'approval_vote', 'payout_approval', 'audit_chain', 'audit_chain_head']) {
    out[t] = (await rowsOf(c, `select x::text as t from ${t} x order by x::text`)).map((r) => String(r.t));
  }
  return out;
}

/** 트리거를 부르지 않고 고친다(표 하나만 어긋나게 만들 때). 한 트랜잭션에만 걸려 다른 연결에 새지 않는다 */
export async function silently(c: pg.Client, ...statements: readonly [string, ...string[]]): Promise<void> {
  await c.query('begin');
  try {
    await c.query('set local session_replication_role = replica');
    for (const s of statements) {
      const r = await c.query(s);
      if ((r.rowCount ?? 0) < 1) throw new Error(`바꾼 행이 없다: ${s}`);
    }
    await c.query('commit');
  } catch (e) {
    await c.query('rollback');
    throw e;
  }
}

// ── 오류와 잠금 기다림 ─────────────────────────────────────────────────────
/** 드라이버가 감싼 오류의 안쪽까지 본 PostgreSQL 오류 */
export function pgErrorOf(e: unknown): pg.DatabaseError {
  for (let x: unknown = e; x instanceof Error; x = x.cause) if (x instanceof pg.DatabaseError) return x;
  throw new Error(`PostgreSQL 오류가 아니다: ${String(e)}`, { cause: e });
}

/** 실패해야 하는 일을 돌려 그 PostgreSQL 오류를 받는다. 성공하면 시험이 실패한다 */
export async function pgErrorFrom(work: Promise<unknown>): Promise<pg.DatabaseError> {
  try {
    await work;
  } catch (e) {
    return pgErrorOf(e);
  }
  throw new Error('PostgreSQL 오류로 실패해야 하는데 성공했다');
}

/** application_name이 name인 연결이 잠금을 기다릴 때까지 상태를 되풀이해 본다. 그 연결을 막는 쪽의 이름을 돌려준다 */
export async function blockersOf(c: pg.Client, name: string, timeoutMs = 15_000): Promise<string[]> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const rows = await rowsOf(
      c,
      `select distinct b.application_name as name
         from pg_stat_activity w cross join lateral unnest(pg_blocking_pids(w.pid)) as p(pid) join pg_stat_activity b on b.pid = p.pid
        where w.application_name = $1 and w.wait_event_type = 'Lock' order by 1`,
      [name],
    );
    if (rows.length > 0) return rows.map((r) => String(r.name));
    if (Date.now() > deadline) throw new Error(`${name} 연결이 ${timeoutMs}ms 안에 잠금을 기다리지 않는다`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}
