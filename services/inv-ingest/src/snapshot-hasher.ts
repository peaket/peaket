// 판 해시 계산을 조사 계산기 CLI(services/inv-forensics)에 맡긴다. 해시 규칙이 두 벌이 되지 않게 하려는 것이다(ADR-0403, ADR-0700).
// CLI는 inv_reader 자리에 이 작업의 읽기 사용자 inv_reducer를 받는다. 셸을 거치지 않고 정한 인자만 넘긴다.
import { execFile } from 'node:child_process';
import type { FrozenVersion, ReducedVersion, SnapshotHasher } from './reduce.js';

export type RunCli = (args: readonly string[]) => Promise<string>;

export interface HasherCliConfig {
  readonly scriptPath: string;
  readonly clickhouseUrl: string;
  readonly user: string;
  readonly password: string;
  readonly timeoutMs?: number;
}

/** 판 하나의 해시 계산 상한 [가정]. 정본 §7.2의 10분 목표와 같다 */
const TIMEOUT_MS = 10 * 60_000;
const HASH = /^[0-9a-f]{64}$/;

/** 자식 프로세스에는 실행에 드는 값과 이 자격만 넘긴다. ops DB 주소와 내부 토큰은 넘기지 않는다 */
export function nodeCli(c: HasherCliConfig, env: NodeJS.ProcessEnv = process.env): RunCli {
  const inherited = Object.fromEntries(['PATH', 'Path', 'SystemRoot', 'NODE_ENV', 'NODE_OPTIONS', 'NODE_EXTRA_CA_CERTS', 'TZ', 'PEAKET_ENV'].flatMap((k) => (env[k] === undefined ? [] : [[k, env[k]]])));
  return (args) =>
    new Promise((resolve, reject) => {
      execFile(
        process.execPath,
        [c.scriptPath, ...args],
        { env: { ...inherited, PEAKET_CLICKHOUSE_URL: c.clickhouseUrl, PEAKET_INV_READER_USER: c.user, PEAKET_INV_READER_PASSWORD: c.password }, timeout: c.timeoutMs ?? TIMEOUT_MS, windowsHide: true },
        (error, stdout, stderr) => (error ? reject(new Error(`판 해시를 계산하지 못했다: ${stderr.trim().slice(-300)}`)) : resolve(stdout)),
      );
    });
}

const iso = (ms: number) => new Date(ms).toISOString();

function rangeArgs(eventId: string, v: FrozenVersion): string[] {
  return ['--event', eventId, '--version', String(v.version), '--frozen-at', iso(v.frozenAtMs), ...(v.rangeFromMs === null ? [] : ['--range-from', iso(v.rangeFromMs)])];
}

export class CliSnapshotHasher implements SnapshotHasher {
  constructor(private readonly run: RunCli) {}

  async originalHash(eventId: string, v: FrozenVersion): Promise<string> {
    const out = JSON.parse(await this.run(['snapshot', ...rangeArgs(eventId, v), ...(v.prevHash === null ? [] : ['--prev-hash', v.prevHash]), ...(v.late ? ['--late'] : [])])) as { invHash?: unknown };
    if (typeof out.invHash !== 'string' || !HASH.test(out.invHash)) throw new Error('판 해시의 모양이 틀렸다');
    return out.invHash;
  }

  async reduced(eventId: string, v: FrozenVersion): Promise<ReducedVersion> {
    const out = JSON.parse(await this.run(['reduced-snapshot', ...rangeArgs(eventId, v), '--original-hash', v.invHash])) as ReducedVersion;
    if (typeof out.reducedHash !== 'string' || !HASH.test(out.reducedHash)) throw new Error('줄인 판 해시의 모양이 틀렸다');
    return { version: v.version, reducedHash: out.reducedHash, tableHashes: out.tableHashes, rowCounts: out.rowCounts };
  }
}
