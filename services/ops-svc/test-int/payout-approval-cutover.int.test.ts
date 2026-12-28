// F-06-3-s2b2 판 A: 지급 승인 저장이 공용 승인 표만 쓰고, 옛 표는 트리거가 따라 쓰며, v1.0.0과 번갈아·동시에 돌아도 두 표가 같은지
// 실제 PostgreSQL 18에서 본다(Docker 엔진이 필요하다. 없으면 건너뛰지 않고 실패한다).
// 정본: docs/review/plans/F-06-3-s2b2.md §3·§5.2·§5.6, ADR-0465, docs/data.md '지급 승인 공용 경로', docs/security/asvs/settlement.md V2.3.3·V2.3.4.
// 저장소는 운영과 같은 권한(ops_app의 로그인 사용자)으로 붙인다. v1.0.0 쪽은 태그에서 옮긴 fixtures/payout-v1-0-0.ts다.
// 가짜는 payment 경계(PayoutPaymentClient)뿐이고 응답 모양은 실제 어댑터(adapters/payment-http.ts)를 따른다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createDatabase, createService, fakeClock, ProblemError, type Database } from '@peaket/platform';
import { MigrationError } from '@peaket/platform/migrations';
import type pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import { ApprovalLifecycle } from '../src/modules/approvals/index.js';
import { AuditCheckpointService, DrizzleAuditCheckpointStore } from '../src/modules/audit/checkpoint.js';
import { CheckpointSignalMonitor } from '../src/modules/audit/checkpoint-signals.js';
import { DrizzlePayoutApprovalStore } from '../src/modules/payouts/adapters/db/drizzle-store.js';
import { approvalDueAt, type ApprovalReauthVerifier, type PayoutApprovalRecord, type PayoutBatchView, type PayoutPaymentClient } from '../src/modules/payouts/index.js';
import { FakeIdentity, quiet } from '../test/support.js';
import { V1AuditChain, V1PayoutApprovalStore } from './fixtures/payout-v1-0-0.js';
import {
  auditOf, blockersOf, COMMANDER, compareFile, connect, done, executing, expectSameTables, expired, failed, followMigration, legacyRows, migrateOnly, PAYOUT_DATE, pending, pgErrorFrom, pgErrorOf,
  portoneAudit, rejected, REQUESTER, rowsOf, SECOND_COMMANDER, sharedRows, silently, snapshot, T0, type Cells,
} from './payout-cutover-stage.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

let container: PostgresContainer;
let root: pg.Client;
let template = '';
const closers: (() => Promise<void>)[] = [];

const urlOf = (name: string, as?: string): string => (as ? container.urlFor(as, 's2b2') : container.url).replace(/\/peaket$/, `/${name}`);
async function emptyDatabase(prefix: string, from = 'template1'): Promise<string> {
  const name = `${prefix}_${randomUUID().slice(0, 8)}`;
  await root.query(`create database ${name} template ${from}`);
  return name;
}

interface Stage {
  name: string;
  admin: pg.Client;
  /** 판 A 저장소(ops_app 권한) */
  a: DrizzlePayoutApprovalStore;
  aDb: Database;
  /** v1.0.0 저장소(ops_app 권한) */
  v1: V1PayoutApprovalStore;
  v1Db: Database;
}
/** 연결마다 이름을 달리한다(누가 누구를 막는지 pg_stat_activity로 본다) */
const database = (name: string, applicationName: string): Database => {
  const db = createDatabase({ url: urlOf(name, 's2b2_app'), applicationName });
  closers.push(() => db.close());
  return db;
};
async function client(name: string, applicationName: string): Promise<pg.Client> {
  const c = await connect(urlOf(name), applicationName);
  closers.push(() => c.end());
  return c;
}
async function stageOn(name: string): Promise<Stage> {
  const aDb = database(name, 's2b2-a');
  const v1Db = database(name, 's2b2-v1');
  return { name, admin: await client(name, 's2b2-admin'), a: new DrizzlePayoutApprovalStore(aDb), aDb, v1: new V1PayoutApprovalStore(v1Db), v1Db };
}
const stage = async (): Promise<Stage> => stageOn(await emptyDatabase('s2b2', template));

beforeAll(async () => {
  container = await startPostgres();
  root = await connect(container.url);
  // 끝까지 올린 DB 하나를 본으로 두고 시험마다 복사한다(서로의 행·트리거·감사 사슬이 섞이지 않는다)
  template = await emptyDatabase('s2b2_tpl');
  await migrateOps(urlOf(template));
  await root.query("create role s2b2_app login password 's2b2' in role ops_app");
}, 180_000);

afterEach(async () => {
  for (const close of closers.splice(0)) await close().catch(() => undefined);
});

afterAll(async () => {
  await root?.end().catch(() => undefined);
  container?.stop();
});

const votesOf = (c: pg.Client, id: string): Promise<Cells[]> => rowsOf(c, 'select approver_id::text as approver_id, requester_id::text as requester_id from approval_vote where request_id = $1 order by 1', [id]);
/** 그 승인의 감사 기록. 시험이 marker를 달았으면 marker, 아니면 종류다 */
const auditsOf = async (c: pg.Client, id: string): Promise<unknown[]> =>
  (await rowsOf(c, "select record_json #> '{payload,marker}' as marker, record_type from audit_chain where record_id = $1 order by seq", [id])).map((r) => r.marker ?? r.record_type);
const legacyOf = async (c: pg.Client, id: string): Promise<Cells | undefined> => (await legacyRows(c)).find((r) => r.id === id);
const VOTE = { approver_id: COMMANDER, requester_id: REQUESTER };

/** 감사 쓰기를 던지게 한다. 던지는 글에 그 순간 같은 트랜잭션이 이미 쓴 값을 실어, 끊긴 자리가 모든 쓰기 뒤였는지 본다 */
async function breakAudit(c: pg.Client): Promise<void> {
  await c.query(`create function s2b2_break_audit() returns trigger language plpgsql as $$
    begin
      raise exception 'injected audit failure: shared=% legacy=% votes=%',
        (select status || '/' || version from approval_request where id = new.record_id),
        (select status || '/' || version from payout_approval where id = new.record_id),
        (select count(*) from approval_vote where request_id = new.record_id);
    end $$`);
  await c.query('create trigger s2b2_break_audit_trg before insert on audit_chain for each row execute function s2b2_break_audit()');
}

// ── I01의 HTTP 무대 ────────────────────────────────────────────────────────
class FakePayments implements PayoutPaymentClient {
  readonly batches: PayoutBatchView[] = [];
  readonly calls: string[] = [];
  failExecute = false;
  #of(batchId: string): PayoutBatchView {
    const batch = this.batches.find((b) => b.batchId === batchId);
    if (!batch) throw new ProblemError({ type: 'not-found', status: 404, title: '지급 묶음을 찾을 수 없습니다' });
    return batch;
  }
  #move(call: string, batchId: string, status: string): PayoutBatchView {
    this.calls.push(call);
    const batch = this.#of(batchId);
    batch.status = status;
    return { ...batch };
  }
  async createBatch(input: { pg: 'TOSS' | 'PORTONE'; pgStore: PayoutBatchView['pgStore']; payoutDate: string }) {
    const batch: PayoutBatchView = {
      batchId: randomUUID(), pg: input.pg, pgStore: input.pgStore, payoutDate: input.payoutDate, totalAmount: 24_920_000, statementCount: 3, payeeDigest: 'a'.repeat(64), status: 'PENDING_APPROVAL',
    };
    this.batches.push(batch);
    return { ...batch };
  }
  async approveBatch(batchId: string) {
    return this.#move('approve', batchId, 'APPROVED');
  }
  async executeBatch(batchId: string) {
    if (this.failExecute) throw new ProblemError({ type: 'payout-gateway-unavailable', status: 503, title: '지급대행을 시작할 수 없습니다' });
    return this.#move('execute', batchId, 'SUBMITTED');
  }
  async releaseBatch(batchId: string) {
    this.#move('release', batchId, 'RELEASED');
  }
  async expireBatch(batchId: string, input: { approvalId: string; postponedPayoutDate: string }) {
    const firstExpiry = this.#of(batchId).status !== 'EXPIRED';
    this.#move('expire', batchId, 'EXPIRED');
    return { batchId, status: 'EXPIRED' as const, postponedPayoutDate: input.postponedPayoutDate, promoterIds: ['promoter-1'], firstExpiry };
  }
  async recordPortoneExecution(batchId: string) {
    return this.#move('portone', batchId, 'SUBMITTED');
  }
  async listBatches(filter: { status?: readonly string[] | undefined }) {
    return this.batches.filter((b) => !filter.status || filter.status.includes(b.status));
  }
  async getBatchDetail(batchId: string) {
    return { batch: this.#of(batchId), statements: [], payouts: [], holds: [], kycNotices: [] };
  }
  async collectGuarantee(): Promise<unknown> {
    throw new Error('이 시험은 보증 충당을 쓰지 않는다');
  }
  async listCircuits() {
    return { items: [] };
  }
  async listStatements() {
    return [];
  }
  async listReceivables() {
    return [];
  }
}

type Step = (r: PayoutApprovalRecord, minutes: number) => PayoutApprovalRecord;

describe('F-06-3 S2B2-I 옛 지급 승인 표를 떠나는 판 A(실제 PostgreSQL)', () => {
  test('F-06-3 S2B2-I01 옛 표와 두 트리거가 없는 DB에서도 요청·승인·실패 뒤 다시 승인·반려·15시 만료·목록·내부 조회·체크포인트 검증이 돈다', async () => {
    const s = await stage();
    // 판 B가 지운 뒤의 모양이다. 옛 표의 트리거는 표와 함께 사라진다
    await s.admin.query('drop trigger if exists payout_approval_follow_trg on payout_batch_approval');
    await s.admin.query('drop table payout_approval');

    const NOW = Date.parse('2026-11-15T10:00:00+09:00');
    const clock = fakeClock({ now: NOW });
    const identity = new FakeIdentity();
    const accounts = new Map<string, string>();
    const payments = new FakePayments();
    const reauth: ApprovalReauthVerifier = {
      verify: async (token, o) => {
        if (token !== 'approval-token') throw new ProblemError({ type: 'reauth-required', status: 403, title: '다시 인증해 주세요' });
        return { accountId: accounts.get(o.sessionId) ?? '', factors: ['password', 'totp', 'passkey'] };
      },
    };
    const sent: unknown[] = [];
    const sink = { send: async (i: unknown) => void sent.push(i), open: async (i: unknown) => void sent.push(i) };
    const svc = await createService({
      name: 'ops-svc-s2b2-it',
      module: AppModule.register({ database: s.aDb, nowMs: NOW, payouts: { payments, reauth }, approvals: { reauth, lifecycle: { notifier: sink, alerts: sink } } }),
      env: { PEAKET_ENV: 'ci' },
      clock,
      logDestination: quiet(),
      adminAuthz: identity,
    });
    try {
      const as = (role: 'operator' | 'commander'): Record<string, string> => {
        const h: Record<string, string> = { ...identity.ops(role) };
        accounts.set(h['x-session-id']!, h['x-user-id']!);
        return h;
      };
      const call = async (method: 'GET' | 'POST', url: string, h: Record<string, string>, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }> => {
        const r = await svc.http.inject({ method, url, headers: body === undefined ? h : { ...h, 'content-type': 'application/json' }, ...(body === undefined ? {} : { payload: JSON.stringify(body) }) });
        return { status: r.statusCode, body: r.payload === '' ? {} : (JSON.parse(r.payload) as Record<string, unknown>) };
      };
      const operator = as('operator');
      const commander = as('commander');
      const second = as('commander');
      const withToken = { ...commander, 'x-reauth-token': 'approval-token' };
      const request = async (): Promise<string> => {
        const r = await call('POST', '/v1/ops/payout-batches', operator, { pg: 'TOSS', pgStore: 'STANDARD', payoutDate: PAYOUT_DATE });
        expect(r, JSON.stringify(r.body)).toMatchObject({ status: 202 });
        return String(r.body.approvalId);
      };
      const approvals = '/v1/ops/approval-requests';

      // ① 요청 → 실행 실패 → 다시 승인 → 완료
      const paid = await request();
      payments.failExecute = true;
      expect(await call('POST', `${approvals}/${paid}/approvals`, withToken)).toMatchObject({ status: 503 });
      expect(await call('GET', `${approvals}/${paid}`, commander)).toMatchObject({ status: 200, body: { status: 'FAILED' } });
      payments.failExecute = false;
      expect(await call('POST', `${approvals}/${paid}/approvals`, withToken)).toMatchObject({ status: 200, body: { status: 'DONE', approvals: [commander['x-user-id']] } });
      // 끝난 승인은 다시 승인할 수 없다
      expect(await call('POST', `${approvals}/${paid}/approvals`, withToken)).toMatchObject({ status: 409 });
      // ② 반려
      const refused = await request();
      expect(await call('POST', `${approvals}/${refused}/rejections`, second, { reason: '금액 확인 필요' })).toMatchObject({ status: 200, body: { status: 'REJECTED', closeReason: '금액 확인 필요' } });
      // ③ 15시 만료
      const late = await request();
      clock.advance(approvalDueAt(PAYOUT_DATE).getTime() - clock.now());
      expect(await svc.app.get(ApprovalLifecycle).tick()).toMatchObject({ expired: 1, failed: 0 });
      expect(payments.calls).toEqual(['approve', 'approve', 'execute', 'release', 'expire']);

      // ④ 목록과 내부 조회(payment-svc가 부르는 길)
      const listed = await call('GET', approvals, commander);
      expect(listed.status).toBe(200);
      const items = listed.body.items as { approvalId: string; status: string }[];
      expect(Object.fromEntries(items.map((i) => [i.approvalId, i.status]))).toEqual({ [paid]: 'DONE', [refused]: 'REJECTED', [late]: 'EXPIRED' });
      expect(await call('GET', `/internal/v1/payout-approvals/${paid}`, commander)).toMatchObject({
        status: 200,
        body: { approvalId: paid, kind: 'PAYOUT_BATCH', status: 'DONE', amount: 24_920_000, payoutDate: PAYOUT_DATE, approvals: [commander['x-user-id']], requestedBy: operator['x-user-id'] },
      });

      // ⑤ 공용 표·투표·감사에 남은 값
      const rows = Object.fromEntries((await sharedRows(s.admin)).map((r) => [String(r.id), r]));
      expect(rows[paid]).toMatchObject({ status: 'DONE', version: 5, approver_id: commander['x-user-id'], amount: '24920000' });
      expect(rows[refused]).toMatchObject({ status: 'REJECTED', version: 2, approver_id: second['x-user-id'] });
      expect(rows[late]).toMatchObject({ status: 'EXPIRED', version: 2, approver_id: null, failure: 'DEADLINE_PASSED' });
      const own = await rowsOf(
        s.admin,
        'select id::text as id, close_reason, reason_code, required_approvals, due_at from approval_request where id = any($1::uuid[]) order by array_position($1::uuid[], id)',
        [[paid, refused, late]],
      );
      expect(own).toEqual(
        [[paid, null], [refused, '금액 확인 필요'], [late, 'DEADLINE_PASSED']].map(([id, reason]) => ({ id, close_reason: reason, reason_code: 'PAYOUT_BATCH', required_approvals: 2, due_at: approvalDueAt(PAYOUT_DATE) })),
      );
      expect(await rowsOf(s.admin, 'select request_id::text as id, approver_id::text as by from approval_vote')).toEqual([{ id: paid, by: commander['x-user-id'] }]);
      expect(await auditsOf(s.admin, paid)).toEqual(['PAYOUT_APPROVAL_REQUESTED', 'PAYOUT_BATCH_EXECUTING', 'PAYOUT_BATCH_FAILED', 'PAYOUT_BATCH_EXECUTING', 'PAYOUT_BATCH_DONE']);
      expect(await auditsOf(s.admin, refused)).toEqual(['PAYOUT_APPROVAL_REQUESTED', 'PAYOUT_APPROVAL_REJECTED']);
      expect(await auditsOf(s.admin, late)).toEqual(['PAYOUT_APPROVAL_REQUESTED', 'PAYOUT_APPROVAL_EXPIRED']);

      // ⑥ 체크포인트를 만들고 검증한다
      const made = await call('POST', '/v1/ops/audit-checkpoints', commander, { reason: '옛 표가 없는 DB의 검증' });
      expect(made, JSON.stringify(made.body)).toMatchObject({ status: 201 });
      const verified = await call('GET', `/v1/ops/audit-checkpoints/${String(made.body.checkpointId)}/verification`, commander);
      expect(verified).toMatchObject({ status: 200, body: { valid: true, rootValid: true, prevValid: true } });
    } finally {
      await svc.close();
    }
  }, 60_000);

  describe('따라쓰기', () => {
    test('F-06-3 S2B2-I02 ① 요청·승인·실패·완료·반려·만료마다 옛 표의 열아홉 칸이 공용 표와 같고 옛 표의 판 번호가 한 칸씩 오른다', async () => {
      const { a, admin } = await stage();
      const walk = async (first: PayoutApprovalRecord, steps: readonly Step[], rows: number): Promise<void> => {
        await a.insert(first, auditOf(first));
        expect(await legacyOf(admin, first.approvalId)).toMatchObject({ status: 'PENDING_APPROVAL', version: 1, amount: String(first.amount), payee_digest: first.payeeDigest });
        await expectSameTables(admin, rows);
        let r = first;
        for (const [i, step] of steps.entries()) {
          r = step(r, i + 1);
          expect(await a.save(r, auditOf(r)), r.status).toBe(true);
          expect(await legacyOf(admin, r.approvalId), r.status).toMatchObject({ status: r.status, version: i + 2, approver_id: r.approverId, failure: r.failure });
          await expectSameTables(admin, rows);
        }
      };
      const byOther: Step = (r, m) => rejected(r, m, SECOND_COMMANDER);
      await walk(pending(), [executing, failed, executing, done], 1);
      await walk(pending({ pg: 'PORTONE', pgStore: 'STANDARD', payeeDigest: null, amount: 0, statementCount: 0 }), [executing, failed, byOther], 2);
      await walk(pending({ payoutDate: '2027-01-04' }), [rejected], 3);
      await walk(pending(), [expired], 4);
    });

    test('F-06-3 S2B2-I02 ② 이미 있는 옛 행의 칸은 무엇이 바뀌어도 따라 쓴다(앱이 바꾸는 칸만 골라 쓰지 않는다)', async () => {
      const { a, admin } = await stage();
      const r = pending();
      await a.insert(r);
      const before = await legacyOf(admin, r.approvalId);
      // 사람이 고치는 경우까지: 한 트랜잭션에서 승인 행을 먼저, 지급 고유 값 행을 나중에 바꾼다(계획 §3.1의 쓰는 차례)
      await admin.query('begin');
      await admin.query(
        `update approval_request set target_ref = '019a0000-0000-7000-8000-000000000001', amount = 1, status = 'APPROVED', requested_by = gen_random_uuid(), requester_role = 'commander',
                approver_id = gen_random_uuid(), reason_text = '바뀐 사유', created_at = created_at + interval '1 hour', updated_at = updated_at + interval '2 hours', version = 9 where id = $1`,
        [r.approvalId],
      );
      await admin.query(
        `update payout_batch_approval set batch_id = '019a0000-0000-7000-8000-000000000001', pg = 'PORTONE', pg_store = 'STANDARD', payout_date = payout_date + 1, statement_count = 4,
                payee_digest = $2, failure = '바뀐 실패', approved_at = now(), executed_at = now() where approval_id = $1`,
        [r.approvalId, 'b'.repeat(64)],
      );
      await admin.query('commit');
      const after = await legacyOf(admin, r.approvalId);
      expect(after).toEqual((await sharedRows(admin))[0]);
      expect(Object.keys(before!).filter((k) => before![k] === after![k])).toEqual(['id']);
    });

    test('F-06-3 S2B2-I02 ③ 지급이 아닌 승인에 지급 고유 값 행을 달면 따라쓰기가 던지고 아무 행도 남지 않는다', async () => {
      const { admin } = await stage();
      const id = randomUUID();
      await admin.query("insert into approval_request (id, kind, target_ref, amount, requested_by, created_at, updated_at) values ($1, 'CONTRACT_TERMS_CHANGE', 'promoter-1', 1, $2, now(), now())", [id, REQUESTER]);
      const error = await pgErrorFrom(admin.query("insert into payout_batch_approval (approval_id, batch_id, pg, pg_store, payout_date, statement_count) values ($1, $2, 'TOSS', 'STANDARD', '2026-11-20', 1)", [id, randomUUID()]));
      expect(error.where).toContain('payout_approval_follow()');
      expect(await rowsOf(admin, 'select (select count(*)::int from payout_batch_approval) as detail, (select count(*)::int from payout_approval) as legacy')).toEqual([{ detail: 0, legacy: 0 }]);
    });
  });

  test('F-06-3 S2B2-I03 [ASVS v5.0.0-2.3.4] 두 연결이 같은 판을 함께 저장하면 하나만 참이고 투표·감사도 이긴 쪽 하나뿐이며, 판이 맞지 않는 저장은 거짓이고 아무것도 바꾸지 않는다', async () => {
    const s = await stage();
    const r = pending();
    await s.a.insert(r);
    const gate = await client(s.name, 's2b2-gate');
    await gate.query('begin');
    await gate.query('select 1 from approval_request where id = $1 for update', [r.approvalId]);
    const contenders = [COMMANDER, SECOND_COMMANDER].map((approver, i) => {
      const name = `s2b2-a${i}`;
      const next = executing(r, i + 1, approver);
      return { name, approver, saved: new DrizzlePayoutApprovalStore(database(s.name, name)).save(next, auditOf(next, { marker: approver })) };
    });
    for (const c of contenders) await blockersOf(s.admin, c.name);
    await gate.query('commit');
    const results = await Promise.all(contenders.map((c) => c.saved));
    expect([...results].sort()).toEqual([false, true]);
    const winner = contenders[results.indexOf(true)]!.approver;
    expect((await sharedRows(s.admin))[0]).toMatchObject({ status: 'EXECUTING', version: 2, approver_id: winner });
    expect(await votesOf(s.admin, r.approvalId)).toEqual([{ approver_id: winner, requester_id: REQUESTER }]);
    expect(await auditsOf(s.admin, r.approvalId)).toEqual([winner]);
    await expectSameTables(s.admin, 1);
    // 지금 판은 2다. 3만 이어지고, 지난 판·같은 판·건너뛴 판은 쓰지 못한다
    const before = await snapshot(s.admin);
    for (const version of [1, 2, 4]) {
      const stale = { ...done(executing(r, 3), 4), version };
      expect(await s.a.save(stale, auditOf(stale)), `판 ${version}`).toBe(false);
    }
    expect(await snapshot(s.admin)).toEqual(before);
  });

  test('F-06-3 S2B2-I04 [ASVS v5.0.0-2.3.3] 감사 쓰기가 실패하면 요청·승인·실패·완료·반려·만료 모두 공용 표·투표·옛 표가 그대로다', async () => {
    const base = pending();
    const approving = executing(base, 1);
    const broken = failed(approving, 2);
    const cases: readonly { label: string; ready: readonly PayoutApprovalRecord[]; next: PayoutApprovalRecord; votes: number }[] = [
      { label: '요청', ready: [], next: base, votes: 0 },
      { label: '승인', ready: [base], next: approving, votes: 1 },
      { label: '완료', ready: [base, approving], next: done(approving, 2), votes: 1 },
      { label: '실패', ready: [base, approving], next: broken, votes: 1 },
      { label: '실패 뒤 반려', ready: [base, approving, broken], next: rejected(broken, 3, SECOND_COMMANDER), votes: 1 },
      { label: '만료', ready: [base], next: expired(base, 1), votes: 0 },
    ];
    for (const c of cases) {
      const s = await stage();
      for (const r of c.ready) {
        if (r.version === 1) await s.a.insert(r, auditOf(r));
        else expect(await s.a.save(r, auditOf(r))).toBe(true);
      }
      const before = await snapshot(s.admin);
      await breakAudit(s.admin);
      const work = c.next.version === 1 ? s.a.insert(c.next, auditOf(c.next)) : s.a.save(c.next, auditOf(c.next));
      const at = `${c.next.status}/${c.next.version}`;
      // 끊긴 자리: 공용 표·옛 표·투표를 모두 쓴 뒤다
      expect((await pgErrorFrom(work)).message, c.label).toBe(`injected audit failure: shared=${at} legacy=${at} votes=${c.votes}`);
      expect(await snapshot(s.admin), c.label).toEqual(before);
    }
  }, 60_000);

  describe('v1.0.0과 함께', () => {
    type Writer = 'v1' | 'a';

    test('F-06-3 S2B2-I05 v1.0.0과 번갈아 써도 매번 저장되고 두 표가 같으며, 양쪽이 같은 승인을 읽고 투표는 한 표다', async () => {
      const s = await stage();
      // 앞은 요청을 만든 판, 뒤는 다음 상태마다 쓴 판이다. 되돌리기(판 A가 쓰던 승인을 v1.0.0이 이어서 끝냄)도 여기 든다
      const runs: readonly { who: readonly Writer[]; steps: readonly Step[]; votes: Cells[] }[] = [
        { who: ['v1', 'a', 'v1', 'a', 'v1'], steps: [executing, failed, executing, done], votes: [VOTE] },
        { who: ['a', 'v1', 'a', 'v1', 'a'], steps: [executing, failed, executing, done], votes: [VOTE] },
        { who: ['a', 'v1', 'v1'], steps: [executing, done], votes: [VOTE] },
        { who: ['v1', 'a', 'a'], steps: [executing, done], votes: [VOTE] },
        { who: ['a', 'v1'], steps: [rejected], votes: [] },
        { who: ['v1', 'a'], steps: [rejected], votes: [] },
        { who: ['a', 'v1'], steps: [expired], votes: [] },
        { who: ['v1', 'a'], steps: [expired], votes: [] },
      ];
      for (const [n, run] of runs.entries()) {
        const label = run.who.join('→');
        let r = pending();
        await s[run.who[0]!].insert(r, auditOf(r));
        await expectSameTables(s.admin, n + 1);
        for (const [i, step] of run.steps.entries()) {
          r = step(r, i + 1);
          expect(await s[run.who[i + 1]!].save(r, auditOf(r)), `${label} ${r.status}`).toBe(true);
          await expectSameTables(s.admin, n + 1);
          const seen = await s.a.find(r.approvalId);
          // 반려 사유는 저장소가 reason_text에 쓰지 않는다(A1V-15, 계획 '하지 않을 것')
          expect(seen, `${label} ${r.status}`).toEqual({ ...r, reasonText: '지급 묶음 승인 요청' });
          expect(await s.v1.find(r.approvalId), `${label} ${r.status}`).toEqual(seen);
        }
        expect(await votesOf(s.admin, r.approvalId), label).toEqual(run.votes);
        expect(await auditsOf(s.admin, r.approvalId), label).toHaveLength(run.steps.length + 1);
      }
    }, 60_000);

    /** order 차례로 같은 승인을 저장하게 하되, gate가 hold로 앞선 쪽을 정한 자리에 세운다. 누가 누구를 막는지 본 뒤 놓는다 */
    const race = async (order: readonly Writer[], hold: 'AUDIT' | 'DETAIL'): Promise<{ blockers: string[][]; results: Record<Writer, PromiseSettledResult<boolean>> }> => {
      const s = await stage();
      const r = pending();
      await s.v1.insert(r);
      const gate = await client(s.name, 's2b2-gate');
      await gate.query('begin');
      if (hold === 'AUDIT') await gate.query('select 1 from audit_chain_head where id = 1 for update');
      else await gate.query('select 1 from payout_batch_approval where approval_id = $1 for update', [r.approvalId]);
      const approver = { v1: COMMANDER, a: SECOND_COMMANDER };
      const start = (who: Writer): Promise<PromiseSettledResult<boolean>> => {
        const next = executing(r, 1, approver[who]);
        return Promise.allSettled([s[who].save(next, auditOf(next, { marker: approver[who] }))]).then(([x]) => x!);
      };
      const running = new Map<Writer, Promise<PromiseSettledResult<boolean>>>();
      const blockers: string[][] = [];
      for (const who of order) {
        running.set(who, start(who));
        blockers.push(await blockersOf(s.admin, `s2b2-${who}`));
      }
      await gate.query('commit');
      const results = { v1: await running.get('v1')!, a: await running.get('a')! };
      const won = order.filter((w) => {
        const x = results[w];
        return x.status === 'fulfilled' && x.value;
      });
      expect(won, '이긴 쪽은 하나다').toHaveLength(1);
      const winner = approver[won[0]!];
      expect((await sharedRows(s.admin)).find((x) => x.id === r.approvalId)).toMatchObject({ status: 'EXECUTING', version: 2, approver_id: winner });
      expect(await votesOf(s.admin, r.approvalId)).toEqual([{ approver_id: winner, requester_id: REQUESTER }]);
      expect(await auditsOf(s.admin, r.approvalId)).toEqual([winner]);
      await expectSameTables(s.admin, 1);
      return { blockers, results };
    };

    test('F-06-3 S2B2-I06 ① [ASVS v5.0.0-2.3.4] v1.0.0과 판 A가 같은 승인을 동시에 승인하면 먼저 잠근 쪽만 이기고 진 쪽은 거짓이며 투표·감사가 남지 않는다', async () => {
      // 먼저 시작한 쪽은 감사 자리에서 멈춰 자기 행 잠금을 모두 쥐고 있고, 나중 쪽은 그 잠금을 기다린다
      const v1First = await race(['v1', 'a'], 'AUDIT');
      expect(v1First.blockers).toEqual([['s2b2-gate'], ['s2b2-v1']]);
      expect(v1First.results).toEqual({ v1: { status: 'fulfilled', value: true }, a: { status: 'fulfilled', value: false } });
      const aFirst = await race(['a', 'v1'], 'AUDIT');
      expect(aFirst.blockers).toEqual([['s2b2-gate'], ['s2b2-a']]);
      expect(aFirst.results).toEqual({ a: { status: 'fulfilled', value: true }, v1: { status: 'fulfilled', value: false } });
    }, 60_000);

    test('F-06-3 S2B2-I06 ② [ASVS v5.0.0-2.3.4] 판 A가 승인 행만, v1.0.0이 옛 행만 쥔 채 엇갈려도 한쪽만 이기고, 진 쪽은 거짓이거나 40001·40P01이며 흔적이 없다', async () => {
      const { blockers, results } = await race(['a', 'v1'], 'DETAIL');
      expect(blockers).toEqual([['s2b2-gate'], ['s2b2-a']]);
      const lost = Object.values(results).map((x) => (x.status === 'rejected' ? pgErrorOf(x.reason).code : x.value)).filter((x) => x !== true);
      expect(lost).toHaveLength(1);
      expect([false, '40001', '40P01']).toContain(lost[0]);
    }, 60_000);

    test('F-06-3 S2B2-I07 판 A가 만들고 끝낸 승인도 v1.0.0의 원본 대조가 참으로 보고, v1.0.0 리더가 거짓 변조 경보를 내지 않는다', async () => {
      const s = await stage();
      const chain = new V1AuditChain(s.v1Db);
      const histories: readonly (readonly Step[])[] = [[executing, failed, executing, done], [executing, failed, rejected], [rejected], [expired]];
      for (const steps of histories) {
        let r = pending({ payoutDate: '2027-01-01' });
        await s.a.insert(r, auditOf(r));
        for (const [i, step] of steps.entries()) {
          r = step(r, i + 1);
          expect(await s.a.save(r, auditOf(r))).toBe(true);
        }
      }
      const portone = pending({ pg: 'PORTONE', pgStore: 'STANDARD', amount: 777_000 });
      await s.a.insert(portone, auditOf(portone));
      await chain.append(portoneAudit(portone.batchId, 777_000));

      const seen: Record<string, boolean[]> = {};
      for (const e of await chain.entriesBetween(1, await chain.headSeq())) (seen[e.record!.recordType] ??= []).push(await chain.sourceMatches(e));
      expect(seen).toEqual({
        PAYOUT_APPROVAL_REQUESTED: [true, true, true, true, true],
        PAYOUT_BATCH_EXECUTING: [true, true, true],
        PAYOUT_BATCH_FAILED: [true, true],
        PAYOUT_BATCH_DONE: [true],
        PAYOUT_APPROVAL_REJECTED: [true, true],
        PAYOUT_APPROVAL_EXPIRED: [true],
        PAYOUT_PORTONE_EXECUTION: [true],
      });
      // v1.0.0 리더의 서명 전 검증을 그대로 돌린다(checkpoint-signals.ts는 v1.0.0과 지금이 같다)
      const store = new DrizzleAuditCheckpointStore(s.v1Db);
      const service = new AuditCheckpointService(store, chain, () => T0);
      const made = await service.create({ reason: 'S2B2-I07', actorRef: 'commander' });
      const monitor = new CheckpointSignalMonitor({ source: store, verify: (id) => service.verify(id), audit: chain });
      expect(await monitor.runOnce(T0, { leader: true })).toMatchObject({ mismatches: [] });
      expect(await service.verify(made.checkpointId)).toMatchObject({ valid: true, rootValid: true });
      expect(await rowsOf(s.admin, "select count(*)::int as n from audit_chain where record_type = 'AUDIT_CHAIN_MISMATCH'")).toEqual([{ n: 0 }]);
    });
  });

  test('F-06-3 S2B2-I08 지급 승인 행의 금액이 비었거나 음수이거나 지급에 없는 상태면 DB가 거절하고, 다른 종류의 승인은 지금처럼 된다', async () => {
    const { admin } = await stage();
    const ALLOWED = ['PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'EXECUTING', 'DONE', 'FAILED', 'EXPIRED'];
    const REFUSED = ['REQUESTED', 'ESCALATED', 'WITHDRAWN'];
    // 두 목록을 합치면 공용 표가 받는 모든 상태다. 새 상태가 생기면 이 시험이 먼저 알린다
    const [constraint] = await rowsOf(admin, "select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'approval_request_status_check'");
    expect([...String(constraint!.def).matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]).sort()).toEqual([...ALLOWED, ...REFUSED].sort());
    const put = (kind: string, amount: number | null, status: string): Promise<unknown> =>
      admin.query('insert into approval_request (id, kind, target_ref, amount, requested_by, status, created_at, updated_at) values ($1, $2, $3, $4, $5, $6, now(), now())', [randomUUID(), kind, randomUUID(), amount, REQUESTER, status]);
    const refused = async (work: Promise<unknown>, label: string): Promise<void> => {
      const e = await pgErrorFrom(work);
      expect([e.code, e.constraint], label).toEqual(['23514', 'approval_request_payout_batch_check']);
    };
    for (const status of ALLOWED) for (const amount of [0, 1]) await put('PAYOUT_BATCH', amount, status);
    for (const status of REFUSED) await refused(put('PAYOUT_BATCH', 1, status), status);
    for (const amount of [null, -1]) await refused(put('PAYOUT_BATCH', amount, 'PENDING_APPROVAL'), String(amount));
    for (const set of ['amount = null', 'amount = -1', "status = 'WITHDRAWN'"]) await refused(admin.query(`update approval_request set ${set} where kind = 'PAYOUT_BATCH' and status = 'DONE'`), set);
    for (const status of [...ALLOWED, ...REFUSED]) for (const amount of [null, -1]) await put('SYSTEM_FAULT_REFUND', amount, status);
    // 이미 있던 행까지 검증한 제약이다(NOT VALID로 남기지 않는다)
    expect(await rowsOf(admin, "select convalidated from pg_constraint where conname = 'approval_request_payout_batch_check'")).toEqual([{ convalidated: true }]);
  });

  test('F-06-3 S2B2-I09 같은 ID의 다른 종류 승인이 있으면 요청은 23505로 실패하고 저장은 거짓이며, 그 행은 그대로이고 지급 행·감사가 남지 않는다', async () => {
    const s = await stage();
    const r = pending();
    await s.admin.query("insert into approval_request (id, kind, target_ref, requested_by, created_at, updated_at) values ($1, 'CONTRACT_TERMS_CHANGE', 'promoter-1', $2, now(), now())", [r.approvalId, REQUESTER]);
    const before = await snapshot(s.admin);
    expect(before.approval_request).toHaveLength(1);
    expect((await pgErrorFrom(s.a.insert(r, auditOf(r)))).code).toBe('23505');
    expect(await snapshot(s.admin)).toEqual(before);
    const next = executing(r, 1);
    expect(await s.a.save(next, auditOf(next))).toBe(false);
    expect(await snapshot(s.admin)).toEqual(before);
    expect(await s.a.find(r.approvalId)).toBeUndefined();
  });

  describe('올리기와 대조 파일', () => {
    const triggers = (c: pg.Client): Promise<Cells[]> =>
      rowsOf(c, "select tgname, pg_get_triggerdef(oid) as def from pg_trigger where not tgisinternal and tgrelid in ('payout_approval'::regclass, 'payout_batch_approval'::regclass, 'approval_request'::regclass) order by 1");

    test('F-06-3 S2B2-I10 ① 따라쓰기 마이그레이션은 바로 앞 번호까지 올린 DB의 일곱 상태 행을 바꾸지 않고, 잠금을 얻지 못하면 반쯤 적용하지 않고 멈춘다', async () => {
      const file = followMigration();
      const name = await emptyDatabase('s2b2_i10');
      const applied = await migrateOnly(urlOf(name), (f) => f < file);
      expect(applied.at(-1)! < file).toBe(true);
      const s = await stageOn(name);
      const put = async (first: PayoutApprovalRecord, ...rest: PayoutApprovalRecord[]): Promise<void> => {
        await s.v1.insert(first, auditOf(first));
        for (const r of rest) expect(await s.v1.save(r, auditOf(r))).toBe(true);
      };
      const rows = Array.from({ length: 6 }, (_, i) => pending({ amount: i, payeeDigest: i % 2 === 0 ? null : 'c'.repeat(64) }));
      const on = rows.map((r) => executing(r, 1));
      await put(rows[0]!);
      await put(rows[1]!, on[1]!);
      await put(rows[2]!, on[2]!, done(on[2]!, 2));
      await put(rows[3]!, on[3]!, failed(on[3]!, 2));
      await put(rows[4]!, on[4]!, failed(on[4]!, 2), rejected(failed(on[4]!, 2), 3, SECOND_COMMANDER));
      await put(rows[5]!, expired(rows[5]!, 1));
      // APPROVED는 앱이 쓰지 않지만 옛 표의 제약이 받는 상태다. 0061이 옮긴 모양(투표까지)으로 넣는다
      const approved: PayoutApprovalRecord = { ...executing(pending({ amount: 7 }), 1), status: 'APPROVED', version: 1 };
      await s.v1.insert(approved);
      await s.admin.query('insert into approval_vote (request_id, approver_id, requester_id, approved_at) values ($1, $2, $3, $4)', [approved.approvalId, COMMANDER, REQUESTER, approved.approvedAt]);
      expect((await legacyRows(s.admin)).map((r) => r.status).sort()).toEqual(['APPROVED', 'DONE', 'EXECUTING', 'EXPIRED', 'FAILED', 'PENDING_APPROVAL', 'REJECTED']);
      const before = await snapshot(s.admin);
      const oldTriggers = await triggers(s.admin);
      expect(oldTriggers.map((t) => t.tgname)).toEqual(['payout_approval_mirror_trg']);

      // ① 옛 행 하나를 쥔 연결이 있다: 한도 뒤 멈추고 아무것도 남지 않는다
      const holder = await client(name, 's2b2-holder');
      await holder.query('begin');
      await holder.query('select 1 from payout_approval where id = $1 for update', [rows[0]!.approvalId]);
      const upTo = (f: string): boolean => f <= file;
      const stopped: unknown = await migrateOnly(urlOf(name), upTo, { lockTimeoutMs: 200, maxLockRetries: 1, retryDelayMs: [10] }).catch((e: unknown) => e);
      expect(stopped).toBeInstanceOf(MigrationError);
      expect(stopped).toMatchObject({ code: 'LOCK_TIMEOUT', file });
      expect(await triggers(s.admin)).toEqual(oldTriggers);
      const leftovers = (): Promise<Cells[]> =>
        rowsOf(
          s.admin,
          `select (select count(*)::int from pg_proc where proname = 'payout_approval_follow') as follow_function,
                  (select count(*)::int from pg_constraint where conname = 'approval_request_payout_batch_check') as shared_check,
                  (select count(*)::int from peaket_migration where name = $1) as applied`,
          [file],
        );
      expect(await leftovers()).toEqual([{ follow_function: 0, shared_check: 0, applied: 0 }]);
      await holder.query('commit');

      // ② 놓으면 다시 돌려 끝난다
      expect(await migrateOnly(urlOf(name), upTo)).toEqual([file]);
      expect(await leftovers()).toEqual([{ follow_function: 1, shared_check: 1, applied: 1 }]);
      expect((await triggers(s.admin)).map((t) => t.tgname)).toEqual(['payout_approval_follow_trg', 'payout_approval_mirror_trg']);
      expect(await snapshot(s.admin)).toEqual(before);
      await expectSameTables(s.admin, 7);
      // ③ 올리기 전에 만든 행도 판 A와 v1.0.0이 이어서 끝낸다
      const resumed = done(on[1]!, 5);
      expect(await s.a.save(resumed, auditOf(resumed))).toBe(true);
      const retried = executing(failed(on[3]!, 2), 6);
      expect(await s.v1.save(retried, auditOf(retried))).toBe(true);
      await expectSameTables(s.admin, 7);
    }, 120_000);

    test('F-06-3 S2B2-I10 ② 올리는 동안 v1.0.0이 저장 중이어도 교착 없이 저장이 먼저 끝나고 마이그레이션이 이어서 끝난다', async () => {
      const file = followMigration();
      const name = await emptyDatabase('s2b2_i10b');
      await migrateOnly(urlOf(name), (f) => f < file);
      const s = await stageOn(name);
      const r = pending();
      await s.v1.insert(r, auditOf(r));
      // 제3의 연결이 옛 행을 쥐어 v1.0.0 저장을 첫 문장(옛 표)에 세운다. 공용 표는 아직 잠그지 않았다
      const gate = await client(name, 's2b2-gate');
      await gate.query('begin');
      await gate.query('select 1 from payout_approval where id = $1 for update', [r.approvalId]);
      const next = executing(r, 1);
      const saving = Promise.allSettled([s.v1.save(next, auditOf(next))]);
      expect(await blockersOf(s.admin, 's2b2-v1')).toEqual(['s2b2-gate']);
      // 공용 표부터 잠그는 마이그레이션이면 여기서 v1.0.0이 쓸 표를 먼저 쥐고, 문이 열리면 서로를 기다린다(40P01)
      const migrating = Promise.allSettled([migrateOnly(urlOf(name), (f) => f <= file, { lockTimeoutMs: 20_000, maxLockRetries: 0 })]);
      expect(await blockersOf(s.admin, 'ops-s2b2-migrate')).toEqual(['s2b2-gate', 's2b2-v1']);
      await gate.query('commit');
      expect(await saving).toEqual([{ status: 'fulfilled', value: true }]);
      expect(await migrating).toEqual([{ status: 'fulfilled', value: [file] }]);
      expect(await legacyOf(s.admin, r.approvalId)).toMatchObject({ status: 'EXECUTING', version: 2 });
      await expectSameTables(s.admin, 1);
    }, 120_000);

    test('F-06-3 S2B2-I11 대조 파일은 읽기만 하고, 옛 표의 칸 하나·빠진 행·빠진 투표를 그 승인 ID와 갈래 이름으로 하나씩 짚는다', async () => {
      const s = await stage();
      // 빈 칸이 많은 행(요청)과 찬 칸이 많은 행(실패를 겪고 끝난 것). 다른 종류의 승인은 대조 대상이 아니다
      const empty = pending({ payeeDigest: null });
      const full = pending();
      const broken = failed(executing(full, 1), 2);
      const retried = executing(broken, 3);
      await s.a.insert(empty);
      await s.a.insert(full);
      for (const r of [executing(full, 1), broken, retried, done(retried, 4)]) expect(await s.a.save(r)).toBe(true);
      await s.admin.query("insert into approval_request (id, kind, target_ref, requested_by, created_at, updated_at) values ($1, 'CONTRACT_TERMS_CHANGE', 'promoter-1', $2, now(), now())", [randomUUID(), REQUESTER]);
      await expectSameTables(s.admin, 2);

      const tables = ['approval_request', 'payout_batch_approval', 'approval_vote', 'payout_approval'] as const;
      for (const t of tables) await s.admin.query(`create table s2b2_keep_${t} as table ${t}`);
      const restore = async (): Promise<void> => {
        await s.admin.query('begin');
        await s.admin.query('set local session_replication_role = replica');
        for (const t of tables) {
          await s.admin.query(`delete from ${t}`);
          await s.admin.query(`insert into ${t} select * from s2b2_keep_${t}`);
        }
        await s.admin.query('commit');
        expect(await compareFile(s.admin)).toEqual([]);
      };
      const check = async (id: string, difference: string, ...statements: [string, ...string[]]): Promise<void> => {
        await silently(s.admin, ...statements);
        expect(await compareFile(s.admin), statements.join('; ')).toEqual([{ approval_id: id, difference }]);
      };
      const e = empty.approvalId;
      const f = full.approvalId;
      const VALUES: readonly (readonly [string, string, string])[] = [
        [e, 'batch_id', 'gen_random_uuid()'], [e, 'pg', "'PORTONE'"], [e, 'pg_store', "'STANDARD'"], [e, 'payout_date', 'payout_date + 1'], [e, 'amount', 'amount + 1'],
        [e, 'statement_count', 'statement_count + 1'], [e, 'status', "'REJECTED'"], [e, 'requester_id', 'gen_random_uuid()'], [e, 'requester_role', "'commander'"], [e, 'reason_text', "'다른 사유'"],
        [e, 'created_at', "created_at + interval '1 microsecond'"], [e, 'updated_at', "updated_at + interval '1 microsecond'"], [e, 'version', 'version + 1'],
        // 비울 수 있는 칸은 빈 값 ↔ 값 양쪽이다(<>로 견주면 놓친다)
        [e, 'approver_id', 'gen_random_uuid()'], [f, 'approver_id', 'null'], [e, 'failure', "'x'"], [f, 'failure', 'null'], [e, 'approved_at', 'now()'], [f, 'approved_at', 'null'],
        [e, 'executed_at', 'now()'], [f, 'executed_at', 'null'], [e, 'payee_digest', `'${'d'.repeat(64)}'`], [f, 'payee_digest', 'null'],
      ];
      const columns = (await rowsOf(s.admin, "select column_name as c from information_schema.columns where table_name = 'payout_approval' and column_name <> 'id'")).map((r) => String(r.c));
      expect([...new Set(VALUES.map(([, c]) => c))].sort()).toEqual(columns.sort());
      for (const [id, column, value] of VALUES) {
        await check(id, 'VALUE', `update payout_approval set ${column} = ${value} where id = '${id}'`);
        await restore();
      }
      await check(e, 'VALUE', `update approval_request set target_ref = gen_random_uuid()::text where id = '${e}'`);
      await restore();
      await check(e, 'OLD_MISSING', `delete from payout_approval where id = '${e}'`);
      await restore();
      await check(e, 'SHARED_MISSING', `delete from payout_batch_approval where approval_id = '${e}'`, `delete from approval_request where id = '${e}'`);
      await restore();
      await check(e, 'DETAIL_MISSING', `delete from payout_batch_approval where approval_id = '${e}'`);
      await restore();
      const bothStatus = (status: string): [string, string] => [`update payout_approval set status = '${status}' where id = '${f}'`, `update approval_request set status = '${status}' where id = '${f}'`];
      // 승인으로 넘어간 네 상태는 그 승인자의 투표가 있어야 한다. 다른 사람의 투표로는 안 된다
      for (const status of ['APPROVED', 'EXECUTING', 'DONE', 'FAILED']) {
        await silently(s.admin, ...bothStatus(status));
        expect(await compareFile(s.admin), status).toEqual([]);
        await check(f, 'VOTE_MISSING', `update approval_vote set approver_id = '${SECOND_COMMANDER}' where request_id = '${f}'`);
        await check(f, 'VOTE_MISSING', `delete from approval_vote where request_id = '${f}'`);
        await restore();
      }
      // 반려·만료는 투표가 아니다
      for (const status of ['REJECTED', 'EXPIRED']) {
        await silently(s.admin, ...bothStatus(status), `delete from approval_vote where request_id = '${f}'`);
        expect(await compareFile(s.admin), status).toEqual([]);
        await restore();
      }
    }, 60_000);
  });
});
