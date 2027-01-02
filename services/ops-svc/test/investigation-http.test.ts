// F-04-12 조사 HTTP 시험(동결 로컬, LCH-260, FX-T12·FX-T15·FX-T16·FX-T18·C-T63 ①).
// AppModule 메모리 조립에 조사 모듈을 붙여 권한·상태·소명 요청·다시 돌리기·접속기록을 바깥 경계에서 본다.
// 정본: docs/features/forensic-replay.md §6.2·§6.7.4·§6.7.5·§6.7.8, docs/api/openapi.yaml 태그 investigations.
// [ASVS v5.0.0-2.1.2] 상태·기한·잠금 조합, [ASVS v5.0.0-2.1.3] 업무 한도,
// [ASVS v5.0.0-8.2.1] 조사 경로 지정, [ASVS v5.0.0-8.3.3] 요청마다 지정 확인,
// [ASVS v5.0.0-14.2.2] 개인정보 응답 캐시 금지.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createService, fakeClock } from '@peaket/platform';
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { AdminAccountProblem } from '../src/modules/admin-accounts/index.js';
import { detectInvestigationFindings } from '../src/modules/access-review/index.js';
import { MemoryAdminDataAccessStore, MemoryAuditChain, type AuditRecord } from '../src/modules/audit/index.js';
import {
  FraudClusterRunService,
  FraudGraphUnavailableError,
  MemoryInvestigationStore,
  VerifyDailySnapshots,
  type FraudAlerts,
  type FraudCaseRecord,
  type FraudClusterMemberRecord,
  type FraudClusterRecord,
  type FraudForensicsRunner,
  type FraudLabels,
  type FraudNotifier,
  type FraudOpsEventSink,
  type FraudRunRecord,
  type FraudSnapshotRecord,
  type InvestigationAccessLog,
  type InvestigationStore,
  type SnapshotVerifier,
  type TransferLocks,
} from '../src/modules/investigations/index.js';
import type { SaleScheduleSource } from '../src/modules/readiness/index.js';
import { FakeAdminIdentity } from './admin-support.js';
import { FakeIdentity, quiet } from './support.js';

const HOUR = 3_600_000;
const DAY = 86_400_000;
const NOW = Date.parse('2026-11-25T00:00:00.000Z');
const SHOW = Date.parse('2026-12-02T10:00:00.000Z');
const SALE_ENDS = SHOW - 24 * HOUR;
const CANCEL = SHOW - 26 * HOUR;
const SOURCE_EXPIRES = SHOW + 30 * DAY;

const id = (n: number) => `0194b200-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const hex = (c: string) => c.repeat(64);
const iso = (ms: number) => new Date(ms).toISOString();

const EVENT = id(0x200);
const EVENT_OLD = id(0x201);
const EVENT_RETRY = id(0x202);
const EVENT_MANUAL = id(0x203);
const EVENT_RUNNING = id(0x204);
const EVENT_VERIFY = id(0x205);
const EVENT_EMPTY = id(0x206);
const EVENT_RUNNER = id(0x207);
const EVENT_RUNNER_OK = id(0x208);
const EVENT_GRAPH_OLD = id(0x209);
const EVENT_GRAPH_EMPTY = id(0x20a);
const EVENT_GRAPH_WIDE = id(0x20b);
const EVENT_GRAPH_EDGE_NOW = id(0x20c);
const EVENT_GRAPH_EDGE_SOON = id(0x20d);

const CL_MAIN = id(0x301);
const CL_PATCH = id(0x302);
const CL_CLEAR = id(0x303);
const CL_APPEAL = id(0x304);
const CL_C14 = id(0x305);
const CL_FAIL = id(0x306);
const CL_INVALID = id(0x307);
const CL_SEEDED = id(0x308);
const CL_MEMBERS = id(0x309);
const CL_APPEAL2 = id(0x30a);
const CL_IDEM = id(0x30b);
const CL_VALIDATION = id(0x30c);
const CL_HOLDER = id(0x30d);
const CL_HOLDER2 = id(0x30e);
const CL_ENTRY = id(0x30f);
const CL_COMPENSATE = id(0x310);
const CL_NOSTORE = id(0x311);
const CL_COMMANDER = id(0x312);
const CL_IR01 = id(0x313);
const CL_RACE = id(0x314);
const CL_IR07 = id(0x315);
const CL_IR08 = id(0x316);
const CL_IR11 = id(0x317);
const CL_IR20 = id(0x318);
const CL_GRAPH_OLD = id(0x319);
const CL_GRAPH_EMPTY = id(0x31a);
const CL_GRAPH_WIDE = id(0x31b);
const CL_GRAPH_EDGE_NOW = id(0x31c);
const CL_GRAPH_EDGE_SOON = id(0x31d);

const A = (n: number) => id(0x1000 + n);
const HOLDER = id(0x1500);
const REVEAL_REASON = '수사기관 요청 확인';
const T1 = id(0x1601);
const T2 = id(0x1602);
const T_IR20 = id(0x1603);
const T_IR20B = id(0x1604);

const CASE_SEEDED = id(0x400);
const CASE_CLEAR = id(0x401);
const CASE_IR08 = id(0x402);
const CASE_IR20 = id(0x403);
const CASE_GRAPH_OLD = id(0x404);
const CASE_GRAPH_EMPTY = id(0x405);
const CASE_GRAPH_WIDE = id(0x406);
const CASE_GRAPH_EDGE_NOW = id(0x407);
const CASE_GRAPH_EDGE_SOON = id(0x408);

type Req = { statusCode: number; payload: string; headers: Record<string, string | string[] | undefined> };
const json = (r: Req) => (r.payload === '' ? {} : (JSON.parse(r.payload) as Record<string, unknown>));
/** 오류 이름. 계약의 주소 꼴(ADR-0723)이 아니면 받은 글을 그대로 준다 */
const typeOf = (r: Req) => String(json(r).type ?? '').replace('https://peaket.example/problems/', '');

const scheduleMap = new Map<string, { opensAtMs: number; saleEndsAtMs: number; entryOpensAtMs: number | null; entryClosedAtMs: number | null }>([
  [EVENT, { opensAtMs: SHOW - 7 * DAY, saleEndsAtMs: SALE_ENDS, entryOpensAtMs: SHOW, entryClosedAtMs: SHOW + 3 * HOUR }],
  [EVENT_RETRY, { opensAtMs: SHOW - 7 * DAY, saleEndsAtMs: SALE_ENDS, entryOpensAtMs: SHOW, entryClosedAtMs: SHOW + 3 * HOUR }],
  [EVENT_MANUAL, { opensAtMs: SHOW - 7 * DAY, saleEndsAtMs: SALE_ENDS, entryOpensAtMs: SHOW, entryClosedAtMs: SHOW + 3 * HOUR }],
  [EVENT_RUNNING, { opensAtMs: SHOW - 7 * DAY, saleEndsAtMs: SALE_ENDS, entryOpensAtMs: SHOW, entryClosedAtMs: SHOW + 3 * HOUR }],
  [EVENT_VERIFY, { opensAtMs: SHOW - 7 * DAY, saleEndsAtMs: SALE_ENDS, entryOpensAtMs: SHOW, entryClosedAtMs: SHOW + 3 * HOUR }],
  [EVENT_EMPTY, { opensAtMs: SHOW - 7 * DAY, saleEndsAtMs: SALE_ENDS, entryOpensAtMs: SHOW, entryClosedAtMs: SHOW + 3 * HOUR }],
  // 40일 전 공연: 원천 보존(공연일 + 30일)이 지났다
  [EVENT_OLD, { opensAtMs: NOW - 41 * DAY, saleEndsAtMs: NOW - 40 * DAY - 24 * HOUR, entryOpensAtMs: NOW - 40 * DAY, entryClosedAtMs: NOW - 40 * DAY + 3 * HOUR }],
  // 연결 그래프 시험용: 보존이 지난 회차와 빈·넓은 사건
  [EVENT_GRAPH_OLD, { opensAtMs: NOW - 41 * DAY, saleEndsAtMs: NOW - 40 * DAY - 24 * HOUR, entryOpensAtMs: NOW - 40 * DAY, entryClosedAtMs: NOW - 40 * DAY + 3 * HOUR }],
  [EVENT_GRAPH_EMPTY, { opensAtMs: SHOW - 7 * DAY, saleEndsAtMs: SALE_ENDS, entryOpensAtMs: SHOW, entryClosedAtMs: SHOW + 3 * HOUR }],
  [EVENT_GRAPH_WIDE, { opensAtMs: SHOW - 7 * DAY, saleEndsAtMs: SALE_ENDS, entryOpensAtMs: SHOW, entryClosedAtMs: SHOW + 3 * HOUR }],
  // 보존 = 판매 끝 + 31일. NOW와 정확히 같으면 지났고(410), 1ms 남으면 아직이다(200)
  [EVENT_GRAPH_EDGE_NOW, { opensAtMs: NOW - 40 * DAY, saleEndsAtMs: NOW - 31 * DAY, entryOpensAtMs: NOW - 30 * DAY, entryClosedAtMs: NOW - 30 * DAY + 3 * HOUR }],
  [EVENT_GRAPH_EDGE_SOON, { opensAtMs: NOW - 40 * DAY, saleEndsAtMs: NOW - 31 * DAY + 1, entryOpensAtMs: NOW - 30 * DAY, entryClosedAtMs: NOW - 30 * DAY + 3 * HOUR }],
]);
const schedule: SaleScheduleSource = { get: async (eventId: string) => scheduleMap.get(eventId) };

class FakeLocks implements TransferLocks {
  readonly sets: Array<{ caseId: string; eventId: string; accountIds: readonly string[]; version: number; expiresAtMs: number }> = [];
  readonly releases: Array<{ caseId: string; eventId: string; accountIds: readonly string[]; version: number }> = [];
  /** ticket-svc fraud_transfer_lock 행과 같은 계정별 상태. 더 큰 판만 반영한다 */
  readonly accountLocks = new Map<string, { locked: boolean; version: number; expiresAtMs: number }>();
  /** ticket.fraud_lock_version 규칙과 같은 표별 상태. 같은 판·옛 판은 UNCHANGED다 */
  readonly ticketLocks = new Map<string, { caseId: string; locked: boolean; version: number }>();
  readonly ticketsByCase = new Map<string, Set<string>>();
  readonly holdersByCase = new Map<string, Array<{ accountId: string; ticketIds: string[] }>>();
  holdersNext: Array<{ accountId: string; ticketIds: string[] }> | undefined;
  failNextSet = false;
  failNextRelease = false;

  #accountKey(caseId: string, accountId: string): string {
    return `${caseId}:${accountId}`;
  }
  #applyAccount(caseId: string, accountId: string, version: number, locked: boolean, expiresAtMs: number): void {
    const key = this.#accountKey(caseId, accountId);
    const existing = this.accountLocks.get(key);
    if (!existing) {
      if (locked) this.accountLocks.set(key, { locked: true, version, expiresAtMs });
      return;
    }
    if (version > existing.version) this.accountLocks.set(key, { locked, version, expiresAtMs });
  }
  #applyTicket(caseId: string, ticketId: string, version: number, locked: boolean): void {
    const existing = this.ticketLocks.get(ticketId);
    if (!existing) {
      if (locked) this.ticketLocks.set(ticketId, { caseId, locked: true, version });
      return;
    }
    if (existing.caseId === caseId && version > existing.version) this.ticketLocks.set(ticketId, { caseId, locked, version });
  }
  accountLock(caseId: string, accountId: string) {
    return this.accountLocks.get(this.#accountKey(caseId, accountId));
  }
  ticketLock(ticketId: string) {
    return this.ticketLocks.get(ticketId);
  }

  async set(i: { caseId: string; eventId: string; accountIds: readonly string[]; version: number; expiresAtMs: number; actedBy: string }) {
    if (this.failNextSet) {
      this.failNextSet = false;
      throw new Error('ticket-svc SetTransferLock 시간 초과');
    }
    this.sets.push(i);
    const holders = this.holdersNext ?? this.holdersByCase.get(i.caseId) ?? [
      { accountId: HOLDER, ticketIds: [T1] },
      { accountId: HOLDER, ticketIds: [T2] },
    ];
    this.holdersNext = undefined;
    this.holdersByCase.set(i.caseId, holders);
    for (const accountId of [...i.accountIds].sort()) this.#applyAccount(i.caseId, accountId, i.version, true, i.expiresAtMs);
    const tickets = this.ticketsByCase.get(i.caseId) ?? new Set<string>();
    for (const h of holders) {
      for (const t of h.ticketIds) {
        tickets.add(t);
        this.#applyTicket(i.caseId, t, i.version, true);
      }
    }
    this.ticketsByCase.set(i.caseId, tickets);
    return {
      lockedTicketCount: 18,
      withdrawnOfferCount: 2,
      holders,
    };
  }
  async release(i: { caseId: string; eventId: string; accountIds: readonly string[]; version: number; actedBy: string }) {
    if (this.failNextRelease) {
      this.failNextRelease = false;
      throw new Error('ticket-svc SetTransferLock 해제 시간 초과');
    }
    this.releases.push(i);
    for (const accountId of [...i.accountIds].sort()) this.#applyAccount(i.caseId, accountId, i.version, false, 0);
    for (const t of this.ticketsByCase.get(i.caseId) ?? []) this.#applyTicket(i.caseId, t, i.version, false);
  }
}

/** 저장 실패를 한 번 주입하는 저장소(TR-06). 잠금 성공 뒤 저장이 깨지면 잠금을 풀어야 한다 */
class ToggleStore extends MemoryInvestigationStore {
  failNextUpdate = false;
  raceNextFor: string | undefined;
  onRace: ((caseId: string) => Promise<void>) | undefined;
  constructor(auditAppend?: (r: AuditRecord) => Promise<void>) {
    super(auditAppend);
  }
  override async updateCase(...args: any[]): Promise<Awaited<ReturnType<MemoryInvestigationStore['updateCase']>>> {
    const [c] = args;
    if (this.raceNextFor && c.caseId === this.raceNextFor) {
      this.raceNextFor = undefined;
      await this.onRace?.(c.caseId);
      return { ok: false };
    }
    if (this.failNextUpdate) {
      this.failNextUpdate = false;
      throw new Error('ops DB 저장 실패');
    }
    return (super.updateCase as (...a: any[]) => Promise<Awaited<ReturnType<MemoryInvestigationStore['updateCase']>>>)(...args);
  }
}

/** 감사 체인 실패를 한 번 주입한다(IR-11). 사건 변경과 감사가 같은 트랜잭션이면 변경도 남지 않아야 한다 */
class ToggleAudit extends MemoryAuditChain {
  failNext = false;
  override async append(record: AuditRecord): Promise<void> {
    if (this.failNext) {
      this.failNext = false;
      throw new Error('audit chain down');
    }
    return super.append(record);
  }
}

class FakeRunner implements FraudForensicsRunner {
  readonly calls: Array<{ eventId: string; generation: number; attempt: number; snapshotVersion: number; ruleVersion: string }> = [];
  constructor(private readonly mode: 'fail' | 'ok') {}
  async run(i: { eventId: string; generation: number; attempt: number; snapshotVersion: number; ruleVersion: string }) {
    this.calls.push(i);
    return this.mode === 'fail'
      ? { ok: false as const, error: Object.assign(new Error('조사 원천 읽기 실패'), { code: 'ETIMEDOUT' }) }
      : { ok: true as const, resultFingerprint: hex('e'), clusterCount: 2 };
  }
}

class FakeNotifier implements FraudNotifier {
  readonly holders: Array<{ eventId: string; caseId: string; accountId: string; ticketIds: readonly string[]; dueAtMs: number }> = [];
  failNext = false;
  async holderNotice(i: { eventId: string; caseId: string; accountId: string; ticketIds: readonly string[]; dueAtMs: number }) {
    if (this.failNext) {
      this.failNext = false;
      throw new Error('notify-svc 발송 실패');
    }
    this.holders.push(i);
  }
}

class FakeLabels implements FraudLabels {
  readonly calls: Array<{ eventId: string; caseId: string; accountIds: readonly string[]; label: 'HUMAN' | 'BOT' }> = [];
  async apply(i: { eventId: string; caseId: string; accountIds: readonly string[]; label: 'HUMAN' | 'BOT' }) {
    this.calls.push(i);
  }
}

class FakeAlerts implements FraudAlerts {
  readonly calls: Array<{ eventId: string; version: number; severity: 'SEV2' | 'SEV3'; kind: string }> = [];
  async raise(i: { eventId: string; version: number; severity: 'SEV2' | 'SEV3'; kind: string }) {
    this.calls.push(i);
  }
}

class FakeAccess implements InvestigationAccessLog {
  readonly records: Array<Record<string, unknown>> = [];
  async record(i: Record<string, unknown>) {
    this.records.push(i);
  }
}

class FakeEvents implements FraudOpsEventSink {
  readonly lines: any[] = [];
  emit(i: any) {
    this.lines.push(i);
  }
}

class FakeVerifier implements SnapshotVerifier {
  mismatchFor: string | undefined;
  async verify(s: FraudSnapshotRecord) {
    return s.eventId === this.mismatchFor ? { ok: false, mismatchedTables: ['inv_step'] } : { ok: true, mismatchedTables: [] };
  }
}

const audit = new ToggleAudit();
const store = new ToggleStore((r) => audit.append(r));
const locks = new FakeLocks();
const notifier = new FakeNotifier();
const labels = new FakeLabels();
const alerts = new FakeAlerts();
const access = new FakeAccess();
const events = new FakeEvents();
const verifier = new FakeVerifier();
const graphFake = {
  fail: null as Error | null,
  graphCalls: 0,
  revealCalls: 0,
  /** 케이스별 IP 점 50개. IP 원문 50개 경계를 본다 */
  wideNodes: Array.from({ length: 50 }, (_, i) => ({ nodeId: `w-ip-${i + 1}`, kind: 'IP' as const, label: '198.51.100.0/24', inCluster: false })),
  async graph(target: unknown) {
    graphFake.graphCalls += 1;
    const caseId = typeof target === 'string' ? target : String((target as { caseId?: unknown }).caseId ?? '');
    if (graphFake.fail) throw graphFake.fail;
    if (caseId === CASE_GRAPH_EMPTY) return { nodes: [], edges: [], truncated: false };
    if (caseId === CASE_GRAPH_WIDE) return { nodes: graphFake.wideNodes, edges: [], truncated: false };
    return {
      nodes: [
        { nodeId: 'n-acc', kind: 'ACCOUNT' as const, label: A(60), inCluster: true },
        { nodeId: 'n-ip', kind: 'IP' as const, label: '203.0.113.0/24', inCluster: true },
        { nodeId: 'n-dev', kind: 'DEVICE' as const, label: 'abcd1234', inCluster: false },
      ],
      edges: [{ from: 'n-acc', to: 'n-ip', kind: 'IP', firstSeenAt: iso(NOW - DAY), lastSeenAt: iso(NOW), count: 2 }],
      truncated: false,
    };
  },
  async revealIps(_target: unknown, nodeIds: readonly string[]) {
    graphFake.revealCalls += 1;
    return nodeIds.map((nodeId) => ({ nodeId, ip: nodeId.startsWith('w-ip-') ? `198.51.100.${nodeId.slice(5)}` : nodeId === 'n-ip' ? '203.0.113.45' : '203.0.113.46' }));
  },
};
/** IP 원문 하루 한도 대역. 기본은 허용하고 시험이 denyNext로 거절을 흉내 낸다 */
const graphLimiterFake = {
  denyNext: null as { retryAfterSeconds: number } | null,
  calls: [] as Array<{ accountId: string; points: number; nowMs: number }>,
  async take(o: { accountId: string; points: number; nowMs: number }) {
    graphLimiterFake.calls.push({ ...o });
    if (graphLimiterFake.denyNext) return { allowed: false as const, retryAfterSeconds: graphLimiterFake.denyNext.retryAfterSeconds };
    return { allowed: true as const };
  },
};
const admin = new FakeAdminIdentity();
const identity = new FakeIdentity();
const clock = fakeClock({ now: NOW });
let svc: Awaited<ReturnType<typeof createService>>;
let seq = 0;
const newId = () => `0194b201-0000-7000-8000-${String(++seq).padStart(12, '0')}`;

const memberOf = (accountId: string, o: Partial<FraudClusterMemberRecord> = {}): FraudClusterMemberRecord => ({
  accountId,
  ticketCount: 9,
  signals: ['LINK_GRAPH'],
  addedBy: 'SYSTEM',
  removedAtMs: null,
  appealResult: 'NOT_REQUESTED',
  appealDueAtMs: null,
  lockExpiresAtMs: null,
  ...o,
});

const clusterOf = (clusterId: string, accounts: readonly string[], o: Partial<FraudClusterRecord> = {}): FraudClusterRecord => ({
  clusterId,
  eventId: EVENT,
  generation: 1,
  scoreBand: 'HIGH',
  accountCount: accounts.length,
  purchaseCount: accounts.length * 9,
  limitPerPerson: 4,
  sharedAttributes: ['PAYMENT_METHOD'],
  signals: ['LINK_GRAPH'],
  snapshotVersion: 1,
  createdAtMs: NOW - HOUR,
  members: accounts.map((a) => memberOf(a)),
  ...o,
});

const runOf = (eventId: string, o: Partial<FraudRunRecord> = {}): FraudRunRecord => ({
  eventId,
  generation: 1,
  attempt: 1,
  trigger: 'SCHEDULED',
  snapshotVersion: 1,
  ruleVersion: 'fraud-rules-v1',
  status: 'DONE',
  failureReason: null,
  resultFingerprint: hex('c'),
  clusterCount: 5,
  startedAtMs: NOW - 2 * HOUR,
  finishedAtMs: NOW - HOUR,
  ...o,
});

const snapshotOf = (eventId: string, o: Partial<FraudSnapshotRecord> = {}): FraudSnapshotRecord => ({
  eventId,
  version: 1,
  frozenAtMs: NOW - HOUR,
  invHash: hex('b'),
  prevHash: null,
  tableHashes: { inv_request: hex('1'), inv_step: hex('2'), inv_behavior: hex('3'), inv_link: hex('4') },
  rowCounts: { inv_request: 10, inv_step: 20, inv_behavior: 30, inv_link: 40 },
  rangeFromMs: null,
  late: false,
  verifyStatus: null,
  verifiedAtMs: null,
  ...o,
});

const caseOf = (o: Partial<FraudCaseRecord> = {}): FraudCaseRecord => ({
  caseId: newId(),
  eventId: EVENT,
  clusterId: CL_SEEDED,
  status: 'INVESTIGATING',
  reasonCategory: 'MACRO_BOT',
  assigneeId: id(0x900),
  cancelDeadlineAtMs: CANCEL,
  appealDueAtMs: null,
  approvalId: null,
  investigatorOpinion: null,
  outcomeLabel: null,
  version: 1,
  createdAtMs: NOW - HOUR,
  closedAtMs: null,
  members: [memberOf(A(20)), memberOf(A(21)), memberOf(A(22))],
  events: [{ seq: 1, kind: 'CREATED', actorId: id(0x900), note: null, detail: null, occurredAtMs: NOW - HOUR }],
  ...o,
});

beforeAll(async () => {
  await store.putSnapshot(snapshotOf(EVENT));
  await store.putRun(runOf(EVENT));
  await store.putClusters(EVENT, 1, [
    clusterOf(CL_MAIN, [A(1), A(2), A(3)], { purchaseCount: 27, createdAtMs: NOW - 10 * 60_000 }),
    clusterOf(CL_PATCH, [A(4), A(5), A(6)], { purchaseCount: 18 }),
    clusterOf(CL_CLEAR, [A(7), A(8), A(9)], { purchaseCount: 12 }),
    clusterOf(CL_APPEAL, [A(10), A(11), A(12)], { purchaseCount: 9 }),
    clusterOf(CL_C14, [A(13), A(14), A(15)], { purchaseCount: 9 }),
    clusterOf(CL_FAIL, [A(16), A(17), A(18)], { purchaseCount: 9 }),
    clusterOf(CL_INVALID, [A(19)], { purchaseCount: 1, scoreBand: 'LOW' }),
    clusterOf(CL_SEEDED, [A(20), A(21), A(22)], { purchaseCount: 27 }),
    clusterOf(CL_MEMBERS, [A(23), A(24), A(25)], { purchaseCount: 18 }),
    clusterOf(CL_APPEAL2, [A(26), A(27), A(28)], { purchaseCount: 9 }),
    clusterOf(CL_IDEM, [A(30), A(31)], { purchaseCount: 9 }),
    clusterOf(CL_VALIDATION, [A(32), A(33), A(34)], { purchaseCount: 9 }),
    clusterOf(CL_HOLDER, [A(40), A(41)], { purchaseCount: 9 }),
    clusterOf(CL_HOLDER2, [A(42), A(43)], { purchaseCount: 9 }),
    clusterOf(CL_ENTRY, [A(44)], { purchaseCount: 1, scoreBand: 'LOW' }),
    clusterOf(CL_COMPENSATE, [A(45)], { purchaseCount: 1, scoreBand: 'LOW' }),
    clusterOf(CL_NOSTORE, [A(46)], { purchaseCount: 1, scoreBand: 'LOW' }),
    clusterOf(CL_COMMANDER, [A(47)], { purchaseCount: 1, scoreBand: 'LOW' }),
    clusterOf(CL_IR01, [A(48), A(49)], { purchaseCount: 9 }),
    clusterOf(CL_RACE, [A(52)], { purchaseCount: 9, scoreBand: 'LOW' }),
    clusterOf(CL_IR07, [A(53)], { purchaseCount: 9, scoreBand: 'LOW' }),
    clusterOf(CL_IR08, [A(50), A(51)], { purchaseCount: 9, scoreBand: 'LOW' }),
    clusterOf(CL_IR11, [A(54)], { purchaseCount: 9, scoreBand: 'LOW' }),
    clusterOf(CL_IR20, [A(55), A(56)], { purchaseCount: 9, scoreBand: 'LOW' }),
  ], 'fraud-rules-v1');
  await store.putCase(caseOf({ caseId: CASE_SEEDED, clusterId: CL_SEEDED }));
  await store.putCase(
    caseOf({
      caseId: CASE_IR08,
      clusterId: CL_IR08,
      status: 'APPEAL_PENDING',
      version: 2,
      appealDueAtMs: NOW + 2 * DAY,
      members: [A(50), A(51)].map((a) => memberOf(a, { appealResult: 'SUBMITTED', appealDueAtMs: NOW + 2 * DAY, lockExpiresAtMs: NOW + 14 * DAY })),
      events: [
        { seq: 1, kind: 'CREATED', actorId: id(0x900), note: null, detail: null, occurredAtMs: NOW - HOUR },
        { seq: 2, kind: 'APPEAL_REQUESTED', actorId: id(0x900), note: null, detail: null, occurredAtMs: NOW - HOUR },
      ],
    }),
  );
  await store.putCase(
    caseOf({
      caseId: CASE_IR20,
      clusterId: CL_IR20,
      status: 'APPEAL_PENDING',
      version: 2,
      appealDueAtMs: NOW + 2 * DAY,
      members: [A(55), A(56)].map((a) => memberOf(a, { appealResult: 'SUBMITTED', appealDueAtMs: NOW + 2 * DAY, lockExpiresAtMs: NOW + 14 * DAY })),
      events: [
        { seq: 1, kind: 'CREATED', actorId: id(0x900), note: null, detail: null, occurredAtMs: NOW - HOUR },
        { seq: 2, kind: 'APPEAL_REQUESTED', actorId: id(0x900), note: null, detail: null, occurredAtMs: NOW - HOUR },
      ],
    }),
  );
  await store.putCase(
    caseOf({
      caseId: CASE_CLEAR,
      clusterId: CL_CLEAR,
      status: 'APPEAL_PENDING',
      version: 2,
      appealDueAtMs: NOW + 2 * DAY,
      members: [A(7), A(8), A(9)].map((a) => memberOf(a, { appealResult: 'SUBMITTED', appealDueAtMs: NOW + 2 * DAY, lockExpiresAtMs: NOW + 14 * DAY })),
      events: [
        { seq: 1, kind: 'CREATED', actorId: id(0x900), note: null, detail: null, occurredAtMs: NOW - HOUR },
        { seq: 2, kind: 'APPEAL_REQUESTED', actorId: id(0x900), note: null, detail: null, occurredAtMs: NOW - HOUR },
      ],
    }),
  );
  // SCR-071 연결 그래프: 보존 지남·빈 원천·IP 점 50개 경계용 사건
  await store.putClusters(EVENT_GRAPH_OLD, 1, [clusterOf(CL_GRAPH_OLD, [A(70)], { eventId: EVENT_GRAPH_OLD, purchaseCount: 1, scoreBand: 'LOW' })], 'fraud-rules-v1');
  await store.putClusters(EVENT_GRAPH_EMPTY, 1, [clusterOf(CL_GRAPH_EMPTY, [A(71)], { eventId: EVENT_GRAPH_EMPTY, purchaseCount: 1, scoreBand: 'LOW' })], 'fraud-rules-v1');
  await store.putClusters(EVENT_GRAPH_WIDE, 1, [clusterOf(CL_GRAPH_WIDE, [A(72)], { eventId: EVENT_GRAPH_WIDE, purchaseCount: 1, scoreBand: 'LOW' })], 'fraud-rules-v1');
  await store.putClusters(EVENT_GRAPH_EDGE_NOW, 1, [clusterOf(CL_GRAPH_EDGE_NOW, [A(73)], { eventId: EVENT_GRAPH_EDGE_NOW, purchaseCount: 1, scoreBand: 'LOW' })], 'fraud-rules-v1');
  await store.putClusters(EVENT_GRAPH_EDGE_SOON, 1, [clusterOf(CL_GRAPH_EDGE_SOON, [A(74)], { eventId: EVENT_GRAPH_EDGE_SOON, purchaseCount: 1, scoreBand: 'LOW' })], 'fraud-rules-v1');
  await store.putCase(caseOf({ caseId: CASE_GRAPH_OLD, clusterId: CL_GRAPH_OLD, eventId: EVENT_GRAPH_OLD, members: [memberOf(A(70))] }));
  await store.putCase(caseOf({ caseId: CASE_GRAPH_EMPTY, clusterId: CL_GRAPH_EMPTY, eventId: EVENT_GRAPH_EMPTY, members: [memberOf(A(71))] }));
  await store.putCase(caseOf({ caseId: CASE_GRAPH_WIDE, clusterId: CL_GRAPH_WIDE, eventId: EVENT_GRAPH_WIDE, members: [memberOf(A(72))] }));
  await store.putCase(caseOf({ caseId: CASE_GRAPH_EDGE_NOW, clusterId: CL_GRAPH_EDGE_NOW, eventId: EVENT_GRAPH_EDGE_NOW, members: [memberOf(A(73))] }));
  await store.putCase(caseOf({ caseId: CASE_GRAPH_EDGE_SOON, clusterId: CL_GRAPH_EDGE_SOON, eventId: EVENT_GRAPH_EDGE_SOON, members: [memberOf(A(74))] }));
  for (const run of [
    runOf(EVENT_RETRY, { status: 'FAILED', failureReason: 'TIMEOUT', resultFingerprint: null, clusterCount: null, attempt: 1 }),
    runOf(EVENT_MANUAL, { status: 'FAILED', failureReason: 'OTHER', resultFingerprint: null, clusterCount: null, attempt: 4 }),
    runOf(EVENT_RUNNING, { status: 'RUNNING', finishedAtMs: null, resultFingerprint: null, clusterCount: null }),
    runOf(EVENT_OLD, { status: 'FAILED', failureReason: 'TIMEOUT', resultFingerprint: null, clusterCount: null, attempt: 4 }),
    runOf(EVENT_VERIFY),
  ]) {
    await store.putRun(run);
  }
  await store.putSnapshot(snapshotOf(EVENT_VERIFY));

  svc = await createService({
    name: 'ops-svc-investigations',
    module: AppModule.register({
      memory: true,
      auditChain: audit,
      adminAccounts: { identity: admin },
      investigations: {
        store,
        schedule,
        locks,
        notifier,
        labels,
        alerts,
        access,
        events,
        verifier,
        graph: graphFake,
        graphLimiter: graphLimiterFake,
        now: () => clock.now(),
      },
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
  o: { body?: unknown; idem?: string | null; ifMatch?: string } = {},
): Promise<Req> =>
  svc.http.inject({
    method,
    url,
    headers: {
      ...headers,
      ...(method === 'GET' ? {} : { 'content-type': 'application/json' }),
      ...(o.idem === undefined ? {} : o.idem === null ? {} : { 'idempotency-key': o.idem }),
      ...(o.ifMatch ? { 'if-match': o.ifMatch } : {}),
    },
    ...(o.body === undefined ? {} : { payload: JSON.stringify(o.body) }),
  }) as unknown as Promise<Req>;

/** 조사관 지정을 붙인 계정 하나. 매번 새 계정이라 시험끼리 섞이지 않는다 */
const investigator = (designations: Array<'FRAUD_INVESTIGATOR' | 'PSEUDONYM_HANDLER'> = ['FRAUD_INVESTIGATOR'], role: 'commander' | 'cs_lead' = 'cs_lead') => {
  const who = identity.ops(role);
  admin.seed({ adminAccountId: who['x-user-id']!, role, designations });
  return who;
};

/** 조사 경로 아홉. 권한 시험은 모두 같은 본문·키를 쓴다 */
const investigationCalls = (who: Record<string, string>): Array<Promise<Req>> => [
  send('GET', `/v1/ops/events/${EVENT}/fraud-overview`, who),
  send('POST', `/v1/ops/events/${EVENT}/fraud-cluster-runs`, who, { idem: randomUUID() }),
  send('GET', `/v1/ops/fraud-clusters?eventId=${EVENT}`, who),
  send('GET', `/v1/ops/fraud-clusters/${CL_MAIN}`, who),
  send('POST', '/v1/ops/fraud-cases', who, { idem: randomUUID(), body: { clusterId: CL_MAIN, reasonCategory: 'MACRO_BOT' } }),
  send('GET', `/v1/ops/fraud-cases?eventId=${EVENT}`, who),
  send('GET', `/v1/ops/fraud-cases/${CASE_SEEDED}`, who),
  send('PATCH', `/v1/ops/fraud-cases/${CASE_SEEDED}`, who, { body: { note: 'x' }, ifMatch: '"1"' }),
  send('POST', `/v1/ops/fraud-cases/${CASE_SEEDED}/appeal-requests`, who, {
    idem: randomUUID(),
    body: { accountIds: [A(20)], reasonCategories: ['MACRO_BOT'], dueAt: iso(NOW + 2 * DAY) },
  }),
];

const expectNoStore = (r: Req): void => {
  expect(r.headers['cache-control'], r.payload).toBe('no-store');
};

const createCase = (who: Record<string, string>, clusterId: string, reasonCategory = 'MACRO_BOT') =>
  send('POST', '/v1/ops/fraud-cases', who, { idem: randomUUID(), body: { clusterId, reasonCategory } });

describe('F-04-12 조사 HTTP', () => {
  test('FX-T16 ② AZ-T15 ② [ASVS v5.0.0-8.2.1] 지정 없는 commander·cs_lead는 조사 경로 전부가 403 investigator-required이고 접속기록에 남는다', async () => {
    const commander = identity.ops('commander');
    admin.seed({ adminAccountId: commander['x-user-id']!, role: 'commander', designations: [] });
    const csLead = identity.ops('cs_lead');
    admin.seed({ adminAccountId: csLead['x-user-id']!, role: 'cs_lead', designations: [] });
    for (const who of [commander, csLead]) {
      const before = access.records.length;
      for (const r of await Promise.all(investigationCalls(who))) {
        expect(r.statusCode, r.payload).toBe(403);
        expect(typeOf(r), r.payload).toMatch(/investigator-required$/);
        expectNoStore(r);
      }
      expect(access.records.length, '거절도 접속기록에 남는다').toBeGreaterThanOrEqual(before + 9);
      expect(access.records.slice(before).every((x) => x.outcome === 'DENIED')).toBe(true);
    }
  });

  test('FX-T16 ③ C-T63 ② [ASVS v5.0.0-8.2.1] operator·viewer·cs_agent는 조사 경로 아홉이 모두 403이고 접속기록에 남는다', async () => {
    for (const role of ['operator', 'viewer', 'cs_agent'] as const) {
      const who = identity.ops(role);
      admin.seed({ adminAccountId: who['x-user-id']!, role, designations: [] });
      const before = access.records.length;
      for (const r of await Promise.all(investigationCalls(who))) {
        expect(r.statusCode, `${role} ${r.payload}`).toBe(403);
      }
      expect(access.records.length, `${role} 접속기록`).toBeGreaterThanOrEqual(before + 9);
      expect(access.records.slice(before).every((x) => x.outcome === 'DENIED'), role).toBe(true);
    }
  });

  test('C-T63 ⑤ FX-T16 ④ I-T66 ⑧ [ASVS v5.0.0-8.3.3] 지정된 cs_lead는 조사 경로를 쓰고 지정을 거두면 다음 요청부터 403이다', async () => {
    const who = investigator(['FRAUD_INVESTIGATOR'], 'cs_lead');
    const before = admin.calls.filter((c) => c.startsWith(`designations:${who['x-user-id']}`)).length;
    const ok = await send('GET', `/v1/ops/events/${EVENT}/fraud-overview`, who);
    expect(ok.statusCode, ok.payload).toBe(200);
    expect(json(ok).eventId).toBe(EVENT);
    expect(admin.calls.filter((c) => c.startsWith(`designations:${who['x-user-id']}`)).length).toBe(before + 1);
    admin.seed({ adminAccountId: who['x-user-id']!, role: 'cs_lead', designations: [] });
    const denied = await send('GET', `/v1/ops/events/${EVENT}/fraud-overview`, who);
    expect(denied.statusCode).toBe(403);
    expect(typeOf(denied)).toMatch(/investigator-required$/);
    expect(admin.calls.filter((c) => c.startsWith(`designations:${who['x-user-id']}`)).length).toBe(before + 2);
  });

  test('FX-T16 ⑤ 조사관과 가명정보 취급자 지정을 함께 가진 계정은 403이다', async () => {
    const who = investigator(['FRAUD_INVESTIGATOR', 'PSEUDONYM_HANDLER'], 'commander');
    const r = await send('GET', `/v1/ops/events/${EVENT}/fraud-overview`, who);
    expect(r.statusCode).toBe(403);
    expect(typeOf(r)).toMatch(/investigator-required$/);
  });

  test('FX-T16 ⑧ [ASVS v5.0.0-8.2.1] 지정된 commander도 조사 경로를 쓴다', async () => {
    const who = investigator(['FRAUD_INVESTIGATOR'], 'commander');
    const overview = await send('GET', `/v1/ops/events/${EVENT}/fraud-overview`, who);
    expect(overview.statusCode, overview.payload).toBe(200);
    expectNoStore(overview);
    const created = await createCase(who, CL_COMMANDER);
    expect(created.statusCode, created.payload).toBe(201);
    expect(json(created).assigneeId).toBe(who['x-user-id']);
  });

  test('FX-T16 ⑨ C-T63 ④ [ASVS v5.0.0-8.3.3] [ASVS v5.0.0-16.5.3] identity가 답하지 못하면 지정이 없는 것으로 보고 403 investigator-required이며 거절이 남는다', async () => {
    const who = investigator(['FRAUD_INVESTIGATOR'], 'commander');
    admin.fail = { method: 'designations', problem: new AdminAccountProblem('authz-unavailable', { detail: 'identity 응답 없음' }) };
    const r = await send('GET', `/v1/ops/events/${EVENT}/fraud-overview`, who);
    expect(r.statusCode).toBe(403);
    expect(typeOf(r)).toMatch(/investigator-required$/);
    expect(access.records.at(-1)).toMatchObject({ accountId: who['x-user-id'], outcome: 'DENIED' });
    // 다음 요청은 다시 된다(실패가 캐시되지 않는다)
    expect((await send('GET', `/v1/ops/events/${EVENT}/fraud-overview`, who)).statusCode).toBe(200);
  });

  test('FX-T16 ⑥ 두 조사관이 같은 사건을 같은 판으로 고치면 늦은 쪽이 412이고 If-Match가 없으면 428이다 [ASVS v5.0.0-2.3.4]', async () => {
    const one = investigator();
    const created = await createCase(one, CL_PATCH);
    expect(created.statusCode, created.payload).toBe(201);
    const caseId = json(created).caseId as string;
    const missing = await send('PATCH', `/v1/ops/fraud-cases/${caseId}`, one, { body: { note: '판 없이' } });
    expect(missing.statusCode).toBe(428);
    expect(typeOf(missing)).toMatch(/precondition-required$/);
    const first = await send('PATCH', `/v1/ops/fraud-cases/${caseId}`, one, { body: { note: '첫 수정' }, ifMatch: '"1"' });
    expect(first.statusCode, first.payload).toBe(200);
    expect(first.headers.etag).toBe('"2"');
    const other = investigator();
    const late = await send('PATCH', `/v1/ops/fraud-cases/${caseId}`, other, { body: { note: '늦은 수정' }, ifMatch: '"1"' });
    expect(late.statusCode).toBe(412);
    expect(typeOf(late)).toMatch(/precondition-failed$/);
  });

  test('FX-T12 ⑪ 묶음에서 사건을 만들면 201과 Location을 주고 담당자가 되며 같은 묶음은 409다', async () => {
    const who = investigator();
    const r = await createCase(who, CL_MAIN);
    expect(r.statusCode, r.payload).toBe(201);
    expect(r.headers.location).toMatch(/^\/v1\/ops\/fraud-cases\//);
    const body = json(r);
    expect(body).toMatchObject({
      eventId: EVENT,
      clusterId: CL_MAIN,
      status: 'INVESTIGATING',
      assigneeId: who['x-user-id'],
      accountCount: 3,
      ticketCount: 27,
      version: 1,
      cancelDeadlineAt: iso(CANCEL),
    });
    expect((body.events as Array<Record<string, unknown>>)[0]).toMatchObject({ seq: 1, kind: 'CREATED', actorId: who['x-user-id'] });
    expect((body.members as Array<Record<string, unknown>>).map((m) => m.accountId)).toEqual([A(1), A(2), A(3)]);
    const dup = await createCase(investigator(), CL_MAIN);
    expect(dup.statusCode).toBe(409);
    expect(typeOf(dup)).toMatch(/fraud-case-exists$/);
  });

  test('FX-T12 ⑫ 사건 목록과 상세는 상태·회차로 거르고 ETag는 사건 판이다', async () => {
    const who = investigator();
    const created = await createCase(who, CL_INVALID);
    expect(created.statusCode, created.payload).toBe(201);
    const caseId = json(created).caseId as string;
    const list = await send('GET', `/v1/ops/fraud-cases?eventId=${EVENT}&status=INVESTIGATING`, who);
    expect(list.statusCode, list.payload).toBe(200);
    expectNoStore(list);
    const listed = json(list).items as Array<Record<string, unknown>>;
    expect(listed.some((c) => c.caseId === caseId)).toBe(true);
    expect(listed.every((c) => c.status === 'INVESTIGATING')).toBe(true);
    expect(listed.some((c) => c.caseId === CASE_CLEAR), 'APPEAL_PENDING 사건은 빠진다').toBe(false);
    const detail = await send('GET', `/v1/ops/fraud-cases/${caseId}`, who);
    expect(detail.statusCode, detail.payload).toBe(200);
    expectNoStore(detail);
    expect(detail.headers.etag).toBe('"1"');
    expect(json(detail)).toMatchObject({ caseId, eventId: EVENT, status: 'INVESTIGATING', cancelDeadlineAt: iso(CANCEL) });
    expect(json(detail).snapshot).toMatchObject({ version: 1, invHash: hex('b') });
  });

  test('IR-16 [ASVS v5.0.0-2.2.1] 사건·후보 묶음 목록은 ID 모양·상태·정렬·limit이 계약 밖이면 400이고 저장소까지 가지 않는다', async () => {
    const who = investigator();
    const bad = [
      '/v1/ops/fraud-cases?eventId=not-a-uuid',
      '/v1/ops/fraud-cases?status=BOGUS',
      '/v1/ops/fraud-cases?limit=abc',
      '/v1/ops/fraud-cases?limit=0',
      '/v1/ops/fraud-cases?limit=101',
      '/v1/ops/fraud-clusters?eventId=not-a-uuid',
      `/v1/ops/fraud-clusters?eventId=${EVENT}&sort=BOGUS`,
      `/v1/ops/fraud-clusters?eventId=${EVENT}&limit=abc`,
    ];
    for (const url of bad) expect((await send('GET', url, who)).statusCode, url).toBe(400);
    for (const url of [`/v1/ops/fraud-cases?eventId=${EVENT}&status=INVESTIGATING,CLEARED&limit=100`, `/v1/ops/fraud-clusters?eventId=${EVENT}&sort=LATEST&limit=1`]) expect((await send('GET', url, who)).statusCode, url).toBe(200);
  });

  test('FX-T12 ㊼ 사건·후보 묶음 목록의 모르는 커서는 빈 목록이 아니라 400 invalid-cursor다', async () => {
    const who = investigator();
    for (const path of ['fraud-cases', 'fraud-clusters']) {
      for (const cursor of ['0194b210-0000-7000-8000-00000000ffff', 'not-a-cursor']) {
        const res = await send('GET', `/v1/ops/${path}?eventId=${EVENT}&cursor=${cursor}`, who);
        expect(res.statusCode, res.payload).toBe(400);
        expect(String(json(res).type)).toContain('invalid-cursor');
      }
    }
  });

  test('FX-T12 ⑬ 계정 빼기·더하기와 메모를 PATCH로 남기고 사건 기록에 누가·왜가 쌓인다', async () => {
    const who = investigator();
    const created = await createCase(who, CL_MEMBERS);
    expect(created.statusCode, created.payload).toBe(201);
    const caseId = json(created).caseId as string;
    const removed = await send('PATCH', `/v1/ops/fraud-cases/${caseId}`, who, {
      ifMatch: '"1"',
      body: { removeMembers: [{ accountId: A(23), reason: '가족 대리 예매' }], note: '확인함' },
    });
    expect(removed.statusCode, removed.payload).toBe(200);
    expect((json(removed).members as Array<Record<string, unknown>>).find((m) => m.accountId === A(23))).toMatchObject({ removed: true });
    const eventsAfterRemove = json(removed).events as Array<Record<string, unknown>>;
    expect(eventsAfterRemove.some((e) => e.kind === 'MEMBER_REMOVED' && e.actorId === who['x-user-id'])).toBe(true);
    expect(eventsAfterRemove.some((e) => e.kind === 'NOTE' && JSON.stringify(e).includes('확인함'))).toBe(true);
    expect(eventsAfterRemove.map((e) => e.seq)).toEqual(eventsAfterRemove.map((_, i) => i + 1));
    expect(JSON.stringify(eventsAfterRemove)).toContain('가족 대리 예매');
    expect(locks.releases.filter((x) => x.caseId === caseId).flatMap((x) => x.accountIds)).toContain(A(23));
    const added = await send('PATCH', `/v1/ops/fraud-cases/${caseId}`, who, {
      ifMatch: '"2"',
      body: { addMembers: [{ accountId: A(23), reason: '새 증거' }] },
    });
    expect(added.statusCode, added.payload).toBe(200);
    expect((json(added).members as Array<Record<string, unknown>>).find((m) => m.accountId === A(23))).toMatchObject({
      removed: false,
      addedBy: 'INVESTIGATOR',
      appealResult: 'NOT_REQUESTED',
    });
    expect(JSON.stringify(json(added).events)).toContain('새 증거');
    expect((json(added).events as Array<Record<string, unknown>>).map((e) => e.seq)).toEqual((json(added).events as Array<Record<string, unknown>>).map((_, i) => i + 1));
    expect(json(added).version).toBe(3);
    const edited = await send('PATCH', `/v1/ops/fraud-cases/${caseId}`, who, {
      ifMatch: '"3"',
      body: { investigatorOpinion: '결제 수단 연결이 강하다', reasonCategory: 'LIMIT_EVASION' },
    });
    expect(edited.statusCode, edited.payload).toBe(200);
    expect(json(edited)).toMatchObject({ investigatorOpinion: '결제 수단 연결이 강하다', reasonCategory: 'LIMIT_EVASION', version: 4 });
    // 의견·사유 범주 변경도 사건 기록에 누가·무엇을 남긴다(IR-05)
    const editedEvents = json(edited).events as Array<Record<string, unknown>>;
    const opinionEvent = editedEvents.find((e) => e.kind === 'NOTE' && JSON.stringify(e).includes('결제 수단 연결이 강하다'));
    expect(opinionEvent, JSON.stringify(editedEvents)).toMatchObject({ actorId: who['x-user-id'] });
    expect(editedEvents.some((e) => e.kind === 'NOTE' && JSON.stringify(e).includes('LIMIT_EVASION'))).toBe(true);
    expect(editedEvents.map((e) => e.seq)).toEqual(editedEvents.map((_, i) => i + 1));
  });

  test('FX-T12 ⑭ 소명 요청은 기한·사유 범주·잠금 결과·받은 사람 수를 주고 사건은 소명 대기가 된다', async () => {
    const who = investigator();
    const created = await createCase(who, CL_APPEAL);
    expect(created.statusCode, created.payload).toBe(201);
    const caseId = json(created).caseId as string;
    const idem = randomUUID();
    const body = { accountIds: [A(10), A(11)], reasonCategories: ['MACRO_BOT', 'QUEUE_BYPASS'], dueAt: iso(NOW + 2 * DAY) };
    const r = await send('POST', `/v1/ops/fraud-cases/${caseId}/appeal-requests`, who, { idem, body });
    expect(r.statusCode, r.payload).toBe(201);
    expectNoStore(r);
    const out = json(r);
    expect(out).toMatchObject({
      caseId,
      accountIds: [A(10), A(11)],
      dueAt: iso(NOW + 2 * DAY),
      lockedTicketCount: 18,
      withdrawnOfferCount: 2,
      lockExpiresAt: iso(NOW + 14 * DAY),
      notifiedHolderCount: 1,
    });
    expect(out.appealRequestId).toBe(idem);
    const lock = locks.sets.at(-1)!;
    expect(lock).toMatchObject({ caseId, eventId: EVENT, accountIds: [A(10), A(11)], expiresAtMs: NOW + 14 * DAY });
    expect(lock.version).toBeGreaterThan(0);
    const detail = await send('GET', `/v1/ops/fraud-cases/${caseId}`, who);
    expect(detail.statusCode, detail.payload).toBe(200);
    expectNoStore(detail);
    expect(json(detail)).toMatchObject({ status: 'APPEAL_PENDING', appealDueAt: iso(NOW + 2 * DAY) });
    const caseEvents = json(detail).events as Array<Record<string, unknown>>;
    expect(caseEvents.some((e) => e.kind === 'APPEAL_REQUESTED')).toBe(true);
    const lockApplied = caseEvents.find((e) => e.kind === 'LOCK_APPLIED')!;
    expect(lockApplied.detail).toMatchObject({ version: lock.version, caseVersion: 1 });
    expect(caseEvents.map((e) => e.seq)).toEqual(caseEvents.map((_, i) => i + 1));
    // 알린 받은 사람의 계정과 표를 사건 기록에 남긴다(IR-06). 사유 범주는 받은 사람 세부에 넣지 않는다
    const requestedEvent = caseEvents.find((e) => e.kind === 'APPEAL_REQUESTED')!;
    expect(requestedEvent.detail).toMatchObject({ notifiedHolders: [{ accountId: HOLDER, ticketIds: [T1, T2] }] });
    expect(JSON.stringify(requestedEvent.detail)).not.toContain('ACCOUNT_LENDING');
    const members = json(detail).members as Array<Record<string, unknown>>;
    expect(members.find((m) => m.accountId === A(10))).toMatchObject({ appealResult: 'PENDING', lockExpiresAt: iso(NOW + 14 * DAY) });
    expect(members.find((m) => m.accountId === A(12))).toMatchObject({ appealResult: 'NOT_REQUESTED', lockExpiresAt: null });
    // 같은 키 재요청은 같은 결과다
    const replay = await send('POST', `/v1/ops/fraud-cases/${caseId}/appeal-requests`, who, { idem, body });
    expect(replay.statusCode, replay.payload).toBe(201);
    expect(json(replay)).toEqual(out);
  });

  test('FX-T15 ② 받은 사람 알림에는 결제자의 사유 범주가 없고 잠금 기한은 계정의 첫 요청 + 14일이다', async () => {
    const who = investigator();
    const created = await createCase(who, CL_APPEAL2);
    expect(created.statusCode, created.payload).toBe(201);
    const caseId = json(created).caseId as string;
    const r = await send('POST', `/v1/ops/fraud-cases/${caseId}/appeal-requests`, who, {
      idem: randomUUID(),
      body: { accountIds: [A(26)], reasonCategories: ['ACCOUNT_LENDING'], dueAt: iso(NOW + 2 * DAY) },
    });
    expect(r.statusCode, r.payload).toBe(201);
    // 같은 보유자가 표 둘을 가져도 한 번만 알린다
    expect(notifier.holders.filter((h) => h.caseId === caseId)).toHaveLength(1);
    const notice = notifier.holders.find((h) => h.caseId === caseId)!;
    expect(notice).toMatchObject({ accountId: HOLDER, ticketIds: [T1, T2], dueAtMs: NOW + 2 * DAY });
    expect(JSON.stringify(notice)).not.toContain('ACCOUNT_LENDING');
    expect(JSON.stringify(notice)).not.toContain(A(26));
    // 잠금 기한은 계정의 첫 요청 + 14일이다
    expect(locks.sets.filter((s) => s.caseId === caseId).at(-1)!.expiresAtMs).toBe(NOW + 14 * DAY);
  });

  test('FX-T15 ③ 잠금 요청이 실패하면 사건 상태와 계정 소명 상태가 바뀌지 않는다', async () => {
    const who = investigator();
    const created = await createCase(who, CL_FAIL);
    expect(created.statusCode, created.payload).toBe(201);
    const caseId = json(created).caseId as string;
    locks.failNextSet = true;
    const r = await send('POST', `/v1/ops/fraud-cases/${caseId}/appeal-requests`, who, {
      idem: randomUUID(),
      body: { accountIds: [A(16)], reasonCategories: ['MACRO_BOT'], dueAt: iso(NOW + 2 * DAY) },
    });
    expect(r.statusCode).toBe(503);
    expect(typeOf(r)).toMatch(/dependency-unavailable$/);
    const detail = await send('GET', `/v1/ops/fraud-cases/${caseId}`, who);
    expect(detail.statusCode, detail.payload).toBe(200);
    expect(json(detail)).toMatchObject({ status: 'INVESTIGATING', version: 1 });
    expect((json(detail).members as Array<Record<string, unknown>>).every((m) => m.appealResult === 'NOT_REQUESTED')).toBe(true);
    expect(locks.releases.filter((x) => x.caseId === caseId)).toHaveLength(0);
  });

  test('FX-T12 ⑮ 소명 요청 뒤 새로 더한 계정만 다시 요청할 수 있고 그 계정은 자기 잠금 기한을 받는다', async () => {
    const who = investigator();
    const created = await createCase(who, CL_C14);
    expect(created.statusCode, created.payload).toBe(201);
    const caseId = json(created).caseId as string;
    const first = await send('POST', `/v1/ops/fraud-cases/${caseId}/appeal-requests`, who, {
      idem: randomUUID(),
      body: { accountIds: [A(13)], reasonCategories: ['MACRO_BOT'], dueAt: iso(NOW + 2 * DAY) },
    });
    expect(first.statusCode, first.payload).toBe(201);
    // 이미 요청한 계정을 다시 요청하면 409다
    const again = await send('POST', `/v1/ops/fraud-cases/${caseId}/appeal-requests`, who, {
      idem: randomUUID(),
      body: { accountIds: [A(13)], reasonCategories: ['MACRO_BOT'], dueAt: iso(NOW + 2 * DAY) },
    });
    expect(again.statusCode).toBe(409);
    expect(typeOf(again)).toMatch(/fraud-case-state$/);
    // 소명 대기에서 계정을 빼고 새로 더한 뒤에는 그 계정만 요청할 수 있다
    const saved = clock.now();
    try {
      clock.advance(DAY);
      const removed = await send('PATCH', `/v1/ops/fraud-cases/${caseId}`, who, { ifMatch: '"2"', body: { removeMembers: [{ accountId: A(15), reason: '잠시 뺌' }] } });
      expect(removed.statusCode, removed.payload).toBe(200);
      expect(locks.releases.filter((x) => x.caseId === caseId).flatMap((x) => x.accountIds)).toContain(A(15));
      const added = await send('PATCH', `/v1/ops/fraud-cases/${caseId}`, who, { ifMatch: '"3"', body: { addMembers: [{ accountId: A(15), reason: '새 증거' }] } });
      expect(added.statusCode, added.payload).toBe(200);
      const second = await send('POST', `/v1/ops/fraud-cases/${caseId}/appeal-requests`, who, {
        idem: randomUUID(),
        body: { accountIds: [A(15)], reasonCategories: ['QUEUE_BYPASS'], dueAt: iso(clock.now() + 2 * DAY) },
      });
      expect(second.statusCode, second.payload).toBe(201);
      expectNoStore(second);
      expect(json(second).lockExpiresAt).toBe(iso(clock.now() + 14 * DAY));
      // 잠금 판은 사건 판(4)과 별개의 단조 증가 값이다(IR-20)
      const caseLocks = locks.sets.filter((s) => s.caseId === caseId);
      expect(caseLocks.at(-1)!.version).toBeGreaterThan(caseLocks[0]!.version);
      const detail = await send('GET', `/v1/ops/fraud-cases/${caseId}`, who);
      const members = json(detail).members as Array<Record<string, unknown>>;
      // A(13)의 기한은 첫 요청 + 14일 그대로다
      expect(members.find((m) => m.accountId === A(13))!.lockExpiresAt).toBe(iso(NOW + 14 * DAY));
      expect(members.find((m) => m.accountId === A(15))).toMatchObject({ appealResult: 'PENDING', lockExpiresAt: iso(clock.now() + 14 * DAY) });
      // 계정 빼기의 잠금 해제가 사건 기록에 남는다
      expect((json(detail).events as Array<Record<string, unknown>>).some((e) => e.kind === 'LOCK_RELEASED')).toBe(true);
    } finally {
      clock.advance(saved - clock.now());
    }
  });

  test('FX-T12 ⑯ [ASVS v5.0.0-2.1.2] 모든 계정이 인정되면 사건은 정상 종료하고 잠금 해제·정답 라벨 HUMAN이 남는다', async () => {
    const who = investigator();
    const r = await send('PATCH', `/v1/ops/fraud-cases/${CASE_CLEAR}`, who, {
      ifMatch: '"2"',
      body: {
        appealDecisions: [A(7), A(8), A(9)].map((accountId) => ({ accountId, decision: 'ACCEPTED', reason: '정상 구매' })),
      },
    });
    expect(r.statusCode, r.payload).toBe(200);
    expectNoStore(r);
    expect(json(r)).toMatchObject({ status: 'CLEARED' });
    expect(json(r).closedAt).toBe(iso(clock.now()));
    const stored = await store.getCase(CASE_CLEAR);
    expect(stored).toMatchObject({ status: 'CLEARED', outcomeLabel: 'HUMAN' });
    expect(labels.calls.filter((c) => c.caseId === CASE_CLEAR).at(-1)).toMatchObject({ label: 'HUMAN', accountIds: [A(7), A(8), A(9)] });
    expect(locks.releases.filter((x) => x.caseId === CASE_CLEAR).at(-1)).toMatchObject({ accountIds: [A(7), A(8), A(9)] });
    const clearedEvents = json(r).events as Array<Record<string, unknown>>;
    expect(clearedEvents.some((e) => e.kind === 'CLEARED')).toBe(true);
    expect(clearedEvents.some((e) => e.kind === 'LOCK_RELEASED')).toBe(true);
    expect(clearedEvents.map((e) => e.seq)).toEqual(clearedEvents.map((_, i) => i + 1));
    // 잠금 기한 칸은 남지만 실제로 풀렸으므로 transferLocked는 false다(IR-09)
    expect(json(r).transferLocked).toBe(false);
    expect((json(r).members as Array<Record<string, unknown>>).every((m) => m.transferLocked === false)).toBe(true);
    expect((json(r).members as Array<Record<string, unknown>>).every((m) => m.lockExpiresAt !== null)).toBe(true);
    const clearedCluster = await send('GET', `/v1/ops/fraud-clusters/${CL_CLEAR}`, who);
    expect(clearedCluster.statusCode, clearedCluster.payload).toBe(200);
    expect((json(clearedCluster).members as Array<Record<string, unknown>>).every((m) => m.transferLocked === false)).toBe(true);
    // 정상 종료한 사건은 계정을 더하거나 뺄 수 없다
    const after = await send('PATCH', `/v1/ops/fraud-cases/${CASE_CLEAR}`, who, { ifMatch: '"3"', body: { removeMembers: [{ accountId: A(7), reason: 'x' }] } });
    expect(after.statusCode).toBe(409);
    expect(typeOf(after)).toMatch(/fraud-case-state$/);
  });

  test('FX-T12 ⑰ 후보 목록·상세·머리는 점수 원값·가중치 없이 판·상태·재시도 수를 준다', async () => {
    const who = investigator();
    const list = await send('GET', `/v1/ops/fraud-clusters?eventId=${EVENT}`, who);
    expect(list.statusCode, list.payload).toBe(200);
    expectNoStore(list);
    const items = json(list).items as Array<Record<string, unknown>>;
    expect(items.length).toBeGreaterThanOrEqual(8);
    expect(items[0]).toMatchObject({ scoreBand: 'HIGH', accountCount: 3, limitPerPerson: 4 });
    expect(items.at(-1)).toMatchObject({ scoreBand: 'LOW' });
    expect(JSON.stringify(items)).not.toMatch(/score(?!Band)|weight/i);
    const byRatio = await send('GET', `/v1/ops/fraud-clusters?eventId=${EVENT}&sort=PURCHASE_RATIO_DESC`, who);
    expect(byRatio.statusCode, byRatio.payload).toBe(200);
    const ratioItems = json(byRatio).items as Array<Record<string, unknown>>;
    expect(ratioItems[0]!.purchaseCount).toBe(27);
    expect(ratioItems.at(-1)!.purchaseCount).toBe(1);
    // 가장 최근 만든 묶음이 먼저 온다(CL_MAIN만 createdAt이 더 최근이다)
    const latest = await send('GET', `/v1/ops/fraud-clusters?eventId=${EVENT}&sort=LATEST`, who);
    expect(latest.statusCode, latest.payload).toBe(200);
    const latestItems = json(latest).items as Array<Record<string, unknown>>;
    expect(latestItems[0]).toMatchObject({ clusterId: CL_MAIN, createdAt: iso(NOW - 10 * 60_000) });
    const detail = await send('GET', `/v1/ops/fraud-clusters/${CL_MAIN}`, who);
    expect(detail.statusCode, detail.payload).toBe(200);
    expectNoStore(detail);
    expect((json(detail).members as Array<Record<string, unknown>>).map((m) => m.accountId)).toEqual([A(1), A(2), A(3)]);
    const overview = await send('GET', `/v1/ops/events/${EVENT}/fraud-overview`, who);
    expect(overview.statusCode, overview.payload).toBe(200);
    expectNoStore(overview);
    expect(json(overview)).toMatchObject({
      snapshot: { version: 1, frozenAt: iso(NOW - HOUR), invHash: hex('b'), late: false },
      latestRun: { generation: 1, attempt: 1, status: 'DONE', clusterCount: 5, autoRetriesLeft: 0 },
      rerunAllowed: false,
      cancelDeadlineAt: iso(CANCEL),
      sourceExpiresAt: iso(SOURCE_EXPIRES),
    });
    const summary = json(overview).summary as Record<string, unknown>;
    expect(summary.caseCount).toBeGreaterThanOrEqual(1);
    expect((summary.byStatus as Record<string, number>).INVESTIGATING).toBeGreaterThanOrEqual(1);
    expect((summary.byStatus as Record<string, number>).APPEAL_PENDING).toBeGreaterThanOrEqual(1);
    expect(summary.appealAcceptedRatio).toBe(1);
    // 자동 재시도가 끝난 실패 판은 다시 돌리기가 열려 있다
    const rerun = await send('GET', `/v1/ops/events/${EVENT_MANUAL}/fraud-overview`, who);
    expect(rerun.statusCode, rerun.payload).toBe(200);
    expect(json(rerun).rerunAllowed).toBe(true);
    expect(json(rerun).latestRun).toMatchObject({ attempt: 4, status: 'FAILED', autoRetriesLeft: 0 });
  });

  test('FX-T12 ⑱ 실패한 후보 계산만 다시 돌릴 수 있고 받으면 202와 MANUAL 사건 줄이 남는다', async () => {
    const who = investigator();
    const r = await send('POST', `/v1/ops/events/${EVENT_MANUAL}/fraud-cluster-runs`, who, { idem: randomUUID() });
    expect(r.statusCode, r.payload).toBe(202);
    expect(json(r)).toMatchObject({ generation: 1, attempt: 5, trigger: 'MANUAL', status: 'RUNNING' });
    expect(events.lines.filter((e: { opsEvent: string; eventId: string }) => e.opsEvent === 'FRAUD_CLUSTER_RUN' && e.eventId === EVENT_MANUAL).at(-1)).toMatchObject({
      stage: 'STARTED',
      generation: 1,
      attempt: 5,
      trigger: 'MANUAL',
    });
    const overview = await send('GET', `/v1/ops/events/${EVENT_MANUAL}/fraud-overview`, who);
    expect(json(overview).latestRun).toMatchObject({ attempt: 5, trigger: 'MANUAL', status: 'RUNNING' });
    expect(json(overview).rerunAllowed).toBe(false);
  });

  test('FX-T12 ⑲ 후보 계산이 실행 중·자동 재시도 남음·성공이면 다시 돌리기는 409, 원천 만료면 410이다', async () => {
    const who = investigator();
    const inProgress = await send('POST', `/v1/ops/events/${EVENT_RUNNING}/fraud-cluster-runs`, who, { idem: randomUUID() });
    expect(inProgress.statusCode).toBe(409);
    expect(typeOf(inProgress)).toMatch(/fraud-run-in-progress$/);
    const retrying = await send('POST', `/v1/ops/events/${EVENT_RETRY}/fraud-cluster-runs`, who, { idem: randomUUID() });
    expect(retrying.statusCode).toBe(409);
    expect(typeOf(retrying)).toMatch(/fraud-run-retrying$/);
    const done = await send('POST', `/v1/ops/events/${EVENT}/fraud-cluster-runs`, who, { idem: randomUUID() });
    expect(done.statusCode).toBe(409);
    expect(typeOf(done)).toMatch(/fraud-run-not-failed$/);
    const expired = await send('POST', `/v1/ops/events/${EVENT_OLD}/fraud-cluster-runs`, who, { idem: randomUUID() });
    expect(expired.statusCode).toBe(410);
    expect(typeOf(expired)).toMatch(/investigation-source-expired$/);
  });

  test('FX-T18 ③ 사건 상세·목록·머리의 취소 마감은 공연 시작 26시간 전이다', async () => {
    const who = investigator();
    const overview = await send('GET', `/v1/ops/events/${EVENT}/fraud-overview`, who);
    expect(json(overview).cancelDeadlineAt).toBe(iso(CANCEL));
    const list = await send('GET', `/v1/ops/fraud-cases?eventId=${EVENT}`, who);
    const first = (json(list).items as Array<Record<string, unknown>>)[0]!;
    expect(first.cancelDeadlineAt).toBe(iso(CANCEL));
    const detail = await send('GET', `/v1/ops/fraud-cases/${CASE_SEEDED}`, who);
    expect(json(detail).cancelDeadlineAt).toBe(iso(CANCEL));
    expect(CANCEL).toBe(SALE_ENDS - 2 * HOUR);
  });

  test('FX-T16 ⑦ [ASVS v5.0.0-8.3.3] 조사 경로 조회는 접속기록에 계정·경로·행 수를 남기고 IP 원문을 남기지 않는다', async () => {
    const who = investigator();
    const before = access.records.length;
    const r = await send('GET', `/v1/ops/fraud-cases/${CASE_SEEDED}`, who);
    expect(r.statusCode, r.payload).toBe(200);
    const record = access.records.slice(before).find((x) => x.outcome === 'ALLOWED')!;
    expect(record).toMatchObject({ accountId: who['x-user-id'], outcome: 'ALLOWED' });
    expect(Number(record.rows)).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(record)).not.toMatch(/"ip"|"remoteIp"|"contact"|"deviceRef"/);
    // 운영 감사 체인에도 남는다(C-T63 ①)
    expect(audit.entries.filter((e) => e.recordType === 'ADMIN_DATA_ACCESS').length).toBeGreaterThanOrEqual(1);
  });

  test('FX-T12 ㊵ 감사 기록이 실패하면 사건 변경도 남지 않는다', async () => {
    const who = investigator();
    const created = await createCase(who, CL_IR11);
    expect(created.statusCode, created.payload).toBe(201);
    const caseId = json(created).caseId as string;
    audit.failNext = true;
    const r = await send('PATCH', `/v1/ops/fraud-cases/${caseId}`, who, { ifMatch: '"1"', body: { note: '감사 실패' } });
    expect(r.statusCode, r.payload).toBe(503);
    expect(typeOf(r)).toMatch(/dependency-unavailable$/);
    const after = await store.getCase(caseId);
    expect(after).toMatchObject({ version: 1 });
    expect(after!.events.some((e) => JSON.stringify(e).includes('감사 실패'))).toBe(false);
    // 감사가 회복되면 같은 판으로 다시 고친다
    const retry = await send('PATCH', `/v1/ops/fraud-cases/${caseId}`, who, { ifMatch: '"1"', body: { note: '감사 회복' } });
    expect(retry.statusCode, retry.payload).toBe(200);
    expect(json(retry)).toMatchObject({ version: 2 });
  });

  test('FX-T12 ⑳ 사건 만들기와 소명 요청은 Idempotency-Key가 없으면 400이고 같은 키 재요청은 같은 결과다', async () => {
    const who = investigator();
    const noKey = await send('POST', '/v1/ops/fraud-cases', who, { body: { clusterId: CL_IDEM, reasonCategory: 'MACRO_BOT' } });
    expect(noKey.statusCode).toBe(400);
    expect(typeOf(noKey)).toMatch(/idempotency-key-invalid$/);
    const key = randomUUID();
    const first = await send('POST', '/v1/ops/fraud-cases', who, { idem: key, body: { clusterId: CL_IDEM, reasonCategory: 'MACRO_BOT' } });
    expect(first.statusCode, first.payload).toBe(201);
    const replay = await send('POST', '/v1/ops/fraud-cases', who, { idem: key, body: { clusterId: CL_IDEM, reasonCategory: 'MACRO_BOT' } });
    expect(replay.statusCode, replay.payload).toBe(201);
    expect(json(replay)).toEqual(json(first));
    // 소명 요청도 같은 규칙이다
    const caseId = json(first).caseId as string;
    const noAppealKey = await send('POST', `/v1/ops/fraud-cases/${caseId}/appeal-requests`, who, {
      body: { accountIds: [A(30)], reasonCategories: ['MACRO_BOT'], dueAt: iso(NOW + 2 * DAY) },
    });
    expect(noAppealKey.statusCode).toBe(400);
    expect(typeOf(noAppealKey)).toMatch(/idempotency-key-invalid$/);
    const appealKey = randomUUID();
    const appeal = { accountIds: [A(30)], reasonCategories: ['MACRO_BOT'], dueAt: iso(NOW + 2 * DAY) };
    const firstAppeal = await send('POST', `/v1/ops/fraud-cases/${caseId}/appeal-requests`, who, { idem: appealKey, body: appeal });
    expect(firstAppeal.statusCode, firstAppeal.payload).toBe(201);
    const replayAppeal = await send('POST', `/v1/ops/fraud-cases/${caseId}/appeal-requests`, who, { idem: appealKey, body: appeal });
    expect(replayAppeal.statusCode, replayAppeal.payload).toBe(201);
    expect(json(replayAppeal)).toEqual(json(firstAppeal));
  });

  test('FX-T12 ㉞ [ASVS v5.0.0-8.3.3] 같은 멱등 키 재생도 지정 확인 뒤에 하고 다른 본문·계정은 첫 결과를 돌려주지 않는다', async () => {
    const who = investigator();
    const key = randomUUID();
    const body = { clusterId: CL_IR01, reasonCategory: 'MACRO_BOT' };
    const first = await send('POST', '/v1/ops/fraud-cases', who, { idem: key, body });
    expect(first.statusCode, first.payload).toBe(201);
    const caseId = json(first).caseId as string;

    // 같은 키·같은 본문은 재생하지만 접속기록을 남긴다
    const beforeReplay = access.records.length;
    const replay = await send('POST', '/v1/ops/fraud-cases', who, { idem: key, body });
    expect(replay.statusCode, replay.payload).toBe(201);
    expect(json(replay)).toEqual(json(first));
    expect(access.records.slice(beforeReplay).some((x) => x.outcome === 'ALLOWED')).toBe(true);

    // 지정을 거두면 같은 키라도 403이고 접속기록이 남는다(캐시가 지정 확인을 앞지르지 않는다)
    admin.seed({ adminAccountId: who['x-user-id']!, role: 'cs_lead', designations: [] });
    const beforeDenied = access.records.length;
    const denied = await send('POST', '/v1/ops/fraud-cases', who, { idem: key, body });
    expect(denied.statusCode, denied.payload).toBe(403);
    expect(access.records.slice(beforeDenied).some((x) => x.outcome === 'DENIED')).toBe(true);

    // 다른 계정은 같은 키를 써도 첫 결과를 받지 않는다(키 범위는 계정 × 작업이다)
    const otherSame = await send('POST', '/v1/ops/fraud-cases', investigator(), { idem: key, body });
    expect(otherSame.statusCode, otherSame.payload).toBe(409);
    expect(typeOf(otherSame)).toMatch(/fraud-case-exists$/);

    // 지정을 되돌리고 같은 키에 다른 본문을 보내면 422다
    admin.seed({ adminAccountId: who['x-user-id']!, role: 'cs_lead', designations: ['FRAUD_INVESTIGATOR'] });
    const reused = await send('POST', '/v1/ops/fraud-cases', who, { idem: key, body: { clusterId: CL_IR01, reasonCategory: 'LIMIT_EVASION' } });
    expect(reused.statusCode, reused.payload).toBe(422);
    expect(typeOf(reused)).toMatch(/idempotency-key-reused$/);

    // 소명 요청도 같다: 같은 키·같은 본문은 재생하고, 지정 철회는 403, 다른 본문은 422다
    const appealBody = { accountIds: [A(48)], reasonCategories: ['MACRO_BOT'], dueAt: iso(NOW + 2 * DAY) };
    const appealKey = randomUUID();
    const appeal = await send('POST', `/v1/ops/fraud-cases/${caseId}/appeal-requests`, who, { idem: appealKey, body: appealBody });
    expect(appeal.statusCode, appeal.payload).toBe(201);
    const beforeAppealReplay = access.records.length;
    const appealReplay = await send('POST', `/v1/ops/fraud-cases/${caseId}/appeal-requests`, who, { idem: appealKey, body: appealBody });
    expect(appealReplay.statusCode, appealReplay.payload).toBe(201);
    expect(json(appealReplay)).toEqual(json(appeal));
    expect(access.records.slice(beforeAppealReplay).some((x) => x.outcome === 'ALLOWED')).toBe(true);
    admin.seed({ adminAccountId: who['x-user-id']!, role: 'cs_lead', designations: [] });
    const appealDenied = await send('POST', `/v1/ops/fraud-cases/${caseId}/appeal-requests`, who, { idem: appealKey, body: appealBody });
    expect(appealDenied.statusCode).toBe(403);
    admin.seed({ adminAccountId: who['x-user-id']!, role: 'cs_lead', designations: ['FRAUD_INVESTIGATOR'] });
    const appealReused = await send('POST', `/v1/ops/fraud-cases/${caseId}/appeal-requests`, who, {
      idem: appealKey,
      body: { ...appealBody, dueAt: iso(NOW + 3 * DAY) },
    });
    expect(appealReused.statusCode, appealReused.payload).toBe(422);
    expect(typeOf(appealReused)).toMatch(/idempotency-key-reused$/);
    // 다른 계정이 같은 소명 키를 써도 첫 결과(201)를 받지 않는다
    const otherAppeal = await send('POST', `/v1/ops/fraud-cases/${caseId}/appeal-requests`, investigator(), { idem: appealKey, body: appealBody });
    expect(otherAppeal.statusCode, otherAppeal.payload).toBe(409);
  });

  test('FX-T12 ㉜ [ASVS v5.0.0-2.1.3] 소명 요청 입력·대상·기한·없는 자원을 HTTP에서 거절한다', async () => {
    const who = investigator();
    const created = await createCase(who, CL_VALIDATION);
    expect(created.statusCode, created.payload).toBe(201);
    const caseId = json(created).caseId as string;
    const post = (body: unknown) => send('POST', `/v1/ops/fraud-cases/${caseId}/appeal-requests`, who, { idem: randomUUID(), body });
    const valid = { accountIds: [A(32)], reasonCategories: ['MACRO_BOT'], dueAt: iso(NOW + 2 * DAY) };
    // 본문 계약 검증(사유 범주 밖·빈 목록·중복·계정 100개 초과)은 400이다
    expect((await post({ ...valid, reasonCategories: ['NOT_A_CATEGORY'] })).statusCode).toBe(400);
    expect((await post({ ...valid, reasonCategories: [] })).statusCode).toBe(400);
    expect((await post({ ...valid, reasonCategories: ['MACRO_BOT', 'MACRO_BOT'] })).statusCode).toBe(400);
    expect((await post({ ...valid, accountIds: [] })).statusCode).toBe(400);
    expect((await post({ ...valid, accountIds: Array.from({ length: 101 }, (_, i) => A(1000 + i)) })).statusCode).toBe(400);
    // 사건 밖 계정과 뺀 계정은 422다
    expect((await post({ ...valid, accountIds: [A(999)] })).statusCode).toBe(422);
    const removed = await send('PATCH', `/v1/ops/fraud-cases/${caseId}`, who, { ifMatch: '"1"', body: { removeMembers: [{ accountId: A(32), reason: '잠시 뺌' }] } });
    expect(removed.statusCode, removed.payload).toBe(200);
    expect((await post(valid)).statusCode).toBe(422);
    // 기한 24시간 미만은 422다
    expect((await post({ ...valid, accountIds: [A(33)], dueAt: iso(NOW + 24 * HOUR - 1) })).statusCode).toBe(422);
    // 없는 사건·묶음·회차는 404다
    const missing = randomUUID();
    expect((await send('GET', `/v1/ops/fraud-cases/${missing}`, who)).statusCode).toBe(404);
    expect((await send('GET', `/v1/ops/fraud-clusters/${missing}`, who)).statusCode).toBe(404);
    expect((await send('GET', `/v1/ops/events/${missing}/fraud-overview`, who)).statusCode).toBe(404);
    expect((await send('POST', `/v1/ops/fraud-cases/${missing}/appeal-requests`, who, { idem: randomUUID(), body: valid })).statusCode).toBe(404);
    // 입장이 시작된 뒤에는 409 entry-started다
    const entryCase = await createCase(who, CL_ENTRY);
    expect(entryCase.statusCode, entryCase.payload).toBe(201);
    const entryId = json(entryCase).caseId as string;
    const saved = clock.now();
    try {
      clock.advance(SHOW - saved);
      const r = await send('POST', `/v1/ops/fraud-cases/${entryId}/appeal-requests`, who, {
        idem: randomUUID(),
        body: { accountIds: [A(44)], reasonCategories: ['MACRO_BOT'], dueAt: iso(SHOW + DAY) },
      });
      expect(r.statusCode).toBe(409);
      expect(typeOf(r)).toMatch(/entry-started$/);
    } finally {
      clock.advance(saved - clock.now());
    }
  });

  test('FX-T12 ㉝ 후보 계산 실행기는 실패할 때 AUTO_RETRY 시도 행을 세 번 더 남기고 네 번째 실패에 SEV3를 낸다', async () => {
    const fail = new FakeRunner('fail');
    const run = new FraudClusterRunService({ store, runner: fail, events, alerts, now: () => clock.now() });
    const out = await run.runOnce({ eventId: EVENT_RUNNER, generation: 1, snapshotVersion: 1, ruleVersion: 'fraud-rules-v1', trigger: 'SCHEDULED' });
    expect(out).toEqual({ status: 'FAILED', attempts: 4 });
    expect(fail.calls.map((c) => c.attempt)).toEqual([1, 2, 3, 4]);
    const runs = await store.listRuns(EVENT_RUNNER);
    expect(runs.map((r: { attempt: number }) => r.attempt)).toEqual([1, 2, 3, 4]);
    expect(runs.map((r: { trigger: string }) => r.trigger)).toEqual(['SCHEDULED', 'AUTO_RETRY', 'AUTO_RETRY', 'AUTO_RETRY']);
    expect(runs.every((r: { status: string; failureReason: string | null }) => r.status === 'FAILED' && r.failureReason === 'TIMEOUT')).toBe(true);
    expect(alerts.calls.filter((a) => a.eventId === EVENT_RUNNER && a.severity === 'SEV3')).toHaveLength(1);
    expect(events.lines.filter((e: { opsEvent: string; eventId: string; stage: string }) => e.opsEvent === 'FRAUD_CLUSTER_RUN' && e.eventId === EVENT_RUNNER && e.stage === 'FAILED')).toHaveLength(4);
    // 성공하면 한 번에 DONE이고 SEV3가 없다
    const ok = new FakeRunner('ok');
    const done = await new FraudClusterRunService({ store, runner: ok, events, alerts, now: () => clock.now() }).runOnce({
      eventId: EVENT_RUNNER_OK,
      generation: 1,
      snapshotVersion: 1,
      ruleVersion: 'fraud-rules-v1',
      trigger: 'SCHEDULED',
    });
    expect(done).toEqual({ status: 'DONE', attempts: 1 });
    expect((await store.listRuns(EVENT_RUNNER_OK)).map((r: { status: string }) => r.status)).toEqual(['DONE']);
    expect(alerts.calls.filter((a) => a.eventId === EVENT_RUNNER_OK)).toHaveLength(0);
    expect(events.lines.filter((e: { opsEvent: string; eventId: string; stage: string }) => e.opsEvent === 'FRAUD_CLUSTER_RUN' && e.eventId === EVENT_RUNNER_OK && e.stage === 'DONE')).toHaveLength(1);
  });

  test('FX-T15 ④ [ASVS v5.0.0-2.1.2] 잠금 성공 뒤 저장이 실패하면 잠근 계정을 풀어 보상한다', async () => {
    const who = investigator();
    const created = await createCase(who, CL_COMPENSATE);
    expect(created.statusCode, created.payload).toBe(201);
    const caseId = json(created).caseId as string;
    const before = locks.releases.length;
    locks.holdersNext = [{ accountId: HOLDER, ticketIds: [T_IR20] }];
    store.failNextUpdate = true;
    const r = await send('POST', `/v1/ops/fraud-cases/${caseId}/appeal-requests`, who, {
      idem: randomUUID(),
      body: { accountIds: [A(45)], reasonCategories: ['MACRO_BOT'], dueAt: iso(NOW + 2 * DAY) },
    });
    expect(r.statusCode).toBe(503);
    expect(typeOf(r)).toMatch(/dependency-unavailable$/);
    const released = locks.releases.slice(before).flatMap((x) => x.accountIds);
    expect(released).toContain(A(45));
    // ticket-svc의 판 규칙을 흉내 내는 FakeLocks에서도 실제로 풀려야 한다(IR-20)
    expect(locks.accountLock(caseId, A(45))).toMatchObject({ locked: false });
    expect(locks.ticketLock(T_IR20)).toMatchObject({ locked: false });
    const detail = await send('GET', `/v1/ops/fraud-cases/${caseId}`, who);
    expect(json(detail)).toMatchObject({ status: 'INVESTIGATING', version: 1 });
    expect((json(detail).members as Array<Record<string, unknown>>).every((m) => m.appealResult === 'NOT_REQUESTED')).toBe(true);
  });

  test('FX-T15 ⑦ [ASVS v5.0.0-2.1.2] 동시 소명 요청의 진 쪽은 성공한 쪽 잠금을 다른 판으로 풀지 않는다', async () => {
    const who = investigator();
    const created = await createCase(who, CL_RACE);
    expect(created.statusCode, created.payload).toBe(201);
    const caseId = json(created).caseId as string;
    // 다른 요청이 먼저 사건을 소명 대기(판 2)로 저장한 상황을 만든다
    store.raceNextFor = caseId;
    store.onRace = async (id) => {
      const c = (await store.getCase(id))!;
      const members = c.members.map((m) =>
        m.accountId === A(52) ? { ...m, appealResult: 'PENDING' as const, appealDueAtMs: NOW + 2 * DAY, lockExpiresAtMs: NOW + 14 * DAY } : m,
      );
      store.cases.set(id, {
        ...c,
        status: 'APPEAL_PENDING',
        version: 2,
        members,
        events: [...c.events, { seq: 2, kind: 'APPEAL_REQUESTED', actorId: who['x-user-id']!, note: null, detail: { accountIds: [A(52)] }, occurredAtMs: NOW }],
      });
    };
    const before = locks.releases.length;
    const r = await send('POST', `/v1/ops/fraud-cases/${caseId}/appeal-requests`, who, {
      idem: randomUUID(),
      body: { accountIds: [A(52)], reasonCategories: ['MACRO_BOT'], dueAt: iso(NOW + 2 * DAY) },
    });
    expect(r.statusCode, r.payload).toBe(503);
    // 진 쪽은 자기가 잡은 판(1)이 아니라 성공한 쪽 상태를 보고 풀지 않는다
    expect(locks.releases.slice(before).filter((x) => x.caseId === caseId)).toHaveLength(0);
    expect(locks.accountLock(caseId, A(52))).toMatchObject({ locked: true });
    const detail = await send('GET', `/v1/ops/fraud-cases/${caseId}`, who);
    expect(json(detail)).toMatchObject({ status: 'APPEAL_PENDING', version: 2 });
    expect((json(detail).members as Array<Record<string, unknown>>).find((m) => m.accountId === A(52))).toMatchObject({ appealResult: 'PENDING' });
  });

  test('FX-T15 ⑨ [ASVS v5.0.0-2.1.2] 해제 성공 뒤 저장이 실패하면 새 잠금 판으로 다시 잠그고 같은 If-Match 재시도가 푼다', async () => {
    const who = investigator();
    // ticket-svc에 이미 잠긴 상태를 만든다(판 1)
    locks.holdersNext = [{ accountId: HOLDER, ticketIds: [T_IR20B] }];
    await locks.set({ caseId: CASE_IR20, eventId: EVENT, accountIds: [A(55), A(56)], version: 1, expiresAtMs: NOW + 14 * DAY, actedBy: id(0x900) });
    expect(locks.accountLock(CASE_IR20, A(55))).toMatchObject({ locked: true, version: 1 });
    store.failNextUpdate = true;
    const body = { appealDecisions: [A(55), A(56)].map((accountId) => ({ accountId, decision: 'ACCEPTED' as const, reason: '정상 구매' })) };
    const failed = await send('PATCH', `/v1/ops/fraud-cases/${CASE_IR20}`, who, { ifMatch: '"2"', body });
    expect(failed.statusCode, failed.payload).toBe(503);
    // 해제는 실제로 적용됐고, 재잠금은 그보다 큰 새 판이라 실제로 다시 잠긴다(IR-20)
    const releasedVersion = locks.releases.filter((x) => x.caseId === CASE_IR20).at(-1)!.version;
    expect(releasedVersion).toBeGreaterThan(1);
    const relocked = locks.accountLock(CASE_IR20, A(55))!;
    expect(relocked).toMatchObject({ locked: true });
    expect(relocked.version).toBeGreaterThan(releasedVersion);
    expect(locks.ticketLock(T_IR20B)).toMatchObject({ locked: true });
    // 사건 판은 그대로 2라 같은 If-Match로 다시 시도한다
    const retry = await send('PATCH', `/v1/ops/fraud-cases/${CASE_IR20}`, who, { ifMatch: '"2"', body });
    expect(retry.statusCode, retry.payload).toBe(200);
    expect(json(retry)).toMatchObject({ status: 'CLEARED' });
    const retryRelease = locks.releases.filter((x) => x.caseId === CASE_IR20).at(-1)!;
    expect(retryRelease.version).toBeGreaterThan(relocked.version);
    expect(locks.accountLock(CASE_IR20, A(55))).toMatchObject({ locked: false });
    expect(locks.ticketLock(T_IR20B)).toMatchObject({ locked: false });
  });

  test('FX-T12 ㊲ 잠금 해제가 실패하면 사건을 바꾸지 않고 503이며 같은 판으로 다시 시도한다', async () => {
    const who = investigator();
    locks.failNextRelease = true;
    const r = await send('PATCH', `/v1/ops/fraud-cases/${CASE_IR08}`, who, {
      ifMatch: '"2"',
      body: { appealDecisions: [A(50), A(51)].map((accountId) => ({ accountId, decision: 'ACCEPTED', reason: '정상 구매' })) },
    });
    expect(r.statusCode, r.payload).toBe(503);
    expect(typeOf(r)).toMatch(/dependency-unavailable$/);
    const afterFail = await store.getCase(CASE_IR08);
    expect(afterFail).toMatchObject({ status: 'APPEAL_PENDING', version: 2 });
    expect(afterFail!.events.some((e) => e.kind === 'CLEARED')).toBe(false);
    // 같은 If-Match로 다시 시도하면 해제와 저장이 함께 된다
    const retry = await send('PATCH', `/v1/ops/fraud-cases/${CASE_IR08}`, who, {
      ifMatch: '"2"',
      body: { appealDecisions: [A(50), A(51)].map((accountId) => ({ accountId, decision: 'ACCEPTED', reason: '정상 구매' })) },
    });
    expect(retry.statusCode, retry.payload).toBe(200);
    expect(json(retry)).toMatchObject({ status: 'CLEARED' });
    const retryRelease = locks.releases.filter((x) => x.caseId === CASE_IR08).at(-1)!;
    expect(retryRelease.accountIds).toEqual([A(50), A(51)]);
    expect(retryRelease.version).toBeGreaterThan(0);
  });

  test('FX-T15 ⑤ 받은 사람이 사건 계정이면 알리지 않고 처음 잠긴 계정이 없으면 lockExpiresAt이 null이다', async () => {
    const who = investigator();
    // 받은 사람이 사건 계정이기도 하면 따로 알리지 않는다
    const own = await createCase(who, CL_HOLDER);
    expect(own.statusCode, own.payload).toBe(201);
    const ownId = json(own).caseId as string;
    locks.holdersNext = [{ accountId: A(40), ticketIds: [T1] }];
    const ownNotice = await send('POST', `/v1/ops/fraud-cases/${ownId}/appeal-requests`, who, {
      idem: randomUUID(),
      body: { accountIds: [A(40), A(41)], reasonCategories: ['MACRO_BOT'], dueAt: iso(NOW + 2 * DAY) },
    });
    expect(ownNotice.statusCode, ownNotice.payload).toBe(201);
    expect(json(ownNotice).notifiedHolderCount).toBe(0);
    expect(notifier.holders.filter((h) => h.caseId === ownId)).toHaveLength(0);
    // 이미 잠근 계정만 다시 요청하면 이 요청으로 처음 잠긴 계정이 없어 null이다
    const repeat = await createCase(who, CL_HOLDER2);
    expect(repeat.statusCode, repeat.payload).toBe(201);
    const repeatId = json(repeat).caseId as string;
    const first = await send('POST', `/v1/ops/fraud-cases/${repeatId}/appeal-requests`, who, {
      idem: randomUUID(),
      body: { accountIds: [A(42), A(43)], reasonCategories: ['MACRO_BOT'], dueAt: iso(NOW + 2 * DAY) },
    });
    expect(first.statusCode, first.payload).toBe(201);
    expect(json(first).lockExpiresAt).toBe(iso(NOW + 14 * DAY));
    const removed = await send('PATCH', `/v1/ops/fraud-cases/${repeatId}`, who, { ifMatch: '"2"', body: { removeMembers: [{ accountId: A(43), reason: '잠시 뺌' }] } });
    expect(removed.statusCode, removed.payload).toBe(200);
    const added = await send('PATCH', `/v1/ops/fraud-cases/${repeatId}`, who, { ifMatch: '"3"', body: { addMembers: [{ accountId: A(43), reason: '다시 더함' }] } });
    expect(added.statusCode, added.payload).toBe(200);
    expect((json(added).members as Array<Record<string, unknown>>).find((m) => m.accountId === A(43))).toMatchObject({
      removed: false,
      addedBy: 'INVESTIGATOR',
      appealResult: 'NOT_REQUESTED',
      lockExpiresAt: iso(NOW + 14 * DAY),
    });
    const second = await send('POST', `/v1/ops/fraud-cases/${repeatId}/appeal-requests`, who, {
      idem: randomUUID(),
      body: { accountIds: [A(43)], reasonCategories: ['MACRO_BOT'], dueAt: iso(NOW + 2 * DAY) },
    });
    expect(second.statusCode, second.payload).toBe(201);
    expect(json(second).lockExpiresAt).toBeNull();
    // 잠금 판은 사건 판(4)과 별개의 단조 증가 값이다(IR-20)
    const repeatLocks = locks.sets.filter((s) => s.caseId === repeatId);
    expect(repeatLocks.at(-1)!.version).toBeGreaterThan(repeatLocks[0]!.version);
  });

  test('FX-T15 ⑧ 받은 사람 알림이 실패해도 사건은 소명 대기로 저장되고 실패가 사건 기록에 남는다', async () => {
    const who = investigator();
    const created = await createCase(who, CL_IR07);
    expect(created.statusCode, created.payload).toBe(201);
    const caseId = json(created).caseId as string;
    notifier.failNext = true;
    const r = await send('POST', `/v1/ops/fraud-cases/${caseId}/appeal-requests`, who, {
      idem: randomUUID(),
      body: { accountIds: [A(53)], reasonCategories: ['MACRO_BOT'], dueAt: iso(NOW + 2 * DAY) },
    });
    // 알림이 실패해도 잠금만 남은 500이 아니라 소명 대기로 저장된 201이다
    expect(r.statusCode, r.payload).toBe(201);
    expect(locks.sets.filter((s) => s.caseId === caseId)).toHaveLength(1);
    const detail = await send('GET', `/v1/ops/fraud-cases/${caseId}`, who);
    expect(json(detail)).toMatchObject({ status: 'APPEAL_PENDING' });
    expect(JSON.stringify(json(detail).events)).toContain('HOLDER_NOTICE_FAILED');
  });

  test('FX-T16 ⑩ [ASVS v5.0.0-14.2.2] 조사 경로 성공 응답은 Cache-Control no-store다', async () => {
    const who = investigator();
    const overview = await send('GET', `/v1/ops/events/${EVENT}/fraud-overview`, who);
    expect(overview.statusCode, overview.payload).toBe(200);
    expectNoStore(overview);
    const list = await send('GET', `/v1/ops/fraud-clusters?eventId=${EVENT}`, who);
    expectNoStore(list);
    const cases = await send('GET', `/v1/ops/fraud-cases?eventId=${EVENT}`, who);
    expectNoStore(cases);
    const detail = await send('GET', `/v1/ops/fraud-cases/${CASE_SEEDED}`, who);
    expectNoStore(detail);
    const created = await createCase(who, CL_NOSTORE);
    expect(created.statusCode, created.payload).toBe(201);
    expectNoStore(created);
    const appeal = await send('POST', `/v1/ops/fraud-cases/${json(created).caseId as string}/appeal-requests`, who, {
      idem: randomUUID(),
      body: { accountIds: [A(46)], reasonCategories: ['MACRO_BOT'], dueAt: iso(NOW + 2 * DAY) },
    });
    expect(appeal.statusCode, appeal.payload).toBe(201);
    expectNoStore(appeal);
  });

  test('FX-T12 ㉑ [ASVS v5.0.0-2.1.2] 하루 검증은 열린 사건이 있는 회차만 보고 불일치에 SEV2·내보내기 차단을 남긴다', async () => {
    verifier.mismatchFor = EVENT;
    const job = new VerifyDailySnapshots({ store: store as InvestigationStore, verifier, alerts, events, now: () => clock.now() });
    const out = await job.runOnce();
    // EVENT_VERIFY에는 열린 사건이 없어 검사하지 않는다
    expect(out).toEqual({ checked: 1, mismatched: 1 });
    const beforeAlerts = alerts.calls.filter((a) => a.eventId === EVENT).length;
    expect(alerts.calls.filter((a) => a.eventId === EVENT).at(-1)).toMatchObject({ severity: 'SEV2', version: 1 });
    expect(await store.isSnapshotExportBlocked(EVENT, 1)).toBe(true);
    expect((await store.latestSnapshot(EVENT))!.verifyStatus).toBe('MISMATCH');
    expect(events.lines.filter((e: { opsEvent: string; eventId: string }) => e.opsEvent === 'FRAUD_SNAPSHOT' && e.eventId === EVENT).at(-1)).toMatchObject({ stage: 'VERIFY_FAILED' });
    expect(await store.isSnapshotExportBlocked(EVENT_VERIFY, 1)).toBe(false);
    expect((await store.latestSnapshot(EVENT_VERIFY))!.verifyStatus).toBeNull();
    // 같은 판을 다시 계산해 맞으면 OK·경보 없음이다
    verifier.mismatchFor = undefined;
    const ok = await job.runOnce();
    expect(ok).toEqual({ checked: 1, mismatched: 0 });
    expect(alerts.calls.filter((a) => a.eventId === EVENT).length).toBe(beforeAlerts);
    expect(await store.isSnapshotExportBlocked(EVENT, 1)).toBe(false);
    expect((await store.latestSnapshot(EVENT))!.verifyStatus).toBe('OK');
    expect(events.lines.filter((e: { opsEvent: string; eventId: string }) => e.opsEvent === 'FRAUD_SNAPSHOT' && e.eventId === EVENT).at(-1)).toMatchObject({ stage: 'VERIFIED' });
  });

  test('FX-T18 ④ 원천 보존이 지난 회차는 머리를 볼 수 있지만 다시 돌리기는 410이다', async () => {
    const who = investigator();
    const overview = await send('GET', `/v1/ops/events/${EVENT_OLD}/fraud-overview`, who);
    expect(overview.statusCode, overview.payload).toBe(200);
    expect(json(overview).sourceExpiresAt).toBeDefined();
    expect(Date.parse(String(json(overview).sourceExpiresAt))).toBeLessThanOrEqual(clock.now());
    expect((await send('POST', `/v1/ops/events/${EVENT_OLD}/fraud-cluster-runs`, who, { idem: randomUUID() })).statusCode).toBe(410);
  });

  test('FX-T12 ㉚ 빈 회차는 기록 고정·후보 계산이 null인 200이다', async () => {
    const who = investigator();
    const r = await send('GET', `/v1/ops/events/${EVENT_EMPTY}/fraud-overview`, who);
    expect(r.statusCode, r.payload).toBe(200);
    expect(json(r)).toMatchObject({ eventId: EVENT_EMPTY, snapshot: null, latestRun: null, rerunAllowed: false });
    expect(json(r).summary).toMatchObject({ clusterCount: 0, caseCount: 0 });
  });

  test('IR-01 AZ-T15 ⑧ SCR-071 연결 그래프와 IP 원문 열기는 사유·접속기록·no-store를 지킨다', async () => {
    const who = investigator();
    const g = await send('GET', `/v1/ops/fraud-cases/${CASE_SEEDED}/graph`, who);
    expect(g.statusCode, g.payload).toBe(200);
    expect(json(g)).toMatchObject({ truncated: false });
    expect((json(g).nodes as Array<Record<string, unknown>>).find((n) => n.kind === 'IP')).toMatchObject({ label: '203.0.113.0/24' });
    expect(g.payload).not.toContain('203.0.113.45');

    const before = access.records.length;
    const r = await send('POST', `/v1/ops/fraud-cases/${CASE_SEEDED}/ip-reveals`, who, { body: { nodeIds: ['n-ip'], reason: '수사기관 요청 확인' } });
    expect(r.statusCode, r.payload).toBe(200);
    expect(json(r).items).toEqual([{ nodeId: 'n-ip', ip: '203.0.113.45' }]);
    expect(String(r.headers['cache-control'])).toBe('no-store');
    const record = access.records.slice(before).find((x) => x.action === 'GRAPH_IP_REVEAL')!;
    expect(record).toMatchObject({ accountId: who['x-user-id'], caseId: CASE_SEEDED, outcome: 'ALLOWED' });
    expect(record.detail).toMatchObject({ nodeCount: 1, reason: '수사기관 요청 확인' });
    expect(JSON.stringify(record)).not.toContain('203.0.113.45');

    // 그 사건 그래프의 IP 점이 아니면 422다
    const bad = await send('POST', `/v1/ops/fraud-cases/${CASE_SEEDED}/ip-reveals`, who, { body: { nodeIds: ['n-acc'], reason: '수사기관 요청 확인' } });
    expect(bad.statusCode, bad.payload).toBe(422);
    expect(json(bad).type).toContain('graph-node-not-ip');
  });

  test('F04G ⑥ [ASVS v5.0.0-8.2.1] 그래프·IP 원문은 지정 없음 403, 사건 없음 404, 보존 경계 410, 원천 없음 503이고 실패에 원천·원문 호출이 없다', async () => {
    // 403 — 지정 없는 계정은 본문이 성립해도 열 수 없다
    const outsider = identity.ops('cs_lead');
    admin.seed({ adminAccountId: outsider['x-user-id']!, role: 'cs_lead', designations: [] });
    const beforeDenied = access.records.length;
    const graph403 = await send('GET', `/v1/ops/fraud-cases/${CASE_SEEDED}/graph`, outsider);
    expect(graph403.statusCode, graph403.payload).toBe(403);
    expect(typeOf(graph403)).toMatch(/investigator-required$/);
    const reveal403 = await send('POST', `/v1/ops/fraud-cases/${CASE_SEEDED}/ip-reveals`, outsider, { body: { nodeIds: ['n-ip'], reason: REVEAL_REASON } });
    expect(reveal403.statusCode, reveal403.payload).toBe(403);
    expect(typeOf(reveal403)).toMatch(/investigator-required$/);
    const denied = access.records.slice(beforeDenied).filter((r) => r.outcome === 'DENIED').map((r) => String(r.action));
    expect(denied.sort()).toEqual(['FRAUD_CASE_GRAPH', 'FRAUD_CASE_IP_REVEAL']);
    const noAllowed = (from: number) => access.records.slice(from).every((r) => !(r.action === 'GRAPH_IP_REVEAL' && r.outcome === 'ALLOWED'));
    expect(noAllowed(beforeDenied)).toBe(true);

    // 404 — 사건이 없으면 원천을 읽지 않는다
    const who = investigator();
    const missing = randomUUID();
    const before404 = { graph: graphFake.graphCalls, reveal: graphFake.revealCalls, access: access.records.length };
    const graph404 = await send('GET', `/v1/ops/fraud-cases/${missing}/graph`, who);
    expect(graph404.statusCode, graph404.payload).toBe(404);
    const reveal404 = await send('POST', `/v1/ops/fraud-cases/${missing}/ip-reveals`, who, { body: { nodeIds: ['n-ip'], reason: REVEAL_REASON } });
    expect(reveal404.statusCode, reveal404.payload).toBe(404);
    expect(graphFake.graphCalls, '404는 그래프 원천을 읽지 않는다').toBe(before404.graph);
    expect(graphFake.revealCalls, '404는 원문을 읽지 않는다').toBe(before404.reveal);
    expect(noAllowed(before404.access)).toBe(true);

    // 410 — 보존은 판매 끝 + 31일이다. 정확히 같으면 410, 1ms 남으면 200
    const beforeBoundary = graphFake.graphCalls;
    const notYet = await send('GET', `/v1/ops/fraud-cases/${CASE_GRAPH_EDGE_SOON}/graph`, who);
    expect(notYet.statusCode, notYet.payload).toBe(200);
    expect(graphFake.graphCalls).toBe(beforeBoundary + 1);
    const before410 = { graph: graphFake.graphCalls, reveal: graphFake.revealCalls, access: access.records.length };
    const graph410 = await send('GET', `/v1/ops/fraud-cases/${CASE_GRAPH_EDGE_NOW}/graph`, who);
    expect(graph410.statusCode, graph410.payload).toBe(410);
    expect(typeOf(graph410)).toMatch(/investigation-source-expired$/);
    expect(graphFake.graphCalls, '410은 그래프 원천을 읽지 않는다').toBe(before410.graph);
    const old410 = await send('GET', `/v1/ops/fraud-cases/${CASE_GRAPH_OLD}/graph`, who);
    expect(old410.statusCode, old410.payload).toBe(410);
    const reveal410 = await send('POST', `/v1/ops/fraud-cases/${CASE_GRAPH_EDGE_NOW}/ip-reveals`, who, { body: { nodeIds: ['n-ip'], reason: REVEAL_REASON } });
    expect(reveal410.statusCode, reveal410.payload).toBe(410);
    expect(typeOf(reveal410)).toMatch(/investigation-source-expired$/);
    expect(graphFake.revealCalls, '410은 원문을 읽지 않는다').toBe(before410.reveal);
    expect(noAllowed(before410.access)).toBe(true);

    // 503 — 원천 장애는 dependency-unavailable + Retry-After로 닫고 IP·오류 원문을 싣지 않는다
    graphFake.fail = new FraudGraphUnavailableError('clickhouse down 203.0.113.45');
    try {
      const before503 = { reveal: graphFake.revealCalls, access: access.records.length };
      const graph503 = await send('GET', `/v1/ops/fraud-cases/${CASE_SEEDED}/graph`, who);
      expect(graph503.statusCode, graph503.payload).toBe(503);
      expect(typeOf(graph503)).toMatch(/dependency-unavailable$/);
      expect(graph503.payload).not.toContain('203.0.113');
      expect(graph503.payload).not.toContain('clickhouse down');
      expect(Number(String(graph503.headers['retry-after']))).toBeGreaterThan(0);
      expectNoStore(graph503);
      const reveal503 = await send('POST', `/v1/ops/fraud-cases/${CASE_SEEDED}/ip-reveals`, who, { body: { nodeIds: ['n-ip'], reason: REVEAL_REASON } });
      expect(reveal503.statusCode, reveal503.payload).toBe(503);
      expect(typeOf(reveal503)).toMatch(/dependency-unavailable$/);
      expect(reveal503.payload).not.toContain('203.0.113');
      expect(reveal503.payload).not.toContain('clickhouse down');
      expect(Number(String(reveal503.headers['retry-after']))).toBeGreaterThan(0);
      expectNoStore(reveal503);
      expect(graphFake.revealCalls, '503은 원문을 읽지 않는다').toBe(before503.reveal);
      expect(noAllowed(before503.access)).toBe(true);
    } finally {
      graphFake.fail = null;
    }
  });

  test('F04G ⑦ AZ-T15 ⑧ [ASVS v5.0.0-16.3.3] IP 원문 본문 경계·429·Retry-After·no-store·DENIED 감사와 성공 감사의 원문 IP 비노출', async () => {
    const who = investigator();
    const post = (caseId: string, body: unknown) => send('POST', `/v1/ops/fraud-cases/${caseId}/ip-reveals`, who, { body });
    // 계약(openapi) 경계는 컨트롤러 앞에서 400 validation-failed다: 0·51·중복·사유 4자·501자. 원천·한도는 부르지 않는다
    const beforeSchema = { graph: graphFake.graphCalls, reveal: graphFake.revealCalls, limiter: graphLimiterFake.calls.length };
    for (const body of [
      { nodeIds: [], reason: REVEAL_REASON },
      { nodeIds: Array.from({ length: 51 }, (_, i) => `n-${i}`), reason: REVEAL_REASON },
      { nodeIds: ['n-ip', 'n-ip'], reason: REVEAL_REASON },
      { nodeIds: ['n-ip'], reason: '가나다라' },
      { nodeIds: ['n-ip'], reason: '가'.repeat(501) },
    ]) {
      const r = await post(CASE_SEEDED, body);
      expect(r.statusCode, `${r.payload} ${JSON.stringify(body).slice(0, 120)}`).toBe(400);
      expect(typeOf(r), r.payload).toBe('validation-failed');
    }
    expect(graphFake.graphCalls).toBe(beforeSchema.graph);
    expect(graphFake.revealCalls).toBe(beforeSchema.reveal);
    expect(graphLimiterFake.calls.length).toBe(beforeSchema.limiter);

    // 계약을 통과해도 그 사건의 IP 점이 아니면 422다. IP 점 확인까지만 하고 원문·한도는 부르지 않는다
    const before422 = { graph: graphFake.graphCalls, reveal: graphFake.revealCalls, limiter: graphLimiterFake.calls.length, access: access.records.length };
    const notIp = await post(CASE_SEEDED, { nodeIds: ['n-dev'], reason: REVEAL_REASON });
    expect(notIp.statusCode, notIp.payload).toBe(422);
    expect(json(notIp).type).toContain('graph-node-not-ip');
    expect(graphFake.graphCalls).toBe(before422.graph + 1);
    expect(graphFake.revealCalls).toBe(before422.reveal);
    expect(graphLimiterFake.calls.length).toBe(before422.limiter);
    expect(access.records.slice(before422.access).some((r) => r.action === 'GRAPH_IP_REVEAL' && r.outcome === 'ALLOWED')).toBe(false);

    // 50점·사유 500자와 사유 5자 경계는 통과한다
    const wide = await post(CASE_GRAPH_WIDE, { nodeIds: Array.from({ length: 50 }, (_, i) => `w-ip-${i + 1}`), reason: '가'.repeat(500) });
    expect(wide.statusCode, wide.payload).toBe(200);
    expect(json(wide).items).toBeInstanceOf(Array);
    expect((json(wide).items as unknown[]).length).toBe(50);
    expectNoStore(wide);
    const shortest = await post(CASE_SEEDED, { nodeIds: ['n-ip'], reason: '가나다라마' });
    expect(shortest.statusCode, shortest.payload).toBe(200);
    expect(json(shortest).items).toEqual([{ nodeId: 'n-ip', ip: '203.0.113.45' }]);
    expectNoStore(shortest);

    // 429 — 한도가 거절하면 Retry-After·no-store·DENIED만 남고 원문 IP를 내지 않는다
    const before = access.records.length;
    graphLimiterFake.denyNext = { retryAfterSeconds: 37 };
    graphFake.revealCalls = 0;
    try {
      const limited = await post(CASE_SEEDED, { nodeIds: ['n-ip'], reason: REVEAL_REASON });
      expect(limited.statusCode, limited.payload).toBe(429);
      expect(typeOf(limited)).toMatch(/ip-reveal-rate-limited$/);
      expect(String(limited.headers['retry-after'])).toBe('37');
      expectNoStore(limited);
      expect(limited.payload).not.toContain('203.0.113');
      expect(graphFake.revealCalls, '거절하면 원문을 읽지 않는다').toBe(0);
      const lines = access.records.slice(before).filter((r) => r.action === 'GRAPH_IP_REVEAL');
      expect(lines.some((r) => r.outcome === 'ALLOWED')).toBe(false);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatchObject({
        accountId: who['x-user-id'],
        caseId: CASE_SEEDED,
        outcome: 'DENIED',
        detail: { nodeCount: 1, rateLimited: true, reason: 'ip-reveal-rate-limited' },
      });
      expect(JSON.stringify(lines[0])).not.toContain('203.0.113.45');
      expect(graphLimiterFake.calls.at(-1)).toMatchObject({ accountId: who['x-user-id'], points: 1, nowMs: clock.now() });
    } finally {
      graphLimiterFake.denyNext = null;
    }

    // 성공 감사에도 원문 IP를 싣지 않는다
    const beforeOk = access.records.length;
    const ok = await post(CASE_SEEDED, { nodeIds: ['n-ip'], reason: REVEAL_REASON });
    expect(ok.statusCode, ok.payload).toBe(200);
    expect(json(ok).items).toEqual([{ nodeId: 'n-ip', ip: '203.0.113.45' }]);
    expectNoStore(ok);
    const allowed = access.records.slice(beforeOk).find((r) => r.action === 'GRAPH_IP_REVEAL' && r.outcome === 'ALLOWED')!;
    expect(allowed.detail).toMatchObject({ nodeCount: 1, reason: REVEAL_REASON });
    expect(JSON.stringify(allowed)).not.toContain('203.0.113.45');
  });

  test('F04G ⑩ 빈 원천은 그래프 200 빈 배열·IP 원문 422이고 no-store 경계를 지킨다', async () => {
    const who = investigator();
    const graph = await send('GET', `/v1/ops/fraud-cases/${CASE_GRAPH_EMPTY}/graph`, who);
    expect(graph.statusCode, graph.payload).toBe(200);
    expect(json(graph)).toMatchObject({ nodes: [], edges: [], truncated: false });
    expectNoStore(graph);
    const reveal = await send('POST', `/v1/ops/fraud-cases/${CASE_GRAPH_EMPTY}/ip-reveals`, who, { body: { nodeIds: ['n-ip'], reason: REVEAL_REASON } });
    expect(reveal.statusCode, reveal.payload).toBe(422);
    expectNoStore(reveal);
  });
});

describe('조사 화면 열람의 법정 접속기록(admin_data_access FRAUD_CASE, ADR-0578)', () => {
  /** AppModule이 만든 메모리 저장소에 쓰인 행. 진짜 record를 그대로 부르고 받은 행만 본다 */
  const ledger = () => {
    const spy = vi.spyOn(MemoryAdminDataAccessStore.prototype, 'record');
    return { spy, rowsOf: (who: Record<string, string>) => spy.mock.calls.map(([r]) => r).filter((r) => r.adminAccountId === who['x-user-id']) };
  };
  afterEach(() => vi.restoreAllMocks());

  test('C-T63 ① ③ [ASVS v5.0.0-16.3.2] 조회마다 한 일·대상 ID·계정 수·접속지가 한 행으로 남고, 계정 ID·IP 원문은 없으며, 사유는 IP 원문을 열 때만 있다', async () => {
    const { rowsOf } = ledger();
    const who = investigator();
    const caller = { ...who, 'x-forwarded-for': '203.0.113.77' };
    for (const url of [`/v1/ops/events/${EVENT}/fraud-overview`, `/v1/ops/fraud-clusters?eventId=${EVENT}`, `/v1/ops/fraud-clusters/${CL_MAIN}`, `/v1/ops/fraud-cases?eventId=${EVENT}`, `/v1/ops/fraud-cases/${CASE_SEEDED}`, `/v1/ops/fraud-cases/${CASE_SEEDED}/graph`]) {
      const r = await send('GET', url, caller);
      expect(r.statusCode, `${url} ${r.payload}`).toBe(200);
    }
    expect((await send('POST', `/v1/ops/fraud-cases/${CASE_SEEDED}/ip-reveals`, caller, { body: { nodeIds: ['n-ip'], reason: '수사기관 요청 확인' } })).statusCode).toBe(200);
    const rows = rowsOf(who);
    expect(rows.map((r) => [r.action, r.filter.work, r.reason])).toEqual([
      ['LIST', 'FRAUD_OVERVIEW', null],
      ['LIST', 'FRAUD_CLUSTER_LIST', null],
      ['VIEW_UNMASKED', 'FRAUD_CLUSTER_GET', null],
      ['LIST', 'FRAUD_CASE_LIST', null],
      ['VIEW_UNMASKED', 'FRAUD_CASE_GET', null],
      ['VIEW_UNMASKED', 'FRAUD_CASE_GRAPH', null],
      ['VIEW_UNMASKED', 'GRAPH_IP_REVEAL', '수사기관 요청 확인'],
    ]);
    for (const r of rows) expect(r).toMatchObject({ targetKind: 'FRAUD_CASE', actorRole: 'cs_lead', promoterId: null, sourceIp: '203.0.113.77', sourceService: 'ops-svc', format: null });
    const seeded = (await store.getCase(CASE_SEEDED))!;
    // 그래프의 대상 건수는 점 수(3)가 아니라 계정 수다
    expect(rows[5]).toMatchObject({ filter: { work: 'FRAUD_CASE_GRAPH', caseId: CASE_SEEDED }, eventId: EVENT, targetCount: seeded.members.filter((m) => m.removedAtMs === null).length });
    const filters = JSON.stringify(rows.map((r) => r.filter));
    for (const m of seeded.members) expect(filters).not.toContain(m.accountId);
    expect(filters).not.toContain('203.0.113.45');
  });

  test('C-T63 ① ② [ASVS v5.0.0-16.3.2] 지정이 없거나 역할이 다른 사람의 시도는 FORBIDDEN으로 남고 그날 점검의 OUT_OF_SCOPE가 된다', async () => {
    const { rowsOf } = ledger();
    for (const role of ['commander', 'cs_lead', 'operator', 'cs_agent'] as const) {
      const who = identity.ops(role);
      admin.seed({ adminAccountId: who['x-user-id']!, role, designations: [] });
      expect((await send('GET', `/v1/ops/fraud-cases/${CASE_SEEDED}/graph`, who)).statusCode).toBe(403);
      const rows = rowsOf(who);
      expect(rows, role).toHaveLength(1);
      expect(rows[0]).toMatchObject({ targetKind: 'FRAUD_CASE', actorRole: role, targetCount: 0, reason: null, filter: { denied: 'FORBIDDEN', caseId: CASE_SEEDED } });
      expect(detectInvestigationFindings(rows, { windowFromMs: 0 }).map((f) => [f.rule, f.subjectAccountId])).toEqual([['OUT_OF_SCOPE', who['x-user-id']]]);
    }
  });

  test('C-T63 [ASVS v5.0.0-16.3.2] [ASVS v5.0.0-16.5.3] 접속기록을 남기지 못하면 조사 자료를 주지 않고 503이다', async () => {
    const who = investigator();
    const spy = vi.spyOn(MemoryAdminDataAccessStore.prototype, 'record').mockRejectedValue(new Error('db down'));
    for (const r of [
      await send('GET', `/v1/ops/fraud-cases/${CASE_SEEDED}`, who),
      await send('GET', `/v1/ops/fraud-clusters?eventId=${EVENT}`, who),
      await send('POST', `/v1/ops/fraud-cases/${CASE_SEEDED}/ip-reveals`, who, { body: { nodeIds: ['n-ip'], reason: '수사기관 요청 확인' } }),
    ]) {
      expect(r.statusCode, r.payload).toBe(503);
      expect(typeOf(r)).toMatch(/investigation-access-log-unavailable$/);
      expect(r.payload).not.toContain('203.0.113.45');
      expect(r.payload).not.toContain(A(20));
    }
    expect(spy).toHaveBeenCalledTimes(3);
  });

  test('C-T63 ② [ASVS v5.0.0-16.3.2] [ASVS v5.0.0-16.5.3] 역할이 다른 사람의 거절을 접속기록에 남기지 못하면 500이 아니라 503과 Retry-After다', async () => {
    const spy = vi.spyOn(MemoryAdminDataAccessStore.prototype, 'record').mockRejectedValue(new Error('db down'));
    for (const role of ['operator', 'viewer', 'cs_agent'] as const) {
      const who = identity.ops(role);
      admin.seed({ adminAccountId: who['x-user-id']!, role, designations: [] });
      for (const url of [`/v1/ops/fraud-cases/${CASE_SEEDED}`, `/v1/ops/fraud-clusters?eventId=${EVENT}`]) {
        const r = await send('GET', url, who);
        expect(r.statusCode, `${role} ${url} ${r.payload}`).toBe(503);
        expect(typeOf(r)).toBe('https://peaket.example/problems/investigation-access-log-unavailable');
        expect(r.headers['retry-after']).toBe('1');
      }
    }
    expect(spy).toHaveBeenCalledTimes(6);
  });

  test('FX-T16 사건을 고치는 쓰기는 접속기록 행을 만들지 않는다(사건 기록과 감사 체인이 맡는다)', async () => {
    const { rowsOf } = ledger();
    const who = investigator();
    const r = await send('PATCH', `/v1/ops/fraud-cases/${CASE_SEEDED}`, who, { body: { note: '메모' }, ifMatch: `"${(await store.getCase(CASE_SEEDED))!.version}"` });
    expect(r.statusCode, r.payload).toBe(200);
    expect(rowsOf(who)).toEqual([]);
  });
});
