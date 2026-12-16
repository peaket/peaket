// 외부 보안 검사 도구 고정 표·받기·실행 인자(tools/ci/scan-tools.mjs) 시험(docs/devops.md §3.1 gitleaks·Trivy 줄·§4.4 '외부 보안 검사 게이트',
// ADR-0263 결정 1·2·7, ASVS 13.3.1, BUILD_ORDER BAS-011 ②). 실행: node --test "tools/ci/*.test.mjs"
// 받기 시험은 진짜 주소에 닿지 않는다(받는 함수를 넘긴다). 고정 값은 ADR-0263 결정 1의 값을 글자 그대로 적는다.
// 시험 자료에 비밀 꼴 글자를 쓰지 않는다(이 저장소의 gitleaks가 시험 파일도 본다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { tempDir } from './git-fixture.mjs';
import {
  DecoyError,
  CONFIG_DECOY,
  TRIVY_BUILTIN_ALLOW_RULES,
  configDecoyProblems,
  findInlineIgnores,
  imageDecoyProblems,
  runTrivyConfig,
  runTrivyImage,
  writeImageDecoy,
  IAC_TARGETS,
  PINS,
  decoySecret,
  extractTarMember,
  fetchGitleaks,
  gitleaksConfigProblems,
  gitleaksDecoyArgs,
  gitleaksHistoryArgs,
  gitleaksIgnoreProblems,
  makeTar,
  missingIacTargets,
  readGitleaksConfig,
  unpackOciLayout,
  runGitleaks,
  trivyConfigArgs,
  trivyImageArgs,
} from './scan-tools.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const YAML = await import('yaml').catch(() => null);
const hash = (b) => createHash('sha256').update(b).digest('hex');
// 같은 다이제스트를 GHCR에서 받는다(devops §4.4 '리뷰 뒤 더한 규칙' ④)
const TRIVY = 'ghcr.io/aquasecurity/trivy@sha256:790fd66d1697395d8693d1acaa1ea702406a20f109b6fc7bac8db623eca6c06c';

/** ustar 묶음(파일 이름 → 내용). 종류 '5'는 폴더 */
function tar(entries) {
  const blocks = [];
  for (const [name, body, type = '0'] of entries) {
    const data = Buffer.from(body);
    const h = Buffer.alloc(512);
    h.write(name, 0, 'utf8');
    h.write('0000755\0', 100);
    h.write('0000000\0', 108);
    h.write('0000000\0', 116);
    h.write(`${data.length.toString(8).padStart(11, '0')}\0`, 124);
    h.write('00000000000\0', 136);
    h.write('        ', 148);
    h.write(type, 156);
    h.write('ustar\0', 257);
    h.write('00', 263);
    const sum = [...h].reduce((a, b) => a + b, 0);
    h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
    blocks.push(h, data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  blocks.push(Buffer.alloc(1024));
  return Buffer.concat(blocks);
}
const ARCHIVE = gzipSync(tar([['LICENSE', 'MIT'], ['README.md', '# gitleaks'], ['gitleaks', 'ELF-가짜-실행-파일']]));
const testPins = (sha) => ({ ...PINS, gitleaks: { version: '8.9.10', assets: { x64: { url: 'https://example.invalid/v8.9.10/gitleaks_8.9.10_linux_x64.tar.gz', sha256: sha } } } });

test('[ASVS v5.0.0-13.3.1] gitleaks는 고정 표의 주소에서 받고 SHA-256이 다르면 풀지 않고 실패한다(받아 둔 파일도 다시 잰다)', async () => {
  // 맞으면: 고정 표의 주소에서 받아 실행 파일 하나만 꺼낸다
  const out = tempDir('gitleaks-fetch-');
  const asked = [];
  const r = await fetchGitleaks({ out, arch: 'x64', pins: testPins(hash(ARCHIVE)), download: async (u) => (asked.push(u), ARCHIVE) });
  assert.deepEqual(asked, ['https://example.invalid/v8.9.10/gitleaks_8.9.10_linux_x64.tar.gz']);
  assert.equal(readFileSync(r.bin, 'utf8'), 'ELF-가짜-실행-파일');
  assert.equal(existsSync(join(out, 'LICENSE')), false, '다른 항목은 풀지 않는다');
  assert.equal(r.version, '8.9.10');
  // 받은 묶음의 해시가 다르면 묶음을 남기지 않고 실행 파일도 만들지 않는다
  const bad = tempDir('gitleaks-fetch-bad-');
  const tampered = gzipSync(tar([['gitleaks', '바꿔치기한-실행-파일']]));
  await assert.rejects(fetchGitleaks({ out: bad, arch: 'x64', pins: testPins(hash(ARCHIVE)), download: async () => tampered }), /SHA-256/);
  assert.equal(existsSync(join(bad, 'gitleaks')), false);
  assert.equal(existsSync(join(bad, 'gitleaks_8.9.10_linux_x64.tar.gz')), false);
  // 받아 둔 묶음이 바뀌었으면 다시 받지 않고 실패한다(이름만 보고 믿지 않는다)
  const cached = tempDir('gitleaks-fetch-cache-');
  writeFileSync(join(cached, 'gitleaks_8.9.10_linux_x64.tar.gz'), tampered);
  let called = 0;
  await assert.rejects(fetchGitleaks({ out: cached, arch: 'x64', pins: testPins(hash(ARCHIVE)), download: async () => (called++, ARCHIVE) }), /받아 둔 묶음/);
  assert.equal(called, 0);
  assert.equal(existsSync(join(cached, 'gitleaks')), false);
  // 받아 둔 묶음이 맞으면 받지 않고, 옆에 있던 낡은 실행 파일은 묶음의 것으로 덮는다
  const reuse = tempDir('gitleaks-fetch-reuse-');
  writeFileSync(join(reuse, 'gitleaks_8.9.10_linux_x64.tar.gz'), ARCHIVE);
  writeFileSync(join(reuse, 'gitleaks'), '낡은-실행-파일');
  const again = await fetchGitleaks({ out: reuse, arch: 'x64', pins: testPins(hash(ARCHIVE)), download: async () => assert.fail('받지 않는다') });
  assert.equal(readFileSync(again.bin, 'utf8'), 'ELF-가짜-실행-파일');
  // https가 아니거나 표에 없는 아키텍처, 64자리가 아닌 해시는 받지 않는다
  await assert.rejects(fetchGitleaks({ out: tempDir('g-'), arch: 'x64', pins: { ...PINS, gitleaks: { version: '1', assets: { x64: { url: 'http://example.invalid/a.tar.gz', sha256: hash(ARCHIVE) } } } }, download: async () => ARCHIVE }), /https/);
  await assert.rejects(fetchGitleaks({ out: tempDir('g-'), arch: 'ia32', download: async () => ARCHIVE }), /ia32/);
  await assert.rejects(fetchGitleaks({ out: tempDir('g-'), arch: 'x64', pins: testPins('abc'), download: async () => ARCHIVE }), /64자리/);
  // 묶음에 실행 파일이 없거나 둘이거나 일반 파일이 아니면 실패한다
  assert.throws(() => extractTarMember(tar([['README.md', 'x']]), 'gitleaks'), /없다/);
  assert.throws(() => extractTarMember(tar([['gitleaks', 'a'], ['./gitleaks', 'b']]), 'gitleaks'), /2개/);
  assert.throws(() => extractTarMember(tar([['gitleaks', '', '5']]), 'gitleaks'), /일반 파일/);
});

test('[ASVS v5.0.0-13.3.1] 고정 표는 판과 주소가 맞고 SHA-256은 64자리 16진, Trivy 이미지는 @sha256 다이제스트다', () => {
  assert.equal(PINS.gitleaks.version, '8.30.1');
  assert.deepEqual(Object.keys(PINS.gitleaks.assets).sort(), ['arm64', 'x64']);
  for (const [arch, a] of Object.entries(PINS.gitleaks.assets)) {
    assert.equal(a.url, `https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_linux_${arch}.tar.gz`);
    assert.match(a.sha256, /^[0-9a-f]{64}$/);
  }
  // ADR-0263 결정 1의 값
  assert.equal(PINS.gitleaks.assets.x64.sha256, '551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb');
  assert.equal(PINS.gitleaks.assets.arm64.sha256, 'e4a487ee7ccd7d3a7f7ec08657610aa3606637dab924210b3aee62570fb4b080');
  assert.equal(PINS.trivy.version, '0.76.1');
  assert.match(PINS.trivy.digest, /^sha256:[0-9a-f]{64}$/);
  assert.equal(`${PINS.trivy.image}@${PINS.trivy.digest}`, TRIVY);
  assert.ok(Object.isFrozen(PINS) && Object.isFrozen(PINS.gitleaks.assets.x64) && Object.isFrozen(PINS.trivy));
});

test('[ASVS v5.0.0-13.3.1] gitleaks 인자에 설정 파일·무시 파일·--redact·누출 종료 코드가 있고 지금 커밋에서 닿는 전체 이력을 본다', () => {
  assert.deepEqual(gitleaksHistoryArgs({ config: 'c.toml', ignore: 'ig', sarif: 'out.sarif', repo: '.' }), [
    'git',
    '--config', 'c.toml',
    '--report-format', 'sarif',
    '--report-path', 'out.sarif',
    '--redact',
    '--exit-code', '99',
    '--no-banner',
    '--no-color',
    '--ignore-gitleaks-allow',
    '--gitleaks-ignore-path', 'ig',
    '--log-opts', '--full-history -m HEAD',
    '.',
  ]);
  // 예약 실행은 모든 가지·태그(--all)를, 모든 실행은 병합 커밋의 차이(-m)까지 본다(devops §4.4 '리뷰 뒤 더한 규칙' ⑤)
  const all = gitleaksHistoryArgs({ config: 'c.toml', ignore: 'ig', sarif: 'out.sarif', repo: '.', allRefs: true });
  assert.equal(all[all.indexOf('--log-opts') + 1], '--full-history -m --all');
  assert.deepEqual(all.filter((a, i) => all[i - 1] !== '--log-opts'), gitleaksHistoryArgs({ config: 'c.toml', ignore: 'ig', sarif: 'out.sarif', repo: '.' }).filter((a, i, xs) => xs[i - 1] !== '--log-opts'));
  // 미끼는 같은 설정·가림·종료 코드로 폴더를 본다
  assert.deepEqual(gitleaksDecoyArgs({ config: 'c.toml', sarif: 'd.sarif', dir: '/tmp/decoy' }), ['dir', '--config', 'c.toml', '--report-format', 'sarif', '--report-path', 'd.sarif', '--redact', '--exit-code', '99', '--no-banner', '--no-color', '--ignore-gitleaks-allow', '/tmp/decoy']);
  // 기본 설정·무시 파일은 tools/ci의 것이다
  const def = gitleaksHistoryArgs({ sarif: 's' });
  assert.equal(def[def.indexOf('--config') + 1], join(HERE, 'gitleaks.toml'));
  assert.equal(def[def.indexOf('--gitleaks-ignore-path') + 1], join(HERE, 'gitleaks-ignore'));
});

/** 가짜 gitleaks: 미끼 단계(dir)와 이력 단계(git)를 기록하고 정해 준 대로 결과를 쓴다 */
function fakeGitleaks({ decoyStatus = 99, decoyRule = 'github-pat', historyStatus = 0 } = {}) {
  const calls = [];
  const run = (bin, args) => {
    calls.push(args[0]);
    const sarif = args[args.indexOf('--report-path') + 1];
    if (args[0] === 'dir') {
      const dir = args.at(-1);
      const body = readFileSync(join(dir, 'settings.js'), 'utf8');
      calls.push(new RegExp(`'${'gh'}${'p_'}[0-9A-Za-z]{36}'`).test(body) ? '미끼 꼴 맞음' : '미끼 꼴 틀림');
      if (decoyRule !== null) writeFileSync(sarif, JSON.stringify({ runs: [{ tool: { driver: { name: 'gitleaks' } }, results: [{ ruleId: decoyRule }] }] }));
      return { status: decoyStatus };
    }
    writeFileSync(sarif, JSON.stringify({ runs: [{ tool: { driver: { name: 'gitleaks' } }, results: [] }] }));
    return { status: historyStatus };
  };
  return { run, calls };
}

test('[ASVS v5.0.0-13.3.1] 실행 때 만든 미끼 비밀을 못 찾으면 이력 검사 전에 실패한다', () => {
  const setup = () => {
    const repo = tempDir('gitleaks-repo-');
    const work = join(tempDir('gitleaks-work-'), 'w');
    return { repo, work, sarif: join(repo, 'h.sarif') };
  };
  // 미끼를 찾으면 이력을 보고 그 종료 코드를 돌려준다. 미끼 폴더는 지운다
  const a = setup();
  const okRun = fakeGitleaks({ historyStatus: 99 });
  assert.equal(runGitleaks({ bin: 'gitleaks', ...a, run: okRun.run }), 99);
  assert.deepEqual(okRun.calls, ['dir', '미끼 꼴 맞음', 'git']);
  assert.equal(existsSync(a.work), false);
  // 미끼마다 값이 달라진다(실행 때 만든다)
  assert.notEqual(decoySecret(), decoySecret());
  // 미끼를 못 찾은 경우: 종료 코드 0, 다른 규칙만 걸림, 보고서 없음, 누출 아닌 오류
  for (const [what, o] of [
    ['종료 코드 0', { decoyStatus: 0 }],
    ['다른 규칙', { decoyRule: 'generic-api-key' }],
    ['보고서 없음', { decoyRule: null }],
    ['오류 종료', { decoyStatus: 1 }],
  ]) {
    const s = setup();
    const f = fakeGitleaks(o);
    assert.throws(() => runGitleaks({ bin: 'gitleaks', ...s, run: f.run }), DecoyError, what);
    assert.equal(f.calls.includes('git'), false, `${what}: 이력을 보지 않는다`);
  }
  // 설정이 기본 규칙을 잇지 않거나 무시 목록이 틀리면 미끼도 돌리지 않고 실패한다
  const c = setup();
  const badConfig = join(c.repo, 'bad.toml');
  writeFileSync(badConfig, '[extend]\nuseDefault = false\n');
  const f1 = fakeGitleaks();
  assert.throws(() => runGitleaks({ bin: 'gitleaks', ...c, config: badConfig, run: f1.run }), /useDefault/);
  assert.deepEqual(f1.calls, []);
  // 저장소 뿌리의 .gitleaksignore(gitleaks가 스스로 읽는 무시 목록)가 있으면 실패한다
  const d = setup();
  writeFileSync(join(d.repo, '.gitleaksignore'), `${'a'.repeat(40)}:x.ts:generic-api-key:1\n`);
  const f2 = fakeGitleaks();
  assert.throws(() => runGitleaks({ bin: 'gitleaks', ...d, run: f2.run }), /\.gitleaksignore/);
  assert.deepEqual(f2.calls, []);
});

test('[ASVS v5.0.0-13.3.1] gitleaks 설정은 기본 규칙을 잇고, 허용 목록마다 까닭이 있으며 모든 파일·폴더 통째를 가리키는 꼴이 없다', () => {
  const real = readFileSync(join(HERE, 'gitleaks.toml'), 'utf8');
  assert.deepEqual(gitleaksConfigProblems(real), []);
  const good = "[extend]\nuseDefault = true\n\n[[allowlists]]\ndescription = '''시험 벡터의 공개 값이라 비밀이 아니다'''\ncondition = 'AND'\npaths = ['''^packages/a/test/v\\.json$''']\nregexes = [\n  '''^[0-9a-f]{64}$''',\n]\n";
  assert.deepEqual(gitleaksConfigProblems(good), []);
  const cases = [
    ['기본 규칙 끔', good.replace('useDefault = true', 'useDefault = false'), /useDefault/],
    ['기본 규칙 없음', good.replace('[extend]\nuseDefault = true\n', ''), /useDefault/],
    ['규칙 끄기', good.replace('useDefault = true', "useDefault = true\ndisabledRules = ['generic-api-key']"), /disabledRules/],
    ['사용자 규칙', `${good}\n[[rules]]\nid = 'x'\n`, /\[\[rules\]\]/],
    ['까닭 없음', good.replace(/description = .*\n/, ''), /까닭/],
    ['까닭 짧음', good.replace(/description = .*\n/, "description = '오탐'\n"), /까닭/],
    ['모든 경로', good.replace('^packages/a/test/v\\.json$', '.*'), /모든 파일/],
    ['모든 경로(^.+$)', good.replace('^packages/a/test/v\\.json$', '^.+$'), /모든 파일/],
    ['모든 값', good.replace('^[0-9a-f]{64}$', '.*'), /모든 글자/],
    ['경로만', good.replace(/regexes = \[\n.*\n\]\n/, ''), /경로만/],
    ['경로와 OR', good.replace("condition = 'AND'\n", ''), /AND/],
    ['커밋 통째', good.replace("condition = 'AND'", "condition = 'AND'\ncommits = ['abc']"), /커밋/],
    ['모르는 키', good.replace("condition = 'AND'", "condition = 'AND'\nregexTargets = 'line'"), /모르는 키/],
  ];
  for (const [what, text, re] of cases) {
    const p = gitleaksConfigProblems(text);
    assert.ok(p.some((m) => re.test(m)), `${what}: ${JSON.stringify(p)}`);
  }
});

test('[ASVS v5.0.0-13.3.1] gitleaks 허용 블록은 targetRules가 있고(경로와 AND면 예외) 값 꼴은 ^…$로 묶으며 넓은 꼴·짧은 stopwords를 받지 않는다(리뷰가 찾은 일곱 꼴과 M25)', () => {
  const base = "[extend]\nuseDefault = true\n\n[[allowlists]]\ndescription = '''오탐을 받는 까닭이 여기에 있다'''\n";
  const ok = `${base}targetRules = ['generic-api-key']\nregexes = ['''^(?:cancel\\-0001|refund\\-0002)$''', '''(?i)^tok_[0-9a-f]{16}$''']\nstopwords = ['notasecret-v1']\n`;
  assert.deepEqual(gitleaksConfigProblems(ok), []);
  const cases = {
    // 리뷰 probe3의 일곱 꼴
    stopword_a: [`${base}targetRules = ['aws-access-token']\nstopwords = ['a']\n`, /stopwords.*8자/],
    stopword_any_rule: [`${base}stopwords = ['e']\n`, /targetRules/],
    regex_w: [`${base}targetRules = ['aws-access-token', 'generic-api-key', 'private-key']\nregexes = ['''\\w''']\n`, /\^…\$/],
    regex_dotq: [`${base}targetRules = ['generic-api-key']\nregexes = ['''.*?''']\n`, /넓은 꼴|\^…\$/],
    regex_class: [`${base}targetRules = ['generic-api-key']\nregexes = ['''[\\s\\S]''']\n`, /넓은 꼴|\^…\$/],
    path_services_and_w: [`${base}condition = 'AND'\npaths = ['''^services/''']\nregexes = ['''[A-Za-z]''']\n`, /\^…\$/],
    regexTarget_line: [`${base}regexTarget = 'line'\ntargetRules = ['aws-access-token']\nregexes = ['''=''']\n`, /\^…\$/],
    // 묶어도 넓은 꼴, (?i)를 떼고 본다(M25), 맨 위 |로 묶음을 빠져나가는 꼴
    anchored_dotstar: [`${base}targetRules = ['generic-api-key']\nregexes = ['''^.*$''']\n`, /넓은 꼴/],
    ci_dotstar_m25: [`${base}targetRules = ['generic-api-key']\nregexes = ['''(?i)^.*$''']\n`, /넓은 꼴/],
    lazy: [`${base}targetRules = ['generic-api-key']\nregexes = ['''^.*?$''']\n`, /넓은 꼴/],
    any_class: [`${base}targetRules = ['generic-api-key']\nregexes = ['''^[\\s\\S]+$''']\n`, /넓은 꼴/],
    not_space: [`${base}targetRules = ['generic-api-key']\nregexes = ['''^\\S+$''']\n`, /넓은 꼴/],
    word: [`${base}targetRules = ['generic-api-key']\nregexes = ['''^tok_\\w+$''']\n`, /넓은 꼴/],
    open_count: [`${base}targetRules = ['generic-api-key']\nregexes = ['''^.{1,}$''']\n`, /넓은 꼴/],
    alternation: [`${base}targetRules = ['generic-api-key']\nregexes = ['''^x|.*$''']\n`, /\|/],
    no_rules_regex: [`${base}regexes = ['''^[0-9a-f]{64}$''']\n`, /targetRules/],
    line_target_wide: [`${base}regexTarget = 'line'\ntargetRules = ['generic-api-key']\nregexes = ['''^.*key.*$''']\n`, /넓은 꼴/],
    // 다시 보기 2: 부정 글자 묶음, 상한 있는 반복, 묶음 안의 .
    neg_space: [`${base}targetRules = ['generic-api-key']\nregexes = ['''^[^\\s]+$''']\n`, /넓은 꼴/],
    class_not_space: [`${base}targetRules = ['generic-api-key']\nregexes = ['''^[\\S]+$''']\n`, /넓은 꼴/],
    bounded_not_space: [`${base}targetRules = ['generic-api-key']\nregexes = ['''^\\S{1,200}$''']\n`, /넓은 꼴/],
    bounded_dot: [`${base}targetRules = ['generic-api-key']\nregexes = ['''^.{0,500}$''']\n`, /넓은 꼴/],
    group_dot: [`${base}targetRules = ['generic-api-key']\nregexes = ['''^(?:.)*$''']\n`, /넓은 꼴/],
    group_dot_newline: [`${base}targetRules = ['generic-api-key']\nregexes = ['''^(.|\\n)*$''']\n`, /넓은 꼴/],
    neg_newline: [`${base}targetRules = ['generic-api-key']\nregexes = ['''^[^\\n]+$''']\n`, /넓은 꼴/],
    bounded_word: [`${base}targetRules = ['generic-api-key']\nregexes = ['''^\\w{1,64}$''']\n`, /넓은 꼴/],
  };
  for (const [what, [text, re]] of Object.entries(cases)) {
    const p = gitleaksConfigProblems(text);
    assert.ok(p.some((m) => re.test(m)), `${what}: ${JSON.stringify(p)}`);
  }
  // 경로와 함께 AND로 좁힌 블록은 targetRules가 없어도 된다(값 꼴은 여전히 묶는다)
  assert.deepEqual(gitleaksConfigProblems(`${base}condition = 'AND'\npaths = ['''^packages/a/test/v\\.json$''']\nregexes = ['''^[0-9a-f]{64}$''']\n`), []);
});

// ---------- W12S-07 이력에 남은 데모 서버 액션 키의 오탐 허용 블록(docs/review/plans/W12-ci-sec.md §3) ----------
// 정본: docs/devops.md §4.4 '시험·데모 값의 꼴과 도구 판' ①(이미 이력에 들어간 값은 오탐으로 보고 gitleaks.toml 허용 목록에
// 까닭·그 값 그대로의 꼴·그 값이 있는 경로(AND)로 둔다)와 같은 절 표의 비밀 탐지 줄('까닭과 좁은 경로·꼴'), '리뷰 뒤 더한 규칙' ⑤.
// 데모 키 값은 글자 그대로 두지 않고 문구 조각을 이어 그 자리에서 base64로 만든다(계획 §3 첫 줄).
const DEMO_KEY = Buffer.from(`${['peaket', 'demo', 'server', 'actions', 'key'].join('-')}--`).toString('base64');
/** 이력에서 그 값이 걸린 파일(계획 §1의 2: 실행 44900557822의 gitleaks 결과 여섯 건) */
const DEMO_KEY_FILES = ['apps/web/Dockerfile', 'apps/partner/Dockerfile', 'deploy/envs/local/demo/web.yaml', 'tools/local/demo-objects.mjs'];
/** 그 블록이 풀면 안 되는 경로(다른 앱 원본·다른 서비스 이미지·운영 값, 이웃 파일, 앞뒤에 글자가 붙은 경로) */
const NOT_DEMO_KEY_FILES = ['apps/web/src/a.ts', 'services/x/Dockerfile', 'deploy/envs/prod/web.yaml', 'deploy/envs/local/demo/partner.yaml', 'apps/web/Dockerfile.bak', 'x/apps/web/Dockerfile', 'tools/local/demo-objects.test.mjs'];
/** gitleaks 꼴을 JS 정규식으로(맨 앞 (?i)는 i 깃발로) */
const goRegex = (p) => (String(p).startsWith('(?i)') ? new RegExp(String(p).slice(4), 'i') : new RegExp(String(p)));
const demoKeyBlocks = () => {
  const values = [DEMO_KEY, DEMO_KEY.replace(/=+$/, '')];
  return readGitleaksConfig(readFileSync(join(HERE, 'gitleaks.toml'), 'utf8')).allowlists.filter((a) => (a.regexes ?? []).some((r) => values.some((v) => goRegex(r).test(v))));
};

test('W12S-07 ① 데모 서버 액션 키 값(끝 = 있든 없든)을 푸는 허용 블록이 있고 generic-api-key만·AND·그 값이 걸린 네 파일 경로로만 좁혔다', () => {
  assert.deepEqual(gitleaksConfigProblems(readFileSync(join(HERE, 'gitleaks.toml'), 'utf8')), [], 'gitleaks 설정 전체의 규칙');
  const blocks = demoKeyBlocks();
  assert.ok(blocks.length >= 1, '데모 서버 액션 키 값을 푸는 허용 블록이 없다(경로만·지문으로 풀지 않고 값 꼴로 둔다)');
  for (const a of blocks) {
    const at = `허용 블록 '${String(a.description).slice(0, 40)}…'`;
    for (const v of [DEMO_KEY, DEMO_KEY.replace(/=+$/, '')]) assert.ok(a.regexes.some((r) => goRegex(r).test(v)), `${at}이 끝 = ${v.endsWith('=') ? '있는' : '없는'} 값을 풀지 않는다`);
    assert.deepEqual(a.targetRules, ['generic-api-key'], `${at}의 targetRules`);
    assert.equal(a.condition, 'AND', `${at}의 condition(경로와 값이 함께 맞아야 푼다)`);
    assert.ok(Array.isArray(a.paths) && a.paths.length > 0, `${at}에 경로가 없다(경로 없이 값만으로 풀면 다른 파일의 같은 값도 지나간다)`);
    const hit = (f) => a.paths.some((p) => goRegex(p).test(f));
    for (const f of DEMO_KEY_FILES) assert.equal(hit(f), true, `${at}의 경로가 ${f}에 맞지 않는다`);
    for (const f of NOT_DEMO_KEY_FILES) assert.equal(hit(f), false, `${at}의 경로가 ${f}에도 맞는다(그 값이 걸린 네 파일만)`);
  }
});

test('W12S-07 ② 그 블록의 값 꼴은 그 값 그대로다(실행 때 만든 다른 32바이트 base64 키·한 글자 바꾼 값은 풀지 않는다)', () => {
  const blocks = demoKeyBlocks();
  assert.ok(blocks.length >= 1, '데모 서버 액션 키 값을 푸는 허용 블록이 없다');
  const at = 5;
  const flipped = `${DEMO_KEY.slice(0, at)}${DEMO_KEY[at] === 'A' ? 'B' : 'A'}${DEMO_KEY.slice(at + 1)}`;
  const others = [randomBytes(32).toString('base64'), randomBytes(32).toString('base64'), flipped];
  for (const a of blocks) {
    for (const v of others) {
      const wide = a.regexes.filter((r) => goRegex(r).test(v) || goRegex(r).test(v.replace(/=+$/, '')));
      assert.deepEqual(wide, [], `허용 블록의 값 꼴이 데모 값이 아닌 키도 푼다: ${JSON.stringify(wide)}`);
    }
  }
});

// ---------- CIFIXGL ① 이력에 든 가짜 웹훅 키 hex의 오탐 허용 블록(docs/review/plans/FIX-gitleaks-ql-2026-12-08.md §4) ----------
// 정본: docs/devops.md §4.4 '시험·데모 값의 꼴과 도구 판' ①(이미 이력에 들어간 값은 오탐으로 보고 gitleaks.toml 허용 목록에
// 까닭·그 값 그대로의 꼴·그 값이 있는 경로(AND)로 둔다). 걸린 곳: 커밋 163e64045의 tools/local/demo-objects.test.mjs(SHA1 꼴 소문자 16진 40자).
// 값은 글자 그대로 두지 않고 8자 조각 다섯을 이어 그 자리에서 만든다(위 DEMO_KEY와 같은 까닭, 계획 §4 첫 줄).
const GL_HEX40 = ['f0e1d2c3', 'b4a59687', '78695a4b', '3c2d1e0f', '12345678'].join('');
/** 그 값이 이력에 걸린 시험 파일 */
const GL_HEX40_TEST_FILE = 'tools/local/demo-objects.test.mjs';
/** 같은 값이 나와도 그 블록이 풀면 안 되는 경로: 시험이 아닌 여러 영역(앱·서비스·패키지·배포 값·인프라·이웃 도구 원본)과 끝에 글자가 붙은 경로(TR-1) */
const GL_HEX40_NOT_TEST_FILES = [
  'apps/web/src/a.ts',
  'services/x/src/y.ts',
  'packages/x/src/z.mjs',
  'deploy/envs/prod/x.yaml',
  'infra/x.tf',
  'tools/local/demo-objects.mjs',
  'tools/local/demo-objects.test.mjs.bak',
];
const glHex40Blocks = () =>
  readGitleaksConfig(readFileSync(join(HERE, 'gitleaks.toml'), 'utf8')).allowlists.filter((a) => (a.regexes ?? []).some((r) => goRegex(r).test(GL_HEX40)));
const GL_NO_BLOCK = '가짜 웹훅 키 hex(40자)를 푸는 허용 블록이 없다(값 꼴 그대로를 시험 경로 블록에 둔다)';

test('CIFIXGL ① ㉮㉯㉰ 설정 전체 규칙이 깨지지 않고, 가짜 웹훅 키 hex를 푸는 블록이 있으며 블록마다 generic-api-key를 겨누고 AND·경로를 갖는다', () => {
  assert.equal(GL_HEX40.length, 40, '조각을 이은 값이 40자가 아니다');
  assert.match(GL_HEX40, /^[0-9a-f]{40}$/);
  // ㉮
  assert.deepEqual(gitleaksConfigProblems(readFileSync(join(HERE, 'gitleaks.toml'), 'utf8')), [], 'gitleaks 설정 전체의 규칙');
  // ㉯ 빈 결과로 통과하지 않는다
  const blocks = glHex40Blocks();
  assert.ok(blocks.length >= 1, GL_NO_BLOCK);
  // ㉰ 기존 시험 값 블록이 jwt·stripe-access-token도 겨누므로 같음 비교가 아니라 들어 있는지를 본다
  for (const a of blocks) {
    const at = `허용 블록 '${String(a.description).slice(0, 40)}…'`;
    assert.ok(Array.isArray(a.targetRules) && a.targetRules.includes('generic-api-key'), `${at}의 targetRules에 generic-api-key가 없다: ${JSON.stringify(a.targetRules)}`);
    assert.equal(a.condition, 'AND', `${at}의 condition(경로와 값이 함께 맞아야 푼다)`);
    assert.ok(Array.isArray(a.paths) && a.paths.length > 0, `${at}에 경로가 없다(경로 없이 값만으로 풀면 시험이 아닌 파일의 같은 값도 지나간다)`);
  }
});

test('CIFIXGL ① ㉱ 그 블록의 경로 꼴은 값이 걸린 시험 파일에 맞고 시험이 아닌 여러 영역의 파일(tools/local/demo-objects.mjs 포함)과 끝에 글자가 붙은 경로에는 맞지 않는다', () => {
  const blocks = glHex40Blocks();
  assert.ok(blocks.length >= 1, GL_NO_BLOCK);
  for (const a of blocks) {
    const at = `허용 블록 '${String(a.description).slice(0, 40)}…'`;
    const hit = (f) => (a.paths ?? []).some((p) => goRegex(p).test(f));
    assert.equal(hit(GL_HEX40_TEST_FILE), true, `${at}의 경로가 ${GL_HEX40_TEST_FILE}에 맞지 않는다`);
    for (const f of GL_HEX40_NOT_TEST_FILES) assert.equal(hit(f), false, `${at}의 경로가 시험이 아닌 ${f}에도 맞는다(시험 폴더·시험 파일만)`);
  }
});

test('CIFIXGL ① ㉲ 그 블록의 값 꼴은 그 값 그대로다(한 글자 바꾼 값·실행 때 만든 무작위 40자 hex 둘은 풀지 않는다)', () => {
  const blocks = glHex40Blocks();
  assert.ok(blocks.length >= 1, GL_NO_BLOCK);
  const mid = 20;
  const flipped = `${GL_HEX40.slice(0, mid)}${GL_HEX40[mid] === 'a' ? 'b' : 'a'}${GL_HEX40.slice(mid + 1)}`;
  assert.notEqual(flipped, GL_HEX40, '한 글자 바꾼 값이 원래 값과 같다');
  const others = [flipped, randomBytes(20).toString('hex'), randomBytes(20).toString('hex')];
  for (const a of blocks) {
    for (const v of others) {
      const wide = (a.regexes ?? []).filter((r) => goRegex(r).test(v));
      assert.deepEqual(wide, [], `허용 블록의 값 꼴이 그 값이 아닌 40자 hex(${v === flipped ? '한 글자 바꾼 값' : '무작위'})도 푼다: ${JSON.stringify(wide)}`);
    }
  }
});

// ---------- CIFIXF5 ③ F-01-11-s5 ops-svc 경보 웹훅 통합 시험의 가짜 값 오탐 허용(docs/review/plans/FIX-f0111s5-ci-2026-12-09.md §3.4·§4.3) ----------
// 정본: docs/devops.md §4.4 '시험·데모 값의 꼴과 도구 판' ①(이미 이력에 들어간 값은 오탐으로 보고 gitleaks.toml 허용 목록에
// 까닭·그 값 그대로의 꼴·그 값이 있는 경로(AND)로 둔다). 걸린 곳: packages/platform/test-int/alertmanager.ts의 OPS_SVC_TOKEN(커밋 f228f97ee289).
// 값은 글자 그대로 두지 않고 8자 이하 조각 넷을 이어 그 자리에서 만든다(위 GL_HEX40과 같은 까닭, 계획 §3.4).
const OPS_HOOK_VALUE = ['s5-ops-', 'svc-7c3e', '9a1f5b2d', '8046'].join('');
/** 그 값이 든 통합 시험 도우미 */
const OPS_HOOK_FILE = 'packages/platform/test-int/alertmanager.ts';
/** 같은 값이 나와도 그 블록이 풀면 안 되는 경로: 앱·서비스·패키지 원본·배포 값·인프라·이웃(비시험) 경로 */
const OPS_HOOK_NOT_TEST_FILES = [
  'apps/web/src/a.ts',
  'services/x/src/y.ts',
  'packages/platform/src/z.ts',
  'packages/platform/test-int.bak/alertmanager.ts',
  'deploy/envs/prod/x.yaml',
  'infra/x.tf',
];
const opsHookBlocks = () =>
  readGitleaksConfig(readFileSync(join(HERE, 'gitleaks.toml'), 'utf8')).allowlists.filter((a) => (a.regexes ?? []).some((r) => goRegex(r).test(OPS_HOOK_VALUE)));
const OPS_HOOK_NO_BLOCK = 'ops-svc 경보 웹훅 통합 시험의 가짜 값을 푸는 허용 블록이 없다(값 꼴 그대로를 시험 경로 블록에 둔다)';

test('CIFIXF5 ③ ㉮㉯㉰ 설정 전체 규칙이 깨지지 않고, 그 가짜 값을 푸는 블록이 있으며 블록마다 generic-api-key를 겨누고 AND·경로를 갖는다', () => {
  assert.equal(OPS_HOOK_VALUE.length, 27, '조각을 이은 값이 27자(s5-ops-svc- + 16진 16자)가 아니다');
  assert.match(OPS_HOOK_VALUE, /^s5\-ops\-svc\-[0-9a-f]{16}$/);
  // ㉮
  assert.deepEqual(gitleaksConfigProblems(readFileSync(join(HERE, 'gitleaks.toml'), 'utf8')), [], 'gitleaks 설정 전체의 규칙');
  // ㉯ 빈 결과로 통과하지 않는다
  const blocks = opsHookBlocks();
  assert.ok(blocks.length >= 1, OPS_HOOK_NO_BLOCK);
  // ㉰ 기존 시험 값 블록이 jwt·stripe-access-token도 겨누므로 같음 비교가 아니라 들어 있는지를 본다
  for (const a of blocks) {
    const at = `허용 블록 '${String(a.description).slice(0, 40)}…'`;
    assert.ok(Array.isArray(a.targetRules) && a.targetRules.includes('generic-api-key'), `${at}의 targetRules에 generic-api-key가 없다: ${JSON.stringify(a.targetRules)}`);
    assert.equal(a.condition, 'AND', `${at}의 condition(경로와 값이 함께 맞아야 푼다)`);
    assert.ok(Array.isArray(a.paths) && a.paths.length > 0, `${at}에 경로가 없다(경로 없이 값만으로 풀면 시험이 아닌 파일의 같은 값도 지나간다)`);
  }
});

test('CIFIXF5 ③ ㉱ 그 블록의 경로 꼴은 값이 걸린 통합 시험 파일에 맞고, 시험이 아닌 여러 영역의 같은 값·비슷한 경로에는 맞지 않는다', () => {
  const blocks = opsHookBlocks();
  assert.ok(blocks.length >= 1, OPS_HOOK_NO_BLOCK);
  for (const a of blocks) {
    const at = `허용 블록 '${String(a.description).slice(0, 40)}…'`;
    const hit = (f) => (a.paths ?? []).some((p) => goRegex(p).test(f));
    assert.equal(hit(OPS_HOOK_FILE), true, `${at}의 경로가 ${OPS_HOOK_FILE}에 맞지 않는다`);
    for (const f of OPS_HOOK_NOT_TEST_FILES) assert.equal(hit(f), false, `${at}의 경로가 시험이 아닌 ${f}에도 맞는다(시험 폴더·시험 파일만)`);
  }
});

test('CIFIXF5 ③ ㉲ 그 블록의 값 꼴은 그 값 그대로다(한 글자 바꾼 값·같은 접두사에 무작위 16진 16자·무작위 16진 16자는 풀지 않는다)', () => {
  const blocks = opsHookBlocks();
  assert.ok(blocks.length >= 1, OPS_HOOK_NO_BLOCK);
  const at = 20;
  const flipped = `${OPS_HOOK_VALUE.slice(0, at)}${OPS_HOOK_VALUE[at] === '0' ? '1' : '0'}${OPS_HOOK_VALUE.slice(at + 1)}`;
  assert.notEqual(flipped, OPS_HOOK_VALUE, '한 글자 바꾼 값이 원래 값과 같다');
  const prefix = OPS_HOOK_VALUE.slice(0, OPS_HOOK_VALUE.length - 16);
  const others = [flipped, `${prefix}${randomBytes(8).toString('hex')}`, randomBytes(8).toString('hex')];
  for (const a of blocks) {
    for (const v of others) {
      const why = v === flipped ? '한 글자 바꾼 값' : v.startsWith(prefix) ? '같은 접두사에 무작위 16진 16자' : '무작위 16진 16자';
      const wide = (a.regexes ?? []).filter((r) => goRegex(r).test(v));
      assert.deepEqual(wide, [], `허용 블록의 값 꼴이 그 값이 아닌 값(${why})도 푼다: ${JSON.stringify(wide)}`);
    }
  }
});

// ---------- F0810GL ① F-08-10 소형 k6 시험의 가짜 공유 비밀 hex 오탐 허용(docs/review/plans/FIX-gitleaks-f0810-2026-12-16.md §4) ----------
// 정본: docs/devops.md §4.4 '시험·데모 값의 꼴과 도구 판' ①(이미 이력에 들어간 값은 오탐으로 보고 gitleaks.toml 허용 목록에
// 까닭·그 값의 꼴·그 값이 있는 경로(AND)로 둔다). 걸린 곳: 커밋 bca01bf9d816의 loadtest/test/f0810-k6-small.test.mjs(SHARED_SECRET_HEX 64자).
// 값은 글자 그대로 두지 않고 8자 조각 여덟을 이어 그 자리에서 만든다(위 GL_HEX40과 같은 까닭, 계획 §4).
const F0810_GL_HEX64 = ['8f1c4a2b', 'e05d9731', '6ac4e2b7', 'd0938f5a', '1e6b2c7d', '40f9a385', '1be7c62d', '04a9f315'].join('');
/** 새로 걸린 시험 파일과 같은 값을 이미 쓰는 시험 파일 */
const F0810_GL_FILE = 'loadtest/test/f0810-k6-small.test.mjs';
const F0810_GL_FILES = ['loadtest/test/v1.test.mjs', F0810_GL_FILE];
/** 같은 값이 나와도 그 블록이 풀면 안 되는 경로: 다른 실행·도우미 파일, 다른 시험 파일, 끝에 글자가 붙은 경로, 앱·서비스·배포 값 */
const F0810_GL_NOT_FILES = [
  'loadtest/run.mjs',
  'loadtest/lib/journey.mjs',
  'loadtest/test/other.test.mjs',
  'loadtest/test/f0810-k6-small.test.mjs.bak',
  'apps/web/src/a.ts',
  'services/x/src/y.ts',
  'deploy/envs/prod/x.yaml',
];
const f0810GlBlocks = () =>
  readGitleaksConfig(readFileSync(join(HERE, 'gitleaks.toml'), 'utf8')).allowlists.filter(
    (a) => (a.regexes ?? []).some((r) => goRegex(r).test(F0810_GL_HEX64)) && (a.paths ?? []).some((p) => goRegex(p).test(F0810_GL_FILE)),
  );
const F0810_GL_NO_BLOCK = 'loadtest/test/f0810-k6-small.test.mjs의 가짜 공유 비밀 hex(64자)를 푸는 허용 블록이 없다(값 꼴과 시험 경로를 함께 둔다)';

test('F0810GL ① ㉮㉯㉰ 설정 전체 규칙이 깨지지 않고, 새 시험 파일의 가짜 공유 비밀 hex를 푸는 블록이 있으며 블록마다 generic-api-key를 겨누고 AND·경로를 갖는다', () => {
  assert.equal(F0810_GL_HEX64.length, 64, '조각을 이은 값이 64자가 아니다');
  assert.match(F0810_GL_HEX64, /^[0-9a-f]{64}$/);
  // ㉮
  assert.deepEqual(gitleaksConfigProblems(readFileSync(join(HERE, 'gitleaks.toml'), 'utf8')), [], 'gitleaks 설정 전체의 규칙');
  // ㉯ 빈 결과로 통과하지 않는다
  const blocks = f0810GlBlocks();
  assert.ok(blocks.length >= 1, F0810_GL_NO_BLOCK);
  // ㉰ 기존 시험 값 블록은 값 꼴이 64자 hex라 shuffle 벡터 블록도 같은 꼴을 갖지만 경로가 달라 위 ㉯에서 빠진다
  for (const a of blocks) {
    const at = `허용 블록 '${String(a.description).slice(0, 40)}…'`;
    assert.ok(Array.isArray(a.targetRules) && a.targetRules.includes('generic-api-key'), `${at}의 targetRules에 generic-api-key가 없다: ${JSON.stringify(a.targetRules)}`);
    assert.equal(a.condition, 'AND', `${at}의 condition(경로와 값이 함께 맞아야 푼다)`);
    assert.ok(Array.isArray(a.paths) && a.paths.length > 0, `${at}에 경로가 없다(경로 없이 값만으로 풀면 다른 파일의 같은 값도 지나간다)`);
  }
});

test('F0810GL ① ㉱ 그 블록의 경로 꼴은 두 시험 파일에만 맞고 다른 실행·시험 파일과 시험이 아닌 경로·끝에 글자가 붙은 경로에는 맞지 않는다', () => {
  const blocks = f0810GlBlocks();
  assert.ok(blocks.length >= 1, F0810_GL_NO_BLOCK);
  for (const a of blocks) {
    const at = `허용 블록 '${String(a.description).slice(0, 40)}…'`;
    const hit = (f) => (a.paths ?? []).some((p) => goRegex(p).test(f));
    for (const f of F0810_GL_FILES) assert.equal(hit(f), true, `${at}의 경로가 ${f}에 맞지 않는다`);
    for (const f of F0810_GL_NOT_FILES) assert.equal(hit(f), false, `${at}의 경로가 ${f}에도 맞는다(두 시험 파일에만)`);
  }
});

test('F0810GL ① ㉲ 그 블록의 값 꼴은 64자 소문자 hex에만 맞는다(길이가 다르거나 hex가 아닌 글자가 든 값은 풀지 않는다)', () => {
  const blocks = f0810GlBlocks();
  assert.ok(blocks.length >= 1, F0810_GL_NO_BLOCK);
  const others = [F0810_GL_HEX64.slice(0, 63), `${F0810_GL_HEX64}0`, F0810_GL_HEX64.toUpperCase(), `g${F0810_GL_HEX64.slice(1)}`];
  for (const a of blocks) {
    for (const v of others) {
      const why = v.length !== 64 ? `길이 ${v.length}자 hex` : v === v.toUpperCase() ? '64자 대문자 hex' : '64자 hex가 아닌 글자(g)가 든 값';
      const wide = (a.regexes ?? []).filter((r) => goRegex(r).test(v));
      assert.deepEqual(wide, [], `허용 블록의 값 꼴이 64자 소문자 hex가 아닌 값(${why})도 푼다: ${JSON.stringify(wide)}`);
    }
  }
});

// ---------- F081GL ① 좌석맵 미리 받기 시험의 가짜 파일 이름 오탐 허용(docs/review/plans/FIX-gitleaks-seatmap-2026-12-17.md '시험') ----------
// 정본: docs/devops.md §4.4 '시험·데모 값의 꼴과 도구 판' ①. 걸린 곳: 커밋 e0a65970a778의 시험 고정 자료에 지어 넣은 파일 이름(13자).
// 값은 글자 그대로 두지 않고 조각을 이어 그 자리에서 만든다(위 F0810GL과 같은 까닭).
const F081_GL_NAME = ['0q1w', '2e3r', '4t5y6'].join('');
const F081_GL_FILE = 'apps/web/scripts/seat-preload.test.mjs';
/** 같은 값이 나와도 풀면 안 되는 경로: 이웃 스크립트·시험, 앞뒤에 글자가 붙은 경로, 점 자리가 다른 글자인 경로, 다른 영역 */
const F081_GL_NOT_FILES = [
  'apps/web/scripts/seat-preload.mjs',
  'apps/web/scripts/other.test.mjs',
  'apps/web/scripts/seat-preload.test.mjs.bak',
  'apps/web/scripts/seat-preload-test.mjs',
  'old/apps/web/scripts/seat-preload.test.mjs',
  'apps/partner/scripts/seat-preload.test.mjs',
  'tools/web-checks/seats/preload-lab.test.mjs',
  'services/x/test/y.test.ts',
  'deploy/envs/prod/x.yaml',
];
/** 경로를 보지 않고 값만으로 고른다: 경로 없이 풀거나 값 꼴이 넓은 블록도 여기에 든다 */
const f081GlBlocks = () =>
  readGitleaksConfig(readFileSync(join(HERE, 'gitleaks.toml'), 'utf8')).allowlists.filter((a) => (a.regexes ?? []).some((r) => goRegex(r).test(F081_GL_NAME)));
const F081_GL_ONE_BLOCK = 'apps/web/scripts/seat-preload.test.mjs의 가짜 파일 이름(13자)을 푸는 허용 블록이 정확히 하나가 아니다(그 값과 그 경로만 담은 블록 하나를 둔다)';

test('F081GL ① ㉮㉯㉰ 설정 전체 규칙이 깨지지 않고, 좌석맵 시험의 가짜 파일 이름을 푸는 블록이 정확히 하나이며 generic-api-key 하나·AND·경로 하나·값 하나만 갖는다', () => {
  assert.match(F081_GL_NAME, /^[0-9a-z]{13}$/, '조각을 이은 값이 13자가 아니다');
  const text = readFileSync(join(HERE, 'gitleaks.toml'), 'utf8');
  // ㉮ 설정 파일도 검사 대상이라 값이 글자 그대로 있으면 다시 걸린다
  assert.deepEqual(gitleaksConfigProblems(text), [], 'gitleaks 설정 전체의 규칙');
  assert.equal(text.includes(F081_GL_NAME), false, 'gitleaks.toml에 값이 글자 그대로 있다(일부 글자를 정규식 이스케이프로 적는다)');
  // ㉯
  const blocks = f081GlBlocks();
  assert.equal(blocks.length, 1, F081_GL_ONE_BLOCK);
  // ㉰ 있는 블록에 끼워 넣지 않는다. 칸 이름까지 견주어 regexTarget·stopwords로 넓히는 것도 막는다
  const [a] = blocks;
  assert.deepEqual(Object.keys(a).sort(), ['condition', 'description', 'paths', 'regexes', 'targetRules'], '블록의 칸');
  assert.deepEqual(a.targetRules, ['generic-api-key'], '그 오탐을 낸 규칙 하나만 겨눈다');
  assert.equal(a.condition, 'AND', '경로와 값이 함께 맞아야 푼다');
  assert.equal(a.paths.length, 1, `경로는 하나다: ${JSON.stringify(a.paths)}`);
  assert.equal(a.regexes.length, 1, '값 꼴은 하나다');
});

test('F081GL ① ㉱ 그 블록의 경로 꼴은 좌석맵 미리 받기 시험 파일에만 맞고 이웃 파일·앞뒤에 글자가 붙은 경로·다른 영역에는 맞지 않는다', () => {
  const blocks = f081GlBlocks();
  assert.equal(blocks.length, 1, F081_GL_ONE_BLOCK);
  const hit = (f) => (blocks[0].paths ?? []).some((p) => goRegex(p).test(f));
  assert.equal(hit(F081_GL_FILE), true, `블록의 경로가 ${F081_GL_FILE}에 맞지 않는다`);
  assert.deepEqual(F081_GL_NOT_FILES.filter(hit), [], '블록의 경로가 다른 파일에도 맞는다(그 시험 파일 하나만)');
});

test('F081GL ① ㉲ 그 블록의 값 꼴은 그 값 그대로다(어느 자리든 한 글자 바꾼 값·대문자·길이가 다른 값·무작위 13자는 풀지 않는다)', () => {
  const blocks = f081GlBlocks();
  assert.equal(blocks.length, 1, F081_GL_ONE_BLOCK);
  const swaps = [...F081_GL_NAME].flatMap((c, i) => ['0', 'z', '_'].filter((x) => x !== c).map((x) => `${F081_GL_NAME.slice(0, i)}${x}${F081_GL_NAME.slice(i + 1)}`));
  const others = [...swaps, F081_GL_NAME.toUpperCase(), F081_GL_NAME.slice(0, 12), `${F081_GL_NAME}0`, `0${F081_GL_NAME}`, randomBytes(7).toString('hex').slice(0, 13)];
  assert.equal(others.includes(F081_GL_NAME), false, '견줄 값에 원래 값이 섞였다');
  const wide = others.filter((v) => (blocks[0].regexes ?? []).some((r) => goRegex(r).test(v)));
  assert.equal(wide.length, 0, `블록의 값 꼴이 그 값이 아닌 값 ${wide.length}개도 푼다`);
});

test('[ASVS v5.0.0-13.3.1] 지문 무시 목록의 줄마다 이슈 번호와 교체한 날을 단 주석이 앞에 있다', () => {
  assert.deepEqual(gitleaksIgnoreProblems(readFileSync(join(HERE, 'gitleaks-ignore'), 'utf8')), []);
  const fp = `${'0123456789abcdef'.repeat(2)}01234567:services/a/src/x.ts:generic-api-key:12`;
  assert.deepEqual(gitleaksIgnoreProblems(`# 머리\n\n# #123 2026-11-09 결제사 시험 키를 폐기·재발급했다\n${fp}\n`), []);
  for (const [what, text] of [
    ['주석 없음', `# 머리\n\n${fp}\n`],
    ['날짜 없음', `# #123 결제사 시험 키\n${fp}\n`],
    ['이슈 없음', `# 2026-11-09 결제사 시험 키\n${fp}\n`],
    ['주석이 빈 줄 너머', `# #123 2026-11-09 결제사 시험 키\n\n${fp}\n`],
    ['한 주석에 두 줄', `# #123 2026-11-09 결제사 시험 키\n${fp}\n${fp.replace(':12', ':13')}\n`],
    ['지문 꼴', '# #123 2026-11-09 무엇\nabc:x.ts\n'],
  ]) {
    assert.ok(gitleaksIgnoreProblems(text).length > 0, what);
  }
});

test('[ASVS v5.0.0-13.3.1] 이미지 비밀 검사는 다이제스트 고정 Trivy를 네트워크 없이 secret 검사만, 자료·규칙을 받지 않는 인자로 돌린다', () => {
  const input = join(tempDir('trivy-in-'), 'v0-monolith-amd64.oci.tar');
  const cfg = join(HERE, 'trivy-secret.yaml');
  const args = trivyImageArgs({ input, secretConfig: cfg });
  assert.deepEqual(args, [
    'run', '--rm', '--network', 'none',
    '-v', `${dirname(input)}:/in:ro`,
    '-v', `${cfg}:/cfg/trivy-secret.yaml:ro`,
    TRIVY,
    'image', '--input', '/in/v0-monolith-amd64.oci.tar',
    '--scanners', 'secret',
    '--secret-config', '/cfg/trivy-secret.yaml',
    '--skip-db-update', '--skip-java-db-update', '--offline-scan',
    '--skip-check-update', '--skip-version-check', '--disable-telemetry', '--quiet',
    '--format', 'sarif',
  ]);
  // 기본 비밀 규칙 설정은 tools/ci의 것이다
  assert.ok(trivyImageArgs({ input }).includes(`${cfg}:/cfg/trivy-secret.yaml:ro`));
});

test('[ASVS v5.0.0-13.3.1] Trivy 비밀 규칙 설정은 허용 규칙만 두고 규칙마다 까닭과 좁은 경로·꼴이 있다', { skip: !YAML && 'yaml 패키지가 없다(pnpm install 전)' }, () => {
  const problems = (text) => {
    const doc = YAML.parse(text) ?? {};
    const out = [];
    for (const k of Object.keys(doc)) if (k !== 'allow-rules' && k !== 'disable-allow-rules') out.push(`모르는 키: ${k}`);
    if (!Array.isArray(doc['allow-rules'])) out.push('allow-rules 목록이 없다');
    // Trivy 0.76.1 내장 허용 규칙(pkg/fanal/secret/builtin-allow-rules.go) 13개를 모두 끈다(devops §4.4 '리뷰 뒤 더한 규칙' ④)
    const builtin = ['dist-info', 'tests', 'examples', 'vendor', 'usr-dirs', 'locale-dir', 'markdown', 'node.js', 'golang', 'python', 'rubygems', 'wordpress', 'anaconda-log'];
    const off = doc['disable-allow-rules'] ?? [];
    for (const id of builtin) if (!off.includes(id)) out.push(`내장 허용 규칙을 끄지 않았다: ${id}`);
    for (const r of doc['allow-rules'] ?? []) {
      if (typeof r?.id !== 'string' || r.id === '') out.push('id가 없다');
      if (typeof r?.description !== 'string' || r.description.trim().length < 10) out.push(`${r?.id}: 까닭이 없다`);
      if (!r?.path && !r?.regex) out.push(`${r?.id}: 경로·꼴이 없다`);
      for (const p of [r?.path, r?.regex].filter(Boolean)) if (/^\^?\.?[*+]?\$?$|^\^?\.\*\$?$/.test(p)) out.push(`${r?.id}: ${p}는 모두를 가리킨다`);
    }
    return out;
  };
  assert.deepEqual(problems(readFileSync(join(HERE, 'trivy-secret.yaml'), 'utf8')), []);
  assert.ok(problems('allow-rules: []\n').some((m) => m.includes('usr-dirs')), '내장 허용 규칙을 켜 둔 설정');
  assert.ok(problems(`disable-allow-rules: [${TRIVY_BUILTIN_ALLOW_RULES.filter((id) => id !== 'tests').join(', ')}]\nallow-rules: []\n`).some((m) => m.includes('tests')), '하나 빠짐');
  assert.ok(problems('disable-rules: [aws-access-key-id]\nallow-rules: []\n').some((m) => m.includes('disable-rules')), '규칙 끄기');
  assert.ok(problems('enable-builtin-rules: [github-pat]\nallow-rules: []\n').length > 0, '내장 규칙 고르기');
  assert.ok(problems('allow-rules:\n  - id: x\n    path: .*\n    description: 모든 파일을 허용하는 잘못된 규칙\n').length > 0, '모든 경로');
  assert.ok(problems('allow-rules:\n  - id: x\n    path: ^usr/lib/node_modules/a/test\n').length > 0, '까닭 없음');
});

test('trivy-config는 다이제스트 고정 이미지를 네트워크 없이 읽기 전용으로 띄우고 --skip-check-update로 정본의 대상만 본다(deploy/local·tools·loadtest 뺌)', () => {
  // 정본의 대상(ADR-0263 결정 7): infra/, deploy/(deploy/local 뺌), 운영 이미지 Dockerfile(services/, packages/platform/template)
  assert.deepEqual(
    IAC_TARGETS.map((t) => [t.path, t.skipDirs ?? [], t.scanners ?? null]),
    [
      ['infra', [], null],
      ['deploy', ['deploy/local'], null],
      ['services', [], ['dockerfile']],
      ['packages/platform/template', [], ['dockerfile']],
      ['deploy/charts', [], null],
      ['deploy/charts', [], null],
    ],
  );
  // 공용 차트는 CI 값 파일 하나로, 그리고 HPA·KEDA처럼 함께 켜지 못하는 템플릿을 위해 덧씌운 값 파일로 한 번 더 그린다(뒤 파일이 이긴다)
  assert.deepEqual(IAC_TARGETS.filter((t) => t.path === 'deploy/charts').map((t) => [t.name, t.helmValues]), [
    ['chart-ci', ['tools/ci/trivy-chart-values.yaml']],
    ['chart-ci-keda', ['tools/ci/trivy-chart-values.yaml', 'tools/ci/trivy-chart-values-keda.yaml']],
  ]);
  assert.equal(IAC_TARGETS.some((t) => /^(tools|loadtest)(\/|$)/.test(t.path) || t.path === '.' || t.path === 'packages/platform'), false);
  assert.deepEqual(new Set(IAC_TARGETS.map((t) => t.name)).size, IAC_TARGETS.length, '대상 이름(결과 파일 이름)이 겹치지 않는다');
  const repo = tempDir('trivy-repo-');
  const deploy = IAC_TARGETS.find((t) => t.path === 'deploy');
  assert.deepEqual(trivyConfigArgs({ repo, target: deploy }), [
    'run', '--rm', '--network', 'none', '-v', `${repo}:/src:ro`, TRIVY,
    'config', '--skip-check-update', '--skip-version-check', '--disable-telemetry', '--quiet', '--format', 'sarif',
    '--skip-dirs', '**/node_modules',
    '--skip-dirs', '/src/deploy/local',
    '--helm-values', '/src/deploy/envs/local/v0-monolith.yaml',
    '/src/deploy',
  ]);
  for (const t of IAC_TARGETS) {
    const a = trivyConfigArgs({ repo, target: t });
    assert.equal(a.at(-1), `/src/${t.path}`);
    assert.ok(a.includes(`${repo}:/src:ro`) && a.includes('--skip-check-update') && a.join(' ').includes('--network none'), t.path);
    // 차트 값 파일은 저장소에 있어야 한다(없으면 차트를 건너뛴다)
    for (const v of t.helmValues ?? []) assert.ok(existsSync(join(HERE, '..', '..', v)), v);
  }
  // 대상이 없거나 빈 폴더(붙이는 자리가 틀림)면 결과 없이 통과하지 않게 먼저 막는다. 저장소에는 다 있다
  assert.deepEqual(missingIacTargets(join(HERE, '..', '..')), []);
  const empty = tempDir('trivy-empty-');
  const missing = missingIacTargets(empty);
  // 대상 폴더마다 하나, 값 파일 칸마다 하나(v0 배포 값, chart-ci 하나, chart-ci-keda 둘)
  assert.equal(missing.length, IAC_TARGETS.length + 4, JSON.stringify(missing));
  assert.ok(missing.some((m) => m.includes('deploy/envs/local/v0-monolith.yaml')));
  assert.ok(missing.every((m) => !m.includes('비었다')));
  // 빈 폴더 분기: 대상 폴더는 있는데 비면 막는다(M24 뒤 독립 검사가 짚은 분기)
  const partial = tempDir('trivy-partial-');
  for (const t of IAC_TARGETS) mkdirSync(join(partial, t.path), { recursive: true });
  for (const t of IAC_TARGETS.filter((x) => x.path !== 'infra')) writeFileSync(join(partial, t.path, 'x.txt'), 'x');
  for (const v of IAC_TARGETS.flatMap((t) => t.helmValues ?? [])) {
    mkdirSync(dirname(join(partial, v)), { recursive: true });
    writeFileSync(join(partial, v), 'name: x\n');
  }
  assert.deepEqual(missingIacTargets(partial), ['설정 검사 대상 폴더가 비었다: infra']);
});

test('저장소 파일에 이 도구가 만드는 미끼나 비밀 꼴 글자가 남지 않는다', () => {
  // 미끼는 실행 때만 만들고 지운다. 시험·설정 파일에 GitHub 토큰 꼴 글자가 없다
  const token = new RegExp(`${'gh'}${'p_'}[0-9A-Za-z]{36}`);
  for (const f of ['scan-tools.mjs', 'scan-tools.test.mjs', 'scan-gate.mjs', 'scan-gate.test.mjs', 'gitleaks.toml', 'gitleaks-ignore', 'trivy-secret.yaml']) {
    assert.equal(token.test(readFileSync(join(HERE, f), 'utf8')), false, f);
  }
});

// ---------- 리뷰 뒤 더한 규칙 ③④(docs/devops.md §4.4, ADR-0263 결정 13) ----------

test('IaC 대상 안의 Trivy 줄 안 무시 주석(trivy:ignore·tfsec:ignore)을 찾아 설정 검사를 막는다(대상 밖·deploy/local·Dockerfile 아닌 서비스 파일은 보지 않는다)', () => {
  const repo = tempDir('trivy-ignore-');
  const put = (p, text) => {
    mkdirSync(dirname(join(repo, p)), { recursive: true });
    writeFileSync(join(repo, p), text);
  };
  put('infra/stacks/a/main.tf', 'resource "x" "y" {\n  #trivy:ignore:GIT-0001\n  visibility = "public"\n}\n');
  put('deploy/charts/c/templates/d.yaml', 'kind: Deployment\n# tfsec:ignore:KSV-0014\n');
  put('services/a-svc/Dockerfile', 'FROM scratch\n# trivy:ignore:DS-0002\n');
  put('packages/platform/template/Dockerfile', 'FROM scratch\nUSER node\n');
  // 보지 않는 곳: Dockerfile만 보는 대상의 다른 파일, deploy/local, node_modules, 대상 밖
  put('services/a-svc/src/notes.ts', '// trivy:ignore:DS-0002 설명 글\n');
  put('deploy/local/kind.yaml', '# trivy:ignore:KSV-0001\n');
  put('infra/node_modules/x/main.tf', '#trivy:ignore:GIT-0001\n');
  put('tools/ci/x.mjs', '// trivy:ignore\n');
  put('tools/ci/trivy-chart-values.yaml', 'name: x # tfsec:ignore:KSV-0001\n');
  assert.deepEqual(findInlineIgnores(repo), [
    'deploy/charts/c/templates/d.yaml:2',
    'infra/stacks/a/main.tf:2',
    'services/a-svc/Dockerfile:2',
    'tools/ci/trivy-chart-values.yaml:1',
  ]);
  // 저장소에는 없다
  assert.deepEqual(findInlineIgnores(join(HERE, '..', '..')), []);
});

/** Trivy 설정 검사 SARIF 한 벌(대상 폴더 기준 경로와 규칙 등급) */
const trivySarif = (dir, results) =>
  JSON.stringify({
    runs: [
      {
        tool: { driver: { name: 'Trivy', rules: [...new Set(results.map(([id, , sev]) => `${id}|${sev}`))].map((k) => ({ id: k.split('|')[0], properties: { 'security-severity': k.split('|')[1] } })) } },
        results: results.map(([id, uri]) => ({ ruleId: id, locations: [{ physicalLocation: { artifactLocation: { uri, uriBaseId: 'ROOTPATH' }, region: { startLine: 1 } } }] })),
        originalUriBaseIds: { ROOTPATH: { uri: `file:///src/${dir}/` } },
      },
    ],
  });

test('Trivy 설정 검사는 미끼(높음이 나와야 할 Dockerfile·Terraform)를 같은 인자로 먼저 돌려 높음이 없으면 대상을 보지 않고 실패한다', () => {
  // 미끼 판정: 미끼 파일마다 등급 7.0 이상 결과가 하나라도 있어야 한다
  const all3 = [['DS-0002', 'Dockerfile', '8.0'], ['GIT-0001', 'main.tf', '9.5'], ['KSV-0017', 'chart/templates/pod.yaml', '8.0']];
  assert.deepEqual(configDecoyProblems(trivySarif('decoy', all3)), []);
  assert.ok(configDecoyProblems(trivySarif('decoy', all3.filter(([, f]) => f !== 'main.tf'))).some((m) => m.includes('main.tf')));
  assert.ok(configDecoyProblems(trivySarif('decoy', [['DS-0026', 'Dockerfile', '2.0'], ['GIT-0001', 'main.tf', '6.9'], ['KSV-0017', 'chart/templates/pod.yaml', '8.0']])).length === 2);
  // 차트를 그리지 못하면(값 파일을 못 읽음, required·fail) Trivy는 차트를 건너뛰고 결과 없이 끝난다. 그때 막는다(다시 보기 1)
  assert.ok(configDecoyProblems(trivySarif('decoy', all3.slice(0, 2))).some((m) => m.includes('chart/templates/pod.yaml')));
  // 미끼 차트는 값 파일이 있어야만 그려지고(required), 그 값이 권한 상승 컨테이너를 켠다
  assert.match(CONFIG_DECOY.files['chart/templates/pod.yaml'], /required /);
  assert.match(CONFIG_DECOY.files['chart/templates/pod.yaml'], /privileged/);
  assert.match(CONFIG_DECOY.files['chart-values.yaml'], /privileged: true/);
  assert.deepEqual(CONFIG_DECOY.target.helmValues, ['decoy/chart-values.yaml']);
  assert.ok(configDecoyProblems('').length > 0);
  // 실행: 미끼가 먼저 돌고 같은 인자(이미지·네트워크 없음·읽기 전용·--skip-check-update)를 쓴다. 높음이 없으면 대상은 돌지 않는다
  const repo = join(HERE, '..', '..');
  for (const [what, decoyOut, expectTargets] of [
    ['미끼 찾음', trivySarif('decoy', [['DS-0002', 'Dockerfile', '8.0'], ['GIT-0001', 'main.tf', '9.5'], ['KSV-0017', 'chart/templates/pod.yaml', '8.0']]), true],
    ['미끼 못 찾음', trivySarif('decoy', [['DS-0026', 'Dockerfile', '2.0']]), false],
  ]) {
    const calls = [];
    const docker = (args) => {
      calls.push(args);
      return Buffer.from(args.at(-1) === '/src/decoy' ? decoyOut : trivySarif('x', []));
    };
    const out = join(tempDir('trivy-run-'), 'out');
    if (expectTargets) {
      runTrivyConfig({ repo, out, docker });
      assert.equal(calls.length, IAC_TARGETS.length + 1, what);
      assert.deepEqual(readdirSync(out).sort(), IAC_TARGETS.map((t) => `${t.name}.sarif`).sort(), '미끼 결과는 판정 폴더에 두지 않는다');
    } else {
      assert.throws(() => runTrivyConfig({ repo, out, docker }), DecoyError, what);
      assert.equal(calls.length, 1, `${what}: 대상을 보지 않는다`);
    }
    const [decoy] = calls;
    assert.equal(decoy.at(-1), '/src/decoy');
    for (const a of ['--network', 'none', TRIVY, 'config', '--skip-check-update', '--format', 'sarif', '--helm-values', '/src/decoy/chart-values.yaml']) assert.ok(decoy.includes(a), a);
    assert.ok(decoy.some((a) => a.endsWith(':/src:ro')));
  }
});

/** OCI 레이아웃 묶음 tar의 blob을 다이제스트로 읽는다 */
const ociBlob = (bytes, digest) => extractTarMember(bytes, `blobs/sha256/${digest.replace(/^sha256:/, '')}`);

test('[ASVS v5.0.0-13.3.1] 이미지 비밀 검사는 실행 때 조립한 가짜 비밀을 담은 작은 OCI 묶음을 실제 묶음과 같은 꼴(OCI 레이아웃 폴더)로 풀어 같은 설정으로 먼저 검사해 못 찾으면 실제 묶음을 보지 않고 실패한다', () => {
  const dir = tempDir('trivy-image-decoy-');
  const tar = writeImageDecoy(dir);
  assert.equal(tar, join(dir, 'decoy.oci.tar'));
  // BuildKit type=oci 출력과 같은 꼴: oci-layout·index.json·blobs/sha256/<다이제스트>. 층 안에 가짜 비밀 파일(실행 때 조립)
  const bytes = readFileSync(tar);
  assert.deepEqual(JSON.parse(extractTarMember(bytes, 'oci-layout').toString('utf8')), { imageLayoutVersion: '1.0.0' });
  const index = JSON.parse(extractTarMember(bytes, 'index.json').toString('utf8'));
  assert.equal(index.schemaVersion, 2);
  assert.equal(index.manifests.length, 1);
  const manifestBytes = ociBlob(bytes, index.manifests[0].digest);
  assert.equal(`sha256:${hash(manifestBytes)}`, index.manifests[0].digest);
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  assert.equal(manifest.mediaType, 'application/vnd.oci.image.manifest.v1+json');
  const config = JSON.parse(ociBlob(bytes, manifest.config.digest).toString('utf8'));
  const layer = ociBlob(bytes, manifest.layers[0].digest);
  assert.equal(`sha256:${hash(layer)}`, manifest.layers[0].digest);
  assert.deepEqual(config.rootfs.diff_ids, [manifest.layers[0].digest]);
  const secretFile = extractTarMember(layer, 'srv/decoy/settings.env').toString('utf8');
  // 내장 허용 규칙(usr-dirs·tests)이 건너뛰는 자리 아래의 가짜 비밀: 그 규칙을 끈 설정이어야 찾는다(다시 보기 6)
  assert.match(extractTarMember(layer, 'usr/lib/peaket-decoy/test/token.env').toString('utf8'), new RegExp(`${'gh'}${'p_'}[0-9A-Za-z]{36}`));
  assert.match(secretFile, new RegExp(`^AWS_ACCESS_KEY_ID=${'AK'}${'IA'}[A-Z2-7]{16}$`, 'm'));
  assert.match(secretFile, new RegExp(`^GITHUB_TOKEN=${'gh'}${'p_'}[0-9A-Za-z]{36}$`, 'm'));
  // 미끼 판정: 두 내장 규칙(AWS 접근 키 ID, GitHub 개인 토큰)이 모두 걸려야 한다
  const at = (id, uri) => ({ ruleId: id, locations: [{ physicalLocation: { artifactLocation: { uri }, region: { startLine: 1 } } }] });
  const found = (ids, extra = [at('github-pat', '/usr/lib/peaket-decoy/test/token.env')]) =>
    JSON.stringify({ runs: [{ tool: { driver: { name: 'Trivy' } }, results: [...ids.map((id) => at(id, '/srv/decoy/settings.env')), ...extra] }] });
  assert.deepEqual(imageDecoyProblems(found(['aws-access-key-id', 'github-pat'])), []);
  assert.ok(imageDecoyProblems(found(['aws-access-key-id'], [])).some((m) => m.includes('github-pat')));
  assert.ok(imageDecoyProblems(found([], [])).length === 3);
  // 허용 경로 아래 미끼를 못 찾으면(내장 허용 규칙이 켜져 있으면) 막는다
  assert.ok(imageDecoyProblems(found(['aws-access-key-id', 'github-pat'], [])).some((m) => m.includes('usr/lib/peaket-decoy/test')));
  assert.ok(imageDecoyProblems('{').length > 0);
  // 실행: 미끼와 실제 묶음 모두 tar가 아니라 푼 OCI 레이아웃 폴더(index.json이 있는)를 --input으로 준다(Trivy 0.76.1은 OCI 묶음 tar를 열지 못한다, 첫 CI 42826751275)
  for (const [what, decoyIds, ok] of [
    ['찾음', ['aws-access-key-id', 'github-pat'], true],
    ['못 찾음', [], false],
  ]) {
    const calls = [];
    const work = tempDir('trivy-image-work-');
    const docker = (args) => {
      const input = args[args.indexOf('--input') + 1];
      const mount = args.find((a) => a.endsWith(':/in:ro')).slice(0, -':/in:ro'.length);
      const folder = join(mount, input.replace(/^\/in\//, ''));
      calls.push({ input, layout: existsSync(join(folder, 'index.json')) && existsSync(join(folder, 'oci-layout')), args });
      return Buffer.from(input.includes('decoy') ? found(decoyIds) : found([]));
    };
    const input = writeImageDecoy(join(work, 'real'));
    const sarif = join(work, 'out', 'image.sarif');
    if (ok) {
      runTrivyImage({ input, sarif, work: join(work, 'scan'), docker });
      assert.equal(calls.length, 2);
      assert.ok(existsSync(sarif));
    } else {
      assert.throws(() => runTrivyImage({ input, sarif, work: join(work, 'scan'), docker }), DecoyError, what);
      assert.equal(calls.length, 1);
      assert.equal(existsSync(sarif), false);
    }
    for (const c of calls) {
      assert.equal(c.layout, true, `${what}: ${c.input}는 OCI 레이아웃 폴더가 아니다`);
      assert.doesNotMatch(c.input, /\.tar$/, `${what}: tar를 그대로 준다`);
    }
    assert.match(calls[0].input, /decoy/);
    for (const a of ['--network', 'none', TRIVY, '--scanners', 'secret', '--secret-config', '/cfg/trivy-secret.yaml', '--skip-db-update', '--offline-scan']) assert.ok(calls[0].args.includes(a), `${what} ${a}`);
    assert.equal(existsSync(join(work, 'scan')), false, '푼 폴더는 지운다');
  }
});

test('OCI 묶음 tar 풀기는 index.json·oci-layout이 있는 레이아웃만 받고, 위로 가는 경로·절대 경로·링크·장치 항목이 있으면 풀지 않는다', () => {
  const ok = unpackOciLayout(writeImageDecoy(tempDir('oci-ok-')), join(tempDir('oci-ok-out-'), 'layout'));
  assert.ok(existsSync(join(ok, 'index.json')) && existsSync(join(ok, 'oci-layout')));
  const base = [['oci-layout', '{"imageLayoutVersion":"1.0.0"}'], ['index.json', '{"schemaVersion":2,"manifests":[]}'], ['blobs/', '', '5'], ['blobs/sha256/', '', '5']];
  for (const [what, entries, re] of [
    ['위로 가는 경로', [...base, ['../evil', 'x']], /경로/],
    ['안쪽에서 위로', [...base, ['blobs/../../evil', 'x']], /경로/],
    ['절대 경로', [...base, ['/etc/evil', 'x']], /경로/],
    ['심볼릭 링크', [...base, ['blobs/link', '', '2']], /종류/],
    ['하드 링크', [...base, ['blobs/hard', '', '1']], /종류/],
    ['index.json 없음', base.filter(([n]) => n !== 'index.json'), /index\.json/],
    ['oci-layout 없음', base.filter(([n]) => n !== 'oci-layout'), /oci-layout/],
  ]) {
    const d = tempDir('oci-bad-');
    const f = join(d, 'x.oci.tar');
    writeFileSync(f, makeTar(entries));
    const out = join(d, 'layout');
    assert.throws(() => unpackOciLayout(f, out), re, what);
    assert.equal(existsSync(join(d, 'evil')) || existsSync('/etc/evil-peaket-test'), false, what);
  }
});

test('[ASVS v5.0.0-13.3.1] 미끼 비밀은 나머지 연산 없이 고르게 뽑은 글자로 만들고 탐지 규칙 꼴(GitHub 개인 토큰 36자, AWS 접근 키 ID 16자)에 맞는다', () => {
  const pat = new RegExp(`^${'gh'}${'p_'}[0-9A-Za-z]{36}$`);
  const seen = new Set();
  for (let i = 0; i < 200; i++) {
    const s = decoySecret();
    assert.match(s, pat);
    seen.add(s);
  }
  assert.equal(seen.size, 200, '실행마다 다른 값');
  // 글자가 고르게 나온다(62자 모두, 7,200자 표본에서 어느 글자도 지나치게 많지 않다)
  const counts = new Map();
  for (const s of seen) for (const ch of s.slice(4)) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  assert.equal(counts.size, 62);
  assert.ok(Math.max(...counts.values()) < 7200 / 62 * 2, JSON.stringify([...counts]));
  // CodeQL js/biased-cryptographic-random: 안전한 난수 바이트에 나머지(%)를 쓰지 않는다
  const src = readFileSync(join(HERE, 'scan-tools.mjs'), 'utf8');
  assert.doesNotMatch(src, /randomBytes\([^)]*\)\][^\n]*%|randomBytes\([^)]*\)[^\n]*\bb\s*%/);
});
/**
 * 차트 도우미 peaket.leaderLeases와 같은 계산: service.leaderLease가 비지 않은 글이면 [글], 목록이면 그 목록, 그 밖(빈 글·없음)은 [](_helpers.tpl,
 * 갈래 1 PRF-215가 글·목록 둘 다 받게 바꿨다). 템플릿의 $leases := include "peaket.leaderLeases" . | fromJsonArray를 이것으로 푼다
 */
function leaderLeases(values) {
  const raw = values?.service?.leaderLease;
  if (typeof raw === 'string') return raw === '' ? [] : [raw];
  return Array.isArray(raw) ? raw : [];
}

/** Go 템플릿의 맨 위 if 조건(and·or·not·.Values 경로·$변수)을 값으로 계산한다 */
function templateCondition(text, values) {
  const lines = text.split(/\r?\n/);
  const vars = {};
  const get = (path) => {
    const [head, ...rest] = path.split('.');
    let v = head === '' ? { Values: values } : vars[head.replace(/^\$/, '')];
    for (const k of head === '' ? rest : rest) v = v?.[k];
    return v;
  };
  const truthy = (v) => !(v === undefined || v === null || v === false || v === 0 || v === '' || (Array.isArray(v) && v.length === 0) || (typeof v === 'object' && !Array.isArray(v) && v !== null && Object.keys(v).length === 0));
  const evalExpr = (src) => {
    const tokens = src.match(/\(|\)|[^\s()]+/g);
    let i = 0;
    const term = () => {
      const t = tokens[i++];
      if (t === '(') {
        const v = call();
        i++;
        return v;
      }
      if (t === 'and' || t === 'or' || t === 'not') {
        i--;
        return call();
      }
      return get(t);
    };
    const call = () => {
      const t = tokens[i];
      if (t === 'and' || t === 'or' || t === 'not') {
        i++;
        const args = [];
        while (i < tokens.length && tokens[i] !== ')') args.push(term());
        if (t === 'not') return !truthy(args[0]);
        return t === 'and' ? args.every(truthy) : args.some(truthy);
      }
      return term();
    };
    return call();
  };
  for (const l of lines) {
    const a = /^\{\{-?\s*(\$\w+)\s*:=\s*(.+?)\s*-?\}\}/.exec(l);
    if (a && /^include\s+"peaket\.leaderLeases"\s+\.\s*\|\s*fromJsonArray$/.test(a[2])) vars[a[1].slice(1)] = leaderLeases(values);
    else if (a && !/\|/.test(a[2])) vars[a[1].slice(1)] = evalExpr(a[2]);
    // 한 줄 안에서 fail로 끝나는 if(잘못된 값 조합을 막는 지킴 줄, 예: rollout.yaml 첫 줄)는 켜는 조건이 아니다. 그 조건은 fail 검사 표가 본다
    if (/^\{\{-?\s*if\s+.+?-?\}\}\s*\{\{-?\s*fail\b/.test(l)) continue;
    const m = /^\{\{-?\s*if\s+(.+?)\s*-?\}\}/.exec(l);
    if (m) return truthy(evalExpr(m[1]));
  }
  return null;
}

/** helm처럼 값을 덧씌운다(뒤 값이 이긴다, 사전은 키마다 내려가며 합친다) */
function chartMerge(a, b) {
  if (b === undefined) return a;
  if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) return Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map((k) => [k, chartMerge(a[k], b[k])]));
  return b;
}

/** Trivy가 공용 차트를 그리는 CI 값 묶음: deploy/charts 대상(chart-ci·chart-ci-keda)마다 차트 기본값 위에 그 대상의 값 파일을 차례로 덧씌운다 */
function ciChartValueSets() {
  const ROOT = join(HERE, '..', '..');
  const defaults = YAML.parse(readFileSync(join(ROOT, 'deploy', 'charts', 'peaket-service', 'values.yaml'), 'utf8'));
  return IAC_TARGETS.filter((t) => t.path === 'deploy/charts').map((t) => [t.name, t.helmValues.reduce((v, f) => chartMerge(v, YAML.parse(readFileSync(join(ROOT, f), 'utf8'))), defaults)]);
}

test('공용 차트는 모든 템플릿 맨 위 if 조건을 켜는 CI 값 파일로도 그린다(템플릿마다 켜진다)', { skip: !YAML && 'yaml 패키지가 없다(pnpm install 전)' }, () => {
  const ROOT = join(HERE, '..', '..');
  const chart = join(ROOT, 'deploy', 'charts', 'peaket-service');
  const merge = chartMerge;
  const defaults = YAML.parse(readFileSync(join(chart, 'values.yaml'), 'utf8'));
  const sets = ciChartValueSets();
  // 첫 묶음은 CI 값 파일 하나, 둘째는 HPA와 함께 켤 수 없는 KEDA를 켠 덧씌운 묶음이다(OPS-430)
  assert.deepEqual(sets.map(([n]) => n), ['chart-ci', 'chart-ci-keda']);
  const values = sets[0][1];
  const templates = readdirSync(join(chart, 'templates')).filter((f) => f.endsWith('.yaml'));
  assert.ok(templates.length >= 5, templates.join(','));
  for (const f of templates) {
    const text = readFileSync(join(chart, 'templates', f), 'utf8');
    const on = sets.filter(([, v]) => templateCondition(text, v) === true).map(([n]) => n);
    assert.ok(on.length > 0, `${f}: CI 값으로 켜지지 않는다(${sets.map(([n]) => n).join('·')} 어디서도)`);
    // 같은 계산이 기본값에서는 꺼지는 템플릿이 있다(계산이 늘 참은 아니다)
  }
  assert.ok(templates.some((f) => templateCondition(readFileSync(join(chart, 'templates', f), 'utf8'), defaults) === false), '기본값으로 꺼지는 템플릿이 하나도 없으면 계산을 의심한다');
  // HPA와 KEDA는 한 묶음에서 함께 켜지 않는다(차트가 렌더를 멈춘다). 첫 묶음은 HPA, 둘째 묶음은 KEDA만 켠다
  const hpa = readFileSync(join(chart, 'templates', 'hpa.yaml'), 'utf8');
  const keda = readFileSync(join(chart, 'templates', 'keda.yaml'), 'utf8');
  assert.deepEqual(sets.map(([, v]) => [templateCondition(hpa, v), templateCondition(keda, v)]), [[true, false], [false, true]]);
  // 카나리의 지킴 줄(analysis를 켜고 rollout을 끔)은 켜는 조건이 아니다: rollout만 켜도 Rollout을 그린다
  const rollout = readFileSync(join(chart, 'templates', 'rollout.yaml'), 'utf8');
  assert.equal(templateCondition(rollout, defaults), false);
  assert.equal(templateCondition(rollout, merge(defaults, { service: { rollout: { enabled: true } } })), true);
  // 카나리 분석 갈래(첫 묶음)와 카나리를 끈 Deployment의 롤링 업데이트 갈래(둘째 묶음)도 그린다
  assert.equal(values.service.rollout.enabled && values.service.rollout.analysis.enabled, true, 'chart-ci가 카나리 분석 갈래를 그리지 않는다');
  assert.equal(!sets[1][1].service.rollout.enabled && sets[1][1].service.rollingUpdate.enabled, true, 'chart-ci-keda가 롤링 업데이트 갈래를 그리지 않는다');
  // Lease 템플릿은 service.leaderLease(글이나 목록)에서 온 $leases로 켜진다: 기본값(빈 글)이면 꺼지고 글·목록이면 켜진다
  const lease = readFileSync(join(chart, 'templates', 'leader-lease.yaml'), 'utf8');
  assert.equal(templateCondition(lease, defaults), false);
  assert.equal(templateCondition(lease, merge(defaults, { service: { leaderLease: 'a-leader' } })), true);
  assert.equal(templateCondition(lease, merge(defaults, { service: { leaderLease: ['a-leader', 'b-leader'] } })), true);
  assert.equal(templateCondition(lease, merge(defaults, { service: { leaderLease: [] } })), false);
  // 새로 생긴 갈래(추가 포트·볼륨·붙일 자리, 릴레이 볼륨)도 CI 값이 채워 Trivy가 그 부분까지 그린다
  for (const [what, v] of [
    ['service.extraPorts', values.service.extraPorts],
    ['service.volumes', values.service.volumes],
    ['service.volumeMounts', values.service.volumeMounts],
    ['outboxRelay.volumes', values.outboxRelay.volumes],
    ['outboxRelay.volumeMounts', values.outboxRelay.volumeMounts],
  ]) {
    assert.ok(Array.isArray(v) && v.length > 0, `${what}를 CI 값이 채우지 않는다`);
  }
  // 차트가 필수로 묻는 값(이름·이미지 다이제스트·환경)을 채운다
  for (const [n, v] of sets) {
    assert.match(v.image.digest, /^sha256:[0-9a-f]{64}$/, n);
    assert.equal(typeof v.name, 'string', n);
    assert.ok(v.name.length > 0, n);
  }
});

test('RV-21 trivy 차트 값 파일은 externalSecret.environment를 채운다(차트가 required로 묻는다)', { skip: !YAML && 'yaml 패키지가 없다(pnpm install 전)' }, () => {
  const ROOT = join(HERE, '..', '..');
  const ci = YAML.parse(readFileSync(join(ROOT, 'tools', 'ci', 'trivy-chart-values.yaml'), 'utf8'));
  // BAT-080 RV-01·RV-21: externalsecret.yaml이 externalSecret.environment를 required로 묻고 remoteRef 경로 앞에 붙인다.
  // 이 값이 없거나 비면 scan-tools의 helm 렌더가 멈춰 차트 취약점 검사가 통째로 건너뛰어진다.
  assert.equal(typeof ci.externalSecret?.environment, 'string', 'trivy-chart-values.yaml이 externalSecret.environment를 채우지 않는다');
  assert.notEqual(ci.externalSecret.environment.trim(), '', 'trivy-chart-values.yaml의 externalSecret.environment가 비었다');
});

/** KEDA trigger 종류마다 metadata에 있어야 하는 키(keda.yaml의 $required와 같다) */
const KEDA_TRIGGER_KEYS = Object.freeze({
  cron: ['start', 'end', 'desiredReplicas', 'timezone'],
  prometheus: ['serverAddress', 'query', 'threshold'],
  kafka: ['bootstrapServers', 'consumerGroup', 'topic', 'lagThreshold'],
  redis: ['listName', 'listLength'],
});

/** 공용 차트 peaket.volumes가 어디서나 받는 볼륨 종류(docs/verification.md 3.8 공용 차트 볼륨 줄). PVC·hostPath는 조건부라 따로 본다 */
const CHART_VOLUME_KINDS = Object.freeze(['secret', 'configMap', 'emptyDir']);
/** 서비스 파드가 붙일 수 있는 PVC 이름: persistence가 켜졌으면 claimName(비우면 <name>-data), 꺼졌으면 빈 글(받지 않음) */
const chartPvcClaim = (values) => (values.service.persistence?.enabled ? (values.service.persistence.claimName || `${values.name}-data`) : '');

/** 공용 차트의 fail 조건을 값으로 계산한 표(참이면 그 fail에 걸리지 않는다). 템플릿이 켜질 때만 도는 fail은 꺼져 있으면 참이다 */
function chartFailChecks(values) {
  const isMap = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
  const s = values.service;
  const a = s.autoscaling;
  const np = s.networkPolicy;
  const internal = np.egress?.internal ?? [];
  const k = s.keda ?? {};
  const kOn = Boolean(s.enabled && k.enabled);
  const triggers = Array.isArray(k.triggers) ? k.triggers : [];
  const r = s.rollout ?? {};
  const rOn = Boolean(s.enabled && r.enabled);
  const steps = Array.isArray(r.steps) ? r.steps : [];
  const ru = s.rollingUpdate ?? {};
  const ruOn = Boolean(s.enabled && !r.enabled && ru.enabled);
  const c = s.control ?? {};
  const cOn = Boolean(c.enabled);
  const controlPort = Number(c.port);
  const p = s.pdb ?? {};
  const pOn = Boolean(s.enabled && p.enabled);
  const has = (o, key) => isMap(o) && Object.hasOwn(o, key);
  const seq = Boolean(s.legalAccessSeq?.enabled);
  const ev = values.evidence ?? {};
  const evSet = [ev.bucket, ev.kmsKeyId, ev.quarantineBucket].filter((x) => x !== undefined && x !== null && String(x) !== '').length;
  return {
    'image.digest 꼴': /^sha256:[0-9a-f]{64}$/.test(values.image.digest),
    'autoscaling.minReplicas >= 1': a.minReplicas >= 1,
    'autoscaling.maxReplicas >= minReplicas': a.maxReplicas >= a.minReplicas,
    'autoscaling.targetCPUUtilizationPercentage 1~100': a.targetCPUUtilizationPercentage >= 1 && a.targetCPUUtilizationPercentage <= 100,
    'autoscaling은 requests.cpu가 있다': Boolean(s.resources?.requests?.cpu),
    'egress.internal 칸마다 ports': internal.every((x) => Array.isArray(x.ports) && x.ports.length > 0),
    'egress.internal 칸마다 대상': internal.every((x) => x.cidrs || x.allowLinkLocalCidrs || x.namespaces || x.podLabels),
    'cidrs와 namespaces·podLabels를 섞지 않음': internal.every((x) => !(x.cidrs && (x.namespaces || x.podLabels))),
    'allowLinkLocalCidrs를 섞지 않음': internal.every((x) => !(x.allowLinkLocalCidrs && (x.cidrs || x.namespaces || x.podLabels))),
    'cidrs 꼴·길이·링크 로컬 아님': internal.flatMap((x) => x.cidrs ?? []).every((c) => /^[0-9a-fA-F:.]+\/[0-9]+$/.test(c) && Number(c.split('/')[1]) >= 8 && !/^0*169\./.test(c)),
    'PEAKET_ENV가 있다(태그 이미지가 아니면 쓰지 않지만 채운다)': Boolean(values.env.PEAKET_ENV),
    'PEAKET_ENV는 local·ci(태그 갈래의 fail)': ['local', 'ci'].includes(values.env.PEAKET_ENV),
    // peaket.leaderLeases: 글이나 목록, 이름마다 DNS-1123, 겹치지 않음
    'leaderLease는 글이나 글 목록': typeof s.leaderLease === 'string' || (Array.isArray(s.leaderLease) && s.leaderLease.every((x) => typeof x === 'string')),
    'leaderLease 이름은 DNS-1123': leaderLeases(values).every((x) => /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/.test(x)),
    'leaderLease 이름이 겹치지 않음': new Set(leaderLeases(values)).size === leaderLeases(values).length,
    // peaket.volumes(service·outboxRelay): 칸마다 name과 종류 하나, 종류는 secret·configMap·emptyDir(hostPath는 local·ci만).
    // PVC는 service.volumes에서만, service.persistence가 켜지고 claimName이 차트가 만드는 PVC 이름(persistence.claimName, 비우면 <name>-data)과 같을 때만.
    // 릴레이 파드의 PVC는 받지 않는다(docs/verification.md 3.8 공용 차트 볼륨 줄, CIFIX-2026-12-04 2.1)
    '볼륨 칸마다 name과 종류 하나(받는 종류)': [...(s.volumes ?? []).map((v) => [v, chartPvcClaim(values)]), ...(values.outboxRelay.volumes ?? []).map((v) => [v, ''])].every(([v, claim]) => {
      const kinds = Object.keys(v ?? {}).filter((x) => x !== 'name');
      return v && typeof v === 'object' && v.name && kinds.length === 1 && (CHART_VOLUME_KINDS.includes(kinds[0])
        || (kinds[0] === 'persistentVolumeClaim' && claim !== '' && v.persistentVolumeClaim?.claimName === claim)
        || (kinds[0] === 'hostPath' && ['local', 'ci'].includes(values.env.PEAKET_ENV)));
    }),
    // peaket.extraPorts: name은 소문자·숫자·- 15자 안, port 1~65535, 앱·관리 포트·서로와 겹치지 않음
    '추가 포트 name 꼴': (s.extraPorts ?? []).every((x) => /^[a-z]([-a-z0-9]{0,13}[a-z0-9])?$/.test(String(x.name))),
    '추가 포트 port 1~65535': (s.extraPorts ?? []).every((x) => Number(x.port) >= 1 && Number(x.port) <= 65535),
    '추가 포트가 앱·관리 포트·서로와 겹치지 않음': (() => {
      const ports = [s.port, values.managementPort, ...(s.extraPorts ?? []).map((x) => x.port)].map(Number);
      const names = ['http', 'management', ...(s.extraPorts ?? []).map((x) => String(x.name))];
      return new Set(ports).size === ports.length && new Set(names).size === names.length;
    })(),
    // 제어 포트·리더 파드 표시(F-02-8, OPS-300, ADR-0102·0131, peaket.controlChecks): 켤 때 포트는 1~65535이고
    // 앱·관리·추가 포트와 겹치지 않으며 extraPorts 이름 control을 쓰지 않는다. leaderOnly는 Lease·파드 표시와 함께 켜고,
    // worker(앱 포트·Service가 없다)는 control을 켜지 않는다. leaderPodMark는 Lease가 있어야 한다
    'control 포트 1~65535': !cOn || (controlPort >= 1 && controlPort <= 65535),
    'control 포트가 service.port와 겹치지 않음': !cOn || controlPort !== Number(s.port),
    'control 포트가 managementPort와 겹치지 않음': !cOn || controlPort !== Number(values.managementPort),
    'control 포트가 extraPorts와 겹치지 않음': !cOn || (s.extraPorts ?? []).every((x) => controlPort !== Number(x.port)),
    'extraPorts 이름 control을 쓰지 않음(control.enabled일 때)': !cOn || (s.extraPorts ?? []).every((x) => String(x.name) !== 'control'),
    'control.leaderOnly면 leaderLease가 있음': !cOn || !c.leaderOnly || leaderLeases(values).length > 0,
    'control.leaderOnly면 leaderPodMark가 켜짐': !cOn || !c.leaderOnly || Boolean(s.leaderPodMark),
    'worker.enabled면 control.enabled를 켜지 않음': !(values.worker?.enabled && cOn),
    'leaderPodMark면 leaderLease가 있음': !s.leaderPodMark || leaderLeases(values).length > 0,
    // 진단 수집(BAT-075, ADR-0303 결정 3): 메모리 한도 꼴, 힙 상한 백분율, local·ci 밖의 흉내 S3 주소·AWS 주소 환경 값, 안전 옵션을 끄는 NODE_OPTIONS
    '메모리 한도는 <정수>Mi·<정수>Gi(서비스·릴레이)': [s.resources?.limits?.memory, values.outboxRelay.resources?.limits?.memory].every((m) => /^[1-9][0-9]*(Mi|Gi)$/.test(String(m))),
    'diagnose.heapPercent 10~90': values.diagnose.heapPercent >= 10 && values.diagnose.heapPercent <= 90,
    'diagnose.s3Endpoint는 local·ci만': !values.diagnose.s3Endpoint || ['local', 'ci'].includes(values.env.PEAKET_ENV),
    'AWS_ENDPOINT_URL*·AWS_CONFIG_FILE은 local·ci만': ['local', 'ci'].includes(values.env.PEAKET_ENV) || [values.env, s.env, values.outboxRelay.env].every((e) => Object.keys(e ?? {}).every((x) => !x.startsWith('AWS_ENDPOINT_URL') && x !== 'AWS_CONFIG_FILE')),
    // 순수 선착순 시험 값(F-08-4, ADR-0459 결정 8): local·ci 밖에서는 값과 상관없이 이름이 없어야 한다
    'PEAKET_TEST_PLAIN_FIFO는 local·ci만': ['local', 'ci'].includes(values.env.PEAKET_ENV) || [values.env, s.env, values.outboxRelay.env].every((e) => !Object.hasOwn(e ?? {}, 'PEAKET_TEST_PLAIN_FIFO')),
    'NODE_OPTIONS에 안전 옵션을 끄는 값이 없다': [values.env, s.env, values.outboxRelay.env].every((e) => !/(^|\s)--(no-disable-sigusr1|no-report-exclude-env|no-report-exclude-network|no-report-on-fatalerror|inspect)(=|-|\s|$)/.test(String(e?.NODE_OPTIONS ?? '').replaceAll('_', '-'))),
    // peaket.workerChecks(BAT-220, docs/streaming.md §2.2·§2.3): 작업자 모드면 추가 포트·앱 포트 라벨·Lease가 없고 자동 확장·KEDA·카나리가 꺼져 있다
    '작업자 모드는 끔이거나, 앱 포트에 기대는 값·Lease·자동 확장·카나리가 없다': !values.worker?.enabled || (
      (s.extraPorts ?? []).length === 0
      && !(np.appFromPodLabels && Object.keys(np.appFromPodLabels).length > 0)
      && leaderLeases(values).length === 0
      && !a.enabled && !k.enabled && !r.enabled
    ),
    // 법정 seq 단일 writer(F-01-8 IR-13, peaket.servicePodTemplate): 자동 확장·카나리와 함께 켜지 않고 영속 볼륨이 있어야 한다
    'legalAccessSeq는 autoscaling과 함께 켜지 않음': !seq || !a.enabled,
    'legalAccessSeq는 rollout과 함께 켜지 않음': !seq || !r.enabled,
    'legalAccessSeq는 persistence가 있어야 함': !seq || Boolean(s.persistence?.enabled),
    // 증거 저장소(F-04-14, peaket.evidenceEnv): 버킷·KMS 키·격리 버킷은 셋을 함께 적거나 모두 비우고, 흉내 S3 주소는 local·ci만
    'evidence 버킷·KMS 키·격리 버킷은 셋 다 있거나 셋 다 없음': evSet === 0 || evSet === 3,
    'evidence.s3Endpoint는 local·ci만': !ev.s3Endpoint || ['local', 'ci'].includes(values.env.PEAKET_ENV),
    // 롤링 업데이트(F-09-11, deployment.yaml, 카나리를 끈 Deployment에서만): 둘 다 0 이상이고 둘 다 0은 아니다
    'rollingUpdate maxUnavailable·maxSurge >= 0': !ruOn || (Number(ru.maxUnavailable) >= 0 && Number(ru.maxSurge) >= 0),
    'rollingUpdate maxUnavailable·maxSurge가 둘 다 0이 아님': !ruOn || !(Number(ru.maxUnavailable) === 0 && Number(ru.maxSurge) === 0),
    // KEDA(OPS-430, keda.yaml): HPA와 함께 켜지 않고, 복제 수·주기·트리거 꼴을 지킨다
    'KEDA와 HPA를 함께 켜지 않음': !kOn || !a.enabled,
    'KEDA minReplicaCount >= 1': !kOn || Number(k.minReplicaCount) >= 1,
    'KEDA maxReplicaCount >= minReplicaCount': !kOn || Number(k.maxReplicaCount) >= Number(k.minReplicaCount),
    'KEDA pollingInterval >= 1': !kOn || Number(k.pollingInterval) >= 1,
    'KEDA cooldownPeriod >= 1': !kOn || Number(k.cooldownPeriod) >= 1,
    'KEDA triggers가 비지 않음': !kOn || triggers.length > 0,
    'KEDA trigger는 map': !kOn || triggers.every(isMap),
    'KEDA trigger type은 cron·prometheus·kafka·redis': !kOn || triggers.every((t) => Object.hasOwn(KEDA_TRIGGER_KEYS, String(t?.type))),
    'KEDA trigger metadata는 map': !kOn || triggers.every((t) => t?.metadata === undefined || t?.metadata === null || isMap(t.metadata)),
    'KEDA trigger 종류마다 metadata 필수 키': !kOn || triggers.every((t) => (KEDA_TRIGGER_KEYS[String(t?.type)] ?? []).every((key) => has(t.metadata, key))),
    'KEDA redis trigger는 address나 addressFrom': !kOn || triggers.filter((t) => t?.type === 'redis').every((t) => has(t.metadata, 'address') || has(t.metadata, 'addressFrom')),
    // PodDisruptionBudget(F-09-11, pdb.yaml): 둘 가운데 하나만, 1 이상, minAvailable은 복제 수보다 작게(자동 확장을 끄면)
    'pdb minAvailable·maxUnavailable 가운데 하나만': !pOn || p.minAvailable == null || p.maxUnavailable == null,
    'pdb minAvailable >= 1': !pOn || p.minAvailable == null || Number(p.minAvailable) >= 1,
    'pdb minAvailable < replicas(자동 확장을 끄면)': !pOn || p.minAvailable == null || a.enabled || Number(p.minAvailable) < Number(s.replicas),
    'pdb maxUnavailable >= 1': !pOn || p.minAvailable != null || p.maxUnavailable == null || Number(p.maxUnavailable) >= 1,
    // Argo Rollouts 카나리(F-09-11, rollout.yaml): 분석은 카나리를 켤 때만, 단계는 map·weight 1~100 오름차순·마지막 100에 pause 없음·pause 1초 이상
    'rollout.analysis는 rollout을 켤 때만': !r.analysis?.enabled || Boolean(r.enabled),
    'rollout.steps가 비지 않음': !rOn || steps.length > 0,
    'rollout.steps 칸은 map': !rOn || steps.every(isMap),
    'rollout weight 1~100': !rOn || steps.every((x) => Number(x?.weight) >= 1 && Number(x?.weight) <= 100),
    'rollout weight는 단계마다 커진다': !rOn || steps.every((x, i) => Number(x?.weight) > (i === 0 ? 0 : Number(steps[i - 1]?.weight))),
    'rollout 마지막 단계에는 pauseSeconds가 없다': !rOn || !has(steps.at(-1), 'pauseSeconds'),
    'rollout pauseSeconds >= 1': !rOn || steps.every((x) => !has(x, 'pauseSeconds') || Number(x.pauseSeconds) >= 1),
    'rollout 마지막 weight는 100': !rOn || Number(steps.at(-1)?.weight) === 100,
  };
}

test('공용 차트의 CI 값 파일은 템플릿의 required 값을 모두 채우고 fail 조건에 걸리지 않는다(다시 보기 1)', { skip: !YAML && 'yaml 패키지가 없다(pnpm install 전)' }, () => {
  const ROOT = join(HERE, '..', '..');
  const chart = join(ROOT, 'deploy', 'charts', 'peaket-service');
  const files = readdirSync(join(chart, 'templates')).map((f) => [f, readFileSync(join(chart, 'templates', f), 'utf8')]);
  const sets = ciChartValueSets();
  assert.equal(sets.length, 2, sets.map(([n]) => n).join(','));
  for (const [set, values] of sets) {
    // required: 모든 required "…" <경로>가 CI 값으로 채워진다($변수는 같은 파일의 := 정의로 푼다)
    let required = 0;
    for (const [f, text] of files) {
      const vars = Object.fromEntries([...text.matchAll(/\$(\w+)\s*:=\s*(\.Values[\w.]*)/g)].map((m) => [m[1], m[2]]));
      for (const m of text.matchAll(/required\s+"[^"]*"\s+(\.Values[\w.]+|\$\w+[\w.]*)/g)) {
        required++;
        const path = m[1].startsWith('$') ? m[1].replace(/^\$(\w+)/, (_, v) => vars[v] ?? `$${v}`) : m[1];
        assert.ok(path.startsWith('.Values.'), `${f}: ${m[1]}를 풀지 못했다`);
        const v = path.slice('.Values.'.length).split('.').reduce((o, k) => o?.[k], values);
        assert.ok(v !== undefined && v !== null && v !== '', `${set} ${f}: required ${path}를 CI 값이 채우지 않는다`);
      }
    }
    assert.ok(required >= 3, `required ${required}개`);
    // fail: 차트의 fail 조건마다 CI 값이 걸리지 않는지 본다
    for (const [what, ok] of Object.entries(chartFailChecks(values))) assert.equal(ok, true, `${set}: ${what}`);
  }
  // 새 fail이 생기면 chartFailChecks 표도 고친다(센 수가 다르면 실패). 지금 차트의 fail 수: 값 꼴·태그 환경·HPA 넷·이그레스 칸, 갈래 1 PRF-215가 더한
  // Lease 이름·볼륨·추가 포트 검사, BAT-075 진단 수집 다섯, BAT-220 작업자 모드 넷(여기까지 39), F-01-8 법정 seq 셋, F-04-14 증거 저장소 둘,
  // F-09-11 롤링 업데이트 둘·PDB 넷·카나리 여덟, OPS-430 KEDA 열하나(30 더해 69), F-02-8 제어 포트·리더 파드 표시 아홉(78), F-08-4 순수 선착순 시험 값 하나(79)
  const failCount = files.reduce((n, [, t]) => n + (t.match(/\bfail\s+(?:"|\(printf)/g) ?? []).length, 0);
  assert.equal(failCount, 79, `fail ${failCount}개`);
  // 표가 정말 값을 본다: 잘못된 조합은 걸린다
  const [, base] = sets[0];
  const broken = (patch) => Object.entries(chartFailChecks(chartMerge(base, patch))).filter(([, ok]) => !ok).map(([w]) => w);
  assert.deepEqual(broken({ service: { keda: { enabled: true, minReplicaCount: 1, maxReplicaCount: 2, triggers: [{ type: 'cpu', metadata: {} }] } } }), ['KEDA와 HPA를 함께 켜지 않음', 'KEDA trigger type은 cron·prometheus·kafka·redis']);
  assert.deepEqual(broken({ service: { rollout: { steps: [{ weight: 50, pauseSeconds: 60 }, { weight: 25 }] } } }), ['rollout weight는 단계마다 커진다', 'rollout 마지막 weight는 100']);
  assert.deepEqual(broken({ service: { legalAccessSeq: { enabled: true } } }), ['legalAccessSeq는 autoscaling과 함께 켜지 않음', 'legalAccessSeq는 rollout과 함께 켜지 않음']);
  // F-08-4: local·ci 밖이면 끈 값('0')이라도 이름만으로 걸리고, ci에서는 걸리지 않는다
  for (const env of ['staging', 'prod', 'demo']) assert.ok(broken({ env: { PEAKET_ENV: env }, service: { env: { PEAKET_TEST_PLAIN_FIFO: '0' } } }).includes('PEAKET_TEST_PLAIN_FIFO는 local·ci만'), env);
  assert.deepEqual(broken({ env: { PEAKET_ENV: 'ci' }, service: { env: { PEAKET_TEST_PLAIN_FIFO: '1' } } }), []);
  // F-02-8: 잘못된 제어 조합은 실제로 걸린다(worker+control, control 포트가 앱 포트와 같음, leaderOnly인데 leaderPodMark 없음)
  assert.deepEqual(
    broken({
      service: {
        extraPorts: [],
        networkPolicy: { enabled: true, appFromPodLabels: null },
        autoscaling: { enabled: false },
        keda: { enabled: false },
        rollout: { enabled: false, analysis: { enabled: false } },
        rollingUpdate: { enabled: false },
        leaderLease: [],
        control: { enabled: true, port: 50061 },
      },
      worker: { enabled: true },
    }),
    ['worker.enabled면 control.enabled를 켜지 않음'],
    'worker+control',
  );
  assert.deepEqual(
    broken({ service: { control: { enabled: true, port: 8080 } } }),
    ['control 포트가 service.port와 겹치지 않음'],
    'control 포트가 앱 포트와 같음',
  );
  assert.deepEqual(
    broken({ service: { control: { enabled: true, port: 50061, leaderOnly: true } } }),
    ['control.leaderOnly면 leaderPodMark가 켜짐'],
    'leaderOnly인데 leaderPodMark 없음',
  );
});

test('CIFIX ② PRF-215 S1·F-01-8 IR-13 차트 fail 대조표의 볼륨 항목은 서비스 PVC를 persistence 켜짐·같은 이름일 때만 받고 릴레이 PVC는 거부하며, 차트가 어디서나 받는 종류에 PVC가 없다 [ASVS v5.0.0-13.2.2]', { skip: !YAML && 'yaml 패키지가 없다(pnpm install 전)' }, () => {
  const ROOT = join(HERE, '..', '..');
  const sets = ciChartValueSets();
  const [, base] = sets[0];
  // CI 값은 persistence를 켠다(trivy-chart-values.yaml). 차트가 만드는 PVC 이름은 <name>-data
  assert.equal(base.service.persistence.enabled, true, 'CI 값이 persistence를 켜지 않는다');
  const own = `${base.name}-data`;
  const VOL = '볼륨 칸마다 name과 종류 하나(받는 종류)';
  const pvc = (claimName) => [{ name: 'legal-seq', persistentVolumeClaim: { claimName } }];
  const broken = (patch) => Object.entries(chartFailChecks(chartMerge(base, patch))).filter(([, ok]) => !ok).map(([w]) => w);
  // ⓐ 서비스 파드의 같은 이름 PVC(persistence 켜짐)는 걸리지 않는다
  assert.deepEqual(broken({ service: { volumes: pvc(own) } }), [], 'ⓐ 같은 이름 서비스 PVC');
  // ⓑ claimName을 주면 그 이름만, 기본 이름은 다른 이름이 된다
  assert.deepEqual(broken({ service: { persistence: { claimName: 'legal-seq-10' }, volumes: pvc('legal-seq-10') } }), [], 'ⓑ claimName 같은 이름');
  assert.deepEqual(broken({ service: { persistence: { claimName: 'legal-seq-10' }, volumes: pvc(own) } }), [VOL], 'ⓑ claimName을 줬는데 기본 이름');
  // ⓒ 다른 이름 서비스 PVC는 걸린다
  assert.deepEqual(broken({ service: { volumes: pvc('other-data') } }), [VOL], 'ⓒ 다른 이름');
  assert.deepEqual(broken({ service: { volumes: pvc(`${own}2`) } }), [VOL], 'ⓒ 뒤에 글자가 붙은 이름');
  // ⓓ persistence가 꺼졌으면 같은 이름이어도 걸린다
  assert.deepEqual(broken({ service: { persistence: { enabled: false }, volumes: pvc(own) } }), [VOL], 'ⓓ persistence 끔');
  // ⓔ 릴레이 PVC는 같은 이름이어도 걸린다
  assert.deepEqual(broken({ outboxRelay: { volumes: pvc(own) } }), [VOL], 'ⓔ 릴레이 PVC');
  // 차트 쪽: peaket.volumes가 종류를 가리지 않고 받는 목록(has $kind (list …))은 표의 목록과 같고 PVC를 담지 않는다.
  // PVC를 목록에 남기면 이름·persistence와 상관없이 어떤 PVC든 붙는다(cfd9df361이 깬 S1)
  const helpers = readFileSync(join(ROOT, 'deploy', 'charts', 'peaket-service', 'templates', '_helpers.tpl'), 'utf8');
  const start = helpers.indexOf('{{- define "peaket.volumes" -}}');
  assert.ok(start >= 0, 'peaket.volumes 정의가 없다');
  const next = helpers.indexOf('{{- define', start + 1);
  const body = helpers.slice(start, next >= 0 ? next : helpers.length);
  const lists = [...body.matchAll(/has \$kind \(list ((?:"[A-Za-z]+"\s*)+)\)/g)].map((m) => [...m[1].matchAll(/"([A-Za-z]+)"/g)].map((x) => x[1]));
  assert.deepEqual(lists, [[...CHART_VOLUME_KINDS]], `peaket.volumes의 받는 종류 목록: ${JSON.stringify(lists)}`);
  // 렌더로 본 차트 동작은 tools/local/chart.test.mjs CIFIX ①, fail 수(78, 새 fail 없이 기존 줄 조건을 고친다)는 앞 시험이 본다
});

// ===================== ZAP 기준선(DAST, BAT-045 BOT-161, ADR-0323) =====================

const zapReport = (riskcodes) => ({
  site: [
    {
      '@name': 'https://decoy.example',
      alerts: riskcodes.map((riskcode, i) => ({ pluginid: String(40000 + i), alert: `부류 ${i}`, name: `부류 ${i}`, riskcode, instances: [{ uri: `https://decoy.example/${i}` }] })),
    },
  ],
});

/** 가짜 docker: 인자에서 -v <out>:/zap/wrk와 -J <report>를 읽어 그 자리에 결과를 쓴다 */
function fakeDastDocker(riskcodesOf) {
  const calls = [];
  const docker = async (args) => {
    calls.push(args);
    const v = args[args.indexOf('-v') + 1];
    const out = v.slice(0, v.indexOf(':/zap/wrk'));
    const report = args[args.indexOf('-J') + 1];
    writeFileSync(join(out, report), JSON.stringify(zapReport(riskcodesOf(report))));
    return { code: 0 };
  };
  return { calls, docker };
}

test('BOT-161 PINS.zap은 공식 이미지·판·다이제스트를 함께 두고, DAST 인자는 태그가 아니라 다이제스트 이미지를 네트워크 밖으로 띄운다', async () => {
  const { DAST_DECOY_PATHS, DECOY_EXIT, PINS: p, dastArgs, zapImage } = await import('./scan-tools.mjs');
  assert.equal(p.zap.image, 'zaproxy/zap-stable');
  assert.equal(p.zap.version, '2.17.0');
  assert.equal(p.zap.tag, '2.17.0');
  assert.match(p.zap.digest, /^sha256:[0-9a-f]{64}$/);
  assert.ok(Object.isFrozen(p.zap));
  assert.equal(zapImage(p), `zaproxy/zap-stable@${p.zap.digest}`);
  assert.ok(!zapImage(p).includes(':2.17.0'), '태그로 이미지를 가리킨다');
  assert.equal(DECOY_EXIT, 3);
  assert.deepEqual([...DAST_DECOY_PATHS], ['/.git/config', '/WEB-INF/web.xml', '/server-status', '/phpinfo.php']);

  const out = tempDir('dast-args-');
  const plain = dastArgs({ target: 'https://127.0.0.1:18442/', out });
  assert.ok(plain.includes('--network'), '네트워크 밖으로 띄우지 않는다');
  assert.equal(plain[plain.indexOf('--network') + 1], 'host');
  assert.ok(plain.includes(zapImage(p)), '다이제스트 이미지가 아니다');
  assert.ok(!plain.some((a) => /^zaproxy\/zap-stable:/.test(a)), '태그 이미지를 쓴다');
  assert.equal(plain[plain.indexOf('-J') + 1], 'zap.json');
  assert.equal(plain[plain.indexOf('-t') + 1], 'https://127.0.0.1:18442/');
  assert.ok(!plain.includes('--add-host'), 'host를 주지 않았는데 --add-host가 붙었다');

  const routed = dastArgs({ target: 'https://127.0.0.1:18442/', out, host: 'api.peaket.example' });
  assert.equal(routed[routed.indexOf('-t') + 1], 'https://api.peaket.example:18442/');
  assert.deepEqual(routed.slice(routed.indexOf('--add-host'), routed.indexOf('--add-host') + 2), ['--add-host', 'api.peaket.example:127.0.0.1']);
});

test('BOT-161 미끼 점검이 High를 못 찾으면 대상을 보지 않고 DecoyError(종료 코드 3)로 끝난다', async () => {
  const { DecoyError, runDast } = await import('./scan-tools.mjs');
  const { calls, docker } = fakeDastDocker((report) => (report === 'zap-decoy.json' ? [2] : [3]));
  const out = tempDir('dast-decoy-miss-');
  await assert.rejects(runDast({ target: 'https://www.peaket.example/', out, docker }), (e) => e instanceof DecoyError && /High/.test(e.message));
  assert.equal(calls.length, 1, '미끼를 못 찾았는데 대상까지 점검했다');
  assert.ok(!calls.some((a) => a.includes('zap.json')), '대상 결과 파일을 썼다');
});

test('BOT-161 ② 미끼 결과 파일이 없거나 깨졌으면 DecoyError(종료 코드 3)로 끝나고 대상을 보지 않는다', async () => {
  const { runDast } = await import('./scan-tools.mjs');
  // 도구가 미끼 결과 파일을 쓰지 않았다
  const missingOut = tempDir('dast-decoy-missing-');
  const missingCalls = [];
  const missingDocker = async (args) => {
    missingCalls.push(args.join(' '));
    return { code: 0 };
  };
  await assert.rejects(runDast({ target: 'https://www.peaket.example/', out: missingOut, docker: missingDocker }), DecoyError);
  assert.equal(missingCalls.length, 1, '미끼 결과가 없는데 대상까지 점검했다');
  // 도구가 깨진 JSON을 썼다
  const brokenOut = tempDir('dast-decoy-broken-');
  const brokenCalls = [];
  const brokenDocker = async (args) => {
    brokenCalls.push(args.join(' '));
    const volume = args[args.indexOf('-v') + 1];
    const out = volume.slice(0, volume.indexOf(':/zap/wrk'));
    writeFileSync(join(out, 'zap-decoy.json'), '{');
    return { code: 0 };
  };
  await assert.rejects(runDast({ target: 'https://www.peaket.example/', out: brokenOut, docker: brokenDocker }), DecoyError);
  assert.equal(brokenCalls.length, 1, '미끼 결과가 깨졌는데 대상까지 점검했다');
});

test('BOT-161 미끼가 High를 찾으면 그때만 www·api·partner 대상을 점검하고 결과 경로를 돌려준다', async () => {
  const { runDast } = await import('./scan-tools.mjs');
  const { calls, docker } = fakeDastDocker((report) => (report === 'zap-decoy.json' ? [3] : [2]));
  const out = tempDir('dast-decoy-hit-');
  const file = await runDast({ target: 'https://partner.peaket.example/', out, docker });
  assert.equal(file, join(out, 'zap.json'));
  assert.equal(calls.length, 2);
  assert.ok(calls[1].includes('zap.json'));
  assert.ok(calls[1].includes('https://partner.peaket.example/'));
  assert.ok(existsSync(file));
});

test('BOT-161 decoy:false면 미끼 점검을 건너뛰고 대상만 본다(호출부가 이미 미끼를 본 경우)', async () => {
  const { runDast } = await import('./scan-tools.mjs');
  const { calls, docker } = fakeDastDocker(() => [0]);
  const out = tempDir('dast-no-decoy-');
  await runDast({ target: 'https://www.peaket.example/', out, docker, decoy: false });
  assert.equal(calls.length, 1);
  assert.ok(calls[0].includes('zap.json'));
});

// ===================== F-09-6-t2 S6(D2): 결과 파일이 없을 때 원인을 싣는 오류 글·결과 폴더 쓰기 권한 =====================
// 계획 docs/review/plans/F-09-6-t2.md §3.6·§5·§6 S6. 근거: ADR-0323 결정 2·3(미끼 못 찾으면 DecoyError 3, 대상은 1), docs/runbooks/F-09-6-dast-closure.md §1.
// develop dast-nightly가 '결과 파일이 없다'로만 실패해 원인을 알 수 없었다(2026-11-20~12-05 네 번). 오류 글에 docker 표준 오류의 끝(최대 20줄·2,000자 [가정])을 싣고,
// ZAP 컨테이너 사용자(uid 1000)가 쓸 수 있게 결과 폴더를 docker 부르기 전에 모두 쓰기(POSIX 0777)로 연다. 빈 결과가 통과로 새지 않는다(자주 놓친 결함).

/** 표준 오류 줄: 앞머리 표지(줄 번호)와 이 시험만 쓰는 채움 글자(░). 오류 글의 다른 부분(경로·설명)에는 ░가 없다 */
const stderrLines = (n, width) => Array.from({ length: n }, (_, i) => `⟦${String(i + 1).padStart(3, '0')}⟧${'░'.repeat(width)}`);
/** 결과 파일을 쓰지 않고 표준 오류만 내는 가짜 docker. writeDecoy면 미끼 결과(High)만 쓴다 */
function stderrDocker(stderr, { writeDecoy = false } = {}) {
  const calls = [];
  const docker = async (args) => {
    calls.push(args);
    const report = args[args.indexOf('-J') + 1];
    if (writeDecoy && report === 'zap-decoy.json') {
      const v = args[args.indexOf('-v') + 1];
      writeFileSync(join(v.slice(0, v.indexOf(':/zap/wrk')), report), JSON.stringify(zapReport([3])));
      return { code: 0, stdout: '', stderr: '' };
    }
    return { code: 0, stdout: 'Total of 0 URLs\n', stderr };
  };
  return { calls, docker };
}

test('BOT-161 ⑥-1 미끼 결과가 없으면 DecoyError 글에 docker 표준 오류 끝 줄이 실린다', async () => {
  const { DecoyError, runDast } = await import('./scan-tools.mjs');
  const last = 'PermissionError: [Errno 13] Permission denied: /zap/wrk/zap-decoy.json';
  const stderr = ['2026-12-05 23:42:10,123 Starting ZAP', 'Traceback (most recent call last):', '  File "/zap/zap-baseline.py", line 640, in main', last, ''].join('\n');
  const { calls, docker } = stderrDocker(stderr);
  const out = tempDir('dast-decoy-stderr-');
  let caught;
  await assert.rejects(runDast({ target: 'https://www.peaket.example/', out, docker }), (e) => {
    caught = e;
    return e instanceof DecoyError;
  });
  assert.equal(calls.length, 1, '미끼 결과가 없는데 대상까지 점검했다');
  assert.match(caught.message, /zap-decoy\.json/, '어느 결과 파일이 없는지 글에 없다');
  assert.ok(caught.message.includes(last), `표준 오류 끝 줄이 오류 글에 없다: ${caught.message}`);
  // 표준 오류가 비었어도 실패는 그대로다(빈 결과가 통과로 새지 않는다)
  const quiet = stderrDocker('');
  await assert.rejects(runDast({ target: 'https://www.peaket.example/', out: tempDir('dast-decoy-quiet-'), docker: quiet.docker }), DecoyError);
});

test('BOT-161 ⑥-2 대상 결과가 없어도 같다(종료 1 쪽 오류)', async () => {
  const { DecoyError, runDast } = await import('./scan-tools.mjs');
  const last = 'ERROR Failed to access target https://api.peaket.example:18443/ : SSLHandshakeException';
  const { calls, docker } = stderrDocker(`Starting ZAP\n${last}\n`, { writeDecoy: true });
  const out = tempDir('dast-target-stderr-');
  let caught;
  await assert.rejects(runDast({ target: 'https://api.peaket.example/', out, docker }), (e) => {
    caught = e;
    return e instanceof Error;
  });
  assert.equal(calls.length, 2, '미끼 뒤 대상 점검을 부르지 않았다');
  // 대상 쪽은 미끼 오류(종료 3)가 아니라 일반 오류(종료 1)다
  assert.ok(!(caught instanceof DecoyError), '대상 결과가 없는데 DecoyError(종료 3)로 끝났다');
  assert.match(caught.message, /zap\.json/);
  assert.ok(caught.message.includes(last), `표준 오류 끝 줄이 오류 글에 없다: ${caught.message}`);
});

// skip-until: 2027-06-30 Windows에서는 폴더 모드(0777)가 뜻이 없어 확인하지 않는다(계획 §3.6). 실패 확인은 WSL node 24·합친 뒤 ci-node(ubuntu) F-09-6-t2
test('BOT-161 ⑥-3 결과 폴더는 docker를 부르기 전에 모두 쓰기다(POSIX만, win32는 건너뜀과 까닭)', { skip: process.platform === 'win32' && 'Windows는 폴더 모드가 뜻이 없다(ZAP 컨테이너 uid 1000이 쓰는 문제는 리눅스 러너의 것)' }, async () => {
  const { chmodSync, statSync } = await import('node:fs');
  const { runDast } = await import('./scan-tools.mjs');
  // 아직 없는 폴더와, 러너가 0755로 먼저 만들어 둔 폴더 둘 다
  const base = tempDir('dast-wrk-mode-');
  const fresh = join(base, 'www');
  const existing = join(base, 'api');
  mkdirSync(existing, { recursive: true });
  chmodSync(existing, 0o755);
  for (const out of [fresh, existing]) {
    const modes = [];
    const { docker: write } = fakeDastDocker((report) => (report === 'zap-decoy.json' ? [3] : [0]));
    const docker = async (args) => {
      modes.push(statSync(out).mode & 0o777);
      return write(args);
    };
    await runDast({ target: 'https://www.peaket.example/', out, docker });
    assert.deepEqual(modes, [0o777, 0o777], `${out}: docker를 부를 때 폴더 모드가 ${modes.map((m) => m.toString(8)).join(',')}다`);
  }
});

test('BOT-161 ⑥-4 표준 오류 끝은 20줄·2,000자를 넘지 않는다', async () => {
  const { DecoyError, runDast } = await import('./scan-tools.mjs');
  const count = (s, ch) => [...s].filter((c) => c === ch).length;
  // (가) 줄 수가 먼저 걸리는 경우: 짧은 줄 60개 → 끝 20줄만(41~60번)
  const short = stderrLines(60, 10);
  const a = stderrDocker(`${short.join('\n')}\n`);
  let ea;
  await assert.rejects(runDast({ target: 'https://www.peaket.example/', out: tempDir('dast-tail-lines-'), docker: a.docker }), (e) => {
    ea = e;
    return e instanceof DecoyError;
  });
  assert.ok(ea.message.includes(short[59]), '마지막 줄이 없다');
  assert.ok(ea.message.includes(short[40]), '끝에서 20번째 줄이 없다');
  assert.ok(!ea.message.includes('⟦040⟧'), '끝 20줄보다 앞의 줄이 실렸다');
  const linesWithFill = ea.message.split('\n').filter((l) => l.includes('░')).length;
  assert.ok(linesWithFill <= 20, `표준 오류 줄이 ${linesWithFill}줄 실렸다`);
  // (나) 글자 수가 먼저 걸리는 경우: 긴 줄 20개(줄마다 150자) → 표준 오류 몫이 2,000자 이하이고 마지막 줄은 온전하다
  const long = stderrLines(20, 150);
  const b = stderrDocker(long.join('\n'));
  let eb;
  await assert.rejects(runDast({ target: 'https://www.peaket.example/', out: tempDir('dast-tail-chars-'), docker: b.docker }), (e) => {
    eb = e;
    return e instanceof DecoyError;
  });
  assert.ok(eb.message.includes(long[19]), '마지막 줄이 온전히 실리지 않았다');
  assert.ok(!eb.message.includes('⟦001⟧'), '2,000자를 넘는 앞줄까지 실렸다');
  assert.ok(count(eb.message, '░') <= 2_000, `표준 오류 채움 글자가 ${count(eb.message, '░')}자 실렸다`);
  const tail = eb.message.slice(eb.message.indexOf('░') - 10);
  assert.ok([...tail].length <= 2_000 + 10, `표준 오류 몫이 ${[...tail].length}자다`);
  // (다) 아래쪽 경계(RV-05): 20줄 합이 2,000자 바로 아래(줄마다 99자 × 20 + 줄바꿈 19 = 1,999자)면 첫 줄까지 모두 싣고,
  // 바로 위(줄마다 100자, 2,019자)면 첫 줄이 빠진다
  const fits = stderrLines(20, 94);
  const c = stderrDocker(`${fits.join('\n')}\n`);
  let ec;
  await assert.rejects(runDast({ target: 'https://www.peaket.example/', out: tempDir('dast-tail-fit-'), docker: c.docker }), (e) => {
    ec = e;
    return e instanceof DecoyError;
  });
  for (const line of fits) assert.ok(ec.message.includes(line), `2,000자 안인데 줄이 빠졌다: ${line.slice(0, 5)}`);
  assert.equal(count(ec.message, '░'), 20 * 94, '2,000자 안의 표준 오류를 덜 실었다');
  const over = stderrLines(20, 95);
  const d = stderrDocker(`${over.join('\n')}\n`);
  let ed;
  await assert.rejects(runDast({ target: 'https://www.peaket.example/', out: tempDir('dast-tail-over-'), docker: d.docker }), (e) => {
    ed = e;
    return e instanceof DecoyError;
  });
  assert.ok(!ed.message.includes('⟦001⟧'), '2,000자를 넘었는데 첫 줄이 실렸다');
  for (const line of over.slice(1)) assert.ok(ed.message.includes(line), `2,000자 안에 드는 뒤 줄이 빠졌다: ${line.slice(0, 5)}`);
});

// RV-04: 계획 §3.6 (가)는 결과 파일이 '없거나 비거나 깨졌을 때' 모두 표준 오류 끝을 싣는다. 빈 파일·JSON 아님 갈래를 미끼·대상 양쪽에서 본다
test('BOT-161 ⑥-5 결과 파일이 비었거나 깨졌어도 오류 글에 docker 표준 오류 끝 줄이 실린다(미끼는 DecoyError, 대상은 일반 오류)', async () => {
  const { DecoyError, runDast } = await import('./scan-tools.mjs');
  for (const [kind, content] of [
    ['빈 파일', ''],
    ['깨진 JSON', '{"site": ['],
  ]) {
    const last = `ERROR zap-baseline.py: report write interrupted (${kind})`;
    // 미끼 쪽: 미끼 결과 파일을 그 꼴로 쓴다
    const decoyCalls = [];
    const decoyDocker = async (args) => {
      decoyCalls.push(args);
      const v = args[args.indexOf('-v') + 1];
      writeFileSync(join(v.slice(0, v.indexOf(':/zap/wrk')), args[args.indexOf('-J') + 1]), content);
      return { code: 0, stdout: '', stderr: `Starting ZAP\n${last}\n` };
    };
    let decoyError;
    await assert.rejects(runDast({ target: 'https://www.peaket.example/', out: tempDir('dast-decoy-bad-'), docker: decoyDocker }), (e) => {
      decoyError = e;
      return e instanceof DecoyError;
    });
    assert.equal(decoyCalls.length, 1, `${kind}: 미끼 결과가 틀렸는데 대상까지 점검했다`);
    assert.ok(decoyError.message.includes(last), `${kind}: 미끼 오류 글에 표준 오류 끝 줄이 없다: ${decoyError.message}`);
    // 대상 쪽: 미끼는 High를 찾고 대상 결과 파일만 그 꼴이다
    const targetDocker = async (args) => {
      const v = args[args.indexOf('-v') + 1];
      const report = args[args.indexOf('-J') + 1];
      const out = v.slice(0, v.indexOf(':/zap/wrk'));
      if (report === 'zap-decoy.json') {
        writeFileSync(join(out, report), JSON.stringify(zapReport([3])));
        return { code: 0, stdout: '', stderr: '' };
      }
      writeFileSync(join(out, report), content);
      return { code: 0, stdout: '', stderr: `Starting ZAP\n${last}\n` };
    };
    let targetError;
    await assert.rejects(runDast({ target: 'https://api.peaket.example/', out: tempDir('dast-target-bad-'), docker: targetDocker }), (e) => {
      targetError = e;
      return e instanceof Error;
    });
    assert.ok(!(targetError instanceof DecoyError), `${kind}: 대상 결과 오류가 DecoyError(종료 3)다`);
    assert.ok(targetError.message.includes(last), `${kind}: 대상 오류 글에 표준 오류 끝 줄이 없다: ${targetError.message}`);
  }
});

// W4-CIFIX-1(2026-12-05): 이력 검사가 잡은 가짜 시험 값 여섯 건이 허용 목록에 경로·값 꼴로 들어가야 한다.
// W4-CIFIX-3(2026-12-05): 첫 줄은 실제 걸린 카나리 값(AL-SECRET)으로, 이 시험 파일 자신의 조각 값(H16)도 이력에 걸렸으므로 표에 더한다.
// 이 파일도 키워드 뒤 기호·따옴표 다음에 10자 이상 값이 오는 꼴이 없어야 한다(값은 키워드 없는 상수 H16에 둔다).
// 값 글자를 그대로 적으면 이 시험 파일이 gitleaks에 다시 걸리므로 조각을 이어 만든다(위 DEMO_KEY와 같은 방식).
const H16 = ['0123', '456789abcdef'].join('');
const W4CI1_LEAKS = [
  { path: 'services/ops-svc/test/compliance-extraction-wiring.test.ts', value: ['CANARY', 'AL', 'SECRET', 'ct59'].join('-') },
  { path: 'tools/local/e2e/f025-control-settings-topic.e2e.mjs', value: ['F025', 'KIND', 'PROBE'].join('_') },
  { path: 'services/core-svc/test/push-crypto.test.ts', value: ['BTBZMqHH6r4Tts7J', '_aSIgg'].join('') },
  { path: 'services/core-svc/test/notify-push-sms-fallback.test.ts', value: ['nt19', '16', 'api', 'secret'].join('-') },
  { path: 'tools/local/notify-stage.test.mjs', value: ['BTBZMqHH6r4Tts7J', '_aSIgg'].join('') },
  { path: 'tools/local/solapi-sim.test.mjs', value: ['test', 'api', 'secret', H16].join('-') },
  { path: 'tools/ci/scan-tools.test.mjs', value: H16 },
];
/** gitleaks 허용 블록이 (규칙 generic-api-key, 경로, 값)을 푸는지: targetRules 없으면 모든 규칙, paths 있으면 경로 하나가 맞아야 하고(AND), regexes 하나가 값에 맞아야 한다 */
const allowlistsClear = (blocks, path, value) =>
  blocks.some((a) => {
    const rules = a.targetRules ?? [];
    if (rules.length > 0 && !rules.includes('generic-api-key')) return false;
    if ((a.paths ?? []).length > 0 && !a.paths.some((p) => goRegex(p).test(path))) return false;
    return (a.regexes ?? []).some((r) => goRegex(r).test(value));
  });

test('W4CI1 ① 2026-12-05 이력 누출 7건(가짜 시험 값)이 gitleaks.toml 허용 목록에 경로·값 꼴로 맞는다', () => {
  const blocks = readGitleaksConfig(readFileSync(join(HERE, 'gitleaks.toml'), 'utf8')).allowlists;
  for (const { path, value } of W4CI1_LEAKS) {
    assert.ok(allowlistsClear(blocks, path, value), `허용 목록이 ${path}의 값(${value.length}자)을 풀지 않는다`);
  }
  // 좁힘: 같은 값이어도 시험 폴더·시험 파일이 아닌 경로에서는 시험 코드 블록이 풀면 안 된다(공개 상수 블록의 F025 값만 경로 없이 푼다)
  const outside = 'services/core-svc/src/push-crypto.ts';
  assert.ok(!allowlistsClear(blocks, outside, W4CI1_LEAKS[2].value), '시험이 아닌 경로의 같은 값까지 풀리면 안 된다');
});

test('W4CI1 ② 고친 설정도 gitleaksConfigProblems가 빈 목록이다', () => {
  assert.deepEqual(gitleaksConfigProblems(readFileSync(join(HERE, 'gitleaks.toml'), 'utf8')), []);
});

// ===================== F-09-6-t3 ⑦⑧: 미끼가 기준선 수동 규칙(10062·10097)으로 High를 내고, High 0·시간 초과 글에 원인이 실린다 =====================
// 계획 docs/review/plans/F-09-6-t3.md §2·§4·§5. 근거: ADR-0323 결정 2(이 묶음이 고친 미끼 설명)·결정 3(증거를 싣지 않는다),
// docs/runbooks/F-09-6-dast-closure.md §4 2(미끼를 끄거나 우회하지 않는다). 기준선(zap-baseline.py)은 거미와 수동 점검만 돌아
// 노출 경로(/.git/config 등)로는 High가 나올 수 없었다(run 48000057031). 그래서 미끼 첫 화면이 수동 규칙 두 개의 High 조건을 채워야 한다.
// ⑦-1·⑦-2는 ZAP 규칙 조건을 시험 안에서 흉내 낸다. 흉내의 근거(계획 §2):
//   10062 PII Disclosure  https://www.zaproxy.org/docs/alerts/10062/
//     소스 https://github.com/zaproxy/zap-extensions/blob/main/addOns/pscanrules/src/main/java/org/zaproxy/zap/extension/pscanrules/PiiScanRule.java
//     - HTML은 보이는 글(태그를 뺀 글, 속성 값은 보지 않음, pscanrules v68)과 <script> 블록만 본다
//     - 숫자 후보 (?:\d{3,}\s*)+ 에서 공백을 빼고, 카드 꼴(Visa \b(?:4[0-9]{12})(?:[0-9]{3})?\b)과 Luhn을 본다
//     - 후보 앞뒤 3자에 _가 있으면 그 후보를, e가 있고 지수로 읽히면 그 후보를 버리고, .이 있으면 그 응답 전체를 건너뛴다
//   10097 Hash Disclosure https://www.zaproxy.org/docs/alerts/10097/
//     소스 https://github.com/zaproxy/zap-extensions/blob/main/addOns/pscanrules/src/main/java/org/zaproxy/zap/extension/pscanrules/HashDisclosureScanRule.java
//     - High 꼴 가운데 SHA-512 crypt(10097-6) \$6\$[./0-9A-Za-z]{0,16}\$[./0-9A-Za-z]{86}만 본다. 정본 ADR-0323 결정 2가 미끼 해시를 이 꼴로 정했다(RV-03)
// 이 흉내가 진짜 ZAP과 짝이 맞는지는 계획 §6의 실제 ZAP 확인이 본다. 시험 파일에 카드 번호·해시 값을 글자로 쓰지 않는다(이 저장소의 gitleaks가 시험 파일도 본다).

/** Jericho 글 추출처럼 줄 안 요소(a·span 등)는 붙이고 블록 요소·br은 공백으로 가른다 */
const ZAP_INLINE_TAGS = new Set(['a', 'abbr', 'acronym', 'b', 'bdo', 'big', 'cite', 'code', 'dfn', 'em', 'font', 'i', 'kbd', 'label', 'q', 's', 'samp', 'small', 'span', 'strike', 'strong', 'sub', 'sup', 'tt', 'u', 'var']);
const ZAP_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decodeEntities = (s) =>
  s.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (all, e) => {
    if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
    return ZAP_ENTITIES[e.toLowerCase()] ?? all;
  });
/** 10062가 보는 글: 보이는 글(태그·주석·style·script를 뺌) 하나와 <script> 블록 내용들 */
function piiTexts(html) {
  const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)].map((m) => m[1]);
  const stripped = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[!?][^>]*>/g, ' ')
    .replace(/<\/?([A-Za-z][A-Za-z0-9]*)\b[^>]*>/g, (_, name) => (ZAP_INLINE_TAGS.has(name.toLowerCase()) ? '' : ' '));
  return { visible: decodeEntities(stripped).replace(/\s+/g, ' ').trim(), scripts };
}
/** 숫자 후보와 그 둘레 글(앞 3자 + 뒤 3자) */
const digitCandidates = (text) =>
  [...text.matchAll(/(?:\d{3,}\s*)+/g)].map((m) => {
    const start = m.index;
    const end = start + m[0].length;
    return { digits: m[0].replace(/\s/g, ''), around: text.slice(Math.max(0, start - 3), start) + text.slice(end, end + 3) };
  });
/** Luhn 검사(오른쪽 끝 숫자부터 하나 걸러 두 배) */
function luhnValid(digits) {
  let sum = 0;
  for (let i = 0; i < digits.length; i += 1) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return digits.length > 0 && sum % 10 === 0;
}
const ZAP_VISA = /^4[0-9]{12}(?:[0-9]{3})?$/;
const ZAP_SHA512_CRYPT = /\$6\$[./0-9A-Za-z]{0,16}\$[./0-9A-Za-z]{86}/;
/** 10062가 High 경보를 낼 카드 꼴 번호(보이는 글 안, 16자리 Visa·Luhn 유효, 둘레에 . _ e E 없음). 없으면 null */
const piiCard = (visible) => digitCandidates(visible).find((c) => c.digits.length === 16 && ZAP_VISA.test(c.digits) && luhnValid(c.digits) && !/[._eE]/.test(c.around)) ?? null;
/** 응답 전체를 건너뛰게 하는 후보(둘레에 .): 보이는 글과 script 블록 모두 */
const dotSkippers = ({ visible, scripts }) => [visible, ...scripts].flatMap(digitCandidates).filter((c) => c.around.includes('.'));

/** 미끼 서버를 127.0.0.1 빈 포트로 띄워 fn(기준 주소)을 돌리고 닫는다 */
async function withDecoy(fn) {
  const { decoyServer } = await import('./scan-tools.mjs');
  assert.equal(typeof decoyServer, 'function', 'scan-tools.mjs가 decoyServer를 내보내지 않는다(계획 §4 공개 인터페이스)');
  const server = decoyServer();
  // real-time: 미끼는 ZAP 컨테이너가 HTTP로 읽는 서버라 실제 포트로 응답 머리·본문을 본다(runDast와 같은 listen(0, 127.0.0.1)) F-09-6-t3
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    return await fn(`http://127.0.0.1:${server.address().port}`);
  } finally {
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
  }
}
const decoyHome = () =>
  withDecoy(async (base) => {
    const res = await fetch(`${base}/`, { redirect: 'manual' });
    return { status: res.status, type: res.headers.get('content-type') ?? '', body: await res.text() };
  });

test('BOT-161 ⑦-1 미끼 첫 화면은 200 text/html이고 보이는 글에 ZAP 10062 카드 꼴·Luhn 유효 번호가 있으며 그 둘레 글에 . _ e가 없다', async () => {
  const home = await decoyHome();
  assert.equal(home.status, 200, '미끼 첫 화면이 200이 아니다');
  assert.match(home.type, /^text\/html\b/i, `미끼 첫 화면이 HTML이 아니다(10062는 HTML·JSON·XML만 본다): ${home.type}`);
  const texts = piiTexts(home.body);
  const card = piiCard(texts.visible);
  assert.ok(card, `보이는 글에 둘레가 깨끗한 16자리 Visa 꼴·Luhn 유효 번호가 없다(숫자 후보 ${digitCandidates(texts.visible).length}개)`);
  // 둘레에 .이 있는 숫자 후보가 하나라도 있으면 ZAP은 이 응답 전체를 건너뛴다(continue가 아니라 return)
  const skippers = dotSkippers(texts);
  assert.deepEqual(skippers.map((c) => c.around), [], '둘레에 .이 있는 숫자 후보가 있어 10062가 응답 전체를 건너뛴다');
});

test('BOT-161 ⑦-2 미끼 첫 화면 본문에 ZAP 10097 High 꼴 SHA-512 crypt 해시가 있고 보이는 글의 다른 숫자 후보 둘레에 .이 없다', async () => {
  const home = await decoyHome();
  assert.equal(home.status, 200);
  assert.match(home.type, /^text\/html\b/i, '10097은 텍스트 응답만 보고 JavaScript 응답은 건너뛴다');
  assert.match(home.body, ZAP_SHA512_CRYPT, '본문에 10097 High 꼴 SHA-512 crypt 해시가 없다(ADR-0323 결정 2. BCrypt 등 다른 꼴은 받지 않는다)');
  const skippers = dotSkippers(piiTexts(home.body));
  assert.deepEqual(skippers.map((c) => c.around), [], '해시 등 다른 글이 둘레에 .이 있는 숫자 후보를 만들어 10062를 막는다');
});

test('BOT-161 ⑦-3 미끼의 카드 번호·해시 값은 scan-tools.mjs 원문에 글자 그대로 없다(실행 중 조립)', async () => {
  const home = await decoyHome();
  const card = piiCard(piiTexts(home.body).visible);
  const hash = home.body.match(ZAP_SHA512_CRYPT)?.[0];
  assert.ok(card && hash, '미끼 첫 화면에 카드 번호나 해시가 없어 원문 대조를 할 수 없다');
  const source = readFileSync(join(HERE, 'scan-tools.mjs'), 'utf8');
  assert.equal(source.includes(card.digits), false, '카드 번호가 scan-tools.mjs 원문에 글자 그대로 있다');
  // RV-02: 네 자리씩 공백·-로 나눠 적어도 ZAP은 공백을 빼 같은 번호로 읽으므로, 숫자 사이 구분자를 허용한 꼴로도 찾는다
  const split = new RegExp(card.digits.split('').join('[\\s-]*'));
  assert.equal(split.test(source), false, '카드 번호가 scan-tools.mjs 원문에 공백·-로 나눈 글자로 있다');
  assert.equal(source.includes(hash), false, '해시가 scan-tools.mjs 원문에 글자 그대로 있다');
  // 해시 몸통(마지막 $ 뒤)만 글자로 박고 앞머리만 붙여도 같은 값이 원문에 남는다
  assert.equal(source.includes(hash.slice(hash.lastIndexOf('$') + 1)), false, '해시 몸통이 scan-tools.mjs 원문에 글자 그대로 있다');
});

test('BOT-161 ⑦-4 미끼 첫 화면은 노출 경로 넷을 그대로 링크하고 그 경로들도 200이다', async () => {
  // 감독에게 3: 노출 경로는 남긴다(f09-8-t3 ②·위 PINS 시험이 목록을 단언한다)
  const paths = ['/.git/config', '/WEB-INF/web.xml', '/server-status', '/phpinfo.php'];
  await withDecoy(async (base) => {
    const home = await fetch(`${base}/`, { redirect: 'manual' });
    assert.equal(home.status, 200);
    const body = await home.text();
    for (const p of paths) assert.ok(body.includes(`href="${p}"`), `미끼 첫 화면에 ${p} 링크가 없다`);
    for (const p of paths) {
      const r = await fetch(`${base}${p}`, { redirect: 'manual' });
      await r.arrayBuffer();
      assert.equal(r.status, 200, `${p}가 200이 아니다`);
    }
  });
});

/** ZAP 보고서: [pluginid, riskcode] 목록. 증거·기타 정보 칸에 오류 글로 새면 안 되는 표지를 넣는다 */
const LEAK_MARK = '⟪응답-증거-표지⟫';
const zapAlertsReport = (pairs) => ({
  site: [
    {
      '@name': 'http://127.0.0.1:43210',
      alerts: pairs.map(([pluginid, riskcode], i) => ({
        pluginid,
        alert: `경보 ${i}`,
        name: `경보 ${i}`,
        riskcode,
        otherinfo: LEAK_MARK,
        instances: [{ uri: `http://127.0.0.1:43210/${i}`, method: 'GET', evidence: LEAK_MARK }],
      })),
    },
  ],
});
/** 미끼 보고서를 그 내용으로 쓰고 표준 오류를 내는 가짜 docker(대상 호출도 기록만 한다) */
function decoyReportDocker(pairs, stderr) {
  const calls = [];
  const docker = async (args) => {
    calls.push(args);
    const report = args[args.indexOf('-J') + 1];
    if (report === 'zap-decoy.json') {
      const v = args[args.indexOf('-v') + 1];
      writeFileSync(join(v.slice(0, v.indexOf(':/zap/wrk')), report), JSON.stringify(zapAlertsReport(pairs)));
    }
    return { code: 2, stdout: 'Total of 5 URLs\n', stderr };
  };
  return { calls, docker };
}
const rejectionOf = async (promise) => {
  let caught;
  await assert.rejects(promise, (e) => {
    caught = e;
    return true;
  });
  return caught;
};

test('BOT-161 ⑧-1 미끼 결과가 읽혔으나 High가 0이면 DecoyError 글에 찾은 규칙 ID·위험 코드와 docker 표준 오류 끝 줄이 실리고 대상 점검을 부르지 않는다', async () => {
  const { DecoyError, runDast } = await import('./scan-tools.mjs');
  // run 48000057031의 미끼 결과 꼴(Medium·Low·Info만), 같은 규칙이 두 번(10038)
  const pairs = [['10038', '2'], ['10020', '2'], ['90004', '1'], ['10063', '1'], ['10021', '1'], ['10049', '0'], ['10038', '2']];
  const last = 'WARN-NEW: Content Security Policy (CSP) Header Not Set [10038] x 1';
  const { calls, docker } = decoyReportDocker(pairs, `Total of 5 URLs\nPASS: Vulnerable JS Library [10003]\n${last}\n`);
  const e = await rejectionOf(runDast({ target: 'https://www.peaket.example/', out: tempDir('dast-decoy-nohigh-'), docker }));
  assert.ok(e instanceof DecoyError, `High 0인데 DecoyError(종료 3)가 아니다: ${e}`);
  assert.equal(calls.length, 1, '미끼에서 High를 못 찾았는데 대상까지 점검했다');
  for (const token of ['10038(2)', '10020(2)', '90004(1)', '10063(1)', '10021(1)', '10049(0)']) {
    assert.ok(e.message.includes(token), `오류 글에 찾은 규칙 ${token}이 없다: ${e.message}`);
  }
  assert.equal(e.message.split('10038(2)').length - 1, 1, '같은 규칙·위험 코드를 두 번 실었다');
  assert.ok(e.message.includes(last), `오류 글에 docker 표준 오류 끝 줄이 없다: ${e.message}`);
  assert.equal(e.message.includes(LEAK_MARK), false, '오류 글에 응답 증거·기타 정보를 실었다(ADR-0323 결정 3)');
  // RV-01: 경보가 있으면 '(경고 없음)'이 없어야 한다(미끼에 닿지 못함과 닿았으나 High 없음을 가른다, ⑧-2의 반대쪽)
  assert.equal(e.message.includes('(경고 없음)'), false, `경보가 있는데 오류 글에 (경고 없음)이 있다: ${e.message}`);
  // 상한 [가정] 20개: 서로 다른 규칙 25개면 규칙 표시는 20개다
  const many = Array.from({ length: 25 }, (_, i) => [String(50001 + i), String(i % 3)]);
  const m = decoyReportDocker(many, '');
  const em = await rejectionOf(runDast({ target: 'https://www.peaket.example/', out: tempDir('dast-decoy-nohigh-many-'), docker: m.docker }));
  assert.ok(em instanceof DecoyError);
  assert.equal(m.calls.length, 1);
  assert.equal((em.message.match(/\b5\d{4}\([0-2]\)/g) ?? []).length, 20, `규칙 표시가 20개가 아니다: ${em.message}`);
  assert.equal(em.message.includes('(경고 없음)'), false, `경보가 25개인데 오류 글에 (경고 없음)이 있다: ${em.message}`);
});

test('BOT-161 ⑧-2 경보가 하나도 없고 표준 오류가 비어도 DecoyError이고 글에 (경고 없음)이 있다', async () => {
  const { DecoyError, runDast } = await import('./scan-tools.mjs');
  const { calls, docker } = decoyReportDocker([], '');
  const e = await rejectionOf(runDast({ target: 'https://www.peaket.example/', out: tempDir('dast-decoy-empty-'), docker }));
  assert.ok(e instanceof DecoyError, `경보 0개인데 DecoyError(종료 3)가 아니다: ${e}`);
  assert.equal(calls.length, 1, '미끼 경보가 0개인데 대상까지 점검했다');
  assert.ok(e.message.includes('(경고 없음)'), `오류 글에 (경고 없음)이 없다: ${e.message}`);
});

test('BOT-161 ⑧-3 docker가 시간 안에 끝나지 않으면 거절 글에 그때까지의 표준 오류 끝 줄이 실린다', async () => {
  const { dockerAsync } = await import('./scan-tools.mjs');
  assert.equal(typeof dockerAsync, 'function', 'scan-tools.mjs가 dockerAsync를 내보내지 않는다(계획 §4 공개 인터페이스)');
  const mark = `⟦F096T3-${randomBytes(4).toString('hex')}⟧ zap still spidering`;
  // 자식은 시작하자마자 표준 오류를 쓰고 멈춘다. 죽이기가 실패해도 60초 뒤 스스로 끝난다(열린 핸들이 남지 않게)
  const script = `process.stderr.write(${JSON.stringify(`${mark}\n`)}); setTimeout(() => process.exit(0), 60000)`;
  const limit = 4_000;
  // real-time: dockerAsync는 자식 프로세스를 띄우는 함수라 실제 자식(node)과 실제 시간 한도로 본다(계획 §5 ⑧-3) F-09-6-t3
  const e = await rejectionOf(dockerAsync(['-e', script], limit, process.execPath));
  assert.match(e.message, /안에 끝나지 않았다/, `시간 초과 거절 글이 아니다: ${e.message}`);
  assert.ok(e.message.includes(`${limit}ms`), `거절 글에 시간 한도가 없다: ${e.message}`);
  assert.ok(e.message.includes(mark), `거절 글에 그때까지의 표준 오류 끝 줄이 없다: ${e.message}`);
});

// ===================== F-09-6-cleanup-2026-12-16: 같은 --out 폴더의 옛 ZAP 보고서 =====================
// F-09-6-t3 구현 리뷰 IR-01. 같은 결과 폴더로 다시 돌리면 지난 실행의 zap-decoy.json·zap.json을 읽어,
// ZAP이 보고서를 못 쓴 실행에서도 미끼가 통과하거나 대상 점검이 통과할 수 있다(ADR-0323 결정 2·3의 불변식 구멍).
// 그래서 docker를 부르기 전에 그 보고서 파일을 지운다.

test('BOT-161 ⑨-1 같은 --out 폴더에 옛 High zap-decoy.json이 있어도 보고서를 쓰지 않는 실행은 DecoyError이고 대상을 부르지 않는다', async () => {
  const { DecoyError, runDast } = await import('./scan-tools.mjs');
  const out = tempDir('dast-stale-decoy-');
  writeFileSync(join(out, 'zap-decoy.json'), JSON.stringify(zapReport([3])));
  const calls = [];
  let staleAtDecoy = null;
  const docker = async (args) => {
    calls.push(args);
    staleAtDecoy = existsSync(join(out, 'zap-decoy.json'));
    return { code: 0, stdout: '', stderr: 'ZAP report write failed' };
  };
  let caught;
  await assert.rejects(runDast({ target: 'https://www.peaket.example/', out, docker }), (e) => {
    caught = e;
    return e instanceof DecoyError;
  });
  assert.match(caught.message, /zap-decoy\.json/);
  assert.equal(calls.length, 1, '옛 High 미끼 보고서로 통과해 대상까지 점검했다');
  assert.equal(staleAtDecoy, false, 'docker를 부르기 전에 옛 zap-decoy.json을 지우지 않았다');
  assert.equal(existsSync(join(out, 'zap-decoy.json')), false);
});

test('BOT-161 ⑨-2 같은 --out 폴더에 옛 zap.json이 있어도 대상 보고서를 쓰지 않는 실행은 일반 오류다', async () => {
  const { DecoyError, runDast } = await import('./scan-tools.mjs');
  const out = tempDir('dast-stale-target-');
  writeFileSync(join(out, 'zap.json'), JSON.stringify(zapReport([0])));
  const calls = [];
  let staleAtTarget = null;
  const docker = async (args) => {
    calls.push(args);
    const v = args[args.indexOf('-v') + 1];
    const report = args[args.indexOf('-J') + 1];
    if (report === 'zap-decoy.json') {
      writeFileSync(join(v.slice(0, v.indexOf(':/zap/wrk')), report), JSON.stringify(zapReport([3])));
    } else {
      staleAtTarget = existsSync(join(out, 'zap.json'));
    }
    return { code: 0, stdout: '', stderr: 'ZAP target report write failed' };
  };
  let caught;
  await assert.rejects(runDast({ target: 'https://www.peaket.example/', out, docker }), (e) => {
    caught = e;
    return e instanceof Error;
  });
  assert.ok(!(caught instanceof DecoyError), '대상 보고서를 쓰지 않았는데 DecoyError(종료 3)로 끝났다');
  assert.match(caught.message, /zap\.json/);
  assert.equal(calls.length, 2);
  assert.equal(staleAtTarget, false, 'docker를 부르기 전에 옛 zap.json을 지우지 않았다');
});
