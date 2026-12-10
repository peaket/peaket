// FIX-core-dist-2026-12-10: buildDist의 프로세스 간 잠금·신선도 스탬프를 실제 dist 없이 임시 폴더에서 본다.
// Vitest 통합 설정은 test-int/**/*.int.test.ts만 모으므로 이 이름을 쓰고, 실제 서비스 폴더 대신 mkdtemp 임시 폴더를 넘긴다.
// ②는 같은 저장소를 보는 진짜 OS 자식 프로세스 둘이다(한 프로세스 안의 `built` 표시로는 막지 못하는 경쟁을 본다).
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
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
  });

  test('FIXCD ② OS 자식 프로세스 둘이 동시에 불러도 가짜 빌드는 한 번만 시작된다', async () => {
    const f = makeFixture();
    writeFileSync(join(f.dist, 'main.js'), '// old output\n');
    const log = join(f.dir, 'build.log');
    const readyA = join(f.dir, 'ready-a');
    const readyB = join(f.dir, 'ready-b');

    const run = (ready: string) =>
      new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
        const base: Record<string, string> = {};
        for (const k of ['PATH', 'Path', 'SystemRoot', 'TEMP', 'TMP', 'HOME', 'USERPROFILE']) if (process.env[k]) base[k] = process.env[k]!;
        const child = spawn(process.execPath, ['--input-type=module', '-e', CHILD_SCRIPT], {
          cwd: f.dir,
          env: {
            ...base,
            FIXCD_MEDIA_SUPPORT: MEDIA_SUPPORT_TS,
            FIXCD_SERVICE_DIR: f.dir,
            FIXCD_LOG: log,
            FIXCD_READY: ready,
            FIXCD_READY_A: readyA,
            FIXCD_READY_B: readyB,
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        let stdout = '';
        let stderr = '';
        child.stdout!.on('data', (d) => (stdout += String(d)));
        child.stderr!.on('data', (d) => (stderr += String(d)));
        child.once('error', reject);
        child.once('exit', (code) => resolve({ code, stdout, stderr }));
      });

    // 두 아이가 각자 준비 파일을 쓴 뒤 동시에 ensureDistBuilt로 들어간다.
    // 가짜 빌드는 두 준비 파일이 다 생길 때까지(최대 5초) 잠금을 쥐고 300ms 더 머문다:
    // 잠금이 없으면 둘 다 build에 들어와 시작 줄이 둘이 되고, 있으면 하나만 들어간다.
    const [a, b] = await Promise.all([run(readyA), run(readyB)]);
    if (a.code !== 0 || b.code !== 0) {
      throw new Error(`자식이 실패했다: A(code ${a.code}) ${a.stderr} / B(code ${b.code}) ${b.stderr}`);
    }

    // 빌드가 실제로 몇 번 시작됐는지가 경쟁의 핵심이다. 결과보다 먼저 본다(잠금이 없으면 시작 줄이 둘이다)
    const lines = readFileSync(log, 'utf8').split(/\r?\n/).filter(Boolean);
    expect(lines.filter((l) => l === 'start')).toHaveLength(1);
    expect(lines.filter((l) => l === 'end')).toHaveLength(1);

    const resultOf = (stdout: string) => (JSON.parse(stdout.split(/\r?\n/).filter(Boolean).at(-1)!) as { result: string }).result;
    expect([resultOf(a.stdout), resultOf(b.stdout)].sort()).toEqual(['built', 'fresh']);
    expect(existsSync(f.lock)).toBe(false);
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
});

/** ②가 띄우는 자식 본문: 준비 파일을 쓴 뒤 ensureDistBuilt를 부르고 결과를 JSON 한 줄로 낸다 */
const CHILD_SCRIPT = `
const fs = await import('node:fs');
const { pathToFileURL } = await import('node:url');
const { ensureDistBuilt } = await import(pathToFileURL(process.env.FIXCD_MEDIA_SUPPORT).href);
fs.writeFileSync(process.env.FIXCD_READY, 'ready');
const sleep = new Int32Array(new SharedArrayBuffer(4));
const result = ensureDistBuilt({
  serviceDir: process.env.FIXCD_SERVICE_DIR,
  lockWaitMs: 10_000,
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
