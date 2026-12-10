// F-04-8-segv 10회 시작 드릴 CLI(계획 docs/review/plans/F-08-tooling-2026-12-11.md §3).
// 2026-12-08에 하네스 본체가 작업자를 띄운 직후 출력 없이 종료 코드 139(세그폴트)로 세 번 죽었다.
// 이 CLI는 실패한 순서(스모크 → hot)를 회차마다 한 번씩, 모두 reps × 2 실행으로 띄우고
// 자식이 남긴 run.json과 종료 코드로 '시작이 살아 끝까지 돌았나'만 가른다. 재시도로 실패를 덮지 않는다(retries: 0).
//
// 드릴은 run.mjs를 자식 프로세스로 띄운다. 드라이버가 같은 프로세스에 있으면 본체가 죽을 때 드라이버도
// 함께 죽어 회차 기록을 잃기 때문이다(2026-12-08). 이 파일은 Docker·Kafka를 직접 다루지 않고,
// 실패한 회차의 컨테이너만 회차 ID로 지운다(cleanupContainers(item.runId)).
//
// 사용: node loadtest/analytics/drill.mjs --reps 10 --out .cache/f048/segv-drill-<YYYYMMDD-HHmmss>
// 판정: summary.officialAllowed === true(20/20 시작 생존)일 때만 30분 S4를 시작한다.
//       드릴의 hot은 60초 시작 드릴이고 ST-T17 판정이 아니다.
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { classifyStartupExit, fatalNodeFlags, hostGate, isSegv, startupDrillPlan, summarizeStartupDrill } from './crash.mjs';
import { cleanupContainers } from './docker.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..');
const RUN_FILE = join(HERE, 'run.mjs');
const NODE = process.execPath;
const BATCH = 'F-04-8-segv';
/** S4와 같은 모양에서 길이만 줄인 시작 드릴(계획 §3.3). 30분 S4 값을 주장하지 않는다 */
const HOT_RATE = 4_500;
const HOT_BACKGROUND_EVENTS = 11;
const HOT_PARTITIONS = 12;
const HOT_WORKERS = 2;
/** 시작 생존으로 보는 run.json status(run.mjs는 판정 실패에 1, 무효·오류에 3을 낸다) */
const ALIVE_STATUSES = new Set(['pass', 'fail', 'invalid']);

const USAGE = `사용:
  node loadtest/analytics/drill.mjs --reps 10 --out .cache/f048/segv-drill-<YYYYMMDD-HHmmss>

인자:
  --reps <1~100>        회차(기본 10). 회차마다 스모크 → hot 두 실행이므로 모두 reps × 2 실행이다
  --out <폴더>          산출물 뿌리(기본 .cache/f048/segv-drill-<YYYYMMDD-HHmmss>)
  --hot-duration <초>   hot 실행 길이(기본 60). S4 30분이 아니다
  --timeout-min <분>    자식 한 실행의 시간 상한(기본 10). 넘으면 SIGKILL·timeout으로 가른다
  --keep                끝나도 회차 컨테이너를 남긴다(디버깅). 기본은 실패 회차만 지운다
  --help, -h            이 사용법을 찍고 끝난다

끝 코드: 0 20/20 시작 생존(공식 S4를 시작할 수 있다), 1 도구 결함·시작 실패, 2 사용법·Docker 오류,
         3 호스트 CPU 문 거부, 130 SIGINT로 중단.
산출물: <out>/drill.json, drill-runs.ndjson, admin-calls.ndjson, logs/<runId>.log, crash/.
`;

/** 기본 산출물 폴더(날짜가 보이게). `.cache/f048/segv-drill-YYYYMMDD-HHmmss` */
function defaultOutRoot(now) {
  const p = (n) => String(n).padStart(2, '0');
  return `.cache/f048/segv-drill-${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
}

/**
 * 드릴 CLI 인자. 계획 §3.2의 값만 읽고, 모르는 인자·범위 밖 reps는 던진다(main이 받아 2로 끝난다).
 * @param {string[]} argv
 * @param {Date} [now] 기본 산출물 폴더의 시각(시험이 넘길 수 있다)
 */
export function parseDrillArgs(argv, now = new Date()) {
  const o = { reps: 10, out: defaultOutRoot(now), hotDuration: 60, timeoutMin: 10, keep: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const val = () => {
      const v = argv[++i];
      if (v === undefined || v === '') throw new Error(`${a}에 값이 없다`);
      return v;
    };
    switch (a) {
      case '--reps': {
        const v = val();
        const n = Number(v);
        if (!Number.isInteger(n) || n < 1 || n > 100) throw new Error(`--reps는 1~100 정수다: ${v}`);
        o.reps = n;
        break;
      }
      case '--out':
        o.out = val();
        break;
      case '--hot-duration': {
        const v = val();
        const n = Number(v);
        if (!Number.isFinite(n) || n <= 0) throw new Error(`--hot-duration은 0보다 큰 수(초)다: ${v}`);
        o.hotDuration = n;
        break;
      }
      case '--timeout-min': {
        const v = val();
        const n = Number(v);
        if (!Number.isFinite(n) || n <= 0) throw new Error(`--timeout-min은 0보다 큰 수(분)다: ${v}`);
        o.timeoutMin = n;
        break;
      }
      case '--keep':
        o.keep = true;
        break;
      case '--help':
      case '-h':
        o.help = true;
        break;
      default:
        throw new Error(`모르는 인자: ${a}`);
    }
  }
  return o;
}

/**
 * 회차 하나의 자식 명령(계획 §3.3). 셸을 거치지 않는다(shell: false).
 * 치명 오류 보고서 깃발은 하네스 본체 명령 앞에 두고, 보고서는 <outRoot>/crash에 남긴다.
 * 작업자·발생기 보고서는 자식 run.mjs의 spawnLogged가 .cache/f048/crash에 남긴다.
 */
export function drillChildCommand({ item, outRoot, hotDuration = 60, node = NODE, runFile = RUN_FILE, keep = false } = {}) {
  if (!item || typeof item.runId !== 'string' || typeof item.mode !== 'string') throw new RangeError('드릴 회차(item)가 필요하다');
  if (typeof runFile !== 'string' || runFile === '') throw new RangeError('자식 run.mjs 경로가 필요하다');
  const root = String(outRoot ?? '').replace(/[\\/]+$/, '');
  const args = [...fatalNodeFlags(`${root}/crash`), runFile, item.mode];
  if (item.mode === 'hot') {
    args.push(
      '--hot-rate', String(HOT_RATE),
      '--duration', String(hotDuration),
      '--background-events', String(HOT_BACKGROUND_EVENTS),
      '--partitions', String(HOT_PARTITIONS),
      '--workers', String(HOT_WORKERS),
    );
  }
  args.push('--run-id', item.runId, '--out', item.out);
  if (keep) args.push('--keep');
  return { command: node, args };
}

/** 종료 코드를 숫자로(문자열 '139'·'0xC0000005'도 같은 뜻이다). 모르는 값은 null */
function codeNumber(code) {
  if (typeof code === 'number') return Number.isFinite(code) ? code : null;
  if (typeof code !== 'string') return null;
  const t = code.trim().toLowerCase();
  if (t === '') return null;
  const n = t.startsWith('0x') ? Number.parseInt(t.slice(2), 16) : Number(t);
  return Number.isFinite(n) ? n : null;
}

/**
 * 회차 하나의 끝을 가른다(계획 §3.4). 순서가 중요하다.
 * 1) 세그폴트(139·0xC0000005·SIGSEGV) 먼저 — 시간 초과보다 먼저 본다(죽은 까닭을 덮지 않는다).
 * 2) 시간 초과. 3) run.json status가 pass·fail·invalid이고 시그널이 없으면 시작 생존(ok).
 *    run.mjs는 판정 실패에 1, 무효·오류에 3을 내므로 종료 코드 1·3만으로 시작 실패로 세지 않는다. 종료 코드 2는 사용법 오류다.
 * 4) 그 밖(run.json 없음·error·starting·세그폴트 아닌 시그널)은 failed.
 * @param {{ code?: number|string|null, signal?: string|null, timedOut?: boolean, runJson?: object|null }} o
 */
export function classifyDrillRun({ code = null, signal = null, timedOut = false, runJson = null } = {}) {
  const runStatus = typeof runJson?.status === 'string' ? runJson.status : null;
  const runVerdict = typeof runJson?.verdict === 'string' ? runJson.verdict : null;
  if (isSegv({ code, signal })) {
    return { kind: 'segv', code: codeNumber(code) ?? code ?? null, signal: signal ?? null, timedOut: false, runStatus, runVerdict };
  }
  if (timedOut === true) {
    return { kind: 'timeout', code: codeNumber(code) ?? code ?? null, signal: signal ?? null, timedOut: true, runStatus, runVerdict };
  }
  const alive = ALIVE_STATUSES.has(runStatus);
  if (alive && !signal && codeNumber(code) !== 2) {
    return { kind: 'ok', code: codeNumber(code) ?? 0, signal: null, timedOut: false, runStatus, runVerdict };
  }
  const base = classifyStartupExit({ code, signal });
  return { kind: 'failed', code: base.code, signal: base.signal, timedOut: false, runStatus, runVerdict };
}

/** drill.json·drill-runs.ndjson에 싣는 회차 줄(계획 §3.5의 원문 계약) */
function runRow(run) {
  const exit = run.exit ?? { kind: run.kind ?? 'failed', code: run.code ?? null, signal: run.signal ?? null };
  return {
    rep: run.rep,
    mode: run.mode,
    runId: run.runId,
    out: run.out,
    log: run.log,
    startedAt: run.startedAt ?? null,
    endedAt: run.endedAt ?? null,
    code: run.code ?? exit.code ?? null,
    signal: run.signal ?? exit.signal ?? null,
    timedOut: run.timedOut === true || exit.timedOut === true,
    exit: {
      kind: exit.kind,
      code: exit.code ?? run.code ?? null,
      signal: exit.signal ?? run.signal ?? null,
      runStatus: exit.runStatus ?? run.runStatus ?? null,
      runVerdict: exit.runVerdict ?? run.runVerdict ?? null,
    },
    runStatus: run.runStatus ?? exit.runStatus ?? null,
    runVerdict: run.runVerdict ?? exit.runVerdict ?? null,
  };
}

/**
 * 드릴 최종·중간 보고(계획 §3.5). main과 시험이 같은 모양을 쓰는 순수 함수다.
 * status는 넘기면 그 값(running·error·interrupted), 아니면 호스트 문 거부(refused) 또는 요약 판정이다.
 */
export function drillReportOf({ plan = [], runs = [], hostGate: gate = null, startedAt = null, endedAt = null, command = null, head = null, status = null, reason = null } = {}) {
  const list = Array.isArray(runs) ? runs : [];
  const summary = summarizeStartupDrill(list);
  const reps = plan.reduce((max, item) => Math.max(max, Number.isInteger(item?.rep) ? item.rep : 0), 0)
    || Math.ceil(plan.length / 2);
  const decided = status ?? (gate && gate.ok === false && list.length === 0 ? 'refused' : summary.verdict);
  return {
    batch: BATCH,
    command,
    head,
    startedAt,
    endedAt,
    reps,
    hostGate: gate,
    plan,
    runs: list.map(runRow),
    summary,
    retries: 0,
    status: decided,
    reason: reason ?? null,
  };
}

/** 끝 코드(계획 §3.5): 호스트 문 실패 3, 공식 실행 가능 0, 그 밖 1 */
export function drillExitCodeOf({ summary, hostGate: gate } = {}) {
  if (gate && gate.ok === false) return 3;
  return summary?.officialAllowed === true ? 0 : 1;
}

function errText(err) {
  return err instanceof Error ? err.message : String(err);
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function gitHead() {
  const r = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: REPO, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
}

function dockerAvailable() {
  const r = spawnSync('docker', ['version', '--format', '{{.Server.Version}}'], { encoding: 'utf8', timeout: 30_000 });
  return r.status === 0;
}

function cpuSnapshot() {
  return cpus().map((c) => ({
    idle: c.times.idle,
    total: c.times.user + c.times.nice + c.times.sys + c.times.irq + c.times.idle,
  }));
}

function cpuPercentBetween(before, after) {
  let idle = 0;
  let total = 0;
  const n = Math.min(before.length, after.length);
  for (let i = 0; i < n; i += 1) {
    idle += after[i].idle - before[i].idle;
    total += after[i].total - before[i].total;
  }
  return total > 0 ? Math.round(100 * (1 - idle / total) * 10) / 10 : null;
}

/** 호스트 CPU 12표본(5초 간격)을 모아 hostGate에 넘긴다(계획 §3.2) */
async function hostCpuSamples({ count = 12, gapMs = 5_000, interrupted = () => false } = {}) {
  const samples = [];
  let prev = cpuSnapshot();
  for (let i = 0; i < count; i += 1) {
    if (interrupted()) break;
    await sleep(gapMs);
    if (interrupted()) break;
    const now = cpuSnapshot();
    const pct = cpuPercentBetween(prev, now);
    prev = now;
    if (pct !== null) samples.push(pct);
  }
  return samples;
}

/** 자식 하나를 띄우고 끝까지 기다린다. 시간 상한을 넘으면 SIGKILL 뒤 timedOut으로 가른다 */
function runChild({ command, args, log, timeoutMs, state }) {
  return new Promise((resolvePromise) => {
    const startedAt = new Date().toISOString();
    let settled = false;
    let timedOut = false;
    let timer;
    const finish = (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      state.child = null;
      resolvePromise({ code, signal, timedOut, startedAt, endedAt: new Date().toISOString() });
    };
    let proc;
    try {
      const fd = openSync(log, 'a');
      proc = spawn(command, args, { cwd: REPO, shell: false, stdio: ['ignore', fd, fd] });
      closeSync(fd);
    } catch (err) {
      try { appendFileSync(log, `[drill] 자식 실행 실패: ${errText(err)}\n`); } catch { /* 로그를 못 써도 계속한다 */ }
      resolvePromise({ code: null, signal: null, timedOut: false, startedAt, endedAt: new Date().toISOString(), spawnError: errText(err) });
      return;
    }
    state.child = proc;
    timer = setTimeout(() => {
      timedOut = true;
      try { proc.kill('SIGKILL'); } catch { /* 이미 없다 */ }
    }, timeoutMs);
    proc.once('error', (err) => {
      try { appendFileSync(log, `[drill] 자식 오류: ${errText(err)}\n`); } catch { /* 로그를 못 써도 계속한다 */ }
      finish(null, null);
    });
    proc.once('exit', (code, signal) => finish(code, signal));
  });
}

function readRunJson(outDir) {
  try {
    return JSON.parse(readFileSync(join(outDir, 'run.json'), 'utf8'));
  } catch {
    return null;
  }
}

/** 회차의 admin-calls.ndjson 줄에 runId를 더해 드릴 타임라인 하나로 잇는다(계획 §3.5) */
function mergeAdminCalls(adminPath, item) {
  const source = join(item.out, 'admin-calls.ndjson');
  if (!existsSync(source)) return;
  try {
    const lines = readFileSync(source, 'utf8').split('\n').filter(Boolean);
    const merged = [];
    for (const line of lines) {
      try {
        merged.push(JSON.stringify({ ...JSON.parse(line), runId: item.runId }));
      } catch {
        // 꼴이 깨진 줄은 건너뛴다(합치기 실패가 드릴을 막지 않는다)
      }
    }
    if (merged.length > 0) appendFileSync(adminPath, `${merged.join('\n')}\n`);
  } catch {
    // 합치기 실패가 드릴을 막지 않는다
  }
}

/**
 * 드릴 본체. Docker 문 → 호스트 CPU 문 → 계획 순서대로 한 번씩 띄우기 → 요약·보고.
 * 실패 회차는 다시 띄우지 않고 그 회차 컨테이너만 지운다(cleanupContainers(item.runId)).
 */
async function runDrill(args, argv) {
  const outRoot = resolve(args.out);
  const logsDir = join(outRoot, 'logs');
  const crashDir = join(outRoot, 'crash');
  mkdirSync(logsDir, { recursive: true });
  mkdirSync(crashDir, { recursive: true });
  const drillPath = join(outRoot, 'drill.json');
  const runsPath = join(outRoot, 'drill-runs.ndjson');
  const adminPath = join(outRoot, 'admin-calls.ndjson');
  const command = `node loadtest/analytics/drill.mjs ${argv.join(' ')}`.trim();
  const head = gitHead();
  const startedAt = new Date().toISOString();
  const plan = startupDrillPlan({ reps: args.reps, outRoot });
  const state = { interrupted: false, child: null };
  const report = (runs, extra = {}) => drillReportOf({
    plan,
    runs,
    hostGate: extra.hostGate ?? null,
    startedAt,
    endedAt: extra.endedAt ?? null,
    command,
    head,
    status: extra.status ?? null,
    reason: extra.reason ?? null,
  });
  const write = (rep) => writeFileSync(drillPath, `${JSON.stringify(rep, null, 2)}\n`, 'utf8');
  const onSigint = () => {
    state.interrupted = true;
    if (state.child) {
      try { state.child.kill('SIGKILL'); } catch { /* 이미 없다 */ }
    }
  };
  process.once('SIGINT', onSigint);
  try {
    if (!dockerAvailable()) {
      write(report([], { status: 'error', reason: 'docker version이 실패했다: Docker 엔진을 쓸 수 없다(Docker Desktop·WSL 확인)', endedAt: new Date().toISOString() }));
      process.stderr.write('[f048-drill] Docker를 쓸 수 없어 시작하지 않는다\n');
      return 2;
    }

    write(report([], { status: 'running' }));
    const samples = await hostCpuSamples({ interrupted: () => state.interrupted });
    const gate = hostGate(samples);
    if (state.interrupted) {
      write(report([], { hostGate: gate, status: 'interrupted', endedAt: new Date().toISOString() }));
      return 130;
    }
    if (!gate.ok) {
      write(report([], { hostGate: gate, status: 'refused', endedAt: new Date().toISOString() }));
      process.stderr.write(`[f048-drill] 거부: ${gate.reason}\n`);
      return 3;
    }

    const runs = [];
    for (const item of plan) {
      if (state.interrupted) break;
      mkdirSync(item.out, { recursive: true });
      const child = drillChildCommand({ item, outRoot, hotDuration: args.hotDuration, node: NODE, runFile: RUN_FILE, keep: args.keep });
      const log = join(logsDir, `${item.runId}.log`);
      const result = await runChild({ command: child.command, args: child.args, log, timeoutMs: args.timeoutMin * 60_000, state });
      const exit = classifyDrillRun({ code: result.code, signal: result.signal, timedOut: result.timedOut, runJson: readRunJson(item.out) });
      const row = {
        rep: item.rep,
        mode: item.mode,
        runId: item.runId,
        out: item.out,
        log,
        startedAt: result.startedAt,
        endedAt: result.endedAt,
        code: result.code,
        signal: result.signal,
        timedOut: result.timedOut,
        exit,
        runStatus: exit.runStatus,
        runVerdict: exit.runVerdict,
      };
      runs.push(row);
      appendFileSync(runsPath, `${JSON.stringify(runRow(row))}\n`);
      mergeAdminCalls(adminPath, item);
      // 실패 회차만 그 회차 컨테이너를 지운다(다른 측정 창의 peaket.f048 컨테이너는 건드리지 않는다).
      // SIGINT로 끊은 회차도 지운다. --keep이면 디버깅을 위해 남긴다.
      if (!args.keep && (state.interrupted || exit.kind !== 'ok')) cleanupContainers(item.runId);
      write(report(runs, { hostGate: gate, status: 'running' }));
      process.stderr.write(`[f048-drill] ${item.runId}: ${exit.kind}${result.timedOut ? '(시간 초과)' : ''}\n`);
      if (state.interrupted) break;
    }

    if (state.interrupted) {
      write(report(runs, { hostGate: gate, status: 'interrupted', endedAt: new Date().toISOString() }));
      return 130;
    }
    const final = report(runs, { hostGate: gate, endedAt: new Date().toISOString() });
    write(final);
    process.stderr.write(`[f048-drill] ${final.summary.verdict}: ${outRoot}\n`);
    return drillExitCodeOf({ summary: final.summary, hostGate: gate });
  } finally {
    process.removeListener('SIGINT', onSigint);
  }
}

/** 드릴 CLI. --help는 0, 사용법 오류는 2, 그 밖은 runDrill의 끝 코드를 돌려준다 */
export async function main(argv) {
  let args;
  try {
    args = parseDrillArgs(argv);
  } catch (err) {
    process.stderr.write(`드릴 인자 오류: ${errText(err)}\n\n${USAGE}`);
    return 2;
  }
  if (args.help) {
    process.stdout.write(USAGE);
    return 0;
  }
  return runDrill(args, argv);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }).catch((err) => {
    process.stderr.write(`${err instanceof Error ? err.stack ?? err.message : String(err)}\n`);
    process.exitCode = 2;
  });
}
