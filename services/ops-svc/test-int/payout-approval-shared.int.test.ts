// F-06-3-s2b 1단계: 지급 승인이 공용 승인 표(approval_request·approval_vote·payout_batch_approval)를
// 정본으로 읽고 쓰되, N-1 호환·되돌리기를 위해 payout_approval에도 같은 트랜잭션으로 쓰는지 실제 PostgreSQL 18에서 본다.
// 정본: docs/review/plans/F-06-3-s2b.md §3·§5·§6.4, docs/features/settlement.md §5.1·§6·§10,
// docs/data.md approval_request·approval_vote, docs/devops.md §7.1, ADR-0345·0349.
// Docker 시험이다. 시험 단계에서는 작성만 하고, 구현 게이트에서 Docker 잠금을 잡고 돌린다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createDatabase, createService, fakeClock, ProblemError, type Database } from '@peaket/platform';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import { ApprovalLifecycle } from '../src/modules/approvals/index.js';
import {
  approvalDueAt,
  PayoutApprovals,
  type ApprovalReauthVerifier,
  type PayoutBatchView,
  type PayoutPaymentClient,
} from '../src/modules/payouts/index.js';
import { FakeIdentity, quiet } from '../test/support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const KST = (local: string): number => Date.parse(`${local}+09:00`);
const NOW = KST('2026-11-15T10:00:00');
const PAYOUT_DATE = '2026-11-20';
const DUE = approvalDueAt(PAYOUT_DATE);
const DIGEST = 'a'.repeat(64);
const identity = new FakeIdentity();
const tokenAccount = new Map<string, string>();
const notified: Record<string, unknown>[] = [];
const alerts: Record<string, unknown>[] = [];
const clock = fakeClock({ now: NOW });

let container: PostgresContainer | undefined;
let db: Database;
let admin: pg.Client;
let svc: Awaited<ReturnType<typeof createService>>;

class TestReauth implements ApprovalReauthVerifier {
  async verify(token: string | undefined, o: { sessionId: string; act: 'APPROVAL' }) {
    if (token !== 'approval-token') throw new ProblemError({ type: 'reauth-required', status: 403, title: '다시 인증해 주세요' });
    return { accountId: tokenAccount.get(o.sessionId) ?? '', factors: ['password', 'totp', 'passkey'] };
  }
}

class FakePayments implements PayoutPaymentClient {
  batches: PayoutBatchView[] = [];
  readonly calls: string[] = [];
  failExecute = false;
  failExpire = false;
  expireReply: string | undefined;
  promoterIds: readonly string[] = ['promoter-1'];
  statementRows: Record<string, unknown>[] = [];
  async createBatch(input: { pg: 'TOSS' | 'PORTONE'; pgStore: PayoutBatchView['pgStore']; payoutDate: string }) {
    this.calls.push('create');
    const batch: PayoutBatchView = {
      batchId: randomUUID(),
      pg: input.pg,
      pgStore: input.pgStore,
      payoutDate: input.payoutDate,
      totalAmount: 24_920_000,
      statementCount: 3,
      payeeDigest: DIGEST,
      status: 'PENDING_APPROVAL',
    };
    this.batches.push(batch);
    return batch;
  }
  async releaseBatch() {
    this.calls.push('release');
  }
  async listBatches(filter: { status?: readonly string[] | undefined } = {}) {
    return this.batches.filter((b) => !filter.status || filter.status.includes(b.status));
  }
  async getBatchDetail(batchId: string) {
    return { batch: this.batches.find((b) => b.batchId === batchId)!, statements: [], payouts: [], holds: [], kycNotices: [] };
  }
  async collectGuarantee() {
    return { collection: { amount: 0 }, receivable: { promoterId: 'promoter-1' } };
  }
  async listCircuits() {
    return { items: [{ pg: 'TOSS' as const, state: 'closed' as const }] };
  }
  async approveBatch(batchId: string) {
    this.calls.push('approve');
    return { ...this.batches.find((b) => b.batchId === batchId)!, status: 'APPROVED' };
  }
  async executeBatch(batchId: string) {
    this.calls.push('execute');
    if (this.failExecute) throw new ProblemError({ type: 'payout-gateway-unavailable', status: 503, title: '지급대행을 시작할 수 없습니다' });
    const batch = this.batches.find((b) => b.batchId === batchId)!;
    batch.status = 'SUBMITTED';
    return { ...batch };
  }
  async expireBatch(batchId: string, input: { approvalId: string; postponedPayoutDate: string }) {
    this.calls.push('expire');
    if (this.failExpire) throw new ProblemError({ type: 'payout-batch-not-expellable', status: 409, title: '만료할 수 없는 묶음입니다' });
    const batch = this.batches.find((b) => b.batchId === batchId)!;
    const firstExpiry = batch.status !== 'EXPIRED';
    batch.status = 'EXPIRED';
    // MQ-02: 실제 payment 만료 응답(adapters/payment-http.ts, settlement §10의 F-06-3 S1b)처럼 판매자 목록과 첫 만료 표시를 함께 준다
    return { batchId, status: 'EXPIRED' as const, postponedPayoutDate: this.expireReply ?? input.postponedPayoutDate, promoterIds: this.promoterIds, firstExpiry };
  }
  async recordPortoneExecution(batchId: string) {
    this.calls.push('portone');
    return { ...this.batches.find((b) => b.batchId === batchId)!, status: 'SUBMITTED', portoneBulkPayoutId: 'bulk-1' };
  }
  async listStatements() {
    return this.statementRows;
  }
  async listReceivables() {
    return [];
  }
}

const payments = new FakePayments();
const reauth = new TestReauth();
const notifier = { async send(i: unknown) { notified.push(i as Record<string, unknown>); } };
const escalationAlerts = { async open(i: unknown) { alerts.push(i as Record<string, unknown>); } };

beforeAll(async () => {
  container = await startPostgres();
  await migrateOps(container.url);
  db = createDatabase({ url: container.url, applicationName: 'ops-svc-payout-shared-it' });
  admin = new pg.Client({ connectionString: container.url });
  await admin.connect();
  svc = await createService({
    name: 'ops-svc-payout-shared-it',
    module: AppModule.register({
      database: db,
      nowMs: NOW,
      payouts: { payments, reauth },
      approvals: { reauth, lifecycle: { notifier, alerts: escalationAlerts } },
    }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: quiet(),
    adminAuthz: identity,
  });
});

afterAll(async () => {
  await clearAuditFailure().catch(() => undefined);
  await svc?.close().catch(() => undefined);
  await admin?.end().catch(() => undefined);
  await db?.close().catch(() => undefined);
  container?.stop();
});

beforeEach(async () => {
  clock.advance(NOW - clock.now());
  payments.batches = [];
  payments.calls.length = 0;
  payments.failExecute = false;
  payments.failExpire = false;
  payments.expireReply = undefined;
  payments.promoterIds = ['promoter-1'];
  payments.statementRows = [];
  notified.length = 0;
  alerts.length = 0;
  tokenAccount.clear();
  // RV-01: 시험 하나가 남긴 승인 행이 다음 시험의 tick(만료)에 섞이지 않게 한다.
  // 이 파일이 만지는 표를 자식→부모로 비운다(기존 통합 시험의 truncate ... cascade 방식).
  await admin.query('truncate table approval_vote, payout_batch_approval, payout_approval, approval_request restart identity cascade');
});

const json = (r: { payload: string }): Record<string, any> => (r.payload === '' ? {} : (JSON.parse(r.payload) as Record<string, any>));
const headers = (role: 'viewer' | 'operator' | 'commander', token?: string): Record<string, string> => {
  const h = identity.ops(role);
  tokenAccount.set(h['x-session-id']!, h['x-user-id']!);
  return { ...h, 'content-type': 'application/json', ...(token ? { 'x-reauth-token': token } : {}) };
};
const noBody = (role: 'viewer' | 'operator' | 'commander', token?: string): Record<string, string> => {
  const h: Record<string, string> = { ...headers(role, token) };
  delete h['content-type'];
  return h;
};
const create = (h: Record<string, string> = headers('operator'), pgStore: PayoutBatchView['pgStore'] = 'STANDARD') =>
  svc.http.inject({ method: 'POST', url: '/v1/ops/payout-batches', headers: h, payload: JSON.stringify({ pg: 'TOSS', pgStore, payoutDate: PAYOUT_DATE }) });
const approve = (approvalId: string, h: Record<string, string> = noBody('commander', 'approval-token')) =>
  svc.http.inject({ method: 'POST', url: `/v1/ops/approval-requests/${approvalId}/approvals`, headers: h });
const reject = (approvalId: string, reason: string, h: Record<string, string> = headers('commander')) =>
  svc.http.inject({ method: 'POST', url: `/v1/ops/approval-requests/${approvalId}/rejections`, headers: h, payload: JSON.stringify({ reason }) });
const getApproval = (approvalId: string, h: Record<string, string> = noBody('commander')) =>
  svc.http.inject({ method: 'GET', url: `/v1/ops/approval-requests/${approvalId}`, headers: h });
const facts = (approvalId: string) =>
  svc.http.inject({ method: 'GET', url: `/internal/v1/payout-approvals/${approvalId}`, headers: noBody('commander') });
const tick = () => svc.app.get(ApprovalLifecycle).tick();
const iso = (v: unknown): string => new Date(v as string | number | Date).toISOString();
const one = async (text: string, params: unknown[] = []): Promise<Record<string, any>> => (await admin.query(text, params)).rows[0];
const many = async (text: string, params: unknown[] = []): Promise<Array<Record<string, any>>> => (await admin.query(text, params)).rows;
const n = async (text: string, params: unknown[] = []): Promise<number> => Number((await one(text, params)).n);

/** 감사 append 실패 주입(실제 트리거). OPSV-01과 같은 방식 */
const failAudit = async (recordType: string): Promise<void> => {
  await admin.query(`create or replace function s2b_fail_audit() returns trigger as $$
    begin
      if new.record_type = tg_argv[0] then raise exception 'injected audit failure'; end if;
      return new;
    end $$ language plpgsql`);
  await admin.query('drop trigger if exists s2b_fail_audit_trg on audit_chain');
  await admin.query(`create trigger s2b_fail_audit_trg before insert on audit_chain for each row execute function s2b_fail_audit('${recordType}')`);
};
async function clearAuditFailure(): Promise<void> {
  if (!admin) return;
  await admin.query('drop trigger if exists s2b_fail_audit_trg on audit_chain');
}

const batchOf = (r: { payload: string }): { approvalId: string; batchId: string } => {
  const body = json(r);
  return { approvalId: String(body.approvalId), batchId: String(body.batchId) };
};

describe('S2B-I 지급 승인 공용 표 경로(실제 PostgreSQL)', () => {
  test('S2B-I01 요청이 옛 표와 공용 표에 같은 승인을 만들고, 자식 표에 지급 고유 값을 둔다', async () => {
    const op = headers('operator');
    const created = await create(op);
    expect(created.statusCode, created.payload).toBe(202);
    const { approvalId, batchId } = batchOf(created);

    const request = await one(
      `select kind, target_ref, amount, requested_by, requester_role, required_approvals, status, reason_code,
              reason_text, close_reason, due_at, approver_id, version
         from approval_request where id = $1`,
      [approvalId],
    );
    expect(request).toMatchObject({
      kind: 'PAYOUT_BATCH',
      target_ref: batchId,
      requested_by: op['x-user-id'],
      requester_role: 'operator',
      required_approvals: 2,
      status: 'PENDING_APPROVAL',
      reason_code: 'PAYOUT_BATCH',
      reason_text: '지급 묶음 승인 요청',
      close_reason: null,
      approver_id: null,
      version: 1,
    });
    expect(Number(request.amount)).toBe(24_920_000);
    expect(iso(request.due_at)).toBe(DUE.toISOString());

    const detail = await one(
      `select batch_id, pg, pg_store, payout_date::text as payout_date, statement_count, payee_digest,
              failure, approved_at, executed_at
         from payout_batch_approval where approval_id = $1`,
      [approvalId],
    );
    expect(detail).toMatchObject({
      batch_id: batchId,
      pg: 'TOSS',
      pg_store: 'STANDARD',
      payout_date: PAYOUT_DATE,
      statement_count: 3,
      payee_digest: DIGEST,
      failure: null,
      approved_at: null,
      executed_at: null,
    });

    expect(await one('select status, version, approver_id from payout_approval where id = $1', [approvalId])).toMatchObject({
      status: 'PENDING_APPROVAL',
      version: 1,
      approver_id: null,
    });
    expect(await n('select count(*)::int as n from approval_vote where request_id = $1', [approvalId])).toBe(0);
  });

  test('S2B-I02 승인이 공용 표·투표·detail·옛 표를 같은 값으로 쓰고 facts도 같은 승인자를 준다', async () => {
    const op = headers('operator');
    const { approvalId } = batchOf(await create(op));
    const cmd = noBody('commander', 'approval-token');

    const ok = await approve(approvalId, cmd);
    expect(ok.statusCode, ok.payload).toBe(200);
    expect(json(ok)).toMatchObject({ status: 'DONE', approvals: [cmd['x-user-id']] });

    const request = await one('select status, approver_id, version from approval_request where id = $1', [approvalId]);
    expect(request).toMatchObject({ status: 'DONE', approver_id: cmd['x-user-id'], version: 3 });
    expect(await one('select status, approver_id, version from payout_approval where id = $1', [approvalId])).toMatchObject({
      status: 'DONE',
      approver_id: cmd['x-user-id'],
      version: 3,
    });

    const votes = await many('select request_id, approver_id, requester_id, approved_at from approval_vote where request_id = $1', [approvalId]);
    expect(votes).toHaveLength(1);
    expect(votes[0]).toMatchObject({ request_id: approvalId, approver_id: cmd['x-user-id'], requester_id: op['x-user-id'] });
    expect(votes[0]!.approver_id).not.toBe(votes[0]!.requester_id);
    expect(votes[0]!.approved_at).not.toBeNull();

    const detail = await one('select approved_at, executed_at from payout_batch_approval where approval_id = $1', [approvalId]);
    expect(detail.approved_at).not.toBeNull();
    expect(detail.executed_at).not.toBeNull();

    const got = await facts(approvalId);
    expect(got.statusCode, got.payload).toBe(200);
    expect(json(got)).toMatchObject({
      approvalId,
      kind: 'PAYOUT_BATCH',
      status: 'DONE',
      requiredApprovals: 2,
      approvals: [cmd['x-user-id']],
      approvedAt: iso(detail.approved_at),
    });
  });

  test('BX-T11 ⑲ 매표소 단말기 상점(ONSITE)의 지급 승인이 공용 표와 옛 표에 함께 적히고 승인까지 끝난다(ADR-0648)', async () => {
    const created = await create(headers('operator'), 'ONSITE');
    expect(created.statusCode, created.payload).toBe(202);
    const { approvalId } = batchOf(created);
    const storeIn = async (table: 'payout_batch_approval' | 'payout_approval', key: 'approval_id' | 'id') => (await one(`select pg_store from ${table} where ${key} = $1`, [approvalId])).pg_store;
    expect(await storeIn('payout_batch_approval', 'approval_id')).toBe('ONSITE');
    expect(await storeIn('payout_approval', 'id')).toBe('ONSITE');

    const ok = await approve(approvalId);
    expect(ok.statusCode, ok.payload).toBe(200);
    expect(await one('select status from approval_request where id = $1', [approvalId])).toEqual({ status: 'DONE' });
    expect(await one('select status, pg_store from payout_approval where id = $1', [approvalId])).toEqual({ status: 'DONE', pg_store: 'ONSITE' });
  });

  test('BX-T11 ⑳ 앞 판이 옛 표에 쓴 ONSITE 승인도 공용 표로 옮겨진다(ADR-0648)', async () => {
    const id = randomUUID();
    await admin.query(
      `insert into payout_approval (id, batch_id, pg, pg_store, payout_date, amount, statement_count, status, requester_id, requester_role, reason_text, created_at, updated_at, version, payee_digest)
       values ($1, $2, 'TOSS', 'ONSITE', $3, 88000, 1, 'PENDING_APPROVAL', $4, 'operator', 'N-1 요청', $5, $5, 1, $6)`,
      [id, randomUUID(), PAYOUT_DATE, randomUUID(), new Date(NOW), DIGEST],
    );
    expect(await one('select pg_store from payout_batch_approval where approval_id = $1', [id])).toEqual({ pg_store: 'ONSITE' });
  });

  test('S2B-I03 PENDING에서 반려는 공용 표에 사유를 남기고 투표를 만들지 않으며, GET은 A1V-15대로 원래 요청 사유를 보인다', async () => {
    const op = headers('operator');
    const { approvalId } = batchOf(await create(op));
    const cmd = headers('commander');
    payments.calls.length = 0;

    const rejected = await reject(approvalId, '금액 확인 필요', cmd);
    expect(rejected.statusCode, rejected.payload).toBe(200);
    expect(json(rejected)).toMatchObject({ status: 'REJECTED', closeReason: '금액 확인 필요' });

    expect(await one('select status, approver_id, close_reason, version from approval_request where id = $1', [approvalId])).toMatchObject({
      status: 'REJECTED',
      approver_id: cmd['x-user-id'],
      close_reason: '금액 확인 필요',
      version: 2,
    });
    expect(await one('select failure, approved_at from payout_batch_approval where approval_id = $1', [approvalId])).toMatchObject({
      failure: null,
      approved_at: null,
    });
    expect(await n('select count(*)::int as n from approval_vote where request_id = $1', [approvalId])).toBe(0);
    expect(payments.calls).toEqual(['release']);

    // A1V-15는 이 조각에서 고치지 않는다: DB 경로의 GET closeReason은 원래 요청 사유다(반려 응답만 사유를 보인다)
    const got = await getApproval(approvalId);
    expect(got.statusCode, got.payload).toBe(200);
    expect(json(got)).toMatchObject({ status: 'REJECTED', closeReason: '지급 묶음 승인 요청' });
    expect(await one('select status, version, approver_id from payout_approval where id = $1', [approvalId])).toMatchObject({
      status: 'REJECTED',
      version: 2,
      approver_id: cmd['x-user-id'],
    });
  });

  test('S2B-I04 실행 실패 뒤 반려는 반려자를 승인자로 투표에 넣지 않고, failure·approved_at은 첫 승인 값을 지킨다', async () => {
    const op = headers('operator');
    const { approvalId } = batchOf(await create(op));
    const first = noBody('commander', 'approval-token');
    payments.failExecute = true;

    const failed = await approve(approvalId, first);
    expect(failed.statusCode, failed.payload).toBe(503);
    const failedDetail = await one('select failure, approved_at from payout_batch_approval where approval_id = $1', [approvalId]);
    expect(failedDetail.failure).toEqual(expect.any(String));
    expect(failedDetail.approved_at).not.toBeNull();
    expect(await one('select status, approver_id, version from approval_request where id = $1', [approvalId])).toMatchObject({
      status: 'FAILED',
      approver_id: first['x-user-id'],
      version: 3,
    });
    expect(await many('select approver_id from approval_vote where request_id = $1', [approvalId])).toEqual([{ approver_id: first['x-user-id'] }]);

    payments.failExecute = false;
    const second = headers('commander');
    const rejected = await reject(approvalId, '실행 실패 뒤 반려', second);
    expect(rejected.statusCode, rejected.payload).toBe(200);
    expect(json(rejected)).toMatchObject({ status: 'REJECTED', closeReason: '실행 실패 뒤 반려' });

    expect(await one('select status, approver_id, close_reason, version from approval_request where id = $1', [approvalId])).toMatchObject({
      status: 'REJECTED',
      approver_id: second['x-user-id'],
      close_reason: '실행 실패 뒤 반려',
      version: 4,
    });
    const after = await one('select failure, approved_at from payout_batch_approval where approval_id = $1', [approvalId]);
    expect(after.failure).toBe(failedDetail.failure);
    expect(iso(after.approved_at)).toBe(iso(failedDetail.approved_at));
    // 반려자는 승인자가 아니다. 투표는 첫 승인자 한 표 그대로다
    expect(await many('select approver_id from approval_vote where request_id = $1', [approvalId])).toEqual([{ approver_id: first['x-user-id'] }]);

    const got = await getApproval(approvalId);
    expect(json(got)).toMatchObject({ status: 'REJECTED', closeReason: '지급 묶음 승인 요청' });
  });

  test('S2B-I05 실패 뒤 같은 승인자의 재승인은 투표를 늘리지 않고 DONE이 되며 failure는 남는다', async () => {
    const op = headers('operator');
    const { approvalId } = batchOf(await create(op));
    const first = noBody('commander', 'approval-token');
    payments.failExecute = true;

    expect((await approve(approvalId, first)).statusCode).toBe(503);
    const failedDetail = await one('select failure, approved_at from payout_batch_approval where approval_id = $1', [approvalId]);
    expect(failedDetail.failure).toEqual(expect.any(String));
    expect(await n('select count(*)::int as n from approval_vote where request_id = $1', [approvalId])).toBe(1);

    payments.failExecute = false;
    payments.calls.length = 0;
    clock.advance(60_000);
    const retried = await approve(approvalId, first);
    expect(retried.statusCode, retried.payload).toBe(200);
    expect(json(retried)).toMatchObject({ status: 'DONE' });

    expect(payments.calls).toEqual(['approve', 'execute']);
    expect(await n('select count(*)::int as n from approval_vote where request_id = $1', [approvalId])).toBe(1);
    expect(await one('select status, version, approver_id from approval_request where id = $1', [approvalId])).toMatchObject({
      status: 'DONE',
      version: 5,
      approver_id: first['x-user-id'],
    });
    const detail = await one('select failure, approved_at, executed_at from payout_batch_approval where approval_id = $1', [approvalId]);
    // 지금 유스케이스는 재승인 때 승인 시각을 다시 찍는다(동작을 바꾸지 않는다). failure는 지우지 않는다
    expect(detail.failure).toBe(failedDetail.failure);
    expect(iso(detail.approved_at)).toBe(new Date(clock.now()).toISOString());
    expect(detail.executed_at).not.toBeNull();
    expect(await one('select status, version from payout_approval where id = $1', [approvalId])).toMatchObject({ status: 'DONE', version: 5 });
  });

  test('S2B-I06 15시 만료가 공용 표·detail·감사를 함께 쓰고, 두 번째 tick은 아무것도 바꾸지 않는다', async () => {
    const op = headers('operator');
    const { approvalId, batchId } = batchOf(await create(op));
    clock.advance(DUE.getTime() - clock.now());

    expect(await tick()).toMatchObject({ expired: 1, failed: 0 });
    // 판매자마다 PAYOUT_POSTPONED 한 번, 미룬 지급일은 payment가 확인한 다음 영업일(settlement §10 15시 만료의 구현)
    expect(notified).toEqual([
      expect.objectContaining({
        approvalId,
        event: 'PAYOUT_POSTPONED',
        recipient: { kind: 'PARTNER', promoterId: 'promoter-1' },
        payoutDate: '2026-11-23',
      }),
    ]);
    expect(alerts).toEqual([expect.objectContaining({ approvalId, kind: 'settlement_batch_unapproved', dedupeKey: `payout-batch-unapproved:${batchId}`, batchId, pg: 'TOSS', payoutDate: PAYOUT_DATE, postponedPayoutDate: '2026-11-23' })]);

    expect(await one('select status, close_reason, version from approval_request where id = $1', [approvalId])).toMatchObject({
      status: 'EXPIRED',
      close_reason: 'DEADLINE_PASSED',
      version: 2,
    });
    expect(await one('select failure, approved_at from payout_batch_approval where approval_id = $1', [approvalId])).toMatchObject({
      failure: 'DEADLINE_PASSED',
      approved_at: null,
    });
    expect(await n('select count(*)::int as n from approval_vote where request_id = $1', [approvalId])).toBe(0);

    const audit = await one("select record_json from audit_chain where record_type = 'PAYOUT_APPROVAL_EXPIRED' and record_id = $1", [approvalId]);
    expect(audit.record_json).toMatchObject({ payload: { status: 'EXPIRED', closeReason: 'DEADLINE_PASSED', postponedPayoutDate: '2026-11-23' } });

    expect(await tick()).toMatchObject({ expired: 0, failed: 0 });
    expect(notified).toHaveLength(1);
    expect(alerts).toHaveLength(1);
    expect(await one('select status, version from payout_approval where id = $1', [approvalId])).toMatchObject({ status: 'EXPIRED', version: 2 });
  });

  test('S2B-I07 동시 승인은 한 번만 이기고 두 표의 version이 같으며 투표·payment 호출도 한 번이다', async () => {
    const op = headers('operator');
    const { approvalId } = batchOf(await create(op));
    payments.calls.length = 0;

    const [a, b] = await Promise.all([approve(approvalId), approve(approvalId)]);
    expect([a.statusCode, b.statusCode].sort()).toEqual([200, 409]);

    const request = await one('select status, version, approver_id from approval_request where id = $1', [approvalId]);
    const legacy = await one('select status, version, approver_id from payout_approval where id = $1', [approvalId]);
    expect(request).toMatchObject({ status: 'DONE', version: 3 });
    expect(legacy).toMatchObject({ status: 'DONE', version: 3 });
    expect(request.approver_id).toBe(legacy.approver_id);
    const votes = await many('select approver_id from approval_vote where request_id = $1', [approvalId]);
    expect(votes).toEqual([{ approver_id: request.approver_id }]);
    expect(payments.calls).toEqual(['approve', 'execute']);
  });

  test('S2B-I08 감사 append 실패는 공용 표·옛 표·payment를 모두 되돌린다', async () => {
    const op = headers('operator');
    const { approvalId } = batchOf(await create(op));
    payments.calls.length = 0;

    await failAudit('PAYOUT_BATCH_EXECUTING');
    try {
      const failed = await approve(approvalId);
      expect(failed.statusCode, failed.payload).toBe(500);
    } finally {
      await clearAuditFailure();
    }

    expect(await one('select status, version, approver_id from payout_approval where id = $1', [approvalId])).toMatchObject({
      status: 'PENDING_APPROVAL',
      version: 1,
      approver_id: null,
    });
    expect(await one('select status, version, approver_id, close_reason from approval_request where id = $1', [approvalId])).toMatchObject({
      status: 'PENDING_APPROVAL',
      version: 1,
      approver_id: null,
      close_reason: null,
    });
    expect(await one('select failure, approved_at from payout_batch_approval where approval_id = $1', [approvalId])).toMatchObject({
      failure: null,
      approved_at: null,
    });
    expect(await n('select count(*)::int as n from approval_vote where request_id = $1', [approvalId])).toBe(0);
    expect(payments.calls).toEqual([]);

    const retried = await approve(approvalId);
    expect(retried.statusCode, retried.payload).toBe(200);
    expect(json(retried)).toMatchObject({ status: 'DONE' });
  });

  test('S2B-I09 다른 승인 종류는 지급 목록·지급 상세·지급 facts에 섞이지 않는다', async () => {
    const op = headers('operator');
    const { approvalId, batchId } = batchOf(await create(op));
    const contractId = randomUUID();
    const adjustmentId = randomUUID();
    for (const [id, kind] of [
      [contractId, 'CONTRACT_TERMS_CHANGE'],
      [adjustmentId, 'SETTLEMENT_ADJUSTMENT'],
    ] as const) {
      await admin.query('insert into approval_request (id, kind, target_ref, requested_by, created_at, updated_at) values ($1, $2, $3, $4, now(), now())', [
        id,
        kind,
        randomUUID(),
        op['x-user-id'],
      ]);
    }
    const actor = { accountId: op['x-user-id']!, sessionId: op['x-session-id']!, role: 'commander' };
    const payouts = svc.app.get(PayoutApprovals);

    const list = await payouts.list({ limit: 100 }, actor);
    const ids = list.items.map((r) => r.approvalId);
    expect(ids).toContain(approvalId);
    expect(ids).not.toContain(contractId);
    expect(ids).not.toContain(adjustmentId);
    await expect(payouts.get(contractId, actor)).rejects.toMatchObject({ status: 404 });
    await expect(payouts.get(adjustmentId, actor)).rejects.toMatchObject({ status: 404 });
    expect(await payouts.facts(contractId)).toBeUndefined();
    expect(await payouts.facts(adjustmentId)).toBeUndefined();
    expect((await facts(contractId)).statusCode).toBe(404);
    expect((await facts(adjustmentId)).statusCode).toBe(404);

    const got = await getApproval(approvalId);
    expect(got.statusCode, got.payload).toBe(200);
    expect(json(got)).toMatchObject({ kind: 'PAYOUT_BATCH', targetRef: batchId, requiredApprovals: 2, amount: 24_920_000 });
    // 통합 승인함에서 지급 종류로 보이는 행은 이 지급 승인 하나뿐이다
    const inbox = await svc.http.inject({ method: 'GET', url: '/v1/ops/approval-requests?limit=100', headers: noBody('commander') });
    expect(inbox.statusCode, inbox.payload).toBe(200);
    const payoutRows = (json(inbox).items as Array<Record<string, any>>).filter((i) => i.kind === 'PAYOUT_BATCH');
    const inboxIds = payoutRows.map((i) => i.approvalId);
    expect(inboxIds).toContain(approvalId);
    expect(inboxIds).not.toContain(contractId);
    expect(inboxIds).not.toContain(adjustmentId);
  });

  test('S2B-I10 옛 표에 쓴 N-1 쓰기를 미러 트리거가 따라잡고, 전이할 때만 투표를 만든다', async () => {
    const id = randomUUID();
    const batchId = randomUUID();
    const requester = randomUUID();
    const approver = randomUUID();
    const t0 = new Date(NOW);
    const t1 = new Date(NOW + 60_000);
    const t2 = new Date(NOW + 120_000);
    await admin.query(
      `insert into payout_approval
         (id, batch_id, pg, pg_store, payout_date, amount, statement_count, status, requester_id, requester_role,
          approver_id, reason_text, failure, created_at, updated_at, approved_at, executed_at, version, payee_digest)
       values ($1, $2, 'TOSS', 'STANDARD', $3, $4, 3, 'PENDING_APPROVAL', $5, 'operator', null, 'N-1 요청', null, $6, $6, null, null, 1, $7)`,
      [id, batchId, PAYOUT_DATE, 24_920_000, requester, t0, DIGEST],
    );

    const created = await one('select id, kind, target_ref, amount, requested_by, status, due_at, version, close_reason from approval_request where id = $1', [id]);
    expect(created).toMatchObject({ id, kind: 'PAYOUT_BATCH', target_ref: batchId, status: 'PENDING_APPROVAL', version: 1, close_reason: null });
    expect(Number(created.amount)).toBe(24_920_000);
    expect(created.requested_by).toBe(requester);
    expect(iso(created.due_at)).toBe(DUE.toISOString());
    expect(await one('select pg, pg_store, payout_date::text as payout_date, payee_digest from payout_batch_approval where approval_id = $1', [id])).toMatchObject({
      pg: 'TOSS',
      pg_store: 'STANDARD',
      payout_date: PAYOUT_DATE,
      payee_digest: DIGEST,
    });
    expect(await n('select count(*)::int as n from approval_vote where request_id = $1', [id])).toBe(0);

    await admin.query("update payout_approval set status = 'EXECUTING', approver_id = $2, approved_at = $3, updated_at = $3, version = 2 where id = $1", [id, approver, t1]);
    expect(await one('select status, approver_id, version from approval_request where id = $1', [id])).toMatchObject({ status: 'EXECUTING', approver_id: approver, version: 2 });
    expect(await many('select approver_id, approved_at from approval_vote where request_id = $1', [id])).toEqual([{ approver_id: approver, approved_at: t1 }]);

    await admin.query("update payout_approval set status = 'DONE', executed_at = $2, updated_at = $2, version = 3 where id = $1", [id, t2]);
    expect(await one('select status, version from approval_request where id = $1', [id])).toMatchObject({ status: 'DONE', version: 3 });
    expect(await one('select executed_at from payout_batch_approval where approval_id = $1', [id])).toMatchObject({ executed_at: t2 });
    // DONE은 이미 있는 투표를 다시 넣지 않는다
    expect(await n('select count(*)::int as n from approval_vote where request_id = $1', [id])).toBe(1);
    expect(await n('select count(*)::int as n from approval_vote where request_id = $1 and approver_id = $2', [id, approver])).toBe(1);
  });

  test('S2B-I11 옛 표에 쓴 실패 뒤 반려도 투표를 늘리지 않고, close_reason은 공용 의미대로 NULL이다', async () => {
    const id = randomUUID();
    const batchId = randomUUID();
    const requester = randomUUID();
    const approver = randomUUID();
    const rejecter = randomUUID();
    const t0 = new Date(NOW);
    const t1 = new Date(NOW + 60_000);
    const t2 = new Date(NOW + 120_000);
    const t3 = new Date(NOW + 180_000);
    await admin.query(
      `insert into payout_approval
         (id, batch_id, pg, pg_store, payout_date, amount, statement_count, status, requester_id, requester_role,
          approver_id, reason_text, failure, created_at, updated_at, approved_at, executed_at, version, payee_digest)
       values ($1, $2, 'TOSS', 'STANDARD', $3, $4, 3, 'PENDING_APPROVAL', $5, 'operator', null, '원래 요청 사유', null, $6, $6, null, null, 1, $7)`,
      [id, batchId, PAYOUT_DATE, 24_920_000, requester, t0, DIGEST],
    );
    await admin.query("update payout_approval set status = 'EXECUTING', approver_id = $2, approved_at = $3, updated_at = $3, version = 2 where id = $1", [id, approver, t1]);
    await admin.query("update payout_approval set status = 'FAILED', failure = '지급대행 연결 실패', updated_at = $2, version = 3 where id = $1", [id, t2]);
    await admin.query("update payout_approval set status = 'REJECTED', approver_id = $2, updated_at = $3, version = 4 where id = $1", [id, rejecter, t3]);

    expect(await one('select status, approver_id, close_reason, version from approval_request where id = $1', [id])).toMatchObject({
      status: 'REJECTED',
      approver_id: rejecter,
      close_reason: null,
      version: 4,
    });
    const detail = await one('select failure, approved_at from payout_batch_approval where approval_id = $1', [id]);
    expect(detail).toMatchObject({ failure: '지급대행 연결 실패', approved_at: t1 });
    expect(await many('select approver_id from approval_vote where request_id = $1', [id])).toEqual([{ approver_id: approver }]);
  });

  test('S2B-I12 되돌리기 호환: N이 쓴 뒤 옛 표만으로 N-1이 읽고 쓸 수 있고 트리거가 공용 표를 따라잡는다', async () => {
    const op = headers('operator');
    const first = batchOf(await create(op));
    const cmd = noBody('commander', 'approval-token');
    expect((await approve(first.approvalId, cmd)).statusCode).toBe(200);

    // N이 옛 표에도 같은 트랜잭션으로 썼으므로 N-1이 보는 값이 최신이다
    expect(await one('select status, version, approver_id from payout_approval where id = $1', [first.approvalId])).toMatchObject({
      status: 'DONE',
      version: 3,
      approver_id: cmd['x-user-id'],
    });

    // 두 번째 승인은 N-1 방식(version CAS)으로 옛 표만 고친다. 트리거가 공용 표를 같은 판으로 따라잡아야 한다
    const second = batchOf(await create(op));
    const rejecter = randomUUID();
    const at = new Date(clock.now() + 1_000);
    const updated = await admin.query('update payout_approval set status = $2, approver_id = $3, updated_at = $4, version = 2 where id = $1 and version = 1', [
      second.approvalId,
      'REJECTED',
      rejecter,
      at,
    ]);
    expect(updated.rowCount).toBe(1);
    expect(await one('select status, approver_id, close_reason, version from approval_request where id = $1', [second.approvalId])).toMatchObject({
      status: 'REJECTED',
      approver_id: rejecter,
      close_reason: null,
      version: 2,
    });
    expect(await one('select status, version from payout_approval where id = $1', [second.approvalId])).toMatchObject({ status: 'REJECTED', version: 2 });

    const got = await getApproval(second.approvalId);
    expect(got.statusCode, got.payload).toBe(200);
    expect(json(got)).toMatchObject({ status: 'REJECTED', closeReason: '지급 묶음 승인 요청' });
  });
});
