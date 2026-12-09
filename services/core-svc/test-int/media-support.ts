// 이미지·좌석맵 가져오기 통합 시험의 공용 도움(ADR-0257, BUILD_ORDER BAT-145).
// - seatmap-worker는 빌드한 dist/seatmap-worker/main.js를 운영 실행 명령 그대로 자식 프로세스로 띄운다(진짜 해석기·작업 스레드·gRPC 서버).
//   처음 부를 때 tsc로 빌드한다(지난 빌드를 돌리지 않게, payment-svc 프로세스 시험과 같은 방법).
// - multipart 본문은 플랫폼의 Request로 만든다(화면의 api-client와 같은 인코딩).
// - 로그는 Writable에 모아 JSON 줄로 읽는다.
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { dirname, join } from 'node:path';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const SERVICE_DIR = join(HERE, '..');

let built = false;
/** tsc로 dist를 만든다(한 번만). 타입 오류면 그 글로 던진다 */
export function buildDist(): void {
  if (built) return;
  try {
    execFileSync(process.execPath, [join(SERVICE_DIR, 'node_modules/typescript/bin/tsc'), '-p', 'tsconfig.build.json'], { cwd: SERVICE_DIR, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    throw new Error(`core-svc 빌드 실패: ${(e as { stdout?: string }).stdout ?? String(e)}`);
  }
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
