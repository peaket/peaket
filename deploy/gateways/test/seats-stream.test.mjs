// gw-fan 좌석 델타 WebSocket 라우트의 정의 정적 시험(BUILD_ORDER HOT-415, 기능 F-09-9 계획 §4.2·§5.2, 시험 S-T44 ②③④⑥).
// 정본: docs/features/seat-hold.md §7(게이트웨이 첫 방어선)·S-T44 행, docs/infra.md §4.1 '입장 토큰 확인'의 '좌석 델타 WebSocket'·'경로별 시간 상한'·
// '길게 쥐는 라우트'·'토큰 확인과 인가'·'접근 로그', docs/security/asvs/seat-hold.md 4.4.2·4.4.3, docs/security/authz-matrix.md '구매 경로', ADR-0429 결정 1~6.
// 이름(라우트·정책·규칙)은 계획 §4.2의 공개 인터페이스다. 값(경로·백엔드·시간 상한·차단 상한·발급자·대상·쿠키·스코프·출처·설정)은 정본에서 그대로 적고
// 정의 파일이나 도구 코드에서 가져오지 않는다(docs/architecture.md §8.6 '자주 놓친 결함'). 동작(101·401·403, 대역에 닿지 않음)은
// tools/local/e2e/gateway-seats-stream.e2e.mjs(kind)가 본다. 정의 파일이 하나도 없으면 모든 시험이 실패한다(빈 결과가 통과로 새지 않게).
// 실행(저장소 뿌리): node --test "deploy/gateways/test/*.test.mjs"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAllDocuments } from 'yaml';

const HERE = dirname(fileURLToPath(import.meta.url));
const DIR = resolve(HERE, '..');

// ---- 정본 값 ----
/** 계획 §4.2의 이름(ADR-0429 결정 1·2·3·5, docs/infra.md §4.1 '길게 쥐는 라우트'의 gw-fan-long-hold) */
const ROUTE = 'gw-fan-seats-stream';
const RULE = 'seats-stream';
const SECURITY = 'gw-fan-seats-stream-security';
const EDGE = 'gw-fan-seats-stream-edge';
const LONG_HOLD_POLICY = 'gw-fan-long-hold';
const NS = 'envoy-gateway-system';
/** 좌석 델타 경로(docs/frontend.md §4.4.1, seat-hold §7): GET /v1/events/{eventId}/seats/stream, gw-fan api 호스트 */
const API_HOST = 'api.peaket.example';
const STREAM_OK = ['/v1/events/e1/seats/stream', '/v1/events/01JF8Z0ABCDEF/seats/stream', '/v1/events/evt-2026_12.04/seats/stream'];
const STREAM_NOT = [
  '/v1/events//seats/stream',
  '/v1/events/e1/x/seats/stream',
  '/v1/events/e1/seats/stream/',
  '/v1/events/e1/seats/stream/x',
  '/v1/events/e1/seats/streams',
  '/v1/events/e1/seats',
  '/v1/events/e1/seat/stream',
  '/v2/events/e1/seats/stream',
  '/x/v1/events/e1/seats/stream',
];
/** 백엔드(ADR-0429 결정 1): purchase 네임스페이스 realtime-gw 8080 */
const BACKEND = { name: 'realtime-gw', namespace: 'purchase', port: 8080 };
/** 요청 시간 상한을 끈다(docs/infra.md §4.1 '경로별 시간 상한') */
const NO_REQUEST_TIMEOUT = '0s';
/** 길게 쥐는 라우트의 차단 상한 세 칸(docs/infra.md §4.1 '길게 쥐는 라우트', 65,536 [가정]) */
const LONG_HOLD = { maxConnections: 65536, maxParallelRequests: 65536, maxPendingRequests: 65536 };
/** 게이트웨이가 만든 503의 Problem 본문과 Retry-After(docs/infra.md §4.1 '게이트웨이 차단 상한', V-T43 ②) */
const PROBLEM_503 = { type: 'about:blank', title: 'Service Unavailable', status: 503 };
const RETRY_AFTER_503 = '2';
/** 들어올 때 머리 고치기(docs/infra.md §4.1 '들어올 때 지우고 넣는 머리'·'클라이언트 IP', observability §6) */
const APP = 'web';
const XFF = '%DOWNSTREAM_REMOTE_ADDRESS_WITHOUT_PORT%';
const BROWSER_TRACEPARENT = 'x-peaket-browser-traceparent';
/** 바꾸거나 지우면 안 되는 핸드셰이크 머리(ADR-0429 결정 6: 하위 프로토콜은 바꾸지 않고 넘긴다, realtime-gw가 Origin·하위 프로토콜을 다시 본다) */
const HANDSHAKE_HEADERS = ['sec-websocket-protocol', 'sec-websocket-key', 'sec-websocket-version', 'upgrade', 'connection', 'origin'];
/** 팬 토큰 확인(docs/features/identity.md §3, docs/infra.md §4.1 '토큰 확인과 인가') */
const FAN_ISSUER = 'https://identity.peaket.example';
const FAN_AUDIENCE = 'fan';
const FAN_JWKS_PATH = '/internal/jwks/fan.json';
const JWKS_CACHE_SECONDS = 300;
const ACCESS_COOKIE = '__Secure-peaket_at';
const BEARER_PREFIX = 'Bearer ';
const CLAIM_HEADERS = [
  ['X-User-Id', 'sub'],
  ['X-Session-Id', 'sid'],
  ['X-User-Aud', 'aud'],
  ['X-User-Scope', 'scope'],
  ['X-User-Pid', 'pid'],
  ['X-User-Pid-Prev', 'pid_prev'],
];
/** 구매 경로 스코프(docs/security/authz-matrix.md '구매 경로') */
const BUY_SCOPE = 'ticket:buy';
/** 공통 Lua 설정(ADR-0429 결정 3, docs/infra.md §4.1 '좌석 델타 WebSocket': 구매 경로 설정에서 corsOrigin을 빼고 admissionFrom·wsOrigin을 더한 것) */
const COMMON_LUA = 'peaket-gateway-edge-lua';
const WWW = 'https://www.peaket.example';
const ADMISSION_ISSUER = 'https://queue.peaket.example';
const LUA_CONTEXT = {
  originVerify: true,
  checkTyp: true,
  tokenCookie: ACCESS_COOKIE,
  tokenScheme: 'Bearer',
  admission: true,
  admissionIssuer: ADMISSION_ISSUER,
  admissionFrom: 'subprotocol',
  wsOrigin: WWW,
};
/** 입장 토큰을 싣는 하위 프로토콜 값의 앞말(docs/frontend.md §4.4.1, ADR-0079 결정 10) */
const AUTH_PREFIX = 'peaket.auth.';

// ---- 읽기 ----
function loadObjects(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const f of readdirSync(dir).filter((n) => /\.ya?ml$/.test(n)).sort()) {
    for (const d of parseAllDocuments(readFileSync(join(dir, f), 'utf8'))) {
      if (d.errors.length) throw new Error(`${f}: ${d.errors[0].message}`);
      const o = d.toJS();
      if (o && typeof o === 'object') out.push({ ...o, __file: f });
    }
  }
  return out;
}
const OBJECTS = loadObjects(DIR);
const requireDefinitions = () => assert.ok(OBJECTS.length > 0, `deploy/gateways/*.yaml에 게이트웨이 정의가 없다(${DIR})`);

const lc = (s) => String(s).toLowerCase();
const byKind = (kind) => OBJECTS.filter((o) => o.kind === kind);
const named = (kind, name) => byKind(kind).find((o) => o.metadata?.name === name);
const nameOf = (o) => o.metadata?.name;
const refsOf = (p) => [...(p.spec?.targetRefs ?? []), ...(p.spec?.targetRef ? [p.spec.targetRef] : [])];
/** 그 라우트(또는 그 규칙)를 이름으로 겨누거나 이름표 고르개로 고른 정책 */
function targetsRoute(p, route) {
  if (refsOf(p).some((t) => t.kind === 'HTTPRoute' && t.name === nameOf(route))) return true;
  const labels = route.metadata?.labels ?? {};
  return (p.spec?.targetSelectors ?? []).some((s) => s.kind === 'HTTPRoute' && Object.keys(s.matchLabels ?? {}).length > 0 && Object.entries(s.matchLabels).every(([k, v]) => labels[k] === v));
}
const policiesOnRoute = (kind, route) => byKind(kind).filter((p) => targetsRoute(p, route));
/** 게이트웨이를 겨눈 정책 */
const gatewayPolicies = (kind, gw) => byKind(kind).filter((p) => refsOf(p).some((t) => t.kind === 'Gateway' && t.name === gw));
const routesOf = (gw) => byKind('HTTPRoute').filter((r) => (r.spec?.parentRefs ?? []).some((p) => p.name === gw));

/** 키 이름이 같은 값을 모두 찾는다(소문자·밑줄 무시) */
const normKey = (k) => lc(k).replaceAll('_', '');
function findKey(obj, key, out = []) {
  if (Array.isArray(obj)) for (const v of obj) findKey(v, key, out);
  else if (obj && typeof obj === 'object')
    for (const [k, v] of Object.entries(obj)) {
      if (normKey(k) === normKey(key)) out.push(v);
      findKey(v, key, out);
    }
  return out;
}

/** 이 시험의 라우트. 없으면 단언으로 실패한다 */
function streamRoute() {
  requireDefinitions();
  const r = named('HTTPRoute', ROUTE);
  assert.ok(r, `HTTPRoute ${ROUTE}가 없다(ADR-0429 결정 1, deploy/gateways/gw-fan.yaml)`);
  return r;
}

/** 경로 맞춤(정규식은 RE2 전체 맞춤을 ^(?:…)$로 흉내 낸다). 맞으면 참 */
function matches(match, method, path) {
  if (match.method && match.method !== method) return false;
  const p = match.path ?? { type: 'PathPrefix', value: '/' };
  const v = p.value ?? '/';
  if (p.type === 'Exact') return v === path;
  if (p.type === 'RegularExpression') return new RegExp(`^(?:${v})$`).test(path);
  const pre = v.endsWith('/') ? v : `${v}/`;
  return path === v || path.startsWith(pre) || v === '/';
}
/** gw-fan api 호스트에서 (메서드, 경로)를 백엔드로 넘기는 (라우트, 규칙) 전부 */
function forwardingRules(method, path) {
  const out = [];
  for (const route of routesOf('gw-fan')) {
    const hosts = route.spec?.hostnames ?? [];
    if (hosts.length && !hosts.includes(API_HOST)) continue;
    for (const rule of route.spec?.rules ?? [])
      if ((rule.backendRefs ?? []).length > 0 && (rule.matches ?? [{}]).some((m) => matches(m, method, path))) out.push({ route: nameOf(route), rule: rule.name ?? '(이름 없음)' });
  }
  return out;
}

/** 공통 Lua(ConfigMap peaket-gateway-edge-lua)를 쓰는 lua 항목의 filterContext들 */
const commonLuaContexts = (policies) =>
  policies.flatMap((p) => (p.spec?.lua ?? []).filter((l) => l.valueRef?.kind === 'ConfigMap' && l.valueRef?.name === COMMON_LUA).map((l) => l.filterContext ?? {}));

/** 응답 고치기 */
function codesOf(entry) {
  return findKey(entry.match ?? {}, 'statusCodes')
    .flat()
    .map((c) => (typeof c === 'number' ? c : Number(c?.value)));
}
const headerValues = (o, name) => [...(o.response?.header?.set ?? []), ...(o.response?.header?.add ?? [])].filter((h) => lc(h.name) === lc(name)).map((h) => String(h.value));
const inlineBody = (o) => findKey(o.response ?? {}, 'inline').find((v) => typeof v === 'string');

// ===================== 라우트(⑥ 시간 상한, 경로·백엔드·머리) =====================

test('S-T44 ⑥ gw-fan api에 /v1/events/[^/]+/seats/stream GET 하나만 맞추는 라우트 gw-fan-seats-stream(이름표 token-buy, 들어올 때 머리 고치기), 백엔드 purchase/realtime-gw:8080, timeouts.request 0s', () => {
  const r = streamRoute();
  assert.equal(r.metadata?.namespace, NS, '네임스페이스');
  assert.equal(r.metadata?.labels?.['peaket.io/auth'], 'token-buy', '이름표 peaket.io/auth(ADR-0429 결정 1)');
  assert.deepEqual(
    (r.spec?.parentRefs ?? []).map((p) => ({ name: p.name, sectionName: p.sectionName })),
    [{ name: 'gw-fan', sectionName: 'api' }],
    'parentRefs: gw-fan의 api 리스너 하나',
  );
  assert.deepEqual(r.spec?.hostnames, [API_HOST], 'hostnames');
  const rules = r.spec?.rules ?? [];
  assert.equal(rules.length, 1, `규칙이 하나여야 한다(${rules.length})`);
  const rule = rules[0];
  assert.equal(rule.name, RULE, '규칙 이름(계획 §4.2)');
  // 맞춤: GET 하나, 경로 정규식이 좌석 델타 경로만 맞춘다(회차 마디 하나, 앞뒤 덧붙임 없음)
  const ms = rule.matches ?? [];
  assert.equal(ms.length, 1, `맞춤이 하나여야 한다(${ms.length})`);
  assert.equal(ms[0].method, 'GET', '메서드는 GET 하나(메서드 없는 맞춤은 모든 메서드를 받는다)');
  assert.equal(ms[0].path?.type, 'RegularExpression', '경로 맞춤 종류');
  for (const p of STREAM_OK) assert.ok(matches(ms[0], 'GET', p), `맞아야 하는 경로: ${p}`);
  for (const p of STREAM_NOT) assert.ok(!matches(ms[0], 'GET', p), `맞으면 안 되는 경로: ${p}`);
  assert.equal(ms[0].headers, undefined, '머리 맞춤을 걸지 않는다(Upgrade 머리로 가르지 않는다)');
  assert.equal(ms[0].queryParams, undefined, '쿼리 맞춤을 걸지 않는다');
  // 들어올 때 머리 고치기: x-peaket-app web, x-forwarded-for 다시 쓰기, 브라우저 traceparent 지우기(다른 API 라우트와 같다)
  const mods = (rule.filters ?? []).filter((f) => f.type === 'RequestHeaderModifier').map((f) => f.requestHeaderModifier ?? {});
  assert.equal(mods.length, 1, `RequestHeaderModifier가 하나여야 한다(${mods.length})`);
  const set = Object.fromEntries([...(mods[0].set ?? []), ...(mods[0].add ?? [])].map((h) => [lc(h.name), h.value]));
  assert.equal(set['x-peaket-app'], APP, 'x-peaket-app');
  assert.equal(set['x-forwarded-for'], XFF, 'x-forwarded-for');
  assert.ok((mods[0].remove ?? []).map(lc).includes(BROWSER_TRACEPARENT), `${BROWSER_TRACEPARENT}를 지우지 않는다`);
  // 핸드셰이크 머리(하위 프로토콜·Origin·Upgrade)는 라우트 필터도 게이트웨이의 들어올 때 머리도 바꾸거나 지우지 않는다(ADR-0429 결정 6)
  const touched = [...(mods[0].set ?? []), ...(mods[0].add ?? [])].map((h) => lc(h.name)).concat((mods[0].remove ?? []).map(lc));
  const early = gatewayPolicies('ClientTrafficPolicy', 'gw-fan').map((p) => p.spec?.headers?.earlyRequestHeaders ?? {});
  assert.ok(early.length > 0, 'gw-fan ClientTrafficPolicy가 없다');
  const earlyTouched = early.flatMap((e) => [...(e.set ?? []), ...(e.add ?? [])].map((h) => lc(h.name)).concat((e.remove ?? []).map(lc)));
  const earlyPrefixes = early.flatMap((e) => findKey(e, 'removeOnMatch').flat()).map((m) => lc(m?.value ?? ''));
  for (const h of HANDSHAKE_HEADERS) {
    assert.ok(!touched.includes(h), `라우트 필터가 ${h}를 바꾸거나 지운다`);
    assert.ok(!earlyTouched.includes(h), `gw-fan earlyRequestHeaders가 ${h}를 바꾸거나 지운다`);
    assert.ok(!earlyPrefixes.some((p) => p !== '' && h.startsWith(p)), `gw-fan earlyRequestHeaders 앞부분 지우기가 ${h}에 닿는다`);
  }
  // 다른 필터(응답 고치기·되돌리기·확장 필터)는 두지 않는다
  assert.deepEqual(
    (rule.filters ?? []).map((f) => f.type),
    ['RequestHeaderModifier'],
    '필터는 머리 고치기 하나',
  );
  // 백엔드: purchase/realtime-gw:8080 하나
  const be = rule.backendRefs ?? [];
  assert.equal(be.length, 1, `backendRefs가 하나여야 한다(${be.length})`);
  assert.ok(be[0].kind === undefined || be[0].kind === 'Service', `백엔드 종류 ${be[0].kind}`);
  assert.ok(be[0].group === undefined || be[0].group === '', `백엔드 group ${be[0].group}`);
  assert.deepEqual({ name: be[0].name, namespace: be[0].namespace, port: be[0].port }, BACKEND, '백엔드');
  // 시간 상한: 요청 시간 상한을 끈다(0s). 되보내기(retry)는 두지 않는다(ADR-0009 결정 3)
  assert.equal(rule.timeouts?.request, NO_REQUEST_TIMEOUT, 'timeouts.request(0s, docs/infra.md §4.1 경로별 시간 상한)');
  assert.equal(rule.retry, undefined, '규칙에 retry가 있다');
  // 다른 네임스페이스의 Service를 겨누므로 purchase 네임스페이스 ReferenceGrant가 envoy-gateway-system의 HTTPRoute를 받아야 한다
  const grants = byKind('ReferenceGrant').filter(
    (g) =>
      g.metadata?.namespace === BACKEND.namespace &&
      (g.spec?.from ?? []).some((f) => f.group === 'gateway.networking.k8s.io' && f.kind === 'HTTPRoute' && f.namespace === NS) &&
      (g.spec?.to ?? []).some((t) => (t.group ?? '') === '' && t.kind === 'Service' && (t.name === undefined || t.name === BACKEND.name)),
  );
  assert.ok(grants.length > 0, `${BACKEND.namespace} 네임스페이스에 ${NS}의 HTTPRoute가 Service를 겨누게 하는 ReferenceGrant가 없다`);
});

test('S-T44 ⑥ gw-fan api에서 좌석 델타 경로를 백엔드로 넘기는 규칙은 GET의 gw-fan-seats-stream 하나뿐이고 다른 메서드는 어느 라우트도 넘기지 않는다', () => {
  streamRoute();
  for (const p of STREAM_OK) {
    assert.deepEqual(forwardingRules('GET', p), [{ route: ROUTE, rule: RULE }], `GET ${p}`);
    for (const m of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD', 'CONNECT']) assert.deepEqual(forwardingRules(m, p), [], `${m} ${p}가 백엔드로 넘어간다`);
  }
});

// ===================== ⑥ 길게 쥐는 라우트의 차단 상한 =====================

test('S-T44 ⑥ 그 라우트를 겨눈 BackendTrafficPolicy는 gw-fan-long-hold 하나이고 StrategicMerge로 차단 상한 셋만 65,536으로 올리며, 503 응답 고치기(Problem·Retry-After 2)는 게이트웨이 정책에서 그대로 닿고 retry가 없다', () => {
  const r = streamRoute();
  const own = policiesOnRoute('BackendTrafficPolicy', r);
  assert.deepEqual(own.map(nameOf), [LONG_HOLD_POLICY], `그 라우트를 겨눈 BackendTrafficPolicy(둘이면 Envoy Gateway가 하나를 버린다)`);
  const p = own[0];
  assert.equal(p.metadata?.namespace, NS, '네임스페이스');
  // 그 라우트만 겨눈다(다른 라우트·게이트웨이·규칙 이름으로 넓히지 않는다)
  assert.deepEqual(
    refsOf(p).map((t) => ({ kind: t.kind, name: t.name, sectionName: t.sectionName })),
    [{ kind: 'HTTPRoute', name: ROUTE, sectionName: undefined }],
    `${LONG_HOLD_POLICY}의 대상`,
  );
  assert.equal(p.spec?.targetSelectors, undefined, `${LONG_HOLD_POLICY}가 이름표 고르개로 다른 라우트를 고른다`);
  assert.equal(p.spec?.mergeType, 'StrategicMerge', 'mergeType(게이트웨이 정책의 응답 고치기를 함께 받는다)');
  assert.deepEqual(p.spec?.circuitBreaker, LONG_HOLD, '차단 상한 세 칸(다른 칸 없이)');
  // 이 정책은 상한만 올린다: 응답 고치기·한도·되보내기·시간 상한 칸을 두지 않는다(게이트웨이 정책과 합쳐 그쪽 값이 닿게)
  assert.deepEqual(
    Object.keys(p.spec ?? {})
      .filter((k) => !['targetRefs', 'targetRef'].includes(k))
      .sort(),
    ['circuitBreaker', 'mergeType'],
    `${LONG_HOLD_POLICY}의 spec 칸`,
  );
  // 합친 결과: 게이트웨이 gw-fan을 겨눈 정책의 503 응답 고치기가 그 라우트에 닿는다
  const gw = gatewayPolicies('BackendTrafficPolicy', 'gw-fan');
  assert.ok(gw.length > 0, 'gw-fan을 겨눈 BackendTrafficPolicy가 없다');
  const list = [p, ...gw].flatMap((x) => (x.spec?.responseOverride ?? []).map((o) => ({ policy: nameOf(x), o }))).filter(({ o }) => codesOf(o).includes(503));
  assert.ok(list.length > 0, '그 라우트에 닿는 503 응답 고치기가 없다');
  for (const { policy, o } of list) {
    assert.deepEqual(findKey(o, 'source'), ['Local'], `${policy} 503: source Local`);
    assert.equal(o.response?.contentType, 'application/problem+json', `${policy} 503: 형식`);
    assert.deepEqual(JSON.parse(inlineBody(o) ?? 'null'), PROBLEM_503, `${policy} 503: 본문`);
    assert.deepEqual(headerValues(o, 'Retry-After'), [RETRY_AFTER_503], `${policy} 503: Retry-After`);
  }
  for (const x of [p, ...gw]) assert.deepEqual(findKey(x.spec ?? {}, 'retry'), [], `${nameOf(x)}: retry 칸이 있다(ADR-0009 결정 3)`);
});

// ===================== ⑥ 접근 로그·추적 설정에 하위 프로토콜이 없다 =====================

/** 접근 로그·추적·지표 설정(EnvoyProxy telemetry)과 EnvoyPatchPolicy 가운데 하위 프로토콜 머리를 가리키는 자리 */
function subprotocolMentions(objects) {
  const out = [];
  for (const o of objects) {
    const parts = o.kind === 'EnvoyProxy' ? { telemetry: o.spec?.telemetry, bootstrap: o.spec?.bootstrap } : o.kind === 'EnvoyPatchPolicy' ? { spec: o.spec } : {};
    for (const [where, v] of Object.entries(parts)) if (v !== undefined && lc(JSON.stringify(v)).includes('sec-websocket-protocol')) out.push(`${o.kind}/${nameOf(o)} ${where}`);
  }
  return out;
}

test('S-T44 ⑥ 접근 로그 형식·추적 설정 어디에도 sec-websocket-protocol이 없다(칸을 더한 사본은 잡는다)', () => {
  requireDefinitions();
  const proxies = byKind('EnvoyProxy');
  // 게이트웨이 다섯이 받는 프록시 설정 둘(peaket-proxy, gw-queue의 peaket-proxy-queue)이 모두 접근 로그 JSON 형식과 추적 설정을 가진다(빈 대상으로 통과하지 않게)
  const withLog = proxies.filter((p) => findKey(p.spec?.telemetry ?? {}, 'json').length > 0);
  const withTracing = proxies.filter((p) => p.spec?.telemetry?.tracing !== undefined);
  assert.ok(withLog.length >= 2, `접근 로그 JSON 형식이 있는 EnvoyProxy가 ${withLog.length}개다`);
  assert.ok(withTracing.length >= 2, `추적 설정이 있는 EnvoyProxy가 ${withTracing.length}개다`);
  const real = [...proxies, ...byKind('EnvoyPatchPolicy')];
  assert.deepEqual(subprotocolMentions(real), [], '접근 로그·추적·패치 설정에 sec-websocket-protocol이 있다(ADR-0429 결정 6)');
  // 검사기가 칸을 실제로 잡는지: 접근 로그 JSON에 칸 하나를 더한 사본, 추적 사용자 태그에 그 머리를 더한 사본
  const copy = JSON.parse(JSON.stringify(withLog[0]));
  const json = findKey(copy.spec.telemetry, 'json')[0];
  json.subprotocol = '%REQ(SEC-WEBSOCKET-PROTOCOL)%';
  assert.deepEqual(subprotocolMentions([copy]), [`EnvoyProxy/${nameOf(copy)} telemetry`], '접근 로그 칸을 더한 사본을 잡지 못했다');
  const copy2 = JSON.parse(JSON.stringify(withTracing[0]));
  copy2.spec.telemetry.tracing.customTags = { subprotocol: { type: 'RequestHeader', requestHeader: { name: 'Sec-WebSocket-Protocol' } } };
  assert.deepEqual(subprotocolMentions([copy2]), [`EnvoyProxy/${nameOf(copy2)} telemetry`], '추적 태그를 더한 사본을 잡지 못했다');
});

// ===================== ④ 팬 토큰·ticket:buy =====================

test('S-T44 ④ 그 라우트를 겨눈 SecurityPolicy는 gw-fan-seats-stream-security 하나이고 팬 토큰(fan 키 셋·쿠키·Bearer)을 확인해 기본 거절·ticket:buy만 허용하며 cors·csrf가 없다', () => {
  const r = streamRoute();
  const own = policiesOnRoute('SecurityPolicy', r);
  assert.deepEqual(own.map(nameOf), [SECURITY], '그 라우트를 겨눈 SecurityPolicy(라우트 정책이 게이트웨이 정책을 통째로 덮는다)');
  const p = own[0];
  assert.equal(p.metadata?.namespace, NS, '네임스페이스');
  assert.deepEqual(
    refsOf(p).map((t) => ({ kind: t.kind, name: t.name, sectionName: t.sectionName })),
    [{ kind: 'HTTPRoute', name: ROUTE, sectionName: undefined }],
    `${SECURITY}의 대상`,
  );
  // 칸: 팬 토큰 확인과 인가뿐(교차 출처·출처 확인은 걸지 않는다, ADR-0429 결정 2. 다른 인증 수단도 없다)
  assert.deepEqual(
    Object.keys(p.spec ?? {})
      .filter((k) => !['targetRefs', 'targetRef'].includes(k))
      .sort(),
    ['authorization', 'jwt'],
    `${SECURITY}의 spec 칸`,
  );
  assert.equal(p.spec?.cors, undefined, 'cors');
  assert.equal(p.spec?.csrf, undefined, 'csrf');
  // 팬 토큰 제공자 하나(gw-fan 구매 경로와 같은 값)
  const providers = p.spec?.jwt?.providers ?? [];
  assert.equal(providers.length, 1, `jwt 제공자가 하나여야 한다(${providers.length}. 여럿이면 하나만 맞아도 통과한다)`);
  const fan = providers[0];
  assert.equal(fan.issuer, FAN_ISSUER, 'issuer');
  assert.deepEqual(fan.audiences, [FAN_AUDIENCE], 'audiences');
  assert.equal(new URL(fan.remoteJWKS?.uri ?? 'http://x/none').pathname, FAN_JWKS_PATH, '공개키 묶음 경로(fan 키 셋)');
  assert.equal(fan.remoteJWKS?.cacheDuration, `${JWKS_CACHE_SECONDS}s`, '공개키 묶음 캐시');
  assert.deepEqual(fan.extractFrom?.cookies, [ACCESS_COOKIE], '쿠키 자리(브라우저 WebSocket은 쿠키만 실을 수 있다)');
  assert.deepEqual(
    (fan.extractFrom?.headers ?? []).map((h) => ({ name: lc(h.name), valuePrefix: h.valuePrefix })),
    [{ name: 'authorization', valuePrefix: BEARER_PREFIX }],
    'Bearer 자리',
  );
  assert.deepEqual(
    (fan.claimToHeaders ?? []).map((h) => [h.header, h.claim]),
    CLAIM_HEADERS,
    'claimToHeaders(내부 신원 머리)',
  );
  const buy = named('SecurityPolicy', 'gw-fan-buy-security');
  assert.ok(buy, 'SecurityPolicy gw-fan-buy-security가 없다(견줄 구매 경로)');
  assert.deepEqual(fan, (buy.spec?.jwt?.providers ?? []).find((x) => x.name === fan.name), '구매 경로의 팬 토큰 제공자와 값이 같아야 한다(ADR-0429 결정 2)');
  // 인가: 기본 거절, ticket:buy 하나만 허용
  const az = p.spec?.authorization ?? {};
  assert.equal(az.defaultAction, 'Deny', 'defaultAction');
  const rules = az.rules ?? [];
  assert.equal(rules.length, 1, `인가 규칙이 하나여야 한다(${rules.length})`);
  assert.equal(rules[0].action, 'Allow', '규칙 action');
  assert.equal(rules[0].principal?.jwt?.provider, fan.name, '규칙이 그 제공자를 본다');
  assert.deepEqual(rules[0].principal?.jwt?.scopes, [BUY_SCOPE], 'scopes(ticket:buy 하나)');
  assert.equal(rules[0].principal?.jwt?.claims, undefined, '클레임 조건으로 넓히거나 좁히지 않는다');
  assert.equal(rules[0].principal?.clientCIDRs, undefined, '주소 조건으로 넓히지 않는다');
});

// ===================== ②③ 공통 Lua 설정 =====================

test('S-T44 ②③ [ASVS v5.0.0-4.4.2] [ASVS v5.0.0-4.4.3] 그 라우트를 겨눈 공통 Lua 설정은 admission·admissionIssuer·admissionFrom subprotocol·wsOrigin www·checkTyp·originVerify·tokenCookie·tokenScheme뿐이다(corsOrigin·csrfOrigin 없음)', () => {
  const r = streamRoute();
  const own = policiesOnRoute('EnvoyExtensionPolicy', r);
  assert.deepEqual(own.map(nameOf), [EDGE], '그 라우트를 겨눈 EnvoyExtensionPolicy(라우트 정책이 게이트웨이 정책을 통째로 덮는다)');
  const p = own[0];
  assert.equal(p.metadata?.namespace, NS, '네임스페이스');
  assert.deepEqual(
    refsOf(p).map((t) => ({ kind: t.kind, name: t.name, sectionName: t.sectionName })),
    [{ kind: 'HTTPRoute', name: ROUTE, sectionName: undefined }],
    `${EDGE}의 대상`,
  );
  const lua = p.spec?.lua ?? [];
  assert.equal(lua.length, 1, `lua 항목이 하나여야 한다(${lua.length})`);
  assert.deepEqual(
    { kind: lua[0].valueRef?.kind, name: lua[0].valueRef?.name },
    { kind: 'ConfigMap', name: COMMON_LUA },
    '공통 Lua ConfigMap을 쓴다',
  );
  assert.equal(lua[0].inline, undefined, '인라인 Lua를 따로 두지 않는다');
  assert.deepEqual(lua[0].filterContext, LUA_CONTEXT, 'filterContext(ADR-0429 결정 3, docs/infra.md §4.1 좌석 델타 WebSocket)');
  assert.equal(p.spec?.wasm, undefined, 'wasm 확장');
  assert.equal(p.spec?.extProc, undefined, 'extProc 확장');
});

test('S-T44 ③⑤ admissionFrom·wsOrigin 설정은 gw-fan-seats-stream 밖(gw-fan-buy 구매 경로·다른 라우트·게이트웨이에 건 정책)에 없다', () => {
  streamRoute();
  const uses = byKind('EnvoyExtensionPolicy').flatMap((p) => commonLuaContexts([p]).map((ctx) => ({ p, ctx })));
  const withWs = uses.filter(({ ctx }) => 'admissionFrom' in ctx || 'wsOrigin' in ctx);
  assert.deepEqual(
    withWs.map(({ p }) => nameOf(p)),
    [EDGE],
    'admissionFrom·wsOrigin을 싣는 정책',
  );
  // 구매 경로(이름표 peaket.io/route: gw-fan-buy)는 X-Admission-Token과 주소의 회차(⑨)를 그대로 본다
  const buyRoutes = byKind('HTTPRoute').filter((x) => x.metadata?.labels?.['peaket.io/route'] === 'gw-fan-buy');
  assert.ok(buyRoutes.length > 0, '구매 경로 라우트가 없다');
  for (const br of buyRoutes)
    for (const ctx of commonLuaContexts(policiesOnRoute('EnvoyExtensionPolicy', br))) {
      assert.equal(ctx.admission, true, `${nameOf(br)}: admission`);
      assert.equal(ctx.admissionFrom, undefined, `${nameOf(br)}: admissionFrom`);
      assert.equal(ctx.wsOrigin, undefined, `${nameOf(br)}: wsOrigin`);
    }
});

// ===================== ③ 공통 Lua 원문(동작은 kind 시험) =====================

test('S-T44 ③ 공통 Lua 원문이 설정 admissionFrom(subprotocol)·wsOrigin을 읽고 sec-websocket-protocol 머리의 peaket.auth. 값을 고르며, 머리 주석의 설정 목록에 두 설정이 있다', () => {
  requireDefinitions();
  const cm = named('ConfigMap', COMMON_LUA);
  assert.ok(cm, `공통 Lua ConfigMap ${COMMON_LUA}가 없다`);
  const lua = Object.values(cm.data ?? {}).join('\n');
  const lines = lua.split('\n');
  const code = lines.filter((l) => !/^\s*--/.test(l)).join('\n');
  const comments = lines.filter((l) => /^\s*--/.test(l)).join('\n');
  // Lua 글자열(큰따옴표·작은따옴표)
  const strings = [...code.matchAll(/"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'/g)].map((m) => m[1] ?? m[2]);
  assert.ok(strings.length > 0, 'Lua 원문에 글자열이 없다');
  for (const s of ['admissionFrom', 'wsOrigin', 'subprotocol']) assert.ok(strings.includes(s), `코드에 설정 글 "${s}"가 없다`);
  assert.ok(
    strings.some((s) => lc(s) === 'sec-websocket-protocol'),
    '코드가 sec-websocket-protocol 머리를 읽지 않는다',
  );
  // 앞말은 글자 그대로(평문 찾기) 또는 Lua 패턴으로 벗긴 꼴
  assert.ok(
    strings.some((s) => s === AUTH_PREFIX || s === AUTH_PREFIX.replaceAll('.', '%.') || s === `^${AUTH_PREFIX.replaceAll('.', '%.')}`),
    `코드에 하위 프로토콜 앞말 ${AUTH_PREFIX}가 없다`,
  );
  // 머리 주석(설정 목록)에 새 설정 둘을 적는다(계획 §3.2)
  for (const s of ['admissionFrom', 'wsOrigin']) assert.ok(comments.includes(s), `머리 주석에 설정 ${s}가 없다`);
});
