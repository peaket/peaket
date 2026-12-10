// 이미지·좌석맵 가져오기 통합 시험의 공용 도움(ADR-0257, BUILD_ORDER BAT-145).
// - seatmap-worker는 빌드한 dist/seatmap-worker/main.js를 운영 실행 명령 그대로 자식 프로세스로 띄운다(진짜 해석기·작업 스레드·gRPC 서버).
//   처음 부를 때 tsc로 빌드한다(지난 빌드를 돌리지 않게, payment-svc 프로세스 시험과 같은 방법).
// - multipart 본문은 플랫폼의 Request로 만든다(화면의 api-client와 같은 인코딩).
// - 로그는 Writable에 모아 JSON 줄로 읽는다.
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { dirname, join } from 'node:path';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const SERVICE_DIR = join(HERE, '..');

/** 죽은 프로세스가 남긴 잠금을 이만큼 지나면 걷어낸다 */
const STALE_LOCK_MS = 10 * 60_000;
/**
 * owner.json이 아직 없는 잠금을 빼앗지 않도록 두는 유예. mkdir 직후 owner.json을 쓰기 전의
 * 아주 짧은 창에서 다른 프로세스가 새 잠금을 낡음으로 오판하지 않게 한다.
 */
const OWNERLESS_GRACE_MS = 2_000;
/** 잠금 대기 상한. hookTimeout(120초)과 같아 아주 느린 날은 대기 쪽 훅이 먼저 끝날 수 있다 */
const LOCK_WAIT_MS = 120_000;
const LOCK_NAME = 'peaket-core-svc-build.lock';
const STAMP_NAME = '.build-stamp';
const TS_BUILD_INFO = 'tsconfig.build.tsbuildinfo';

export interface DistBuildOptions {
  serviceDir?: string;
  build?: () => void;
  lockWaitMs?: number;
  staleLockMs?: number;
  /** 시험 전용 seam. 실제 buildDist는 넘기지 않는다 */
  hooks?: DistBuildHooks;
}

/** 시험 전용 seam. 낡은 잠금 판정과 rename 사이, 잠금을 잡은 뒤, token이 달라 되돌릴 때를 관찰한다 */
export interface DistBuildHooks {
  beforeReap?: (judgedToken: string | null) => void;
  afterAcquire?: (token: string) => void;
  onStaleMismatch?: (judgedToken: string | null, movedToken: string | null) => void;
}

interface SourceState {
  count: number;
  newestSourceMtimeMs: number;
  tsconfigMtimeMs: number;
}

/** src 아래 .ts의 개수·최신 수정 시각과 tsconfig.build.json의 수정 시각. 스탬프와 다르면 전체 빌드한다 */
function sourceState(serviceDir: string): SourceState {
  let count = 0;
  let newest = 0;
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile() && entry.name.endsWith('.ts')) {
        count++;
        const mtime = statSync(path).mtimeMs;
        if (mtime > newest) newest = mtime;
      }
    }
  };
  walk(join(serviceDir, 'src'));
  return { count, newestSourceMtimeMs: newest, tsconfigMtimeMs: statSync(join(serviceDir, 'tsconfig.build.json')).mtimeMs };
}

function stampMatches(stampPath: string, state: SourceState): boolean {
  try {
    const stamp = JSON.parse(readFileSync(stampPath, 'utf8')) as Partial<SourceState>;
    return stamp.count === state.count && stamp.newestSourceMtimeMs === state.newestSourceMtimeMs && stamp.tsconfigMtimeMs === state.tsconfigMtimeMs;
  } catch {
    return false;
  }
}

/** 임시 파일에 쓴 뒤 이름을 바꿔, 반쯤 쓴 스탬프를 다른 프로세스가 읽지 않게 한다 */
function writeStamp(stampPath: string, state: SourceState): void {
  mkdirSync(dirname(stampPath), { recursive: true });
  const tmp = `${stampPath}.${process.pid}-${Math.random().toString(36).slice(2)}.tmp`;
  writeFileSync(tmp, JSON.stringify({ ...state, builtAt: Date.now() }));
  try {
    renameSync(tmp, stampPath);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}

/**
 * 잠금 표지가 낡았는지와 그때 읽은 owner token. (1) pid가 죽었으면 바로, (2) 살아 있어도 기록 시각이
 * staleMs보다 오래됐으면, (3) owner.json이 없으면 잠금 폴더 mtime이 최소 유예(2초)보다 오래됐을 때만.
 * 낡음이면 token(owner.json이 없으면 null), 아니면 undefined를 돌려준다. 이 token을 rename 뒤 다시
 * 대조해야 '내가 읽은 낡은 잠금'과 '그 순간 경로에 있던 잠금'이 같은지 알 수 있다.
 */
function staleOwnerToken(lockPath: string, staleMs: number): string | null | undefined {
  let owner: Partial<{ pid: number; at: number; token: string }> | undefined;
  try {
    owner = JSON.parse(readFileSync(join(lockPath, 'owner.json'), 'utf8')) as Partial<{ pid: number; at: number; token: string }>;
  } catch {
    owner = undefined;
  }
  if (owner && typeof owner.pid === 'number') {
    const token = typeof owner.token === 'string' ? owner.token : null;
    try {
      process.kill(owner.pid, 0);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ESRCH') return token;
      // EPERM 등은 살아 있는 것으로 본다
    }
    return typeof owner.at === 'number' && Date.now() - owner.at > staleMs ? token : undefined;
  }
  // owner.json을 쓰기 전에 죽었거나 읽을 수 없다: 폴더 나이가 staleMs와 유예(2초) 가운데 큰 값보다 오래됐을 때만
  try {
    return Date.now() - statSync(lockPath).mtimeMs > Math.max(staleMs, OWNERLESS_GRACE_MS) ? null : undefined;
  } catch {
    return undefined;
  }
}

/** 잠금 폴더의 owner.json token. 파일이 없거나 token이 없으면 null */
function readOwnerToken(lockPath: string): string | null {
  try {
    const owner = JSON.parse(readFileSync(join(lockPath, 'owner.json'), 'utf8')) as Partial<{ token: string }>;
    return typeof owner.token === 'string' ? owner.token : null;
  } catch {
    return null;
  }
}

/**
 * 낡은 잠금을 고유한 trash 이름으로 원자적으로 옮긴다. rename에 성공한 쪽만 그 trash를 지우므로
 * 다른 대기가 방금 만든 새 잠금을 rmSync로 지우는 일이 없다. 다만 rename은 '그 순간의 경로'를 옮기므로,
 * 옮긴 뒤 owner token과 낡음 여부를 다시 대조해 내가 판단한 낡은 잠금이 아니면 지우지 말고 되돌린다.
 * 되돌리지 못했으면(다른 쪽이 이미 잡음) 아무 것도 빌드하지 않고 100ms 뒤 mkdir부터 다시 시도한다.
 */
function reapStaleLock(lockPath: string, judgedToken: string | null, staleMs: number, sleep: Int32Array, hooks?: DistBuildHooks): void {
  const trash = `${lockPath}.stale-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  // Windows는 새 디렉터리의 owner.json을 검사기가 잠깐 잡으면 rename이 EPERM이 된다. 같은 원자 이동을
  // 두어 번 더 시도하고, 그래도 안 되면 다른 쪽이 가져간 것으로 보고 mkdir부터 다시 시도한다.
  for (let attempt = 1; ; attempt++) {
    try {
      renameSync(lockPath, trash);
      break;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT' && code !== 'EPERM') throw e;
      Atomics.wait(sleep, 0, 0, 100);
      if (code === 'ENOENT' || attempt >= 3) return;
    }
  }
  const movedToken = readOwnerToken(trash);
  // token이 다르거나 옮긴 잠금이 더 이상 낡음이 아니면(그 사이 새 소유자가 생김) 새 잠금을 빼앗은 것이다
  if (movedToken !== judgedToken || staleOwnerToken(trash, staleMs) === undefined) {
    hooks?.onStaleMismatch?.(judgedToken, movedToken);
    try {
      renameSync(trash, lockPath);
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code !== 'EEXIST' && code !== 'ENOENT' && code !== 'EPERM') throw e;
      // 다른 쪽이 이미 새 잠금을 잡았다: 이 trash는 건드리지 않고 아무 것도 빌드하지 않는다
    }
    Atomics.wait(sleep, 0, 0, 100);
    return;
  }
  try {
    rmSync(trash, { recursive: true, force: true, maxRetries: 3, retryDelay: 25 });
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code !== 'ENOENT' && code !== 'EPERM') throw e;
    // best effort: 고유 trash라 남아도 잠금 경로를 막지 않는다. 다른 쪽이 먼저 걷었으면 잠깐 뒤 mkdir 재시도
    Atomics.wait(sleep, 0, 0, 100);
  }
}

/** mkdirSync의 원자성으로 한 번에 하나만 잠금을 잡는다. 잡은 쪽은 token을 돌려받고 finally에서 푼다 */
function acquireLock(lockPath: string, waitMs: number, staleMs: number, hooks?: DistBuildHooks): string {
  const token = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const deadline = Date.now() + waitMs;
  const sleep = new Int32Array(new SharedArrayBuffer(4));
  mkdirSync(dirname(lockPath), { recursive: true });
  for (;;) {
    let acquired = false;
    try {
      mkdirSync(lockPath);
      acquired = true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    }
    if (acquired) {
      try {
        writeFileSync(join(lockPath, 'owner.json'), JSON.stringify({ pid: process.pid, at: Date.now(), token }));
      } catch (e) {
        // owner.json을 못 쓴 잠금은 여기서 지우지 않는다. 그 사이 다른 쪽이 새 잠금을 잡았다면
        // rmSync가 그것을 지울 수 있고, owner.json 없는 잠금은 2초 유예 뒤 정상적으로 걷힌다.
        throw e;
      }
      // owner.json을 쓴 뒤 다시 읽어 내 token인지 확인한다. 그 사이 다른 쪽이 빼앗았으면 내 잠금이 아니다
      if (readOwnerToken(lockPath) !== token) {
        releaseLock(lockPath, token);
        Atomics.wait(sleep, 0, 0, 100);
        continue;
      }
      hooks?.afterAcquire?.(token);
      return token;
    }
    const judgedToken = staleOwnerToken(lockPath, staleMs);
    if (judgedToken !== undefined) {
      hooks?.beforeReap?.(judgedToken);
      reapStaleLock(lockPath, judgedToken, staleMs, sleep, hooks);
      // 걷지 못한 채 상한을 넘었으면 여기서 멈춘다(낡은 잠금이 계속 EPERM이어도 무한 대기하지 않게)
      if (Date.now() >= deadline) throw new Error(`core-svc 빌드 잠금을 ${waitMs}ms 기다렸지만 풀리지 않았다: ${lockPath}`);
      continue;
    }
    if (Date.now() >= deadline) throw new Error(`core-svc 빌드 잠금을 ${waitMs}ms 기다렸지만 풀리지 않았다: ${lockPath}`);
    Atomics.wait(sleep, 0, 0, 100);
  }
}

/** 내 token이 적힌 잠금만 푼다(낡은 잠금으로 다른 프로세스가 가져갔으면 그대로 둔다) */
function releaseLock(lockPath: string, token: string): void {
  try {
    const owner = JSON.parse(readFileSync(join(lockPath, 'owner.json'), 'utf8')) as Partial<{ token: string }>;
    if (owner.token !== token) return;
  } catch {
    return;
  }
  rmSync(lockPath, { recursive: true, force: true });
}

function runTsc(serviceDir: string): void {
  try {
    execFileSync(process.execPath, [join(serviceDir, 'node_modules/typescript/bin/tsc'), '-p', 'tsconfig.build.json'], { cwd: serviceDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    throw new Error(`core-svc 빌드 실패: ${(e as { stdout?: string }).stdout ?? String(e)}`);
  }
}

/**
 * dist가 지금 소스와 맞는지 스탬프로 보고, 아니면 잠금 안에서 한 번만 빌드한다.
 * 잠금은 dist 밖(node_modules/.cache)이라 Turbo 캐시에 실리지 않고, 스탬프는 성공한 빌드 뒤에만 쓴다.
 */
export function ensureDistBuilt(options: DistBuildOptions = {}): 'built' | 'fresh' {
  const serviceDir = options.serviceDir ?? SERVICE_DIR;
  const build = options.build ?? (() => runTsc(serviceDir));
  const lockPath = join(serviceDir, 'node_modules', '.cache', LOCK_NAME);
  const stampPath = join(serviceDir, 'dist', STAMP_NAME);
  const sleep = new Int32Array(new SharedArrayBuffer(4));
  for (;;) {
    const token = acquireLock(lockPath, options.lockWaitMs ?? LOCK_WAIT_MS, options.staleLockMs ?? STALE_LOCK_MS, options.hooks);
    try {
      const state = sourceState(serviceDir);
      if (existsSync(join(serviceDir, 'dist', 'main.js')) && stampMatches(stampPath, state)) return 'fresh';
      // 낡은 스탬프와 tsc의 빌드 메모를 먼저 지운다: 캐시가 복원한 출력·메모가 최신인 척하지 않게
      rmSync(stampPath, { force: true });
      rmSync(join(serviceDir, 'dist', TS_BUILD_INFO), { force: true });
      // tsc 직전에 내 잠금인지 다시 확인한다. 아니면 빌드하지 않고 잠금을 풀고 다시 잡는다
      if (readOwnerToken(lockPath) !== token) {
        Atomics.wait(sleep, 0, 0, 100);
        continue;
      }
      build();
      writeStamp(stampPath, state);
      return 'built';
    } finally {
      releaseLock(lockPath, token);
    }
  }
}

let built = false;
/** tsc로 dist를 만든다(한 번만). 타입 오류면 그 글로 던진다 */
export function buildDist(): void {
  if (built) return;
  ensureDistBuilt();
  built = true;
}

export async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createNetServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const a = s.address();
      const port = typeof a === 'object' && a ? a.port : 0;
      s.close(() => resolve(port));
    });
  });
}

export interface WorkerProcess {
  child: ChildProcess;
  port: number;
  address: string;
  output: () => string;
  /** seatmap_parse 기록 줄(해석 요청 하나마다 한 줄) */
  parses: () => Record<string, unknown>[];
  exited: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
  isRunning: () => boolean;
  stop: () => Promise<void>;
}

/** 운영 실행 명령(node dist/seatmap-worker/main.js)으로 띄운다. env는 부모 환경을 거의 물려주지 않는다(자격 증명이 섞이지 않게) */
export function spawnWorker(env: Record<string, string>): Omit<WorkerProcess, 'port' | 'address'> {
  buildDist();
  const base: Record<string, string> = {};
  for (const k of ['PATH', 'Path', 'SystemRoot', 'TEMP', 'TMP', 'HOME', 'USERPROFILE']) if (process.env[k]) base[k] = process.env[k]!;
  const child = spawn(process.execPath, ['dist/seatmap-worker/main.js'], { cwd: SERVICE_DIR, env: { ...base, PEAKET_ENV: 'local', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let text = '';
  child.stdout!.on('data', (d) => (text += String(d)));
  child.stderr!.on('data', (d) => (text += String(d)));
  let running = true;
  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) =>
    child.once('exit', (code, signal) => {
      running = false;
      resolve({ code, signal });
    }),
  );
  return {
    child,
    output: () => text,
    parses: () => logLines(text).filter((l) => l.event === 'seatmap_parse'),
    exited,
    isRunning: () => running,
    stop: async () => {
      if (!running) return;
      child.kill();
      await exited;
    },
  };
}

export async function startWorker(env: Record<string, string> = {}): Promise<WorkerProcess> {
  // 포트 0으로 띄우고 워커가 시작 로그에 싣는 실제 포트를 쓴다. freePort()로 미리 고른 포트는 닫은 뒤 다른 병렬 시험이 먼저 잡을 수 있다(FIXCIINT ⑤)
  const host = env.PEAKET_GRPC_HOST ?? '127.0.0.1';
  const w = spawnWorker({ ...env, PEAKET_GRPC_HOST: host, PEAKET_GRPC_PORT: '0' });
  const startedPort = (): number | undefined => {
    for (const line of completeJsonLines(w.output())) {
      if (line.event === 'seatmap_worker_started' && typeof line.port === 'number' && Number.isSafeInteger(line.port)) return line.port;
    }
    return undefined;
  };
  await until(() => startedPort() !== undefined || !w.isRunning(), () => `seatmap-worker 시작: ${tailLines(w.output())}`, 20_000);
  if (!w.isRunning()) throw new Error(`seatmap-worker가 뜨지 않았다: ${w.output()}`);
  const port = startedPort();
  if (port === undefined) throw new Error(`seatmap-worker 시작 로그에 포트가 없다: ${tailLines(w.output())}`);
  return { ...w, port, address: `${host}:${port}` };
}

/**
 * 개행으로 끝난 완전한 JSON 로그 줄만 고른다. 마지막 조각은 아직 오는 중일 수 있어 버리고,
 * 청크 경계에서 잘린 줄은 JSON.parse가 던지지 않게 건너뛴다(다음 읽기에서 완전해진다).
 */
function completeJsonLines(text: string): Record<string, unknown>[] {
  const lines: Record<string, unknown>[] = [];
  for (const line of text.split('\n').slice(0, -1)) {
    if (!line.startsWith('{')) continue;
    try {
      lines.push(JSON.parse(line) as Record<string, unknown>);
    } catch {
      // 아직 완전하지 않은 줄
    }
  }
  return lines;
}

export function logLines(text: string): Record<string, unknown>[] {
  return text
    .split('\n')
    .filter((l) => l.startsWith('{'))
    .map((l) => JSON.parse(l) as Record<string, unknown>);
}

/** 서비스 로거 목적지: 줄을 모은다 */
export function logSink(): { stream: Writable; lines: () => Record<string, unknown>[]; text: () => string } {
  let text = '';
  const stream = new Writable({
    write(chunk, _enc, cb) {
      text += String(chunk);
      cb();
    },
  });
  return { stream, lines: () => logLines(text), text: () => text };
}

/** 조건이 참이 될 때까지 기다린다. what이 함수면 실패할 때 불러 그때의 글(아이 출력 등)을 싣는다 */
export async function until(pred: () => boolean | Promise<boolean>, what: string | (() => string), timeoutMs = 5_000, everyMs = 25): Promise<void> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    if (await pred()) return;
    if (Date.now() > end) throw new Error(`기다리다 시간이 지났다: ${typeof what === 'function' ? what() : what}`);
    await new Promise((r) => setTimeout(r, everyMs));
  }
}

/** 실패 메시지에 싣는 아이 출력의 끝 줄 수 */
export const CHILD_TAIL_LINES = 40;

/** 글의 끝 n줄 */
export function tailLines(text: string, n = CHILD_TAIL_LINES): string {
  return text.replace(/\n$/, '').split('\n').slice(-n).join('\n');
}

/**
 * 시작 파일로 띄운 아이 프로세스의 준비(관리 포트 /ready 200)를 기다린다(BAT-174 계획 12 (ㄱ)).
 * 기다리는 동안 아이가 끝나면 남은 시간을 쓰지 않고 바로 실패하고, 실패 메시지에는 끝 코드와 아이 출력 끝 CHILD_TAIL_LINES줄을 싣는다.
 * 시간 상한·간격은 부르는 쪽이 지금 값 그대로 준다.
 */
export async function waitReady(readyUrl: string, child: ChildProcess, output: () => string, what: string, timeoutMs: number, everyMs: number): Promise<void> {
  const ended = () => child.exitCode !== null || child.signalCode !== null;
  const info = () => `${what}\n아이 출력 끝 ${CHILD_TAIL_LINES}줄:\n${tailLines(output())}`;
  let exitedEarly = false;
  await until(
    async () => {
      if (ended()) {
        exitedEarly = true;
        return true;
      }
      try {
        return (await fetch(readyUrl)).status === 200;
      } catch {
        return false;
      }
    },
    info,
    timeoutMs,
    everyMs,
  );
  if (!exitedEarly) return;
  // 남은 출력이 다 들어오기를 기다린다(끝난 뒤 'close'는 표준 출력·오류가 닫힌 뒤에 온다)
  if (!(child.stdout?.closed ?? true) || !(child.stderr?.closed ?? true)) await new Promise((r) => child.once('close', r));
  throw new Error(`준비 전에 아이 프로세스가 끝났다(끝 코드 ${child.exitCode ?? child.signalCode}): ${info()}`);
}

export interface FilePart {
  field?: string;
  name: string;
  type: string;
  bytes: Uint8Array;
}

/** multipart/form-data 본문(경계는 undici가 정한다) */
export async function multipart(fields: Record<string, string>, files: FilePart[] = []): Promise<{ payload: Buffer; contentType: string }> {
  const fd = new FormData();
  for (const f of files) fd.append(f.field ?? 'file', new Blob([f.bytes], { type: f.type }), f.name);
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  const req = new Request('http://local/', { method: 'POST', body: fd });
  return { payload: Buffer.from(await req.arrayBuffer()), contentType: req.headers.get('content-type')! };
}

/**
 * 바깥 연결을 세는 작은 HTTP 서버(파일 안의 주소를 서버가 부르는지 본다). 연결 수와 요청 수를 함께 센다:
 * 같은 프로세스의 fetch는 앞서 연 keep-alive 연결을 다시 쓰므로 새 연결 없이 요청만 올 수 있다
 */
export async function connectionCounter(): Promise<{ url: string; connections: () => number; requests: () => number; reset: () => void; close: () => Promise<void> }> {
  let n = 0;
  let requests = 0;
  const server: Server = createServer((_req, res) => {
    requests++;
    res.end('x');
  });
  server.on('connection', () => n++);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const a = server.address();
  const port = typeof a === 'object' && a ? a.port : 0;
  return {
    url: `http://127.0.0.1:${port}`,
    connections: () => n,
    requests: () => requests,
    reset: () => {
      n = 0;
      requests = 0;
    },
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

export const enc = (s: string) => new TextEncoder().encode(s);
