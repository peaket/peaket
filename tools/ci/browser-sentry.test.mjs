// F0112S ③ 수집기가 봉투를 검사·가림해 DSN이 있을 때만 Sentry로 넘기고, CSP·게이트웨이 계약은 그대로다
// (F-01-12-sentry, OPS-070, ADR-0439·ADR-0065, docs/frontend.md §5.14.1, docs/api/guidelines.md §9,
// docs/observability.md §11, docs/verification.md V-T56 ①·⑤). 이 파일은 ⑧⑨(정적 불변)만 본다.
// 실행(저장소 뿌리): node --test tools/ci/browser-sentry.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAllDocuments } from 'yaml';
import { REPORTING_ENDPOINTS, renderCsp } from '../../packages/config/headers/security-headers.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => readFileSync(join(REPO, ...rel.split('/')), 'utf8');
const NONCE = 'A'.repeat(43);

/** CSP 글 → { 지시어: 값 배열 } */
function directives(csp) {
  return Object.fromEntries(
    csp
      .split(';')
      .map((d) => d.trim())
      .filter(Boolean)
      .map((d) => [d.split(/\s+/)[0], d.split(/\s+/).slice(1)]),
  );
}

function objectsIn(rel) {
  const out = [];
  for (const doc of parseAllDocuments(read(rel))) {
    assert.equal(doc.errors.length, 0, `${rel}: YAML을 읽지 못했다: ${doc.errors[0]?.message}`);
    const o = doc.toJS();
    if (o && typeof o === 'object') out.push(o);
  }
  return out;
}

const lc = (v) => String(v).toLowerCase();

test('F0112S ③ CSP A·A′·B·C·D에 Sentry 출처가 없고 connect-src \'self\'·report-to csp·Reporting-Endpoints가 그대로다', () => {
  // 같은 출처 터널 `/_t/err`만 쓴다. connect-src에 Sentry 출처를 넣으면 정본과 어긋난다(observability §11).
  const cases = [
    ['A', { hashes: [] }],
    ['A′', { origins: { identity: 'https://idv.example' } }],
    ['B', { nonce: NONCE }],
    ['C', { hashes: [] }],
    ['D', {}],
  ];
  for (const [bundle, options] of cases) {
    const csp = renderCsp(bundle, options);
    const d = directives(csp);
    assert.ok(d['connect-src']?.includes("'self'"), `${bundle}: connect-src에 'self'가 없다`);
    assert.ok(d['report-to']?.includes('csp'), `${bundle}: report-to csp가 없다`);
    assert.doesNotMatch(csp, /sentry/i, `${bundle}: CSP에 Sentry 출처가 생겼다`);
    assert.doesNotMatch(csp, /https?:\/\/[^ ]*ingest[^ ]*/, `${bundle}: 수집기 출처`);
  }
  assert.equal(REPORTING_ENDPOINTS, 'csp="/_t/csp"');
  // 대기실 경량 페이지(G)는 지금처럼 보고를 두지 않는다
  const g = directives(renderCsp('G'));
  assert.equal(g['report-to'], undefined);
  assert.deepEqual(g['connect-src'], ["'self'"]);
  // 정본 헤더 파일 어디에도 Sentry 출처를 넣지 않는다
  assert.doesNotMatch(read('packages/config/headers/security-headers.mjs'), /sentry/i);
});

test('F0112S ③ gw-fan /_t/err는 POST만 받고 쿠키·인증을 지우며 앱 머리를 원본 확인 뒤 승격한다', () => {
  const routes = objectsIn('deploy/gateways/routes/gw-fan.yaml').filter((o) => o.kind === 'HTTPRoute');
  const route = routes.find((r) => r.metadata?.name === 'gw-fan-telemetry');
  assert.ok(route, 'gw-fan-telemetry 원천 라우트가 없다');
  const matches = (route.spec?.rules ?? []).flatMap((r) => r.matches ?? []);
  const err = matches.filter((m) => m.path?.value === '/_t/err');
  assert.deepEqual(err.map((m) => m.method), ['POST'], '/_t/err는 POST 하나만 받아야 한다');
  const removed = (route.spec?.rules ?? [])
    .flatMap((r) => r.filters ?? [])
    .filter((f) => f.type === 'RequestHeaderModifier')
    .flatMap((f) => f.requestHeaderModifier?.remove ?? [])
    .map(lc);
  for (const h of ['cookie', 'authorization', 'x-peaket-origin-verify', 'x-peaket-origin-app']) assert.ok(removed.includes(h), `${h}를 지우지 않는다`);
  for (const rule of route.spec?.rules ?? [])
    for (const f of rule.filters ?? [])
      if (f.type === 'RequestHeaderModifier') assert.ok(!(f.requestHeaderModifier?.set ?? []).some((h) => lc(h.name) === 'x-peaket-app'), '라우트가 앱 머리를 고정값으로 넣는다');

  const gw = objectsIn('deploy/gateways/gw-fan.yaml');
  const notFound = gw.find((o) => o.kind === 'HTTPRoute' && o.metadata?.name === 'gw-fan-not-found');
  const methods = (notFound?.spec?.rules ?? [])
    .flatMap((r) => r.matches ?? [])
    .filter((m) => m.path?.value === '/_t/err')
    .map((m) => m.method)
    .sort();
  assert.deepEqual(methods, ['DELETE', 'GET', 'HEAD', 'OPTIONS', 'PATCH', 'PUT'].sort(), '비POST /_t/err는 405여야 한다');
  const limits = gw.filter(
    (o) =>
      o.kind === 'BackendTrafficPolicy' &&
      (o.spec?.targetRefs ?? []).some((t) => t.kind === 'HTTPRoute' && t.name === 'gw-fan-telemetry'),
  );
  assert.ok(limits.some((p) => p.spec?.requestBuffer?.limit === '64Ki'), '텔레메트리 64KiB requestBuffer가 없다');

  const lua = objectsIn('deploy/gateways/00-common.yaml').find((o) => o.kind === 'ConfigMap' && o.metadata?.name === 'peaket-gateway-edge-lua')?.data?.lua;
  assert.ok(typeof lua === 'string' && lua.length > 0, '공통 Lua가 없다');
  assert.match(lua, /TELEMETRY_ERR\s*=\s*"\/_t\/err"/);
  assert.match(lua, /headers:replace\(\s*["']x-peaket-app["']/);
  assert.match(lua, /headers:remove\(\s*["']cookie["']/i);
  assert.match(lua, /headers:remove\(\s*["']authorization["']/i);
});

test('F0112S ③ 기존 V-T56 ① 게이트웨이 입구 시험이 그대로 통과한다', () => {
  const result = spawnSync(process.execPath, ['--test', 'deploy/gateways/test/telemetry-ingress.test.mjs'], {
    cwd: REPO,
    encoding: 'utf8',
    timeout: 120_000,
  });
  assert.equal(result.status, 0, `V-T56 ① 시험이 실패했다\n${result.stdout}\n${result.stderr}`);
});
