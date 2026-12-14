// F-06-3 IR-02(J-T44) 시험의 공용 무대(시험 담당, 2026-12-14). 단위·통합 시험이 함께 쓴다.
// 정본: docs/features/settlement.md §5.1 '15시 만료의 구현'·'만료 응답 유실', docs/data.md payout_expiry_attempt·§5, ADR-0452 '고침',
// docs/review/plans/F-06-3-ir02-impl.md §2.3·§4.1.
// 진짜: PayoutApprovals(업무 흐름), 저장소(메모리·Drizzle). 가짜: payment 경계(PayoutPaymentClient), 시계, 알림·경보 포트, 재인증.
// payment 가짜의 답은 실제 Settlements.expireBatch(services/payment-svc/src/modules/settlement/application/settlements.ts)의 규칙 그대로다:
// 첫 만료가 이긴 호출만 firstExpiry true, 이미 EXPIRED면 묶음 행에 남은 처음 날짜·판매자 목록, 만료할 수 없는 상태는 409, 없는 묶음은 404.
// 실제 payment와의 짝은 payout-expiry-lost-response.int.test.ts(E-01·E-02)와 payment-svc settlement-expiry-http.test.ts가 본다.
import { randomUUID } from 'node:crypto';
import { ProblemError } from '@peaket/platform';
import { expect } from 'vitest';
import type { PayoutApprovals, PayoutApprovalRecord, PayoutApprovalStore, PayoutBatchView, PayoutPaymentClient } from '../src/modules/payouts/index.js';

export const KST = (local: string): number => Date.parse(`${local}+09:00`);
/** 지급일 2026-12-01(화). 전 영업일(월) 15:00이 기한이고 다음 영업일은 12-02다 */
export const PAYOUT_DATE = '2026-12-01';
export const DUE = KST('2026-11-30T15:00:00');
export const POSTPONED = '2026-12-02';
export const CREATED = KST('2026-11-26T10:00:00');
/** 만료 작업 간격 5분 [가정](settlement §5.1) */
export const TICK = 5 * 60_000;
/** 실행 중인 승인을 멈춘 것으로 보는 시간 15분 [가정](settlement §5.1 '승인 행과 묶음이 어긋난 때') */
export const STALLED = 15 * 60_000;
/** 알림 보내기를 잡은 시간 2분 [가정](docs/data.md §5) */
export const CLAIM = 2 * 60_000;

export const REQUESTER = { accountId: randomUUID(), sessionId: 's-requester', role: 'operator' };
export const COMMANDER = { accountId: randomUUID(), sessionId: 's-commander', role: 'commander' };

// ---- 원장의 약속(계획 §2.3). 구현이 만들 포트의 이름·모양을 시험이 먼저 못 박는다. ----

export type AttemptFailure = 'NO_RESPONSE' | 'UNAVAILABLE' | 'REJECTED' | 'BAD_REPLY' | 'NOTIFY_FAILED' | 'ALERT_FAILED';

/** docs/data.md payout_expiry_attempt 한 행. 시각은 모두 앱 시계의 밀리초다(부르는 쪽이 nowMs로 준 값) */
export interface PlannedAttempt {
  readonly batchId: string;
  readonly approvalId: string | null;
  readonly pg: 'TOSS' | 'PORTONE';
  readonly payoutDate: string;
  readonly status: 'REQUESTED' | 'CONFIRMED' | 'REFUSED';
  readonly attempts: number;
  readonly requestedAtMs: number;
  readonly lastAttemptAtMs: number;
  readonly lastError: AttemptFailure | null;
  readonly confirmedAtMs: number | null;
  readonly postponedPayoutDate: string | null;
  readonly promoterIds: readonly string[] | null;
  readonly notifyRequired: boolean;
  readonly notifyClaimedUntilMs: number | null;
  readonly deliveredPromoterIds: readonly string[];
  readonly alertedAtMs: number | null;
  readonly notifiedAtMs: number | null;
}

export interface PlannedBacklog {
  readonly unconfirmed: { readonly count: number; readonly oldestAtMs: number | null };
  readonly undelivered: { readonly count: number; readonly oldestAtMs: number | null };
}

export interface PlannedLedger {
  open(i: { batchId: string; approvalId: string | null; pg: 'TOSS' | 'PORTONE'; payoutDate: string }, nowMs: number): Promise<PlannedAttempt>;
  unknown(batchId: string, failure: 'NO_RESPONSE' | 'UNAVAILABLE' | 'REJECTED' | 'BAD_REPLY', nowMs: number): Promise<void>;
  refuse(batchId: string, nowMs: number): Promise<void>;
  confirm(batchId: string, i: { postponedPayoutDate: string; promoterIds: readonly string[]; notifyRequired: boolean }, nowMs: number): Promise<void>;
  listOpen(limit: number): Promise<readonly PlannedAttempt[]>;
  claimDelivery(batchId: string, nowMs: number): Promise<PlannedAttempt | undefined>;
  recordDelivered(batchId: string, promoterId: string): Promise<void>;
  recordAlerted(batchId: string, nowMs: number): Promise<void>;
  recordDeliveryFailure(batchId: string, failure: 'NOTIFY_FAILED' | 'ALERT_FAILED'): Promise<void>;
  finishDelivery(batchId: string, nowMs: number): Promise<boolean>;
  backlog(): Promise<PlannedBacklog>;
  /** 알림을 맡은 확인 행 가운데 미룬 지급일이 오늘(KST, YYYY-MM-DD)과 같거나 뒤인 것. 다 보낸 행도 든다(F-06-3-notice 계획 §3.3) */
  listUnapproved(todayKst: string): Promise<readonly PlannedAttempt[]>;
}

/** 계획 §2.1·§2.3이 저장소에 더하는 공개 칸 셋 */
export interface PlannedStore extends PayoutApprovalStore {
  readonly expiry: PlannedLedger;
  /** 그 묶음의 REJECTED 승인이 ops에 있는가 */
  wasReleased(batchId: string): Promise<boolean>;
  /** 그 묶음의 모든 지급 승인. 없으면 빈 배열 */
  listByBatch(batchId: string): Promise<PayoutApprovalRecord[]>;
}

/** 저장소를 계획의 모양으로 본다. 타입은 이 한 줄이 짝을 맞추고, 구현 전 트리에서는 아래 단언이 '바탕 없음'을 드러낸다 */
export const plannedStore = (store: PayoutApprovalStore): PlannedStore => {
  const planned: PlannedStore = store;
  for (const name of ['wasReleased', 'listByBatch'] as const) expect(planned[name], `저장소에 ${name}이(가) 없다`).toBeTypeOf('function');
  return planned;
};

/** 저장소의 원장 칸(계획 §2.1 `readonly expiry`) */
export const ledgerOf = (store: PayoutApprovalStore): PlannedLedger => {
  const ledger = (store as PlannedStore).expiry;
  expect(ledger, '저장소에 만료 시도 원장(expiry)이 없다').toBeDefined();
  return ledger;
};

// ---- payment 경계 ----

interface PaymentBatch {
  view: PayoutBatchView;
  promoterIds: readonly string[];
  /** 첫 만료가 남기는 날짜를 요청 값과 다르게 둔다(ops가 다시 계산한 날짜를 쓰는 결함을 가린다) */
  firstDate: string | undefined;
  stored: { postponedPayoutDate: string; promoterIds: readonly string[] } | undefined;
}

export interface ExpireCall {
  batchId: string;
  input: { approvalId: string; postponedPayoutDate: string };
}

export const notExpellable = () => new ProblemError({ type: 'payout-batch-not-expellable', status: 409, title: '만료할 수 없는 지급 묶음입니다' });
export const notFound = () => new ProblemError({ type: 'not-found', status: 404, title: '지급 묶음을 찾을 수 없습니다' });
/** 공용 HTTP 클라이언트가 시간 한도에서 던지는 모양(AbortSignal.timeout) */
export const timedOut = () => new DOMException('The operation was aborted due to timeout', 'TimeoutError');

export class FakePayment implements PayoutPaymentClient {
  readonly batches = new Map<string, PaymentBatch>();
  readonly calls: ExpireCall[] = [];
  /** 이 묶음의 다음 호출들이 전이하기 전에 던질 오류(요청이 닿지 않음·5xx·4xx) */
  readonly failBefore = new Map<string, unknown[]>();
  /** 이 묶음의 다음 호출들이 전이를 저장한 뒤 던질 오류(응답 유실) */
  readonly failAfter = new Map<string, unknown[]>();
  /** 전이는 실제로 하고 이 값을 답으로 준다(모양이 틀린 200) */
  readonly badReplies = new Map<string, unknown[]>();
  readonly listFailures: unknown[] = [];
  /** 조건과 상관없이 목록에 섞여 오는 행(묵은 읽기나 필터가 듣지 않는 payment) */
  readonly leaked: PayoutBatchView[] = [];
  /** 목록을 읽는 순간의 갈고리(승인 갈래가 끝난 뒤, 답을 주기 전) */
  onList: (() => Promise<void>) | undefined;
  /** 호출 안에서 부르는 갈고리(호출 순간의 원장을 보거나 두 파드를 만나게 한다) */
  onExpire: ((batchId: string) => Promise<void>) | undefined;
  /** 만료를 저장한 뒤, 답을 주기 전의 갈고리(그 사이에 늦은 승인이 들어온다). onExpire는 저장하기 전이다 */
  onCommitted: ((batchId: string) => Promise<void>) | undefined;
  transitions = 0;
  /** executeBatch가 불린 묶음(돈이 나가는 호출) */
  readonly executed: string[] = [];

  add(o: { status?: 'PREPARED' | 'PENDING_APPROVAL'; pg?: 'TOSS' | 'PORTONE'; payoutDate?: string; promoterIds?: readonly string[]; firstDate?: string } = {}): PayoutBatchView {
    const view: PayoutBatchView = { batchId: randomUUID(), pg: o.pg ?? 'TOSS', pgStore: 'STANDARD', payoutDate: o.payoutDate ?? PAYOUT_DATE, totalAmount: 2_500_000_000, statementCount: 3, status: o.status ?? 'PREPARED' };
    this.batches.set(view.batchId, { view, promoterIds: o.promoterIds ?? ['promoter-a', 'promoter-b'], firstDate: o.firstDate, stored: undefined });
    return view;
  }

  statusOf(batchId: string): string | undefined {
    return this.batches.get(batchId)?.view.status;
  }

  callsOf(batchId: string): ExpireCall[] {
    return this.calls.filter((c) => c.batchId === batchId);
  }

  async expireBatch(batchId: string, input: { approvalId: string; postponedPayoutDate: string }): Promise<{ batchId: string; status: 'EXPIRED'; postponedPayoutDate: string; promoterIds: readonly string[]; firstExpiry: boolean }> {
    this.calls.push({ batchId, input: { ...input } });
    await this.onExpire?.(batchId);
    const before = this.failBefore.get(batchId)?.shift();
    if (before !== undefined) throw before;
    const batch = this.batches.get(batchId);
    if (!batch) throw notFound();
    let firstExpiry = false;
    if (batch.view.status !== 'EXPIRED') {
      if (batch.view.status !== 'PREPARED' && batch.view.status !== 'PENDING_APPROVAL') throw notExpellable();
      batch.view.status = 'EXPIRED';
      batch.stored = { postponedPayoutDate: batch.firstDate ?? input.postponedPayoutDate, promoterIds: [...new Set(batch.promoterIds)].sort() };
      this.transitions += 1;
      firstExpiry = true;
    }
    await this.onCommitted?.(batchId);
    const after = this.failAfter.get(batchId)?.shift();
    if (after !== undefined) throw after;
    const replies = this.badReplies.get(batchId);
    if (replies !== undefined && replies.length > 0) {
      // type-escape: 계약을 어긴 200을 흉내 낸다. 실제 어댑터도 res.json()을 검사 없이 이 타입으로 넘긴다(payment-http.ts #json) F-06-3 IR-02
      return replies.shift() as Awaited<ReturnType<FakePayment['expireBatch']>>;
    }
    return { batchId, status: 'EXPIRED', ...batch.stored!, firstExpiry };
  }

  /** 실제 payment: 상태로 거르고 지급일이 늦은 것부터, 요청한 수와 100 가운데 작은 만큼 준다(internal-settlement.controller.ts listBatches) */
  async listBatches(filter: { status?: readonly string[] | undefined; limit?: number | undefined } = {}): Promise<PayoutBatchView[]> {
    await this.onList?.();
    const failure = this.listFailures.shift();
    if (failure !== undefined) throw failure;
    const rows = [...this.batches.values()].map((b) => ({ ...b.view })).filter((b) => !filter.status || filter.status.includes(b.status));
    return [...this.leaked, ...rows.sort((a, b) => b.payoutDate.localeCompare(a.payoutDate)).slice(0, Math.min(filter.limit ?? 100, 100))];
  }

  /** 실제 payment: PENDING_APPROVAL·APPROVED만 행을 지우고 나머지는 409다 */
  async releaseBatch(batchId: string): Promise<void> {
    const status = this.statusOf(batchId);
    if (status === undefined) throw notFound();
    if (status !== 'PENDING_APPROVAL' && status !== 'APPROVED') throw new ProblemError({ type: 'payout-batch-not-releasable', status: 409, title: '승인 대기·승인된 지급 묶음만 풀 수 있습니다' });
    this.batches.delete(batchId);
  }

  async getBatchDetail(batchId: string) {
    return { batch: this.batches.get(batchId)!.view, statements: [], payouts: [], holds: [], kycNotices: [] };
  }
  async createBatch(): Promise<PayoutBatchView> {
    throw new Error('이 시험은 묶음을 만들지 않는다');
  }
  /** 실제 payment: 승인 대기만 승인하고 나머지(EXPIRED 포함)는 409다(settlements.ts approveBatch) */
  async approveBatch(batchId: string): Promise<PayoutBatchView> {
    return this.#advance(batchId, 'PENDING_APPROVAL', 'APPROVED');
  }
  /** 실제 payment: 승인된 묶음만 실행하고 나머지는 409다(settlements.ts executeBatch) */
  async executeBatch(batchId: string): Promise<PayoutBatchView> {
    this.executed.push(batchId);
    return this.#advance(batchId, 'APPROVED', 'SUBMITTED');
  }
  #advance(batchId: string, from: string, to: string): PayoutBatchView {
    const batch = this.batches.get(batchId);
    if (!batch) throw notFound();
    if (batch.view.status !== from) throw new ProblemError({ type: 'payout-batch-not-approved', status: 409, title: '지급 묶음의 상태가 맞지 않습니다' });
    batch.view.status = to;
    return { ...batch.view };
  }
  async recordPortoneExecution(): Promise<PayoutBatchView> {
    throw new Error('이 시험은 수기 실행을 쓰지 않는다');
  }
  async collectGuarantee(): Promise<unknown> {
    throw new Error('이 시험은 보증 충당을 쓰지 않는다');
  }
  async listStatements(): Promise<unknown[]> {
    return [];
  }
  async listReceivables(): Promise<unknown[]> {
    return [];
  }
  async listCircuits() {
    return { items: [{ pg: 'TOSS' as const, state: 'closed' as const }] };
  }
}

// ---- 알림·경보 포트 ----

type ExpiryPorts = Parameters<PayoutApprovals['expireDue']>[1];
export type Notice = Parameters<NonNullable<ExpiryPorts['notifier']>['send']>[0];
export type Alert = Parameters<NonNullable<ExpiryPorts['alerts']>['open']>[0];

/** 받은 것만 남기는 발송기. 던진 시도는 sent·opened에 남지 않는다 */
export class Outbound {
  readonly sent: Notice[] = [];
  readonly opened: Alert[] = [];
  /** 이 판매자의 다음 발송 몇 번을 실패시킬지 */
  readonly failSend = new Map<string, number>();
  failOpen = 0;

  ports(hold?: () => Promise<void>): { notifier: NonNullable<ExpiryPorts['notifier']>; alerts: NonNullable<ExpiryPorts['alerts']> } {
    return {
      notifier: {
        send: async (i) => {
          const promoterId = i.recipient.kind === 'PARTNER' ? i.recipient.promoterId : '';
          const left = this.failSend.get(promoterId) ?? 0;
          if (left > 0) {
            this.failSend.set(promoterId, left - 1);
            throw new Error('알림 발송 실패(시험 주입)');
          }
          this.sent.push(i);
          await hold?.();
        },
      },
      alerts: {
        open: async (i) => {
          if (this.failOpen > 0) {
            this.failOpen -= 1;
            throw new Error('경보 열기 실패(시험 주입)');
          }
          this.opened.push(i);
          await hold?.();
        },
      },
    };
  }

  clear(): void {
    this.sent.length = 0;
    this.opened.length = 0;
  }
}

/** settlement §5.1: 판매자마다 한 번, 정렬된 차례, 중복 열쇠 payout-postponed:{묶음}:{판매자}. 승인 행이 없으면 approvalId는 묶음 ID다(지금 동작) */
export const noticesOf = (batchId: string, promoterIds: readonly string[], o: { payoutDate?: string; approvalId?: string } = {}): Notice[] =>
  promoterIds.map((promoterId) => ({
    approvalId: o.approvalId ?? batchId,
    event: 'PAYOUT_POSTPONED',
    recipient: { kind: 'PARTNER', promoterId },
    payoutDate: o.payoutDate ?? POSTPONED,
    dedupeKey: `payout-postponed:${batchId}:${promoterId}`,
  }));

/** 운영 경보 한 건. 중복 열쇠와 묶음 ID가 있어야 같은 지급일·결제사의 다른 묶음과 합쳐지지 않는다(F-06-3-notice, ADR-0468). 승인 행이 없으면 approvalId를 비운다(지금 동작). toEqual은 값이 undefined인 칸과 없는 칸을 같게 본다 */
export const alertOf = (batchId: string, o: { pg?: 'TOSS' | 'PORTONE'; approvalId?: string; postponedPayoutDate?: string } = {}): Alert => ({
  ...(o.approvalId === undefined ? {} : { approvalId: o.approvalId }),
  kind: 'settlement_batch_unapproved',
  dedupeKey: `payout-batch-unapproved:${batchId}`,
  batchId,
  pg: o.pg ?? 'TOSS',
  payoutDate: PAYOUT_DATE,
  postponedPayoutDate: o.postponedPayoutDate ?? POSTPONED,
  recipient: { kind: 'ROLE', role: 'commander' },
});

export const approvalRow = (over: Partial<PayoutApprovalRecord> = {}): PayoutApprovalRecord => ({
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
  createdAt: new Date(CREATED),
  updatedAt: new Date(CREATED),
  approvedAt: null,
  executedAt: null,
  version: 1,
  ...over,
});

/**
 * 두 파드의 보내기를 겹친다. 먼저 보낸 쪽은 ① 다른 쪽도 보내기 시작했거나 ② 어느 쪽이든 바퀴를 끝낼 때까지 멈춰 있다.
 * 잡기가 맞으면 ②로 풀리고, 잡기가 조건 없는 갱신이면 ①로 풀려 겹친 발송이 남는다(고정 대기 없음).
 */
export async function overlap<T>(a: (hold: () => Promise<void>) => Promise<T>, b: (hold: () => Promise<void>) => Promise<T>): Promise<[T, T]> {
  let release!: () => void;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const holding = new Set<string>();
  const run = (name: string, f: (hold: () => Promise<void>) => Promise<T>) =>
    f(async () => {
      holding.add(name);
      if (holding.size === 2) release();
      await released;
    }).finally(release);
  return Promise.all([run('a', a), run('b', b)]);
}

/** 모두 도착해야 열리는 장벽. 열리지 않으면 시험 제한 시간에 걸려 실패한다 */
export const barrierOf = (parties: number): (() => Promise<void>) => {
  let arrived = 0;
  let open!: () => void;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return async () => {
    arrived += 1;
    if (arrived === parties) open();
    await opened;
  };
};
