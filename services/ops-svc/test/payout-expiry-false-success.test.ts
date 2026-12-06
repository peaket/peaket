// F-06-3 S1a 재현 시험: 15시 미승인 만료의 거짓 성공(시험 담당, 2026-12-06).
// 정본: docs/features/settlement.md §5.1·§6·§10, docs/planning/03 §2.10 POL-038·POL-039,
// docs/review/plans/F-06-3-s1a.md §2.1·§3.2. `PayoutApprovals.expireDue`를 HTTP 없이 직접 불러
// payment 포트가 없거나 EXPIRED가 아닌 답을 주거나 던질 때 만료로 세지 않는지(fail-closed) 본다.
import { randomUUID } from 'node:crypto';
import { fakeClock } from '@peaket/platform';
import { beforeEach, describe, expect, test } from 'vitest';
import {
  MemoryPayoutApprovalStore,
  PayoutApprovals,
  type ApprovalReauthVerifier,
  type PayoutApprovalRecord,
  type PayoutBatchView,
  type PayoutPaymentClient,
} from '../src/modules/payouts/index.js';

const KST = (local: string): number => Date.parse(`${local}+09:00`);
const NOW = KST('2026-11-26T10:00:00');
const DUE = KST('2026-11-30T15:00:00'); // 지급일 2026-12-01 전 영업일(월) 15:00 KST
const REQUESTER = { accountId: randomUUID(), sessionId: 's-r', role: 'operator' };

const notified: unknown[] = [];
const alerts: unknown[] = [];
const ports = () => ({
  notifier: { async send(i: unknown) { notified.push(i); } },
  alerts: { async open(i: unknown) { alerts.push(i); } },
});

class BasePayments implements PayoutPaymentClient {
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

/** expireBatch 포트가 없는 조립(payment 배포가 포트를 빼거나 옛 조립) */
class NoExpirePayments extends BasePayments {}

/** 구현이 넓힐 계획 §2.2의 만료 응답(현재 포트에는 아직 두 칸이 없다) */
interface PlannedExpiryReply {
  batchId: string;
  status: 'EXPIRED';
  postponedPayoutDate: string;
  promoterIds: readonly string[];
  firstExpiry: boolean;
}

/** 응답·예외를 시험이 고르는 만료 포트. 잘못된 status는 실제 어댑터가 계약을 어긴 경우를 흉내 낸다 */
class ExpiringPayments extends BasePayments {
  mode: 'ok' | 'throw' | 'wrong-status' = 'ok';
  replyDate: string | undefined;
  expireCalls = 0;
  async expireBatch(batchId: string, input: { approvalId: string; postponedPayoutDate: string }): Promise<PlannedExpiryReply> {
    this.expireCalls += 1;
    this.calls.push('expire');
    if (this.mode === 'throw') throw new Error('payment 409 payout-batch-not-expellable');
    const status = this.mode === 'wrong-status' ? 'PENDING_APPROVAL' : 'EXPIRED';
    const batch = this.batches.find((b) => b.batchId === batchId);
    if (batch) batch.status = status;
    // 이 시험은 알림을 단언하지 않는다. 계획 §3.3의 '가짜 응답 타입만 넓힌다'에 맞춰 빈 목록을 싣는다.
    return {
      batchId,
      status: status as 'EXPIRED',
      postponedPayoutDate: this.replyDate ?? input.postponedPayoutDate,
      promoterIds: [],
      firstExpiry: status === 'EXPIRED',
    };
  }
}

type PlannedPayoutPaymentClient = Omit<PayoutPaymentClient, 'expireBatch'> & {
  expireBatch(batchId: string, input: { approvalId: string; postponedPayoutDate: string }): Promise<PlannedExpiryReply>;
};
// 컴파일 시간 확인: 포트가 계획 §2.2대로 넓어져도 이 가짜가 그대로 대입된다(RV-04).
type ExpiringPaymentsIsPlannedPort = ExpiringPayments extends PlannedPayoutPaymentClient ? true : never;
const expiringPaymentsIsPlannedPort: ExpiringPaymentsIsPlannedPort = true;
void expiringPaymentsIsPlannedPort;

class SpyStore extends MemoryPayoutApprovalStore {
  saves = 0;
  override async save(record: PayoutApprovalRecord, audit?: Parameters<MemoryPayoutApprovalStore['save']>[1]): Promise<boolean> {
    this.saves += 1;
    return super.save(record, audit);
  }
}

const reauth: ApprovalReauthVerifier = { verify: async () => ({ accountId: REQUESTER.accountId, factors: ['passkey'] }) };

const fixture = (payments: PayoutPaymentClient) => {
  const store = new SpyStore();
  const app = new PayoutApprovals({ store, payments, reauth, clock: fakeClock({ now: NOW }) });
  return { store, app };
};

const batch = (over: Partial<PayoutBatchView> = {}): PayoutBatchView => ({
  batchId: randomUUID(),
  pg: 'TOSS',
  pgStore: 'STANDARD',
  payoutDate: '2026-12-01',
  totalAmount: 2_500_000_000,
  statementCount: 3,
  status: 'PREPARED',
  ...over,
});

const approval = (over: Partial<PayoutApprovalRecord> = {}): PayoutApprovalRecord => ({
  approvalId: randomUUID(),
  batchId: randomUUID(),
  pg: 'TOSS',
  pgStore: 'STANDARD',
  payoutDate: '2026-12-01',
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

beforeEach(() => {
  notified.length = 0;
  alerts.length = 0;
});

describe('F-06-3 S1a R-T29 ④-2 15시 만료의 거짓 성공(fail-closed)', () => {
  test('F-06-3 S1a R-T29 ④-2 PREPARED 묶음에 expireBatch 포트가 없으면 만료로 세지 않고 failed로 센다(알림·경보 0) [ASVS v5.0.0-16.5.3]', async () => {
    const payments = new NoExpirePayments();
    payments.batches.push(batch());
    const { app } = fixture(payments);

    const out = await app.expireDue(DUE, ports());

    expect.soft(out).toEqual({ expired: 0, failed: 1 });
    expect.soft(notified).toEqual([]);
    expect.soft(alerts).toEqual([]);
    expect.soft(payments.calls).toEqual([]);
  });

  test('F-06-3 S1a R-T29 ④-2 PREPARED 묶음의 expireBatch 응답이 EXPIRED가 아니면 만료로 세지 않는다 [ASVS v5.0.0-16.5.3]', async () => {
    const payments = new ExpiringPayments();
    payments.mode = 'wrong-status';
    payments.batches.push(batch());
    const { app } = fixture(payments);

    const out = await app.expireDue(DUE, ports());

    expect.soft(out).toEqual({ expired: 0, failed: 1 });
    expect.soft(notified).toEqual([]);
    expect.soft(alerts).toEqual([]);
  });

  test('F-06-3 S1a R-T29 ④-2 PREPARED 묶음의 expireBatch가 거절하면 failed로 세고 만료로 세지 않는다', async () => {
    const payments = new ExpiringPayments();
    payments.mode = 'throw';
    payments.batches.push(batch());
    const { app } = fixture(payments);

    const out = await app.expireDue(DUE, ports());

    expect(out).toEqual({ expired: 0, failed: 1 });
    expect(notified).toEqual([]);
    expect(alerts).toEqual([]);
    expect(payments.batches[0]!.status).toBe('PREPARED');
  });

  test('F-06-3 S1a R-T29 ④-2 PENDING_APPROVAL 승인도 expireBatch가 없으면 failed로 세고 상태를 바꾸지 않는다', async () => {
    const { app, store } = fixture(new NoExpirePayments());
    const row = approval();
    await store.insert(row);

    const out = await app.expireDue(DUE, ports());

    expect(out).toEqual({ expired: 0, failed: 1 });
    expect((await store.find(row.approvalId))!.status).toBe('PENDING_APPROVAL');
    expect(notified).toEqual([]);
    expect(alerts).toEqual([]);
  });

  test('F-06-3 S1a R-T29 ④-2 두 번째 tick은 이미 EXPIRED인 승인을 다시 만료하지 않는다(expireBatch·save 1회)', async () => {
    const payments = new ExpiringPayments();
    const { app, store } = fixture(payments);
    const row = approval();
    await store.insert(row);

    expect(await app.expireDue(DUE, ports())).toEqual({ expired: 1, failed: 0 });
    expect(payments.expireCalls).toBe(1);
    expect(store.saves).toBe(1);
    expect((await store.find(row.approvalId))!.status).toBe('EXPIRED');

    expect(await app.expireDue(DUE, ports())).toEqual({ expired: 0, failed: 0 });
    expect(payments.expireCalls).toBe(1);
    expect(store.saves).toBe(1);
  });
});
