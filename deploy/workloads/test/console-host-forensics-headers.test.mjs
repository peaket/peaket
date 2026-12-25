// F-04-16 `deploy/`의 `/forensics` 응답 헤더 정적 시험(동결 로컬, LCH-320, FX-T10·FX-T21, ASVS 3.4.8·3.5.4).
// 정본: docs/frontend.md §5.14.1('콘솔 묶음 C에 COEP require-corp를 이 경로에만 더한다')·§5.19,
// docs/features/forensic-replay.md §6.8, 패키지 생성기 packages/config/headers/security-headers.mjs(consoleForensicsHeaders).
// 실제 S3 `/forensics/`·CloudFront 헤더 정책은 T4다. 이 시험은 저장소의 데모 nginx(이미지에 들어가는 정적 설정)만 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const CONF = resolve(HERE, '..', '..', 'local', 'demo', 'nginx', 'console-host.conf');
const conf = readFileSync(CONF, 'utf8');
const headers = await import(new URL('../../../packages/config/headers/security-headers.mjs', import.meta.url).href);

const variables = new Map([...conf.matchAll(/^\s*set \$([A-Za-z0-9_]+) "([^"]*)";/gm)].map((m) => [m[1], m[2]]));

/** nginx location 하나의 본문. 들여쓰기 두 칸 블록이다 */
function locationBlock(selector) {
  const m = conf.match(new RegExp(`^  location ${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{\\n([\\s\\S]*?)\\n  \\}`, 'm'));
  assert.ok(m, `nginx에 location ${selector} 블록이 없다`);
  return m[1];
}

/** add_header 지시자를 이름→값으로. `$변수`는 server 블록의 set 값으로 푼다 */
function addHeaders(block) {
  const out = {};
  for (const m of block.matchAll(/add_header\s+([A-Za-z-]+)\s+("[^"]*"|'[^']*'|\$[A-Za-z0-9_]+)\s+always;/g)) {
    let value = m[2];
    if (value.startsWith('"') || value.startsWith("'")) value = value.slice(1, -1);
    else if (value.startsWith('$')) value = variables.get(value.slice(1)) ?? '';
    out[m[1].toLowerCase()] = value;
  }
  return out;
}

const forensics = locationBlock('/forensics');
const forensicsHeaders = addHeaders(forensics);

test('[ASVS v5.0.0-3.4.8] [ASVS v5.0.0-3.5.4] /forensics 응답은 콘솔 묶음 C에 COEP require-corp를 더하고 COOP same-origin을 유지한다', () => {
  // 데모 이미지 출처는 데모 www 하나다(docs/frontend.md §5.14.1 '데모 관제 콘솔의 이미지 출처', 생성기의 {img}는 출처 하나)
  const expected = headers.consoleForensicsHeaders({ origins: { opsApi: 'https://ops-api.peaket.example:18444', img: 'https://www.peaket.example:18441' } });
  assert.equal(forensicsHeaders['cross-origin-embedder-policy'], 'require-corp');
  assert.equal(forensicsHeaders['cross-origin-opener-policy'], expected['Cross-Origin-Opener-Policy']);
  assert.equal(forensicsHeaders['referrer-policy'], expected['Referrer-Policy']);
  assert.equal(forensicsHeaders['permissions-policy'], expected['Permissions-Policy']);
  assert.equal(forensicsHeaders['content-security-policy'], expected['Content-Security-Policy']);
  assert.equal(forensicsHeaders['content-security-policy-report-only'], expected['Content-Security-Policy-Report-Only']);
  assert.equal(forensicsHeaders['reporting-endpoints'], expected['Reporting-Endpoints']);
  assert.equal(forensicsHeaders['x-content-type-options'], 'nosniff');
  assert.equal(forensicsHeaders['cache-control'], 'no-cache');
  // 콘솔 경로 `/`도 같은 묶음 C CSP다(같은 정본 줄)
  assert.equal(addHeaders(locationBlock('/'))['content-security-policy'], expected['Content-Security-Policy']);
});

test('ADR-0590 [ASVS v5.0.0-3.4.3] 로그인 문서만 사람 확인 도구의 출처를 열고, 값은 생성기(consoleLoginHeaders)와 같다', () => {
  const expected = headers.consoleLoginHeaders({ origins: { opsApi: 'https://ops-api.peaket.example:18444', img: 'https://www.peaket.example:18441' } });
  const login = addHeaders(locationBlock('= /login'));
  assert.equal(login['content-security-policy'], expected['Content-Security-Policy']);
  assert.match(login['content-security-policy'], /challenges\.cloudflare\.com/);
  assert.equal(login['referrer-policy'], expected['Referrer-Policy']);
  assert.equal(login['cross-origin-opener-policy'], expected['Cross-Origin-Opener-Policy']);
  for (const other of ['/', '/forensics']) assert.doesNotMatch(addHeaders(locationBlock(other))['content-security-policy'], /cloudflare/);
});

test('COEP는 /forensics에만 있고 콘솔·자산 경로에는 없다', () => {
  assert.equal(addHeaders(locationBlock('/'))['cross-origin-embedder-policy'], undefined);
  assert.equal(addHeaders(locationBlock('/assets/'))['cross-origin-embedder-policy'], undefined);
  assert.equal(addHeaders(locationBlock('/remotes/'))['cross-origin-embedder-policy'], undefined);
  assert.equal(addHeaders(locationBlock('= /remotes.json'))['cross-origin-embedder-policy'], undefined);
});

test('`/forensics`·`/forensics/...`는 index.html로 보내고 자산은 해시 캐시를 쓰지 않는다', () => {
  assert.match(forensics, /try_files \$uri \$uri\/ \/forensics\/index\.html;/);
  assert.doesNotMatch(forensics, /immutable/);
  // 포렌식 페이지는 콘솔 셸과 같은 출처의 별도 문서라, 빌드 경로가 /forensics/여도 서버 규칙은 index.html 하나다
  assert.doesNotMatch(forensics, /return 30[12]/);
});
