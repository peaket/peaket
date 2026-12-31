// 사후분석 조사 쪽(단계 시각표·규칙 돌려 보기·보존) HTTP 시험의 공용 조립. 저장소는 메모리 판, 조사 저장소와 계산기만 가짜다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createService, fakeClock } from '@peaket/platform';
import { AppModule } from '../src/app.module.js';
import { MemoryAuditChain } from '../src/modules/audit/index.js';
import {
  MemoryInvestigationStore,
  MemoryRuleTrialStore,
  type FraudCaseRecord,
  type FraudClusterRecord,
  type InvestigationAccessLog,
  type JourneyEvent,
  type RuleThresholds,
  type RuleTrialRunner,
  type StepTimeSource,
  type TrialCandidate,
} from '../src/modules/investigations/index.js';
import { FakeAdminIdentity } from './admin-support.js';
import { FakeIdentity, quiet } from './support.js';

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
export const NOW = Date.parse('2026-12-31T03:00:00.000Z');
export const SALE_START = NOW - 10 * DAY;
export const SALE_ENDS = NOW - 5 * DAY;
export const hex = (c: string): string => c.repeat(64);
export const FINGERPRINT = hex('c');

export const CURRENT_RULES: RuleThresholds = { syncWindowMs: 200, syncMinSteps: 3, velocityMinAccounts: 5, velocityWindowMinutes: 10, ipWindowMinutes: 10, weakGroupMaxAccounts: 20, paymentStrongMinAccounts: 3, timingPercent: 0.1 };

export const candidate = (accounts: readonly string[], o: Partial<TrialCandidate> = {}): TrialCandidate => ({
  members: accounts.map((accountId) => ({ accountId, ticketCount: 3, signals: ['LINK_GRAPH'] })),
  signals: ['LINK_GRAPH'],
  sharedAttributes: ['PAYMENT_METHOD'],
  purchaseCount: accounts.length * 3,
  limitPerPerson: 4,
  scoreBand: 'HIGH',
  ...o,
});

export class FakeStepTimes implements StepTimeSource {
  rows: JourneyEvent[] = [];
  behaviorRows: Awaited<ReturnType<StepTimeSource['behaviors']>> = [];
  readonly behaviorCalls: { journeyIds: readonly string[] }[] = [];
  readonly frozen: number[] = [];
  async events(scope: Parameters<StepTimeSource['events']>[0]) {
    this.frozen.push(scope.frozenAtMs);
    return this.rows.filter((r) => scope.accountIds.includes(r.accountId));
  }
  async behaviors(scope: Parameters<StepTimeSource['behaviors']>[0]) {
    this.behaviorCalls.push({ journeyIds: scope.journeyIds });
    return this.behaviorRows.filter((r) => scope.journeyIds.includes(r.journeyId));
  }
}

export class FakeTrialRunner implements RuleTrialRunner {
  fingerprint = FINGERPRINT;
  base: TrialCandidate[] = [];
  changed: TrialCandidate[] = [];
  readonly calls: Parameters<RuleTrialRunner['run']>[0][] = [];
  async rules() {
    return CURRENT_RULES;
  }
  async run(i: Parameters<RuleTrialRunner['run']>[0]) {
    this.calls.push(i);
    return { baseFingerprint: this.fingerprint, base: this.base, changed: this.changed };
  }
}

class RecordingAccess implements InvestigationAccessLog {
  readonly records: Parameters<InvestigationAccessLog['record']>[0][] = [];
  async record(i: Parameters<InvestigationAccessLog['record']>[0]) {
    this.records.push(i);
  }
}

export interface Reply {
  readonly status: number;
  readonly body: any;
  readonly headers: Record<string, unknown>;
}

const unused = async (): Promise<never> => {
  throw new Error('이 시험이 부르지 않는 포트');
};

export async function startPostSale(o: { enabled?: boolean; keepReduced?: boolean } = {}) {
  const audit = new MemoryAuditChain();
  const store = new MemoryInvestigationStore((r) => audit.append(r));
  const trials = new MemoryRuleTrialStore(store, (r) => audit.append(r));
  const steps = new FakeStepTimes();
  const runner = new FakeTrialRunner();
  const access = new RecordingAccess();
  const admin = new FakeAdminIdentity();
  const identity = new FakeIdentity();
  const clock = fakeClock({ now: NOW });
  const schedule = { get: async () => ({ opensAtMs: SALE_START, saleEndsAtMs: SALE_ENDS, entryOpensAtMs: SALE_ENDS + DAY, entryClosedAtMs: null, perPersonLimit: 4 }) };
  const sentLocks: unknown[] = [];
  const service = await createService({
    name: 'ops-svc-post-sale',
    module: AppModule.register({
      memory: true,
      auditChain: audit,
      adminAccounts: { identity: admin },
      investigations: {
        store,
        schedule,
        locks: { set: async (i) => (sentLocks.push(i), unused()), release: async (i) => (sentLocks.push(i), unused()) },
        notifier: { holderNotice: unused } as never,
        labels: { apply: unused },
        alerts: { raise: unused },
        access,
        events: { emit: () => undefined },
        verifier: { verify: unused },
        stepTimes: steps,
        ruleTrials: { enabled: o.enabled ?? true, store: trials, runner, deployedRuleVersion: 'fraud-rules-v1' },
        keepReduced: o.keepReduced ?? true,
        now: () => clock.now(),
      },
    }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: quiet(),
    adminAuthz: identity,
  });

  const investigator = (role: 'commander' | 'cs_lead' = 'cs_lead', designations: ('FRAUD_INVESTIGATOR' | 'PSEUDONYM_HANDLER')[] = ['FRAUD_INVESTIGATOR']) => {
    const who = identity.ops(role);
    admin.seed({ adminAccountId: who['x-user-id']!, role, designations });
    return who;
  };
  const send = async (method: 'GET' | 'POST' | 'PUT', url: string, who: Record<string, string>, body?: unknown): Promise<Reply> => {
    const r = await service.http.inject({
      method,
      url,
      headers: { ...who, ...(method === 'GET' ? {} : { 'content-type': 'application/json' }), ...(method === 'POST' ? { 'idempotency-key': randomUUID() } : {}) },
      ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
    });
    return { status: r.statusCode, body: r.payload === '' ? undefined : JSON.parse(r.payload), headers: r.headers };
  };
  return { service, store, trials, steps, runner, access, audit, clock, schedule, investigator, send, sentLocks };
}

/** 고정 판 1과 끝난 후보 계산이 있는 회차 하나 */
export async function frozenEvent(store: MemoryInvestigationStore, o: { reduced?: boolean; runDone?: boolean } = {}): Promise<string> {
  const eventId = randomUUID();
  await store.putSnapshot({
    eventId,
    version: 1,
    frozenAtMs: SALE_START + 2 * HOUR,
    invHash: hex('b'),
    prevHash: null,
    tableHashes: {},
    rowCounts: {},
    rangeFromMs: null,
    late: false,
    verifyStatus: null,
    verifiedAtMs: null,
    ...(o.reduced ? { reduced: { atMs: NOW - DAY, hash: hex('d'), tableHashes: {}, rowCounts: {} } } : {}),
  });
  const done = o.runDone ?? true;
  await store.putRun({
    eventId,
    generation: 1,
    attempt: 1,
    trigger: 'SCHEDULED',
    snapshotVersion: 1,
    ruleVersion: 'fraud-rules-v1',
    status: done ? 'DONE' : 'RUNNING',
    failureReason: null,
    resultFingerprint: done ? FINGERPRINT : null,
    clusterCount: done ? 1 : null,
    startedAtMs: SALE_START + 2 * HOUR,
    finishedAtMs: done ? SALE_START + 3 * HOUR : null,
  });
  return eventId;
}

export async function seedCase(store: MemoryInvestigationStore, eventId: string, accounts: readonly string[], status: FraudCaseRecord['status'] = 'INVESTIGATING'): Promise<FraudCaseRecord> {
  const clusterId = randomUUID();
  const members = accounts.map((accountId) => ({ accountId, ticketCount: 3, signals: [], addedBy: 'SYSTEM' as const, removedAtMs: null, appealResult: 'NOT_REQUESTED' as const, appealDueAtMs: null, lockExpiresAtMs: null }));
  const cluster: FraudClusterRecord = { clusterId, eventId, generation: 1, scoreBand: 'HIGH', accountCount: accounts.length, purchaseCount: accounts.length * 3, limitPerPerson: 4, sharedAttributes: [], signals: [], snapshotVersion: 1, createdAtMs: NOW, members };
  store.clusters.set(clusterId, cluster);
  const created: FraudCaseRecord = {
    caseId: randomUUID(),
    eventId,
    clusterId,
    status,
    reasonCategory: 'MACRO_BOT',
    assigneeId: randomUUID(),
    cancelDeadlineAtMs: SALE_ENDS - 2 * HOUR,
    appealDueAtMs: null,
    approvalId: null,
    investigatorOpinion: null,
    outcomeLabel: null,
    version: 1,
    createdAtMs: NOW - DAY,
    closedAtMs: status === 'CLEARED' || status === 'REVERSED' ? NOW - HOUR : null,
    members,
    events: [{ seq: 1, kind: 'CREATED', actorId: null, note: null, detail: null, occurredAtMs: NOW - DAY }],
  };
  await store.putCase(created);
  return created;
}
