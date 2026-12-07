// CIFIX-ql-2026-12-08 ①: 비밀 값이 SHA-1로 들어가는 길을 저장소 시험으로 막는다(계획 docs/review/plans/CIFIX-ql-2026-12-08.md 3절 A·4절).
// 정본: docs/features/notify.md §4.9.3 'Solapi'(웹훅 서명 키는 SHA1(secret)의 소문자 hex 40자, Secrets Manager에는 그 hex, 코드에는 SHA-1이 없다).
// CodeQL(js/weak-cryptographic-algorithm, 알림 #46)은 이 PC에서 돌릴 수 없어 소스 글 검사로 대신 붙잡는다.
// - ①-a: Solapi 웹훅 키가 지나는 파일(데모 무대·알림 kind 무대·Solapi 흉내·core-svc notify 코드)에 SHA-1 계산이 없다
// - ①-b: CodeQL 검사 범위(tools/ci/codeql-config.yml) 안에서 데모 비밀 파일·Solapi 웹훅 키를 다루는 파일에 SHA-1 계산이 없다.
//   규격이 SHA-1을 정한 다른 쓰임(WebSocket 수락 값·EVALSHA·HIBP·UUID v5·OpenTimestamps)은 비밀을 다루지 않아 이 시험이 보지 않는다
//   (저장소 전체를 허용 목록과 맞추면 다른 세션이 정당한 SHA-1을 더할 때마다 깨진다. 계획 4절 ①-b를 시험 담당이 좁힘)
// 실행(저장소 뿌리): node --test tools/ci/sha1-scope.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** SHA-1 계산 꼴: node:crypto createHash와 WebCrypto subtle.digest. 따옴표 셋·대소문자·'sha1'·'sha-1' 모두 */
const SHA1_CALLS = [/createHash\s*\(\s*(['"`])sha-?1\1\s*\)/gi, /\.digest\s*\(\s*(['"`])sha-?1\1/gi];

/** 글 안의 SHA-1 계산 줄 번호(1부터) */
function sha1Lines(text) {
  const lines = [];
  for (const re of SHA1_CALLS) {
    for (const m of text.matchAll(re)) lines.push(text.slice(0, m.index).split('\n').length);
  }
  return lines.sort((a, b) => a - b);
}

const gitFiles = (...paths) =>
  execFileSync('git', ['ls-files', '-z', '--', ...paths], { cwd: REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\0')
    .filter((p) => p !== '');
const read = (p) => readFileSync(join(REPO, p), 'utf8');
/** 파일마다 SHA-1 계산 위치. 없으면 빈 목록 */
const findingsOf = (files) => files.flatMap((p) => sha1Lines(read(p)).map((line) => `${p}:${line}`));

test('CIFIXQL ①-a ⓪ SHA-1 찾기 꼴이 알려진 글을 잡고 비슷한 다른 글은 잡지 않는다', () => {
  const hits = [
    "createHash('sha1')",
    'createHash("SHA1")',
    'createHash(`sha-1`)',
    "createHash( 'Sha1' )\n  .update(x)",
    "crypto.subtle.digest('SHA-1', data)",
  ];
  for (const t of hits) assert.equal(sha1Lines(t).length, 1, t);
  const misses = ["createHash('sha256')", "createHash('sha512')", "createHmac('sha1', key)", "createHash('sha1x')", "subtle.digest('SHA-256', d)", 'createHash(algo)'];
  for (const t of misses) assert.deepEqual(sha1Lines(t), [], t);
  // 줄 번호는 1부터, 두 꼴이 한 글에 있으면 둘 다
  assert.deepEqual(sha1Lines("a\nb\ncreateHash('sha1')\nsubtle.digest(\"sha-1\", d)\n"), [3, 4]);
});

test('CIFIXQL ①-a Solapi 웹훅 키 경로(데모 무대·알림 kind 무대·Solapi 흉내·core-svc notify 코드)에 SHA-1 계산이 없다', () => {
  // 데모 무대(demoNotifyEnv)·알림 kind 무대(solapiSimSecretData)·Solapi 흉내(signSolapiReport)는 이름으로 정한다(계획 3절 A)
  const stageFiles = ['tools/local/demo-objects.mjs', 'tools/local/e2e/notify-stage.mjs', 'tools/local/e2e/solapi-sim.mjs'];
  for (const p of stageFiles) assert.deepEqual(gitFiles(p), [p], `${p}가 저장소에 없다(파일을 옮겼으면 이 목록도 고친다)`);
  // core-svc notify의 시험 아닌 원본 전부(서명 확인 provider-webhook.ts·설정 config.ts 포함)
  const coreFiles = gitFiles('services/core-svc/src/modules/notify').filter((p) => /\.(ts|mts|cts)$/.test(p) && !/\.(test|spec)\./.test(p));
  for (const p of ['services/core-svc/src/modules/notify/adapters/config.ts', 'services/core-svc/src/modules/notify/domain/provider-webhook.ts']) {
    assert.ok(coreFiles.includes(p), `core-svc notify 원본 목록에 ${p}가 없다(빈 결과로 통과하지 않게)`);
  }
  const files = [...stageFiles, ...coreFiles];
  assert.ok(files.length >= 5, `본 파일 수: ${files.length}`);
  assert.deepEqual(findingsOf(files), [], '웹훅 키는 Secrets Manager에 넣는 SHA1(secret) hex를 그대로 받는다(notify §4.9.3, 런북 F-06-6 §5 단계 4). 코드에서 SHA-1을 계산하지 않는다');
});

// ---------- ①-b: CodeQL 범위 ----------

/** codeql-config.yml의 한 목록(paths·paths-ignore)을 읽는다. 들여쓴 '- 값' 줄만 있는 단순한 꼴이다 */
function yamlList(text, key) {
  const lines = text.split(/\r?\n/);
  const at = lines.findIndex((l) => l === `${key}:`);
  assert.ok(at >= 0, `codeql-config.yml에 ${key}가 없다`);
  const out = [];
  for (const l of lines.slice(at + 1)) {
    if (/^\s*#/.test(l) || l.trim() === '') continue;
    const m = /^\s+-\s+(?:'([^']*)'|"([^"]*)"|(\S+))\s*$/.exec(l);
    if (!m) break;
    out.push(m[1] ?? m[2] ?? m[3]);
  }
  return out;
}

/** CodeQL paths-ignore 꼴(**·*) 하나를 경로 정규식으로. 그 경로나 조상 폴더가 맞으면 빠진다 */
function globRe(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (glob.startsWith('**/', i)) {
      re += '(?:.*/)?';
      i += 2;
    } else if (c === '*') re += '[^/]*';
    else re += c.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}
function ignoredBy(patterns) {
  const res = patterns.map(globRe);
  return (path) => {
    const parts = path.split('/');
    for (let n = 1; n <= parts.length; n++) {
      const prefix = parts.slice(0, n).join('/');
      if (res.some((r) => r.test(prefix))) return true;
    }
    return false;
  };
}

/** CodeQL이 읽는 자바스크립트·타입스크립트 원본(codeql-config.yml의 paths에서 paths-ignore를 뺀 것) */
function codeqlScopeFiles() {
  const cfg = read('tools/ci/codeql-config.yml');
  const paths = yamlList(cfg, 'paths');
  const ignore = ignoredBy(yamlList(cfg, 'paths-ignore'));
  return gitFiles(...paths).filter((p) => /\.(js|mjs|cjs|jsx|ts|mts|cts|tsx)$/.test(p) && !ignore(p));
}

/** 데모 비밀 파일(.cache/peaket-tools/demo-secrets)이나 Solapi 웹훅 키를 다루는 파일의 표지(CodeQL 알림 #46 흐름이 지난 이름과 core 환경 이름) */
const SECRET_MARKERS = /prepareDemoSecrets|demoSecrets|DEMO_SECRETS_DIR|demo-secrets|PEAKET_NOTIFY_SMS_WEBHOOK_SECRET|SMS_WEBHOOK_SECRET_ENV/;

test('CIFIXQL ①-b ⓪ CodeQL 범위 계산이 codeql-config.yml과 같은 기준으로 시험·e2e·생성물·결제 시뮬레이터를 뺀다', () => {
  const ignore = ignoredBy(yamlList(read('tools/ci/codeql-config.yml'), 'paths-ignore'));
  const out = [
    'services/core-svc/test/notify-provider-webhook.test.ts',
    'services/ticket-svc/test-int/f0511-relay.int.test.ts',
    'tools/local/e2e/notify-stage.mjs',
    'tools/local/demo-objects.test.mjs',
    'tools/web-checks/a/b.spec.mjs',
    'packages/contracts/src/gen/openapi/catalog.ts',
    'apps/web/dist/x.js',
    'services/pg-simulator/src/main.ts',
  ];
  for (const p of out) assert.equal(ignore(p), true, `${p}는 CodeQL 범위 밖이어야 한다`);
  const kept = ['tools/local/demo-objects.mjs', 'apps/web/scripts/mock-api.mjs', 'services/core-svc/src/modules/notify/adapters/config.ts', 'tools/local/gateway-echo.mjs', 'services/pg-simulator-x/a.ts', 'tools/testing/a.mjs'];
  for (const p of kept) assert.equal(ignore(p), false, `${p}는 CodeQL 범위 안이어야 한다`);
  const scope = codeqlScopeFiles();
  assert.ok(scope.length > 500, `CodeQL 범위 파일 수가 너무 적다: ${scope.length}`);
  for (const p of ['tools/local/demo-objects.mjs', 'apps/web/scripts/mock-api.mjs']) assert.ok(scope.includes(p), p);
  for (const p of ['tools/local/e2e/notify-stage.mjs', 'tools/local/demo-objects.test.mjs']) assert.ok(!scope.includes(p), p);
});

test('CIFIXQL ①-b CodeQL 범위에서 데모 비밀 파일·Solapi 웹훅 키를 다루는 파일에 SHA-1 계산이 없다', () => {
  const holders = codeqlScopeFiles().filter((p) => SECRET_MARKERS.test(read(p)));
  // 알림 #46 흐름이 지난 파일(비밀 파일을 읽는 demo-auth → cluster → demo-objects)과 core 설정이 표지로 잡혀야 한다(표지가 낡아 빈 결과로 통과하지 않게)
  for (const p of ['tools/local/demo-auth.mjs', 'tools/local/cluster.mjs', 'tools/local/demo-objects.mjs', 'services/core-svc/src/modules/notify/adapters/config.ts']) {
    assert.ok(holders.includes(p), `비밀을 다루는 파일로 ${p}가 잡히지 않았다(표지: ${SECRET_MARKERS})`);
  }
  assert.deepEqual(
    findingsOf(holders),
    [],
    '데모 비밀·웹훅 키를 다루는 파일에서 SHA-1을 계산하지 않는다(CodeQL js/weak-cryptographic-algorithm). 규격이 SHA-1을 정한 쓰임이면 비밀을 다루지 않는 파일로 나눈다',
  );
});
