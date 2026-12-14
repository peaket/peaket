// F-06-3 S1b 재현 시험: 15시 만료의 판매자별 지급 연기 알림(시험 담당, 2026-12-06).
// 정본: docs/features/settlement.md §5.1·§6, docs/planning/03 §2.10 POL-038·POL-039,
// docs/review/plans/F-06-3-s1b.md §2.2·§3.2. `PayoutApprovals.expireDue`를 HTTP 없이 직접 불러
// payment 만료 응답의 promoterIds만큼 정렬·중복 제거해 알림을 보내고, PREPARED는 firstExpiry로 한 번만 보내는지 본다.
// 만료·경보·감사는 판매자 수와 무관하게 그대로다.
import { randomUUID } from 'node:crypto';
import { fakeClock } from '@peaket/platform';
import { beforeEach, describe, expect, test } from 'vitest';
import { MemoryAuditChain } from '../src/modules/audit/index.js';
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
const clock = fakeClock({ now: NOW });

type Notification = Record<string, unknown>;
const notifications: Notification[] = [];
const alerts: Record<string, unknown>[] = [];

/** 만료 응답의 새 칸(promoterIds·firstExpiry)을 시험이 직접 고른다. 기준 트리의 포트 타입은 아직 이 칸을 모른다. */
interface ExpiryAnswer {
  promoterIds?: readonly string[];
  /** 키를 두고 값을 undefined로 주면 응답에서 이 칸 자체를 지운다(firstExpiry 없는 옛 payment, IR-01) */
  firstExpiry?: boolean | undefined;
  postponedPayoutDate?: string;
}

/** 구현이 넓힐 계획 §2.2의 만료 응답(현재 포트에는 아직 두 칸이 없다) */
interface PlannedExpiryReply {
  batchId: string;
  status: 'EXPIRED';
  postponedPayoutDate: string;
  promoterIds: readonly string[];
  firstExpiry: boolean;
}

class FakePayments implements PayoutPaymentClient {
  batches: PayoutBatchView[] = [];
  answers = new Map<string, ExpiryAnswer>();
  expireCalls: { batchId: string; input: { approvalId: string; postponedPayoutDate: string } }[] = [];
  /** 다른 파드가 같은 PREPARED 목록을 먼저 읽은 경합을 흉내 낼 때는 false로 두어 두 tick 모두 그 묶음을 보여 준다 */
  markExpired = true;

  async expireBatch(batchId: string, input: { approvalId: string; postponedPayoutDate: string }): Promise<PlannedExpiryReply> {
    this.expireCalls.push({ batchId, input });
    const answer = this.answers.get(batchId) ?? {};
    const batch = this.batches.find((b) => b.batchId === batchId);
    if (batch && this.markExpired) batch.status = 'EXPIRED';
    // 응답에 promoterIds 칸이 아예 없으면 undefined를 그대로 돌려준다(옛 payment·계약 위반 경계, RV-02).
    // 답 자체가 없는 시험은 빈 목록으로 둔다. 계획 §2.2의 필수 칸과 맞추는 경계 캐스팅일 뿐,
    // 런타임 값은 그대로 undefined라 fallback 없는 구현은 이 시험에서 던진다(RV-05).
    const promoterIds = ('promoterIds' in answer ? answer.promoterIds : []) as readonly string[];
    const reply: PlannedExpiryReply = {
      batchId,
      status: 'EXPIRED' as const,
      postponedPayoutDate: answer.postponedPayoutDate ?? input.postponedPayoutDate,
      promoterIds,
      firstExpiry: answer.firstExpiry ?? true,
    };
    // IR-01: 답에 firstExpiry 키를 두고 값을 비우면 '처음' 기본값(true)으로 덮지 않고 응답에서 칸 자체를 지운다(S1a 모양의 옛 payment).
    // 답에 키가 없는 기존 시험은 그대로 첫 만료(true)다
    if ('firstExpiry' in answer && answer.firstExpiry === undefined) Reflect.deleteProperty(reply, 'firstExpiry');
    return reply;
  }

  async listBatches(filter: { status?: readonly string[] | undefined } = {}) {
    return this.batches.filter((b) => !filter.status || filter.status.includes(b.status));
  }

  /** 실제 payment 묶음 상세·정산서 목록은 판매자 ID를 싣지 않는다(계획 §1.2). 가짜도 싣지 않는다. */
  async getBatchDetail(batchId: string) {
    return { batch: this.batches.find((b) => b.batchId === batchId)!, statements: [], payouts: [], holds: [], kycNotices: [] };
  }

  async listStatements() {
    return [];
  }

  async createBatch(): Promise<PayoutBatchView> {
    throw new Error('이 시험은 묶음을 만들지 않는다');
  }
  async approveBatch(): Promise<PayoutBatchView> {
    throw new Error('이 시험은 승인하지 않는다');
  }
  async executeBatch(): Promise<PayoutBatchView> {
    throw new Error('이 시험은 실행하지 않는다');
  }
  async releaseBatch() {
    throw new Error('이 시험은 묶음을 풀지 않는다');
  }
  async recordPortoneExecution(): Promise<PayoutBatchView> {
    throw new Error('이 시험은 수기 실행을 쓰지 않는다');
  }
  async collectGuarantee() {
    throw new Error('이 시험은 보증 충당을 쓰지 않는다');
  }
  async listCircuits() {
    return { items: [{ pg: 'TOSS' as const, state: 'closed' as const }] };
  }
  async listReceivables() {
    return [];
  }
}

type PlannedPayoutPaymentClient = Omit<PayoutPaymentClient, 'expireBatch'> & {
  expireBatch(batchId: string, input: { approvalId: string; postponedPayoutDate: string }): Promise<PlannedExpiryReply>;
};
// 컴파일 시간 확인: 포트가 계획 §2.2대로 넓어져도 런타임 undefined 경계를 가진 이 가짜가 그대로 대입된다(RV-05).
type FakePaymentsIsPlannedPort = FakePayments extends PlannedPayoutPaymentClient ? true : never;
const fakePaymentsIsPlannedPort: FakePaymentsIsPlannedPort = true;
void fakePaymentsIsPlannedPort;

class FlakyStore extends MemoryPayoutApprovalStore {
  failNextSave = false;
  saves = 0;
  override async save(record: PayoutApprovalRecord, audit?: Parameters<MemoryPayoutApprovalStore['save']>[1]): Promise<boolean> {
    this.saves += 1;
    if (this.failNextSave) {
      this.failNextSave = false;
      return false;
    }
    return super.save(record, audit);
  }
}

const reauth: ApprovalReauthVerifier = { verify: async () => ({ accountId: REQUESTER.accountId, factors: ['passkey'] }) };
const payments = new FakePayments();
const audit = new MemoryAuditChain();
const store = new FlakyStore(audit);
const app = new PayoutApprovals({ store, payments, reauth, clock });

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

const ports = (o: { failPromoterId?: string } = {}) => ({
  notifier: {
    async send(i: Notification) {
      const recipient = i['recipient'] as { promoterId?: unknown } | undefined;
      if (o.failPromoterId !== undefined && recipient?.promoterId === o.failPromoterId) throw new Error('알림 발송 실패');
      notifications.push(i);
    },
  },
  alerts: {
    async open(i: Record<string, unknown>) {
      alerts.push(i);
    },
  },
});

const promoterIdsOf = (rows: readonly Notification[]): unknown[] => rows.map((n) => (n['recipient'] as { promoterId?: unknown } | undefined)?.promoterId);
const dedupeKeysOf = (rows: readonly Notification[]): unknown[] => rows.map((n) => n['dedupeKey']);
const keyOf = (batchId: string, promoterId: string): string => `payout-postponed:${batchId}:${promoterId}`;

beforeEach(() => {
  notifications.length = 0;
  alerts.length = 0;
  store.rows.clear();
  store.failNextSave = false;
  store.saves = 0;
  audit.entries.length = 0;
  payments.batches = [];
  payments.answers.clear();
  payments.expireCalls.length = 0;
  payments.markExpired = true;
});

describe('F-06-3 S1b R-T29 ④-4 판매자별 지급 연기 알림', () => {
  test('F-06-3 S1b R-T29 ④-4 15시 만료는 묶음의 판매자 한 명에게 PAYOUT_POSTPONED를 한 번 보낸다', async () => {
    const b = batch();
    payments.batches.push(b);
    payments.answers.set(b.batchId, { promoterIds: ['promoter-1'], firstExpiry: true });
    const row = approval({ batchId: b.batchId });
    await store.insert(row);

    const out = await app.expireDue(DUE, ports());

    expect(out).toEqual({ expired: 1, failed: 0 });
    expect(notifications).toEqual([
      {
        approvalId: row.approvalId,
        event: 'PAYOUT_POSTPONED',
        recipient: { kind: 'PARTNER', promoterId: 'promoter-1' },
        payoutDate: '2026-12-02',
        dedupeKey: keyOf(b.batchId, 'promoter-1'),
      },
    ]);
  });

  test('F-06-3 S1b R-T29 ④-4 판매자가 둘 이상이면 각자 한 번, 정렬된 차례로 보낸다', async () => {
    const b = batch();
    payments.batches.push(b);
    payments.answers.set(b.batchId, { promoterIds: ['promoter-b', 'promoter-a'], firstExpiry: true });
    await store.insert(approval({ batchId: b.batchId }));

    const out = await app.expireDue(DUE, ports());

    expect(out).toEqual({ expired: 1, failed: 0 });
    expect(promoterIdsOf(notifications)).toEqual(['promoter-a', 'promoter-b']);
    expect(dedupeKeysOf(notifications)).toEqual([keyOf(b.batchId, 'promoter-a'), keyOf(b.batchId, 'promoter-b')]);
  });

  test('F-06-3 S1b R-T29 ④-4 같은 판매자 ID가 겹쳐도 한 번만 보낸다', async () => {
    const b = batch();
    payments.batches.push(b);
    payments.answers.set(b.batchId, { promoterIds: ['promoter-a', 'promoter-a', 'promoter-b'], firstExpiry: true });
    await store.insert(approval({ batchId: b.batchId }));

    const out = await app.expireDue(DUE, ports());

    expect(out).toEqual({ expired: 1, failed: 0 });
    expect(promoterIdsOf(notifications)).toEqual(['promoter-a', 'promoter-b']);
  });

  test('F-06-3 S1b R-T29 ④-4 판매자가 없으면 알림을 보내지 않고 만료·경보는 그대로다', async () => {
    const b = batch();
    payments.batches.push(b);
    payments.answers.set(b.batchId, { promoterIds: [], firstExpiry: true });
    const row = approval({ batchId: b.batchId });
    await store.insert(row);

    const out = await app.expireDue(DUE, ports());

    expect(out).toEqual({ expired: 1, failed: 0 });
    expect(notifications).toEqual([]);
    expect(alerts).toHaveLength(1);
    expect(audit.entries.filter((e) => e.recordType === 'PAYOUT_APPROVAL_EXPIRED' && e.recordId === row.approvalId)).toHaveLength(1);
  });

  test('F-06-3 S1b R-T29 ④-4 판매자 목록을 못 받아도 만료는 성공하고 알림만 0이다', async () => {
    const b = batch();
    payments.batches.push(b);
    // 새 응답 칸이 아예 없는 옛 payment를 흉내 낸다. 가짜는 이 undefined를 []로 바꾸지 않는다(RV-02).
    payments.answers.set(b.batchId, { promoterIds: undefined, firstExpiry: true });
    await store.insert(approval({ batchId: b.batchId }));

    const out = await app.expireDue(DUE, ports());

    expect(out).toEqual({ expired: 1, failed: 0 });
    expect(notifications).toEqual([]);
    expect(alerts).toHaveLength(1);
    expect(payments.expireCalls).toHaveLength(1);
  });

  test('F-06-3 S1b R-T29 ④-4 저장이 한 번 실패한 뒤 다시 도는 tick도 판매자마다 한 번만 보낸다', async () => {
    const b = batch({ status: 'PENDING_APPROVAL' });
    payments.batches.push(b);
    // payment는 첫 만료를 이미 했으므로 firstExpiry는 false지만 저장된 판매자 목록은 계속 준다
    payments.answers.set(b.batchId, { promoterIds: ['promoter-a', 'promoter-b'], firstExpiry: false });
    const row = approval({ batchId: b.batchId });
    await store.insert(row);
    store.failNextSave = true;

    const first = await app.expireDue(DUE, ports());
    expect(first).toEqual({ expired: 0, failed: 1 });
    expect(notifications).toEqual([]);
    expect((await store.find(row.approvalId))!.status).toBe('PENDING_APPROVAL');

    const second = await app.expireDue(DUE, ports());
    expect(second).toEqual({ expired: 1, failed: 0 });
    expect(promoterIdsOf(notifications)).toEqual(['promoter-a', 'promoter-b']);
    expect(payments.expireCalls).toHaveLength(2);
  });

  test('F-06-3 S1b R-T29 ④-4 같은 PREPARED 묶음이 두 바퀴에 보여도 알림을 다시 보내지 않는다', async () => {
    const b = batch({ status: 'PREPARED' });
    payments.batches.push(b);
    payments.answers.set(b.batchId, { promoterIds: ['promoter-a', 'promoter-b'], firstExpiry: true });
    // 두 파드가 같은 PREPARED 목록을 읽은 경합: 첫 tick이 만료를 커밋해도 둘째 tick의 목록에는 같은 묶음이 남아 있다
    payments.markExpired = false;

    const first = await app.expireDue(DUE, ports());
    expect(first).toEqual({ expired: 1, failed: 0 });
    expect(promoterIdsOf(notifications)).toEqual(['promoter-a', 'promoter-b']);

    // 이미 다른 파드가 만료한 묶음이 다시 보이는 경우: payment가 firstExpiry false를 준다
    payments.answers.set(b.batchId, { promoterIds: ['promoter-a', 'promoter-b'], firstExpiry: false });
    await app.expireDue(DUE, ports());
    expect(payments.expireCalls).toHaveLength(2);
    expect(promoterIdsOf(notifications)).toEqual(['promoter-a', 'promoter-b']);
  });

  test('F-06-3 S1b R-T29 ④-4 알림 날짜는 재계산 값이 아니라 응답의 첫 미룬 날짜다', async () => {
    const b = batch();
    payments.batches.push(b);
    // 호출 인자가 만드는 값은 2026-12-02지만 payment가 이미 만료된 묶음의 첫 답 2026-12-07을 돌려준다
    payments.answers.set(b.batchId, { promoterIds: ['promoter-a', 'promoter-b'], firstExpiry: true, postponedPayoutDate: '2026-12-07' });
    await store.insert(approval({ batchId: b.batchId }));

    const out = await app.expireDue(DUE, ports());

    expect(out).toEqual({ expired: 1, failed: 0 });
    expect(payments.expireCalls[0]?.input.postponedPayoutDate).toBe('2026-12-02');
    expect(notifications.map((n) => n['payoutDate'])).toEqual(['2026-12-07', '2026-12-07']);
  });

  test('F-06-3 S1b R-T29 ④-4 한 판매자 알림이 던져도 나머지 판매자에게 보낸다', async () => {
    const b = batch();
    payments.batches.push(b);
    payments.answers.set(b.batchId, { promoterIds: ['promoter-a', 'promoter-b'], firstExpiry: true });
    await store.insert(approval({ batchId: b.batchId }));

    const out = await app.expireDue(DUE, ports({ failPromoterId: 'promoter-a' }));

    expect(out).toEqual({ expired: 1, failed: 0 });
    expect(promoterIdsOf(notifications)).toEqual(['promoter-b']);
    expect(dedupeKeysOf(notifications)).toEqual([keyOf(b.batchId, 'promoter-b')]);
  });

  test('F-06-3 S1b IR-19 만료 감사는 묶음당 한 줄이고 판매자 수만큼 늘지 않는다', async () => {
    const b = batch();
    payments.batches.push(b);
    payments.answers.set(b.batchId, { promoterIds: ['promoter-a', 'promoter-b'], firstExpiry: true });
    const row = approval({ batchId: b.batchId });
    await store.insert(row);

    await app.expireDue(DUE, ports());

    const expiredAudits = audit.entries.filter((e) => e.recordType === 'PAYOUT_APPROVAL_EXPIRED' && e.recordId === row.approvalId);
    expect(expiredAudits).toHaveLength(1);
    expect(payments.expireCalls).toHaveLength(1);
    expect(alerts).toHaveLength(1);
  });

  test('F-06-3 S1b IR-19 dedupeKey는 payout-postponed:{batchId}:{promoterId}이고 재호출에도 같다', async () => {
    const run = async () => {
      const b = batch({ status: 'PREPARED' });
      const localStore = new MemoryPayoutApprovalStore();
      const localApp = new PayoutApprovals({ store: localStore, payments, reauth, clock });
      payments.batches.push(b);
      payments.answers.set(b.batchId, { promoterIds: ['promoter-b', 'promoter-a'], firstExpiry: true });
      const seen: Notification[] = [];
      await localApp.expireDue(DUE, {
        notifier: {
          async send(i: Notification) {
            seen.push(i);
          },
        },
        alerts: {
          async open() {},
        },
      });
      return { batchId: b.batchId, keys: dedupeKeysOf(seen) };
    };

    const first = await run();
    const second = await run();

    expect(first.keys).toEqual([keyOf(first.batchId, 'promoter-a'), keyOf(first.batchId, 'promoter-b')]);
    expect(new Set(first.keys).size).toBe(2);
    // 같은 묶음·판매자·차례면 다른 실행에서도 같은 열쇠다(후속 발송기의 중복 제거 계약)
    expect(second.keys).toEqual([keyOf(second.batchId, 'promoter-a'), keyOf(second.batchId, 'promoter-b')]);
    expect(first.keys.map((k) => String(k).replace(first.batchId, '{batchId}'))).toEqual(second.keys.map((k) => String(k).replace(second.batchId, '{batchId}')));
  });
});

/** 두 호출이 모두 들어와야 열리는 장벽(고정 대기 없음). 열리지 않으면 시험 제한 시간에 걸려 실패한다 */
const barrierOf = (parties: number) => {
  let arrived = 0;
  let open!: () => void;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return async (): Promise<number> => {
    const order = arrived;
    arrived += 1;
    if (arrived === parties) open();
    await opened;
    return order;
  };
};

/** 두 파드가 같은 PREPARED 목록을 읽은 뒤 함께 만료를 부르는 경합. payment의 원자 전이가 먼저 들어온 쪽에만 firstExpiry를 준다 */
class RacingPayments extends FakePayments {
  readonly arrive = barrierOf(2);
  override async expireBatch(batchId: string, input: { approvalId: string; postponedPayoutDate: string }): Promise<PlannedExpiryReply> {
    const order = await this.arrive();
    const reply = await super.expireBatch(batchId, input);
    return { ...reply, firstExpiry: order === 0 };
  }
}

describe('F-06-3 S1c R-T29 ④-3 PREPARED 동시 만료', () => {
  test('F-06-3 S1c R-T29 ④-3 같은 PREPARED 묶음을 두 파드가 함께 만료해도 판매자 알림과 운영 경보는 한 번이다', async () => {
    const racing = new RacingPayments();
    const b = batch({ status: 'PREPARED' });
    racing.batches.push(b);
    racing.answers.set(b.batchId, { promoterIds: ['promoter-b', 'promoter-a'] });
    const podA = new PayoutApprovals({ store: new MemoryPayoutApprovalStore(), payments: racing, reauth, clock });
    const podB = new PayoutApprovals({ store: new MemoryPayoutApprovalStore(), payments: racing, reauth, clock });

    const results = await Promise.all([podA.expireDue(DUE, ports()), podB.expireDue(DUE, ports())]);

    // 두 파드 모두 payment가 EXPIRED를 확인했으므로 실패로 세지 않는다. expired 셈은 정본이 정하지 않아 보지 않는다(계획 열린 질문 2)
    expect(results.map((r) => r.failed)).toEqual([0, 0]);
    expect(racing.expireCalls.map((c) => c.batchId)).toEqual([b.batchId, b.batchId]);
    // settlement §5.1: 판매자마다 PAYOUT_POSTPONED 한 번, 운영 경보 settlement_batch_unapproved 한 번
    expect(promoterIdsOf(notifications)).toEqual(['promoter-a', 'promoter-b']);
    expect(dedupeKeysOf(notifications)).toEqual([keyOf(b.batchId, 'promoter-a'), keyOf(b.batchId, 'promoter-b')]);
    expect(alerts).toEqual([{ approvalId: undefined, kind: 'settlement_batch_unapproved', dedupeKey: `payout-batch-unapproved:${b.batchId}`, batchId: b.batchId, pg: 'TOSS', payoutDate: '2026-12-01', postponedPayoutDate: '2026-12-02', recipient: { kind: 'ROLE', role: 'commander' } }]);
  });
});

describe('F-06-3 S1c IR-01 firstExpiry 칸이 없는 옛 payment 응답', () => {
  test('F-06-3 S1c IR-01 PREPARED 만료 응답에 firstExpiry·판매자 목록 칸이 없으면(S1a 모양) 만료로 세고 운영 경보를 한 번 연다', async () => {
    const b = batch({ status: 'PREPARED' });
    payments.batches.push(b);
    // 롤링 배포 중 N-1 payment: EXPIRED는 확인했지만 '처음' 표시도 판매자 목록도 싣지 않는다
    payments.answers.set(b.batchId, { promoterIds: undefined, firstExpiry: undefined });

    const out = await app.expireDue(DUE, ports());

    expect(payments.expireCalls).toHaveLength(1);
    expect(out).toEqual({ expired: 1, failed: 0 });
    // 판매자 목록이 없으니 알림은 0(fail-closed), '처음 여부 모름'은 경보를 막지 않는다(settlement §11 settlement_batch_unapproved '1건 이상이면 알린다')
    expect(notifications).toEqual([]);
    expect(alerts).toEqual([{ approvalId: undefined, kind: 'settlement_batch_unapproved', dedupeKey: `payout-batch-unapproved:${b.batchId}`, batchId: b.batchId, pg: 'TOSS', payoutDate: '2026-12-01', postponedPayoutDate: '2026-12-02', recipient: { kind: 'ROLE', role: 'commander' } }]);
  });

  test('F-06-3 S1c IR-01 PREPARED 만료 응답에 판매자 목록만 있고 firstExpiry 칸이 없으면 판매자 알림과 운영 경보를 한 번씩 낸다', async () => {
    const b = batch({ status: 'PREPARED' });
    payments.batches.push(b);
    payments.answers.set(b.batchId, { promoterIds: ['promoter-b', 'promoter-a'], firstExpiry: undefined });

    const out = await app.expireDue(DUE, ports());

    expect(out).toEqual({ expired: 1, failed: 0 });
    expect(promoterIdsOf(notifications)).toEqual(['promoter-a', 'promoter-b']);
    expect(dedupeKeysOf(notifications)).toEqual([keyOf(b.batchId, 'promoter-a'), keyOf(b.batchId, 'promoter-b')]);
    expect(alerts).toHaveLength(1);
  });

  test('F-06-3 S1c IR-01 PREPARED 만료 응답이 firstExpiry false를 명시하면 다른 파드가 먼저 만료한 것이라 알림·경보를 내지 않는다', async () => {
    const b = batch({ status: 'PREPARED' });
    payments.batches.push(b);
    payments.answers.set(b.batchId, { promoterIds: ['promoter-a', 'promoter-b'], firstExpiry: false });

    const out = await app.expireDue(DUE, ports());

    expect(payments.expireCalls).toHaveLength(1);
    expect(out.failed).toBe(0);
    expect(notifications).toEqual([]);
    expect(alerts).toEqual([]);
  });
});
