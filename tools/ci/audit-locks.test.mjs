// audit-locks.mjs 시험(docs/devops.md §4.4 '따로 잠근 작업 공간'·'조치 기한 판정'·pnpm 공급망 설정, §3.1 security-scan.yml·docs-check.yml 행,
// docs/security/asvs/delivery.md 15.1.1·15.2.1·16.5.3, ADR-0259 결정 10·12, docs/review/plans/FIX-dev-tool-vulns-2026-12-16.md 5절, BAS-010).
// 실행: node --test tools/ci/audit-locks.test.mjs (yaml 패키지는 뿌리 devDependencies라 설치한 뒤 돈다)
// 네트워크와 진짜 pnpm을 쓰지 않는다. `pnpm audit --json`의 답은 실제 출력 모양(advisories·metadata)의 고정 자료이고, 예외 만료 판정은 진짜 vuln-deadline.mjs가 한다.
// 이 시험이 정하는 모양: findLocks(root) → { workspaces: string[], notAudited: { path, reason }[], errors: 목록 }.
// --out 폴더 아래에는 폴더마다 vuln-deadline.mjs의 보고서(JSON)가 하나씩 있고, 보고서의 workspace 칸이 그 폴더다(파일 이름은 정하지 않는다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAllDocuments, parse as parseYaml } from 'yaml';
import { commit, git, repo, tempDir } from './git-fixture.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(here, '..', '..');
const SCRIPT = join(here, 'audit-locks.mjs');
const readRepo = (p) => readFileSync(join(REPO, p), 'utf8');
// 구현 전에도 시험마다 실패 까닭이 보이게 시험 안에서 불러온다
const tool = () => import('./audit-locks.mjs');

// ---------- 고정 자료 ----------
const HIGH = 'GHSA-aaaa-bbbb-cccc';
const CRITICAL = 'GHSA-dddd-eeee-ffff';
const MODERATE = 'GHSA-gggg-hhhh-jjjj';
const advisory = (o = {}) => ({
  id: 1100001,
  github_advisory_id: HIGH,
  module_name: 'left-pad',
  severity: 'high',
  title: '시험용 취약점',
  url: `https://github.com/advisories/${o.github_advisory_id ?? HIGH}`,
  vulnerable_versions: '<1.3.10',
  patched_versions: '>=1.3.10',
  cwe: ['CWE-79'],
  findings: [{ version: '1.3.9', paths: ['.>left-pad'] }],
  ...o,
});
function auditText(advisories = []) {
  const vulnerabilities = { info: 0, low: 0, moderate: 0, high: 0, critical: 0 };
  for (const a of advisories) vulnerabilities[a.severity] += a.findings.length;
  return JSON.stringify({
    actions: [],
    advisories: Object.fromEntries(advisories.map((a) => [String(a.id), a])),
    muted: [],
    metadata: { vulnerabilities, dependencies: 40, devDependencies: 10, optionalDependencies: 0, totalDependencies: 50 },
  });
}
const CLEAN = { stdout: auditText(), code: 0 };
const found = (...list) => ({ stdout: auditText(list), code: 1 });

const SETTINGS = 'minimumReleaseAge: 4320\ntrustPolicy: no-downgrade\n';
/** 따로 잠근 pnpm 작업 공간 하나의 파일들. o로 파일을 빼거나(null) 바꾼다 */
function workspace(dir, o = {}) {
  const all = { 'pnpm-lock.yaml': "lockfileVersion: '9.0'\n", 'package.json': '{"name":"x","private":true}\n', 'pnpm-workspace.yaml': SETTINGS, ...o };
  return Object.fromEntries(Object.entries(all).filter(([, text]) => text !== null).map(([name, text]) => [dir === '.' ? name : `${dir}/${name}`, text]));
}
/** 뿌리 잠금과 까닭 표의 data/uv.lock을 갖춘 임시 저장소 */
function fixture(files = {}) {
  const dir = repo('audit-locks-');
  commit(dir, { ...workspace('.'), 'data/uv.lock': 'version = 1\n', ...files });
  return dir;
}
const put = (dir, path, text = '{}\n') => {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
};
const posix = (p) => p.replaceAll('\\', '/');

/** --out 아래의 판정 보고서를 폴더 이름으로 묶는다. 보고서가 아닌 파일(감사 결과)은 건너뛴다 */
function reportsIn(out) {
  const by = {};
  if (!existsSync(out)) return by;
  for (const name of readdirSync(out, { recursive: true })) {
    if (!String(name).endsWith('.json')) continue;
    let j;
    try {
      j = JSON.parse(readFileSync(join(out, String(name)), 'utf8'));
    } catch {
      continue;
    }
    if (typeof j?.ok === 'boolean' && Array.isArray(j.findings)) (by[j.workspace] ??= []).push(j);
  }
  return by;
}

/**
 * main을 한 번 돌린다. answers: 폴더 → { stdout, code } 또는 던지는 함수. 적지 않은 폴더는 깨끗한 결과를 준다
 */
async function runMain(root, { answers = {}, exceptions = [], exceptionsFile, now = '2026-12-16T12:00:00+09:00', args = [], fetchImpl } = {}) {
  const { main } = await tool();
  const work = tempDir('audit-locks-run-');
  const file = exceptionsFile ?? join(work, 'exceptions.json');
  if (!exceptionsFile) writeFileSync(file, JSON.stringify({ exceptions }));
  // 아직 없는 폴더를 준다(CI의 $RUNNER_TEMP 아래도 처음에는 없다)
  const out = join(work, 'out', 'locks');
  const asked = [];
  const lines = [];
  const code = await main(['--root', root, '--exceptions', file, '--out', out, '--now', now, ...args], {
    env: {},
    log: (m) => lines.push(String(m)),
    auditImpl: (dir) => {
      const folder = posix(relative(root, dir)) || '.';
      asked.push(folder);
      const a = answers[folder] ?? CLEAN;
      return typeof a === 'function' ? a() : a;
    },
    fetchImpl: fetchImpl ?? (() => Promise.reject(new Error('이 시험은 레지스트리를 부르지 않는다'))),
  });
  return { code, text: lines.join('\n'), lines, asked, reports: reportsIn(out) };
}

// ---------- ① 찾기 ----------
test('BAS-010 LOCK ① git이 추적하는 pnpm 잠금 파일의 폴더를 빠짐없이 찾고 코드 파일·추적하지 않는 잠금은 넣지 않는다', async () => {
  const { findLocks } = await tool();
  const root = fixture({
    ...workspace('tools/a'),
    ...workspace('b/c'),
    'apps/web/fraud-lock.ts': 'export {};\n',
    'deploy/object-lock.int.test.mjs': 'export {};\n',
    'infra/stacks/demo/lock-policy.json': '{}\n',
    'infra/stacks/demo/.terraform.lock.hcl': '# 제공자 해시\n',
  });
  for (const [path, text] of Object.entries(workspace('untracked'))) put(root, path, text);
  put(root, 'untracked2/package-lock.json');
  const r = findLocks(root);
  assert.deepEqual([...r.workspaces].sort(), ['.', 'b/c', 'tools/a']);
  assert.deepEqual([...r.errors], []);
  // 보지 않는 것은 정본이 적은 두 종류뿐이고 저마다 까닭이 있다
  assert.deepEqual(r.notAudited.map((n) => n.path).sort(), ['data/uv.lock', 'infra/stacks/demo/.terraform.lock.hcl']);
  for (const n of r.notAudited) assert.ok(typeof n.reason === 'string' && n.reason.trim().length >= 5, `${n.path}의 까닭이 없다`);
});

// ---------- ② 모르는 잠금 파일 ----------
test('[ASVS v5.0.0-16.5.3] BAS-010 LOCK ② 볼 수 없는 잠금 파일이 하나라도 생기면 경로를 알리고 종료 1이다', async (t) => {
  const { findLocks } = await tool();
  const root = fixture(workspace('tools/a'));
  // 바탕은 통과한다: data/uv.lock은 까닭 표에 있다. 이 확인이 없으면 아래 종료 1이 다른 까닭일 수 있다
  const base = await runMain(root);
  assert.equal(base.code, 0, base.text);

  const unknown = [
    'x/package-lock.json',
    'tools/a/package-lock.json', // pnpm 잠금이 이미 있는 폴더
    'x/npm-shrinkwrap.json',
    'x/yarn.lock',
    'x/bun.lock',
    'x/bun.lockb',
    'x/gradle.lockfile',
    'x/packages.lock.json',
    'x/conda-lock.yml',
    'x/some-lock.toml',
    'other/uv.lock', // 까닭 표는 정확한 경로만 받는다
    'data/poetry.lock',
    'go.sum',
    'x/go.sum',
    'tools/x/.terraform.lock.hcl', // Terraform 예외는 infra/ 아래뿐이다
    'infra/x/package-lock.json',
    '도구/yarn.lock', // git은 한글 경로를 따옴표로 감싸 낸다(core.quotePath)
  ];
  for (const path of unknown) {
    await t.test(path, async () => {
      put(root, path);
      git(root, 'add', '--', path);
      try {
        assert.equal(findLocks(root).errors.length, 1, '오류는 그 파일 하나다');
        const r = await runMain(root);
        assert.equal(r.code, 1, r.text);
        assert.ok(r.text.includes(path), `출력에 ${path}가 없다:\n${r.text}`);
      } finally {
        git(root, 'rm', '-q', '--cached', '--', path);
        rmSync(join(root, path));
      }
    });
  }
  await t.test('까닭 표의 data/uv.lock이 저장소에 없으면 표가 낡았다고 막는다', async () => {
    git(root, 'rm', '-q', '--cached', '--', 'data/uv.lock');
    const r = await runMain(root);
    assert.equal(r.code, 1, r.text);
    assert.match(r.text, /data\/uv\.lock/);
  });
});

// ---------- ③ 설정 없는 작업 공간 ----------
test('BAS-010 LOCK ③ pnpm 잠금 옆에 package.json이나 pnpm-workspace.yaml이 git에 없으면 종료 1이다', async (t) => {
  for (const missing of ['pnpm-workspace.yaml', 'package.json']) {
    await t.test(missing, async () => {
      const root = fixture({ ...workspace('tools/ok'), ...workspace('tools/bare', { [missing]: null }) });
      const bare = await runMain(root);
      assert.equal(bare.code, 1, bare.text);
      assert.match(bare.text, /tools\/bare/);
      assert.ok(bare.text.includes(missing), bare.text);
      assert.doesNotMatch(bare.text, /^막음.*tools\/ok/m, '멀쩡한 폴더는 막지 않는다');
      // 디스크에만 있고 git에 없으면 CI에는 없는 파일이다
      put(root, `tools/bare/${missing}`, workspace('.')[missing]);
      const untracked = await runMain(root);
      assert.equal(untracked.code, 1, untracked.text);
      // 추적하면 통과한다
      git(root, 'add', '-A');
      const ok = await runMain(root);
      assert.equal(ok.code, 0, ok.text);
    });
  }
});

// ---------- ④ 한 폴더의 높음이 전체를 막음 ----------
test('[ASVS v5.0.0-15.2.1] BAS-010 LOCK ④ 한 폴더만 막혀도 전체가 종료 1이고 나머지 폴더도 끝까지 본다', async (t) => {
  const root = fixture({ ...workspace('a/first'), ...workspace('m/mid'), ...workspace('z/last') });
  const folders = ['a/first', 'm/mid', 'z/last'];
  // 막힌 폴더가 처음·가운데·마지막 어디여도 같다(마지막 결과나 첫 결과만 돌려주는 구현을 잡는다)
  for (const bad of folders) {
    await t.test(`높음이 ${bad}에만 있다`, async () => {
      const r = await runMain(root, { answers: { [bad]: found(advisory()) } });
      assert.equal(r.code, 1, r.text);
      assert.ok(r.lines.some((l) => l.includes(bad) && l.includes(HIGH)), `막은 줄에 폴더와 GHSA가 함께 있어야 한다:\n${r.text}`);
      for (const other of folders.filter((f) => f !== bad)) assert.ok(!r.lines.some((l) => l.includes(other) && l.includes(HIGH)), `${other}를 탓한다:\n${r.text}`);
      // 뿌리는 지금 단계가 보므로 여기서 다시 부르지 않는다
      assert.deepEqual([...r.asked].sort(), folders);
      assert.deepEqual(Object.keys(r.reports).sort(), folders);
      for (const f of folders) assert.deepEqual(r.reports[f].map((x) => x.ok), [f !== bad], f);
    });
  }
  await t.test('치명도 막는다', async () => {
    const r = await runMain(root, { answers: { 'm/mid': found(advisory({ severity: 'critical', github_advisory_id: CRITICAL })) } });
    assert.equal(r.code, 1, r.text);
    assert.ok(r.lines.some((l) => l.includes('m/mid') && l.includes(CRITICAL)), r.text);
  });
  await t.test('pnpm 종료 코드는 판정에 쓰지 않는다: 높음이면 0이어도 막고, 중간뿐이면 1이어도 알림만 남긴다', async () => {
    const zero = await runMain(root, { answers: { 'm/mid': { ...found(advisory()), code: 0 } } });
    assert.equal(zero.code, 1, zero.text);
    const soft = await runMain(root, { answers: { 'm/mid': found(advisory({ severity: 'moderate', github_advisory_id: MODERATE })) } });
    assert.equal(soft.code, 0, soft.text);
    assert.ok(soft.lines.some((l) => l.includes('m/mid') && l.includes(MODERATE)), `중간 알림이 없다:\n${soft.text}`);
  });
  await t.test('이름이 비슷한 폴더끼리 결과 파일을 덮어쓰지 않는다', async () => {
    const twin = fixture({ ...workspace('a-b/c'), ...workspace('a/b-c'), ...workspace('a/b/c') });
    const all = ['a-b/c', 'a/b-c', 'a/b/c'];
    for (const bad of all) {
      const r = await runMain(twin, { answers: { [bad]: found(advisory()) } });
      assert.equal(r.code, 1, `${bad}: ${r.text}`);
      assert.deepEqual(Object.keys(r.reports).sort(), [...all].sort());
      for (const f of all) assert.deepEqual(r.reports[f].map((x) => x.ok), [f !== bad], f);
    }
  });
  await t.test('--registry를 판정에 넘겨 수정본 공개일과 기한을 보고서에 적는다', async () => {
    const asked = [];
    const r = await runMain(root, {
      answers: { 'z/last': found(advisory()) },
      args: ['--registry', 'https://registry.example.invalid'],
      fetchImpl: async (url) => {
        asked.push(String(url));
        return new Response(JSON.stringify({ time: { '1.3.10': '2026-12-01T03:00:00.000Z' } }));
      },
    });
    assert.equal(r.code, 1, r.text);
    assert.deepEqual(asked, ['https://registry.example.invalid/left-pad']);
    // 높음은 수정본 공개일부터 30일이다(§4.4 취약점 조치 기한)
    assert.deepEqual(r.reports['z/last'].map((x) => [x.findings[0].fixPublishedOn, x.findings[0].deadline]), [['2026-12-01', '2026-12-31']]);
  });
});

// ---------- ⑤ 예외 파일 하나 ----------
test('[ASVS v5.0.0-15.1.1] BAS-010 LOCK ⑤ 공용 예외 한 줄이 하위 폴더에도 같은 판·GHSA에만, 만료일까지만 적용된다', async () => {
  // 저장소의 진짜 예외 파일에 없는 ID라, --exceptions를 판정에 넘기지 않으면 실패한다
  const TAR = 'GHSA-0000-0000-0001';
  const root = fixture({ ...workspace('bench'), ...workspace('clean') });
  const exceptions = [{ package: 'tar@7.5.24', advisory: TAR, reason: '설치 때만 쓴다(영향 분석), 해시를 대조한다(완화)', issue: 81, createdOn: '2026-12-05', expiresOn: '2026-12-28' }];
  const tar = (version, id = TAR) => ({ bench: found(advisory({ github_advisory_id: id, module_name: 'tar', patched_versions: '>=8.0.0', findings: [{ version, paths: ['.>tar'] }] })) });
  const at = (now, answers) => runMain(root, { answers, exceptions, now });

  const valid = await at('2026-12-28T23:59:59+09:00', tar('7.5.24'));
  assert.equal(valid.code, 0, valid.text);
  assert.deepEqual(valid.reports.bench.map((x) => x.excepted.map((f) => f.package)), [['tar@7.5.24']]);
  // 예외를 쓰지 않는 폴더마다 '쓰이지 않는 예외'를 되풀이하지 않는다(뿌리 판정이 낸다)
  assert.doesNotMatch(valid.text, /쓰이지 않는 예외/);

  const oldVersion = await at('2026-12-16T12:00:00+09:00', tar('7.5.22'));
  assert.equal(oldVersion.code, 1, oldVersion.text);
  assert.match(oldVersion.text, /tar@7\.5\.22/);
  const otherId = await at('2026-12-16T12:00:00+09:00', tar('7.5.24', HIGH));
  assert.equal(otherId.code, 1, otherId.text);
  const expired = await at('2026-12-29T00:00:00+09:00', tar('7.5.24'));
  assert.equal(expired.code, 1, expired.text);
  assert.match(expired.text, /bench/);
});

// ---------- ⑥ 닫힘 실패 ----------
test('[ASVS v5.0.0-16.5.3] BAS-010 LOCK ⑥ 감사 결과를 얻지 못한 폴더가 하나라도 있으면 종료 1이고 나머지도 본다', async (t) => {
  const root = fixture({ ...workspace('a/first'), ...workspace('z/last') });
  const broken = {
    '빈 글': { stdout: '', code: 0 },
    '공백뿐': { stdout: '\n', code: 1 },
    'JSON이 아님': { stdout: ' ERR_PNPM_AUDIT_BAD_RESPONSE  The audit endpoint responded with 500\n', code: 1 },
    '잘린 JSON': { stdout: auditText([advisory()]).slice(0, 80), code: 0 },
    '빈 객체': { stdout: '{}', code: 0 },
    '오류 객체': { stdout: JSON.stringify({ error: { code: 'ERR_PNPM_INVALID_WORKSPACE_CONFIGURATION', message: 'packages field missing or empty' } }), code: 1 },
    'stdout이 없음': { code: 1 },
    던짐: () => {
      throw new Error('spawn pnpm ENOENT');
    },
  };
  for (const [what, answer] of Object.entries(broken)) {
    for (const [bad, good] of [['a/first', 'z/last'], ['z/last', 'a/first']]) {
      await t.test(`${what}(${bad})`, async () => {
        const r = await runMain(root, { answers: { [bad]: answer } });
        assert.equal(r.code, 1, r.text);
        assert.ok(r.text.includes(bad), `출력에 ${bad}가 없다:\n${r.text}`);
        assert.deepEqual([...r.asked].sort(), ['a/first', 'z/last']);
        assert.deepEqual(r.reports[good]?.map((x) => x.ok), [true], '멀쩡한 폴더도 끝까지 본다');
        assert.equal((r.reports[bad] ?? []).some((x) => x.ok), false, '읽지 못한 폴더를 통과로 적지 않는다');
      });
    }
  }
  await t.test('하위 작업 공간의 pnpm 무시 설정(ADR-0259 결정 12)', async () => {
    const ignoring = fixture({ ...workspace('a/first', { 'pnpm-workspace.yaml': `${SETTINGS}auditConfig:\n  ignoreGhsas:\n    - ${HIGH}\n` }), ...workspace('z/last') });
    const r = await runMain(ignoring);
    assert.equal(r.code, 1, r.text);
    assert.ok(r.lines.some((l) => l.includes('a/first') && l.includes('ignoreGhsas')), r.text);
  });
  await t.test('예외 파일이 없음', async () => {
    const r = await runMain(root, { exceptionsFile: join(root, 'no-such-exceptions.json') });
    assert.equal(r.code, 1, r.text);
  });
  await t.test('git 저장소가 아니거나 모르는 칸', async () => {
    const plain = tempDir('audit-locks-plain-');
    for (const [path, text] of Object.entries({ ...workspace('tools/a'), 'data/uv.lock': '' })) put(plain, path, text);
    assert.equal((await runMain(plain)).code, 1);
    assert.equal((await runMain(root, { args: ['--no-such-option', 'x'] })).code, 1);
  });
});

test('[ASVS v5.0.0-16.5.3] BAS-010 LOCK ⑥ 명령줄로 바로 돌려도 폴더마다 그 폴더에서 pnpm audit --json을 부르고 결과대로 끝난다', () => {
  assert.ok(existsSync(SCRIPT), 'tools/ci/audit-locks.mjs가 없다');
  const root = fixture({ ...workspace('a/first'), ...workspace('z/last') });
  // 진짜 pnpm 대신 PATH 맨 앞에 같은 이름의 대역을 둔다: 불린 폴더의 fake-audit.json을 그대로 내고 받은 인자를 적는다
  const bin = tempDir('audit-locks-bin-');
  const fake = join(bin, 'fake-pnpm.mjs');
  writeFileSync(fake, "import { existsSync, readFileSync, writeFileSync } from 'node:fs';\nwriteFileSync('fake-args.json', JSON.stringify(process.argv.slice(2)));\nif (existsSync('fake-audit.json')) process.stdout.write(readFileSync('fake-audit.json', 'utf8'));\nprocess.exitCode = 1;\n");
  const win = process.platform === 'win32';
  if (win) writeFileSync(join(bin, 'corepack.cmd'), `@"${process.execPath}" "${fake}" %*\r\n`);
  else {
    writeFileSync(join(bin, 'pnpm'), `#!/bin/sh\nexec "${process.execPath}" "${fake}" "$@"\n`);
    chmodSync(join(bin, 'pnpm'), 0o755);
  }
  const work = tempDir('audit-locks-cli-');
  const exceptions = join(work, 'exceptions.json');
  writeFileSync(exceptions, '{"exceptions":[]}');
  // Windows의 환경 변수 이름은 대소문자를 가리지 않아 Path와 PATH가 함께 있으면 어느 쪽이 쓰일지 모른다
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(path|github_.*)$/i.test(k)));
  env.PATH = `${bin}${delimiter}${process.env.PATH}`;
  const cli = () => {
    const r = spawnSync(process.execPath, [SCRIPT, '--root', root, '--exceptions', exceptions, '--out', join(work, 'out')], { env, encoding: 'utf8' });
    return { code: r.status, text: `${r.stdout}${r.stderr}` };
  };

  for (const f of ['a/first', 'z/last']) put(root, `${f}/fake-audit.json`, auditText());
  const clean = cli();
  assert.equal(clean.code, 0, clean.text);
  for (const f of ['a/first', 'z/last']) assert.deepEqual(JSON.parse(readFileSync(join(root, f, 'fake-args.json'), 'utf8')).slice(win ? 1 : 0), ['audit', '--json'], f);
  assert.equal(existsSync(join(root, 'fake-args.json')), false, '뿌리는 부르지 않는다');

  put(root, 'a/first/fake-audit.json', auditText([advisory()]));
  const high = cli();
  assert.equal(high.code, 1, high.text);
  assert.match(high.text, /a\/first/);
  assert.match(high.text, new RegExp(HIGH));

  put(root, 'a/first/fake-audit.json', auditText());
  rmSync(join(root, 'z/last/fake-audit.json'));
  const empty = cli();
  assert.equal(empty.code, 1, empty.text);
  assert.match(empty.text, /z\/last/);
});

// ---------- ⑧ 진짜 저장소 ----------
// 계획 2절의 여섯 폴더
const SEPARATE = ['loadtest/poc/bench', 'tools/doc-check/mermaid', 'tools/poc/login-compare', 'tools/spec-check', 'tools/storybook', 'tools/web-checks'];

test('BAS-010 LOCK ⑧ ㉮ 저장소의 잠금 파일에 오류가 없고 따로 잠근 작업 공간 여섯과 뿌리를 모두 찾는다', async () => {
  const { findLocks } = await tool();
  const r = findLocks(REPO);
  assert.deepEqual([...r.errors], []);
  for (const f of ['.', ...SEPARATE]) assert.ok(r.workspaces.includes(f), `${f}가 없다: ${r.workspaces.join(', ')}`);
  assert.ok(r.notAudited.some((n) => n.path === 'data/uv.lock'));
});

test('BAS-010 LOCK ⑧ ㉯ 추적하는 npm 잠금이 없고 작업 공간마다 공급망 설정과 pnpm 판이 뿌리와 같다', async (t) => {
  const tracked = git(REPO, '-c', 'core.quotePath=false', 'ls-files').split('\n');
  await t.test('npm 잠금 없음', () => assert.deepEqual(tracked.filter((p) => /(^|\/)(package-lock|npm-shrinkwrap)\.json$/.test(p)), []));
  const rootManager = JSON.parse(readRepo('package.json')).packageManager;
  assert.match(rootManager, /^pnpm@\d+\.\d+\.\d+/);
  const folders = new Set(['.', ...SEPARATE, ...tracked.filter((p) => p.endsWith('/pnpm-lock.yaml')).map((p) => dirname(p))]);
  for (const f of folders) {
    await t.test(f === '.' ? '뿌리' : f, () => {
      const at = (name) => (f === '.' ? name : `${f}/${name}`);
      for (const name of ['pnpm-lock.yaml', 'pnpm-workspace.yaml', 'package.json']) assert.ok(tracked.includes(at(name)), `${at(name)}이 git에 없다`);
      const settings = parseYaml(readRepo(at('pnpm-workspace.yaml')));
      // §4.4 'pnpm 공급망 설정'의 다섯 값. 기본값과 같아도 적어 둔다
      assert.equal(settings.minimumReleaseAge, 4320);
      assert.equal(settings.trustPolicy, 'no-downgrade');
      assert.equal(settings.blockExoticSubdeps, true, 'blockExoticSubdeps');
      assert.equal(settings.strictDepBuilds, true, 'strictDepBuilds');
      assert.equal(settings.trustLockfile, false, 'trustLockfile');
      // 위 값을 그대로 두고 검사만 끄는 칸. §4.4가 허용한 예외가 없다(trustPolicy의 예외는 check-trust-exceptions.mjs가 본다)
      for (const key of ['minimumReleaseAgeExclude', 'dangerouslyAllowAllBuilds']) assert.equal(key in settings, false, `${key}를 두지 않는다`);
      assert.equal(JSON.parse(readRepo(at('package.json'))).packageManager, rootManager);
    });
  }
});

// ---------- ⑨ 고친 판 ----------
const nums = (v) => {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(v);
  assert.ok(m, `정확한 정식 판이 아니다: ${v}`);
  return m.slice(1).map(Number);
};
const atLeast = (v, min) => {
  const [a, b] = [nums(v), nums(min)];
  const i = a.findIndex((n, k) => n !== b[k]);
  return i === -1 || a[i] > b[i];
};
/** 잠금 파일에서 그 이름으로 잠긴 판. 앞 문서는 pnpm 자신의 잠금이라 마지막 문서를 본다 */
function lockedVersions(folder, name) {
  const doc = parseAllDocuments(readRepo(`${folder}/pnpm-lock.yaml`)).at(-1).toJS();
  return Object.keys(doc.packages).filter((k) => k.startsWith(`${name}@`)).map((k) => k.slice(name.length + 1));
}
/** overrides 열쇠(`ws`, `ws@^8`, `부모>zod`)가 가리키는 패키지 이름 */
const overrideTarget = (key) => key.split('>').at(-1).replace(/(?<=.)@.*$/, '');

// 수정 판은 각 GHSA에서 온다(계획 2·5절). major를 주면 그 주 판만 견주고, 그 주 판이 잠금에 있어야 한다
const FIXED = [
  { folder: 'tools/spec-check', name: 'cross-spawn', min: '7.1.1' },
  { folder: 'tools/spec-check', name: 'tar', min: '8.0.2' },
  { folder: 'loadtest/poc/bench', name: 'tar', exact: '7.5.24' },
  { folder: 'tools/storybook', name: 'ws', min: '8.23.0' },
  { folder: 'tools/web-checks', name: 'ws', major: 7, min: '7.5.14' },
  { folder: 'tools/web-checks', name: 'ws', major: 8, min: '8.23.0' },
  { folder: 'tools/web-checks', name: 'zod', min: '4.6.6' },
  { folder: 'tools/doc-check/mermaid', name: 'dompurify', min: '3.5.0' },
  { folder: 'tools/doc-check/mermaid', name: 'es-toolkit', min: '1.53.1' },
  { folder: 'tools/doc-check/mermaid', name: 'parse5', min: '8.1.1' },
  { folder: '.', name: 'es-toolkit', min: '1.53.1' },
];
test('[ASVS v5.0.0-15.2.1] BAS-010 LOCK ⑨ 잠금 파일의 취약한 전이 의존성이 모두 수정 판이고 overrides는 정확한 판이다', async (t) => {
  for (const { folder, name, min, exact, major } of FIXED) {
    await t.test(`${folder} ${name}${major ? ` ${major}.x` : ''} ${exact ?? `>= ${min}`}`, () => {
      const all = lockedVersions(folder, name);
      const versions = major ? all.filter((v) => nums(v)[0] === major) : all;
      assert.ok(versions.length > 0, `${name}을 잠금 파일에서 찾지 못했다(${all.join(', ')})`);
      if (exact) assert.deepEqual(versions, [exact]);
      else for (const v of versions) assert.ok(atLeast(v, min), `${name}@${v}는 수정 판 ${min}보다 낮다`);
      // 다른 주 판이 끼어들어 검사를 빠져나가지 못하게 한다
      if (major) assert.deepEqual(all.filter((v) => ![7, 8].includes(nums(v)[0])), []);
      const overrides = Object.entries(parseYaml(readRepo(`${folder}/pnpm-workspace.yaml`)).overrides ?? {}).filter(([k]) => overrideTarget(k) === name);
      assert.ok(overrides.length > 0, `${name}의 overrides가 없다`);
      for (const [key, value] of overrides) {
        assert.match(String(value), /^\d+\.\d+\.\d+$/, `${key}는 정확한 판이어야 한다`);
        assert.ok(all.includes(value), `${key}: ${value}가 잠금 파일에 없다(다시 잠그지 않았다): ${all.join(', ')}`);
      }
    });
  }
});

// ---------- ⑫ 직접 의존의 고친 판 ----------
// Vite 개발 서버의 원격 코드 실행(GHSA-p4f5-76q4-ffq7, 치명)의 수정 판. 직접 의존이라 ⑨와 달리 overrides 없이 선언 범위를 본다
// (docs/review/plans/FIX-vite-8.3-2026-12-17.md)
const VITE_MIN = '8.3.7';
const VITE_LOCKS = ['.', 'tools/storybook'];
const VITE_DECLARED = ['apps/forensics', 'apps/scanner', 'apps/web/queue-room', 'packages/seatmap', 'tools/storybook'].map((f) => `${f}/package.json`);
const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'];
/** 범위가 받는 가장 낮은 판. 가장 낮은 판이 글자 그대로 보이는 꼴(정확한 판, ^, ~, >=)만 받는다 */
const lowestOf = (range) => {
  const m = /^(?:\^|~|>=)?(\d+\.\d+\.\d+)$/.exec(range);
  assert.ok(m, `가장 낮은 판을 알 수 없는 범위다: ${range}`);
  return m[1];
};
test(`[ASVS v5.0.0-15.2.1] BAS-010 LOCK ⑫ 잠긴 Vite가 모두 수정 판 ${VITE_MIN} 이상이고 vite를 선언한 package.json이 더 낮은 판을 받지 않는다`, async (t) => {
  for (const folder of VITE_LOCKS) {
    await t.test(`잠금 ${folder === '.' ? '뿌리' : folder}`, () => {
      const versions = lockedVersions(folder, 'vite');
      assert.ok(versions.length > 0, 'vite를 잠금 파일에서 찾지 못했다');
      for (const v of versions) assert.ok(atLeast(v, VITE_MIN), `vite@${v}는 수정 판 ${VITE_MIN}보다 낮다`);
    });
  }
  // 새 앱이 vite를 선언해도 잡히게 목록은 git에서 찾는다
  const declared = git(REPO, '-c', 'core.quotePath=false', 'ls-files', '--', 'package.json', '**/package.json')
    .split('\n')
    .map((path) => {
      const manifest = JSON.parse(readRepo(path));
      return { path, ranges: DEPENDENCY_FIELDS.flatMap((field) => manifest[field]?.vite ?? []) };
    })
    .filter(({ ranges }) => ranges.length > 0);
  await t.test('선언한 곳을 모두 찾는다', () => {
    const paths = declared.map(({ path }) => path);
    assert.deepEqual(VITE_DECLARED.filter((p) => !paths.includes(p)), [], `찾은 곳: ${paths.join(', ')}`);
  });
  for (const { path, ranges } of declared) {
    await t.test(`선언 ${path}`, () => {
      for (const range of ranges) assert.ok(atLeast(lowestOf(range), VITE_MIN), `vite ${range}는 수정 판 ${VITE_MIN}보다 낮은 판을 받는다`);
    });
  }
});

// ---------- ⑩·⑪ 워크플로 ----------
test('BAS-010 LOCK ⑩ dependencies 잡이 뿌리 판정 뒤에 audit-locks를 늘 돌리고 실패를 삼키지 않으며 보고서를 남긴다', () => {
  const job = parseYaml(readRepo('.github/workflows/security-scan.yml')).jobs.dependencies;
  const steps = job.steps;
  const calls = steps.filter((s) => /node tools\/ci\/audit-locks\.mjs/.test(s.run ?? ''));
  assert.equal(calls.length, 1, 'audit-locks.mjs를 부르는 단계는 하나다');
  const [step] = calls;
  assert.equal(String(step.if).replace(/^\$\{\{\s*|\s*\}\}$/g, ''), '!cancelled()');
  for (const s of [job, step]) assert.ok(!('continue-on-error' in s), 'continue-on-error를 두지 않는다');
  assert.equal(job.if, undefined, '잡은 늘 돈다');
  // 명령 하나뿐이라 종료 코드를 덮을 자리가 없다
  const command = step.run.replace(/\\\r?\n\s*/g, ' ').trim();
  assert.doesNotMatch(command, /\n|;|\||&/, `명령은 하나여야 한다: ${command}`);
  assert.match(command, /--exceptions tools\/ci\/vuln-exceptions\.json(\s|$)/);
  assert.match(command, /--registry https:\/\/registry\.npmjs\.org(\s|$)/);
  assert.doesNotMatch(command, /--now|--root/, '시각과 뿌리를 바꾸지 않는다');
  const out = /--out "?\$RUNNER_TEMP\/([\w./-]+)"?/.exec(command)?.[1];
  assert.ok(out, `--out이 $RUNNER_TEMP 아래가 아니다: ${command}`);
  // 뿌리 판정은 그대로다
  const root = steps.findIndex((s) => /node tools\/ci\/vuln-deadline\.mjs --audit "\$RUNNER_TEMP\/audit\.json"/.test(s.run ?? ''));
  assert.ok(root >= 0, '뿌리 판정 단계가 없다');
  assert.ok(steps.some((s) => /pnpm audit --json > "\$RUNNER_TEMP\/audit\.json"/.test(s.run ?? '')));
  const at = steps.indexOf(step);
  assert.ok(at > root, '뿌리 판정 뒤에 돈다');
  // 판정이 막혀도 남는 산출물: 뿌리 보고서와 폴더별 보고서
  const uploads = steps.filter((s, i) => i > at && String(s.uses ?? '').startsWith('actions/upload-artifact@') && /!cancelled\(\)/.test(String(s.if)));
  const paths = uploads.flatMap((s) => String(s.with.path).split(/\r?\n/)).map((p) => p.replace(/\$\{\{\s*runner\.temp\s*\}\}\//, '').trim());
  assert.ok(paths.includes('vuln-report.json'), paths.join(', '));
  assert.ok(paths.some((p) => p === out || p.startsWith(`${out.replace(/\/$/, '')}/`)), `${out} 아래의 보고서를 올리지 않는다: ${paths.join(', ')}`);
});

test('BAS-010 LOCK ⑪ docs-check가 그림 검사 의존성을 pnpm 잠금대로 받고 npm ci를 쓰지 않는다', async (t) => {
  await t.test('docs-check.yml', () => {
    const text = readRepo('.github/workflows/docs-check.yml');
    const runs = parseYaml(text).jobs.docs.steps.map((s) => s.run ?? '');
    const install = runs.findIndex((r) => /^\s*pnpm install --frozen-lockfile --ignore-scripts --dir tools\/doc-check\/mermaid\s*$/m.test(r));
    const check = runs.findIndex((r) => r.includes('tools/doc-check/check_all.py'));
    assert.ok(install >= 0, 'pnpm 설치 단계가 없다');
    assert.ok(check > install, '설치가 문서 점검보다 먼저다');
    const pm = runs.findIndex((r) => /npm install --global "\$pm"/.test(r));
    assert.ok(pm >= 0 && pm <= install, 'packageManager 판의 pnpm을 먼저 받는다');
    assert.doesNotMatch(text, /\bnpm ci\b/);
  });
  // 안내 글도 새 명령을 알린다
  for (const path of ['tools/doc-check/check_all.py', 'tools/doc-check/README.md']) {
    await t.test(path, () => {
      const text = readRepo(path);
      assert.doesNotMatch(text, /\bnpm ci\b/);
      assert.match(text, /pnpm install --frozen-lockfile --ignore-scripts/);
    });
  }
});
