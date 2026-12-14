// F-06-3 ops 15시 만료의 실제 PostgreSQL 통합 시험.
// S1a(시험 담당, 2026-12-06)가 쓴 두 시험에 S1c(시험 담당, 2026-12-08)가 O-01~O-07을 더하고 고쳤다.
// 정본: docs/features/settlement.md §5.1 '15시 만료의 구현'(15:00 정각 경계·판매자별 알림 한 번·경보 한 번·409),
// docs/features/transfer-refund.md R-T29 ④, docs/data.md approval_request·approval_vote·payout_batch_approval·payout_approval,
// docs/review/plans/F-06-3-s1c.md §3.2.
// Docker 엔진이 필요하다(vitest.integration.config.mjs, 실제 PostgreSQL 18 컨테이너). Docker 잠금을 잡고 돌린다.
// 새 파일·새 컨테이너로 둔다: 기존 payout-approval.int.test.ts는 PENDING_APPROVAL 행을 남겨 만료 수가 섞인다(S1a 계획 §3.4).
// 가짜는 payment 경계(PayoutPaymentClient)뿐이고, 응답 모양·규칙은 실제 어댑터(adapters/payment-http.ts)와
// 정본 §5.1(firstExpiry는 그 묶음이 이미 EXPIRED였는지, 이미 만료면 처음 미룬 날짜)을 따른다. 판정은 실제 PayoutApprovals·저장소·DB가 한다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createDatabase, createService, ProblemError, type Database } from '@peaket/platform';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import {
  approvalDueAt,
  PayoutApprovals,
  type ApprovalReauthVerifier,
  type PayoutApprovalRecord,
  type PayoutBatchView,
  type PayoutPaymentClient,
} from '../src/modules/payouts/index.js';
import { DrizzlePayoutApprovalStore } from '../src/modules/payouts/adapters/db/drizzle-store.js';
import { FakeIdentity, quiet } from '../test/support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const KST = (local: string): number => Date.parse(`${local}+09:00`);
const NOW = KST('2026-11-16T10:00:00');
const PAYOUT_DATE = '2026-11-20'; // 금요일. 전 영업일(목) 15:00이 기한, 다음 영업일은 월요일
const DUE = KST('2026-11-19T15:00:00');
const POSTPONED = '2026-11-23';
const INTERNAL = 'ops-internal-s1c';
const REQUESTER = { accountId: randomUUID(), sessionId: 's-requester', role: 'operator' };
const COMMANDER = { accountId: randomUUID(), sessionId: 's-commander', role: 'commander' };

let wall = NOW;
const clock = { now: () => wall, monotonicMs: () => wall };
type Sent = Record<string, unknown>;
const notified: Sent[] = [];
const alerts: Sent[] = [];
const ports = () => ({
  notifier: { async send(i: Sent) { notified.push(i); } },
  alerts: { async open(i: Sent) { alerts.push(i); } },
});

/** 두 호출이 모두 들어와야 열리는 장벽(고정 대기 없음). 열리지 않으면 시험 제한 시간에 걸려 실패한다 */
const barrierOf = (parties: number) => {
  let arrived = 0;
  let open!: () => void;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return async (): Promise<void> => {
    arrived += 1;
    if (arrived === parties) open();
    await opened;
  };
};

class FakePayments implements PayoutPaymentClient {
  batches: PayoutBatchView[] = [];
  /** 묶음마다 payment가 지급을 미룬 판매자(실제 payment는 만료 트랜잭션이 payout_batch.postponed_promoter_ids에 남긴다) */
  readonly promoters = new Map<string, readonly string[]>();
  /** 처음 만료 때 정한 미룬 지급일(payout_batch.postponed_payout_date). 다시 부르면 이 값을 준다 */
  readonly postponed = new Map<string, string>();
  readonly calls: string[] = [];
  readonly expireCalls: { batchId: string; input: { approvalId: string; postponedPayoutDate: string } }[] = [];
  /** 동시 만료 시험: 두 파드가 같은 판을 읽은 뒤 저장하게, 만료 답을 주기 전에 이 장벽을 지난다 */
  gate: (() => Promise<void>) | undefined;
  async createBatch(): Promise<PayoutBatchView> {
    throw new Error('이 시험은 묶음을 만들지 않는다');
  }
  async listBatches(filter: { status?: readonly string[] | undefined } = {}) {
    return this.batches.filter((b) => !filter.status || filter.status.includes(b.status));
  }
  async getBatchDetail(batchId: string) {
    return { batch: this.batches.find((b) => b.batchId === batchId)!, statements: [], payouts: [], holds: [], kycNotices: [] };
  }
  async approveBatch(batchId: string): Promise<PayoutBatchView> {
    this.calls.push('approve');
    // 실제 payment처럼 자기 묶음에 상태를 저장한다(F-06-3 IR-02 계획 §4.6 예외)
    const batch = this.batches.find((b) => b.batchId === batchId)!;
    batch.status = 'APPROVED';
    return { ...batch };
  }
  async executeBatch(batchId: string): Promise<PayoutBatchView> {
    this.calls.push('execute');
    // 실제 payment처럼 자기 묶음에 상태를 저장한다(F-06-3 IR-02 계획 §4.6 예외)
    const batch = this.batches.find((b) => b.batchId === batchId)!;
    batch.status = 'SUBMITTED';
    return { ...batch };
  }
  async expireBatch(batchId: string, input: { approvalId: string; postponedPayoutDate: string }) {
    this.calls.push('expire');
    this.expireCalls.push({ batchId, input });
    if (this.gate) await this.gate();
    const batch = this.batches.find((b) => b.batchId === batchId);
    if (!batch) throw new ProblemError({ type: 'not-found', status: 404, title: '지급 묶음을 찾을 수 없습니다' });
    // 실제 payment(Settlements.expireBatch): 조건부 전이가 이긴 한 번만 firstExpiry true, 이미 EXPIRED면 처음 날짜·목록을 그대로 준다
    const firstExpiry = batch.status !== 'EXPIRED';
    if (firstExpiry) {
      batch.status = 'EXPIRED';
      this.postponed.set(batchId, input.postponedPayoutDate);
    }
    return {
      batchId,
      status: 'EXPIRED' as const,
      postponedPayoutDate: this.postponed.get(batchId) ?? input.postponedPayoutDate,
      promoterIds: [...(this.promoters.get(batchId) ?? [])],
      firstExpiry,
    };
  }
  async releaseBatch() {
    this.calls.push('release');
  }
  async recordPortoneExecution(): Promise<PayoutBatchView> {
    throw new Error('이 시험은 수기 실행을 쓰지 않는다');
  }
  async collectGuarantee() {
    return { collection: { amount: 0 }, receivable: { promoterId: 'promoter-1' } };
  }
  async listCircuits() {
    return { items: [{ pg: 'TOSS' as const, state: 'closed' as const }] };
  }
  async listStatements() {
    return [];
  }
  async listReceivables() {
    return [];
  }
}

/** 세션의 계정을 돌려주는 재인증 확인기(요청자·commander 각자). 모르는 세션은 빈 계정이라 승인이 403이다 */
const sessions = new Map<string, string>([
  [REQUESTER.sessionId, REQUESTER.accountId],
  [COMMANDER.sessionId, COMMANDER.accountId],
]);
const reauth: ApprovalReauthVerifier = { verify: async (_token, o) => ({ accountId: sessions.get(o.sessionId) ?? '', factors: ['password', 'totp', 'passkey'] }) };
const payments = new FakePayments();

let container: PostgresContainer | undefined;
let db: Database;
let admin: pg.Client;
let store: DrizzlePayoutApprovalStore;
let app: PayoutApprovals;

beforeAll(async () => {
  container = await startPostgres();
  await migrateOps(container.url);
  db = createDatabase({ url: container.url, applicationName: 'ops-svc-payout-approval-expiry-it' });
  admin = new pg.Client({ connectionString: container.url });
  await admin.connect();
  store = new DrizzlePayoutApprovalStore(db);
  app = new PayoutApprovals({ store, payments, reauth, clock });
});

afterAll(async () => {
  await admin?.end().catch(() => undefined);
  await db?.close().catch(() => undefined);
  container?.stop();
});

beforeEach(async () => {
  // G-11: S2b 뒤 읽기는 공용 표(approval_request·payout_batch_approval)에서 온다. 미러 트리거는 INSERT·UPDATE만 따라가므로
  // 옛 표만 지우면 앞 시험의 PENDING 행이 다음 시험의 만료에 섞인다. 이 파일이 만지는 표를 자식→부모로 비운다(S2b RV-01과 같은 방식).
  await admin.query('truncate table approval_vote, payout_batch_approval, payout_approval, approval_request restart identity cascade');
  payments.batches = [];
  payments.promoters.clear();
  payments.postponed.clear();
  payments.calls.length = 0;
  payments.expireCalls.length = 0;
  payments.gate = undefined;
  notified.length = 0;
  alerts.length = 0;
  wall = NOW;
});

const approval = (over: Partial<PayoutApprovalRecord> = {}): PayoutApprovalRecord => ({
  approvalId: randomUUID(),
  batchId: randomUUID(),
  pg: 'TOSS',
  pgStore: 'STANDARD',
  payoutDate: PAYOUT_DATE,
  amount: 2_500_000_000,
  statementCount: 3,
  payeeDigest: null,
  status: 'PENDING_APPROVAL',
  requesterId: REQUESTER.accountId,
  requesterRole: 'operator',
  approverId: null,
  reasonText: '지급 묶음 승인 요청',
  failure: null,
  createdAt: new Date(NOW),
  updatedAt: new Date(NOW),
  approvedAt: null,
  executedAt: null,
  version: 1,
  ...over,
});

const batchView = (over: Partial<PayoutBatchView> = {}): PayoutBatchView => ({
  batchId: randomUUID(),
  pg: 'TOSS',
  pgStore: 'STANDARD',
  payoutDate: PAYOUT_DATE,
  totalAmount: 2_500_000_000,
  statementCount: 3,
  status: 'PREPARED',
  ...over,
});

/** 승인 대기 묶음 하나와 그 승인 행(payment 쪽 묶음은 PENDING_APPROVAL, 판매자 둘을 일부러 거꾸로 둔다) */
const pendingApproval = async (promoterIds: readonly string[] = ['promoter-b', 'promoter-a']): Promise<PayoutApprovalRecord> => {
  const row = approval();
  payments.batches.push(batchView({ batchId: row.batchId, status: 'PENDING_APPROVAL' }));
  payments.promoters.set(row.batchId, promoterIds);
  await store.insert(row);
  return row;
};

const auditRowsOf = async (recordId: string): Promise<{ record_type: string; record_json: { payload: Record<string, unknown> } }[]> =>
  (await admin.query('select record_type, record_json from audit_chain where record_id = $1 order by seq', [recordId])).rows;
const expiredAuditCount = async (recordId: string): Promise<number> => (await auditRowsOf(recordId)).filter((a) => a.record_type === 'PAYOUT_APPROVAL_EXPIRED').length;

const countOf = async (text: string, values: unknown[] = []): Promise<number> => Number((await admin.query<{ n: string }>(text, values)).rows[0]!.n);

/** 공용 표·옛 표·자식 표·투표의 상태를 한 번에 읽는다 */
const tablesOf = async (approvalId: string) => ({
  request: (await admin.query('select status, close_reason, version from approval_request where id = $1', [approvalId])).rows[0] as Record<string, unknown> | undefined,
  legacy: (await admin.query('select status, failure, version from payout_approval where id = $1', [approvalId])).rows[0] as Record<string, unknown> | undefined,
  detail: (await admin.query('select failure from payout_batch_approval where approval_id = $1', [approvalId])).rows[0] as Record<string, unknown> | undefined,
  votes: await countOf('select count(*)::int as n from approval_vote where request_id = $1', [approvalId]),
});

const keyOf = (batchId: string, promoterId: string): string => `payout-postponed:${batchId}:${promoterId}`;
/** settlement §5.1: 판매자마다 PAYOUT_POSTPONED 한 번(정렬·중복 없음), 받는 사람은 그 판매자, 날짜는 payment가 확인한 미룬 지급일 */
const postponedNoticesFor = (batchId: string, promoterIds: readonly string[], payoutDate = POSTPONED) =>
  promoterIds.map((promoterId) => ({ event: 'PAYOUT_POSTPONED', recipient: { kind: 'PARTNER', promoterId }, payoutDate, dedupeKey: keyOf(batchId, promoterId) }));
const noticeShape = (n: Sent) => ({ event: n['event'], recipient: n['recipient'], payoutDate: n['payoutDate'], dedupeKey: n['dedupeKey'] });
/** settlement §5.1·§11: 운영 경보 settlement_batch_unapproved{pg}를 commander 역할에 한 번 */
const unapprovedAlert = (batchId: string) => ({ kind: 'settlement_batch_unapproved', dedupeKey: `payout-batch-unapproved:${batchId}`, batchId, pg: 'TOSS', payoutDate: PAYOUT_DATE, postponedPayoutDate: POSTPONED, recipient: { kind: 'ROLE', role: 'commander' } });
const alertShape = (a: Sent) => ({ kind: a['kind'], dedupeKey: a['dedupeKey'], batchId: a['batchId'], pg: a['pg'], payoutDate: a['payoutDate'], postponedPayoutDate: a['postponedPayoutDate'], recipient: a['recipient'] });
const expiredTables = {
  request: { status: 'EXPIRED', close_reason: 'DEADLINE_PASSED', version: 2 },
  legacy: { status: 'EXPIRED', failure: 'DEADLINE_PASSED', version: 2 },
  detail: { failure: 'DEADLINE_PASSED' },
  votes: 0,
};
const pendingTables = {
  request: { status: 'PENDING_APPROVAL', close_reason: null, version: 1 },
  legacy: { status: 'PENDING_APPROVAL', failure: null, version: 1 },
  detail: { failure: null },
  votes: 0,
};

describe('F-06-3 S1a 실제 PostgreSQL 15시 만료', () => {
  test('F-06-3 S1a R-T29 ④-2 PENDING_APPROVAL 승인 만료가 payout_approval을 EXPIRED로, 감사 체인에 PAYOUT_APPROVAL_EXPIRED를 같은 트랜잭션에 쓴다', async () => {
    const row = await pendingApproval();

    const out = await app.expireDue(DUE, ports());

    expect(out).toEqual({ expired: 1, failed: 0 });
    expect(await store.find(row.approvalId)).toMatchObject({ status: 'EXPIRED', failure: 'DEADLINE_PASSED', version: row.version + 1 });
    const audits = await auditRowsOf(row.approvalId);
    const expired = audits.find((a) => a.record_type === 'PAYOUT_APPROVAL_EXPIRED');
    expect(expired?.record_json.payload).toMatchObject({
      batchId: row.batchId,
      status: 'EXPIRED',
      closeReason: 'DEADLINE_PASSED',
      postponedPayoutDate: POSTPONED,
    });
    // S1c O-01 ②: 판매자마다 알림 한 번(정렬·중복 없음, 승인 ID·dedupeKey), 경보 한 번
    expect(notified.map(noticeShape)).toEqual(postponedNoticesFor(row.batchId, ['promoter-a', 'promoter-b']));
    expect(notified.map((n) => n['approvalId'])).toEqual([row.approvalId, row.approvalId]);
    expect(alerts.map(alertShape)).toEqual([unapprovedAlert(row.batchId)]);
    expect(alerts.map((a) => a['approvalId'])).toEqual([row.approvalId]);

    const auditsAfter = audits.length;
    expect(await app.expireDue(DUE + 300_000, ports())).toEqual({ expired: 0, failed: 0 });
    expect(await store.find(row.approvalId)).toMatchObject({ status: 'EXPIRED', version: row.version + 1 });
    expect(await auditRowsOf(row.approvalId)).toHaveLength(auditsAfter);
    // 둘째 tick은 알림·경보를 더하지 않는다
    expect(notified).toHaveLength(2);
    expect(alerts).toHaveLength(1);
  });

  test('F-06-3 S1a R-T29 ④-2 실제 DB에서 PREPARED 묶음에 expireBatch 포트가 없으면 payout_approval을 만들지 않고 tick이 failed로 센다', async () => {
    const batch = batchView();
    payments.batches.push(batch);
    Object.defineProperty(payments, 'expireBatch', { value: undefined, configurable: true });
    try {
      const out = await app.expireDue(DUE, ports());

      expect(out).toEqual({ expired: 0, failed: 1 });
      expect(notified).toEqual([]);
      expect(alerts).toEqual([]);
      expect(await countOf('select count(*)::int as n from payout_approval')).toBe(0);
      expect(
        await countOf(
          `select count(*)::int as n from audit_chain
            where record_type = 'PAYOUT_APPROVAL_EXPIRED'
              and record_json->'payload'->>'batchId' = $1`,
          [batch.batchId],
        ),
      ).toBe(0);
    } finally {
      Reflect.deleteProperty(payments, 'expireBatch');
    }
  });
});

describe('F-06-3 S1c 실제 PostgreSQL 15:00 경계', () => {
  test('F-06-3 S1c R-T29 ④-1 실제 PostgreSQL에서 14:59:59.999에는 만료하지 않고 승인을 저장한다', async () => {
    const row = await pendingApproval();
    wall = DUE - 1;

    expect(await app.expireDue(DUE - 1, ports())).toEqual({ expired: 0, failed: 0 });
    expect(payments.expireCalls).toEqual([]);
    expect(await tablesOf(row.approvalId)).toEqual(pendingTables);
    expect(await expiredAuditCount(row.approvalId)).toBe(0);

    // 같은 시각(14:59:59.999)에 요청자가 아닌 commander가 승인하면 받는다(settlement §5.1 '14:59:59.999는 승인할 수 있다')
    const view = await app.approve(row.approvalId, COMMANDER, 'approval-token');

    expect(view).toMatchObject({ status: 'DONE' });
    expect(payments.calls).toEqual(['approve', 'execute']);
    expect(await tablesOf(row.approvalId)).toEqual({
      request: { status: 'DONE', close_reason: null, version: 3 },
      legacy: { status: 'DONE', failure: null, version: 3 },
      detail: { failure: null },
      votes: 1,
    });
    expect((await admin.query('select approver_id, requester_id from approval_vote where request_id = $1', [row.approvalId])).rows).toEqual([
      { approver_id: COMMANDER.accountId, requester_id: REQUESTER.accountId },
    ]);
    // 승인으로 닫힌 건은 15:00이 지나도 다시 만료하지 않는다
    wall = DUE;
    expect(await app.expireDue(DUE, ports())).toEqual({ expired: 0, failed: 0 });
    expect(await expiredAuditCount(row.approvalId)).toBe(0);
    expect(notified).toEqual([]);
  });

  test('F-06-3 S1c R-T29 ④-1 실제 PostgreSQL에서 15:00 정각에는 승인이 409이고 만료된다', async () => {
    const row = await pendingApproval();
    wall = DUE;

    await expect(app.approve(row.approvalId, COMMANDER, 'approval-token')).rejects.toMatchObject({ status: 409, type: expect.stringMatching(/approval-expired$/) });
    expect(payments.calls).toEqual([]);
    expect(await tablesOf(row.approvalId)).toEqual(pendingTables);

    expect(await app.expireDue(DUE, ports())).toEqual({ expired: 1, failed: 0 });
    expect(await tablesOf(row.approvalId)).toEqual(expiredTables);
    expect(await expiredAuditCount(row.approvalId)).toBe(1);
    expect(payments.calls).toEqual(['expire']);
  });

  test('F-06-3 S1c R-T29 ④-1 실제 PostgreSQL의 approval_request.due_at은 앱의 지급일 전 영업일 15:00(주말 기준)과 같다', async () => {
    // 정본 §5.1: 지급일 전 영업일 15:00(KST). 공휴일은 [가정]대로 보지 않는다(토·일만 뺀다)
    const cases = [
      { payoutDate: '2026-11-24', due: KST('2026-11-23T15:00:00') }, // 화 → 월
      { payoutDate: '2026-11-20', due: KST('2026-11-19T15:00:00') }, // 금 → 목
      { payoutDate: '2026-11-23', due: KST('2026-11-20T15:00:00') }, // 월 → 앞 금요일
    ];
    const rows = cases.map((c) => ({ payoutDate: c.payoutDate, row: approval({ payoutDate: c.payoutDate }) }));
    for (const { row } of rows) await store.insert(row);

    const seen: { payoutDate: string; db: number; app: number }[] = [];
    for (const { payoutDate, row } of rows) {
      // 기계 시간대와 무관하게 epoch 밀리초로 비교한다(S2b MQ-01)
      const r = await admin.query<{ ms: string }>('select (extract(epoch from due_at) * 1000)::bigint::text as ms from approval_request where id = $1', [row.approvalId]);
      seen.push({ payoutDate, db: Number(r.rows[0]!.ms), app: approvalDueAt(payoutDate).getTime() });
    }
    expect(seen).toEqual(cases.map(({ payoutDate, due }) => ({ payoutDate, db: due, app: due })));
  });
});

describe('F-06-3 S1c 실제 PostgreSQL 동시 만료·09시 묶음·tick', () => {
  test('F-06-3 S1c R-T29 ④-3 실제 PostgreSQL에서 두 파드가 같은 승인을 함께 만료해도 한 번만 EXPIRED가 되고 판매자 알림은 한 번이다 [ASVS v5.0.0-2.3.4]', async () => {
    const row = await pendingApproval();
    wall = DUE;
    // 파드 둘: 각자 연결 풀과 저장소. 같은 payment 가짜가 두 호출이 모두 들어올 때까지 답을 미뤄 두 쪽이 같은 version을 읽은 뒤 저장하게 한다
    const dbA = createDatabase({ url: container!.url, applicationName: 'ops-s1c-pod-a', max: 3 });
    const dbB = createDatabase({ url: container!.url, applicationName: 'ops-s1c-pod-b', max: 3 });
    try {
      const podA = new PayoutApprovals({ store: new DrizzlePayoutApprovalStore(dbA), payments, reauth, clock });
      const podB = new PayoutApprovals({ store: new DrizzlePayoutApprovalStore(dbB), payments, reauth, clock });
      payments.gate = barrierOf(2);

      const results = await Promise.all([podA.expireDue(DUE, ports()), podB.expireDue(DUE, ports())]);

      // 진 쪽은 던지지 않고 failed로 센다
      expect([...results].sort((a, b) => a.expired - b.expired)).toEqual([
        { expired: 0, failed: 1 },
        { expired: 1, failed: 0 },
      ]);
      expect(payments.expireCalls.map((c) => c.batchId)).toEqual([row.batchId, row.batchId]);
      expect(await tablesOf(row.approvalId)).toEqual(expiredTables);
      expect(await expiredAuditCount(row.approvalId)).toBe(1);
      expect(notified.map(noticeShape)).toEqual(postponedNoticesFor(row.batchId, ['promoter-a', 'promoter-b']));
      expect(alerts.map(alertShape)).toEqual([unapprovedAlert(row.batchId)]);
    } finally {
      await dbA.close().catch(() => undefined);
      await dbB.close().catch(() => undefined);
    }
  });

  test('F-06-3 S1c R-T29 ④-2 실제 PostgreSQL에서 09시 PREPARED 묶음은 15:00에 승인 행을 만들지 않고 풀린다', async () => {
    const batch = batchView({ status: 'PREPARED' });
    payments.batches.push(batch);
    payments.promoters.set(batch.batchId, ['promoter-b', 'promoter-a']);

    wall = DUE - 1;
    expect(await app.expireDue(DUE - 1, ports())).toEqual({ expired: 0, failed: 0 });
    expect(payments.expireCalls).toEqual([]);

    wall = DUE;
    expect(await app.expireDue(DUE, ports())).toEqual({ expired: 1, failed: 0 });
    expect(payments.expireCalls).toEqual([{ batchId: batch.batchId, input: { approvalId: `system:${batch.batchId}`, postponedPayoutDate: POSTPONED } }]);
    expect(notified.map(noticeShape)).toEqual(postponedNoticesFor(batch.batchId, ['promoter-a', 'promoter-b']));
    expect(alerts.map(alertShape)).toEqual([unapprovedAlert(batch.batchId)]);
    expect(await countOf('select count(*)::int as n from approval_request')).toBe(0);
    expect(await countOf('select count(*)::int as n from payout_approval')).toBe(0);
    expect(await countOf('select count(*)::int as n from payout_batch_approval')).toBe(0);
  });

  test('F-06-3 S1c R-T29 ④-2 실제 PostgreSQL의 내부 tick은 지급 승인을 지급 만료 길로만 닫는다', async () => {
    const svc = await createService({
      name: 'ops-svc-payout-expiry-tick-it',
      module: AppModule.register({
        database: db,
        nowMs: NOW,
        payouts: { payments, reauth },
        approvals: { reauth, lifecycle: ports() },
      }),
      env: { PEAKET_ENV: 'ci', PEAKET_INTERNAL_TOKEN: INTERNAL },
      clock,
      logDestination: quiet(),
      adminAuthz: new FakeIdentity(),
    });
    try {
      const row = await pendingApproval();
      wall = DUE;

      const res = await svc.http.inject({
        method: 'POST',
        url: '/internal/v1/approval-requests/tick',
        headers: { 'content-type': 'application/json', 'x-peaket-internal-token': INTERNAL },
        payload: '{}',
      });

      expect(res.statusCode, res.payload).toBe(200);
      expect(JSON.parse(res.payload)).toMatchObject({ expired: 1, failed: 0 });
      expect(payments.expireCalls).toEqual([{ batchId: row.batchId, input: { approvalId: row.approvalId, postponedPayoutDate: POSTPONED } }]);
      const types = (await auditRowsOf(row.approvalId)).map((a) => a.record_type);
      expect(types.filter((t) => t === 'PAYOUT_APPROVAL_EXPIRED')).toHaveLength(1);
      // 일반 승인 만료(ApprovalLifecycle)의 감사(APPROVAL_EXPIRED 등)는 지급 승인에 남지 않는다
      expect(types.filter((t) => t.startsWith('APPROVAL_'))).toEqual([]);
      expect(await tablesOf(row.approvalId)).toEqual(expiredTables);
      expect(notified.map(noticeShape)).toEqual(postponedNoticesFor(row.batchId, ['promoter-a', 'promoter-b']));
    } finally {
      await svc.close().catch(() => undefined);
    }
  });
});
