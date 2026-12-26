// vuln-deadline.mjs 시험(docs/devops.md §4.4 '취약점 조치 기한'·'조치 기한 판정'·'라이선스', docs/security/asvs/delivery.md 15.1.1·16.5.3,
// ADR-0259 결정 10, BUILD_ORDER BAS-010 ①). 실행: node --test "tools/ci/*.test.mjs"
// 이 PC에서는 pnpm이 막혀 있어 pnpm audit --json·pnpm licenses list --json 출력 모양의 고정 자료로 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { tempDir } from './git-fixture.mjs';
import { POLICY, addDays, evaluate, fixVersionOf, judgeLicenses, licenseAllowed, parseAudit, parseExceptions, parseLicenses } from './vuln-deadline.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const script = join(here, 'vuln-deadline.mjs');
const REPO = resolve(here, '..', '..');
const YAML = await import('yaml').catch(() => null);

const GHSA = 'GHSA-aaaa-bbbb-cccc';
function advisory(o = {}) {
  return {
    id: 1100001,
    github_advisory_id: GHSA,
    module_name: 'left-pad',
    severity: 'high',
    title: '시험용 취약점',
    url: `https://github.com/advisories/${o.github_advisory_id ?? GHSA}`,
    vulnerable_versions: '<1.3.10',
    patched_versions: '>=1.3.10',
    cwe: ['CWE-79'],
    findings: [{ version: '1.3.9', paths: ['apps__web>left-pad'] }],
    ...o,
  };
}
function auditText(advisories, counts) {
  let c = counts;
  if (!c) {
    c = { info: 0, low: 0, moderate: 0, high: 0, critical: 0 };
    for (const a of advisories) c[a.severity] += a.findings.length;
  }
  return JSON.stringify({
    actions: [],
    advisories: Object.fromEntries(advisories.map((a) => [String(a.id), a])),
    muted: [],
    metadata: { vulnerabilities: c, dependencies: 40, devDependencies: 10, optionalDependencies: 0, totalDependencies: 50 },
  });
}
const exceptionsText = (list) => JSON.stringify({ exceptions: list });
const exception = (o = {}) => ({ package: 'left-pad@1.3.9', advisory: GHSA, reason: '쓰는 함수가 없다(영향 분석), 입력 길이를 막는다(완화)', issue: 412, createdOn: '2026-11-10', expiresOn: '2026-12-10', ...o });
const kst = (s) => new Date(`${s}+09:00`);
// 수정본 공개일: 한국 시각 2026-10-01 12:00(UTC 03:00)
const FIX = { 'left-pad@1.3.10': '2026-10-01T03:00:00.000Z' };

function judge({ advisories = [advisory()], exceptions = [], now, policy, fixDates = FIX } = {}) {
  const findings = parseAudit(auditText(advisories));
  const today = now ?? kst('2026-11-10T09:00:00');
  return evaluate({ findings, exceptions: parseExceptions(exceptionsText(exceptions), { now: today, policy }), now: today, fixDates, policy });
}

test('[ASVS v5.0.0-15.1.1] 등급별 기한과 예외 만료를 센다(높음 30일 경계 양쪽, 만료일 당일·다음 날)', () => {
  assert.deepEqual(POLICY.days, { critical: 7, high: 30, moderate: 90 });
  assert.equal(POLICY.exceptionMaxDays, 30);
  const one = (sev, now) => judge({ advisories: [advisory({ severity: sev })], now }).findings[0];
  // 기한은 수정본 공개일(한국 날짜 10-01)부터: 치명 7일, 높음 30일, 중간 90일, 낮음은 분기 정기 갱신(날짜 기한 없음)
  assert.equal(one('critical').deadline, '2026-10-08');
  assert.equal(one('high').deadline, '2026-10-31');
  assert.equal(one('moderate').deadline, '2026-12-30');
  assert.equal(one('low').deadline, null);
  assert.equal(one('low').schedule, 'quarterly');
  // 높음 30일 경계: 10-31 끝까지는 기한 안, 11-01부터 넘김
  assert.equal(one('high', kst('2026-10-31T23:59:59')).overdue, false);
  assert.equal(one('high', kst('2026-10-31T23:59:59')).daysLeft, 0);
  assert.equal(one('high', kst('2026-11-01T00:00:00')).overdue, true);
  assert.equal(one('high', kst('2026-11-01T00:00:00')).daysLeft, -1);
  // 수정본 공개 시각은 한국 날짜로 센다(UTC 09-30 20:00 = 한국 10-01 05:00)
  assert.equal(judge({ fixDates: { 'left-pad@1.3.10': '2026-09-30T20:00:00Z' } }).findings[0].fixPublishedOn, '2026-10-01');

  // 예외 만료: 만료일 당일 끝까지 유효하고 다음 날부터 만료다. 유효한 예외가 없는 높음은 막는다
  const onDay = judge({ exceptions: [exception()], now: kst('2026-12-10T23:59:59') });
  assert.equal(onDay.ok, true);
  assert.equal(onDay.findings[0].exceptionState, 'valid');
  assert.equal(onDay.excepted.length, 1);
  const nextDay = judge({ exceptions: [exception()], now: kst('2026-12-11T00:00:00') });
  assert.equal(nextDay.ok, false);
  assert.equal(nextDay.findings[0].exceptionState, 'expired');
  assert.equal(nextDay.blocking.length, 1);
  assert.equal(nextDay.expiredExceptions.length, 1);
  // 만료일은 만든 날부터 30일을 넘지 못한다(31일째는 형식 오류)
  assert.doesNotThrow(() => parseExceptions(exceptionsText([exception({ expiresOn: '2026-12-10' })]), { now: kst('2026-11-10T09:00:00') }));
  assert.throws(() => parseExceptions(exceptionsText([exception({ expiresOn: '2026-12-11' })]), { now: kst('2026-11-10T09:00:00') }), /30일/);
});

test('[ASVS v5.0.0-15.1.1] 기한·예외 최대 일수는 설정으로 바꿀 수 있다(코드 상수와 다른 값)', () => {
  const policy = { ...POLICY, days: { critical: 3, high: 12, moderate: 45 }, exceptionMaxDays: 9 };
  const f = (now) => judge({ policy, now }).findings[0];
  assert.equal(f().deadline, '2026-10-13');
  assert.equal(f(kst('2026-10-13T12:00:00')).overdue, false);
  assert.equal(f(kst('2026-10-14T00:00:00')).overdue, true);
  const now = kst('2026-11-10T09:00:00');
  assert.doesNotThrow(() => parseExceptions(exceptionsText([exception({ expiresOn: '2026-11-19' })]), { now, policy }));
  assert.throws(() => parseExceptions(exceptionsText([exception({ expiresOn: '2026-11-20' })]), { now, policy }), /9일/);
});

test('[ASVS v5.0.0-15.1.1] PR 게이트는 유효한 예외가 없는 치명·높음만 막고 중간 이하는 알림만 남긴다', () => {
  assert.equal(judge({ advisories: [advisory({ severity: 'critical' })] }).ok, false);
  assert.equal(judge({ advisories: [advisory({ severity: 'high' })] }).ok, false);
  const soft = judge({ advisories: [advisory({ severity: 'moderate' }), advisory({ id: 2, github_advisory_id: 'GHSA-dddd-eeee-ffff', severity: 'low' }), advisory({ id: 3, github_advisory_id: 'GHSA-gggg-hhhh-jjjj', severity: 'info' })] });
  assert.equal(soft.ok, true);
  assert.equal(soft.notices.length, 3);
  assert.equal(soft.blocking.length, 0);
  // 예외는 패키지 이름·판·취약점 ID가 모두 맞을 때만 쓴다. 다른 판(1.3.8)의 예외는 쓰지 않고 쓰이지 않은 예외로 알린다
  const other = judge({ exceptions: [exception({ package: 'left-pad@1.3.8' })] });
  assert.equal(other.ok, false);
  assert.equal(other.unusedExceptions.length, 1);
  assert.equal(judge({ exceptions: [exception({ advisory: 'GHSA-zzzz-zzzz-zzzz' })] }).ok, false);
  // 같은 취약점이 판 둘에 있으면 판마다 따로 센다
  const two = judge({ advisories: [advisory({ findings: [{ version: '1.3.9', paths: ['a>left-pad'] }, { version: '1.2.0', paths: ['b>left-pad'] }] })], exceptions: [exception()] });
  assert.equal(two.ok, false);
  assert.deepEqual(two.blocking.map((f) => f.package), ['left-pad@1.2.0']);
  // 수정본이 없으면(patched_versions null) 기한을 세지 않고 예외(영향 분석·완화)가 있어야 지나간다
  const nofix = judge({ advisories: [advisory({ patched_versions: null })] });
  assert.equal(nofix.findings[0].fixVersion, null);
  assert.equal(nofix.findings[0].deadline, null);
  assert.equal(nofix.ok, false);
  // 수정본 공개일을 모르면 기한은 '알 수 없음'이고 판정은 등급과 예외로만 한다
  const unknown = judge({ advisories: [advisory({ severity: 'moderate' })], fixDates: {} });
  assert.equal(unknown.findings[0].deadline, null);
  assert.equal(unknown.findings[0].deadlineUnknown, true);
  assert.equal(unknown.ok, true);
});

test('수정본 판은 설치된 판보다 큰 가장 작은 하한이다(판 번호는 두 자리까지 숫자로 견준다)', () => {
  assert.equal(fixVersionOf('1.3.9', '>=1.3.10'), '1.3.10');
  assert.equal(fixVersionOf('2.0.1', '>=1.2.5 <2.0.0 || >=2.0.3'), '2.0.3');
  assert.equal(fixVersionOf('1.2.0', '>=1.2.5 <2.0.0 || >=2.0.3'), '1.2.5');
  assert.equal(fixVersionOf('9.9.9', '>=10.0.0'), '10.0.0');
  assert.equal(fixVersionOf('1.0.0', '>=1.0.1-beta.2'), '1.0.1-beta.2');
  assert.equal(fixVersionOf('1.0.0', null), null);
  assert.equal(fixVersionOf('1.0.0', '<0.0.0'), null);
});

const LIC = (groups) => JSON.stringify(groups);
test('라이선스: 허용 목록(MIT·Apache-2.0·BSD·ISC 계열) 밖은 경고만 하고, 결과를 못 읽으면 형식 오류다', () => {
  for (const ok of ['MIT', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC', '0BSD', 'MIT-0', '(MIT OR GPL-3.0-only)', 'MIT AND ISC', 'Apache-2.0 WITH LLVM-exception']) assert.ok(licenseAllowed(ok), ok);
  for (const no of ['GPL-3.0-only', 'MIT AND GPL-3.0-only', 'Unknown', 'BSD', 'CC-BY-4.0', '(MIT OR GPL-3.0-only) AND LGPL-2.1-only', '']) assert.ok(!licenseAllowed(no), no);
  const pkgs = parseLicenses(LIC({ MIT: [{ name: 'a', versions: ['1.0.0'], paths: [], license: 'MIT' }], 'GPL-3.0-only': [{ name: 'b', versions: ['2.0.0', '2.1.0'], paths: [], license: 'GPL-3.0-only' }], 'CC-BY-4.0': [{ name: 'c', version: '1.0.30001', path: '', license: 'CC-BY-4.0' }] }));
  assert.deepEqual(judgeLicenses(pkgs).map((w) => w.package), ['b@2.0.0', 'b@2.1.0', 'c@1.0.30001']);
  for (const bad of ['', 'nope', '[]', '{"MIT": {}}', '{"MIT": [{"versions": ["1.0.0"]}]}', '{"error": {"code": "ERR_PNPM_X", "message": "x"}}']) assert.throws(() => parseLicenses(bad), /라이선스/, bad);
});

// 명령줄로 돌린다(잡이 부르는 모양 그대로). 수정본 공개일은 시험 안의 가짜 레지스트리에서 받는다
async function run(args, { env = {} } = {}) {
  try {
    const r = await promisify(execFile)(process.execPath, [script, ...args], { encoding: 'utf8', env: { ...process.env, GITHUB_ACTIONS: '', GITHUB_STEP_SUMMARY: '', ...env } });
    return { code: 0, out: r.stdout + r.stderr };
  } catch (e) {
    return { code: e.code, out: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}
function files(map) {
  const dir = tempDir('vuln-deadline-');
  const paths = {};
  for (const [name, body] of Object.entries(map)) {
    paths[name] = join(dir, name);
    writeFileSync(paths[name], body);
  }
  return { dir, paths };
}
const NOW = ['--now', '2026-11-10T09:00:00+09:00'];

test('[ASVS v5.0.0-16.5.3] 검사 결과를 못 읽으면 막는다', async () => {
  const { dir, paths } = files({ 'ok.json': auditText([]), 'ex.json': exceptionsText([]) });
  const base = (audit) => [...(audit === undefined ? [] : ['--audit', audit]), '--exceptions', paths['ex.json'], ...NOW];
  assert.equal((await run(base(paths['ok.json']))).code, 0, '깨끗한 결과는 통과');
  // 결과 파일이 없음·인자 없음
  assert.equal((await run(base(join(dir, 'missing.json')))).code, 1);
  assert.equal((await run(base(undefined))).code, 1);
  const broken = {
    'empty.json': '',
    'text.json': 'ERR_PNPM_AUDIT_BAD_RESPONSE The audit endpoint responded with 503',
    'error.json': JSON.stringify({ error: { code: 'ERR_PNPM_AUDIT_BAD_RESPONSE', message: '503' } }),
    'array.json': '[]',
    'noadv.json': JSON.stringify({ metadata: { vulnerabilities: { info: 0, low: 0, moderate: 0, high: 0, critical: 0 } } }),
    'nometa.json': JSON.stringify({ advisories: {} }),
    'noname.json': auditText([advisory({ module_name: undefined })]),
    'badsev.json': auditText([advisory({ severity: 'severe' })], { info: 0, low: 0, moderate: 0, high: 0, critical: 0 }),
    'nofind.json': auditText([advisory({ findings: undefined })], { info: 0, low: 0, moderate: 0, high: 0, critical: 0 }),
    'noghsa.json': auditText([advisory({ github_advisory_id: undefined, url: 'https://example.test/x' })]),
    // 요약은 높음이 있다는데 목록에 없다(잘린 결과)
    'mismatch.json': auditText([], { info: 0, low: 0, moderate: 0, high: 2, critical: 0 }),
    'zero.json': JSON.stringify({ advisories: {}, metadata: { vulnerabilities: { info: 0, low: 0, moderate: 0, high: 0, critical: 0 }, totalDependencies: 0 } }),
  };
  const b = files(broken);
  for (const name of Object.keys(broken)) {
    const r = await run(base(b.paths[name]));
    assert.equal(r.code, 1, `${name}: ${r.out}`);
    assert.match(r.out, /막음/, name);
  }
  // 예외 파일이 없거나 형식이 틀려도 막는다
  const badEx = {
    'nofile': null,
    'notjson.json': '{',
    'nolist.json': '{}',
    'unknownkey.json': exceptionsText([{ ...exception(), owner: 'x' }]),
    'badpkg.json': exceptionsText([exception({ package: 'left-pad@^1.3.9' })]),
    'badid.json': exceptionsText([exception({ advisory: 'CVE-2026-0001' })]),
    'noreason.json': exceptionsText([exception({ reason: '  ' })]),
    'noissue.json': exceptionsText([exception({ issue: 0 })]),
    'baddate.json': exceptionsText([exception({ expiresOn: '2026-02-30' })]),
    'reversed.json': exceptionsText([exception({ createdOn: '2026-11-10', expiresOn: '2026-11-09' })]),
    'future.json': exceptionsText([exception({ createdOn: '2026-11-11', expiresOn: '2026-11-20' })]),
    'dup.json': exceptionsText([exception(), exception()]),
  };
  const e = files(Object.fromEntries(Object.entries(badEx).filter(([, v]) => v !== null)));
  for (const name of Object.keys(badEx)) {
    const r = await run(['--audit', paths['ok.json'], '--exceptions', e.paths[name] ?? join(e.dir, name), ...NOW]);
    assert.equal(r.code, 1, `${name}: ${r.out}`);
  }
  // 라이선스 결과를 주었는데 못 읽어도 막는다
  const l = files({ 'lic.json': 'not json' });
  assert.equal((await run([...base(paths['ok.json']), '--licenses', l.paths['lic.json']])).code, 1);
  assert.equal((await run([...base(paths['ok.json']), '--licenses', join(l.dir, 'missing.json')])).code, 1);
  // 모르는 인자·틀린 시각도 막는다
  assert.equal((await run([...base(paths['ok.json']), '--strict'])).code, 1);
  assert.equal((await run(['--audit', paths['ok.json'], '--exceptions', paths['ex.json'], '--now', 'yesterday'])).code, 1);
});

test('[ASVS v5.0.0-15.1.1] 명령줄: 레지스트리에서 수정본 공개일을 받아 기한을 적고, 막음·알림·보고서를 낸다', async () => {
  const asked = [];
  const server = createServer((req, res) => {
    asked.push(req.url);
    if (req.url === '/left-pad') return res.end(JSON.stringify({ name: 'left-pad', time: { '1.3.10': '2026-10-01T03:00:00.000Z' } }));
    if (req.url === '/@scope%2Fmid') return res.end(JSON.stringify({ name: '@scope/mid', time: { '4.0.0': '2026-08-01T00:00:00.000Z' } }));
    res.statusCode = 404;
    res.end('{}');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const registry = `http://127.0.0.1:${server.address().port}`;
  try {
    const advisories = [advisory(), advisory({ id: 2, github_advisory_id: 'GHSA-dddd-eeee-ffff', module_name: '@scope/mid', severity: 'moderate', patched_versions: '>=4.0.0', findings: [{ version: '3.9.0', paths: ['x>@scope/mid'] }] }), advisory({ id: 3, github_advisory_id: 'GHSA-gggg-hhhh-jjjj', module_name: 'gone', severity: 'moderate', patched_versions: '>=2.0.0', findings: [{ version: '1.0.0', paths: ['y>gone'] }] })];
    const { dir, paths } = files({ 'audit.json': auditText(advisories), 'ex.json': exceptionsText([]), 'ex-ok.json': exceptionsText([exception()]) });
    const report = join(dir, 'report.json');
    const summary = join(dir, 'summary.md');
    writeFileSync(summary, '');
    const r = await run(['--audit', paths['audit.json'], '--exceptions', paths['ex.json'], '--registry', registry, '--report', report, ...NOW], { env: { GITHUB_ACTIONS: 'true', GITHUB_STEP_SUMMARY: summary } });
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /::error::.*left-pad@1\.3\.9.*GHSA-aaaa-bbbb-cccc/);
    assert.match(r.out, /::warning::.*@scope\/mid@3\.9\.0/);
    const rep = JSON.parse(readFileSync(report, 'utf8'));
    assert.equal(rep.ok, false);
    const by = Object.fromEntries(rep.findings.map((f) => [f.package, f]));
    assert.equal(by['left-pad@1.3.9'].deadline, '2026-10-31');
    assert.equal(by['left-pad@1.3.9'].overdue, true);
    assert.equal(by['@scope/mid@3.9.0'].deadline, '2026-10-30');
    // 레지스트리가 모르는 패키지는 기한을 모른다고 적고 판정은 바꾸지 않는다
    assert.equal(by['gone@1.0.0'].deadlineUnknown, true);
    assert.ok(asked.includes('/@scope%2Fmid'), asked.join(','));
    assert.match(readFileSync(summary, 'utf8'), /left-pad@1\.3\.9/);
    // 유효한 예외가 있으면 같은 결과가 통과하고 중간·낮음은 알림만 남는다
    const ok = await run(['--audit', paths['audit.json'], '--exceptions', paths['ex-ok.json'], '--registry', registry, ...NOW]);
    assert.equal(ok.code, 0, ok.out);
    assert.match(ok.out, /예외/);
  } finally {
    server.close();
  }
});

test('저장소의 예외 파일은 형식이 맞고, security-scan 워크플로가 검사 결과를 판정 도구에 넘기며 필수 검사가 기다린다', { skip: !YAML && 'yaml이 설치되지 않음(pnpm install 전)' }, () => {
  parseExceptions(readFileSync(join(REPO, 'tools/ci/vuln-exceptions.json'), 'utf8'), { now: new Date() });
  const wf = YAML.parse(readFileSync(join(REPO, '.github/workflows/security-scan.yml'), 'utf8'));
  assert.ok(wf.on.workflow_call, '재사용 워크플로');
  assert.deepEqual(wf.permissions, { contents: 'read' });
  const steps = Object.values(wf.jobs).flatMap((j) => j.steps ?? []);
  const runs = steps.map((s) => s.run ?? '').join('\n');
  assert.match(runs, /pnpm audit --json/);
  assert.match(runs, /pnpm licenses list --json/);
  assert.match(runs, /node tools\/ci\/vuln-deadline\.mjs[^\n]*--audit/);
  // 판정 단계가 실패를 통과로 바꾸지 않는다
  for (const s of steps.filter((x) => /vuln-deadline\.mjs/.test(x.run ?? ''))) assert.notEqual(s['continue-on-error'], true);
  const ci = YAML.parse(readFileSync(join(REPO, '.github/workflows/ci.yml'), 'utf8'));
  assert.equal(ci.jobs['security-scan'].uses, './.github/workflows/security-scan.yml');
  assert.ok([ci.jobs['ci-summary'].needs].flat().includes('security-scan'), 'ci-summary.needs에 security-scan');
});

// ---------- 리뷰 R10(2026-11-10) 재현 시험: 예외를 예외 파일 밖(pnpm auditConfig)에 두는 길 ----------
test('[ASVS v5.0.0-15.1.1] pnpm auditConfig 무시 설정(ignoreGhsas·ignoreCves·auditLevel)이 작업 공간 설정에 있으면 막고 무엇을 찾았는지 알린다', async () => {
  const mod = await import('./vuln-deadline.mjs');
  assert.equal(typeof mod.findAuditIgnores, 'function', 'findAuditIgnores가 없다');
  // 지금 저장소에는 없다
  assert.deepEqual(mod.findAuditIgnores(REPO), []);
  const { paths } = files({ 'ok.json': auditText([]), 'ex.json': exceptionsText([]) });
  const runAt = (root) => run(['--audit', paths['ok.json'], '--exceptions', paths['ex.json'], '--root', root, ...NOW]);
  const rootWith = (map) => files(map).dir;
  const blockedRoots = {
    'auditConfig.ignoreGhsas': { 'pnpm-workspace.yaml': 'packages:\n  - apps/*\nauditConfig:\n  ignoreGhsas:\n    - GHSA-aaaa-bbbb-cccc\n' },
    'auditConfig.ignoreCves': { 'pnpm-workspace.yaml': 'auditConfig: { ignoreCves: [CVE-2026-0001] }\n' },
    'audit.ignoreGhsas': { 'pnpm-workspace.yaml': 'audit:\n  ignorePrune: true\n  ignoreGhsas: [GHSA-aaaa-bbbb-cccc]\n' },
    'audit.ignore': { 'pnpm-workspace.yaml': "'audit':\n  ignore:\n    - GHSA-aaaa-bbbb-cccc\n" },
    auditLevel: { 'pnpm-workspace.yaml': 'auditLevel: high\n' },
    'audit.level': { 'pnpm-workspace.yaml': 'audit:\n  level: critical\n' },
    'package.json pnpm.auditConfig.ignoreCves': { 'package.json': JSON.stringify({ name: 'x', pnpm: { auditConfig: { ignoreCves: ['CVE-2026-0001'] } } }) },
    'package.json pnpm.audit.ignoreGhsas': { 'package.json': JSON.stringify({ name: 'x', pnpm: { audit: { ignoreGhsas: ['GHSA-aaaa-bbbb-cccc'] } } }) },
    '.npmrc audit-level': { '.npmrc': 'registry=https://registry.npmjs.org/\naudit-level=high\n' },
  };
  for (const [what, map] of Object.entries(blockedRoots)) {
    const r = await runAt(rootWith(map));
    assert.equal(r.code, 1, `${what}: ${r.out}`);
    assert.match(r.out, /auditConfig|audit|무시 설정/, what);
    assert.ok(r.out.includes(what.replace(/^package\.json |^\.npmrc /, '')), `${what}를 알려야 한다: ${r.out}`);
  }
  // 무시가 아닌 설정·주석·다른 이름은 막지 않는다
  const fine = rootWith({
    'pnpm-workspace.yaml': 'packages:\n  - apps/*\n# auditConfig:\n#   ignoreGhsas: [GHSA-aaaa-bbbb-cccc]\naudit:\n  ignorePrune: true\nminimumReleaseAge: 4320\n',
    'package.json': JSON.stringify({ name: 'x', scripts: { audit: 'pnpm audit' } }),
  });
  const ok = await runAt(fine);
  assert.equal(ok.code, 0, ok.out);
  // 설정 파일을 읽지 못하면 막는다
  assert.equal((await runAt(rootWith({ 'package.json': '{' }))).code, 1);
});

// ---------- 따로 잠근 작업 공간(docs/devops.md §4.4 '따로 잠근 작업 공간', FIX-dev-tool-vulns-2026-12-16 계획 3.4·5절 ⑦) ----------
test('BAS-010 LOCK ⑦ --workspace를 주면 알림·요약·보고서에 폴더 이름을 붙이고 예외 목록 알림을 내지 않으며, 주지 않으면 지금 출력 그대로다', async () => {
  const MOD = 'GHSA-dddd-eeee-ffff';
  const { dir, paths } = files({
    'bad.json': auditText([advisory(), advisory({ id: 2, github_advisory_id: MOD, module_name: 'mid', severity: 'moderate' })]),
    'ok.json': auditText([]),
    'empty.json': '',
    // 어느 발견에도 맞지 않는 예외 둘: 하나는 유효하고 하나는 만료됐다
    'ex.json': exceptionsText([exception({ package: 'unused@1.0.0' }), exception({ package: 'stale@1.0.0', createdOn: '2026-10-01', expiresOn: '2026-10-20' })]),
  });
  const judgeFile = async (audit, args = []) => {
    const report = join(dir, 'report.json');
    const summary = join(dir, 'summary.md');
    writeFileSync(summary, '');
    const r = await run(['--audit', paths[audit], '--exceptions', paths['ex.json'], '--report', report, ...NOW, ...args], { env: { GITHUB_STEP_SUMMARY: summary } });
    return { ...r, lines: r.out.split(/\r?\n/), summary: readFileSync(summary, 'utf8'), report: audit === 'empty.json' ? null : JSON.parse(readFileSync(report, 'utf8')) };
  };
  const WS = ['--workspace', 'tools/spec-check'];

  const plain = await judgeFile('bad.json');
  assert.equal(plain.code, 1, plain.out);
  assert.match(plain.out, /쓰이지 않는 예외: unused@1\.0\.0/);
  assert.match(plain.out, /만료된 예외: stale@1\.0\.0/);
  assert.ok(plain.lines.some((l) => l.startsWith(`막음: 유효한 예외가 없는 높음 취약점: left-pad@1.3.9 ${GHSA} `)), plain.out);
  assert.ok(plain.lines.some((l) => l.startsWith(`알림: 취약점(알림만): mid@1.3.9 ${MOD} `)), plain.out);
  assert.ok(plain.summary.startsWith('## 취약점 조치 기한 판정(2026-11-10, 한국 날짜)\n'), plain.summary);
  assert.equal('workspace' in plain.report, false);

  const named = await judgeFile('bad.json', WS);
  assert.equal(named.code, plain.code, named.out);
  assert.ok(named.lines.some((l) => l.startsWith('막음') && l.includes('tools/spec-check') && l.includes(GHSA)), named.out);
  assert.ok(named.lines.some((l) => l.startsWith('알림') && l.includes('tools/spec-check') && l.includes(MOD)), named.out);
  assert.doesNotMatch(named.out, /쓰이지 않는 예외|만료된 예외/);
  assert.match(named.summary, /tools\/spec-check/);
  assert.equal(named.report.workspace, 'tools/spec-check');
  assert.deepEqual(named.report.blocking.map((f) => f.advisory), [GHSA]);

  // 통과와 닫힘 실패의 종료 코드도 같다. 읽지 못한 폴더가 어디인지 알린다
  assert.equal((await judgeFile('ok.json')).code, 0);
  const ok = await judgeFile('ok.json', WS);
  assert.equal(ok.code, 0, ok.out);
  assert.equal((await judgeFile('empty.json')).code, 1);
  const unread = await judgeFile('empty.json', WS);
  assert.equal(unread.code, 1);
  assert.ok(unread.lines.some((l) => l.startsWith('막음') && l.includes('tools/spec-check')), unread.out);
});

// W4-CIFIX-5(OPEN[61] (가)): 저장소의 실제 예외 파일이 tar 7.5.24 높음 19건을 30일 예외로 받는다(수정 판 tar 8은 설치 도구를 깬다, 이슈 #81).
// 아래 목록은 develop 실행 22428e3b4의 dependencies 잡 로그에서 가린 GHSA 열아홉 개다.
const TAR_GHSA = [
  'GHSA-25mm-r35j-6hgm', 'GHSA-3wwj-8j6r-q339', 'GHSA-4pf9-5fpx-xmr6', 'GHSA-6wwr-g865-f46r', 'GHSA-72fp-85cc-g945', 'GHSA-7c32-79xj-j3jp',
  'GHSA-9239-v992-p74f', 'GHSA-98v3-7xjr-fg83', 'GHSA-9hmx-4f52-v64x', 'GHSA-ffhw-4r4q-5cwv', 'GHSA-gvrf-jx37-rjv5', 'GHSA-hqgx-p3r3-2cfg',
  'GHSA-jmj2-9c5q-vw73', 'GHSA-mhqm-9wj8-w7r4', 'GHSA-mpg7-vg3p-wc3m', 'GHSA-qv2w-fc3h-pm27', 'GHSA-rgjp-p5j7-w36x', 'GHSA-wpwg-r92p-fjjh',
  'GHSA-xm6h-2993-3ch9',
];

const repoExceptions = (now) => parseExceptions(readFileSync(join(REPO, 'tools', 'ci', 'vuln-exceptions.json'), 'utf8'), { now });
// tar 줄만 그 승인 날짜로 읽는다. 파서는 오늘보다 뒤에 만든 줄이 하나라도 있으면 막아서, 나중에 승인한 다른 패키지 줄(DOMUTILS136)을 빼고 넣는다.
// 파일 전체에 승인하지 않은 줄이 없는지는 DOMUTILS136 ①이 본다
const tarExceptions = (now) => {
  const file = JSON.parse(readFileSync(join(REPO, 'tools', 'ci', 'vuln-exceptions.json'), 'utf8'));
  return parseExceptions(JSON.stringify({ ...file, exceptions: file.exceptions.filter((e) => e.package === 'tar@7.5.24') }), { now });
};

test('W4CI5 ⑤ vuln-exceptions의 tar 19건이 vuln-deadline 규칙(30일 이내·이슈·사유)에 맞고 dependencies 판정에서 막음이 사라지며, 2027-01-16부터는 다시 막는다', () => {
  assert.equal(new Set(TAR_GHSA).size, 19);
  // OWNER-decisions-2026-12-16: 예외를 2026-12-16에 다시 만들었으므로 기준 날짜도 그날이다(파서는 오늘보다 뒤에 만든 줄을 막는다)
  const now = kst('2026-12-16T12:00:00');
  // 저장소의 진짜 예외 파일을 진짜 파서로 읽는다(30일 한도·이슈 번호·사유 길이는 파서가 센다)
  const exceptions = tarExceptions(now);
  // 일대일·만든 날 검사는 이 묶음의 열아홉 건에만 쓴다. tar@7.5.24 예외 전체의 일대일은 TAR81 ① ㉯가 본다
  const tar = exceptions.filter((e) => e.package === 'tar@7.5.24' && TAR_GHSA.includes(e.advisory));
  assert.deepEqual(tar.map((e) => e.advisory).sort(), [...TAR_GHSA].sort(), 'tar@7.5.24 예외에 열아홉 GHSA가 하나씩 있어야 한다');
  for (const e of tar) {
    assert.equal(e.issue, 81, e.advisory);
    assert.equal(e.createdOn, '2026-12-16', e.advisory);
    assert.equal(e.expiresOn, '2027-01-15', e.advisory);
    assert.ok(e.reason.includes('librdkafka'), `${e.advisory}: 사유에 설치 때만 쓰는 경로(librdkafka 묶음 풀기)가 있어야 한다`);
  }

  // dependencies 판정: 같은 열아홉 건(높음)을 감사 결과로 만들어 넣으면 막음이 없고 예외 열아홉 건으로 센다
  // (쓰이지 않은 예외 0건 검사는 새 두 건까지 넣은 감사 결과로 TAR81 ① ㉰가 본다)
  const advisories = TAR_GHSA.map((id, i) => advisory({ id: 2200001 + i, github_advisory_id: id, module_name: 'tar', patched_versions: '>=8.0.0', vulnerable_versions: '<8.0.0', findings: [{ version: '7.5.24', paths: ['services__core-svc>@confluentinc/kafka-javascript>tar'] }] }));
  const verdict = evaluate({ findings: parseAudit(auditText(advisories)), exceptions, now, fixDates: {} });
  assert.equal(verdict.findings.length, 19);
  assert.equal(verdict.blocking.length, 0, `막힌 건: ${verdict.blocking.map((b) => b.advisory).join(', ')}`);
  assert.equal(verdict.ok, true);
  assert.equal(verdict.excepted.length, 19);
  // 만료일 다음 날(2027-01-16)부터는 다시 막는다
  const after = evaluate({ findings: parseAudit(auditText(advisories)), exceptions, now: kst('2027-01-16T00:00:00'), fixDates: {} });
  assert.equal(after.ok, false);
});

// FIX-tar81-2026-12-08(소유자 결정 2026-12-08, ADR-0259 결정 10, docs/devops.md §4.4 '조치 기한 판정'):
// 2026-12-07(UTC)에 새로 나온 tar 높음 두 건도 #81과 같은 사유·만료일로 예외에 둔다.
// 2026-12-16에 소유자가 스물한 건을 모두 2027-01-15까지 다시 두기로 했다(OWNER-decisions-2026-12-16). 만든 날은 다시 승인한 날이다.
// 저장소의 진짜 예외 파일을 진짜 파서·판정으로 읽는다(W4CI5 ⑤와 같은 방식).
const TAR81_NEW = ['GHSA-5qxq-cgm8-6j7r', 'GHSA-343g-5v7x-x325'];
const TAR81_ALL = [...TAR_GHSA, ...TAR81_NEW];
const TAR81_NOW = kst('2026-12-16T12:00:00');
// 감사 결과의 tar 높음 한 건(pnpm audit --json 모양, 감사 경로는 계획 3절의 실제 경로)
const tarHigh = (id, i) =>
  advisory({ id: 2300001 + i, github_advisory_id: id, module_name: 'tar', severity: 'high', patched_versions: '>=8.0.0', vulnerable_versions: '<8.0.0', findings: [{ version: '7.5.24', paths: ['packages__platform>@confluentinc/kafka-javascript>tar'] }] });

test('TAR81 ① ㉮ 예외 파일에 tar 7.5.24 새 높음 두 건이 하나씩 있고 #81 기존 줄과 같은 사유·이슈로 2026-12-16에 다시 만들어져 2027-01-15에 끝난다', () => {
  const tar = tarExceptions(TAR81_NOW).filter((e) => e.package === 'tar@7.5.24');
  const base = tar.find((e) => e.advisory === 'GHSA-9239-v992-p74f');
  assert.ok(base, '견줄 기존 #81 줄(GHSA-9239-v992-p74f)이 있어야 한다');
  for (const id of TAR81_NEW) {
    const rows = tar.filter((e) => e.advisory === id);
    assert.equal(rows.length, 1, `${id}: tar@7.5.24 예외가 정확히 하나여야 한다(지금 ${rows.length}개)`);
    const [e] = rows;
    assert.equal(e.issue, 81, id);
    assert.equal(e.createdOn, '2026-12-16', id);
    assert.equal(e.expiresOn, '2027-01-15', id);
    assert.equal(e.reason, base.reason, `${id}: 사유가 기존 #81 줄과 글자 그대로 같아야 한다`);
  }
});

test('TAR81 ① ㉯ tar@7.5.24 예외 전체가 #81의 스물한 GHSA(기존 열아홉 + 새 둘)와 일대일이고 만든 날·만료일·사유가 하나씩이다', () => {
  assert.equal(new Set(TAR81_ALL).size, 21);
  const tar = tarExceptions(TAR81_NOW).filter((e) => e.package === 'tar@7.5.24');
  assert.equal(tar.length, 21, `tar@7.5.24 예외가 스물한 개여야 한다(지금 ${tar.length}개)`);
  assert.deepEqual(tar.map((e) => e.advisory).sort(), [...TAR81_ALL].sort());
  assert.deepEqual([...new Set(tar.map((e) => e.issue))], [81]);
  assert.deepEqual([...new Set(tar.map((e) => e.createdOn))], ['2026-12-16']);
  assert.deepEqual([...new Set(tar.map((e) => e.expiresOn))], ['2027-01-15']);
  assert.equal(new Set(tar.map((e) => e.reason)).size, 1, '사유가 줄마다 다르다');
});

test('TAR81 ① ㉰ 스물한 건은 예외로 넘기고 예외 없는 새 tar 높음 권고는 여전히 막으며, 2027-01-16부터는 모두 다시 막는다', () => {
  // 실제 권고와 겹치지 않는 가짜 ID(판정 도구의 GHSA 꼴에는 맞는다)
  const FAKE = 'GHSA-0000-0000-0000';
  assert.ok(!TAR81_ALL.includes(FAKE));
  const ids = [...TAR81_ALL, FAKE];
  const text = auditText(ids.map(tarHigh));
  const exceptions = tarExceptions(TAR81_NOW);
  assert.ok(!exceptions.some((e) => e.advisory === FAKE), '가짜 권고에 예외가 있으면 이 시험은 뜻이 없다');

  const verdict = evaluate({ findings: parseAudit(text), exceptions, now: TAR81_NOW, fixDates: {} });
  assert.equal(verdict.findings.length, 22);
  assert.deepEqual(verdict.blocking.map((b) => b.advisory).sort(), [FAKE], `막힌 건: ${verdict.blocking.map((b) => b.advisory).join(', ')}`);
  assert.equal(verdict.ok, false);
  assert.equal(verdict.excepted.length, 21);
  assert.deepEqual(verdict.excepted.map((r) => r.advisory).sort(), [...TAR81_ALL].sort());
  assert.deepEqual(verdict.unusedExceptions.map((e) => `${e.package} ${e.advisory}`), []);

  // 만료일 다음 날(KST 2027-01-16)에는 스물두 건 모두 막는다
  const after = evaluate({ findings: parseAudit(text), exceptions, now: kst('2027-01-16T00:00:00'), fixDates: {} });
  assert.equal(after.ok, false);
  assert.equal(after.excepted.length, 0);
  assert.deepEqual(after.blocking.map((b) => b.advisory).sort(), [...ids].sort());
});

// 소유자 결정 2026-12-16: 만든 날을 승인한 날로 다시 적고 30일 한도를 꽉 채운다. 한도와 판정 도구는 바꾸지 않는다.
test('BAS-010 TAR81 ② 다시 둔 예외는 승인한 날부터 꼭 30일이고 마지막 날 끝까지만 넘긴다', () => {
  const exceptions = tarExceptions(TAR81_NOW);
  assert.equal(exceptions.length, 21, `tar 예외 줄 수(지금 ${exceptions.length}줄)`);
  assert.equal(addDays('2026-12-16', 30), '2027-01-15');
  assert.deepEqual([...new Set(exceptions.map((e) => `${e.createdOn}~${e.expiresOn}`))], ['2026-12-16~2027-01-15']);
  for (const e of exceptions) assert.ok(e.reason.includes('2026-12-16에 다시 확인'), `${e.advisory}: 사유에 다시 확인한 날이 없다`);

  const findings = parseAudit(auditText(TAR81_ALL.map(tarHigh)));
  const lastSecond = evaluate({ findings, exceptions, now: kst('2027-01-15T23:59:59'), fixDates: {} });
  assert.deepEqual([lastSecond.blocking.length, lastSecond.excepted.length, lastSecond.ok], [0, 21, true]);
  const nextDay = evaluate({ findings, exceptions, now: kst('2027-01-16T00:00:00'), fixDates: {} });
  assert.deepEqual([nextDay.blocking.length, nextDay.excepted.length, nextDay.ok], [21, 0, false]);
});

// 소유자 결정 2026-12-26(이슈 #136): 수정 판이 관제 콘솔의 빌드 오류 표시를 깨서 domutils 2.8.0의 높음 두 건을 30일 예외로 둔다
const DOMUTILS_GHSA = ['GHSA-42h4-gpjh-8xhf', 'GHSA-67qx-9g9r-35qr'];
test('BAS-010 DOMUTILS136 ① 예외 파일에는 승인한 tar 스물한 건과 domutils 두 건만 있고, domutils는 2027-01-25가 지나면 다시 막는다', () => {
  const now = kst('2026-12-26T12:00:00');
  const exceptions = repoExceptions(now);
  // 승인하지 않은 예외가 슬며시 늘면 여기서 드러난다
  const approved = [...TAR81_ALL.map((id) => `tar@7.5.24 ${id}`), ...DOMUTILS_GHSA.map((id) => `domutils@2.8.0 ${id}`)];
  assert.deepEqual(exceptions.map((e) => `${e.package} ${e.advisory}`).sort(), approved.sort());
  const rows = exceptions.filter((e) => e.package === 'domutils@2.8.0');
  assert.deepEqual([...new Set(rows.map((e) => `${e.issue} ${e.createdOn}~${e.expiresOn}`))], ['136 2026-12-26~2027-01-25']);

  const domutils = (id, i) =>
    advisory({ id: 2400001 + i, github_advisory_id: id, module_name: 'domutils', severity: 'high', patched_versions: '>=4.1.0', vulnerable_versions: '<=4.0.2', findings: [{ version: '2.8.0', paths: ['apps__console-host>html-webpack-plugin>pretty-error>renderkid>css-select>domutils'] }] });
  // 예외 없는 새 권고는 같은 패키지라도 막는다
  const FAKE = 'GHSA-0000-0000-0000';
  const findings = parseAudit(auditText([...DOMUTILS_GHSA, FAKE].map(domutils)));
  const lastSecond = evaluate({ findings, exceptions, now: kst('2027-01-25T23:59:59'), fixDates: {} });
  assert.deepEqual([lastSecond.blocking.map((b) => b.advisory), lastSecond.excepted.length], [[FAKE], 2]);
  const nextDay = evaluate({ findings, exceptions, now: kst('2027-01-26T00:00:00'), fixDates: {} });
  assert.deepEqual([nextDay.blocking.length, nextDay.excepted.length, nextDay.ok], [3, 0, false]);
});
