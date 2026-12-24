// F-04-19 후보 계산 스케줄러 시험(동결 로컬, LCH-330).
// 실제 ClickHouse·S3·클러스터를 띄우지 않고 가짜 시계·가짜 저장소·가짜 실행기로 T+60·1시간 판 더하기·
// 판매 종료 중단·자동 재시도·중복 방지를 본다. 정본: docs/features/forensic-replay.md §6.7.2·§6.7.3.
import { readFileSync } from 'node:fs';
import type { ExternalRequest } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import {
  CoreFraudEventWindows,
  FraudClusterRunService,
  FraudClusterScheduler,
  FraudEventWindowsUnavailable,
  MemoryInvestigationStore,
  dueSnapshotAtMs,
  onsaleOpensOf,
  startFraudClusterCandidateSweep,
  type FraudAlerts,
  type FraudEventWindow,
  type FraudEventWindows,
  type FraudForensicsRunner,
  type FraudOpsEventSink,
  type FraudRunRecord,
  type FraudSnapshotFreezer,
  type FraudSnapshotRecord,
} from '../src/modules/investigations/index.js';

const HOUR = 3_600_000;
const OPENS = Date.parse('2026-11-25T00:00:00.000Z');
const SALE_ENDS = OPENS + 30 * 24 * HOUR;
const EVENT = '0194b300-0000-7000-8000-000000000201';
const hex = (n: number) => n.toString(16).padStart(64, '0');

const snapshotOf = (o: { version: number; frozenAtMs: number; rangeFromMs: number | null; prevHash: string | null }): FraudSnapshotRecord => ({
  eventId: EVENT,
  version: o.version,
  frozenAtMs: o.frozenAtMs,
  invHash: hex(o.version),
  prevHash: o.prevHash,
  tableHashes: { inv_request: hex(1), inv_step: hex(2), inv_behavior: hex(3), inv_link: hex(4) },
  rowCounts: { inv_request: 1, inv_step: 2, inv_behavior: 3, inv_link: 4 },
  rangeFromMs: o.rangeFromMs,
  late: false,
  verifyStatus: null,
  verifiedAtMs: null,
});

const window = (): FraudEventWindow => ({ eventId: EVENT, opensAtMs: OPENS, saleEndsAtMs: SALE_ENDS, limitPerPerson: 4 });
const windows = (items: readonly FraudEventWindow[]): FraudEventWindows => ({ list: async () => items });

describe('F-04-19 후보 계산 스케줄러', () => {
  test('F-04-19 ③ 판 고정 시각은 T+60분부터 1시간마다이고 판매 종료 뒤에는 없다', () => {
    expect(dueSnapshotAtMs({ nowMs: OPENS + 59 * 60_000, opensAtMs: OPENS, saleEndsAtMs: SALE_ENDS })).toBeNull();
    expect(dueSnapshotAtMs({ nowMs: OPENS + 60 * 60_000, opensAtMs: OPENS, saleEndsAtMs: SALE_ENDS })).toBe(OPENS + HOUR);
    expect(dueSnapshotAtMs({ nowMs: OPENS + 2 * HOUR - 1, opensAtMs: OPENS, saleEndsAtMs: SALE_ENDS })).toBe(OPENS + HOUR);
    expect(dueSnapshotAtMs({ nowMs: OPENS + 3 * HOUR + 10 * 60_000, opensAtMs: OPENS, saleEndsAtMs: SALE_ENDS })).toBe(OPENS + 3 * HOUR);
    expect(dueSnapshotAtMs({ nowMs: SALE_ENDS, opensAtMs: OPENS, saleEndsAtMs: SALE_ENDS })).toBeNull();
    expect(dueSnapshotAtMs({ nowMs: OPENS + HOUR, opensAtMs: OPENS, saleEndsAtMs: OPENS })).toBeNull();
  });

  test('F-04-19 ④ T+60분에 판 1과 후보 계산을 한 번 하고, 같은 시각을 다시 돌아도 중복하지 않는다', async () => {
    let now = OPENS + HOUR;
    const store = new MemoryInvestigationStore();
    const freezes: Parameters<FraudSnapshotFreezer['freeze']>[0][] = [];
    const runs: Parameters<FraudClusterRunService['runOnce']>[0][] = [];
    const freezer: FraudSnapshotFreezer = {
      async freeze(i) {
        freezes.push(i);
        return snapshotOf({ version: i.version, frozenAtMs: i.frozenAtMs, rangeFromMs: i.rangeFromMs, prevHash: i.prevHash });
      },
    };
    const scheduler = new FraudClusterScheduler({
      store,
      freezer,
      runs: {
        async runOnce(i) {
          runs.push(i);
          return { status: 'DONE', attempts: 1 };
        },
      },
      windows: windows([window()]),
      now: () => now,
    });

    expect(await scheduler.tick()).toEqual({ snapshots: 1, runs: 1, errors: 0, skipped: false });
    expect(freezes).toEqual([{ eventId: EVENT, version: 1, frozenAtMs: OPENS + HOUR, rangeFromMs: null, prevHash: null, late: false }]);
    expect(runs).toEqual([{ eventId: EVENT, generation: 1, snapshotVersion: 1, frozenAtMs: OPENS + HOUR, rangeFromMs: null, limitPerPerson: 4, ruleVersion: 'fraud-rules-v1', trigger: 'SCHEDULED' }]);
    expect((await store.latestSnapshot(EVENT))?.version).toBe(1);

    now = OPENS + HOUR + 30 * 60_000;
    expect(await scheduler.tick()).toEqual({ snapshots: 0, runs: 0, errors: 0, skipped: false });
    expect(freezes).toHaveLength(1);
    expect(runs).toHaveLength(1);
  });

  test('F-04-19 ⑯ 후보 계산은 판 2에서도 누적 범위를 읽고 회차별 1인 한도를 넘긴다', async () => {
    const now = OPENS + 2 * HOUR;
    const store = new MemoryInvestigationStore();
    await store.putSnapshot(snapshotOf({ version: 1, frozenAtMs: OPENS + HOUR, rangeFromMs: null, prevHash: null }));
    const runs: Parameters<FraudClusterRunService['runOnce']>[0][] = [];
    const scheduler = new FraudClusterScheduler({
      store,
      freezer: { async freeze(i) { return snapshotOf({ version: i.version, frozenAtMs: i.frozenAtMs, rangeFromMs: i.rangeFromMs, prevHash: i.prevHash }); } },
      runs: { async runOnce(i) { runs.push(i); return { status: 'DONE', attempts: 1 }; } },
      windows: windows([{ ...window(), limitPerPerson: 6 }]),
      now: () => now,
    });
    await scheduler.tick();
    expect(runs[0]).toMatchObject({ snapshotVersion: 2, rangeFromMs: null, limitPerPerson: 6 });
  });

  test('F-04-19 ⑰ ST-T23 적재가 따라오지 않으면 기다렸다가 30분 뒤 늦은 적재로 고정하고 SEV3를 남긴다', async () => {
    let now = OPENS + HOUR;
    let calls = 0;
    const freezes: Parameters<FraudSnapshotFreezer['freeze']>[0][] = [];
    const raised: Parameters<FraudAlerts['raise']>[0][] = [];
    const scheduler = new FraudClusterScheduler({
      store: new MemoryInvestigationStore(),
      alerts: { async raise(i) { raised.push(i); } },
      freezer: {
        async decide() {
          calls += 1;
          return calls === 1 ? { action: 'wait' as const, late: false } : { action: 'freeze' as const, late: true };
        },
        async freeze(i) {
          freezes.push(i);
          return { ...snapshotOf({ version: i.version, frozenAtMs: i.frozenAtMs, rangeFromMs: i.rangeFromMs, prevHash: i.prevHash }), late: i.late };
        },
      },
      runs: { async runOnce() { return { status: 'DONE', attempts: 1 }; } },
      windows: windows([window()]),
      now: () => now,
    });
    expect(await scheduler.tick()).toEqual({ snapshots: 0, runs: 0, errors: 0, skipped: false });
    expect(freezes).toHaveLength(0);

    now = OPENS + HOUR + 5 * 60_000;
    expect(await scheduler.tick()).toEqual({ snapshots: 1, runs: 1, errors: 0, skipped: false });
    expect(freezes[0]?.late).toBe(true);
    expect(raised).toEqual([{ eventId: EVENT, version: 1, severity: 'SEV3', kind: 'FRAUD_SNAPSHOT_LATE' }]);
  });

  test('F-04-19 ⑤ ST-T23 다음 시간에는 직전 고정 시각·판 해시를 이어 판을 더하고 늦게 돈 바퀴는 최근 시각 하나만 만든다', async () => {
    let now = OPENS + 2 * HOUR;
    const store = new MemoryInvestigationStore();
    const freezes: Parameters<FraudSnapshotFreezer['freeze']>[0][] = [];
    const runs: Parameters<FraudClusterRunService['runOnce']>[0][] = [];
    const freezer: FraudSnapshotFreezer = {
      async freeze(i) {
        freezes.push(i);
        return snapshotOf({ version: i.version, frozenAtMs: i.frozenAtMs, rangeFromMs: i.rangeFromMs, prevHash: i.prevHash });
      },
    };
    const scheduler = new FraudClusterScheduler({
      store,
      freezer,
      runs: {
        async runOnce(i) {
          runs.push(i);
          return { status: 'DONE', attempts: 1 };
        },
      },
      windows: windows([window()]),
      now: () => now,
    });

    await scheduler.tick();
    now = OPENS + 4 * HOUR + 5 * 60_000;
    await scheduler.tick();
    expect(freezes).toHaveLength(2);
    expect(freezes[1]).toEqual({
      eventId: EVENT,
      version: 2,
      frozenAtMs: OPENS + 4 * HOUR,
      rangeFromMs: OPENS + 2 * HOUR,
      prevHash: hex(1),
      late: false,
    });
    // 후보 계산은 판 2에서도 고정 시각까지 누적해 읽는다(range_from은 해시 범위일 뿐이다).
    expect(runs[1]).toMatchObject({ generation: 2, snapshotVersion: 2, rangeFromMs: null, limitPerPerson: 4 });

    now = SALE_ENDS;
    expect(await scheduler.tick()).toEqual({ snapshots: 0, runs: 0, errors: 0, skipped: false });
    expect(freezes).toHaveLength(2);
  });

  test('F-04-19 ⑥ 다시 시작해도 이미 있는 판의 후보 계산이 빠졌으면 이어서 하고, 있으면 다시 부르지 않는다', async () => {
    const store = new MemoryInvestigationStore();
    await store.putSnapshot(snapshotOf({ version: 1, frozenAtMs: OPENS + HOUR, rangeFromMs: null, prevHash: null }));
    let frozen = 0;
    let run = 0;
    const scheduler = new FraudClusterScheduler({
      store,
      freezer: {
        async freeze(i) {
          frozen += 1;
          return snapshotOf({ version: i.version, frozenAtMs: i.frozenAtMs, rangeFromMs: i.rangeFromMs, prevHash: i.prevHash });
        },
      },
      runs: {
        async runOnce() {
          run += 1;
          return { status: 'DONE', attempts: 1 };
        },
      },
      windows: windows([window()]),
      now: () => OPENS + 90 * 60_000,
    });

    expect(await scheduler.tick()).toEqual({ snapshots: 0, runs: 1, errors: 0, skipped: false });
    expect(frozen).toBe(0);
    expect(run).toBe(1);

    await store.putRun({
      eventId: EVENT,
      generation: 1,
      attempt: 1,
      trigger: 'SCHEDULED',
      snapshotVersion: 1,
      ruleVersion: 'fraud-rules-v1',
      status: 'DONE',
      failureReason: null,
      resultFingerprint: hex(9),
      clusterCount: 0,
      startedAtMs: OPENS + HOUR,
      finishedAtMs: OPENS + HOUR + 1000,
    });
    expect(await scheduler.tick()).toEqual({ snapshots: 0, runs: 0, errors: 0, skipped: false });
    expect(run).toBe(1);
  });

  test('F-04-19 ⑮ 다시 시작할 때 남은 자동 재시도가 있으면 다음 시도부터 이어서 한다', async () => {
    const store = new MemoryInvestigationStore();
    await store.putSnapshot(snapshotOf({ version: 1, frozenAtMs: OPENS + HOUR, rangeFromMs: null, prevHash: null }));
    await store.putRun({
      eventId: EVENT,
      generation: 1,
      attempt: 1,
      trigger: 'SCHEDULED',
      snapshotVersion: 1,
      ruleVersion: 'fraud-rules-v1',
      status: 'FAILED',
      failureReason: 'OTHER',
      resultFingerprint: null,
      clusterCount: null,
      startedAtMs: OPENS + HOUR,
      finishedAtMs: OPENS + HOUR + 1000,
    });
    const calls: Parameters<FraudClusterRunService['runOnce']>[0][] = [];
    const scheduler = new FraudClusterScheduler({
      store,
      freezer: { async freeze(i) { return snapshotOf({ version: i.version, frozenAtMs: i.frozenAtMs, rangeFromMs: i.rangeFromMs, prevHash: i.prevHash }); } },
      runs: {
        async runOnce(i) {
          calls.push(i);
          return { status: 'DONE', attempts: 3 };
        },
      },
      windows: windows([window()]),
      now: () => OPENS + 90 * 60_000,
    });

    expect(await scheduler.tick()).toEqual({ snapshots: 0, runs: 1, errors: 0, skipped: false });
    expect(calls).toEqual([{
      eventId: EVENT,
      generation: 1,
      snapshotVersion: 1,
      frozenAtMs: OPENS + HOUR,
      rangeFromMs: null,
      limitPerPerson: 4,
      ruleVersion: 'fraud-rules-v1',
      trigger: 'AUTO_RETRY',
      startAttempt: 2,
    }]);
  });

  test('F-04-19 ⑦ 실행기 실패는 FraudClusterRunService가 네 번 시도하고 네 번째에 SEV3를 한 번 낸다', async () => {
    const store = new MemoryInvestigationStore();
    let attempts = 0;
    const runner: FraudForensicsRunner = {
      async run() {
        attempts += 1;
        return { ok: false, error: new Error('clickhouse down') };
      },
    };
    const alerts: { kind: string }[] = [];
    const events: string[] = [];
    const clusterRun = new FraudClusterRunService({
      store,
      runner,
      alerts: { async raise(i) { alerts.push({ kind: i.kind }); } } satisfies FraudAlerts,
      events: { emit(i) { events.push(`${i.stage}:${i.attempt}`); } } satisfies FraudOpsEventSink,
      now: () => OPENS + HOUR,
    });
    const scheduler = new FraudClusterScheduler({
      store,
      freezer: { async freeze(i) { return snapshotOf({ version: i.version, frozenAtMs: i.frozenAtMs, rangeFromMs: i.rangeFromMs, prevHash: i.prevHash }); } },
      runs: clusterRun,
      windows: windows([window()]),
      now: () => OPENS + HOUR,
    });

    expect(await scheduler.tick()).toEqual({ snapshots: 1, runs: 1, errors: 0, skipped: false });
    expect(attempts).toBe(4);
    const rows: FraudRunRecord[] = await store.listRuns(EVENT);
    expect(rows.map((r) => [r.attempt, r.trigger, r.status])).toEqual([
      [1, 'SCHEDULED', 'FAILED'],
      [2, 'AUTO_RETRY', 'FAILED'],
      [3, 'AUTO_RETRY', 'FAILED'],
      [4, 'AUTO_RETRY', 'FAILED'],
    ]);
    expect(alerts).toEqual([{ kind: 'FRAUD_CLUSTER_RUN_FAILED' }]);
    expect(events).toEqual(['FAILED:1', 'FAILED:2', 'FAILED:3', 'FAILED:4']);
  });

  test('F-04-19 ⑭ 실행기가 값을 닫지 않고 던져도 네 번 시도하고 네 번째에 SEV3를 낸다', async () => {
    const store = new MemoryInvestigationStore();
    let attempts = 0;
    let alerts = 0;
    const clusterRun = new FraudClusterRunService({
      store,
      runner: {
        async run() {
          attempts += 1;
          throw new Error('spawn failed');
        },
      },
      alerts: { async raise() { alerts += 1; } },
      events: { emit() {} },
      now: () => OPENS + HOUR,
    });
    const scheduler = new FraudClusterScheduler({
      store,
      freezer: { async freeze(i) { return snapshotOf({ version: i.version, frozenAtMs: i.frozenAtMs, rangeFromMs: i.rangeFromMs, prevHash: i.prevHash }); } },
      runs: clusterRun,
      windows: windows([window()]),
      now: () => OPENS + HOUR,
    });
    await expect(scheduler.tick()).resolves.toMatchObject({ snapshots: 1, runs: 1, errors: 0 });
    expect(attempts).toBe(4);
    expect(alerts).toBe(1);
    expect((await store.listRuns(EVENT)).map((r) => r.status)).toEqual(['FAILED', 'FAILED', 'FAILED', 'FAILED']);
  });

  test('F-04-19 ⑧ 판을 만들지 못한 회차는 후보 계산을 부르지 않고 onError에 남긴다', async () => {
    const store = new MemoryInvestigationStore();
    const errors: unknown[] = [];
    let run = 0;
    const scheduler = new FraudClusterScheduler({
      store,
      freezer: { async freeze() { throw new Error('snapshot failed'); } },
      runs: { async runOnce() { run += 1; return { status: 'DONE', attempts: 1 }; } },
      windows: windows([window()]),
      now: () => OPENS + HOUR,
      onError: (e) => errors.push(e),
    });

    expect(await scheduler.tick()).toEqual({ snapshots: 0, runs: 0, errors: 1, skipped: false });
    expect(run).toBe(0);
    expect(errors).toHaveLength(1);
  });

  test('F-04-19 ⑨ 진행 중 tick과 겹치면 두 번째는 건너뛰고, 타이머를 멈추면 더 부르지 않는다', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let ticks = 0;
    const scheduler = new FraudClusterScheduler({
      store: new MemoryInvestigationStore(),
      freezer: { async freeze(i) { return snapshotOf({ version: i.version, frozenAtMs: i.frozenAtMs, rangeFromMs: i.rangeFromMs, prevHash: i.prevHash }); } },
      runs: { async runOnce() { return { status: 'DONE', attempts: 1 }; } },
      windows: { async list() { ticks += 1; await gate; return []; } },
      now: () => OPENS + HOUR,
    });

    const first = scheduler.tick();
    await expect(scheduler.tick()).resolves.toEqual({ snapshots: 0, runs: 0, errors: 0, skipped: true });
    release();
    await expect(first).resolves.toEqual({ snapshots: 0, runs: 0, errors: 0, skipped: false });
    expect(ticks).toBe(1);

    let swept = 0;
    const sweep = startFraudClusterCandidateSweep({
      scheduler: { async tick() { swept += 1; return { snapshots: 0, runs: 0, errors: 0, skipped: false }; } },
      intervalMs: 10,
    });
    await new Promise((resolve) => setTimeout(resolve, 35));
    sweep.stop();
    const before = swept;
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(swept).toBe(before);
    expect(swept).toBeGreaterThan(0);
  });

  test('F-04-19 ⑩ core 회차 원천은 판매가 열린 회차만 골라 판매 종료 창을 만들고 응답이 틀리면 닫는다', async () => {
    const requests: ExternalRequest[] = [];
    const client = {
      async request(i: ExternalRequest) {
        requests.push(i);
        return {
          ok: true,
          status: 200,
          async json() {
            return { items: [{ eventId: EVENT, opensAt: new Date(OPENS).toISOString() }] };
          },
        } as Response;
      },
    };
    const source = new CoreFraudEventWindows({
      client,
      schedule: { get: async () => ({ opensAtMs: OPENS, saleEndsAtMs: SALE_ENDS, entryOpensAtMs: null, entryClosedAtMs: null }) },
      limitPerPerson: 4,
      internalToken: 'internal',
      lookbackMs: 7 * 24 * HOUR,
    });
    await expect(source.list(OPENS + HOUR)).resolves.toEqual([window()]);
    expect(requests[0]!.path).toBe('/internal/v1/events/onsale-opens');
    expect(requests[0]!.query).toEqual({ from: new Date(OPENS + HOUR - 7 * 24 * HOUR).toISOString(), to: new Date(OPENS + HOUR).toISOString() });

    const bad = new CoreFraudEventWindows({
      client: { async request() { return { ok: true, status: 200, async json() { return {}; } } as Response; } },
      schedule: { get: async () => undefined },
      limitPerPerson: 4,
    });
    await expect(bad.list(OPENS + HOUR)).rejects.toBeInstanceOf(FraudEventWindowsUnavailable);
    expect(() => onsaleOpensOf({ items: [{ eventId: EVENT, opensAt: 'not-iso' }] })).toThrow(FraudEventWindowsUnavailable);
    expect(() => onsaleOpensOf({ items: [{}] })).toThrow(FraudEventWindowsUnavailable);
  });

  test('F-04-19 ⑪ main 조립은 CLI 환경 값이 있을 때 실제 실행기·검증기·스케줄러를 쓰고 SIGTERM에서 멈춘다', () => {
    const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
    expect(main).toMatch(/assembleInvForensics\(/);
    expect(main).toMatch(/runner: invForensics\.runner/);
    expect(main).toMatch(/verifier: invForensics\.verifier/);
    expect(main).toMatch(/new FraudClusterScheduler\(/);
    expect(main).toMatch(/startFraudClusterCandidateSweep\(/);
    expect(main).toMatch(/fraudClusterSweep\?\.stop\(\)/);
    const assembly = readFileSync(new URL('../src/modules/investigations/adapters/inv-forensics-wiring.ts', import.meta.url), 'utf8');
    expect(assembly).toMatch(/new InvForensicsClusterRunner\(/);
    expect(assembly).toMatch(/new InvForensicsSnapshotVerifier\(/);
    expect(assembly).toMatch(/new InvForensicsSnapshotFreezer\(/);
    expect(assembly).toMatch(/UnavailableFraudForensicsRunner/);
    expect(assembly).toMatch(/UnavailableSnapshotVerifier/);
  });
});
