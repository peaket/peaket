// F-04-13 부정 예매 조치 HTTP 시험(동결 로컬, LCH-270·LCH-280, FX-T12·FX-T15·FX-T18·R-T33).
// 정본: docs/features/forensic-replay.md §6.7.4~§6.7.8, docs/features/transfer-refund.md §7.4,
// docs/features/notify.md §4.5, docs/api/openapi.yaml 태그 investigations·ops.
// [ASVS v5.0.0-2.1.2] 상태·기한·창·승인 조합, [ASVS v5.0.0-2.1.3] 업무 한도,
// [ASVS v5.0.0-14.2.2] 응답 캐시 금지, [ASVS v5.0.0-16.5.3] 실패 시 Done 아님.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createService, fakeClock } from '@peaket/platform';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { AdminAccountProblem } from '../src/modules/admin-accounts/index.js';
import { MemoryAdminDataAccessStore, MemoryAuditChain } from '../src/modules/audit/index.js';
import * as investigationsModule from '../src/modules/investigations/index.js';
import {
  Investigations,
  MemoryInvestigationStore,
  type FraudCaseRecord,
  type FraudCaseStatus,
  type FraudClusterMemberRecord,
  type FraudClusterRecord,
  type FraudLabels,
  type FraudSnapshotRecord,
  type InvestigationAccessLog,
  type TransferLocks,
} from '../src/modules/investigations/index.js';
import type { SaleScheduleSource } from '../src/modules/readiness/index.js';
import { WeekendHolidayCalendar, addBusinessDays } from '../src/modules/cases/index.js';
import { reauthKit, FakeAdminIdentity } from './admin-support.js';
import { FakeIdentity, quiet } from './support.js';

const HOUR = 3_600_000;
const DAY = 86_400_000;
const NOW = Date.parse('2026-11-25T00:00:00.000Z');
const SHOW = Date.parse('2026-12-02T10:00:00.000Z');
const SALE_ENDS = SHOW - 24 * HOUR;
const CANCEL = SHOW - 26 * HOUR;
const ENTRY = SHOW;

const id = (n: number) => `0194b220-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const iso = (ms: number) => new Date(ms).toISOString();
const A = (n: number) => id(0x1000 + n);
const H = (n: number) => id(0x1800 + n);
const T = (n: number) => id(0x2000 + n);

const EVENT = id(0x200);
const CLUSTER = id(0x300);

const schedule: SaleScheduleSource = {
  get: async (eventId: string) =>
    eventId === EVENT ? { opensAtMs: SHOW - 7 * DAY, saleEndsAtMs: SALE_ENDS, entryOpensAtMs: ENTRY, entryClosedAtMs: ENTRY + 3 * HOUR } : undefined,
};

type Req = { statusCode: number; payload: string; headers: Record<string, string | string[] | undefined> };
const json = (r: Req) => (r.payload === '' ? {} : (JSON.parse(r.payload) as Record<string, any>));
/** 오류 이름. 계약의 주소 꼴(ADR-0723)이 아니면 받은 글을 그대로 준다 */
const typeOf = (r: Req) => String(json(r).type ?? '').replace('https://peaket.example/problems/', '');

/** F-04-12 시험의 FakeLocks와 같은 판 규칙을 쓴다. 더 큰 판만 반영한다 */
class FakeLocks implements TransferLocks {
  readonly sets: any[] = [];
  readonly releases: any[] = [];
  failNextRelease = false;
  async set(i: any) {
    this.sets.push(i);
    return { lockedTicketCount: 2, withdrawnOfferCount: 0, holders: [] };
  }
  async release(i: any) {
    if (this.failNextRelease) {
      this.failNextRelease = false;
      throw new Error('ticket-svc SetTransferLock 해제 실패');
    }
    this.releases.push(i);
  }
}

class FakeLabels implements FraudLabels {
  readonly calls: any[] = [];
  async apply(i: any) {
    this.calls.push(i);
  }
}

class FakeAccess implements InvestigationAccessLog {
  readonly records: any[] = [];
  async record(i: any) {
    this.records.push(i);
  }
}

class FakeAdmin extends FakeAdminIdentity {
  readonly revoked = new Map<string, Array<{ kind: string; revokedAtMs: number }>>();
  readonly counts = new Map<string, number>();
  failOnCall: { method: 'designations' | 'recentlyRevoked'; at: number } | undefined;
  async recentlyRevoked(adminAccountId: string) {
    this.#count('recentlyRevoked');
    return this.revoked.get(adminAccountId) ?? [];
  }
  override async designations(adminAccountId: string) {
    this.#count('designations');
    return super.designations(adminAccountId);
  }
  #count(method: 'designations' | 'recentlyRevoked'): void {
    const n = (this.counts.get(method) ?? 0) + 1;
    this.counts.set(method, n);
    if (this.failOnCall?.method === method && n === this.failOnCall.at) {
      throw new AdminAccountProblem('admin-account-unavailable', { detail: 'identity down' });
    }
  }
}

const audit = new MemoryAuditChain();
const store = new MemoryInvestigationStore((r) => audit.append(r));
const locks = new FakeLocks();
const labels = new FakeLabels();
const access = new FakeAccess();
const admin = new FakeAdmin();
const identity = new FakeIdentity();
const clock = fakeClock({ now: NOW });
const kit = reauthKit(() => clock.now());

const tickets = new Map<string, any>();
const ticketCalls: any[] = [];
const ticketDirectory = {
  async listForAction(i: { eventId: string; payerAccountIds: readonly string[] }) {
    ticketCalls.push(i);
    return [...tickets.values()].filter((t) => t.eventId === i.eventId && i.payerAccountIds.includes(t.payerAccountId));
  },
};

const cancelCalls: any[] = [];
const cancels = new Map<string, any[]>();
const cancellationClient = {
  nextEmptyResults: false,
  nextThrow: false,
  nextOmitLast: false,
  async cancel(i: any) {
    cancelCalls.push(i);
    if (this.nextThrow) {
      this.nextThrow = false;
      throw new Error('purchase-svc CancelFraudTickets 실패');
    }
    const key = i.approvalId;
    // 진짜 purchase-svc처럼 같은 승인 ID에 다른 대상이 오면 받지 않는다(fraud_cancellation.proto ALREADY_EXISTS)
    const targetsOf = (c: any) => c.targets.map((t: any) => `${t.ticketId}:${t.expectedHolderAccountId}`).sort().join();
    const firstCall = cancelCalls.find((c) => c.approvalId === key);
    if (targetsOf(firstCall) !== targetsOf(i)) throw new Error('ALREADY_EXISTS: 같은 승인 ID에 다른 대상이 왔다');
    // 시험이 cancels에 심은 첫 결과는 그대로 돌려준다. 같은 승인 ID의 재시도에서만 FAILED를 ACCEPTED로 바꾼다.
    const attempt = cancelCalls.filter((c) => c.approvalId === key).length;
    if (cancels.has(key)) {
      const previous = cancels.get(key)!;
      if (attempt === 1) {
        if (this.nextEmptyResults) {
          this.nextEmptyResults = false;
          return [];
        }
        if (this.nextOmitLast) {
          this.nextOmitLast = false;
          return previous.slice(0, -1);
        }
        return previous;
      }
      const out = previous.map((p: any) =>
        p.outcome === 'FAILED' ? { ...p, outcome: 'ACCEPTED', cancellationId: randomUUID(), refundAmount: 100_000 } : p,
      );
      cancels.set(key, out);
      return out;
    }
    const out = i.targets.map((t: any) => ({
      ticketId: t.ticketId,
      outcome: t.ticketId === T(0x99) ? 'SKIPPED_HOLDER_CHANGED' : 'ACCEPTED',
      cancellationId: randomUUID(),
      refundAmount: 100_000,
    }));
    cancels.set(key, out);
    if (this.nextEmptyResults) {
      this.nextEmptyResults = false;
      return [];
    }
    if (this.nextOmitLast) {
      this.nextOmitLast = false;
      return out.slice(0, -1);
    }
    return out;
  },
};

const restrictionCalls: any[] = [];
const restrictionState = new Map<string, any>();
const restrictionClient = {
  failNextQueue: false,
  failNextPurchase: false,
  failNextIdentity: false,
  identity: {
    async restrict(i: any) {
      restrictionCalls.push({ op: 'identity.RESTRICTED', accountId: i.accountId, version: i.version });
      if (restrictionClient.failNextIdentity) {
        restrictionClient.failNextIdentity = false;
        throw new Error('identity SetRestrictedCiHold 실패');
      }
      restrictionState.set(i.accountId, { ...i, state: 'ACTIVE' });
    },
    async lift(i: any) {
      restrictionCalls.push({ op: 'identity.RELEASED', accountId: i.accountId, version: i.version });
      restrictionState.delete(i.accountId);
    },
  },
  queue: {
    async set(i: any) {
      restrictionCalls.push({ op: 'queue', accountId: i.accountId, state: i.state, version: i.version, restrictionId: i.restrictionId });
      if (restrictionClient.failNextQueue) {
        restrictionClient.failNextQueue = false;
        throw new Error('queue-svc SetBookingRestriction 실패');
      }
    },
  },
  purchase: {
    async set(i: any) {
      restrictionCalls.push({ op: 'purchase', accountId: i.accountId, state: i.state, version: i.version, restrictionId: i.restrictionId });
      if (restrictionClient.failNextPurchase) {
        restrictionClient.failNextPurchase = false;
        throw new Error('purchase-svc SetBookingRestriction 실패');
      }
    },
  },
  async activeForCase(caseId: string) {
    return [...restrictionState.values()].filter((r) => r.caseId === caseId);
  },
};

/** 만료 경보로 연 것 */
const expiredAlerts: { eventId: string; approvalId: string; action: string }[] = [];
const noticeCalls: any[] = [];
const caseNotifier = {
  async actionNotice(i: any) {
    noticeCalls.push({ kind: 'actionNotice', ...i });
  },
  async holderResult(i: any) {
    noticeCalls.push({ kind: 'holderResult', ...i });
  },
  async objectionDecided(i: any) {
    noticeCalls.push({ kind: 'objectionDecided', ...i });
  },
  async restrictionLifted(i: any) {
    noticeCalls.push({ kind: 'restrictionLifted', ...i });
  },
  async transferLockReleased(i: any) {
    noticeCalls.push({ kind: 'transferLockReleased', ...i });
  },
  async deadlineNotice(i: any) {
    noticeCalls.push({ kind: 'deadlineNotice', ...i });
  },
};

const appealCopies: any[] = [];
const copies = {
  async set(i: any) {
    appealCopies.push(i);
  },
};

const priorityCalls: any[] = [];
let objectionResultNext: 'SAME_SEAT' | 'SAME_TIER' | 'NO_SEAT' | 'ENTRY_STARTED' = 'SAME_SEAT';
const objections = {
  async run(i: any) {
    priorityCalls.push(i);
    if (i.decision !== 'ACCEPTED') return { decision: i.decision, grants: [] };
    const result = objectionResultNext;
    return {
      decision: i.decision,
      grants: result === 'NO_SEAT' || result === 'ENTRY_STARTED'
        ? [{ result }]
        : [{ result, grantId: randomUUID(), seatId: randomUUID(), price: 100_000, expiresAt: iso(clock.now() + 48 * HOUR), version: 1 }],
    };
  },
};

let eligibleApproverIds: string[] = [];
const investigationDeps: any = {
  store,
  schedule,
  locks,
  notifier: caseNotifier,
  fraudApproverDirectory: { listEligible: async () => eligibleApproverIds },
  labels,
  alerts: { raise: async () => undefined, approvalExpired: async (i: (typeof expiredAlerts)[number]) => void expiredAlerts.push(i) },
  access,
  events: { emit: () => undefined },
  verifier: { verify: async () => ({ ok: true, mismatchedTables: [] }) },
  now: () => clock.now(),
  fraudTickets: ticketDirectory,
  fraudCancellations: cancellationClient,
  fraudRestrictions: restrictionClient,
  fraudNotifier: caseNotifier,
  fraudCopies: copies,
  fraudPriority: objections,
  fraudApproverIdentity: admin,
  reauth: kit.verifier,
  calendar: new WeekendHolidayCalendar(),
};

let svc: Awaited<ReturnType<typeof createService>>;
let seq = 0;
const newId = () => `0194b220-1000-7000-8000-${String(++seq).padStart(12, '0')}`;

const memberOf = (accountId: string, o: Record<string, any> = {}): FraudClusterMemberRecord =>
  ({
    accountId,
    ticketCount: 1,
    signals: ['LINK_GRAPH'],
    addedBy: 'SYSTEM',
    removedAtMs: null,
    appealResult: 'NOT_REQUESTED',
    appealDueAtMs: null,
    lockExpiresAtMs: null,
    objectionResult: 'NONE',
    ...o,
  }) as any;

/** 소명 요청이 전달된 기록(ADR-0558). 받은 사람은 요청 때 함께 알린 것까지 남긴다 */
const noticed = (accountIds: string[], holders: { accountId: string; ticketIds: string[] }[] = []) => [
  { seq: 1, kind: 'CREATED', actorId: id(0x900), note: null, detail: null, occurredAtMs: NOW - 5 * DAY },
  { seq: 2, kind: 'APPEAL_REQUESTED', actorId: id(0x900), note: null, detail: { accountIds, dueAt: new Date(NOW - HOUR).toISOString(), notifiedHolders: holders }, occurredAtMs: NOW - 4 * DAY },
  ...[...accountIds, ...holders.map((h) => h.accountId)].map((accountId, i) => ({ seq: 3 + i, kind: 'APPEAL_NOTICE_DELIVERED', actorId: null, note: null, detail: { accountId, deliveredAt: new Date(NOW - 4 * DAY).toISOString() }, occurredAtMs: NOW - 4 * DAY })),
];

const caseOf = (o: Record<string, any> = {}): FraudCaseRecord =>
  ({
    caseId: newId(),
    eventId: EVENT,
    clusterId: newId(),
    status: 'INVESTIGATING' as FraudCaseStatus,
    reasonCategory: 'MACRO_BOT',
    assigneeId: id(0x900),
    cancelDeadlineAtMs: CANCEL,
    appealDueAtMs: null,
    approvalId: null,
    investigatorOpinion: null,
    outcomeLabel: null,
    version: 1,
    createdAtMs: NOW - DAY,
    closedAtMs: null,
    members: [memberOf(A(1))],
    events: [{ seq: 1, kind: 'CREATED', actorId: id(0x900), note: null, detail: null, occurredAtMs: NOW - DAY }],
    ...o,
  }) as any;

const snapshotOf = (eventId: string): FraudSnapshotRecord => ({
  eventId,
  version: 1,
  frozenAtMs: NOW - DAY,
  invHash: 'a'.repeat(64),
  prevHash: null,
  tableHashes: { inv_request: '1'.repeat(64), inv_step: '2'.repeat(64), inv_behavior: '3'.repeat(64), inv_link: '4'.repeat(64) },
  rowCounts: { inv_request: 1, inv_step: 1, inv_behavior: 1, inv_link: 1 },
  rangeFromMs: null,
  late: false,
  verifyStatus: null,
  verifiedAtMs: null,
});

const seedCase = async (o: Record<string, any> = {}) => {
  const c = caseOf(o);
  await store.putCase(c);
  return c;
};

const seedTicket = (o: { ticketId: string; payerAccountId: string; holderAccountId?: string; status?: string; entryRecorded?: boolean }) => {
  tickets.set(o.ticketId, {
    eventId: EVENT,
    ticketId: o.ticketId,
    payerAccountId: o.payerAccountId,
    holderAccountId: o.holderAccountId ?? o.payerAccountId,
    status: o.status ?? 'ISSUED',
    entryRecorded: o.entryRecorded ?? false,
  });
};

beforeAll(async () => {
  await store.putClusters(EVENT, 1, [{ clusterId: CLUSTER, eventId: EVENT, generation: 1, scoreBand: 'HIGH', accountCount: 1, purchaseCount: 9, limitPerPerson: 4, sharedAttributes: ['PAYMENT_METHOD'], signals: ['LINK_GRAPH'], snapshotVersion: 1, createdAtMs: NOW - DAY, members: [memberOf(A(1))] } as FraudClusterRecord], 'v1');
  await store.putSnapshot(snapshotOf(EVENT));
  svc = await createService({
    name: 'ops-svc-fraud-action',
    module: AppModule.register({
      memory: true,
      auditChain: audit,
      adminAccounts: { identity: admin, reauth: kit.verifier },
      approvals: { reauth: kit.verifier, admin: { identity: admin, reauth: kit.verifier } } as any,
      investigations: investigationDeps,
    }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: quiet(),
    adminAuthz: identity,
  });
});

afterAll(async () => {
  await svc?.close();
});

const send = (
  method: 'GET' | 'POST' | 'PATCH',
  url: string,
  headers: Record<string, string>,
  o: { body?: unknown; idem?: string | null; ifMatch?: string; reauth?: string } = {},
): Promise<Req> =>
  svc.http.inject({
    method,
    url,
    headers: {
      ...headers,
      ...(method === 'GET' ? {} : { 'content-type': 'application/json' }),
      ...(o.idem === undefined ? {} : o.idem === null ? {} : { 'idempotency-key': o.idem }),
      ...(o.ifMatch ? { 'if-match': o.ifMatch } : {}),
      ...(o.reauth ? { 'x-reauth-token': o.reauth } : {}),
    },
    ...(o.body === undefined ? {} : { payload: JSON.stringify(o.body) }),
  }) as unknown as Promise<Req>;

const investigator = (role: 'commander' | 'cs_lead' = 'cs_lead', designations: string[] = ['FRAUD_INVESTIGATOR']) => {
  const who = identity.ops(role);
  admin.seed({ adminAccountId: who['x-user-id']!, role, designations: designations as any });
  return who;
};

const commander = (designations: string[] = []) => {
  const who = identity.ops('commander');
  admin.seed({ adminAccountId: who['x-user-id']!, role: 'commander', designations: designations as any });
  return who;
};

const actionRequest = (caseId: string, who: Record<string, string>, body: Record<string, any>, idem = randomUUID()) =>
  send('POST', `/v1/ops/fraud-cases/${caseId}/action-requests`, who, { idem, body });

const clearance = (caseId: string, who: Record<string, string>, body: Record<string, any>, ifMatch = '"1"', idem = randomUUID()) =>
  send('POST', `/v1/ops/fraud-cases/${caseId}/clearance`, who, { idem, ifMatch, body });

const getCase = (caseId: string, who: Record<string, string>) => send('GET', `/v1/ops/fraud-cases/${caseId}`, who);

const getApproval = (approvalId: string, who: Record<string, string>) => send('GET', `/v1/ops/approval-requests/${approvalId}`, who);

const listApprovals = (who: Record<string, string>, query = '') => send('GET', `/v1/ops/approval-requests${query}`, who);

const approve = (approvalId: string, who: Record<string, string>, body: Record<string, any> | undefined, token = kit.token({ accountId: who['x-user-id']!, sessionId: who['x-session-id']!, act: 'APPROVAL' })) =>
  send('POST', `/v1/ops/approval-requests/${approvalId}/approvals`, who, { body, reauth: token });

const reject = (approvalId: string, who: Record<string, string>, reason = '근거 부족') =>
  send('POST', `/v1/ops/approval-requests/${approvalId}/rejections`, who, { body: { reason } });

const withdraw = (approvalId: string, who: Record<string, string>, reason = '다시 요청') =>
  send('POST', `/v1/ops/approval-requests/${approvalId}/withdrawals`, who, { body: { reason } });

const FraudActionsClass = (investigationsModule as unknown as { FraudActions?: new (...args: any[]) => any }).FraudActions;
// 시험이 앞당긴 시계를 시험마다 되돌린다. 중간에 실패해도 뒤 시험이 앞당겨진 시계로 돌지 않는다(F-04-13 TR-19)
beforeEach(() => clock.advance(NOW - clock.now()));

const tick = (method: 'expireDue' | 'notifyDeadlines' | 'closeDueCases') =>
  (svc.app.get(FraudActionsClass as any) as unknown as Record<string, (nowMs: number) => Promise<number>>)[method](clock.now());

const money = (n: number) => n * 100_000;

describe('F-04-13 FRAUD_ACTION 조치·승인', () => {
  test('FX-T12 ㊷ C2 정상 종료는 INVESTIGATING에서만 되고 사유·HUMAN·NONE을 받는다', async () => {
    const who = investigator();
    const c = await seedCase({ members: [memberOf(A(1), { lockExpiresAtMs: NOW + DAY, appealResult: 'REJECTED' })] });
    const missing = await send('POST', `/v1/ops/fraud-cases/${c.caseId}/clearance`, who, { idem: randomUUID(), body: { reason: '근거 없음', outcomeLabel: 'HUMAN' } });
    expect(missing.statusCode).toBe(428);
    const noIdem = await send('POST', `/v1/ops/fraud-cases/${c.caseId}/clearance`, who, { ifMatch: '"1"', body: { reason: '근거 없음', outcomeLabel: 'HUMAN' } });
    expect(noIdem.statusCode).toBe(400);
    const badLabel = await clearance(c.caseId, who, { reason: '근거 없음', outcomeLabel: 'BOT' });
    expect(badLabel.statusCode).toBe(400);
    const emptyReason = await clearance(c.caseId, who, { reason: '', outcomeLabel: 'NONE' });
    expect(emptyReason.statusCode).toBe(400);
    const stale = await clearance(c.caseId, who, { reason: '근거 없음', outcomeLabel: 'HUMAN' }, '"9"');
    expect(stale.statusCode).toBe(412);
    const ok = await clearance(c.caseId, who, { reason: '근거 없음', outcomeLabel: 'HUMAN' });
    expect(ok.statusCode, ok.payload).toBe(200);
    expect(ok.headers['cache-control']).toBe('no-store');
    expect(ok.headers.etag).toBe(`"${json(ok).version}"`);
    expect(json(ok).status).toBe('CLEARED');
    expect(json(ok).outcomeLabel).toBe('HUMAN');
    expect(json(ok).closedAt).toBeTruthy();
    expect(locks.releases.some((r) => r.accountIds.includes(A(1)))).toBe(true);
    expect(labels.calls.some((l) => l.label === 'HUMAN' && l.accountIds.includes(A(1)))).toBe(true);
    const again = await clearance(c.caseId, who, { reason: '또', outcomeLabel: 'NONE' }, `"${json(ok).version}"`);
    expect(again.statusCode).toBe(409);
    expect(typeOf(again)).toBe('fraud-case-state');
  });

  test('FX-T12 ㊸ C2 정상 종료는 잠금을 모두 풀고 HUMAN 라벨과 closed_at을 남긴다', async () => {
    const who = investigator();
    const c = await seedCase({ members: [memberOf(A(2), { lockExpiresAtMs: NOW + DAY }), memberOf(A(3), { lockExpiresAtMs: NOW + DAY, removedAtMs: NOW })] });
    const r = await clearance(c.caseId, who, { reason: '근거 없음', outcomeLabel: 'NONE' });
    expect(r.statusCode, r.payload).toBe(200);
    expect(json(r).status).toBe('CLEARED');
    expect(locks.releases.at(-1).accountIds).toEqual([A(2)]);
    expect(labels.calls.filter((l) => l.accountIds.includes(A(2)) && l.label === 'HUMAN')).toHaveLength(0);
    const replayCase = await seedCase({ members: [memberOf(A(4), { lockExpiresAtMs: NOW + DAY })] });
    const key = randomUUID();
    const first = await clearance(replayCase.caseId, who, { reason: '근거 없음', outcomeLabel: 'NONE' }, '"1"', key);
    expect(first.statusCode, first.payload).toBe(200);
    const replay = await clearance(replayCase.caseId, who, { reason: '근거 없음', outcomeLabel: 'NONE' }, '"1"', key);
    expect(replay.statusCode, replay.payload).toBe(200);
    expect(json(replay).version).toBe(json(first).version);
    expect(json(replay).events.filter((e: any) => e.kind === 'CLEARED')).toHaveLength(1);
  });

  test('FX-T12 ㊹ C5 조치 요청은 소명 기한이 지나고 불인정·기한 경과 계정만 받는다', async () => {
    const who = investigator();
    const c = await seedCase({
      status: 'APPEAL_PENDING',
      appealDueAtMs: NOW - HOUR,
      events: noticed([A(11), A(12)]),
      members: [
        memberOf(A(10), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR, lockExpiresAtMs: NOW + DAY }),
        memberOf(A(11), { appealResult: 'EXPIRED', appealDueAtMs: NOW - HOUR, lockExpiresAtMs: NOW + DAY }),
        memberOf(A(12), { appealResult: 'PENDING', appealDueAtMs: NOW - HOUR, lockExpiresAtMs: NOW + DAY }),
        memberOf(A(13), { appealResult: 'SUBMITTED', appealDueAtMs: NOW - HOUR, lockExpiresAtMs: NOW + DAY }),
      ],
    });
    seedTicket({ ticketId: T(10), payerAccountId: A(10) });
    seedTicket({ ticketId: T(11), payerAccountId: A(11) });
    seedTicket({ ticketId: T(12), payerAccountId: A(12) });
    seedTicket({ ticketId: T(13), payerAccountId: A(13) });
    const ok = await actionRequest(c.caseId, who, { fraudAction: 'CANCEL_TICKETS', accountIds: [A(10), A(11), A(12)], reason: '봇' });
    expect(ok.statusCode, ok.payload).toBe(201);
    expect(json(ok).kind).toBe('FRAUD_ACTION');
    expect(json(ok).status).toBe('PENDING_APPROVAL');
    const after = await getCase(c.caseId, who);
    expect(json(after).status).toBe('DECISION_PENDING');
    expect(json(after).members.find((m: any) => m.accountId === A(12)).appealResult).toBe('EXPIRED');
    const submitted = await actionRequest(c.caseId, who, { fraudAction: 'RESTRICT', accountIds: [A(13)], reason: '봇' });
    expect(submitted.statusCode).toBe(409);
    const notRequested = await seedCase({
      status: 'APPEAL_PENDING',
      appealDueAtMs: NOW - HOUR,
      members: [memberOf(A(14), { appealResult: 'NOT_REQUESTED', appealDueAtMs: NOW - HOUR })],
    });
    const bad = await actionRequest(notRequested.caseId, who, { fraudAction: 'RESTRICT', accountIds: [A(14)], reason: '봇' });
    expect(bad.statusCode).toBe(409);
  });

  test('FX-T12 ㊺ C5 조치 요청은 열린 승인 업무가 있으면 409이고 취소 마감 뒤 CANCEL_TICKETS는 409다', async () => {
    const who = investigator();
    const c = await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: NOW - HOUR, members: [memberOf(A(15), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR })] });
    seedTicket({ ticketId: T(15), payerAccountId: A(15) });
    const first = await actionRequest(c.caseId, who, { fraudAction: 'RESTRICT', accountIds: [A(15)], reason: '봇' });
    expect(first.statusCode).toBe(201);
    const second = await actionRequest(c.caseId, who, { fraudAction: 'RESTRICT', accountIds: [A(15)], reason: '봇' });
    expect(second.statusCode).toBe(409);
    expect(typeOf(second)).toBe('approval-already-open');
    const late = await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: CANCEL - HOUR, members: [memberOf(A(16), { appealResult: 'REJECTED', appealDueAtMs: CANCEL - HOUR })] });
    clock.advance(CANCEL - clock.now());
    const past = await actionRequest(late.caseId, who, { fraudAction: 'CANCEL_TICKETS', accountIds: [A(16)], reason: '봇' });
    expect(past.statusCode).toBe(409);
    expect(typeOf(past)).toBe('cancel-deadline-passed');
    clock.advance(NOW - clock.now());
  });

  test('FX-T12 ㊻ C6 다시 조치 요청은 INVESTIGATING에서 소명 요청 이력이 있는 계정만 받는다', async () => {
    const who = investigator();
    const prior = randomUUID();
    const c = await seedCase({
      status: 'INVESTIGATING',
      approvalId: prior,
      members: [memberOf(A(20), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR })],
      events: [
        { seq: 1, kind: 'CREATED', actorId: id(0x900), note: null, detail: null, occurredAtMs: NOW - DAY },
        { seq: 2, kind: 'ACTION_CLOSED', actorId: id(0x900), note: null, detail: { approvalId: prior, reason: 'REJECTED' }, occurredAtMs: NOW - HOUR },
      ],
    });
    const ok = await actionRequest(c.caseId, who, { fraudAction: 'RESTRICT', accountIds: [A(20)], reason: '다시' });
    expect(ok.statusCode, ok.payload).toBe(201);
    const fresh = await seedCase({ status: 'INVESTIGATING', members: [memberOf(A(21), { appealResult: 'REJECTED' })] });
    const bad = await actionRequest(fresh.caseId, who, { fraudAction: 'RESTRICT', accountIds: [A(21)], reason: '다시' });
    expect(bad.statusCode).toBe(409);
  });

  test('FX-T12 ㊼ C9·C16 조치 요청은 ACTIONED에서 RESTRICT, OBJECTED에서 LIFT_RESTRICTION만 받는다', async () => {
    const who = investigator();
    const actioned = await seedCase({
      status: 'ACTIONED',
      members: [memberOf(A(30), { appealResult: 'REJECTED', actionNotifiedAtMs: NOW - 10 * DAY })],
    });
    const restrict = await actionRequest(actioned.caseId, who, { fraudAction: 'RESTRICT', accountIds: [A(30)], reason: '추가 제한', restrictionEndsAt: iso(NOW + 90 * DAY) });
    expect(restrict.statusCode, restrict.payload).toBe(201);
    const liftInActioned = await actionRequest(actioned.caseId, who, { fraudAction: 'LIFT_RESTRICTION', accountIds: [A(30)], reason: '풀기' });
    expect(liftInActioned.statusCode).toBe(409);

    const objected = await seedCase({
      status: 'OBJECTED',
      members: [memberOf(A(31), { appealResult: 'REJECTED', actionNotifiedAtMs: NOW - 10 * DAY, objectionResult: 'ACCEPTED', objectionReceivedAtMs: NOW - 2 * DAY, objectionDecidedAtMs: NOW - DAY })],
    });
    restrictionState.set(A(31), { caseId: objected.caseId, accountId: A(31), restrictionId: randomUUID(), untilMs: NOW + 30 * DAY, version: 1, state: 'ACTIVE' });
    const lift = await actionRequest(objected.caseId, who, { fraudAction: 'LIFT_RESTRICTION', accountIds: [A(31)], reason: '이의 인정' });
    expect(lift.statusCode, lift.payload).toBe(201);
    const after = await getCase(objected.caseId, who);
    expect(json(after).status).toBe('OBJECTED');
    const restrictInObjected = await actionRequest(objected.caseId, who, { fraudAction: 'RESTRICT', accountIds: [A(31)], reason: '제한' });
    expect(restrictInObjected.statusCode).toBe(409);
  });

  test('FX-T12 ㊽ C7 승인 Done은 ACTIONED·BOT 라벨·조치 알림·잔여 잠금 해제를 남긴다', async () => {
    const who = investigator();
    const approver = commander();
    const c = await seedCase({
      status: 'APPEAL_PENDING',
      appealDueAtMs: NOW - HOUR,
      events: noticed([A(41)], [{ accountId: H(40), ticketIds: [T(40)] }]),
      members: [
        memberOf(A(40), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR, lockExpiresAtMs: NOW + 10 * DAY }),
        memberOf(A(41), { appealResult: 'EXPIRED', appealDueAtMs: NOW - HOUR, lockExpiresAtMs: NOW + 10 * DAY }),
      ],
    });
    seedTicket({ ticketId: T(40), payerAccountId: A(40), holderAccountId: H(40) });
    seedTicket({ ticketId: T(41), payerAccountId: A(41) });
    const created = await actionRequest(c.caseId, who, { fraudAction: 'CANCEL_TICKETS', accountIds: [A(40), A(41)], ticketIds: [T(40), T(41)], reason: '봇' });
    expect(created.statusCode, created.payload).toBe(201);
    const approvalId = String(json(created).approvalId);
    const viewed = await getApproval(approvalId, approver);
    expect(viewed.statusCode, viewed.payload).toBe(200);
    const done = await approve(approvalId, approver, { reason: '근거를 확인했다' });
    expect(done.statusCode, done.payload).toBe(200);
    expect(json(done).status).toBe('DONE');
    const after = await getCase(c.caseId, who);
    expect(json(after).status).toBe('ACTIONED');
    const bot = labels.calls.find((l) => l.label === 'BOT' && l.accountIds.includes(A(40)) && l.accountIds.includes(A(41)));
    expect(bot).toMatchObject({ eventId: EVENT, caseId: c.caseId, source: 'FRAUD_ACTIONED' });
    expect(bot.version).toBeGreaterThanOrEqual(2);
    expect(noticeCalls.some((n) => n.kind === 'actionNotice' && n.accountId === A(40) && Array.isArray(n.ticketIds))).toBe(true);
    expect(noticeCalls.some((n) => n.kind === 'actionNotice' && n.accountId === A(41) && n.action === 'CANCEL_TICKETS')).toBe(true);
    expect(locks.releases.some((r) => r.accountIds.includes(A(40)) && r.accountIds.includes(A(41)) && r.releaseReason === 'ACTION_DONE')).toBe(true);
    // IR-04·05: 조치 결과 사본은 상태·취소 표·잠긴 표 목록을 싣고 HOLDER의 가진 표를 유지한다.
    const payerCopy = appealCopies.find((x) => x.caseId === c.caseId && x.accountId === A(40) && x.actionResult?.cancelledTicketIds?.includes(T(40)));
    expect(payerCopy).toMatchObject({ party: 'PAYER', lockActive: false, state: 'REJECTED', actionResult: { cancelledTicketIds: [T(40)] }, excludedTicketIds: [], priorityPurchases: [] });
    expect(payerCopy.lockedTicketIds).toEqual([T(40)]);
    expect(payerCopy.objectionDueAtMs).toBe(NOW + 30 * DAY);
    const holderCopy = appealCopies.find((x) => x.caseId === c.caseId && x.accountId === H(40) && x.party === 'HOLDER' && x.actionResult?.cancelledTicketIds?.includes(T(40)));
    expect(holderCopy).toMatchObject({ party: 'HOLDER', lockActive: false, heldTicketIds: [T(40)], priorityPurchases: [], actionResult: { cancelledTicketIds: [T(40)] } });
  });

  test('FX-T15 ⑬ 조치 실행이 끝나면 취소된 표 말고 남은 표의 잠금을 ACTION_DONE으로 푼다', async () => {
    const who = investigator();
    const approver = commander();
    const c = await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: NOW - HOUR, members: [memberOf(A(42), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR, lockExpiresAtMs: NOW + 10 * DAY })] });
    seedTicket({ ticketId: T(42), payerAccountId: A(42) });
    const created = await actionRequest(c.caseId, who, { fraudAction: 'CANCEL_TICKETS', accountIds: [A(42)], reason: '봇' });
    const approvalId = String(json(created).approvalId);
    await getApproval(approvalId, approver);
    await approve(approvalId, approver, { reason: '근거' });
    expect(locks.releases.some((r) => r.accountIds.includes(A(42)) && r.releaseReason === 'ACTION_DONE')).toBe(true);
  });

  test('FX-T12 ㊾ C8 반려·철회·만료는 Done 유무로 INVESTIGATING·ACTIONED를 가르고 대상 잠금을 푼다', async () => {
    const who = investigator();
    const approver = commander();
    const base = {
      status: 'APPEAL_PENDING',
      appealDueAtMs: NOW - HOUR,
      members: [memberOf(A(50), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR, lockExpiresAtMs: NOW + 10 * DAY })],
    };
    const rejectedCase = await seedCase(base);
    const r1 = await actionRequest(rejectedCase.caseId, who, { fraudAction: 'RESTRICT', accountIds: [A(50)], reason: '제한' });
    const rejected = await reject(String(json(r1).approvalId), approver);
    expect(rejected.statusCode, rejected.payload).toBe(200);
    expect(json(await getCase(rejectedCase.caseId, who)).status).toBe('INVESTIGATING');
    expect(locks.releases.some((r) => r.accountIds.includes(A(50)) && r.releaseReason === 'ACTION_CLOSED')).toBe(true);

    const withdrawnCase = await seedCase(base);
    const r2 = await actionRequest(withdrawnCase.caseId, who, { fraudAction: 'RESTRICT', accountIds: [A(50)], reason: '제한' });
    const before = locks.releases.length;
    const withdrawn = await withdraw(String(json(r2).approvalId), who);
    expect(withdrawn.statusCode, withdrawn.payload).toBe(200);
    expect(json(await getCase(withdrawnCase.caseId, who)).status).toBe('INVESTIGATING');
    expect(locks.releases.length).toBe(before);

    const expiredCase = await seedCase(base);
    const r3 = await actionRequest(expiredCase.caseId, who, { fraudAction: 'RESTRICT', accountIds: [A(50)], reason: '제한', restrictionEndsAt: iso(NOW + 30 * DAY) });
    clock.advance(8 * DAY);
    await tick('expireDue');
    expect(json(await getCase(expiredCase.caseId, who)).status).toBe('INVESTIGATING');
    expect(locks.releases.some((r) => r.accountIds.includes(A(50)) && r.releaseReason === 'ACTION_CLOSED')).toBe(true);
    clock.advance(NOW - clock.now());

    const doneCase = await seedCase(base);
    const r4 = await actionRequest(doneCase.caseId, who, { fraudAction: 'RESTRICT', accountIds: [A(50)], reason: '제한' });
    const a1 = String(json(r4).approvalId);
    await getApproval(a1, approver);
    await approve(a1, approver, { reason: '승인' });
    const r5 = await actionRequest(doneCase.caseId, who, { fraudAction: 'RESTRICT', accountIds: [A(50)], reason: '추가' });
    const rejectedAfterDone = await reject(String(json(r5).approvalId), approver);
    expect(rejectedAfterDone.statusCode).toBe(200);
    expect(json(await getCase(doneCase.caseId, who)).status).toBe('ACTIONED');
  });

  test('FX-T12 ㊾-2 승인이 닫힐 때 풀지 못한 양도 잠금은 정비가 한 번 다시 풀고, 그 사이 새로 잠갔으면 건드리지 않는다(F-04-13 IR-38)', async () => {
    const who = investigator();
    const c = await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: NOW - HOUR, members: [memberOf(A(70), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR, lockExpiresAtMs: NOW + 10 * DAY })] });
    const requested = await actionRequest(c.caseId, who, { fraudAction: 'RESTRICT', accountIds: [A(70)], reason: '제한' });
    locks.failNextRelease = true;
    expect((await reject(String(json(requested).approvalId), commander())).statusCode).toBe(200);
    const released = () => locks.releases.filter((r) => r.caseId === c.caseId).map((r) => [r.accountIds, r.releaseReason]);
    expect(released()).toEqual([]);

    await tick('expireDue');
    expect(released()).toEqual([[[A(70)], 'ACTION_CLOSED']]);
    await tick('expireDue');
    expect(released()).toHaveLength(1);
    const notes = (await store.getCase(c.caseId))!.events.filter((e) => e.kind === 'NOTE').map((e) => e.note);
    expect(notes).toEqual(['LOCK_RELEASE_FAILED', 'LOCK_RELEASE_RETRIED']);

    const locked = (await store.getCase(c.caseId))!;
    const seq = locked.events.at(-1)!.seq;
    const event = (kind: 'NOTE' | 'LOCK_APPLIED', i: number, note: string | null) => ({ seq: seq + i, kind, actorId: null, note, detail: {}, occurredAtMs: NOW });
    await store.updateCase({ ...locked, version: locked.version + 1 }, locked.version, [event('NOTE', 1, 'LOCK_RELEASE_FAILED'), event('LOCK_APPLIED', 2, null)], {});
    await tick('expireDue');
    expect(released()).toHaveLength(1);
  });

  test('FX-T12 ㊿ C10 이의 접수는 ACTIONED를 OBJECTED로 바꾸고 기한 경과·중복을 거절한다', async () => {
    const c = await seedCase({
      status: 'ACTIONED',
      members: [memberOf(A(60), { appealResult: 'REJECTED', actionNotifiedAtMs: NOW - 10 * DAY })],
    });
    const ok = await send('POST', `/internal/v1/fraud-cases/${c.caseId}/appeals`, {}, { body: { appealId: randomUUID(), accountId: A(60), party: 'PAYER', submittedAt: iso(NOW) } });
    expect(ok.statusCode, ok.payload).toBe(200);
    expect(json(await getCase(c.caseId, investigator())).status).toBe('OBJECTED');
    const duplicate = await send('POST', `/internal/v1/fraud-cases/${c.caseId}/appeals`, {}, { body: { appealId: randomUUID(), accountId: A(60), party: 'PAYER', submittedAt: iso(NOW) } });
    expect(duplicate.statusCode).toBe(409);

    const old = await seedCase({ status: 'ACTIONED', members: [memberOf(A(61), { appealResult: 'REJECTED', actionNotifiedAtMs: NOW - 31 * DAY })] });
    const late = await send('POST', `/internal/v1/fraud-cases/${old.caseId}/appeals`, {}, { body: { appealId: randomUUID(), accountId: A(61), party: 'PAYER', submittedAt: iso(NOW) } });
    expect(late.statusCode).toBe(200);
    expect(json(late).result).toBe('EXPIRED');
    expect(json(await getCase(old.caseId, investigator())).status).toBe('ACTIONED');
    expect(noticeCalls.some((n) => n.kind === 'objectionDecided' && n.accountId === A(61) && n.decision === 'REJECTED')).toBe(true);
  });

  test('FX-T12 51 C11 이의 인정은 LIFT_RESTRICTION을 만들고 되돌림 끝에 REVERSED·HUMAN이 된다', async () => {
    const who = investigator();
    const approver = commander();
    const c = await seedCase({
      status: 'OBJECTED',
      members: [memberOf(A(70), { appealResult: 'REJECTED', actionNotifiedAtMs: NOW - 10 * DAY, objectionResult: 'SUBMITTED', objectionReceivedAtMs: NOW - DAY })],
    });
    restrictionState.set(A(70), { caseId: c.caseId, accountId: A(70), restrictionId: randomUUID(), untilMs: NOW + 30 * DAY, version: 1, state: 'ACTIVE' });
    const patch = await send('PATCH', `/v1/ops/fraud-cases/${c.caseId}`, who, { ifMatch: '"1"', body: { objectionDecisions: [{ accountId: A(70), decision: 'ACCEPTED', reason: '정상 구매' }] } });
    expect(patch.statusCode, patch.payload).toBe(200);
    expect(json(patch).status).toBe('OBJECTED');
    const approvalId = String(json(patch).approvalId);
    expect(approvalId).not.toBe('null');
    await getApproval(approvalId, approver);
    const lifted = await approve(approvalId, approver, { reason: '이의 인정' });
    expect(lifted.statusCode, lifted.payload).toBe(200);
    const after = await getCase(c.caseId, who);
    expect(json(after).status).toBe('REVERSED');
    expect(json(after).outcomeLabel).toBe('HUMAN');
    expect(json(after).closedAt).toBeTruthy();
    const human = labels.calls.find((l) => l.source === 'FRAUD_APPEAL_ACCEPTED' && l.accountIds.includes(A(70)));
    expect(human).toBeTruthy();
    expect(human.version).toBeGreaterThanOrEqual(2);
    expect(noticeCalls.some((n) => n.kind === 'restrictionLifted' && n.accountId === A(70))).toBe(true);
  });

  test('FX-T12 52 C12 이의 기각이 남으면 ACTIONED로 돌아가고 이의 창이 지나면 닫힌다', async () => {
    const who = investigator();
    const c = await seedCase({
      status: 'OBJECTED',
      members: [
        memberOf(A(80), { appealResult: 'REJECTED', actionNotifiedAtMs: NOW - 10 * DAY, objectionResult: 'SUBMITTED', objectionReceivedAtMs: NOW - DAY }),
        memberOf(A(81), { appealResult: 'REJECTED', actionNotifiedAtMs: NOW - 10 * DAY, objectionResult: 'SUBMITTED', objectionReceivedAtMs: NOW - DAY }),
      ],
    });
    const patch = await send('PATCH', `/v1/ops/fraud-cases/${c.caseId}`, who, {
      ifMatch: '"1"',
      body: { objectionDecisions: [{ accountId: A(80), decision: 'ACCEPTED', reason: '정상' }, { accountId: A(81), decision: 'REJECTED', reason: '근거 있음' }] },
    });
    expect(patch.statusCode, patch.payload).toBe(200);
    expect(json(patch).status).toBe('ACTIONED');
    await tick('closeDueCases');
    expect(json(await getCase(c.caseId, who)).closedAt).toBeNull();
    clock.advance(20 * DAY);
    await tick('closeDueCases');
    expect(json(await getCase(c.caseId, who)).closedAt).toBeTruthy();
    clock.advance(NOW - clock.now());
  });

  test('FX-T12 52 C12 이의 판단과 함께 보낸 메모·조사 의견도 같은 저장에 남는다', async () => {
    const who = investigator();
    const c = await seedCase({ status: 'OBJECTED', members: [memberOf(A(85), { appealResult: 'REJECTED', actionNotifiedAtMs: NOW - 10 * DAY, objectionResult: 'SUBMITTED', objectionReceivedAtMs: NOW - DAY })] });
    const patch = await send('PATCH', `/v1/ops/fraud-cases/${c.caseId}`, who, { ifMatch: '"1"', body: { note: '통화로 확인', investigatorOpinion: '근거가 그대로다', objectionDecisions: [{ accountId: A(85), decision: 'REJECTED', reason: '통화로 확인' }] } });
    expect(patch.statusCode, patch.payload).toBe(200);
    const saved = (await store.getCase(c.caseId))!;
    expect(saved).toMatchObject({ status: 'ACTIONED', version: 2, investigatorOpinion: '근거가 그대로다' });
    expect(saved.events.filter((e) => e.kind === 'NOTE').map((e) => e.note)).toEqual(['통화로 확인', '조사 의견 변경']);
    expect(saved.events.some((e) => e.kind === 'OBJECTION_DECIDED')).toBe(true);
    expect(new Set(saved.events.map((e) => e.seq)).size).toBe(saved.events.length);
    // 이의를 받지 않는 상태면 아무것도 남기지 않는다
    const closed = await seedCase({ status: 'ACTIONED', members: [memberOf(A(86), { appealResult: 'REJECTED', actionNotifiedAtMs: NOW - DAY })] });
    expect((await send('PATCH', `/v1/ops/fraud-cases/${closed.caseId}`, who, { ifMatch: '"1"', body: { note: '메모', objectionDecisions: [{ accountId: A(86), decision: 'REJECTED', reason: '근거' }] } })).statusCode).toBe(409);
    expect((await store.getCase(closed.caseId))!.version).toBe(1);
  });

  test('FX-T12 52 승인 ID를 대문자로 보내도 사건 기록에는 저장된 ID로 남는다', async () => {
    const who = investigator('commander');
    const c = await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: NOW - HOUR, members: [memberOf(A(87), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR })] });
    const created = await actionRequest(c.caseId, who, { fraudAction: 'RESTRICT', accountIds: [A(87)], reason: '제한', restrictionEndsAt: iso(NOW + 30 * DAY) });
    const approvalId = String(json(created).approvalId);
    // PostgreSQL의 uuid 비교처럼 대소문자를 가리지 않고 찾게 한다
    const { approvals } = (svc.app.get(FraudActionsClass as any) as { d: { approvals: { get(id: string): Promise<unknown> } } }).d;
    const get = approvals.get.bind(approvals);
    approvals.get = (id) => get(id.toLowerCase());
    try {
      expect((await reject(approvalId.toUpperCase(), commander())).statusCode).toBe(200);
    } finally {
      approvals.get = get;
    }
    expect((await store.getCase(c.caseId))!.events.find((e) => e.kind === 'ACTION_REJECTED')?.detail?.approvalId).toBe(approvalId);
  });

  test('FX-T12 53 C13·C17 입장 시작·최대 기한에 ops 사본 잠금이 풀리고 ticket-svc가 스스로 푼다', async () => {
    const who = investigator();
    const c = await seedCase({ status: 'ACTIONED', members: [memberOf(A(90), { appealResult: 'REJECTED', actionNotifiedAtMs: NOW - 10 * DAY, lockExpiresAtMs: NOW - 1 })] });
    seedTicket({ ticketId: T(90), payerAccountId: A(90) });
    const view = await getCase(c.caseId, who);
    expect(json(view).members[0].transferLocked).toBe(false);
    expect(json(view).members[0].objectionDueAt).toBe(iso(NOW - 10 * DAY + 30 * DAY));
    await tick('expireDue');
    const expiredCopy = appealCopies.find((x) => x.caseId === c.caseId && x.accountId === A(90) && x.lockActive === false && x.objectionDueAtMs === NOW - 10 * DAY + 30 * DAY);
    expect(expiredCopy).toMatchObject({ state: 'REJECTED' });
    expect(expiredCopy.lockedTicketIds).toEqual([T(90)]);
    const beforeEntry = await seedCase({ status: 'APPEAL_PENDING', members: [memberOf(A(91), { lockExpiresAtMs: ENTRY + DAY })] });
    clock.advance(ENTRY - clock.now() + 1);
    const afterEntry = await getCase(beforeEntry.caseId, who);
    expect(json(afterEntry).members[0].transferLocked).toBe(false);
    await tick('expireDue');
    expect(appealCopies.some((x) => x.caseId === beforeEntry.caseId && x.accountId === A(91) && x.lockActive === false)).toBe(true);
    expect(noticeCalls.some((x) => x.kind === 'transferLockReleased' && x.caseId === beforeEntry.caseId && x.accountId === A(91))).toBe(false);
    clock.advance(NOW - clock.now());
  });

  test('FX-T12 94 기한이 지난 잠금의 풀림은 ops-svc를 다시 시작해도 한 번만 남기고 알리며, 다시 잠그면 새로 남긴다', async () => {
    const actions = svc.app.get(FraudActionsClass as any) as { d: unknown; expireDue(nowMs: number): Promise<number> };
    const restarted = () => new FraudActionsClass!(actions.d) as typeof actions;
    const c = await seedCase({ status: 'ACTIONED', members: [memberOf(A(97), { appealResult: 'REJECTED', actionNotifiedAtMs: NOW - DAY, lockExpiresAtMs: NOW - 1 })] });
    seedTicket({ ticketId: T(97), payerAccountId: A(97) });
    const releases = async () => (await store.getCase(c.caseId))!.events.filter((e) => e.kind === 'LOCK_RELEASED').length;
    const notices = () => noticeCalls.filter((x) => x.kind === 'transferLockReleased' && x.caseId === c.caseId).length;
    const copies = () => appealCopies.filter((x) => x.caseId === c.caseId && x.accountId === A(97));

    await actions.expireDue(NOW);
    expect([await releases(), notices(), copies().length]).toEqual([1, 1, 1]);
    // 사본을 보내기 전에 죽었을 때를 위해 같은 판으로 사본만 한 번 다시 보낸다
    const second = restarted();
    await second.expireDue(NOW);
    await second.expireDue(NOW);
    expect([await releases(), notices(), copies().length]).toEqual([1, 1, 2]);
    expect(copies()[1].version).toBe(copies()[0].version);

    // 뒤에 다른 기록이 붙었으면 옛 내용으로 덮지 않게 사본도 보내지 않는다
    const append = async (kind: string, detail: Record<string, unknown>) => {
      const now = (await store.getCase(c.caseId))!;
      await store.updateCase({ ...now, version: now.version + 1 }, now.version, [{ seq: now.events.at(-1)!.seq + 1, kind, actorId: null, note: null, detail, occurredAtMs: NOW } as FraudCaseRecord['events'][number]]);
    };
    await append('NOTE', {});
    await restarted().expireDue(NOW);
    expect([await releases(), notices(), copies().length]).toEqual([1, 1, 2]);

    await append('LOCK_APPLIED', { accountIds: [A(97)] });
    await restarted().expireDue(NOW);
    expect([await releases(), notices(), copies().length]).toEqual([2, 2, 3]);
  });

  test('FX-T12 93 사건이 1,000건을 넘어도 가장 새 사건의 잠금 사본을 풀고 이의 창이 지난 사건을 닫는다', async () => {
    const who = investigator();
    const older: FraudCaseRecord[] = [];
    try {
      // 먼저 만든 사건 1,001건(할 일 없음) 뒤에 할 일이 있는 사건 하나를 둔다
      for (let i = 0; i < 1_001; i += 1) older.push(await seedCase({ status: 'ACTIONED', createdAtMs: NOW - 90 * DAY + i, members: [memberOf(A(95), { appealResult: 'REJECTED', actionNotifiedAtMs: NOW - DAY })] }));
      const newest = await seedCase({ status: 'ACTIONED', createdAtMs: NOW, members: [memberOf(A(96), { appealResult: 'REJECTED', actionNotifiedAtMs: NOW - 31 * DAY, lockExpiresAtMs: NOW - 1 })] });
      seedTicket({ ticketId: T(96), payerAccountId: A(96) });
      await tick('expireDue');
      expect(appealCopies.some((x) => x.caseId === newest.caseId && x.accountId === A(96) && x.lockActive === false)).toBe(true);
      await tick('closeDueCases');
      expect(json(await getCase(newest.caseId, who)).closedAt).toBeTruthy();
      expect(json(await getCase(older[0]!.caseId, who)).closedAt).toBeNull();
    } finally {
      for (const c of older) store.cases.delete(c.caseId);
    }
  });

  test('FX-T12 54 [ASVS v5.0.0-2.1.3] 이용 제한 끝은 요청 + 1년을 넘지 못하고 표 취소는 마감 전에만 된다', async () => {
    const who = investigator();
    const c = await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: NOW - HOUR, members: [memberOf(A(100), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR })] });
    const exact = await actionRequest(c.caseId, who, { fraudAction: 'RESTRICT', accountIds: [A(100)], reason: '제한', restrictionEndsAt: iso(NOW + 365 * DAY) });
    expect(exact.statusCode, exact.payload).toBe(201);
    const tooLong = await actionRequest((await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: NOW - HOUR, members: [memberOf(A(101), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR })] })).caseId, who, { fraudAction: 'RESTRICT', accountIds: [A(101)], reason: '제한', restrictionEndsAt: iso(NOW + 365 * DAY + 1) });
    expect(tooLong.statusCode).toBe(422);
    expect(typeOf(tooLong)).toBe('restriction-too-long');
  });

  test('FX-T12 55 [ASVS v5.0.0-2.1.2][ASVS v5.0.0-14.2.2] FRAUD_ACTION 승인 상세는 사건 요약만 싣고 가명·IP를 싣지 않는다', async () => {
    const who = investigator();
    const approver = commander();
    const other = identity.ops('cs_lead');
    admin.seed({ adminAccountId: other['x-user-id']!, role: 'cs_lead', designations: ['FRAUD_INVESTIGATOR'] });
    const c = await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: NOW - HOUR, members: [memberOf(A(110), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR })] });
    seedTicket({ ticketId: T(110), payerAccountId: A(110) });
    const created = await actionRequest(c.caseId, who, { fraudAction: 'CANCEL_TICKETS', accountIds: [A(110)], reason: '봇' });
    const approvalId = String(json(created).approvalId);
    const viewed = await getApproval(approvalId, approver);
    expect(viewed.statusCode, viewed.payload).toBe(200);
    expect(viewed.headers['cache-control']).toBe('no-store');
    expect(json(viewed).fraudCaseSummary.targets[0].accountId).toBe(A(110));
    expect(JSON.stringify(json(viewed))).not.toMatch(/deviceRef|contactRef|125\.|ip"/);
    expect((await getApproval(approvalId, other)).statusCode).toBe(404);
  });

  test('C-T71 ⑤ [ASVS v5.0.0-8.1.2] 승인 업무 목록은 fraudCaseSummary를 null로 두고 묶음·고정 판·요약 열람 표를 읽지 않는다', async () => {
    const who = investigator();
    const approver = commander();
    const c = await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: NOW - HOUR, members: [memberOf(A(111), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR })] });
    const created = await actionRequest(c.caseId, who, { fraudAction: 'RESTRICT', accountIds: [A(111)], reason: '제한' });
    const approvalId = String(json(created).approvalId);
    const cluster = vi.spyOn(store, 'getCluster');
    const snapshot = vi.spyOn(store, 'latestSnapshot');
    try {
      const listed = await listApprovals(approver);
      expect(listed.statusCode, listed.payload).toBe(200);
      const item = (json(listed).items as any[]).find((x) => x.approvalId === approvalId);
      expect(item, listed.payload).toBeTruthy();
      expect(item.fraudCaseSummary).toBeNull();
      expect(cluster).not.toHaveBeenCalled();
      expect(snapshot).not.toHaveBeenCalled();
    } finally {
      cluster.mockRestore();
      snapshot.mockRestore();
    }
    // 목록은 approval_summary_view를 쓰지 않는다. 그래서 이 승인자는 아직 상세를 연 적이 없고 승인이 409로 막힌다.
    const denied = await approve(approvalId, approver, { reason: '근거' });
    expect(denied.statusCode).toBe(409);
    expect(typeOf(denied)).toBe('fraud-summary-not-viewed');
  });

  test('FX-T12 71 [ASVS v5.0.0-2.1.3] 조치 요청은 기한 경계·계정 100·표 500·빈 목록·C9/C16 상태를 지킨다', async () => {
    const who = investigator();
    const boundary = await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: NOW, members: [memberOf(A(170), { appealResult: 'REJECTED', appealDueAtMs: NOW })] });
    expect((await actionRequest(boundary.caseId, who, { fraudAction: 'RESTRICT', accountIds: [A(170)], reason: '경계' })).statusCode).toBe(201);
    const c = await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: NOW - HOUR, members: [memberOf(A(171), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR })] });
    const tooManyAccounts = Array.from({ length: 101 }, (_, i) => A(1_000 + i));
    expect((await actionRequest(c.caseId, who, { fraudAction: 'RESTRICT', accountIds: tooManyAccounts, reason: '한도' })).statusCode).toBe(400);
    expect((await actionRequest(c.caseId, who, { fraudAction: 'RESTRICT', accountIds: [], reason: '빈' })).statusCode).toBe(400);
    const tooManyTickets = Array.from({ length: 501 }, (_, i) => T(1_000 + i));
    expect((await actionRequest(c.caseId, who, { fraudAction: 'CANCEL_TICKETS', accountIds: [A(171)], ticketIds: tooManyTickets, reason: '한도' })).statusCode).toBe(400);
    const actioned = await seedCase({ status: 'ACTIONED', members: [memberOf(A(172), { appealResult: 'REJECTED', actionNotifiedAtMs: NOW - 10 * DAY, objectionResult: 'SUBMITTED', objectionReceivedAtMs: NOW - DAY })] });
    expect((await actionRequest(actioned.caseId, who, { fraudAction: 'RESTRICT', accountIds: [A(172)], reason: '이의 미결' })).statusCode).toBe(409);
    const objected = await seedCase({ status: 'OBJECTED', members: [memberOf(A(173), { appealResult: 'REJECTED', actionNotifiedAtMs: NOW - 10 * DAY, objectionResult: 'ACCEPTED', objectionDecidedAtMs: NOW - DAY })] });
    expect((await actionRequest(objected.caseId, who, { fraudAction: 'LIFT_RESTRICTION', accountIds: [A(173)], reason: '제한 없음' })).statusCode).toBe(409);
    const past = await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: NOW - HOUR, members: [memberOf(A(174), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR })] });
    expect((await actionRequest(past.caseId, who, { fraudAction: 'RESTRICT', accountIds: [A(174)], reason: '과거', restrictionEndsAt: iso(NOW - HOUR) })).statusCode).toBe(422);
  });

  test('C-T73 ④ FX-T12 56 AZ-T15 ⑨ [ASVS v5.0.0-2.1.2] FRAUD_ACTION 승인은 이유·요약 열람·범위 줄이기를 정본대로 검사한다', async () => {
    const who = investigator();
    const approver = commander();
    const c = await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: NOW - HOUR, members: [memberOf(A(120), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR }), memberOf(A(121), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR })] });
    seedTicket({ ticketId: T(120), payerAccountId: A(120) });
    seedTicket({ ticketId: T(121), payerAccountId: A(121) });
    const created = await actionRequest(c.caseId, who, { fraudAction: 'CANCEL_TICKETS', accountIds: [A(120), A(121)], reason: '봇' });
    const approvalId = String(json(created).approvalId);
    expect((await approve(approvalId, approver, { reason: '근거' })).statusCode).toBe(409);
    await getApproval(approvalId, approver);
    expect((await approve(approvalId, approver, {})).statusCode).toBe(422);
    for (const excludeAccountIds of [[A(999)], [A(120), A(121)]]) {
      const outside = await approve(approvalId, approver, { reason: '근거', excludeAccountIds });
      expect([outside.statusCode, typeOf(outside)]).toEqual([422, 'approval-scope-invalid']);
    }
    const ok = await approve(approvalId, approver, { reason: '근거', excludeAccountIds: [A(121)] });
    expect(ok.statusCode, ok.payload).toBe(200);
    expect(cancelCalls.at(-1).targets.map((t: any) => t.ticketId)).toEqual([T(120)]);
    expect(locks.releases.some((r) => r.accountIds.includes(A(121)) && r.releaseReason === 'ACTION_CLOSED')).toBe(true);
  });

  test('C-T66 [ASVS v5.0.0-16.3.2] 승인자의 사건 요약 열람은 APPROVAL_SUMMARY로, 자기 요청을 승인·반려하려 한 시도는 FORBIDDEN으로 법정 접속기록에 남는다', async () => {
    const spy = vi.spyOn(MemoryAdminDataAccessStore.prototype, 'record');
    try {
      const who = investigator();
      const approver = commander();
      const c = await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: NOW - HOUR, members: [memberOf(A(111), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR })] });
      const approvalId = String(json(await actionRequest(c.caseId, who, { fraudAction: 'RESTRICT', accountIds: [A(111)], reason: '봇' })).approvalId);
      const rowsOf = (w: Record<string, string>) => spy.mock.calls.map(([r]) => r).filter((r) => r.adminAccountId === w['x-user-id']);
      const mark = rowsOf(who).length;
      expect((await getApproval(approvalId, approver)).statusCode).toBe(200);
      expect(rowsOf(approver)).toEqual([expect.objectContaining({ action: 'VIEW_UNMASKED', targetKind: 'FRAUD_CASE', targetCount: 1, filter: { work: 'APPROVAL_SUMMARY', caseId: c.caseId, approvalId } })]);
      expect((await approve(approvalId, who, { reason: '내가' })).statusCode).toBe(403);
      expect((await reject(approvalId, who)).statusCode).toBe(403);
      const tried = rowsOf(who).slice(mark).map((r) => [r.filter.work, r.filter.denied]);
      // cs_lead·commander 아닌 역할은 공용 역할 가드가 먼저 막는다. 조사관은 요청자라 여기까지 온다
      expect(tried).toEqual([['FRAUD_ACTION_APPROVE', 'FORBIDDEN'], ['FRAUD_ACTION_REJECT', 'FORBIDDEN']]);
    } finally {
      spy.mockRestore();
    }
  });

  test('FX-T12 57 AZ-T15 ②③ [ASVS v5.0.0-16.5.3] FRAUD_ACTION 승인은 요청자·가명정보 취급자·지정 거둔 commander를 403으로 막는다', async () => {
    const who = investigator();
    const c = await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: NOW - HOUR, members: [memberOf(A(130), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR })] });
    const created = await actionRequest(c.caseId, who, { fraudAction: 'RESTRICT', accountIds: [A(130)], reason: '봇' });
    const approvalId = String(json(created).approvalId);
    expect((await approve(approvalId, who, { reason: '내가' })).statusCode).toBe(403);
    const pseudo = commander(['PSEUDONYM_HANDLER']);
    // 지정 없는 cs_lead와 가명정보 취급자 commander에게 상세는 없는 업무와 같은 404다(AZ-T15 ②)
    expect((await getApproval(approvalId, pseudo)).statusCode).toBe(404);
    const plainLead = identity.ops('cs_lead');
    admin.seed({ adminAccountId: plainLead['x-user-id']!, role: 'cs_lead', designations: [] });
    expect((await getApproval(approvalId, plainLead)).statusCode).toBe(404);
    expect((await approve(approvalId, plainLead, { reason: '근거' })).statusCode).toBe(403);
    const ineligible = await approve(approvalId, pseudo, { reason: '근거' });
    expect(ineligible.statusCode).toBe(403);
    expect(ineligible.payload).toContain('fraud-approver-ineligible');
    const revoked = commander();
    admin.revoked.set(revoked['x-user-id']!, [{ kind: 'PSEUDONYM_HANDLER', revokedAtMs: NOW - 10 * DAY }]);
    await getApproval(approvalId, revoked);
    expect((await approve(approvalId, revoked, { reason: '근거' })).statusCode).toBe(403);
    const old = commander();
    admin.revoked.set(old['x-user-id']!, [{ kind: 'PSEUDONYM_HANDLER', revokedAtMs: NOW - 91 * DAY }]);
    await getApproval(approvalId, old);
    expect((await approve(approvalId, old, { reason: '90일 지난 거둠' })).statusCode).toBe(200);
    const downCase = await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: NOW - HOUR, members: [memberOf(A(131), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR })] });
    const downCreated = await actionRequest(downCase.caseId, who, { fraudAction: 'RESTRICT', accountIds: [A(131)], reason: '제한' });
    const down = commander();
    const downApprovalId = String(json(downCreated).approvalId);
    expect((await getApproval(downApprovalId, down)).statusCode).toBe(200);
    admin.fail = { method: 'designations', problem: new AdminAccountProblem('admin-account-unavailable', { detail: 'identity down' }) };
    expect((await approve(downApprovalId, down, { reason: '답 없음' })).statusCode).toBe(403);
  });

  test('FX-T12 58 FRAUD_ACTION 승인은 같은 승인 ID로 두 번 실행해도 한 번만 취소한다 [ASVS v5.0.0-2.3.4]', async () => {
    const who = investigator();
    const approver = commander();
    const c = await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: NOW - HOUR, members: [memberOf(A(140), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR })] });
    seedTicket({ ticketId: T(140), payerAccountId: A(140) });
    const created = await actionRequest(c.caseId, who, { fraudAction: 'CANCEL_TICKETS', accountIds: [A(140)], reason: '봇' });
    const approvalId = String(json(created).approvalId);
    await getApproval(approvalId, approver);
    const before = cancelCalls.length;
    expect((await approve(approvalId, approver, { reason: '근거' })).statusCode).toBe(200);
    expect([200, 409]).toContain((await approve(approvalId, approver, { reason: '근거' })).statusCode);
    expect(cancelCalls.length).toBe(before + 1);
  });

  test('FX-T12 59 [ASVS v5.0.0-16.5.3] RESTRICT는 identity 보관이 먼저이고 queue·purchase가 모두 반영돼야 Done이다', async () => {
    const who = investigator();
    const approver = commander();
    const c = await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: NOW - HOUR, members: [memberOf(A(150), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR })] });
    const created = await actionRequest(c.caseId, who, { fraudAction: 'RESTRICT', accountIds: [A(150)], reason: '제한', restrictionEndsAt: iso(NOW + 30 * DAY) });
    const approvalId = String(json(created).approvalId);
    await getApproval(approvalId, approver);
    restrictionCalls.length = 0;
    restrictionClient.failNextQueue = true;
    const failed = await approve(approvalId, approver, { reason: '근거' });
    expect(failed.statusCode, failed.payload).toBe(200);
    expect(json(failed).status).toBe('FAILED');
    expect(restrictionCalls.map((x) => x.op)).toEqual(['identity.RESTRICTED', 'queue']);
    expect(restrictionCalls.some((x) => x.op === 'purchase')).toBe(false);
    expect(json(await getCase(c.caseId, who)).status).toBe('DECISION_PENDING');
    restrictionClient.failNextIdentity = true;
    const retried = await approve(approvalId, approver, { reason: '근거' });
    expect(json(retried).status).toBe('FAILED');
    expect(restrictionCalls.at(-1).op).toBe('identity.RESTRICTED');
    expect(json(await getApproval(approvalId, approver)).status).toBe('FAILED');
    restrictionClient.failNextPurchase = true;
    restrictionCalls.length = 0;
    const purchaseFailed = await approve(approvalId, approver, { reason: '근거' });
    expect(json(purchaseFailed).status).toBe('FAILED');
    expect(restrictionCalls.map((x) => x.op)).toEqual(['identity.RESTRICTED', 'queue', 'purchase']);
    const failedPurchase = restrictionCalls.find((x) => x.op === 'purchase')!;
    restrictionCalls.length = 0;
    const ok = await approve(approvalId, approver, { reason: '근거' });
    expect(json(ok).status).toBe('DONE');
    expect(restrictionCalls.map((x) => x.op)).toEqual(['identity.RESTRICTED', 'queue', 'purchase']);
    const okPurchase = restrictionCalls.find((x) => x.op === 'purchase')!;
    expect(okPurchase.restrictionId).toBe(failedPurchase.restrictionId);
    expect(okPurchase.version).toBe(failedPurchase.version);
  });

  test('FX-T12 60 LIFT_RESTRICTION은 진행 중 OBJECTED이고 identity 해제와 두 사본 해제 뒤 Done이다', async () => {
    const who = investigator();
    const approver = commander();
    const c = await seedCase({ status: 'OBJECTED', members: [memberOf(A(160), { appealResult: 'REJECTED', actionNotifiedAtMs: NOW - 10 * DAY, objectionResult: 'ACCEPTED', objectionDecidedAtMs: NOW - DAY })] });
    restrictionState.set(A(160), { caseId: c.caseId, accountId: A(160), restrictionId: randomUUID(), untilMs: NOW + 30 * DAY, version: 1, state: 'ACTIVE' });
    const created = await actionRequest(c.caseId, who, { fraudAction: 'LIFT_RESTRICTION', accountIds: [A(160)], reason: '이의 인정' });
    expect(json(await getCase(c.caseId, who)).status).toBe('OBJECTED');
    const approvalId = String(json(created).approvalId);
    await getApproval(approvalId, approver);
    restrictionCalls.length = 0;
    const ok = await approve(approvalId, approver, { reason: '근거' });
    expect(json(ok).status).toBe('DONE');
    expect(restrictionCalls.map((r) => r.op)).toEqual(['identity.RELEASED', 'queue', 'purchase']);
    expect(restrictionCalls.filter((r) => r.op === 'queue' || r.op === 'purchase').every((r) => r.state === 'LIFTED' && r.accountId === A(160))).toBe(true);
    expect(['OBJECTED', 'REVERSED']).toContain(json(await getCase(c.caseId, who)).status);
  });

  test('FX-T12 61 C-T63 새 조치·정상 종료 경로도 지정 없는 운영자에게 403이고 접속기록에 남는다', async () => {
    const outsider = identity.ops('cs_lead');
    admin.seed({ adminAccountId: outsider['x-user-id']!, role: 'cs_lead', designations: [] });
    const c = await seedCase();
    const before = access.records.length;
    const auditBefore = audit.entries.length;
    for (const r of await Promise.all([
      actionRequest(c.caseId, outsider, { fraudAction: 'RESTRICT', accountIds: [A(1)], reason: 'x' }),
      clearance(c.caseId, outsider, { reason: 'x', outcomeLabel: 'NONE' }),
    ])) {
      expect(r.statusCode, r.payload).toBe(403);
      expect(typeOf(r)).toBe('investigator-required');
    }
    const denied = access.records.slice(before);
    expect(denied).toHaveLength(2);
    expect(denied.every((r) => r.outcome === 'DENIED')).toBe(true);
    expect(audit.entries.slice(auditBefore).filter((e) => e.recordType === 'ADMIN_DATA_ACCESS' && e.record.payload.outcome === 'DENIED')).toHaveLength(2);
  });

});

describe('F-04-13 표 취소·환급·마감', () => {
  test('FX-T12 62 [ASVS v5.0.0-16.5.3] 내부 이의 접수는 토큰 없음·틀림을 거부하고 맞는 토큰만 받는다', async () => {
    vi.stubEnv('PEAKET_INTERNAL_TOKEN', 'f0413-internal-token');
    const tokenSvc = await createService({
      name: 'ops-svc-fraud-token',
      module: AppModule.register({
        memory: true,
        auditChain: audit,
        adminAccounts: { identity: admin, reauth: kit.verifier },
        approvals: { reauth: kit.verifier, admin: { identity: admin, reauth: kit.verifier } } as any,
        investigations: investigationDeps,
      }),
      env: { PEAKET_ENV: 'ci' },
      clock,
      logDestination: quiet(),
      adminAuthz: identity,
    });
    try {
      const c = await seedCase({ status: 'ACTIONED', members: [memberOf(A(62), { appealResult: 'REJECTED', actionNotifiedAtMs: NOW - 10 * DAY })] });
      const body = { appealId: randomUUID(), accountId: A(62), party: 'PAYER', submittedAt: iso(NOW) };
      const call = (headers: Record<string, string>) =>
        tokenSvc.http.inject({ method: 'POST', url: `/internal/v1/fraud-cases/${c.caseId}/appeals`, headers: { 'content-type': 'application/json', ...headers }, payload: JSON.stringify(body) }) as unknown as Promise<Req>;
      expect((await call({})).statusCode).toBe(403);
      expect((await call({ 'x-peaket-internal-token': 'wrong' })).statusCode).toBe(403);
      expect((await call({ 'x-peaket-internal-token': 'f0413-internal-token' })).statusCode).toBe(200);
    } finally {
      await tokenSvc.close();
      vi.unstubAllEnvs();
    }
  });

  test('R-T33 ① 표 취소 승인은 표마다 결과를 남기고 공제 0원·FRAUD 사유로 환급을 시작한다', async () => {
    const who = investigator();
    const approver = commander();
    const c = await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: NOW - HOUR, members: [memberOf(A(200), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR })] });
    seedTicket({ ticketId: T(200), payerAccountId: A(200) });
    seedTicket({ ticketId: T(2_001), payerAccountId: A(200), holderAccountId: H(2) });
    const created = await actionRequest(c.caseId, who, { fraudAction: 'CANCEL_TICKETS', accountIds: [A(200)], reason: '봇' });
    const approvalId = String(json(created).approvalId);
    await getApproval(approvalId, approver);
    const done = await approve(approvalId, approver, { reason: '근거' });
    expect(done.statusCode, done.payload).toBe(200);
    expect(cancelCalls.at(-1)).toMatchObject({ approvalId, caseId: c.caseId, eventId: EVENT });
    expect(cancelCalls.at(-1).targets).toEqual([{ ticketId: T(200), expectedHolderAccountId: A(200) }]);
    const detail = (await getCase(c.caseId, who)).payload;
    expect(detail).toContain('ACTION_EXECUTED');
    expect(detail).toContain('ACCEPTED');
    expect(noticeCalls.some((n) => n.kind === 'actionNotice' && n.accountId === A(200))).toBe(true);
  });

  test('R-T33 ② 일부 표가 실패하면 승인 업무가 FAILED이고, 다시 승인하면 처음과 같은 대상을 보내 끝난다', async () => {
    const who = investigator();
    const approver = commander();
    const c = await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: NOW - HOUR, members: [memberOf(A(201), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR })] });
    seedTicket({ ticketId: T(201), payerAccountId: A(201) });
    seedTicket({ ticketId: T(202), payerAccountId: A(201) });
    const created = await actionRequest(c.caseId, who, { fraudAction: 'CANCEL_TICKETS', accountIds: [A(201)], reason: '봇' });
    const approvalId = String(json(created).approvalId);
    await getApproval(approvalId, approver);
    cancels.set(approvalId, [{ ticketId: T(201), outcome: 'FAILED', failureCode: 'TICKET_UNAVAILABLE' }, { ticketId: T(202), outcome: 'ACCEPTED', cancellationId: randomUUID(), refundAmount: 100_000 }]);
    const failed = await approve(approvalId, approver, { reason: '근거' });
    expect(json(failed).status).toBe('FAILED');
    expect(cancelCalls.at(-1).targets.map((t: any) => t.ticketId)).toEqual([T(201), T(202)]);
    const retried = await approve(approvalId, approver, { reason: '근거' });
    expect(json(retried).status).toBe('DONE');
    expect(cancelCalls.at(-1).targets.map((t: any) => t.ticketId)).toEqual([T(201), T(202)]);
  });

  test('R-T33 ② 다시 승인해 끝나면 먼저 취소된 표도 알림과 기록에 들어간다', async () => {
    const who = investigator();
    const approver = commander();
    const base = 0x690;
    const [payerA, payerB] = [A(base), A(base + 1)];
    const [holder, first, late] = [H(base), T(base), T(base + 1)];
    const rejected = { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR } as const;
    const c = await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: NOW - HOUR, events: noticed([], [{ accountId: holder, ticketIds: [first] }]), members: [memberOf(payerA, rejected), memberOf(payerB, rejected)] });
    seedTicket({ ticketId: first, payerAccountId: payerA, holderAccountId: holder });
    seedTicket({ ticketId: late, payerAccountId: payerB });
    const approvalId = String(json(await actionRequest(c.caseId, who, { fraudAction: 'CANCEL_TICKETS', accountIds: [payerA, payerB], ticketIds: [first, late], reason: '봇' })).approvalId);
    await getApproval(approvalId, approver);
    cancels.set(approvalId, [{ ticketId: first, outcome: 'ACCEPTED', cancellationId: randomUUID(), refundAmount: 100_000 }, { ticketId: late, outcome: 'FAILED', failureCode: 'TICKET_UNAVAILABLE' }]);
    expect(json(await approve(approvalId, approver, { reason: '근거' })).status).toBe('FAILED');
    expect(json(await approve(approvalId, approver, { reason: '근거' })).status).toBe('DONE');

    expect(noticeCalls.filter((n) => n.kind === 'holderResult' && n.accountId === holder)).toMatchObject([{ result: 'CANCELED', ticketIds: [first] }]);
    expect(noticeCalls.filter((n) => n.kind === 'actionNotice' && [payerA, payerB].includes(n.accountId)).map((n) => n.accountId).sort()).toEqual([payerA, payerB].sort());
    const executed = json(await getCase(c.caseId, who)).events.find((e: any) => e.kind === 'ACTION_EXECUTED');
    expect(executed.detail.results.map((x: any) => [x.ticketId, x.outcome])).toEqual([[first, 'ACCEPTED'], [late, 'ACCEPTED']]);
  });

  test('R-T33 ③ 승인 대기 중 취소 마감이 지나면 EXPIRED이고 표가 바뀌지 않는다', async () => {
    const who = investigator();
    const c = await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: NOW - HOUR, members: [memberOf(A(202), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR })] });
    seedTicket({ ticketId: T(202), payerAccountId: A(202) });
    const created = await actionRequest(c.caseId, who, { fraudAction: 'CANCEL_TICKETS', accountIds: [A(202)], reason: '봇' });
    const approvalId = String(json(created).approvalId);
    clock.advance(CANCEL - clock.now());
    await tick('expireDue');
    expect(cancelCalls.some((x) => x.approvalId === approvalId)).toBe(false);
    expect((await getCase(c.caseId, who)).payload).toContain('ACTION_CLOSED');
    clock.advance(NOW - clock.now());
  });

  test('R-T33 ④ 이의 인정은 취소한 표마다 우선 구매를 열고 좌석이 없으면 보상 결과를 남긴다', async () => {
    const who = investigator();
    const approver = commander();
    const c = await seedCase({
      status: 'OBJECTED',
      members: [memberOf(A(203), { appealResult: 'REJECTED', actionNotifiedAtMs: NOW - 10 * DAY, objectionResult: 'SUBMITTED', objectionReceivedAtMs: NOW - DAY })],
      events: [
        { seq: 1, kind: 'CREATED', actorId: id(0x900), note: null, detail: null, occurredAtMs: NOW - DAY },
        { seq: 2, kind: 'ACTION_EXECUTED', actorId: id(0x900), note: null, detail: { action: 'CANCEL_TICKETS', results: [{ ticketId: T(203), outcome: 'ACCEPTED' }], targets: [{ ticketId: T(203), payerAccountId: A(203), holderAccountId: A(203) }] }, occurredAtMs: NOW - DAY },
      ],
    });
    restrictionState.set(A(203), { caseId: c.caseId, accountId: A(203), restrictionId: randomUUID(), untilMs: NOW + 30 * DAY, version: 1, state: 'ACTIVE' });
    objectionResultNext = 'NO_SEAT';
    const patch = await send('PATCH', `/v1/ops/fraud-cases/${c.caseId}`, who, { ifMatch: '"1"', body: { objectionDecisions: [{ accountId: A(203), decision: 'ACCEPTED', reason: '정상' }] } });
    expect(patch.statusCode, patch.payload).toBe(200);
    const approvalId = String(json(patch).approvalId);
    await getApproval(approvalId, approver);
    const lifted = await approve(approvalId, approver, { reason: '이의 인정' });
    expect(json(lifted).status).toBe('DONE');
    expect(priorityCalls.some((p) => p.decision === 'ACCEPTED' && p.cancelledTicketId === T(203))).toBe(true);
    expect((await getCase(c.caseId, who)).payload).toContain('NO_SEAT');
    objectionResultNext = 'SAME_SEAT';
  });

  test('C-T67 조사관이 일반 승인 요청 경로에 FRAUD_ACTION을 넣으면 422이고, 승인 업무가 생기지 않으며 사건이 바뀌지 않는다', async () => {
    const who = investigator();
    const c = await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: NOW - HOUR, members: [memberOf(A(230), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR })] });
    const count = async () => ((json(await send('GET', '/v1/ops/approval-requests?limit=100', commander())).items ?? []) as unknown[]).length;
    const before = await count();
    const r = await send('POST', '/v1/ops/approval-requests', who, { idem: randomUUID(), body: { kind: 'FRAUD_ACTION', targetRef: c.caseId, reasonText: '우회' } });
    expect(r.statusCode, r.payload).toBe(422);
    expect(await count()).toBe(before);
    expect(await store.getCase(c.caseId)).toMatchObject({ status: 'APPEAL_PENDING', version: c.version, approvalId: null });
  });

  test('R-T33 ⑤ 일반 승인 요청 경로로 FRAUD_ACTION을 만들면 422다', async () => {
    const who = commander();
    const fraud = await send('POST', '/v1/ops/approval-requests', who, { idem: randomUUID(), body: { kind: 'FRAUD_ACTION', targetRef: randomUUID(), reasonText: 'x' } });
    expect(fraud.statusCode).toBe(422);
    expect(typeOf(fraud)).toBe('fraud-action-requires-case-request');
    // F-06-3이 이 경로로 예외 환불 등 네 종류를 열었다. 아직 이 경로로 만들 수 없는 종류로 확인한다.
    const other = await send('POST', '/v1/ops/approval-requests', who, { idem: randomUUID(), body: { kind: 'PAYOUT_BATCH', targetRef: randomUUID(), amount: 0, reasonCode: 'X', reasonText: 'x' } });
    expect(other.statusCode).toBe(422);
    expect(typeOf(other)).toContain('approval-kind-not-allowed');
  });

  test('R-T33 ⑥ 요청자 본인·가명정보 취급자 commander의 승인은 403이다', async () => {
    const who = investigator();
    const c = await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: NOW - HOUR, members: [memberOf(A(204), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR })] });
    const created = await actionRequest(c.caseId, who, { fraudAction: 'RESTRICT', accountIds: [A(204)], reason: '제한' });
    const approvalId = String(json(created).approvalId);
    expect((await approve(approvalId, who, { reason: '내가' })).statusCode).toBe(403);
    const pseudo = commander(['PSEUDONYM_HANDLER']);
    await getApproval(approvalId, pseudo);
    expect((await approve(approvalId, pseudo, { reason: '근거' })).statusCode).toBe(403);
  });

  test('R-T33 ⑦ 승인 업무 상세를 열지 않은 승인자와 다른 사람만 연 승인자는 409다', async () => {
    const who = investigator();
    const a = commander();
    const b = commander();
    const c = await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: NOW - HOUR, members: [memberOf(A(205), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR })] });
    const created = await actionRequest(c.caseId, who, { fraudAction: 'RESTRICT', accountIds: [A(205)], reason: '제한' });
    const approvalId = String(json(created).approvalId);
    expect((await approve(approvalId, a, { reason: '근거' })).statusCode).toBe(409);
    await getApproval(approvalId, a);
    expect((await approve(approvalId, b, { reason: '근거' })).statusCode).toBe(409);
    expect((await approve(approvalId, a, { reason: '근거' })).statusCode).toBe(200);
  });

  test('R-T33 ⑧ FRAUD_ACTION 승인에 이유가 없으면 422다', async () => {
    const who = investigator();
    const approver = commander();
    const c = await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: NOW - HOUR, members: [memberOf(A(206), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR })] });
    const created = await actionRequest(c.caseId, who, { fraudAction: 'RESTRICT', accountIds: [A(206)], reason: '제한' });
    const approvalId = String(json(created).approvalId);
    await getApproval(approvalId, approver);
    const r = await approve(approvalId, approver, {});
    expect(r.statusCode).toBe(422);
    expect(typeOf(r)).toBe('approval-reason-required');
  });

  test('R-T33 ⑨ C-T73 ⑤ 승인자가 계정 하나를 빼면 남은 계정 표만 취소되고 뺀 계정 잠금이 풀리며, 이유·뺀 범위·처음 연 시각이 사건 기록과 감사 기록에 남는다', async () => {
    const who = investigator();
    const approver = commander();
    const c = await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: NOW - HOUR, members: [memberOf(A(207), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR }), memberOf(A(208), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR })] });
    seedTicket({ ticketId: T(207), payerAccountId: A(207) });
    seedTicket({ ticketId: T(208), payerAccountId: A(208) });
    const created = await actionRequest(c.caseId, who, { fraudAction: 'CANCEL_TICKETS', accountIds: [A(207), A(208)], reason: '봇' });
    const approvalId = String(json(created).approvalId);
    await getApproval(approvalId, approver);
    const openedAt = clock.now();
    clock.advance(5 * 60_000);
    const auditBefore = audit.entries.length;
    expect((await approve(approvalId, approver, { reason: '한 계정은 근거가 약함', excludeAccountIds: [A(208)] })).statusCode).toBe(200);
    clock.advance(NOW - clock.now());
    expect(cancelCalls.at(-1).targets.map((t: any) => t.ticketId)).toEqual([T(207)]);
    expect(locks.releases.some((r) => r.accountIds.includes(A(208)) && r.releaseReason === 'ACTION_CLOSED')).toBe(true);
    const caseRecord = JSON.stringify((await store.getCase(c.caseId))!.events);
    const auditRecord = JSON.stringify(audit.entries.slice(auditBefore));
    for (const [place, text] of Object.entries({ caseRecord, auditRecord })) {
      expect(text, place).toContain('한 계정은 근거가 약함');
      expect(text, place).toContain(A(208));
      expect(text.includes(String(openedAt)) || text.includes(iso(openedAt)), `${place}의 처음 연 시각`).toBe(true);
    }
  });

  test('R-T33 ⑩ 잠금이 풀린 뒤 넘어간 받은 사람의 표는 건너뛰고 다시 넣으면 409다', async () => {
    const who = investigator();
    const approver = commander();
    const c = await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: NOW - HOUR, members: [memberOf(A(209), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR })] });
    seedTicket({ ticketId: T(209), payerAccountId: A(209) });
    seedTicket({ ticketId: T(0x99), payerAccountId: A(209), holderAccountId: H(1) });
    const created = await actionRequest(c.caseId, who, { fraudAction: 'CANCEL_TICKETS', accountIds: [A(209)], ticketIds: [T(209), T(0x99)], reason: '봇' });
    const approvalId = String(json(created).approvalId);
    await getApproval(approvalId, approver);
    const done = await approve(approvalId, approver, { reason: '근거' });
    expect(done.statusCode, done.payload).toBe(200);
    expect(noticeCalls.some((n) => n.kind === 'holderResult' && n.accountId === H(1) && n.result === 'EXCLUDED')).toBe(true);
    expect(locks.releases.some((r) => r.accountIds.includes(A(209)) && r.releaseReason === 'ACTION_DONE')).toBe(true);
    const retry = await actionRequest(c.caseId, who, { fraudAction: 'CANCEL_TICKETS', accountIds: [A(209)], ticketIds: [T(0x99)], reason: '다시' });
    expect(retry.statusCode).toBe(409);
    expect(typeOf(retry)).toBe('fraud-case-state');
  });

  test('FX-T18 ⑤ 표 취소는 취소 마감 전에 실행되고 좌석을 정가 재판매로 돌린다', async () => {
    const who = investigator();
    const approver = commander();
    const c = await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: NOW - HOUR, members: [memberOf(A(210), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR })] });
    seedTicket({ ticketId: T(210), payerAccountId: A(210) });
    const created = await actionRequest(c.caseId, who, { fraudAction: 'CANCEL_TICKETS', accountIds: [A(210)], reason: '봇' });
    const approvalId = String(json(created).approvalId);
    await getApproval(approvalId, approver);
    expect((await approve(approvalId, approver, { reason: '근거' })).statusCode).toBe(200);
    expect(cancelCalls.at(-1).targets).toEqual([{ ticketId: T(210), expectedHolderAccountId: A(210) }]);
    expect(noticeCalls.some((n) => n.kind === 'actionNotice' && n.accountId === A(210))).toBe(true);
  });

  test('FX-T18 ⑥ 승인 대기 중 취소 마감이 지나면 요청은 EXPIRED이고 표는 바뀌지 않는다', async () => {
    const who = investigator();
    const c = await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: NOW - HOUR, members: [memberOf(A(211), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR })] });
    seedTicket({ ticketId: T(211), payerAccountId: A(211) });
    const created = await actionRequest(c.caseId, who, { fraudAction: 'CANCEL_TICKETS', accountIds: [A(211)], reason: '봇' });
    const approvalId = String(json(created).approvalId);
    clock.advance(CANCEL - clock.now());
    await tick('expireDue');
    expect(json(await getApproval(approvalId, who)).status).toBe('EXPIRED');
    clock.advance(NOW - clock.now());
  });

  test('FX-T18 ⑦ 실행 실패로 남은 표 취소는 마감이 지나면 다시 실행하지 않고 사건은 이용 제한만 남는다', async () => {
    const who = investigator();
    const approver = commander();
    const c = await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: NOW - HOUR, members: [memberOf(A(212), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR })] });
    seedTicket({ ticketId: T(212), payerAccountId: A(212) });
    const created = await actionRequest(c.caseId, who, { fraudAction: 'CANCEL_TICKETS', accountIds: [A(212)], reason: '봇' });
    const approvalId = String(json(created).approvalId);
    await getApproval(approvalId, approver);
    cancels.set(approvalId, [{ ticketId: T(212), outcome: 'FAILED', failureCode: 'TICKET_UNAVAILABLE' }]);
    expect(json(await approve(approvalId, approver, { reason: '근거' })).status).toBe('FAILED');
    const before = cancelCalls.length;
    clock.advance(CANCEL - clock.now());
    await tick('expireDue');
    expect(cancelCalls.length).toBe(before);
    expect(json(await getApproval(approvalId, who)).status).toBe('EXPIRED');
    const again = await approve(approvalId, approver, { reason: '마감 뒤 재시도' });
    expect(again.statusCode).toBe(409);
    expect(typeOf(again)).toBe('cancel-deadline-passed');
    expect(cancelCalls.length).toBe(before);
    expect(json(await getCase(c.caseId, who)).status).toBe('INVESTIGATING');
    const cancelAgain = await actionRequest(c.caseId, who, { fraudAction: 'CANCEL_TICKETS', accountIds: [A(212)], reason: '다시' });
    expect(cancelAgain.statusCode).toBe(409);
    expect(typeOf(cancelAgain)).toBe('cancel-deadline-passed');
    const onlyRestriction = await actionRequest(c.caseId, who, { fraudAction: 'RESTRICT', accountIds: [A(212)], reason: '제한만', restrictionEndsAt: iso(clock.now() + 30 * DAY) });
    expect(onlyRestriction.statusCode, onlyRestriction.payload).toBe(201);
    clock.advance(NOW - clock.now());
  });

  test('FX-T18 ⑧ 표 취소 마감 12시간 전에 담당 조사관과 승인 대기 commander에게 알린다', async () => {
    const who = investigator();
    const boss = commander();
    const bossId = boss['x-user-id']!;
    eligibleApproverIds = [bossId];
    const c = await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: NOW - HOUR, members: [memberOf(A(213), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR })] });
    seedTicket({ ticketId: T(213), payerAccountId: A(213) });
    const created = await actionRequest(c.caseId, who, { fraudAction: 'CANCEL_TICKETS', accountIds: [A(213)], reason: '봇' });
    expect(created.statusCode).toBe(201);
    const approvalId = String(json(created).approvalId);
    clock.advance(CANCEL - 12 * HOUR - clock.now());
    await tick('notifyDeadlines');
    const first = noticeCalls.filter((n) => n.kind === 'deadlineNotice' && n.approvalId === approvalId && n.leadMs === 12 * HOUR);
    expect(first).toHaveLength(1);
    expect(new Set(first[0]!.recipients)).toEqual(new Set([c.assigneeId, bossId]));
    await tick('notifyDeadlines');
    expect(noticeCalls.filter((n) => n.kind === 'deadlineNotice' && n.approvalId === approvalId && n.leadMs === 12 * HOUR)).toHaveLength(1);
    clock.advance(NOW - clock.now());
    eligibleApproverIds = [];
  });

  test('FX-T18 ⑨ 표 취소 마감 2시간 전에 담당 조사관과 승인 대기 commander에게 알린다', async () => {
    const who = investigator();
    const boss = commander();
    const bossId = boss['x-user-id']!;
    eligibleApproverIds = [bossId];
    const c = await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: NOW - HOUR, members: [memberOf(A(214), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR })] });
    seedTicket({ ticketId: T(214), payerAccountId: A(214) });
    const created = await actionRequest(c.caseId, who, { fraudAction: 'CANCEL_TICKETS', accountIds: [A(214)], reason: '봇' });
    expect(created.statusCode).toBe(201);
    const approvalId = String(json(created).approvalId);
    clock.advance(CANCEL - 12 * HOUR - clock.now());
    await tick('notifyDeadlines');
    const twelve = noticeCalls.find((n) => n.kind === 'deadlineNotice' && n.approvalId === approvalId && n.leadMs === 12 * HOUR);
    expect(twelve).toBeTruthy();
    expect(new Set(twelve.recipients)).toEqual(new Set([c.assigneeId, bossId]));
    clock.advance(10 * HOUR);
    await tick('notifyDeadlines');
    const two = noticeCalls.find((n) => n.kind === 'deadlineNotice' && n.approvalId === approvalId && n.leadMs === 2 * HOUR);
    expect(two).toBeTruthy();
    expect(new Set(two.recipients)).toEqual(new Set([c.assigneeId, bossId]));
    const before = noticeCalls.filter((n) => n.kind === 'deadlineNotice' && n.approvalId === approvalId).length;
    clock.advance(3 * HOUR);
    await tick('notifyDeadlines');
    expect(noticeCalls.filter((n) => n.kind === 'deadlineNotice' && n.approvalId === approvalId).length).toBe(before);
    clock.advance(NOW - clock.now());
    eligibleApproverIds = [];
  });

  test('N-T56 ① C-T68 ③ 승인하지 않은 표 취소 요청이 취소 마감에 만료되면 관제 경보로 한 번 알린다', async () => {
    const c = await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: NOW - HOUR, members: [memberOf(A(216), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR })] });
    seedTicket({ ticketId: T(216), payerAccountId: A(216) });
    const created = await actionRequest(c.caseId, investigator(), { fraudAction: 'CANCEL_TICKETS', accountIds: [A(216)], reason: '봇' });
    const approvalId = String(json(created).approvalId);
    const mine = () => expiredAlerts.filter((a) => a.approvalId === approvalId);
    clock.advance(CANCEL - 1 - clock.now());
    await tick('expireDue');
    expect(mine()).toEqual([]);
    clock.advance(1);
    await tick('expireDue');
    await tick('expireDue');
    expect(mine()).toEqual([{ eventId: c.eventId, approvalId, action: 'CANCEL_TICKETS' }]);
    clock.advance(NOW - clock.now());
  });

  test('FX-T18 ⑩ C-T68 ⑤ 취소 마감 뒤 표 취소 요청은 409 cancel-deadline-passed이고 이용 제한은 된다', async () => {
    const who = investigator();
    const c = await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: CANCEL - HOUR, members: [memberOf(A(215), { appealResult: 'REJECTED', appealDueAtMs: CANCEL - HOUR })] });
    clock.advance(CANCEL - clock.now());
    const cancel = await actionRequest(c.caseId, who, { fraudAction: 'CANCEL_TICKETS', accountIds: [A(215)], reason: '봇' });
    expect(cancel.statusCode).toBe(409);
    expect(typeOf(cancel)).toBe('cancel-deadline-passed');
    const restrict = await actionRequest(c.caseId, who, { fraudAction: 'RESTRICT', accountIds: [A(215)], reason: '제한', restrictionEndsAt: iso(clock.now() + 30 * DAY) });
    expect(restrict.statusCode).toBe(201);
    clock.advance(NOW - clock.now());
  });
});

describe('F-04-13 구현 리뷰 반영', () => {
  beforeEach(() => {
    clock.advance(NOW - clock.now());
    cancellationClient.nextEmptyResults = false;
    cancellationClient.nextThrow = false;
    cancellationClient.nextOmitLast = false;
    locks.failNextRelease = false;
    admin.failOnCall = undefined;
  });

  test('IR-06 반려·철회는 상태·승인 자격·요청자를 확인한다', async () => {
    const who = investigator();
    const c = await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: NOW - HOUR, members: [memberOf(A(301), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR })] });
    const created = await actionRequest(c.caseId, who, { fraudAction: 'RESTRICT', accountIds: [A(301)], reason: '제한' });
    const approvalId = String(json(created).approvalId);
    const otherInvestigator = investigator();
    expect((await reject(approvalId, otherInvestigator)).statusCode).toBe(403);
    expect((await reject(approvalId, who)).statusCode).toBe(403);
    const operator = identity.ops('operator');
    admin.seed({ adminAccountId: operator['x-user-id']!, role: 'operator' });
    expect((await withdraw(approvalId, operator)).statusCode).toBe(403);
    expect((await withdraw(approvalId, commander())).statusCode).toBe(403);
    expect((await withdraw(approvalId, who)).statusCode).toBe(200);
    const expired = await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: NOW - HOUR, members: [memberOf(A(302), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR })] });
    const lateCreated = await actionRequest(expired.caseId, who, { fraudAction: 'RESTRICT', accountIds: [A(302)], reason: '제한' });
    clock.advance(10 * DAY);
    await tick('expireDue');
    expect((await reject(String(json(lateCreated).approvalId), commander())).statusCode).toBe(409);
    clock.advance(NOW - clock.now());
  });

  test('IR-08 C-T68 ⑤ 이용 제한 승인 기한은 5영업일이고 지난 뒤 승인·반려·철회는 409다', async () => {
    clock.advance(NOW - clock.now());
    const who = investigator();
    const c = await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: NOW - HOUR, members: [memberOf(A(303), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR })] });
    const created = await actionRequest(c.caseId, who, { fraudAction: 'RESTRICT', accountIds: [A(303)], reason: '제한', restrictionEndsAt: iso(NOW + 30 * DAY) });
    expect(created.statusCode, created.payload).toBe(201);
    expect(json(created).dueAt).toBe(iso(addBusinessDays(new WeekendHolidayCalendar(), NOW, 5)));
    const approvalId = String(json(created).approvalId);
    await getApproval(approvalId, commander());
    clock.advance(7 * DAY);
    expect((await approve(approvalId, commander(), { reason: '늦은 승인' })).statusCode).toBe(409);
    expect((await reject(approvalId, commander())).statusCode).toBe(409);
    expect((await withdraw(approvalId, who)).statusCode).toBe(409);
    clock.advance(NOW - clock.now());
  });

  test('IR-09 반려는 Done이 있어도 요청 대상 계정만 잠금을 푼다', async () => {
    const prior = randomUUID();
    const c = await seedCase({
      status: 'INVESTIGATING',
      approvalId: prior,
      members: [memberOf(A(310), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR }), memberOf(A(311), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR })],
      events: [
        { seq: 1, kind: 'CREATED', actorId: id(0x900), note: null, detail: null, occurredAtMs: NOW - DAY },
        { seq: 2, kind: 'ACTION_EXECUTED', actorId: id(0x900), note: null, detail: { action: 'CANCEL_TICKETS', results: [{ ticketId: T(310), outcome: 'ACCEPTED' }] }, occurredAtMs: NOW - 2 * HOUR },
      ],
    });
    const created = await actionRequest(c.caseId, investigator(), { fraudAction: 'RESTRICT', accountIds: [A(310)], reason: '추가 제한', restrictionEndsAt: iso(NOW + 30 * DAY) });
    expect(created.statusCode, created.payload).toBe(201);
    const before = locks.releases.length;
    expect((await reject(String(json(created).approvalId), commander())).statusCode).toBe(200);
    const released = locks.releases.slice(before);
    expect(released.some((r) => r.accountIds.includes(A(310)))).toBe(true);
    expect(released.some((r) => r.accountIds.includes(A(311)))).toBe(false);
  });

  test('IR-10 표 취소 대상 경계와 취소 결과 누락·호출 오류는 422·FAILED다', async () => {
    const who = investigator();
    const approver = commander();
    const emptyListCase = await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: NOW - HOUR, members: [memberOf(A(312), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR })] });
    expect((await actionRequest(emptyListCase.caseId, who, { fraudAction: 'CANCEL_TICKETS', accountIds: [A(312)], ticketIds: [], reason: '봇' })).statusCode).toBe(422);
    expect((await actionRequest(emptyListCase.caseId, who, { fraudAction: 'CANCEL_TICKETS', accountIds: [A(312)], reason: '봇' })).statusCode).toBe(422);

    const c = await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: NOW - HOUR, members: [memberOf(A(313), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR })] });
    seedTicket({ ticketId: T(313), payerAccountId: A(313) });
    seedTicket({ ticketId: T(314), payerAccountId: A(314) });
    expect((await actionRequest(c.caseId, who, { fraudAction: 'CANCEL_TICKETS', accountIds: [A(313)], ticketIds: [T(313), T(314)], reason: '봇' })).statusCode).toBe(422);

    const make = async (account: number, ticket: number, n: number) => {
      const cs = await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: NOW - HOUR, members: [memberOf(A(account), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR })] });
      if (n > 0) seedTicket({ ticketId: T(ticket), payerAccountId: A(account) });
      if (n > 1) seedTicket({ ticketId: T(ticket + 1), payerAccountId: A(account) });
      const created = await actionRequest(cs.caseId, who, { fraudAction: 'CANCEL_TICKETS', accountIds: [A(account)], reason: '봇' });
      expect(created.statusCode, created.payload).toBe(201);
      await getApproval(String(json(created).approvalId), approver);
      return { caseId: cs.caseId, approvalId: String(json(created).approvalId) };
    };
    const empty = await make(315, 315, 1);
    cancellationClient.nextEmptyResults = true;
    expect(json(await approve(empty.approvalId, approver, { reason: '근거' })).status).toBe('FAILED');
    const thrown = await make(316, 316, 1);
    cancellationClient.nextThrow = true;
    expect(json(await approve(thrown.approvalId, approver, { reason: '근거' })).status).toBe('FAILED');
    const partial = await make(317, 317, 2);
    cancellationClient.nextOmitLast = true;
    expect(json(await approve(partial.approvalId, approver, { reason: '근거' })).status).toBe('FAILED');
  });

  test('IR-13 FX-T23 ③ 한 번에 두 계정의 이의를 인정해도 사건 기록의 순번이 겹치지 않고 두 계정의 우선 구매가 모두 남는다', async () => {
    // PostgreSQL의 기본 키는 (사건, 순번)이다. 순번이 겹치면 권리를 연 뒤 사건 저장이 통째로 실패한다. 메모리 저장소도 겹친 순번을 거절한다
    const objected = (n: number) => memberOf(A(n), { appealResult: 'REJECTED', actionNotifiedAtMs: NOW - 10 * DAY, objectionResult: 'SUBMITTED', objectionReceivedAtMs: NOW - DAY });
    const c = await seedCase({
      status: 'OBJECTED',
      members: [objected(330), objected(331)],
      events: [
        { seq: 1, kind: 'CREATED', actorId: id(0x900), note: null, detail: null, occurredAtMs: NOW - DAY },
        { seq: 2, kind: 'ACTION_EXECUTED', actorId: id(0x900), note: null, detail: { action: 'CANCEL_TICKETS', results: [330, 331].map((n) => ({ ticketId: T(n), outcome: 'ACCEPTED' })), targets: [330, 331].map((n) => ({ ticketId: T(n), payerAccountId: A(n), holderAccountId: A(n) })) }, occurredAtMs: NOW - 2 * DAY },
      ],
    });
    const patch = await send('PATCH', `/v1/ops/fraud-cases/${c.caseId}`, investigator(), {
      ifMatch: '"1"',
      body: { objectionDecisions: [330, 331].map((n) => ({ accountId: A(n), decision: 'ACCEPTED', reason: '정상' })) },
    });
    expect(patch.statusCode, patch.payload).toBe(200);
    expect(json(patch).status).toBe('REVERSED');
    const events = (await store.getCase(c.caseId))!.events;
    expect(new Set(events.map((e) => e.seq)).size).toBe(events.length);
    expect(events.filter((e) => e.kind === 'PRIORITY_GRANTED').map((e) => e.detail?.accountId)).toEqual([A(330), A(331)]);
  });

  test('IR-19 IR-21 J-T29 ⑦ 승인 목록은 요청자에게 승인할 수 없다고 알리고, 내가 승인할 차례 거르기는 남이 요청한 열린 업무만 준다', async () => {
    const who = investigator('commander');
    const approver = commander();
    const c = await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: NOW - HOUR, members: [memberOf(A(332), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR })] });
    const created = await actionRequest(c.caseId, who, { fraudAction: 'RESTRICT', accountIds: [A(332)], reason: '제한', restrictionEndsAt: iso(NOW + 30 * DAY) });
    expect(created.statusCode, created.payload).toBe(201);
    const approvalId = String(json(created).approvalId);
    const rowOf = async (viewer: Record<string, string>, q: string) => (json(await listApprovals(viewer, q)).items as Record<string, unknown>[]).find((x) => x.approvalId === approvalId);
    expect((await rowOf(who, '?limit=100'))?.canApprove).toBe(false);
    expect((await rowOf(approver, '?limit=100'))?.canApprove).toBe(true);
    expect(await rowOf(who, '?limit=100&awaitingMyApproval=true')).toBeUndefined();
    expect(await rowOf(approver, '?limit=100&awaitingMyApproval=true')).toBeTruthy();
    expect((await reject(approvalId, approver)).statusCode).toBe(200);
    expect(await rowOf(approver, '?limit=100&awaitingMyApproval=true')).toBeUndefined();
  });

  test('IR-12 인정 계정의 취소 표만 우선 구매로 열고 혼합 판정은 ACTIONED로 닫는다', async () => {
    const c = await seedCase({
      status: 'OBJECTED',
      members: [
        memberOf(A(320), { appealResult: 'REJECTED', actionNotifiedAtMs: NOW - 10 * DAY, objectionResult: 'SUBMITTED', objectionReceivedAtMs: NOW - DAY }),
        memberOf(A(321), { appealResult: 'REJECTED', actionNotifiedAtMs: NOW - 10 * DAY, objectionResult: 'SUBMITTED', objectionReceivedAtMs: NOW - DAY }),
        memberOf(A(322), { appealResult: 'REJECTED', actionNotifiedAtMs: NOW - 10 * DAY, objectionResult: 'NONE' }),
      ],
      events: [
        { seq: 1, kind: 'CREATED', actorId: id(0x900), note: null, detail: null, occurredAtMs: NOW - DAY },
        { seq: 2, kind: 'ACTION_EXECUTED', actorId: id(0x900), note: null, detail: { action: 'CANCEL_TICKETS', results: [{ ticketId: T(320), outcome: 'ACCEPTED' }, { ticketId: T(321), outcome: 'ACCEPTED' }], targets: [{ ticketId: T(320), payerAccountId: A(320), holderAccountId: A(320) }, { ticketId: T(321), payerAccountId: A(321), holderAccountId: A(321) }] }, occurredAtMs: NOW - 2 * DAY },
      ],
    });
    priorityCalls.length = 0;
    const patch = await send('PATCH', `/v1/ops/fraud-cases/${c.caseId}`, investigator(), {
      ifMatch: '"1"',
      body: { objectionDecisions: [{ accountId: A(320), decision: 'ACCEPTED', reason: '정상' }, { accountId: A(321), decision: 'REJECTED', reason: '근거' }] },
    });
    expect(patch.statusCode, patch.payload).toBe(200);
    expect(json(patch).status).toBe('ACTIONED');
    expect(priorityCalls.filter((p) => p.decision === 'ACCEPTED').every((p) => p.accountId === A(320))).toBe(true);
    expect(priorityCalls.flatMap((p) => p.cancelledTicketIds)).toEqual([T(320)]);

    const restricted = await seedCase({
      status: 'OBJECTED',
      members: [
        memberOf(A(323), { appealResult: 'REJECTED', actionNotifiedAtMs: NOW - 10 * DAY, objectionResult: 'SUBMITTED', objectionReceivedAtMs: NOW - DAY }),
        memberOf(A(324), { appealResult: 'REJECTED', actionNotifiedAtMs: NOW - 10 * DAY, objectionResult: 'NONE' }),
      ],
      events: [{ seq: 1, kind: 'CREATED', actorId: id(0x900), note: null, detail: null, occurredAtMs: NOW - DAY }],
    });
    restrictionState.set(A(323), { caseId: restricted.caseId, accountId: A(323), restrictionId: randomUUID(), untilMs: NOW + 30 * DAY, version: 1, state: 'ACTIVE' });
    const patch2 = await send('PATCH', `/v1/ops/fraud-cases/${restricted.caseId}`, investigator(), {
      ifMatch: '"1"',
      body: { objectionDecisions: [{ accountId: A(323), decision: 'ACCEPTED', reason: '정상' }] },
    });
    expect(patch2.statusCode, patch2.payload).toBe(200);
    const liftApproval = String(json(patch2).approvalId);
    const boss = commander();
    await getApproval(liftApproval, boss);
    expect((await approve(liftApproval, boss, { reason: '이의 인정' })).statusCode).toBe(200);
    expect(json(await getCase(restricted.caseId, investigator())).status).toBe('ACTIONED');
  });

  test('IR-14 받은 사람에게 취소 결과 CANCELED를 알린다', async () => {
    const who = investigator();
    const approver = commander();
    const c = await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: NOW - HOUR, events: noticed([], [{ accountId: H(4), ticketIds: [T(330)] }]), members: [memberOf(A(330), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR })] });
    seedTicket({ ticketId: T(330), payerAccountId: A(330), holderAccountId: H(4) });
    const created = await actionRequest(c.caseId, who, { fraudAction: 'CANCEL_TICKETS', accountIds: [A(330)], ticketIds: [T(330)], reason: '봇' });
    const approvalId = String(json(created).approvalId);
    cancels.set(approvalId, [{ ticketId: T(330), outcome: 'ACCEPTED', cancellationId: randomUUID(), refundAmount: 100_000 }]);
    await getApproval(approvalId, approver);
    expect((await approve(approvalId, approver, { reason: '근거' })).statusCode).toBe(200);
    const notice = noticeCalls.find((n) => n.kind === 'holderResult' && n.accountId === H(4));
    expect(notice).toMatchObject({ result: 'CANCELED' });
  });

  test('IR-14 받은 사람이 그 사건의 활성 계정이면 holderResult를 보내지 않는다', async () => {
    const who = investigator();
    const approver = commander();
    const c = await seedCase({
      status: 'APPEAL_PENDING',
      appealDueAtMs: NOW - HOUR,
      members: [memberOf(A(393), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR }), memberOf(H(9), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR })],
    });
    seedTicket({ ticketId: T(393), payerAccountId: A(393), holderAccountId: H(9) });
    const created = await actionRequest(c.caseId, who, { fraudAction: 'CANCEL_TICKETS', accountIds: [A(393)], ticketIds: [T(393)], reason: '봇' });
    const approvalId = String(json(created).approvalId);
    cancels.set(approvalId, [{ ticketId: T(393), outcome: 'ACCEPTED', cancellationId: randomUUID(), refundAmount: 100_000 }]);
    await getApproval(approvalId, approver);
    expect((await approve(approvalId, approver, { reason: '근거' })).statusCode).toBe(200);
    expect(noticeCalls.some((n) => n.kind === 'holderResult' && n.accountId === H(9))).toBe(false);
  });

  test('IR-07 철회는 ADMIN_DATA_ACCESS 감사와 철회 사건 기록을 남긴다', async () => {
    const who = investigator();
    const c = await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: NOW - HOUR, members: [memberOf(A(394), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR })] });
    const created = await actionRequest(c.caseId, who, { fraudAction: 'RESTRICT', accountIds: [A(394)], reason: '제한' });
    const approvalId = String(json(created).approvalId);
    const before = audit.entries.length;
    expect((await withdraw(approvalId, who)).statusCode).toBe(200);
    const events = json(await getCase(c.caseId, who)).events as any[];
    expect(events.some((e) => e.kind === 'ACTION_REJECTED' && e.detail?.closeReason === 'WITHDRAWN')).toBe(true);
    expect(audit.entries.slice(before).some((e) => e.recordType === 'ADMIN_DATA_ACCESS' && e.record.payload?.action === 'FRAUD_ACTION_WITHDRAWN')).toBe(true);
  });

  test('SCR-071 이의를 한 건씩 판단해도 먼저 인정한 계정의 제한 풀기를 빠뜨리지 않고, 풀기가 반려되면 이의 접수에 남아 다시 요청할 수 있다(C12·C16)', async () => {
    const who = investigator();
    const objected = (n: number) => memberOf(A(n), { appealResult: 'REJECTED', actionNotifiedAtMs: NOW - 10 * DAY, objectionResult: 'SUBMITTED', objectionReceivedAtMs: NOW - DAY });
    const c = await seedCase({
      status: 'OBJECTED',
      members: [objected(500), objected(501)],
      events: [
        { seq: 1, kind: 'CREATED', actorId: id(0x900), note: null, detail: null, occurredAtMs: NOW - DAY },
        { seq: 2, kind: 'ACTION_EXECUTED', actorId: id(0x900), note: null, detail: { action: 'RESTRICT', results: [{ ticketId: T(500), outcome: 'ACCEPTED' }], targets: [{ ticketId: T(500), payerAccountId: A(500) }] }, occurredAtMs: NOW - DAY },
      ],
    });
    restrictionState.set(A(500), { caseId: c.caseId, accountId: A(500), restrictionId: randomUUID(), untilMs: NOW + 30 * DAY, version: 1, state: 'ACTIVE' });
    const until = (view: any) => view.members.map((m: any) => m.restrictedUntil);
    expect(until(json(await getCase(c.caseId, who)))).toEqual([iso(NOW + 30 * DAY), null]);

    priorityCalls.length = 0;
    const decide = (n: number, decision: string, version: number) => send('PATCH', `/v1/ops/fraud-cases/${c.caseId}`, who, { ifMatch: `"${version}"`, body: { objectionDecisions: [{ accountId: A(n), decision, reason: `계정 ${n}의 까닭` }] } });
    const first = json(await decide(500, 'ACCEPTED', 1));
    expect([first.status, first.approvalId]).toEqual(['OBJECTED', null]);
    // 제한 중에는 살 수 없어 우선 구매는 풀린 뒤에 연다
    expect(priorityCalls).toEqual([]);
    const second = json(await decide(501, 'REJECTED', first.version));
    expect(second.status).toBe('OBJECTED');
    const liftId = String(second.approvalId);
    const boss = commander();
    expect(json(await getApproval(liftId, boss))).toMatchObject({ fraudAction: 'LIFT_RESTRICTION', status: 'PENDING_APPROVAL' });
    expect(noticeCalls.find((n) => n.kind === 'objectionDecided' && n.accountId === A(500))).toMatchObject({ decision: 'ACCEPTED', reason: '계정 500의 까닭' });

    expect((await reject(liftId, boss)).statusCode).toBe(200);
    expect(json(await getCase(c.caseId, who)).status).toBe('OBJECTED');
    const again = await actionRequest(c.caseId, who, { fraudAction: 'LIFT_RESTRICTION', accountIds: [A(500)], reason: '다시 요청' });
    expect(again.statusCode, again.payload).toBe(201);
    const againId = String(json(again).approvalId);
    await getApproval(againId, boss);
    expect((await approve(againId, boss, { reason: '이의 인정' })).statusCode).toBe(200);
    expect(json(await getCase(c.caseId, who)).status).toBe('ACTIONED');
    expect(priorityCalls.flatMap((p) => p.cancelledTicketIds)).toEqual([T(500)]);
  });

  test('SCR-071 풀기 승인을 기다리는 동안 다른 이의를 기각해도 사건은 이의 접수에 남고, 풀린 뒤에도 남은 이의를 판단할 수 있다(C10·C16)', async () => {
    const who = investigator();
    const boss = commander();
    const c = await seedCase({
      status: 'OBJECTED',
      members: [memberOf(A(510), { appealResult: 'REJECTED', actionNotifiedAtMs: NOW - 10 * DAY, objectionResult: 'SUBMITTED', objectionReceivedAtMs: NOW - DAY }), ...[511, 512].map((n) => memberOf(A(n), { appealResult: 'REJECTED', actionNotifiedAtMs: NOW - 10 * DAY }))],
    });
    restrictionState.set(A(510), { caseId: c.caseId, accountId: A(510), restrictionId: randomUUID(), untilMs: NOW + 30 * DAY, version: 1, state: 'ACTIVE' });
    const now = async () => json(await getCase(c.caseId, who));
    const decide = async (n: number, decision: string) => json(await send('PATCH', `/v1/ops/fraud-cases/${c.caseId}`, who, { ifMatch: `"${(await now()).version}"`, body: { objectionDecisions: [{ accountId: A(n), decision, reason: '확인했다' }] } }));
    const object = (n: number) => send('POST', `/internal/v1/fraud-cases/${c.caseId}/appeals`, {}, { body: { appealId: randomUUID(), accountId: A(n), party: 'PAYER', submittedAt: iso(NOW) } });
    const liftId = String((await decide(510, 'ACCEPTED')).approvalId);
    expect((await object(511)).statusCode).toBe(200);
    const rejected = await decide(511, 'REJECTED');
    expect([rejected.status, rejected.approvalId]).toEqual(['OBJECTED', liftId]);
    expect((await object(512)).statusCode).toBe(200);
    await getApproval(liftId, boss);
    expect((await approve(liftId, boss, { reason: '이의 인정' })).statusCode).toBe(200);
    expect((await now()).status).toBe('OBJECTED');
    expect((await decide(512, 'REJECTED')).status).toBe('ACTIONED');
  });

  test('SCR-070 회차 요약의 조치한 표와 제한 계정은 실행 기록과 지금 걸린 제한에서 센다', async () => {
    const who = investigator();
    const summary = async () => json(await send('GET', `/v1/ops/events/${EVENT}/fraud-overview`, who)).summary;
    const before = await summary();
    const c = await seedCase({
      status: 'ACTIONED',
      members: [memberOf(A(520), { appealResult: 'REJECTED', actionNotifiedAtMs: NOW - DAY })],
      events: [
        { seq: 1, kind: 'ACTION_EXECUTED', actorId: id(0x900), note: null, detail: { action: 'CANCEL_TICKETS', results: [{ ticketId: T(520), outcome: 'ACCEPTED' }, { ticketId: T(521), outcome: 'SKIPPED_ALREADY_ENDED' }] }, occurredAtMs: NOW - DAY },
        { seq: 2, kind: 'ACTION_EXECUTED', actorId: id(0x900), note: null, detail: { action: 'CANCEL_TICKETS', results: [{ ticketId: T(520), outcome: 'ACCEPTED' }, { ticketId: T(522), outcome: 'ACCEPTED' }] }, occurredAtMs: NOW - DAY },
        { seq: 3, kind: 'ACTION_EXECUTED', actorId: id(0x900), note: null, detail: { action: 'RESTRICT' }, occurredAtMs: NOW - HOUR },
      ],
    });
    restrictionState.set(A(520), { caseId: c.caseId, accountId: A(520), restrictionId: randomUUID(), untilMs: NOW + 30 * DAY, version: 1, state: 'ACTIVE' });
    const after = await summary();
    expect([after.actionedTicketCount - before.actionedTicketCount, after.restrictedAccountCount - before.restrictedAccountCount]).toEqual([2, 1]);
    restrictionState.delete(A(520));
    expect((await summary()).restrictedAccountCount).toBe(before.restrictedAccountCount);
  });

  test('IR-17 사건 요약은 묶음의 실제 값과 소명 결과를 싣는다', async () => {
    const clusterId = newId();
    await store.putClusters(EVENT, 9, [{
      clusterId,
      eventId: EVENT,
      generation: 9,
      scoreBand: 'LOW',
      accountCount: 1,
      purchaseCount: 3,
      limitPerPerson: 2,
      sharedAttributes: ['PAYMENT_METHOD'],
      signals: ['LINK_GRAPH'],
      snapshotVersion: 1,
      createdAtMs: NOW - DAY,
      members: [memberOf(A(340))],
    } as any], 'v9');
    const who = investigator();
    const c = await seedCase({
      clusterId,
      status: 'APPEAL_PENDING',
      appealDueAtMs: NOW - HOUR,
      members: [memberOf(A(340), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR })],
    });
    const created = await actionRequest(c.caseId, who, { fraudAction: 'RESTRICT', accountIds: [A(340)], reason: '제한' });
    const view = await getApproval(String(json(created).approvalId), commander());
    expect(json(view).fraudCaseSummary).toMatchObject({ limitPerPerson: 2, scoreBand: 'LOW', sharedAttributes: ['PAYMENT_METHOD'], appealOutcome: 'REJECTED' });
    const detail = await getCase(c.caseId, who);
    expect(json(detail).appealOutcome).toBe('REJECTED');
  });

  test('IR-18 HOLDER 진술은 사건의 보유 표·계정·시각을 확인한다', async () => {
    const c = await seedCase({ status: 'ACTIONED', members: [memberOf(A(350), { appealResult: 'REJECTED', actionNotifiedAtMs: NOW - 10 * DAY })] });
    seedTicket({ ticketId: T(350), payerAccountId: A(350), holderAccountId: H(5) });
    const body = (accountId: string, submittedAt = iso(NOW)) => ({ appealId: randomUUID(), accountId, party: 'HOLDER', submittedAt });
    expect((await send('POST', `/internal/v1/fraud-cases/${c.caseId}/appeals`, {}, { body: body(H(5)) })).statusCode).toBe(200);
    expect((await send('POST', `/internal/v1/fraud-cases/${c.caseId}/appeals`, {}, { body: body(H(6)) })).statusCode).toBe(409);
    expect((await send('POST', `/internal/v1/fraud-cases/${c.caseId}/appeals`, {}, { body: body(H(5), 'not-a-date') })).statusCode).toBe(400);
  });

  test('IR-19 승인 직전 identity 조회 실패는 fail-open이 아니라 403이다', async () => {
    const who = investigator();
    const approver = commander();
    const c = await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: NOW - HOUR, members: [memberOf(A(351), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR })] });
    const created = await actionRequest(c.caseId, who, { fraudAction: 'RESTRICT', accountIds: [A(351)], reason: '제한' });
    const approvalId = String(json(created).approvalId);
    await getApproval(approvalId, approver);
    admin.failOnCall = { method: 'designations', at: (admin.counts.get('designations') ?? 0) + 2 };
    try {
      expect((await approve(approvalId, approver, { reason: '근거' })).statusCode).toBe(403);
    } finally {
      admin.failOnCall = undefined;
    }
  });

  test('IR-20 조치 본문의 날짜·경로 UUID를 계약으로 검증한다', async () => {
    const who = investigator();
    const c = await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: NOW - HOUR, members: [memberOf(A(352), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR })] });
    expect((await actionRequest(c.caseId, who, { fraudAction: 'RESTRICT', accountIds: [A(352)], reason: '제한', restrictionEndsAt: 'not-a-date' })).statusCode).toBe(400);
    expect((await send('POST', '/v1/ops/fraud-cases/not-a-uuid/action-requests', who, { idem: randomUUID(), body: { fraudAction: 'RESTRICT', accountIds: [A(352)], reason: '제한' } })).statusCode).toBe(400);
  });

  test('IR-23 최대 기한에 잠금을 풀면 사건 기록과 알림을 남긴다', async () => {
    const who = investigator();
    const c = await seedCase({ status: 'ACTIONED', members: [memberOf(A(360), { appealResult: 'REJECTED', actionNotifiedAtMs: NOW - 10 * DAY, lockExpiresAtMs: NOW + DAY })] });
    clock.advance(NOW + DAY - clock.now());
    await tick('expireDue');
    expect(appealCopies.some((x) => x.caseId === c.caseId && x.accountId === A(360) && x.lockActive === false)).toBe(true);
    expect(json(await getCase(c.caseId, who)).events.some((e: any) => e.kind === 'LOCK_RELEASED' && e.detail?.releaseReason === 'MAX_DEADLINE')).toBe(true);
    expect(noticeCalls.some((n) => n.kind === 'transferLockReleased' && n.caseId === c.caseId && n.accountId === A(360))).toBe(true);
    clock.advance(NOW - clock.now());
  });

  test('IR-27 잠금이 없어도 HUMAN 정상 종료는 활성 계정에 라벨을 남긴다', async () => {
    const c = await seedCase({ status: 'INVESTIGATING', members: [memberOf(A(370), { appealResult: 'REJECTED', lockExpiresAtMs: null })] });
    const r = await clearance(c.caseId, investigator(), { reason: '정상', outcomeLabel: 'HUMAN' });
    expect(r.statusCode, r.payload).toBe(200);
    expect(labels.calls.some((l) => l.label === 'HUMAN' && l.accountIds.includes(A(370)))).toBe(true);
  });

  test('IR-28 모두 건너뛴 표 취소는 닫히되 BOT 라벨·조치 알림을 만들지 않는다', async () => {
    const who = investigator();
    const approver = commander();
    const c = await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: NOW - HOUR, members: [memberOf(A(380), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR })] });
    seedTicket({ ticketId: T(380), payerAccountId: A(380) });
    const created = await actionRequest(c.caseId, who, { fraudAction: 'CANCEL_TICKETS', accountIds: [A(380)], reason: '봇' });
    const approvalId = String(json(created).approvalId);
    cancels.set(approvalId, [{ ticketId: T(380), outcome: 'SKIPPED_ALREADY_ENDED' }]);
    await getApproval(approvalId, approver);
    expect((await approve(approvalId, approver, { reason: '근거' })).statusCode).toBe(200);
    const after = json(await getCase(c.caseId, who));
    expect(after.status).toBe('ACTIONED');
    expect(after.closedAt).toBeTruthy();
    expect(labels.calls.some((l) => l.label === 'BOT' && l.accountIds.includes(A(380)))).toBe(false);
    expect(noticeCalls.some((n) => n.kind === 'actionNotice' && n.accountId === A(380))).toBe(false);
    expect(locks.releases.some((r: any) => r.accountIds.includes(A(380)) && r.releaseReason === 'ACTION_DONE')).toBe(true);
  });

  test('IR-12 모든 조치 계정이 인정되고 이용 제한이 없으면 REVERSED·HUMAN이다', async () => {
    const c = await seedCase({
      status: 'OBJECTED',
      members: [memberOf(A(381), { appealResult: 'REJECTED', actionNotifiedAtMs: NOW - 10 * DAY, objectionResult: 'SUBMITTED', objectionReceivedAtMs: NOW - DAY })],
      events: [
        { seq: 1, kind: 'CREATED', actorId: id(0x900), note: null, detail: null, occurredAtMs: NOW - DAY },
        { seq: 2, kind: 'ACTION_EXECUTED', actorId: id(0x900), note: null, detail: { action: 'CANCEL_TICKETS', results: [{ ticketId: T(381), outcome: 'ACCEPTED' }], targets: [{ ticketId: T(381), payerAccountId: A(381), holderAccountId: A(381) }] }, occurredAtMs: NOW - 2 * DAY },
      ],
    });
    const patch = await send('PATCH', `/v1/ops/fraud-cases/${c.caseId}`, investigator(), {
      ifMatch: '"1"',
      body: { objectionDecisions: [{ accountId: A(381), decision: 'ACCEPTED', reason: '정상' }] },
    });
    expect(patch.statusCode, patch.payload).toBe(200);
    expect(json(patch).status).toBe('REVERSED');
    expect(json(patch).outcomeLabel).toBe('HUMAN');
    expect(json(patch).closedAt).toBeTruthy();
    const after = json(await getCase(c.caseId, investigator()));
    expect(after.events.some((e: any) => e.kind === 'PRIORITY_GRANTED')).toBe(true);
    expect(after.events.some((e: any) => e.kind === 'ACTIONED' && e.detail?.reason === 'OBJECTIONS_DECIDED')).toBe(false);
  });

  test('IR-16 잠금 해제 실패는 승인을 FAILED로 되돌리고 다시 승인할 수 있다', async () => {
    const who = investigator();
    const approver = commander();
    const c = await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: NOW - HOUR, members: [memberOf(A(390), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR })] });
    seedTicket({ ticketId: T(390), payerAccountId: A(390) });
    const created = await actionRequest(c.caseId, who, { fraudAction: 'CANCEL_TICKETS', accountIds: [A(390)], reason: '봇' });
    const approvalId = String(json(created).approvalId);
    await getApproval(approvalId, approver);
    locks.failNextRelease = true;
    expect((await approve(approvalId, approver, { reason: '근거' })).statusCode).toBe(503);
    expect(json(await getApproval(approvalId, approver)).status).toBe('FAILED');
    expect((await approve(approvalId, approver, { reason: '다시' })).statusCode).toBe(200);
    expect(json(await getApproval(approvalId, approver)).status).toBe('DONE');
  });

  test('IR-35 받은 사람의 취소 표와 제외 표를 결과별로 나눠 알린다', async () => {
    const who = investigator();
    const approver = commander();
    const c = await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: NOW - HOUR, events: noticed([], [{ accountId: H(7), ticketIds: [T(391), T(392)] }]), members: [memberOf(A(391), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR })] });
    seedTicket({ ticketId: T(391), payerAccountId: A(391), holderAccountId: H(7) });
    seedTicket({ ticketId: T(392), payerAccountId: A(391), holderAccountId: H(7) });
    const created = await actionRequest(c.caseId, who, { fraudAction: 'CANCEL_TICKETS', accountIds: [A(391)], ticketIds: [T(391), T(392)], reason: '봇' });
    const approvalId = String(json(created).approvalId);
    cancels.set(approvalId, [{ ticketId: T(391), outcome: 'ACCEPTED', cancellationId: randomUUID(), refundAmount: 100_000 }, { ticketId: T(392), outcome: 'SKIPPED_ALREADY_ENDED' }]);
    await getApproval(approvalId, approver);
    expect((await approve(approvalId, approver, { reason: '근거' })).statusCode).toBe(200);
    const notices = noticeCalls.filter((n) => n.kind === 'holderResult' && n.accountId === H(7));
    expect(notices.some((n) => n.result === 'CANCELED' && n.ticketIds.includes(T(391)) && !n.ticketIds.includes(T(392)))).toBe(true);
    expect(notices.some((n) => n.result === 'EXCLUDED' && n.ticketIds.includes(T(392)) && !n.ticketIds.includes(T(391)))).toBe(true);
  });

  test('IR-34 HOLDER 진술은 소명 기한·사건 상태·사건 계정을 가린다', async () => {
    const body = (accountId: string) => ({ appealId: randomUUID(), accountId, party: 'HOLDER', submittedAt: iso(NOW) });
    const make = async (status: string) => {
      const c = await seedCase({ status, appealDueAtMs: NOW + HOUR, members: [memberOf(A(392), { appealResult: 'REJECTED', actionNotifiedAtMs: NOW - 10 * DAY })] });
      seedTicket({ ticketId: T(392), payerAccountId: A(392), holderAccountId: H(8) });
      return c;
    };
    const ok = await make('ACTIONED');
    expect((await send('POST', `/internal/v1/fraud-cases/${ok.caseId}/appeals`, {}, { body: body(H(8)) })).statusCode).toBe(200);
    const account = await make('ACTIONED');
    expect((await send('POST', `/internal/v1/fraud-cases/${account.caseId}/appeals`, {}, { body: body(A(392)) })).statusCode).toBe(409);
    const cleared = await make('CLEARED');
    expect((await send('POST', `/internal/v1/fraud-cases/${cleared.caseId}/appeals`, {}, { body: body(H(8)) })).statusCode).toBe(409);
    const late = await make('ACTIONED');
    clock.advance(2 * HOUR);
    expect((await send('POST', `/internal/v1/fraud-cases/${late.caseId}/appeals`, {}, { body: body(H(8)) })).statusCode).toBe(409);
  });

  test('IR-05 일부 취소·이용 제한에서도 잠긴 표 목록을 그대로 둔다', async () => {
    const who = investigator();
    const approver = commander();
    const makeReady = async (accountId: string, tickets: string[]) => {
      clock.advance(NOW - clock.now());
      const c = await seedCase({ status: 'INVESTIGATING', members: [memberOf(accountId)] });
      for (const ticketId of tickets) seedTicket({ ticketId, payerAccountId: accountId });
      const requested = await send('POST', `/v1/ops/fraud-cases/${c.caseId}/appeal-requests`, who, {
        idem: randomUUID(),
        body: { accountIds: [accountId], reasonCategories: ['MACRO_BOT'], dueAt: iso(NOW + 2 * DAY) },
      });
      expect(requested.statusCode, requested.payload).toBe(201);
      expect(await store.markAppealSubmitted(c.caseId, accountId, clock.now())).toBe(true);
      const current = json(await getCase(c.caseId, who));
      const decided = await send('PATCH', `/v1/ops/fraud-cases/${c.caseId}`, who, {
        ifMatch: `"${current.version}"`,
        body: { appealDecisions: [{ accountId, decision: 'REJECTED', reason: '근거 유지' }] },
      });
      expect(decided.statusCode, decided.payload).toBe(200);
      clock.advance(2 * DAY);
      return c.caseId;
    };

    // 이용 제한: 조치 대상 표가 없어도 소명 요청으로 잠근 표 목록은 그대로다.
    const restrictCase = await makeReady(A(400), [T(400), T(401)]);
    const restricted = await actionRequest(restrictCase, who, { fraudAction: 'RESTRICT', accountIds: [A(400)], reason: '제한' });
    expect(restricted.statusCode, restricted.payload).toBe(201);
    const restrictId = String(json(restricted).approvalId);
    expect((await getApproval(restrictId, approver)).statusCode).toBe(200);
    expect((await approve(restrictId, approver, { reason: '근거' })).statusCode).toBe(200);
    const restrictCopy = appealCopies.filter((x) => x.caseId === restrictCase && x.accountId === A(400)).at(-1);
    expect(restrictCopy.lockedTicketIds).toEqual([T(400), T(401)]);

    // 부분 취소: 이번 조치 대상이 한 장이어도 잠긴 표 목록은 줄지 않는다.
    const cancelCase = await makeReady(A(402), [T(402), T(403)]);
    const cancelled = await actionRequest(cancelCase, who, { fraudAction: 'CANCEL_TICKETS', accountIds: [A(402)], ticketIds: [T(402)], reason: '일부 취소' });
    expect(cancelled.statusCode, cancelled.payload).toBe(201);
    const cancelId = String(json(cancelled).approvalId);
    expect((await getApproval(cancelId, approver)).statusCode).toBe(200);
    expect((await approve(cancelId, approver, { reason: '근거' })).statusCode).toBe(200);
    const cancelCopy = appealCopies.filter((x) => x.caseId === cancelCase && x.accountId === A(402)).at(-1);
    expect(cancelCopy.lockedTicketIds).toEqual([T(402), T(403)]);
  });

  test('IR-12 정상 종료·계정 전부 빼기로 CLEARED가 되면 사본 caseStatus도 CLEARED다', async () => {
    const who = investigator();
    const cleared = await seedCase({ status: 'INVESTIGATING', members: [memberOf(A(404))] });
    const r = await clearance(cleared.caseId, who, { reason: '근거 없음', outcomeLabel: 'HUMAN' }, '"1"');
    expect(r.statusCode, r.payload).toBe(200);
    expect(json(r).status).toBe('CLEARED');
    const copy = appealCopies.find((x) => x.caseId === cleared.caseId && x.accountId === A(404));
    expect(copy).toMatchObject({ caseStatus: 'CLEARED', lockActive: false });

    const removed = await seedCase({ status: 'INVESTIGATING', members: [memberOf(A(405))] });
    const current = json(await getCase(removed.caseId, who));
    const patch = await send('PATCH', `/v1/ops/fraud-cases/${removed.caseId}`, who, {
      ifMatch: `"${current.version}"`,
      body: { removeMembers: [{ accountId: A(405), reason: '대상 아님' }] },
    });
    expect(patch.statusCode, patch.payload).toBe(200);
    expect(json(patch).status).toBe('CLEARED');
    const removedCopy = appealCopies.find((x) => x.caseId === removed.caseId && x.accountId === A(405));
    expect(removedCopy).toMatchObject({ caseStatus: 'CLEARED', lockActive: false });
  });
});

describe('F-04-15-cleanup IR-02·IR-05', () => {
  beforeEach(() => {
    clock.advance(NOW - clock.now());
    restrictionClient.failNextQueue = false;
    restrictionClient.failNextPurchase = false;
    restrictionClient.failNextIdentity = false;
  });

  test('F04C ② 조치 요청 사건 기록의 ACTION_REQUESTED.detail.eventId는 사건 회차 ID다', async () => {
    // IR-02: 표 취소 승인은 승인 업무를 읽어 eventId로 취소한다. 제품 요청 기록이 비면 재시작 뒤 ''로 실행된다.
    const who = investigator();
    const c = await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: NOW - HOUR, members: [memberOf(A(500), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR })] });
    const created = await actionRequest(c.caseId, who, { fraudAction: 'RESTRICT', accountIds: [A(500)], reason: '제한', restrictionEndsAt: iso(NOW + 30 * DAY) });
    expect(created.statusCode, created.payload).toBe(201);
    const events = json(await getCase(c.caseId, who)).events as Record<string, any>[];
    const requested = events.find((e) => e.kind === 'ACTION_REQUESTED');
    expect(requested, 'ACTION_REQUESTED가 없다').toBeTruthy();
    expect(requested!.detail.eventId).toBe(c.eventId);
    expect(requested!.detail.eventId).toBe(EVENT);
  });

  test('F04C ④ 승인 목록은 PENDING_APPROVAL,FAILED를 함께 받고 FAILED 줄은 요약 없이 승인할 수 있다', async () => {
    // IR-05: 화면 목록 질의가 넓힌 두 상태를 서버가 이미 받는다. 이 시험은 화면이 기대는 계약을 고정한다(구현 전에도 통과).
    const who = investigator();
    const approver = commander();
    const outsider = identity.ops('cs_lead');
    admin.seed({ adminAccountId: outsider['x-user-id']!, role: 'cs_lead' });
    const c = await seedCase({ status: 'APPEAL_PENDING', appealDueAtMs: NOW - HOUR, members: [memberOf(A(501), { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR })] });
    const created = await actionRequest(c.caseId, who, { fraudAction: 'RESTRICT', accountIds: [A(501)], reason: '제한', restrictionEndsAt: iso(NOW + 30 * DAY) });
    expect(created.statusCode, created.payload).toBe(201);
    const approvalId = String(json(created).approvalId);
    await getApproval(approvalId, approver);
    restrictionClient.failNextQueue = true;
    const failed = await approve(approvalId, approver, { reason: '근거' });
    expect(json(failed).status).toBe('FAILED');

    const pendingOnly = await listApprovals(approver, '?status=PENDING_APPROVAL');
    expect(pendingOnly.statusCode, pendingOnly.payload).toBe(200);
    const pendingItems: Record<string, any>[] = json(pendingOnly).items;
    expect(pendingItems.some((x) => x.approvalId === approvalId)).toBe(false);

    const both = await listApprovals(approver, '?status=PENDING_APPROVAL,FAILED');
    expect(both.statusCode, both.payload).toBe(200);
    const bothItems: Record<string, any>[] = json(both).items;
    const item = bothItems.find((x) => x.approvalId === approvalId);
    expect(item, both.payload).toBeTruthy();
    expect(item!.status).toBe('FAILED');
    expect(item!.fraudCaseSummary).toBeNull();

    const detail = await getApproval(approvalId, approver);
    expect(detail.statusCode, detail.payload).toBe(200);
    expect(json(detail).canApprove).toBe(true);

    const denied = await listApprovals(outsider, '?status=PENDING_APPROVAL,FAILED');
    expect(denied.statusCode, denied.payload).toBe(200);
    const deniedItems: Record<string, any>[] = json(denied).items;
    expect(deniedItems.some((x) => x.approvalId === approvalId)).toBe(false);
  });
});

