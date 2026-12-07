// V-T56 ① 텔레메트리 입구는 세 경로 POST만 받고 64KiB·쿠키 제거·앱 머리 승격을 지킨다(F-01-12-local, OPS-070, ADR-0439).
// 정본: 계획 docs/review/plans/F-01-12-local.md §4·§7.1, docs/api/guidelines.md §9, docs/observability.md §11,
// docs/infra.md §4.1 '들어올 때 지우고 넣는 머리'·'경로별 메서드·한도·게이트웨이 오류', docs/verification.md V-T56 ①.
// 파일만 읽는다: deploy/gateways/routes/gw-fan.yaml(원천), deploy/gateways/gw-fan.yaml·00-common.yaml(정책·Lua).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAllDocuments } from 'yaml';

const HERE = dirname(fileURLToPath(import.meta.url));
const DIR = resolve(HERE, '..');
const REPO = resolve(DIR, '..', '..');
const ROUTES = join(DIR, 'routes');
const TELEMETRY_PATHS = ['/_t/rum', '/_t/csp', '/_t/err'];
const TELEMETRY_ROUTE = 'gw-fan-telemetry';
const BACKEND = 'telemetry-ingest';
const API_HOST = 'api.peaket.example';

const lc = (s) => String(s).toLowerCase();

function objectsIn(file) {
  assert.ok(existsSync(file), `게이트웨이 파일이 없다: ${file}`);
  const out = [];
  for (const d of parseAllDocuments(readFileSync(file, 'utf8'))) {
    assert.equal(d.errors.length, 0, `${file}: YAML을 읽지 못했다: ${d.errors[0]?.message}`);
    const o = d.toJS();
    if (o && typeof o === 'object') out.push({ ...o, __file: file });
  }
  return out;
}

/** 생성 파일까지 포함한 deploy/gateways/*.yaml 객체(정책·Lua를 찾는다) */
function gatewayObjects() {
  const out = [];
  for (const f of readdirSync(DIR).filter((n) => /\.ya?ml$/.test(n)).sort()) out.push(...objectsIn(join(DIR, f)));
  return out;
}

const objects = gatewayObjects();
const byKind = (kind) => objects.filter((o) => o.kind === kind);
const named = (kind, name) => byKind(kind).find((o) => o.metadata?.name === name);

function routeSource() {
  const routes = objectsIn(join(ROUTES, 'gw-fan.yaml')).filter((o) => o.kind === 'HTTPRoute');
  const route = routes.find((r) => r.metadata?.name === TELEMETRY_ROUTE);
  assert.ok(route, `deploy/gateways/routes/gw-fan.yaml에 ${TELEMETRY_ROUTE} 원천 라우트가 없다(계획 §7.1)`);
  return route;
}

function routeMatches(route) {
  return (route.spec?.rules ?? []).flatMap((rule) => rule.matches ?? []);
}

/** RequestHeaderModifier들이 지우는 머리 이름(소문자) */
function removedHeaders(route) {
  const out = [];
  for (const rule of route.spec?.rules ?? [])
    for (const f of rule.filters ?? [])
      if (f.type === 'RequestHeaderModifier') {
        for (const h of f.requestHeaderModifier?.remove ?? []) out.push(lc(h));
      }
  return out;
}

/** 정책이 라우트/이름표로 그 라우트를 고르는가 */
function targetsRoute(policy, route) {
  const refs = [...(policy.spec?.targetRefs ?? []), ...(policy.spec?.targetRef ? [policy.spec.targetRef] : [])];
  if (refs.some((t) => t.kind === 'HTTPRoute' && t.name === route.metadata?.name)) return true;
  const labels = route.metadata?.labels ?? {};
  return (policy.spec?.targetSelectors ?? []).some(
    (s) => s.kind === 'HTTPRoute' && s.matchLabels?.['peaket.io/route'] === (labels['peaket.io/route'] ?? route.metadata?.name),
  );
}

function commonLua() {
  const cm = named('ConfigMap', 'peaket-gateway-edge-lua');
  assert.ok(cm, '공통 Lua ConfigMap peaket-gateway-edge-lua가 없다');
  const text = String(cm.data?.lua ?? '');
  assert.ok(text.length > 0, '공통 Lua가 비었다');
  return text;
}

/** Lua가 그 경로를 접두어가 아니라 정확히 비교하는가(상수 별칭을 허용한다) */
function comparedExactly(lua, path) {
  const escaped = path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const constants = [...lua.matchAll(new RegExp(`local\\s+([A-Za-z_][A-Za-z0-9_]*)\\s*=\\s*["']${escaped}["']`, 'g'))].map((m) => m[1]);
  if (constants.some((name) => new RegExp(`\\b[A-Za-z_][A-Za-z0-9_]*\\s*==\\s*${name}\\b`).test(lua))) return true;
  if (new RegExp(`(?:\\b[A-Za-z_][A-Za-z0-9_]*\\s*==\\s*["']${escaped}["']|\\[\\s*["']${escaped}["']\\s*\\])`).test(lua)) return true;
  return false;
}

test('V-T56 ① gw-fan 원천 라우트는 세 경로 POST만 받고 호스트·백엔드가 맞는다', () => {
  const route = routeSource();
  assert.deepEqual((route.spec?.parentRefs ?? []).map((p) => p.name), ['gw-fan'], '부모 게이트웨이');
  assert.ok((route.spec?.hostnames ?? []).includes(API_HOST), `호스트 ${API_HOST}`);

  const matches = routeMatches(route);
  assert.deepEqual(
    matches.map((m) => `${m.method ?? '(메서드 없음)'} ${m.path?.type}:${m.path?.value}`).sort(),
    TELEMETRY_PATHS.map((p) => `POST Exact:${p}`).sort(),
    '세 경로의 POST Exact 맞춤만 있어야 한다',
  );
  for (const m of matches) {
    assert.equal(m.path?.type, 'Exact', `허니팟 GET이 걸리지 않게 정확한 경로만 받는다: ${JSON.stringify(m.path)}`);
    assert.equal(m.method, 'POST', `POST만 받는다: ${JSON.stringify(m)}`);
  }

  const refs = (route.spec?.rules ?? []).flatMap((r) => r.backendRefs ?? []);
  assert.ok(refs.length > 0, '백엔드가 없다');
  for (const ref of refs) {
    assert.equal(ref.name, BACKEND, '백엔드는 수집기 Service다');
    assert.equal(ref.port, 8080, '수집기 포트 8080 [가정]');
    assert.ok(['observability', 'otel'].includes(ref.namespace), `관측 네임스페이스여야 한다: ${ref.namespace}`);
    // 다른 네임스페이스 Service를 라우트가 가리키려면 ReferenceGrant가 있어야 한다
    const grants = byKind('ReferenceGrant').filter((g) => g.metadata?.namespace === ref.namespace);
    assert.ok(
      grants.some(
        (g) =>
          (g.spec?.from ?? []).some((f) => f.kind === 'HTTPRoute' && f.namespace === 'envoy-gateway-system') &&
          (g.spec?.to ?? []).some((t) => t.kind === 'Service'),
      ),
      `${ref.namespace} 네임스페이스 Service를 가리키는 ReferenceGrant가 없다`,
    );
  }

  const removed = removedHeaders(route);
  for (const h of ['cookie', 'authorization']) assert.ok(removed.includes(h), `라우트 필터가 ${h}를 지우지 않는다`);
  // 라우트가 앱 값을 고정으로 넣으면 CloudFront·원본 확인 규칙을 우회한다
  for (const rule of route.spec?.rules ?? [])
    for (const f of rule.filters ?? [])
      if (f.type === 'RequestHeaderModifier')
        assert.ok(!(f.requestHeaderModifier?.set ?? []).some((h) => lc(h.name) === 'x-peaket-app'), '라우트가 x-peaket-app을 고정값으로 넣는다');
});

test('V-T56 ① 64KiB requestBuffer와 405·204를 정책·Lua가 지킨다', () => {
  const route = routeSource();
  const limitPolicies = byKind('BackendTrafficPolicy').filter((p) => targetsRoute(p, route));
  assert.ok(limitPolicies.length > 0, `${TELEMETRY_ROUTE}에 BackendTrafficPolicy가 없다(계획 §7.1)`);
  const limits = limitPolicies.filter((p) => p.spec?.requestBuffer?.limit !== undefined);
  assert.ok(limits.length > 0, 'requestBuffer를 두는 BackendTrafficPolicy가 없다');
  for (const p of limits) {
    assert.equal(p.spec.requestBuffer.limit, '64Ki', `${p.metadata?.name}: requestBuffer.limit`);
    // 라우트 수준 정책이 게이트웨이 응답 고치기(413 Problem 등)를 덮지 않게 합친다
    assert.equal(p.spec?.mergeType, 'StrategicMerge', `${p.metadata?.name}: mergeType`);
  }

  const lua = commonLua();
  for (const path of TELEMETRY_PATHS) {
    assert.ok(lua.includes(`"${path}"`) || lua.includes(`'${path}'`), `Lua에 ${path}가 없다`);
    assert.ok(comparedExactly(lua, path), `Lua가 ${path}를 정확히 비교하지 않는다(접두어 비교면 허니팟 GET까지 걸린다)`);
  }
  assert.ok(!lua.includes('"/_t/"') && !lua.includes("'/_t/'"), 'Lua가 /_t/ 접두어를 쓴다(허니팟 GET이 걸린다)');
  assert.match(lua, /telemetryIngress/, 'Lua에 telemetryIngress 문맥이 없다');
  assert.match(lua, /405/, 'Lua가 비POST를 405로 답하지 않는다');
  assert.match(lua, /allow/i, '405에 Allow 머리가 없다');
  assert.match(lua, /"204"|'204'/, '원본 확인 실패를 204로 버리지 않는다');
  for (const h of ['cookie', 'authorization']) {
    assert.match(lua, new RegExp(`headers:(?:remove|replace)\\w*\\(\\s*["']${h}["']`, 'i'), `Lua가 ${h}를 지우지 않는다`);
  }
  // 이 서비스는 토큰 확인 경로가 아니다
  for (const p of byKind('EnvoyExtensionPolicy'))
    for (const l of p.spec?.lua ?? []) {
      if (l.valueRef?.name !== 'peaket-gateway-edge-lua') continue;
      if (l.filterContext?.telemetryIngress !== true) continue;
      assert.notEqual(l.filterContext?.checkTyp, true, `${p.metadata?.name}: 텔레메트리 입구가 토큰 typ 확인을 켠다`);
    }
});

// Envoy Gateway v1.10.0 ClientTrafficPolicy CRD의 HTTPHeaderMutation 꼴(tools/local/cluster.mjs PINNED의 설치 파일
// https://github.com/envoyproxy/gateway/releases/download/v1.10.0/install.yaml, sha256 f87f4d59…905944e,
// spec.headers.earlyRequestHeaders.mutations.items): 항목마다 키가 정확히 하나(minProperties·maxProperties 1)이고
// remove(글, 목록 아님) · removeOnMatch({type?, value}) · write({action?: Add|Set|AddIfAbsent|SetIfExists, header: {name, value}, keepEmptyValue?}) 가운데 하나다.
// 'set' 항목 키나 목록 remove는 kind의 kubectl apply가 막는다(2026-12-07 run 47737896830, CIFIX-mq-2026-12-07 3절 F)
const MUTATION_KEYS = ['remove', 'removeOnMatch', 'write'];
const WRITE_ACTIONS = ['Add', 'Set', 'AddIfAbsent', 'SetIfExists'];
const MATCH_TYPES = ['Exact', 'Prefix', 'Suffix', 'RegularExpression'];

/** mutations 항목 하나가 CRD 꼴을 어기는 까닭(맞으면 null) */
function mutationShapeError(m) {
  if (!m || typeof m !== 'object' || Array.isArray(m)) return `객체가 아니다: ${JSON.stringify(m)}`;
  const keys = Object.keys(m);
  if (keys.length !== 1) return `키가 하나가 아니다: ${JSON.stringify(keys)}`;
  const [k] = keys;
  if (!MUTATION_KEYS.includes(k)) return `알 수 없는 키 ${k}`;
  const v = m[k];
  if (k === 'remove') return typeof v === 'string' && v.length > 0 ? null : `remove가 글이 아니다: ${JSON.stringify(v)}`;
  if (k === 'removeOnMatch') {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return `removeOnMatch가 객체가 아니다: ${JSON.stringify(v)}`;
    if (typeof v.value !== 'string' || v.value.length === 0) return `removeOnMatch.value가 없다: ${JSON.stringify(v)}`;
    if (v.type !== undefined && !MATCH_TYPES.includes(v.type)) return `removeOnMatch.type ${v.type}`;
    const extra = Object.keys(v).filter((x) => !['type', 'value'].includes(x));
    return extra.length ? `removeOnMatch의 알 수 없는 키 ${extra}` : null;
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return `write가 객체가 아니다: ${JSON.stringify(v)}`;
  const extra = Object.keys(v).filter((x) => !['action', 'header', 'keepEmptyValue'].includes(x));
  if (extra.length) return `write의 알 수 없는 키 ${extra}`;
  if (v.action !== undefined && !WRITE_ACTIONS.includes(v.action)) return `write.action ${v.action}`;
  if (v.keepEmptyValue !== undefined && typeof v.keepEmptyValue !== 'boolean') return `write.keepEmptyValue ${v.keepEmptyValue}`;
  const h = v.header;
  if (!h || typeof h !== 'object' || Array.isArray(h)) return `write.header가 객체가 아니다: ${JSON.stringify(h)}`;
  if (typeof h.name !== 'string' || h.name.length === 0 || typeof h.value !== 'string' || h.value.length === 0) return `write.header의 name·value가 글이 아니다: ${JSON.stringify(h)}`;
  const hExtra = Object.keys(h).filter((x) => !['name', 'value'].includes(x));
  return hExtra.length ? `write.header의 알 수 없는 키 ${hExtra}` : null;
}

test('V-T56 ① CIFIXMQ ③ x-peaket-origin-app은 지우고 옮긴 뒤 승격하며 x-peaket-app은 바깥 값을 믿지 않는다(mutations는 Envoy Gateway v1.10.0 HTTPHeaderMutation 꼴)', () => {
  const client = named('ClientTrafficPolicy', 'gw-fan-client');
  assert.ok(client, 'ClientTrafficPolicy gw-fan-client가 없다');
  const early = client.spec?.headers?.earlyRequestHeaders;
  assert.ok(early, 'earlyRequestHeaders가 없다');

  const raw = early.mutations ?? [];
  assert.ok(Array.isArray(raw) && raw.length >= 3, `mutations가 세 차례(지우기·옮기기·지우기)보다 적다: ${JSON.stringify(raw)}`);
  const bad = raw.map((m, i) => [i, mutationShapeError(m)]).filter(([, e]) => e !== null);
  assert.deepEqual(bad, [], 'mutations 항목이 CRD 꼴(키 하나: remove 글·removeOnMatch·write)이 아니다');

  const removeOrigin = raw.findIndex((m) => lc(m.remove ?? '') === 'x-peaket-origin-app');
  const promote = raw.findIndex(
    (m) => m.write?.action === 'Set' && lc(m.write?.header?.name ?? '') === 'x-peaket-origin-app' && /^%REQ\(x-peaket-app\)%$/i.test(String(m.write?.header?.value ?? '')),
  );
  const removeApp = raw.findIndex((m, i) => i > promote && lc(m.remove ?? '') === 'x-peaket-app');

  assert.ok(removeOrigin >= 0, 'mutations가 바깥에서 온 x-peaket-origin-app을 먼저 지우지 않는다');
  assert.ok(promote >= 0, 'mutations가 x-peaket-app 값을 x-peaket-origin-app으로 옮기지 않는다(write.action Set, header.value %REQ(x-peaket-app)%)');
  assert.ok(removeApp >= 0, '옮긴 뒤 x-peaket-app을 지우는 차례가 없다');
  assert.ok(removeOrigin < promote, `차례: x-peaket-origin-app 지우기(${removeOrigin}) < 승격(${promote})`);
  assert.ok(promote < removeApp, `차례: 승격(${promote}) < x-peaket-app 지우기(${removeApp})`);

  const lua = commonLua();
  assert.match(lua, /x-peaket-origin-app/, 'Lua가 보존한 앱 머리를 읽지 않는다');
  assert.match(lua, /x-peaket-app/, 'Lua가 앱 머리를 승격하지 않는다');
  assert.match(lua, /verified/, 'Lua가 원본 확인 결과를 보지 않는다');
  for (const app of ['web', 'partner', 'console', 'scanner']) {
    assert.match(lua, new RegExp(`["']${app}["']`), `Lua가 앱 열거 값 ${app}을 보지 않는다`);
  }
});

test('V-T56 ① 허니팟 GET 경로는 텔레메트리 라우트에 걸리지 않는다(경로 셋만 Exact)', () => {
  const route = routeSource();
  const matches = routeMatches(route);
  for (const m of matches) {
    assert.equal(m.path?.type, 'Exact', `PathPrefix/정규식 맞춤이 있다: ${JSON.stringify(m.path)}`);
    assert.ok(TELEMETRY_PATHS.includes(m.path?.value), `목록 밖 경로를 받는다: ${m.path?.value}`);
  }
  // 허니팟은 문서상 /_t/ 아래 숨은 링크 하나이고 GET이다. 이 라우트는 GET도, 목록 밖 경로도 받지 않는다
  const wildcard = matches.some((m) => m.path?.type !== 'Exact' || (m.method ?? 'POST') !== 'POST');
  assert.equal(wildcard, false, '허니팟 GET이 걸릴 수 있는 맞춤이 있다');
  // 다른 게이트웨이 원천에는 텔레메트리 경로를 두지 않는다(계획 §7.1)
  for (const f of readdirSync(ROUTES).filter((n) => /\.ya?ml$/.test(n) && n !== 'gw-fan.yaml')) {
    const text = readFileSync(join(ROUTES, f), 'utf8');
    for (const p of TELEMETRY_PATHS) assert.ok(!text.includes(p), `${f}에 ${p}가 있다`);
  }
});
