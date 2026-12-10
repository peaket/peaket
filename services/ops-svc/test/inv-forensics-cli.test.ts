// F-04-12·F-04-19 inv-forensics CLI 실행기 시험(동결 로컬, LCH-260·LCH-330).
// 실제 ClickHouse·프로세스를 띄우지 않고 가짜 spawn으로 인자·환경·시간 제한·종료 코드·stdout 한 줄 규칙을 본다.
import { describe, expect, test } from 'vitest';
import {
  FraudClusterRunService,
  InvForensicsCli,
  InvForensicsCliError,
  InvForensicsClusterRunner,
  InvForensicsSnapshotFreezer,
  InvForensicsSnapshotVerifier,
  InvForensicsTimeoutError,
  MemoryInvestigationStore,
  classifyRunFailure,
  clusterArgs,
  invForensicsEnv,
  invForensicsWiringFromEnv,
  assembleInvForensics,
  parseInvForensicsJson,
  snapshotArgs,
  type FraudAlerts,
  type FraudOpsEventSink,
  type InvForensicsSpawn,
  type InvForensicsSpawnResult,
} from '../src/modules/investigations/index.js';

const NOW = Date.parse('2026-11-25T00:00:00.000Z');
const HOUR = 3_600_000;
const EVENT = '0194b300-0000-7000-8000-000000000201';
const ACCOUNT = '0194b300-0000-7000-8000-000000001001';
const hex = (c: string) => c.repeat(64);
const SCRIPT = '/srv/inv-forensics/dist/main.js';

interface Call {
  command: readonly string[];
  env: NodeJS.ProcessEnv;
  timeoutMs: number;
}

const capture = (result: InvForensicsSpawnResult | ((i: { command: readonly string[] }) => InvForensicsSpawnResult)): { calls: Call[]; spawn: InvForensicsSpawn } => {
  const calls: Call[] = [];
  return {
    calls,
    spawn: async (i) => {
      calls.push(i);
      return typeof result === 'function' ? result(i) : result;
    },
  };
};

const ok = (stdout: string): InvForensicsSpawnResult => ({ code: 0, signal: null, stdout, stderr: '', timedOut: false });

const snapshotJson = (o?: { invHash?: string; stepHash?: string; frozenAt?: string }): Record<string, unknown> => ({
  eventId: EVENT,
  version: 2,
  frozenAt: o?.frozenAt ?? '2026-11-25T02:00:00.000Z',
  invHash: o?.invHash ?? hex('a'),
  prevHash: hex('b'),
  tableHashes: { inv_request: hex('1'), inv_step: o?.stepHash ?? hex('2'), inv_behavior: hex('3'), inv_link: hex('4') },
  rowCounts: { inv_request: 1, inv_step: 2, inv_behavior: 3, inv_link: 4 },
  rangeFrom: '2026-11-25T01:00:00.000Z',
  late: false,
});

const clusterJson = (): Record<string, unknown> => ({
  eventId: EVENT,
  snapshotVersion: 7,
  ruleVersion: 'fraud-rules-v1',
  candidateCount: 1,
  resultFingerprint: hex('c'),
  clusters: [
    {
      accounts: [ACCOUNT],
      accountCount: 1,
      purchaseCount: 2,
      limitPerPerson: 4,
      scoreBand: 'HIGH',
      sharedAttributes: ['DEVICE'],
      signals: ['LINK_GRAPH'],
      members: [{ accountId: ACCOUNT, signals: ['LINK_GRAPH'], ticketCount: 2 }],
      candidate: true,
    },
  ],
});

const schedule = { get: async () => ({ opensAtMs: NOW, saleEndsAtMs: NOW + 30 * 24 * HOUR, entryOpensAtMs: null, entryClosedAtMs: null }) };

describe('F-04-12·19 inv-forensics CLI 실행기', () => {
  test('F-04-12 IR-18 ① 후보 계산 CLI는 고정 인자·환경으로 부르고 JSON 한 줄의 지문·후보 수를 돌려준다', async () => {
    const { calls, spawn } = capture(ok(`${JSON.stringify(clusterJson())}\n`));
    const cli = new InvForensicsCli({ scriptPath: SCRIPT, env: { PEAKET_CLICKHOUSE_URL: 'http://clickhouse:8123', PEAKET_DATABASE_URL: 'postgres://secret' }, spawn });
    const runner = new InvForensicsClusterRunner({ cli, schedule, limitPerPerson: 4, now: () => NOW });
    const out = await runner.run({ eventId: EVENT, generation: 7, attempt: 1, snapshotVersion: 7, frozenAtMs: NOW + 7 * HOUR, rangeFromMs: NOW + 6 * HOUR, ruleVersion: 'fraud-rules-v1' });

    expect(out).toMatchObject({ ok: true, resultFingerprint: hex('c'), clusterCount: 1 });
    expect(out.ok && out.result).toMatchObject({ candidateCount: 1 });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.command).toEqual([
      process.execPath,
      SCRIPT,
      'cluster',
      '--event',
      EVENT,
      '--limit',
      '4',
      '--sale-start',
      '2026-11-25T00:00:00.000Z',
      '--frozen-at',
      '2026-11-25T07:00:00.000Z',
      '--range-from',
      '2026-11-25T06:00:00.000Z',
      '--snapshot-version',
      '7',
      '--rule-version',
      'fraud-rules-v1',
    ]);
    expect(calls[0]!.env.PEAKET_CLICKHOUSE_URL).toBe('http://clickhouse:8123');
    expect(calls[0]!.env.PEAKET_DATABASE_URL).toBeUndefined();
    expect(invForensicsEnv({ PEAKET_CLICKHOUSE_URL: 'x', PEAKET_DATABASE_URL: 'y', PEAKET_INV_READER_USER: 'u' })).toEqual({ PEAKET_CLICKHOUSE_URL: 'x', PEAKET_INV_READER_USER: 'u' });
    expect(calls[0]!.timeoutMs).toBe(600_000);
  });

  test('F-04-19 ① 후보 계산은 게시물 파일이 있으면 --posts를 더하고 없으면 넣지 않는다', () => {
    expect(clusterArgs({ eventId: EVENT, limitPerPerson: 4, saleStartMs: NOW, frozenAtMs: NOW + HOUR, rangeFromMs: null, snapshotVersion: 1, ruleVersion: 'v1' })).not.toContain('--posts');
    expect(clusterArgs({ eventId: EVENT, limitPerPerson: 4, saleStartMs: NOW, frozenAtMs: NOW + HOUR, rangeFromMs: null, snapshotVersion: 1, ruleVersion: 'v1', postsPath: '/tmp/posts.json' })).toContain('--posts');
  });

  test('F-04-19 ⑫ 실행기가 후보 결과를 실어 오면 FraudClusterRunService가 후보 묶음을 저장한다', async () => {
    const store = new MemoryInvestigationStore();
    const service = new FraudClusterRunService({
      store,
      runner: {
        async run() {
          return { ok: true, resultFingerprint: hex('c'), clusterCount: 1, result: clusterJson() };
        },
      },
      alerts: { async raise() {} } satisfies FraudAlerts,
      events: { emit() {} } satisfies FraudOpsEventSink,
      now: () => NOW,
    });
    await expect(service.runOnce({ eventId: EVENT, generation: 3, snapshotVersion: 3, ruleVersion: 'fraud-rules-v1', trigger: 'SCHEDULED' })).resolves.toEqual({ status: 'DONE', attempts: 1 });
    const page = await store.listClusters({ eventId: EVENT, generation: 3, sort: 'SCORE_DESC', limit: 10 });
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({ eventId: EVENT, generation: 3, accountCount: 1, purchaseCount: 2, snapshotVersion: 3 });
  });

  test('F-04-12 IR-18 ② CLI가 0이 아닌 코드로 끝나면 SOURCE_READ_FAILED로 닫고 원문 stdout을 쓰지 않는다', async () => {    const { spawn } = capture({ code: 2, signal: null, stdout: `${JSON.stringify(clusterJson())}\n`, stderr: 'clickhouse read failed', timedOut: false });
    const cli = new InvForensicsCli({ scriptPath: SCRIPT, spawn });
    const runner = new InvForensicsClusterRunner({ cli, schedule });
    const out = await runner.run({ eventId: EVENT, generation: 1, attempt: 1, snapshotVersion: 1, frozenAtMs: NOW + HOUR, rangeFromMs: null, ruleVersion: 'fraud-rules-v1' });

    expect(out.ok).toBe(false);
    expect(!out.ok && out.error).toBeInstanceOf(InvForensicsCliError);
    expect(!out.ok && classifyRunFailure(out.error)).toBe('SOURCE_READ_FAILED');
    expect(String(!out.ok ? (out.error as Error).message : '')).toContain('clickhouse read failed');
  });

  test('F-04-12 IR-18 ③ 시간 제한을 넘기면 TIMEOUT으로 분류한다', async () => {
    const { spawn } = capture({ code: null, signal: 'SIGKILL', stdout: '', stderr: '', timedOut: true });
    const cli = new InvForensicsCli({ scriptPath: SCRIPT, timeoutMs: 1234, spawn });
    const runner = new InvForensicsClusterRunner({ cli, schedule });
    const out = await runner.run({ eventId: EVENT, generation: 1, attempt: 1, snapshotVersion: 1, frozenAtMs: NOW + HOUR, rangeFromMs: null, ruleVersion: 'fraud-rules-v1' });

    expect(out.ok).toBe(false);
    expect(!out.ok && out.error).toBeInstanceOf(InvForensicsTimeoutError);
    expect(!out.ok && classifyRunFailure(out.error)).toBe('TIMEOUT');
  });

  test('F-04-12 IR-18 ④ 판매 설정이 없는 회차는 실행기를 부르지 않고 SOURCE_READ_FAILED다', async () => {
    const { calls, spawn } = capture(ok(`${JSON.stringify(clusterJson())}\n`));
    const cli = new InvForensicsCli({ scriptPath: SCRIPT, spawn });
    const runner = new InvForensicsClusterRunner({ cli, schedule: { get: async () => undefined } });
    const out = await runner.run({ eventId: EVENT, generation: 1, attempt: 1, snapshotVersion: 1, frozenAtMs: NOW + HOUR, rangeFromMs: null, ruleVersion: 'fraud-rules-v1' });

    expect(out.ok).toBe(false);
    expect(!out.ok && classifyRunFailure(out.error)).toBe('SOURCE_READ_FAILED');
    expect(calls).toHaveLength(0);
  });

  test('F-04-12 IR-18 ⑧ 고정 시각이 없는 실행 요청은 CLI를 부르지 않고 SOURCE_READ_FAILED로 닫는다', async () => {
    const { calls, spawn } = capture(ok(`${JSON.stringify(clusterJson())}\n`));
    const cli = new InvForensicsCli({ scriptPath: SCRIPT, spawn });
    const runner = new InvForensicsClusterRunner({ cli, schedule });
    const out = await runner.run({ eventId: EVENT, generation: 1, attempt: 1, snapshotVersion: 1, ruleVersion: 'fraud-rules-v1' });
    expect(out.ok).toBe(false);
    expect(!out.ok && classifyRunFailure(out.error)).toBe('SOURCE_READ_FAILED');
    expect(calls).toHaveLength(0);
  });

  test('F-04-12 IR-18 ⑤ stdout은 정확히 JSON 한 줄만 받고 여러 줄·배열·깨진 JSON은 거절한다', () => {
    expect(parseInvForensicsJson(`${JSON.stringify({ a: 1 })}\n`)).toEqual({ a: 1 });
    expect(() => parseInvForensicsJson(`${JSON.stringify({ a: 1 })}\n${JSON.stringify({ b: 2 })}\n`)).toThrow(InvForensicsCliError);
    expect(() => parseInvForensicsJson('[1,2]\n')).toThrow(InvForensicsCliError);
    expect(() => parseInvForensicsJson('not-json\n')).toThrow(InvForensicsCliError);
    expect(() => parseInvForensicsJson('\n')).toThrow(InvForensicsCliError);
  });

  test('F-04-12 IR-18 ⑥ 기록 고정 CLI는 판·범위·직전 해시·늦은 적재를 인자로 넘기고 ISO를 밀리초로 되돌린다', async () => {
    const { calls, spawn } = capture(ok(`${JSON.stringify(snapshotJson())}\n`));
    const cli = new InvForensicsCli({ scriptPath: SCRIPT, spawn });
    const freezer = new InvForensicsSnapshotFreezer({ cli });
    const saved = await freezer.freeze({
      eventId: EVENT,
      version: 2,
      frozenAtMs: Date.parse('2026-11-25T02:00:00.000Z'),
      rangeFromMs: Date.parse('2026-11-25T01:00:00.000Z'),
      prevHash: hex('b'),
      late: true,
    });

    expect(calls[0]!.command).toEqual([
      process.execPath,
      SCRIPT,
      ...snapshotArgs({
        eventId: EVENT,
        version: 2,
        frozenAtMs: Date.parse('2026-11-25T02:00:00.000Z'),
        rangeFromMs: Date.parse('2026-11-25T01:00:00.000Z'),
        prevHash: hex('b'),
        late: true,
      }),
    ]);
    expect(calls[0]!.command).toContain('--range-from');
    expect(calls[0]!.command).toContain('--prev-hash');
    expect(calls[0]!.command).toContain('--late');
    expect(saved).toMatchObject({
      eventId: EVENT,
      version: 2,
      frozenAtMs: Date.parse('2026-11-25T02:00:00.000Z'),
      rangeFromMs: Date.parse('2026-11-25T01:00:00.000Z'),
      prevHash: hex('b'),
      verifyStatus: null,
    });
  });

  test('F-04-12 IR-18 ⑦ 기록 검증기는 다시 계산한 표 해시·판 해시·범위를 견주고 불일치 표를 돌려준다', async () => {
    const { calls, spawn } = capture(ok(`${JSON.stringify(snapshotJson())}\n`));
    const cli = new InvForensicsCli({ scriptPath: SCRIPT, spawn });
    const verifier = new InvForensicsSnapshotVerifier({ cli });
    const stored = await new InvForensicsSnapshotFreezer({ cli }).freeze({
      eventId: EVENT,
      version: 2,
      frozenAtMs: Date.parse('2026-11-25T02:00:00.000Z'),
      rangeFromMs: Date.parse('2026-11-25T01:00:00.000Z'),
      prevHash: hex('b'),
      late: false,
    });

    await expect(verifier.verify(stored)).resolves.toEqual({ ok: true, mismatchedTables: [] });
    expect(calls).toHaveLength(2);

    const changed = capture(ok(`${JSON.stringify(snapshotJson({ stepHash: hex('9') }))}\n`));
    const mismatch = await new InvForensicsSnapshotVerifier({ cli: new InvForensicsCli({ scriptPath: SCRIPT, spawn: changed.spawn }) }).verify(stored);
    expect(mismatch).toEqual({ ok: false, mismatchedTables: ['inv_step'] });

    const moved = capture(ok(`${JSON.stringify(snapshotJson({ frozenAt: '2026-11-25T03:00:00.000Z' }))}\n`));
    await expect(new InvForensicsSnapshotVerifier({ cli: new InvForensicsCli({ scriptPath: SCRIPT, spawn: moved.spawn }) }).verify(stored)).resolves.toMatchObject({ ok: false });
  });

  test('F-04-19 ⑬ 조립은 CLI 경로가 없으면 Unavailable로 닫고, 있으면 실행기·검증기·기록 고정기·회차 원천을 만든다', () => {
    const disabled = assembleInvForensics({ env: {}, schedule });
    expect(disabled.freezer).toBeUndefined();
    expect(disabled.windows).toBeUndefined();
    expect(disabled.ruleVersion).toBeUndefined();
    expect(disabled.runner).toBeDefined();
    expect(disabled.verifier).toBeDefined();

    const enabled = assembleInvForensics({ env: { PEAKET_INV_FORENSICS_CLI: SCRIPT, PEAKET_FRAUD_RULE_VERSION: 'fraud-rules-v2' }, schedule, coreUrl: 'http://core-svc:8080' });
    expect(enabled.freezer).toBeDefined();
    expect(enabled.windows).toBeDefined();
    expect(enabled.ruleVersion).toBe('fraud-rules-v2');
  });

  test('F-04-19 ② 환경 값이 없으면 실행기를 켜지 않고, 있으면 CLI 경로·한도·규칙 판·시간 제한을 읽는다', () => {
    expect(invForensicsWiringFromEnv({})).toBeUndefined();
    expect(invForensicsWiringFromEnv({ PEAKET_INV_FORENSICS_CLI: '  ' })).toBeUndefined();
    expect(
      invForensicsWiringFromEnv({
        PEAKET_INV_FORENSICS_CLI: SCRIPT,
        PEAKET_INV_FORENSICS_TIMEOUT_MS: '2000',
        PEAKET_FRAUD_LIMIT_PER_PERSON: '6',
        PEAKET_FRAUD_RULE_VERSION: 'fraud-rules-v2',
        PEAKET_FRAUD_POSTS_FILE: '/tmp/posts.json',
      }),
    ).toEqual({ scriptPath: SCRIPT, timeoutMs: 2000, limitPerPerson: 6, ruleVersion: 'fraud-rules-v2', postsPath: '/tmp/posts.json' });
    expect(invForensicsWiringFromEnv({ PEAKET_INV_FORENSICS_CLI: SCRIPT, PEAKET_INV_FORENSICS_TIMEOUT_MS: '0', PEAKET_FRAUD_LIMIT_PER_PERSON: 'x' })).toMatchObject({
      timeoutMs: 600_000,
      limitPerPerson: 4,
      ruleVersion: 'fraud-rules-v1',
    });
  });
});
