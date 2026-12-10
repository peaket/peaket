// F-04-12 배경 작업 조립 시험(동결 로컬, LCH-260, FX-T12 ㉑·㉝).
// 정본: docs/features/forensic-replay.md §6.7.2(하루 검증)·§6.7.3(후보 계산 재시도), 계획 §1.2(스케줄러는 F-04-19).
// 실제 ops·trust·ClickHouse를 부르지 않고 가짜 포트로 조립과 주기만 본다.
import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { createService, fakeClock } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryAuditChain } from '../src/modules/audit/index.js';
import {
  FraudClusterRunService,
  MemoryInvestigationStore,
  SNAPSHOT_VERIFY_SWEEP_MS,
  startSnapshotVerificationSweep,
  VerifyDailySnapshots,
  type FraudAlerts,
  type FraudCaseRecord,
  type FraudForensicsRunner,
  type FraudLabels,
  type FraudNotifier,
  type FraudOpsEventSink,
  type FraudRunRecord,
  type FraudSnapshotRecord,
  type InvestigationAccessLog,
  type SnapshotVerifier,
  type TransferLocks,
} from '../src/modules/investigations/index.js';
import type { SaleScheduleSource } from '../src/modules/readiness/index.js';
import { FakeAdminIdentity } from './admin-support.js';
import { FakeIdentity, quiet } from './support.js';

const HOUR = 3_600_000;
const DAY = 86_400_000;
const NOW = Date.parse('2026-11-25T00:00:00.000Z');
const SHOW = NOW + 7 * DAY;
const hex = (c: string) => c.repeat(64);
const id = (n: number) => `0194b300-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;

const EVENT = id(0x201);
const CASE = id(0x401);
const CLUSTER = id(0x301);
const ACCOUNT = id(0x1001);

const schedule: SaleScheduleSource = {
  get: async () => ({ opensAtMs: SHOW - 7 * DAY, saleEndsAtMs: SHOW - DAY, entryOpensAtMs: SHOW, entryClosedAtMs: SHOW + 3 * HOUR }),
};

const store = new MemoryInvestigationStore();
const calls = { verify: 0, run: 0 };
const verifier: SnapshotVerifier = {
  async verify() {
    calls.verify += 1;
    return { ok: true, mismatchedTables: [] };
  },
};
const runner: FraudForensicsRunner = {
  async run() {
    calls.run += 1;
    return { ok: true, resultFingerprint: hex('a'), clusterCount: 0 };
  },
};
const alerts: FraudAlerts = { raise: async () => {} };
const events: FraudOpsEventSink = { emit: () => {} };
const notifier: FraudNotifier = { holderNotice: async () => {} };
const labels: FraudLabels = { apply: async () => {} };
const access: InvestigationAccessLog = { record: async () => {} };
const locks: TransferLocks = {
  set: async () => ({ lockedTicketCount: 0, withdrawnOfferCount: 0, holders: [] }),
  release: async () => {},
};

const snapshot: FraudSnapshotRecord = {
  eventId: EVENT,
  version: 1,
  frozenAtMs: NOW - HOUR,
  invHash: hex('b'),
  prevHash: null,
  tableHashes: { inv_request: hex('1') },
  rowCounts: { inv_request: 1 },
  rangeFromMs: null,
  late: false,
  verifyStatus: null,
  verifiedAtMs: null,
};

const fraudCase: FraudCaseRecord = {
  caseId: CASE,
  eventId: EVENT,
  clusterId: CLUSTER,
  status: 'INVESTIGATING',
  reasonCategory: 'MACRO_BOT',
  assigneeId: id(0x900),
  cancelDeadlineAtMs: SHOW - 26 * HOUR,
  appealDueAtMs: null,
  approvalId: null,
  investigatorOpinion: null,
  outcomeLabel: null,
  version: 1,
  createdAtMs: NOW - HOUR,
  closedAtMs: null,
  members: [
    {
      accountId: ACCOUNT,
      ticketCount: 1,
      signals: ['LINK_GRAPH'],
      addedBy: 'SYSTEM',
      removedAtMs: null,
      appealResult: 'NOT_REQUESTED',
      appealDueAtMs: null,
      lockExpiresAtMs: null,
    },
  ],
  events: [{ seq: 1, kind: 'CREATED', actorId: id(0x900), note: null, detail: null, occurredAtMs: NOW - HOUR }],
};

const admin = new FakeAdminIdentity();
const clock = fakeClock({ now: NOW });
let svc: Awaited<ReturnType<typeof createService>> | undefined;

beforeAll(async () => {
  await store.putSnapshot(snapshot);
  await store.putCase(fraudCase);
  svc = await createService({
    name: 'ops-svc-investigation-maintenance',
    module: AppModule.register({
      memory: true,
      auditChain: new MemoryAuditChain(),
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
        runner,
        now: () => clock.now(),
      },
    }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: quiet(),
    adminAuthz: new FakeIdentity(),
  });
});

afterAll(async () => {
  await svc?.close();
});

describe('F-04-12 배경 작업 조립', () => {
  test('FX-T12 ㉞ [ASVS v5.0.0-2.1.2] 하루 검증 스윕은 24시간마다 열린 사건의 판을 검증하고 멈추면 다시 부르지 않는다', async () => {
    expect(SNAPSHOT_VERIFY_SWEEP_MS).toBe(24 * 3_600_000);
    const inner = svc!.app.get(VerifyDailySnapshots);
    expect(inner).toBeInstanceOf(VerifyDailySnapshots);

    let ticks = 0;
    const sweep = startSnapshotVerificationSweep({
      verify: {
        async runOnce() {
          ticks += 1;
          return { checked: 2, mismatched: 1 };
        },
      },
      intervalMs: 50,
    });
    expect(await sweep.tick()).toEqual({ checked: 2, mismatched: 1 });
    expect(ticks).toBe(1);
    sweep.stop();
    expect(await sweep.tick()).toEqual({ checked: 0, mismatched: 0 });
    expect(ticks).toBe(1);
  });

  test('FX-T12 ㉟ 조사 모듈은 FraudClusterRunService·VerifyDailySnapshots를 AppModule에서 꺼낼 수 있게 조립한다', async () => {
    const daily = svc!.app.get(VerifyDailySnapshots);
    const out = await daily.runOnce();
    expect(out).toEqual({ checked: 1, mismatched: 0 });
    expect(calls.verify).toBe(1);
    expect((await store.latestSnapshot(EVENT))?.verifyStatus).toBe('OK');

    const runs = svc!.app.get(FraudClusterRunService);
    expect(runs).toBeInstanceOf(FraudClusterRunService);
    const done = await runs.runOnce({ eventId: id(0x202), generation: 1, snapshotVersion: 1, ruleVersion: 'fraud-rules-v1', trigger: 'SCHEDULED' });
    expect(done).toEqual({ status: 'DONE', attempts: 1 });
    const row: FraudRunRecord | null = await store.latestRun(id(0x202));
    expect(row).toMatchObject({ status: 'DONE', trigger: 'SCHEDULED', attempt: 1, clusterCount: 0 });
  });

  test('FX-T12 ㊱ main 조립은 하루 검증 스윕을 켜고 SIGTERM에서 멈춘다', () => {
    const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
    expect(main).toMatch(/startSnapshotVerificationSweep\(/);
    expect(main).toMatch(/service\.app\.get\(VerifyDailySnapshots\)/);
    expect(main).toMatch(/snapshotVerifySweep\.stop\(\)/);
    // 후보 계산 스케줄러(1시간 판 더하기·T+60분)는 F-04-19 몫이라 main에서 타이머를 켜지 않는다
    expect(main).not.toMatch(/startFraudClusterRunSweep/);
  });
});
