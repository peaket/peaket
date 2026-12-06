// F-06-3 S1a ops 15시 만료의 실제 PostgreSQL 통합 시험(시험 담당, 2026-12-06. 작성만 하고 시험 단계에서는 실행하지 않는다).
// 정본: docs/features/settlement.md §5.1, docs/data.md payout_approval, docs/review/plans/F-06-3-s1a.md §3.4.
// Docker 엔진이 필요하다(vitest.integration.config.mjs, 실제 PostgreSQL 18 컨테이너). 구현 게이트에서 Docker 잠금을 잡고 돌린다.
// 새 파일·새 컨테이너로 둔다: 기존 payout-approval.int.test.ts는 PENDING_APPROVAL 행을 남겨 만료 수가 섞인다(계획 §3.4).
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createDatabase, type Database } from '@peaket/platform';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import { PayoutApprovals, type ApprovalReauthVerifier, type PayoutApprovalRecord, type PayoutBatchView, type PayoutPaymentClient } from '../src/modules/payouts/index.js';
import { DrizzlePayoutApprovalStore } from '../src/modules/payouts/adapters/db/drizzle-store.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const KST = (local: string): number => Date.parse(`${local}+09:00`);
const NOW = KST('2026-11-26T10:00:00');
const PAYOUT_DATE = '2026-11-20'; // 금요일. 전 영업일(목) 15:00이 기한, 다음 영업일은 월요일
const DUE = KST('2026-11-19T15:00:00');
const POSTPONED = '2026-11-23';
const REQUESTER = { accountId: randomUUID(), sessionId: 's-r', role: 'operator' };

let wall = NOW;
const clock = { now: () => wall, monotonicMs: () => wall };
const notified: unknown[] = [];
const alerts: unknown[] = [];
const ports = () => ({
  notifier: { async send(i: unknown) { notified.push(i); } },
  alerts: { async open(i: unknown) { alerts.push(i); } },
});

class FakePayments implements PayoutPaymentClient {
  batches: PayoutBatchView[] = [];
  readonly calls: string[] = [];
  async createBatch(): Promise<PayoutBatchView> {
    throw new Error('이 시험은 묶음을 만들지 않는다');
  }
  async listBatches(filter: { status?: readonly string[] | undefined } = {}) {
    return this.batches.filter((b) => !filter.status || filter.status.includes(b.status));
  }
  async getBatchDetail(batchId: string) {
    return { batch: this.batches.find((b) => b.batchId === batchId)!, statements: [], payouts: [], holds: [], kycNotices: [] };
  }
  async approveBatch(): Promise<PayoutBatchView> {
    throw new Error('이 시험은 승인하지 않는다');
  }
  async executeBatch(): Promise<PayoutBatchView> {
    throw new Error('이 시험은 실행하지 않는다');
  }
  async expireBatch(batchId: string, input: { approvalId: string; postponedPayoutDate: string }) {
    this.calls.push('expire');
    const batch = this.batches.find((b) => b.batchId === batchId);
    if (batch) batch.status = 'EXPIRED';
    return { batchId, status: 'EXPIRED' as const, postponedPayoutDate: input.postponedPayoutDate };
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

const reauth: ApprovalReauthVerifier = { verify: async () => ({ accountId: REQUESTER.accountId, factors: ['passkey'] }) };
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
  await admin.query('delete from payout_approval');
  payments.batches = [];
  payments.calls.length = 0;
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

const auditRowsOf = async (recordId: string): Promise<{ record_type: string; record_json: { payload: Record<string, unknown> } }[]> =>
  (await admin.query('select record_type, record_json from audit_chain where record_id = $1 order by seq', [recordId])).rows;

const countOf = async (text: string, values: unknown[] = []): Promise<number> => Number((await admin.query<{ n: string }>(text, values)).rows[0]!.n);

describe('F-06-3 S1a 실제 PostgreSQL 15시 만료', () => {
  test('F-06-3 S1a R-T29 ④-2 PENDING_APPROVAL 승인 만료가 payout_approval을 EXPIRED로, 감사 체인에 PAYOUT_APPROVAL_EXPIRED를 같은 트랜잭션에 쓴다', async () => {
    const row = approval();
    await store.insert(row);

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

    const auditsAfter = audits.length;
    expect(await app.expireDue(DUE + 300_000, ports())).toEqual({ expired: 0, failed: 0 });
    expect(await store.find(row.approvalId)).toMatchObject({ status: 'EXPIRED', version: row.version + 1 });
    expect(await auditRowsOf(row.approvalId)).toHaveLength(auditsAfter);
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
