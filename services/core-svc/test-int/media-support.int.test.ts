// FIX-core-dist-2026-12-10: buildDist의 프로세스 간 잠금·신선도 스탬프를 실제 dist 없이 임시 폴더에서 본다.
// Vitest 통합 설정은 test-int/**/*.int.test.ts만 모으므로 이 이름을 쓰고, 실제 서비스 폴더 대신 mkdtemp 임시 폴더를 넘긴다.
// ②는 같은 저장소를 보는 진짜 OS 자식 프로세스 둘이다(한 프로세스 안의 `built` 표시로는 막지 못하는 경쟁을 본다).
// ④는 죽은 pid의 낡은 잠금을 OS 자식 둘이 동시에 걷는 경쟁(RV-01)을 반복해서 본다.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, test } from 'vitest';
import { ensureDistBuilt } from './media-support.js';

const HERE = dirname(fileURLToPath(import.meta.url));
/** 자식이 Node 24 타입 지우기로 직접 가져오는 도우미 원본 */
const MEDIA_SUPPORT_TS = join(HERE, 'media-support.ts');
const LOCK_REL = join('node_modules', '.cache', 'peaket-core-svc-build.lock');
const STAMP_REL = join('dist', '.build-stamp');

interface Fixture {
  dir: string;
  dist: string;
  lock: string;
}

const fixtures: Fixture[] = [];

/** src·tsconfig.build.json·dist가 있는 임시 서비스 폴더. 스탬프·출력은 시험이 원하는 만큼만 둔다 */
function makeFixture(): Fixture {
  const dir = mkdtempSync(join(tmpdir(), 'peaket-fixcd-'));
  const dist = join(dir, 'dist');
  mkdirSync(dist);
  mkdirSync(join(dir, 'src'));
  writeFileSync(join(dir, 'src', 'main.ts'), 'export const answer = 42;\n');
  writeFileSync(join(dir, 'tsconfig.build.json'), '{}\n');
  const f = { dir, dist, lock: join(dir, LOCK_REL) };
  fixtures.push(f);
  return f;
}

afterAll(() => {
  for (const f of fixtures) rmSync(f.dir, { recursive: true, force: true });
});

function readStamp(f: Fixture): { count: number; newestSourceMtimeMs: number; tsconfigMtimeMs: number } {
  return JSON.parse(readFileSync(join(f.dir, STAMP_REL), 'utf8')) as { count: number; newestSourceMtimeMs: number; tsconfigMtimeMs: number };
}

interface ChildRun {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** CHILD_SCRIPT를 셸 없이 OS 자식 프로세스로 띄운다. 환경은 부모에서 최소만 물려준다 */
function runChild(env: Record<string, string>): Promise<ChildRun> {
  return new Promise((resolve, reject) => {
    const base: Record<string, string> = {};
    for (const k of ['PATH', 'Path', 'SystemRoot', 'TEMP', 'TMP', 'HOME', 'USERPROFILE']) if (process.env[k]) base[k] = process.env[k]!;
    const child = spawn(process.execPath, ['--input-type=module', '-e', CHILD_SCRIPT], {
      cwd: env.FIXCD_SERVICE_DIR,
      env: { ...base, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout!.on('data', (d) => (stdout += String(d)));
    child.stderr!.on('data', (d) => (stderr += String(d)));
    child.once('error', reject);
    child.once('exit', (code) => resolve({ code, stdout, stderr }));
  });
}

/** 한 시도(자식 둘)의 공통 환경. staleLockMs와 seam은 ④에서만 넘긴다 */
function childEnv(
  f: Fixture,
  o: {
    log: string;
    ready: string;
    readyA: string;
    readyB: string;
    staleLockMs?: number;
    role?: 'late' | 'winner';
    staleRead?: string;
    newLock?: string;
    mismatch?: string;
  },
): Record<string, string> {
  return {
    FIXCD_MEDIA_SUPPORT: MEDIA_SUPPORT_TS,
    FIXCD_SERVICE_DIR: f.dir,
    FIXCD_LOG: o.log,
    FIXCD_READY: o.ready,
    FIXCD_READY_A: o.readyA,
    FIXCD_READY_B: o.readyB,
    ...(o.staleLockMs === undefined ? {} : { FIXCD_STALE_LOCK_MS: String(o.staleLockMs) }),
    ...(o.role === undefined ? {} : { FIXCD_ROLE: o.role }),
    ...(o.staleRead === undefined ? {} : { FIXCD_SEAM_STALE_READ: o.staleRead }),
    ...(o.newLock === undefined ? {} : { FIXCD_SEAM_NEW_LOCK: o.newLock }),
    ...(o.mismatch === undefined ? {} : { FIXCD_SEAM_MISMATCH: o.mismatch }),
  };
}

function childResult(run: ChildRun): string {
  return (JSON.parse(run.stdout.split(/\r?\n/).filter(Boolean).at(-1)!) as { result: string }).result;
}

/** 자식 둘의 결과가 built/fresh 하나씩이고 빌드 시작·끝이 한 번인지. 실패 메시지에 시도 번호와 자식 오류를 싣는다 */
function expectOneBuild(trial: string, a: ChildRun, b: ChildRun, log: string, lock: string): void {
  if (a.code !== 0 || b.code !== 0) throw new Error(`${trial}: 자식 실패 A(code ${a.code}) ${a.stderr} / B(code ${b.code}) ${b.stderr}`);
  const lines = readFileSync(log, 'utf8').split(/\r?\n/).filter(Boolean);
  expect(lines.filter((l) => l === 'start'), `${trial}: 빌드 시작 줄`).toHaveLength(1);
  expect(lines.filter((l) => l === 'end'), `${trial}: 빌드 끝 줄`).toHaveLength(1);
  expect([childResult(a), childResult(b)].sort(), `${trial}: 결과`).toEqual(['built', 'fresh']);
  expect(existsSync(lock), `${trial}: 잠금 잔존`).toBe(false);
}

describe('FIX-core-dist-2026-12-10 buildDist 잠금·신선도 스탬프', () => {
  test('FIXCD ① 낡은 스탬프·낡은 main.js·tsbuildinfo가 있으면 한 번 빌드하고, 신선한 스탬프면 건너뛴다', () => {
    const f = makeFixture();
    writeFileSync(join(f.dist, 'main.js'), '// old output\n');
    writeFileSync(join(f.dist, 'tsconfig.build.tsbuildinfo'), '{}\n');
    writeFileSync(join(f.dir, STAMP_REL), JSON.stringify({ count: 0, newestSourceMtimeMs: 1, tsconfigMtimeMs: 1 }));

    let builds = 0;
    const build = () => {
      builds++;
      // 전체 출력을 다시 내려면 tsc의 빌드 메모(tsbuildinfo)가 없어야 한다
      expect(existsSync(join(f.dist, 'tsconfig.build.tsbuildinfo'))).toBe(false);
      writeFileSync(join(f.dist, 'main.js'), '// new output\n');
    };

    expect(ensureDistBuilt({ serviceDir: f.dir, build })).toBe('built');
    expect(builds).toBe(1);
    expect(existsSync(f.lock)).toBe(false);
    expect(readFileSync(join(f.dist, 'main.js'), 'utf8')).toBe('// new output\n');
    expect(existsSync(join(f.dist, 'tsconfig.build.tsbuildinfo'))).toBe(false);

    // 스탬프는 지금 소스 상태와 같다(파일 하나, 그 mtime과 tsconfig mtime)
    const stamp = readStamp(f);
    expect(stamp).toEqual({
      count: 1,
      newestSourceMtimeMs: statSync(join(f.dir, 'src', 'main.ts')).mtimeMs,
      tsconfigMtimeMs: statSync(join(f.dir, 'tsconfig.build.json')).mtimeMs,
      builtAt: expect.any(Number),
    });

    // 신선한 스탬프면 같은 폴더에서 다시 빌드하지 않는다
    expect(ensureDistBuilt({ serviceDir: f.dir, build })).toBe('fresh');
    expect(builds).toBe(1);
    expect(existsSync(f.lock)).toBe(false);

    // 스탬프는 맞아도 dist/main.js가 없으면 다시 빌드한다(RV-02, 계획 2)
    rmSync(join(f.dist, 'main.js'));
    expect(ensureDistBuilt({ serviceDir: f.dir, build })).toBe('built');
    expect(builds).toBe(2);
    expect(existsSync(join(f.dist, 'main.js'))).toBe(true);
    expect(existsSync(f.lock)).toBe(false);
  });

  test('FIXCD ② OS 자식 프로세스 둘이 동시에 불러도 가짜 빌드는 한 번만 시작된다', async () => {
    const f = makeFixture();
    writeFileSync(join(f.dist, 'main.js'), '// old output\n');
    const log = join(f.dir, 'build.log');
    const readyA = join(f.dir, 'ready-a');
    const readyB = join(f.dir, 'ready-b');
    const env = { log, readyA, readyB };

    // 두 아이가 각자 준비 파일을 쓴 뒤 동시에 ensureDistBuilt로 들어간다.
    // 가짜 빌드는 두 준비 파일이 다 생길 때까지(최대 5초) 잠금을 쥐고 300ms 더 머문다:
    // 잠금이 없으면 둘 다 build에 들어와 시작 줄이 둘이 되고, 있으면 하나만 들어간다.
    const [a, b] = await Promise.all([runChild(childEnv(f, { ...env, ready: readyA })), runChild(childEnv(f, { ...env, ready: readyB }))]);
    expectOneBuild('FIXCD ②', a, b, log, f.lock);
    expect(readStamp(f).count).toBe(1);
  });

  test('FIXCD ③ 빌드가 실패하면 스탬프를 남기지 않고 잠금을 풀어 다음 호출이 다시 빌드한다', () => {
    const f = makeFixture();
    writeFileSync(join(f.dist, 'main.js'), '// old output\n');

    let calls = 0;
    const failing = () => {
      calls++;
      throw new Error('가짜 빌드 실패');
    };
    expect(() => ensureDistBuilt({ serviceDir: f.dir, build: failing })).toThrow('가짜 빌드 실패');
    expect(calls).toBe(1);
    expect(existsSync(join(f.dir, STAMP_REL))).toBe(false);
    expect(existsSync(f.lock)).toBe(false);

    // 잠금이 남지 않아 같은 폴더에서 곧바로 다시 시도할 수 있다
    const succeeding = () => {
      calls++;
      writeFileSync(join(f.dist, 'main.js'), '// new output\n');
    };
    expect(ensureDistBuilt({ serviceDir: f.dir, build: succeeding })).toBe('built');
    expect(calls).toBe(2);
    expect(existsSync(join(f.dir, STAMP_REL))).toBe(true);
    expect(existsSync(f.lock)).toBe(false);
  });

  test(
    'FIXCD ④ 낡은 잠금을 걷는 사이 새 잠금이 생겨도 결정적 seam에서 복원하고 한 번만 빌드한다(RV-01·RV-03)',
    async () => {
      const TRIALS = 10;
      for (let trial = 1; trial <= TRIALS; trial++) {
        const f = makeFixture();
        writeFileSync(join(f.dist, 'main.js'), '// old output\n');
        // 죽은 pid의 낡은 잠금: owner.json이 1시간 전에 찍혔고 pid 999999는 없다
        mkdirSync(f.lock, { recursive: true });
        writeFileSync(join(f.lock, 'owner.json'), JSON.stringify({ pid: 999999, at: Date.now() - 3_600_000, token: 'stale-owner' }));
        const log = join(f.dir, 'build.log');
        const readyA = join(f.dir, 'ready-a');
        const readyB = join(f.dir, 'ready-b');
        const staleRead = join(f.dir, 'seam-stale-read');
        const newLock = join(f.dir, 'seam-new-lock');
        const mismatch = join(f.dir, 'seam-mismatch');
        const common = { log, readyA, readyB, staleLockMs: 5_000, staleRead, newLock, mismatch } as const;
        // 결정적 seam: 'late'는 낡음 판정 직후 rename 전에 멈추고, 'winner'가 먼저 낡은 잠금을 걷어
        // 새 잠금과 owner.json을 만든 뒤 풀어 준다. late의 rename은 그 새 잠금을 가져가므로 token 대조가
        // 없으면 새 잠금을 지우고 둘 다 build한다. 있으면 되돌리고 한 번만 빌드한다.
        const [late, winner] = await Promise.all([
          runChild(childEnv(f, { ...common, ready: readyA, role: 'late' })),
          runChild(childEnv(f, { ...common, ready: readyB, role: 'winner' })),
        ]);
        expectOneBuild(`FIXCD ④ trial ${trial}/${TRIALS}`, late, winner, log, f.lock);
        // late가 실제로 '다른 소유자'를 확인해 되돌린 경로를 지났는지 본다(seam이 헛돌면 실패)
        expect(existsSync(mismatch), `FIXCD ④ trial ${trial}/${TRIALS}: 새 잠금 복원 seam\nlate stderr: ${late.stderr}\nwinner stderr: ${winner.stderr}`).toBe(true);
        expect(readStamp(f).count).toBe(1);
      }
    },
    120_000,
  );

  /** 낡음 판정 세 갈래를 한 곳에서 보이게 한다. build는 dist/main.js를 쓰고 호출 수를 센다 */
  const expectReaped = (f: Fixture): number => {
    let builds = 0;
    const build = () => {
      builds++;
      writeFileSync(join(f.dist, 'main.js'), '// built\n');
    };
    expect(ensureDistBuilt({ serviceDir: f.dir, build, lockWaitMs: 1_000 })).toBe('built');
    expect(existsSync(f.lock)).toBe(false);
    return builds;
  };

  test('FIXCD ⑤ 죽은 pid의 잠금은 owner.json 시각이 최근이어도 낡음으로 보고 걷는다', () => {
    const f = makeFixture();
    mkdirSync(f.lock, { recursive: true });
    writeFileSync(join(f.lock, 'owner.json'), JSON.stringify({ pid: 999999, at: Date.now(), token: 'dead-pid' }));
    expect(expectReaped(f)).toBe(1);
  });

  test('FIXCD ⑥ 살아 있는 pid라도 owner.json 시각이 10분보다 오래되면 낡음으로 보고 걷는다', () => {
    const f = makeFixture();
    mkdirSync(f.lock, { recursive: true });
    // 이 프로세스는 살아 있지만 기록이 11분 전이다: pid 생존만으로는 낡음이 아니고 나이로 걷는다
    writeFileSync(join(f.lock, 'owner.json'), JSON.stringify({ pid: process.pid, at: Date.now() - 11 * 60_000, token: 'old-owner' }));
    expect(expectReaped(f)).toBe(1);
  });

  test('FIXCD ⑦ owner.json이 없는 잠금은 mtime이 유예(2초)보다 오래됐을 때만 걷는다', () => {
    const f = makeFixture();
    mkdirSync(f.lock, { recursive: true });
    let builds = 0;
    const build = () => {
      builds++;
      writeFileSync(join(f.dist, 'main.js'), '// built\n');
    };
    // 방금 만든 owner.json 없는 잠금: staleLockMs가 0이어도 즉시 걷지 않고 lockWaitMs만큼 기다린다(유예 2초가 창을 덮는다)
    expect(() => ensureDistBuilt({ serviceDir: f.dir, build, lockWaitMs: 250, staleLockMs: 0 })).toThrow(/잠금을 250ms 기다렸지만/);
    expect(builds).toBe(0);
    expect(existsSync(f.lock)).toBe(true);
    // mtime을 11분 전으로 돌리면 owner.json이 없어도 낡음으로 보고 걷는다
    const old = new Date(Date.now() - 11 * 60_000);
    utimesSync(f.lock, old, old);
    expect(ensureDistBuilt({ serviceDir: f.dir, build, lockWaitMs: 1_000, staleLockMs: 0 })).toBe('built');
    expect(builds).toBe(1);
    expect(existsSync(f.lock)).toBe(false);
  });
});

/** ②④가 띄우는 자식 본문: 준비 파일을 쓴 뒤(④는 seam hooks와 함께) ensureDistBuilt를 부르고 결과를 JSON 한 줄로 낸다 */
const CHILD_SCRIPT = `
const fs = await import('node:fs');
const { pathToFileURL } = await import('node:url');
const { ensureDistBuilt } = await import(pathToFileURL(process.env.FIXCD_MEDIA_SUPPORT).href);
fs.writeFileSync(process.env.FIXCD_READY, 'ready');
const sleep = new Int32Array(new SharedArrayBuffer(4));
// 두 자식이 ensureDistBuilt에 거의 동시에 들어가도록 서로의 준비 파일을 기다린다(최대 5초).
// ④의 낡은 잠금 정리 경쟁은 이 동시 진입에서만 창이 열린다.
const entryUntil = Date.now() + 5_000;
while (!(fs.existsSync(process.env.FIXCD_READY_A) && fs.existsSync(process.env.FIXCD_READY_B))) {
  if (Date.now() > entryUntil) throw new Error('준비 파일 둘을 기다리다 시간이 지났다(진입)');
  Atomics.wait(sleep, 0, 0, 25);
}
const staleLockMs = process.env.FIXCD_STALE_LOCK_MS ? Number(process.env.FIXCD_STALE_LOCK_MS) : undefined;
const role = process.env.FIXCD_ROLE;
const waitSeam = (path, what) => {
  const until = Date.now() + 5_000;
  while (!fs.existsSync(path)) {
    if (Date.now() > until) throw new Error(what + ' 기다리다 시간이 지났다');
    Atomics.wait(sleep, 0, 0, 25);
  }
};
// ④의 결정적 seam: late는 낡음 판정과 rename 사이에서 멈추고, winner가 새 잠금을 만든 뒤에야 rename한다.
const hooks = role === undefined ? undefined : {
  beforeReap() {
    if (role === 'late') {
      fs.writeFileSync(process.env.FIXCD_SEAM_STALE_READ, 'read');
      waitSeam(process.env.FIXCD_SEAM_NEW_LOCK, '새 잠금');
    } else {
      waitSeam(process.env.FIXCD_SEAM_STALE_READ, '늦은 자식의 낡음 판정');
    }
  },
  afterAcquire() {
    if (role === 'winner') fs.writeFileSync(process.env.FIXCD_SEAM_NEW_LOCK, 'new');
  },
  onStaleMismatch() {
    if (role === 'late') fs.writeFileSync(process.env.FIXCD_SEAM_MISMATCH, 'mismatch');
  },
};
const result = ensureDistBuilt({
  serviceDir: process.env.FIXCD_SERVICE_DIR,
  lockWaitMs: 10_000,
  ...(staleLockMs === undefined ? {} : { staleLockMs }),
  ...(hooks === undefined ? {} : { hooks }),
  build() {
    fs.appendFileSync(process.env.FIXCD_LOG, 'start\\n');
    const until = Date.now() + 5_000;
    while (!(fs.existsSync(process.env.FIXCD_READY_A) && fs.existsSync(process.env.FIXCD_READY_B))) {
      if (Date.now() > until) throw new Error('준비 파일 둘을 기다리다 시간이 지났다');
      Atomics.wait(sleep, 0, 0, 50);
    }
    Atomics.wait(sleep, 0, 0, 300);
    fs.mkdirSync(process.env.FIXCD_SERVICE_DIR + '/dist', { recursive: true });
    fs.writeFileSync(process.env.FIXCD_SERVICE_DIR + '/dist/main.js', '// built by ' + process.pid + '\\n');
    fs.appendFileSync(process.env.FIXCD_LOG, 'end\\n');
  },
});
process.stdout.write(JSON.stringify({ result }));
`;
