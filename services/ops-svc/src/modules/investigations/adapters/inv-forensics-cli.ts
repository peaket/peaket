// F-04-12·F-04-19 inv-forensics CLI 실행기(동결 로컬, LCH-260·LCH-330).
// 실제 ClickHouse `inv_reader`·S3 자격은 이 어댑터가 읽지 않고 CLI 프로세스의 env로 넘긴다(T4).
// CLI는 결과를 JSON 한 줄로 stdout에 쓰고, 오류는 stderr에 쓰며 0이 아닌 종료 코드로 끝난다.
// 그래서 (1) shell을 쓰지 않고 고정 인자만 넘기고, (2) 시간 제한을 걸고, (3) stdout 정확히 한 줄을
// JSON으로 파싱하며, (4) 종료 코드·stderr를 오류로 바꾼다. 실행 결과 원문은 저장·응답에 싣지 않는다.
import { spawn } from 'node:child_process';
import {
  clustersFromForensics,
  ruleSetFromForensics,
  ruleTrialFromForensics,
  snapshotFromForensics,
  verifySnapshotDecision,
  type FraudSnapshotRecord,
  type ReducedSnapshotRecord,
} from '../domain/investigation.js';
import type { FraudForensicsRunner, FraudSnapshotFreezer, SnapshotVerifier } from '../domain/ports.js';
import { RULE_TRIAL_TIMEOUT_MS, type RuleThresholdChanges, type RuleThresholds } from '../domain/rule-trial.js';
import type { RuleTrialRunner } from '../domain/rule-trial-ports.js';
import type { SaleScheduleSource } from '../../readiness/index.js';

/** 후보 계산·기록 고정 한 번의 시간 제한 [가정]. 정본 §7.2의 10분 목표와 같은 값이다. */
export const INV_FORENSICS_CLI_TIMEOUT_MS = 10 * 60_000;
/** stdout 상한. 넘으면 결과를 자르지 않고 오류로 닫는다(잘린 JSON을 저장하지 않는다). */
export const INV_FORENSICS_STDOUT_LIMIT_BYTES = 16 * 1024 * 1024;
export const INV_FORENSICS_STDERR_LIMIT_BYTES = 64 * 1024;

export interface InvForensicsSpawnResult {
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
  readonly stdoutOverflow?: boolean;
}

export type InvForensicsSpawn = (i: {
  command: readonly string[];
  env: NodeJS.ProcessEnv;
  timeoutMs: number;
  cwd?: string;
}) => Promise<InvForensicsSpawnResult>;

export class InvForensicsCliError extends Error {
  override readonly name = 'InvForensicsCliError';
  constructor(
    message: string,
    readonly code: 'SOURCE_READ_FAILED' | 'OTHER',
    readonly exitCode: number | null = null,
  ) {
    super(message);
  }
}

export class InvForensicsTimeoutError extends Error {
  override readonly name = 'TimeoutError';
  readonly code = 'ETIMEDOUT';
  constructor(readonly timeoutMs: number) {
    super(`inv-forensics CLI가 ${timeoutMs}ms 안에 끝나지 않았다`);
  }
}

export interface InvForensicsClusterInput {
  readonly eventId: string;
  readonly limitPerPerson: number;
  readonly saleStartMs: number;
  readonly frozenAtMs: number;
  readonly rangeFromMs: number | null;
  readonly snapshotVersion: number;
  readonly ruleVersion: string;
  readonly postsPath?: string;
}

export interface InvForensicsSnapshotInput {
  readonly eventId: string;
  readonly version: number;
  readonly frozenAtMs: number;
  readonly rangeFromMs: number | null;
  readonly prevHash: string | null;
  readonly late: boolean;
}

const iso = (ms: number): string => new Date(ms).toISOString();

/** 셸 없이 넘기는 고정 인자. 값은 배열 원소 하나로만 들어가 SQL·옵션 주입이 없다. */
export function clusterArgs(i: InvForensicsClusterInput): string[] {
  return [
    'cluster',
    '--event',
    i.eventId,
    '--limit',
    String(i.limitPerPerson),
    '--sale-start',
    iso(i.saleStartMs),
    '--frozen-at',
    iso(i.frozenAtMs),
    ...(i.rangeFromMs === null ? [] : ['--range-from', iso(i.rangeFromMs)]),
    '--snapshot-version',
    String(i.snapshotVersion),
    '--rule-version',
    i.ruleVersion,
    ...(i.postsPath ? ['--posts', i.postsPath] : []),
  ];
}

/** 후보 계산과 같은 입력에 바꿀 기준값만 더한다. 값은 JSON 한 인자로 넘어가 옵션으로 읽히지 않는다 */
export function ruleTrialArgs(i: InvForensicsClusterInput & { readonly changes: RuleThresholdChanges }): string[] {
  return ['trial', ...clusterArgs(i).slice(1), '--thresholds', JSON.stringify(i.changes)];
}

export function reducedSnapshotArgs(s: FraudSnapshotRecord): string[] {
  return [
    'reduced-snapshot',
    '--event',
    s.eventId,
    '--version',
    String(s.version),
    '--original-hash',
    s.invHash,
    '--frozen-at',
    iso(s.frozenAtMs),
    ...(s.rangeFromMs === null ? [] : ['--range-from', iso(s.rangeFromMs)]),
  ];
}

export function snapshotArgs(i: InvForensicsSnapshotInput): string[] {
  return [
    'snapshot',
    '--event',
    i.eventId,
    '--version',
    String(i.version),
    '--frozen-at',
    iso(i.frozenAtMs),
    ...(i.rangeFromMs === null ? [] : ['--range-from', iso(i.rangeFromMs)]),
    ...(i.prevHash === null ? [] : ['--prev-hash', i.prevHash]),
    ...(i.late ? ['--late'] : []),
  ];
}

export interface InvForensicsFreezeInput {
  readonly eventId: string;
  readonly windowEndsAtMs: number;
  readonly nowMs: number;
}

export function freezeArgs(i: InvForensicsFreezeInput): string[] {
  return ['freeze', '--event', i.eventId, '--window-end', iso(i.windowEndsAtMs), '--now', iso(i.nowMs)];
}

/** `freeze` CLI 결과를 검사한다. 모르는 action은 받지 않는다. */
export function freezeDecisionOf(raw: unknown): { action: 'freeze' | 'wait'; late: boolean } {
  if (typeof raw !== 'object' || raw === null) throw new InvForensicsCliError('freeze 결과가 JSON 객체가 아니다', 'OTHER');
  const r = raw as Record<string, unknown>;
  if (r.action !== 'freeze' && r.action !== 'wait') throw new InvForensicsCliError('freeze 결과 action이 freeze|wait가 아니다', 'OTHER');
  if (typeof r.late !== 'boolean') throw new InvForensicsCliError('freeze 결과 late가 불리언이 아니다', 'OTHER');
  return { action: r.action, late: r.late };
}

/** stdout에서 JSON 객체 한 줄만 꺼낸다. 여러 줄·빈 출력·배열은 받지 않는다. */
export function parseInvForensicsJson(stdout: string): Record<string, unknown> {
  const lines = stdout
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length !== 1) {
    throw new InvForensicsCliError(`inv-forensics CLI stdout이 JSON 한 줄이 아니다(줄 ${lines.length})`, 'OTHER');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(lines[0]!);
  } catch {
    throw new InvForensicsCliError('inv-forensics CLI stdout이 JSON이 아니다', 'OTHER');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new InvForensicsCliError('inv-forensics CLI 결과가 JSON 객체가 아니다', 'OTHER');
  }
  return parsed as Record<string, unknown>;
}

/** node:child_process.spawn 기본 구현. shell:false, stdout/stderr 파이프, SIGKILL 시간 제한. */
export function spawnInvForensics(i: {
  command: readonly string[];
  env: NodeJS.ProcessEnv;
  timeoutMs: number;
  cwd?: string;
}): Promise<InvForensicsSpawnResult> {
  return new Promise((resolve) => {
    const [file, ...args] = i.command;
    if (!file) {
      resolve({ code: null, signal: null, stdout: '', stderr: '실행 파일이 없다', timedOut: false });
      return;
    }
    const child = spawn(file, args, {
      env: i.env,
      cwd: i.cwd,
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let stdoutOverflow = false;
    child.stdout.on('data', (b: Buffer) => {
      if (stdoutOverflow) return;
      stdout += b.toString('utf8');
      if (Buffer.byteLength(stdout, 'utf8') > INV_FORENSICS_STDOUT_LIMIT_BYTES) stdoutOverflow = true;
    });
    child.stderr.on('data', (b: Buffer) => {
      stderr = `${stderr}${b.toString('utf8')}`.slice(-INV_FORENSICS_STDERR_LIMIT_BYTES);
    });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, i.timeoutMs);
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ code: 127, signal: null, stdout, stderr: `${stderr}\n${err.message}`.slice(-INV_FORENSICS_STDERR_LIMIT_BYTES), timedOut, stdoutOverflow });
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, stdout, stderr, timedOut, stdoutOverflow });
    });
  });
}

export interface InvForensicsCliConfig {
  /** `services/inv-forensics/dist/main.js`의 절대 경로(배포는 이미지 안 경로). */
  readonly scriptPath: string;
  readonly nodePath?: string;
  readonly cwd?: string;
  /** CLI가 읽는 PEAKET_CLICKHOUSE_URL·PEAKET_INV_READER_USER·PEAKET_INV_READER_PASSWORD를 포함한다. */
  readonly env?: NodeJS.ProcessEnv;
  readonly timeoutMs?: number;
  readonly spawn?: InvForensicsSpawn;
}

/** CLI 자식 프로세스에 넘기는 환경 값. ops DB·S3·내부 토큰 같은 비밀은 넘기지 않는다(최소 권한). */
export function invForensicsEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const allowed = [
    'PATH',
    'Path',
    'NODE_OPTIONS',
    'NODE_ENV',
    'PEAKET_ENV',
    'TZ',
    'TEMP',
    'TMP',
    'SystemRoot',
    'SYSTEMROOT',
    'PEAKET_CLICKHOUSE_URL',
    'PEAKET_INV_READER_USER',
    'PEAKET_INV_READER_PASSWORD',
  ];
  const out: NodeJS.ProcessEnv = {};
  for (const key of allowed) {
    const value = env[key];
    if (value !== undefined) out[key] = value;
  }
  return out;
}

/** inv-forensics CLI 한 번 실행. 결과 JSON 원문을 그대로 돌려준다. */
export class InvForensicsCli {
  readonly #spawn: InvForensicsSpawn;
  readonly #env: NodeJS.ProcessEnv;
  constructor(private readonly c: InvForensicsCliConfig) {
    this.#spawn = c.spawn ?? spawnInvForensics;
    this.#env = invForensicsEnv(c.env ?? process.env);
  }

  async cluster(i: InvForensicsClusterInput): Promise<unknown> {
    return this.#json(clusterArgs(i));
  }

  async snapshot(i: InvForensicsSnapshotInput): Promise<FraudSnapshotRecord> {
    return snapshotFromForensics(await this.#json(snapshotArgs(i)));
  }

  async freezeDecision(i: InvForensicsFreezeInput): Promise<{ action: 'freeze' | 'wait'; late: boolean }> {
    return freezeDecisionOf(await this.#json(freezeArgs(i)));
  }

  async ruleTrial(i: InvForensicsClusterInput & { readonly changes: RuleThresholdChanges }): Promise<unknown> {
    return this.#json(ruleTrialArgs(i), RULE_TRIAL_TIMEOUT_MS);
  }

  async rules(ruleVersion: string): Promise<unknown> {
    return this.#json(['rules', '--rule-version', ruleVersion]);
  }

  /** 원래 IP를 없앤 판의 해시 */
  async reducedHash(s: FraudSnapshotRecord): Promise<{ hash: string; tableHashes: Record<string, string> }> {
    const raw = (await this.#json(reducedSnapshotArgs(s))) as { reducedHash?: unknown; tableHashes?: unknown };
    if (typeof raw.reducedHash !== 'string' || typeof raw.tableHashes !== 'object' || raw.tableHashes === null) throw new InvForensicsCliError('줄인 판 해시의 모양이 틀렸다', 'OTHER');
    return { hash: raw.reducedHash, tableHashes: raw.tableHashes as Record<string, string> };
  }

  async #json(args: readonly string[], timeoutMs = this.c.timeoutMs ?? INV_FORENSICS_CLI_TIMEOUT_MS): Promise<unknown> {
    const result = await this.#spawn({
      command: [this.c.nodePath ?? process.execPath, this.c.scriptPath, ...args],
      env: this.#env,
      timeoutMs,
      ...(this.c.cwd ? { cwd: this.c.cwd } : {}),
    });
    if (result.timedOut) throw new InvForensicsTimeoutError(timeoutMs);
    if (result.stdoutOverflow) throw new InvForensicsCliError('inv-forensics CLI stdout이 상한을 넘었다', 'OTHER', result.code);
    if (result.code !== 0) {
      // stderr 원문은 운영 로그로만 남기고, 이 오류의 message에는 짧은 꼬리만 둔다(비밀·원문 행은 CLI가 쓰지 않는다).
      const tail = result.stderr.trim().slice(-400);
      throw new InvForensicsCliError(
        `inv-forensics CLI가 exit ${result.code ?? 'null'}로 끝났다${tail ? `: ${tail}` : ''}`,
        'SOURCE_READ_FAILED',
        result.code,
      );
    }
    return parseInvForensicsJson(result.stdout);
  }
}

/** F-04-11 `cluster` CLI를 불러 후보 계산 결과를 돌려준다. 오류는 runner 포트 규칙대로 값으로 닫는다. */
export class InvForensicsClusterRunner implements FraudForensicsRunner {
  constructor(
    private readonly d: {
      readonly cli: InvForensicsCli;
      readonly schedule: Pick<SaleScheduleSource, 'get'>;
      readonly limitPerPerson?: number;
      readonly postsPath?: string;
      readonly now?: () => number;
    },
  ) {}

  async run(i: {
    eventId: string;
    generation: number;
    attempt: number;
    snapshotVersion: number;
    frozenAtMs?: number;
    rangeFromMs?: number | null;
    limitPerPerson?: number;
    ruleVersion: string;
  }): Promise<{ ok: true; resultFingerprint: string; clusterCount: number; result: unknown } | { ok: false; error: unknown }> {
    try {
      if (i.frozenAtMs === undefined || !Number.isFinite(i.frozenAtMs)) {
        return { ok: false, error: new InvForensicsCliError('후보 계산에 고정 시각(frozen-at)이 없어 실행할 수 없다', 'SOURCE_READ_FAILED') };
      }
      const schedule = await this.d.schedule.get(i.eventId);
      if (!schedule) {
        return { ok: false, error: new InvForensicsCliError('회차 판매 설정이 없어 후보 계산을 할 수 없다', 'SOURCE_READ_FAILED') };
      }
      const raw = await this.d.cli.cluster({
        eventId: i.eventId,
        limitPerPerson: i.limitPerPerson ?? this.d.limitPerPerson ?? 4,
        saleStartMs: schedule.opensAtMs,
        frozenAtMs: i.frozenAtMs,
        rangeFromMs: i.rangeFromMs ?? null,
        snapshotVersion: i.snapshotVersion,
        ruleVersion: i.ruleVersion,
        ...(this.d.postsPath ? { postsPath: this.d.postsPath } : {}),
      });
      // 다른 회차·다른 판의 결과를 이 실행에 저장하지 않는다(CLI·인자 어긋남을 조용히 넘기지 않는다).
      if (typeof raw !== 'object' || raw === null || (raw as Record<string, unknown>).eventId !== i.eventId || (raw as Record<string, unknown>).snapshotVersion !== i.snapshotVersion) {
        return { ok: false, error: new InvForensicsCliError('후보 계산 결과의 회차·판이 요청과 다르다', 'OTHER') };
      }
      // F-04-11 결과 모양을 여기서 검증한다. 잘못된 결과를 저장소·사건 쪽으로 넘기지 않는다.
      const converted = clustersFromForensics(raw, {
        eventId: i.eventId,
        generation: i.generation,
        snapshotVersion: i.snapshotVersion,
        createdAtMs: (this.d.now ?? Date.now)(),
      });
      return { ok: true, resultFingerprint: converted.resultFingerprint, clusterCount: converted.clusters.length, result: raw };
    } catch (error) {
      return { ok: false, error };
    }
  }
}

/** 규칙 돌려 보기를 `trial` CLI로 계산한다(ADR-0701) */
export class InvForensicsRuleTrialRunner implements RuleTrialRunner {
  /** 배포된 규칙 판은 프로세스가 사는 동안 바뀌지 않는다 */
  readonly #rules = new Map<string, Promise<RuleThresholds>>();

  constructor(private readonly d: { readonly cli: InvForensicsCli; readonly limitPerPerson: number; readonly postsPath?: string }) {}

  rules(ruleVersion: string): Promise<RuleThresholds> {
    const known = this.#rules.get(ruleVersion);
    if (known) return known;
    const read = this.d.cli.rules(ruleVersion).then(ruleSetFromForensics);
    this.#rules.set(ruleVersion, read);
    // 실패를 기억하면 다시 시작할 때까지 화면이 열리지 않는다
    read.catch(() => this.#rules.delete(ruleVersion));
    return read;
  }

  async run(i: Parameters<RuleTrialRunner['run']>[0]): ReturnType<RuleTrialRunner['run']> {
    const raw = await this.d.cli.ruleTrial({
      eventId: i.eventId,
      limitPerPerson: i.limitPerPerson ?? this.d.limitPerPerson,
      saleStartMs: i.saleStartMs,
      frozenAtMs: i.frozenAtMs,
      rangeFromMs: null,
      snapshotVersion: i.snapshotVersion,
      ruleVersion: i.ruleVersion,
      changes: i.changes,
      ...(this.d.postsPath ? { postsPath: this.d.postsPath } : {}),
    });
    return ruleTrialFromForensics(raw, i);
  }
}

/** 저장된 판을 `snapshot` CLI로 다시 계산해 표 해시·판 해시·범위를 견준다. */
export class InvForensicsSnapshotVerifier implements SnapshotVerifier {
  constructor(private readonly d: { readonly cli: InvForensicsCli }) {}

  async verify(s: FraudSnapshotRecord): Promise<{ ok: boolean; mismatchedTables: string[] }> {
    if (s.reduced) return this.#verifyReduced(s, s.reduced);
    const recomputed = await this.d.cli.snapshot({
      eventId: s.eventId,
      version: s.version,
      frozenAtMs: s.frozenAtMs,
      rangeFromMs: s.rangeFromMs,
      prevHash: s.prevHash,
      late: s.late,
    });
    const decision = verifySnapshotDecision({ stored: s, recomputed });
    const mismatched = new Set(decision.mismatchedTables);
    for (const table of Object.keys(s.rowCounts)) {
      if (s.rowCounts[table] !== recomputed.rowCounts[table]) mismatched.add(table);
    }
    const metadataOk =
      s.eventId === recomputed.eventId &&
      s.version === recomputed.version &&
      s.frozenAtMs === recomputed.frozenAtMs &&
      s.rangeFromMs === recomputed.rangeFromMs &&
      s.prevHash === recomputed.prevHash &&
      s.late === recomputed.late;
    return { ok: decision.ok && metadataOk && mismatched.size === 0, mismatchedTables: [...mismatched] };
  }

  /** 원래 기록은 이미 없으므로 줄일 때 남긴 해시로 견준다(ADR-0668 결정 5) */
  async #verifyReduced(s: FraudSnapshotRecord, stored: ReducedSnapshotRecord): Promise<{ ok: boolean; mismatchedTables: string[] }> {
    const now = await this.d.cli.reducedHash(s);
    const mismatchedTables = Object.keys(stored.tableHashes).filter((table) => stored.tableHashes[table] !== now.tableHashes[table]);
    return { ok: now.hash === stored.hash && mismatchedTables.length === 0, mismatchedTables };
  }
}

/** 다음 기록 고정 판을 `snapshot` CLI로 만든다. 저장은 호출자(스케줄러)가 한다. */
export class InvForensicsSnapshotFreezer implements FraudSnapshotFreezer {
  constructor(private readonly d: { readonly cli: InvForensicsCli }) {}

  async decide(i: { eventId: string; windowEndsAtMs: number; nowMs: number }): Promise<{ action: 'freeze' | 'wait'; late: boolean }> {
    return this.d.cli.freezeDecision(i);
  }

  async freeze(i: {
    eventId: string;
    version: number;
    frozenAtMs: number;
    rangeFromMs: number | null;
    prevHash: string | null;
    late: boolean;
  }): Promise<FraudSnapshotRecord> {
    return this.d.cli.snapshot(i);
  }
}

export interface InvForensicsWiring {
  readonly scriptPath: string;
  readonly timeoutMs: number;
  readonly limitPerPerson: number;
  readonly ruleVersion: string;
  readonly postsPath?: string;
}

/**
 * main.ts가 쓰는 환경 값 조립. CLI 경로 하나만 있으면 켠다.
 * ClickHouse URL·자격·S3는 CLI env로만 넘기고 여기서 검증하지 않는다(T4).
 */
export function invForensicsWiringFromEnv(env: Record<string, string | undefined>): InvForensicsWiring | undefined {
  const scriptPath = env.PEAKET_INV_FORENSICS_CLI?.trim();
  if (!scriptPath) return undefined;
  const timeout = Number(env.PEAKET_INV_FORENSICS_TIMEOUT_MS ?? INV_FORENSICS_CLI_TIMEOUT_MS);
  const limit = Number(env.PEAKET_FRAUD_LIMIT_PER_PERSON ?? 4);
  return {
    scriptPath,
    timeoutMs: Number.isInteger(timeout) && timeout > 0 ? timeout : INV_FORENSICS_CLI_TIMEOUT_MS,
    limitPerPerson: Number.isInteger(limit) && limit > 0 ? limit : 4,
    ruleVersion: env.PEAKET_FRAUD_RULE_VERSION?.trim() || 'fraud-rules-v1',
    ...(env.PEAKET_FRAUD_POSTS_FILE?.trim() ? { postsPath: env.PEAKET_FRAUD_POSTS_FILE.trim() } : {}),
  };
}
