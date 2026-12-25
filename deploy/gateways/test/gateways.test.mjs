// 게이트웨이 여섯(gw-queue·gw-fan·gw-partner·gw-ops·gw-scanner·gw-staff)의 정의 파일 정적 시험(BUILD_ORDER HOT-400, 묶음 BAT-055 계획 §6의 '정' 층).
// deploy/gateways/*.yaml(쿠버네티스 객체, 여러 문서를 ---로 이음)을 읽어 kind·metadata.name·spec만 본다(계획 §5).
// 정본: docs/infra.md §4.1 'Envoy 게이트웨이의 첫 구현'·§9 '응답 보안 헤더'·'접근 로그의 복귀 경로 쿼리', docs/architecture.md §4 'CSRF 확인 규칙',
// docs/features/identity.md §3 '발급자와 검증 규칙'·'공개키 배포', docs/observability.md §6 '신뢰 경계의 추적 문맥', docs/features/search.md §8 '첫 값',
// docs/security/authz-matrix.md §5.1, docs/features/queue-admission.md §3 '응답 헤더'.
// 시험 값(호스트·출처·HSTS·Max-Age 7200·캐시 300초·한도 50/100)은 코드에서 가져오지 않고 정본 값을 그대로 적는다(docs/architecture.md §8.6 '자주 놓친 결함').
// 같은 규칙은 다섯 게이트웨이 각각을 단언한다(한 곳만 빠진 결함). 정의 파일이 하나도 없으면 모든 시험이 실패한다(빈 결과가 통과로 새지 않게).
// 실행(저장소 뿌리): node --test "deploy/gateways/test/*.test.mjs"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAllDocuments } from 'yaml';

const HERE = dirname(fileURLToPath(import.meta.url));
const DIR = resolve(HERE, '..');
const REPO = resolve(DIR, '..', '..');

// ---- 정본 값(docs/infra.md §4.1·§9, docs/features/identity.md §3) ----
const GATEWAYS = ['gw-queue', 'gw-fan', 'gw-partner', 'gw-ops', 'gw-scanner', 'gw-staff'];
/** CloudFront를 거치는 넷(gw-scanner는 거치지 않는다) */
const BEHIND_CLOUDFRONT = ['gw-queue', 'gw-fan', 'gw-partner', 'gw-ops', 'gw-staff'];
const HOSTS = {
  'gw-queue': ['queue.peaket.example', 'queue-files.peaket.example'],
  'gw-fan': ['api.peaket.example', 'www.peaket.example'],
  'gw-partner': ['partner-api.peaket.example', 'partner.peaket.example'],
  'gw-ops': ['ops-api.peaket.example'],
  'gw-scanner': ['scanner-api.peaket.example'],
  // 화면과 API가 한 호스트다(ADR-0573)
  'gw-staff': ['staff.peaket.example'],
};
/** 게이트웨이마다 허용 출처는 화면 호스트 하나(docs/infra.md §9 'CORS') */
const SCREEN = {
  'gw-queue': 'https://www.peaket.example',
  'gw-fan': 'https://www.peaket.example',
  'gw-partner': 'https://partner.peaket.example',
  'gw-ops': 'https://console.peaket.example',
  'gw-scanner': 'https://scanner.peaket.example',
  'gw-staff': 'https://staff.peaket.example',
};
const ALL_SCREENS = ['https://www.peaket.example', 'https://partner.peaket.example', 'https://console.peaket.example', 'https://scanner.peaket.example', 'https://staff.peaket.example'];
/** 허용 목록 밖 출처(목록 밖 값마다 거부를 본다): 다른 화면 넷 + 비슷한 꼴 */
const outsideOrigins = (gw) => [...ALL_SCREENS.filter((o) => o !== SCREEN[gw]), 'http://www.peaket.example', 'https://evil.example', 'null', '*'];
/** 게이트웨이마다 믿는 키 셋과 대상(identity §3 '발급자와 검증 규칙': 팬 키 셋은 fan, 관리는 partner·ops, 스태프는 scanner) */
const KEYSET = { 'gw-queue': 'fan', 'gw-fan': 'fan', 'gw-partner': 'admin', 'gw-ops': 'admin', 'gw-scanner': 'staff', 'gw-staff': 'staff' };
const AUDIENCE = { 'gw-queue': 'fan', 'gw-fan': 'fan', 'gw-partner': 'partner', 'gw-ops': 'ops', 'gw-scanner': 'scanner', 'gw-staff': 'staff' };
/** 라우트마다 넣는 x-peaket-app(infra §4.1 '들어올 때 지우고 넣는 머리') */
const APP = { 'gw-queue': 'web', 'gw-fan': 'web', 'gw-partner': 'partner', 'gw-ops': 'console', 'gw-scanner': 'scanner', 'gw-staff': 'web' };
/** 같은 출처 앱 서버 경로를 두는 게이트웨이와 그 화면 호스트(observability §6 '앱 서버가 브라우저 값을 받는 길') */
const APP_SERVER = { 'gw-fan': 'www.peaket.example', 'gw-partner': 'partner.peaket.example', 'gw-staff': 'staff.peaket.example' };
const HSTS = 'max-age=31536000; includeSubDomains';
const API_CSP = "default-src 'none'; frame-ancestors 'none'";
const MAX_AGE_SECONDS = 7200;
const JWKS_CACHE_SECONDS = 300;
const ACCESS_COOKIE = '__Secure-peaket_at';
const BROWSER_TRACEPARENT = 'x-peaket-browser-traceparent';
const ORIGIN_VERIFY = 'x-peaket-origin-verify';
const TRACE_HEADERS = ['traceparent', 'tracestate', 'baggage'];
const IDENTITY_HEADERS = ['x-user-id', 'x-session-id', 'x-user-aud', 'x-user-scope', 'x-user-pid', 'x-user-pid-prev', 'x-user-role', 'x-tenant-id'];

// ---- 읽기 ----
function loadObjects() {
  if (!existsSync(DIR)) return [];
  const out = [];
  for (const f of readdirSync(DIR).filter((n) => /\.ya?ml$/.test(n)).sort()) {
    for (const d of parseAllDocuments(readFileSync(join(DIR, f), 'utf8'))) {
      if (d.errors.length) throw new Error(`${f}: ${d.errors[0].message}`);
      const o = d.toJS();
      if (o && typeof o === 'object') out.push({ ...o, __file: f });
    }
  }
  return out;
}
const OBJECTS = loadObjects();
const RAW = existsSync(DIR)
  ? readdirSync(DIR)
      .filter((n) => /\.ya?ml$/.test(n))
      .map((n) => readFileSync(join(DIR, n), 'utf8'))
      .join('\n')
  : '';

/** 정의가 있어야 나머지 단언이 뜻이 있다(빈 폴더가 통과로 새지 않게) */
function requireDefinitions() {
  assert.ok(OBJECTS.length > 0, `deploy/gateways/*.yaml에 게이트웨이 정의가 없다(${DIR})`);
}

const lc = (s) => String(s).toLowerCase();
const byKind = (kind) => OBJECTS.filter((o) => o.kind === kind);
const named = (kind, name) => byKind(kind).find((o) => o.metadata?.name === name);
const gatewayOf = (gw) => named('Gateway', gw);
const targetsOf = (p) => [...(p.spec?.targetRefs ?? []), ...(p.spec?.targetRef ? [p.spec.targetRef] : [])];
const routesOf = (gw) => byKind('HTTPRoute').filter((r) => (r.spec?.parentRefs ?? []).some((p) => p.name === gw));
const targetsGateway = (p, gw) => targetsOf(p).some((t) => t.kind === 'Gateway' && t.name === gw);
const targetsRoute = (p, route) => targetsOf(p).some((t) => t.kind === 'HTTPRoute' && t.name === route.metadata?.name);
/** 게이트웨이에 직접 건 정책 */
const gatewayPolicies = (kind, gw) => byKind(kind).filter((p) => targetsGateway(p, gw));
/** 라우트에 닿는 정책: 라우트에 건 것이 있으면 그것, 없으면 부모 게이트웨이에 건 것(Envoy Gateway의 덮어쓰기 차례) */
function routePolicies(kind, route) {
  const own = byKind(kind).filter((p) => targetsRoute(p, route));
  if (own.length) return own;
  return (route.spec?.parentRefs ?? []).flatMap((p) => gatewayPolicies(kind, p.name));
}
/** 게이트웨이에 닿는 모든 정책(게이트웨이와 그 라우트에 건 것) */
const policiesOf = (kind, gw) => byKind(kind).filter((p) => targetsGateway(p, gw) || routesOf(gw).some((r) => targetsRoute(p, r)));

/** 키 이름을 밑줄 없이 소문자로(Envoy Gateway의 camelCase와 EnvoyPatchPolicy의 snake_case를 함께 찾는다) */
const normKey = (k) => lc(k).replaceAll('_', '');
/** 객체 안에서 키 이름이 맞는 값을 모두 찾는다 */
function findKey(obj, key, out = []) {
  if (Array.isArray(obj)) for (const v of obj) findKey(v, key, out);
  else if (obj && typeof obj === 'object')
    for (const [k, v] of Object.entries(obj)) {
      if (normKey(k) === normKey(key)) out.push(v);
      findKey(v, key, out);
    }
  return out;
}
/** 문자열 매처({exact}·{prefix})나 문자열을 글로 */
const matcherText = (m) => (typeof m === 'string' ? m : (m?.exact ?? m?.value ?? m?.prefix ?? JSON.stringify(m)));

/** EnvoyExtensionPolicy의 Lua 원문(인라인이나 같은 폴더의 ConfigMap 값) */
function luaOf(policy) {
  const out = [];
  for (const l of policy.spec?.lua ?? []) {
    if (typeof l.inline === 'string') out.push(l.inline);
    const ref = l.valueRef;
    if (ref?.kind === 'ConfigMap') {
      const cm = named('ConfigMap', ref.name);
      for (const v of Object.values(cm?.data ?? {})) out.push(String(v));
    }
  }
  return out.join('\n');
}
/** 게이트웨이에 걸린 Lua 전부(게이트웨이·라우트) */
const luaFor = (gw) => policiesOf('EnvoyExtensionPolicy', gw).map(luaOf).join('\n');

/** 게이트웨이 수준 ClientTrafficPolicy 하나 */
function clientPolicy(gw) {
  const ps = gatewayPolicies('ClientTrafficPolicy', gw);
  assert.equal(ps.length, 1, `${gw}: 게이트웨이에 건 ClientTrafficPolicy가 하나여야 한다(${ps.length}개)`);
  return ps[0];
}
const early = (gw) => clientPolicy(gw).spec?.headers?.earlyRequestHeaders ?? {};
/** earlyRequestHeaders가 그 머리를 지우는가(이름 그대로, 또는 앞부분 매처) */
function earlyRemoves(gw, name) {
  const e = early(gw);
  if ((e.remove ?? []).some((h) => lc(h) === lc(name))) return true;
  return findKey(e, 'prefix').some((p) => typeof p === 'string' && lc(name).startsWith(lc(p)));
}
const earlySet = (gw, name) => [...(early(gw).set ?? []), ...(early(gw).add ?? [])].find((h) => lc(h.name) === lc(name));

/** 라우트 규칙의 필터에서 머리 고치기(요청·응답) */
const filtersOf = (rule) => rule.filters ?? [];
const routeRules = (route) => route.spec?.rules ?? [];
const requestModifiers = (route) => routeRules(route).flatMap((r) => filtersOf(r).filter((f) => f.type === 'RequestHeaderModifier').map((f) => f.requestHeaderModifier ?? {}));
/** 백엔드로 넘기는 규칙마다 그 요청 머리를 지우는가(직접 답하는 규칙은 넘기지 않으므로 뺀다) */
const routeRemovesRequest = (route, name) => routeRules(route).filter((rule) => (rule.backendRefs ?? []).length > 0).every((rule) => filtersOf(rule).some((f) => f.type === 'RequestHeaderModifier' && (f.requestHeaderModifier?.remove ?? []).some((h) => lc(h) === lc(name))));
const routeTouchesRequest = (route, name) => requestModifiers(route).some((m) => (m.remove ?? []).some((h) => lc(h) === lc(name)));

/** 라우트·게이트웨이에 닿는 객체 전부의 글(응답 머리 정책은 HTTPRoute 필터, 확장 필터, Lua, 정책 어디에든 둘 수 있다) */
function boundText(route) {
  const parents = (route.spec?.parentRefs ?? []).map((p) => p.name);
  const ext = routeRules(route)
    .flatMap(filtersOf)
    .filter((f) => f.type === 'ExtensionRef')
    .map((f) => OBJECTS.find((o) => o.kind === f.extensionRef?.kind && o.metadata?.name === f.extensionRef?.name));
  const policies = OBJECTS.filter((o) => targetsRoute(o, route) || parents.some((g) => targetsGateway(o, g)));
  const lua = policies.filter((p) => p.kind === 'EnvoyExtensionPolicy').map(luaOf);
  return JSON.stringify([route.spec, ...ext.map((x) => x?.spec), ...policies.map((p) => p.spec)]) + '\n' + lua.join('\n');
}

/** 경로 하나가 라우트 규칙의 어느 match에 맞는가(Exact > 긴 정규식 > 긴 PathPrefix) */
function pathScore(match, method, path) {
  if (match.method && match.method !== method) return -1;
  const p = match.path ?? { type: 'PathPrefix', value: '/' };
  const v = p.value ?? '/';
  if (p.type === 'Exact') return v === path ? 100000 : -1;
  if (p.type === 'RegularExpression') return new RegExp(`^${v}$`).test(path) ? 5000 + v.length + (match.method ? 0.5 : 0) : -1; // 정규식은 앞부분 매치보다 앞이고, 긴 것이 먼저다(Envoy Gateway의 차례)
  const pre = v.endsWith('/') ? v : `${v}/`;
  return path === v || path.startsWith(pre) || v === '/' ? 10 + v.length : -1;
}
/** (게이트웨이, 호스트, 메서드, 경로)를 받는 라우트 규칙 */
function routeFor(gw, host, method, path) {
  let best = null;
  for (const route of routesOf(gw)) {
    const hosts = route.spec?.hostnames ?? [];
    if (hosts.length && !hosts.includes(host)) continue;
    for (const rule of routeRules(route)) {
      for (const m of rule.matches ?? [{}]) {
        const s = pathScore(m, method, path);
        if (s >= 0 && (!best || s > best.score)) best = { route, rule, score: s };
      }
    }
  }
  return best;
}
const backendNames = (rule) => (rule.backendRefs ?? []).map((b) => b.name);

/** Duration 글(7200s·2h·120m·2h0m0s)을 초로 */
function seconds(d) {
  if (typeof d === 'number') return d;
  const m = /^(?:(\d+)h)?(?:(\d+)m(?!s))?(?:(\d+)s)?$/.exec(String(d).trim());
  assert.ok(m && String(d).trim() !== '', `기간 꼴을 읽지 못했다: ${d}`);
  return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
}

/** 라우트에 닿는 CORS 설정(라우트에 건 SecurityPolicy가 먼저) */
const corsFor = (route) => routePolicies('SecurityPolicy', route).map((p) => p.spec?.cors).filter(Boolean);
/** 게이트웨이의 라우트 가운데 그 호스트를 받는 것 */
const routesOnHost = (gw, host) => routesOf(gw).filter((r) => (r.spec?.hostnames ?? []).includes(host));

// ===================== 호스트·내부 경로·TRACE =====================

test('[ASVS v5.0.0-3.5.4] 게이트웨이 다섯이 호스트를 나눠 듣고 한 호스트를 두 게이트웨이가 함께 듣지 않는다', () => {
  requireDefinitions();
  assert.deepEqual(byKind('Gateway').map((g) => g.metadata?.name).sort(), [...GATEWAYS].sort(), 'Gateway는 다섯뿐이다');
  const owner = new Map();
  for (const gw of GATEWAYS) {
    const listeners = gatewayOf(gw)?.spec?.listeners ?? [];
    assert.ok(listeners.length > 0, `${gw}: 리스너가 없다`);
    for (const l of listeners) {
      assert.ok(typeof l.hostname === 'string' && l.hostname !== '' && !l.hostname.includes('*'), `${gw}/${l.name}: 리스너는 호스트 하나를 정확히 적는다(${l.hostname})`);
      assert.ok(!owner.has(l.hostname) || owner.get(l.hostname) === gw, `${l.hostname}를 ${owner.get(l.hostname)}와 ${gw}가 함께 듣는다`);
      owner.set(l.hostname, gw);
    }
    assert.deepEqual([...new Set(listeners.map((l) => l.hostname))].sort(), [...HOSTS[gw]].sort(), `${gw}: 듣는 호스트`);
    for (const r of routesOf(gw)) {
      const hs = r.spec?.hostnames ?? [];
      assert.ok(hs.length > 0, `${gw}/${r.metadata?.name}: 라우트는 호스트를 적는다`);
      for (const h of hs) assert.ok(HOSTS[gw].includes(h), `${gw}/${r.metadata?.name}: 남의 호스트 ${h}`);
    }
  }
});

test('[ASVS v5.0.0-13.4.4] 다섯 게이트웨이 모두 TRACE를 405로 거절한다(규칙이 붙어 있다)', () => {
  requireDefinitions();
  for (const gw of GATEWAYS) {
    // ① 라우트 규칙: method TRACE에 맞는 규칙이 HTTPRouteFilter directResponse 405로 답하고, 그 게이트웨이의 모든 호스트를 덮는다
    const byRoute = HOSTS[gw].every((host) => {
      const hit = routeFor(gw, host, 'TRACE', '/v1/anything');
      if (!hit || !(hit.rule.matches ?? []).every((m) => m.method === 'TRACE')) return false;
      return filtersOf(hit.rule).some((f) => {
        if (f.type !== 'ExtensionRef') return false;
        const x = named(f.extensionRef?.kind, f.extensionRef?.name);
        return Number(x?.spec?.directResponse?.statusCode) === 405;
      });
    });
    // ② 게이트웨이에 건 Lua가 TRACE를 405로
    const lua = gatewayPolicies('EnvoyExtensionPolicy', gw).map(luaOf).join('\n');
    const byLua = /TRACE/.test(lua) && /405/.test(lua);
    assert.ok(byRoute || byLua, `${gw}: TRACE를 405로 거절하는 규칙이 없다`);
  }
});

/**
 * 정규식 맞춤 글에 경로 마디 `internal`이 있는가(identity §3 '공개키 배포': 게이트웨이가 내지 않는 것은 `/internal/` 경로다).
 * 앞뒤가 글자·숫자·`-`·`_`가 아닌 `internal`만 본다: `/internal/x`·`(?:/a|/internal/x)`·`/v1/(?:internal)/x`는 잡고,
 * 계약 경로의 마디 일부인 `…/internal-review`(openapi `/v1/ops/notification-templates/{templateId}/internal-review`, ADR-0391)는 잡지 않는다.
 */
const INTERNAL_SEGMENT = /(?<![A-Za-z0-9_-])internal(?![A-Za-z0-9_-])/i;
/** 백엔드로 넘기는 정규식 맞춤이 받아서는 안 되는 내부 경로 보기(identity §3, ADR-0388 결정 2의 내부 HTTP) */
const INTERNAL_SAMPLES = ['/internal/jwks/fan.json', '/internal/jwks/admin.json', '/internal/v1/orders/a1/notice-view', '/internal/x'];

test('HOT-400 [ASVS v5.0.0-13.4.5] 어느 게이트웨이 라우트도 /internal/ 경로(마디 internal)를 내지 않는다(identity §3 공개키 배포)', () => {
  requireDefinitions();
  assert.ok(byKind('HTTPRoute').length > 0, 'HTTPRoute가 없다');
  // 판정 자체가 잡아야 할 꼴과 잡지 말아야 할 꼴(판정이 약해지면 여기서 먼저 실패한다)
  for (const bad of ['/internal/jwks/[^/]+', '(?:/v1/a|/internal/x)', '/v1/(?:internal)/x', '/INTERNAL(/.*)?', '^/internal$']) assert.ok(INTERNAL_SEGMENT.test(bad), `판정이 ${bad}를 놓친다`);
  for (const ok of ['/v1/ops/notification-templates/[^/]+/internal-review', '/v1/x-internal/y', '/v1/internals']) assert.ok(!INTERNAL_SEGMENT.test(ok), `판정이 ${ok}를 잡는다`);
  for (const r of byKind('HTTPRoute')) {
    for (const rule of routeRules(r)) {
      for (const m of rule.matches ?? [{}]) {
        const v = m.path?.value ?? '/';
        assert.ok(!lc(v).startsWith('/internal'), `${r.metadata?.name}: ${v}`);
        if (m.path?.type === 'RegularExpression') {
          assert.ok(!INTERNAL_SEGMENT.test(v), `${r.metadata?.name}: 정규식 ${v}`);
          // 백엔드로 넘기는 정규식이 내부 경로를 받지 않는다(Envoy 정규식은 경로 전체 맞춤)
          if (backendNames(rule).length && m.method !== 'TRACE') for (const s of INTERNAL_SAMPLES) assert.ok(!new RegExp(`^(?:${v})$`).test(s), `${r.metadata?.name}: 정규식 ${v}가 ${s}를 받는다`);
        }
        // 뿌리 전체를 identity로 넘기면 /internal/도 나간다
        if ((m.path?.type ?? 'PathPrefix') === 'PathPrefix' && (v === '/' || v === '')) assert.ok(!backendNames(rule).some((b) => /identity/.test(b)), `${r.metadata?.name}: / 전체를 identity로 넘긴다`);
      }
      for (const f of filtersOf(rule).filter((x) => x.type === 'URLRewrite')) {
        const p = f.urlRewrite?.path ?? {};
        for (const v of [p.replacePrefixMatch, p.replaceFullPath].filter(Boolean)) assert.ok(!lc(v).startsWith('/internal'), `${r.metadata?.name}: ${v}로 다시 쓴다`);
      }
    }
  }
  for (const host of HOSTS['gw-fan']) {
    const hit = routeFor('gw-fan', host, 'GET', '/internal/jwks/fan.json');
    assert.ok(!hit || !backendNames(hit.rule).some((b) => /identity/.test(b)), `gw-fan ${host}/internal/jwks/fan.json이 identity로 간다`);
  }
});

// ===================== 들어올 때 지우고 넣는 머리 =====================

test('V-T31 ① 다섯 게이트웨이의 earlyRequestHeaders가 traceparent·tracestate·baggage·x-peaket-app·x-peaket-browser-traceparent를 지운다', () => {
  requireDefinitions();
  for (const gw of GATEWAYS) {
    for (const h of [...TRACE_HEADERS, 'x-peaket-app']) assert.ok(earlyRemoves(gw, h), `${gw}: ${h}를 지우지 않는다`);
    const copied = earlySet(gw, BROWSER_TRACEPARENT);
    if (APP_SERVER[gw]) {
      // 바깥에서 온 값은 지우거나, 받은 traceparent로 덮어쓴다(바깥 값이 그대로 남지 않는다)
      assert.ok(earlyRemoves(gw, BROWSER_TRACEPARENT) || (copied && /traceparent/i.test(copied.value)), `${gw}: 바깥 ${BROWSER_TRACEPARENT}가 그대로 남는다`);
    } else {
      assert.ok(earlyRemoves(gw, BROWSER_TRACEPARENT), `${gw}: ${BROWSER_TRACEPARENT}를 지우지 않는다`);
      assert.equal(copied, undefined, `${gw}: 앱 서버 경로가 없는 게이트웨이는 ${BROWSER_TRACEPARENT}를 넣지 않는다`);
    }
    // 추적 머리를 다시 넣지 않는다
    for (const h of TRACE_HEADERS) assert.equal(earlySet(gw, h), undefined, `${gw}: ${h}를 넣는다`);
  }
});

test('[ASVS v5.0.0-4.1.3] AZ-T4 HOT-400 identity §3 다섯 게이트웨이의 earlyRequestHeaders가 바깥에서 온 신원 머리(X-User-*·X-Session-Id·X-Tenant-Id)를 지우고 밑줄 머리를 버린다', () => {
  requireDefinitions();
  for (const gw of GATEWAYS) {
    for (const h of IDENTITY_HEADERS) assert.ok(earlyRemoves(gw, h), `${gw}: ${h}를 지우지 않는다`);
    const drop = [...findKey(clientPolicy(gw).spec, 'withUnderscoresAction'), ...findKey(clientPolicy(gw).spec, 'headersWithUnderscoresAction')];
    assert.ok(drop.includes('DropHeader'), `${gw}: 이름에 밑줄이 든 머리를 버리지 않는다(${JSON.stringify(drop)})`);
  }
});

/** 손으로 둔 브라우저 텔레메트리 입구 라우트(F-01-12, ADR-0439). 화면 배포 넷 같은 출처 POST만 받고(docs/api/guidelines.md §9 '브라우저 텔레메트리 입구',
 * docs/infra.md §4.1 '브라우저 지표 경로'), 앱 이름은 라우트 고정값이 아니라 CloudFront가 붙인 값을 원본 확인 뒤 공통 Lua가 승격한다
 * (ADR-0439 결정 4·6, infra §4.1 '`/_t/*` 앱 머리 보존'). 라우트가 web을 넣으면 라우터 단계(Lua 뒤)에서 승격한 값을 덮는다.
 * 교차 출처 요청이 아니라 CORS·출처 확인도 걸지 않는다. 아래 두 시험은 이 이름만 빼고 대신 단언을 둔다(CIFIX-mq-2026-12-07 3절 K-1·K-3).
 * 정의 자체는 telemetry-ingress.test.mjs(V-T56 ①)가 본다 */
const TELEMETRY_ROUTE = 'gw-fan-telemetry';
const telemetryRoute = () => {
  const r = named('HTTPRoute', TELEMETRY_ROUTE);
  assert.ok(r, `${TELEMETRY_ROUTE} 라우트가 없다(예외가 빈 이름을 빼고 있다)`);
  assert.deepEqual((r.spec?.parentRefs ?? []).map((p) => p.name), ['gw-fan'], `${TELEMETRY_ROUTE}: 부모 게이트웨이`);
  return r;
};

test('HOT-400 CIFIXMQ ⑥ 다섯 게이트웨이가 라우트마다 x-peaket-app을 web·web·partner·console·scanner로 넣는다(infra §4.1). 텔레메트리 입구 라우트만 고정값 없이 바깥 x-peaket-origin-app을 지운다', () => {
  requireDefinitions();
  for (const gw of GATEWAYS) {
    const routes = routesOf(gw).filter((r) => r.metadata?.name !== TELEMETRY_ROUTE);
    assert.ok(routes.length > 0, `${gw}: 라우트가 없다`);
    const atGateway = earlySet(gw, 'x-peaket-app');
    for (const r of routes) {
      const set = requestModifiers(r).flatMap((m) => m.set ?? []).filter((h) => lc(h.name) === 'x-peaket-app');
      const values = set.length ? set.map((h) => h.value) : atGateway ? [atGateway.value] : [];
      assert.deepEqual([...new Set(values)], [APP[gw]], `${gw}/${r.metadata?.name}: x-peaket-app`);
    }
  }
  // 대신 단언: 텔레메트리 입구에는 x-peaket-app 고정값이 라우트에도 게이트웨이 수준에도 없고, 라우트가 바깥 x-peaket-origin-app을 백엔드로 넘기지 않는다
  const t = telemetryRoute();
  const fixed = requestModifiers(t)
    .flatMap((m) => [...(m.set ?? []), ...(m.add ?? [])])
    .filter((h) => lc(h.name) === 'x-peaket-app');
  assert.deepEqual(fixed, [], `${TELEMETRY_ROUTE}: 라우트가 x-peaket-app을 고정값으로 넣는다`);
  assert.equal(earlySet('gw-fan', 'x-peaket-app'), undefined, 'gw-fan 게이트웨이 수준 earlyRequestHeaders가 x-peaket-app을 고정값으로 넣는다');
  assert.ok(routeRemovesRequest(t, 'x-peaket-origin-app'), `${TELEMETRY_ROUTE}: 규칙마다 x-peaket-origin-app을 지우지 않는다`);
});

test('V-T31 ② gw-fan·gw-partner의 앱 서버 라우트만 x-peaket-browser-traceparent를 넘기고 다른 라우트는 지운다', () => {
  requireDefinitions();
  for (const [gw, host] of Object.entries(APP_SERVER)) {
    const app = named('HTTPRoute', `${gw}-app`);
    assert.ok(app, `${gw}-app 라우트가 없다`);
    assert.deepEqual(app.spec?.hostnames, [host], `${gw}-app: 화면 호스트 하나`);
    assert.ok(!routeTouchesRequest(app, BROWSER_TRACEPARENT), `${gw}-app: ${BROWSER_TRACEPARENT}를 지운다`);
    const others = routesOf(gw).filter((r) => r !== app);
    assert.ok(others.length > 0, `${gw}: 앱 서버 밖 라우트가 없다`);
    for (const r of others) assert.ok(routeRemovesRequest(r, BROWSER_TRACEPARENT), `${gw}/${r.metadata?.name}: ${BROWSER_TRACEPARENT}를 규칙마다 지우지 않는다`);
  }
});

// ===================== 원본 확인과 끝단 신호 머리 =====================

test('B-T18 ④ CloudFront 뒤 넷은 Lua가 x-peaket-origin-verify를 견주어 끝단 신호 머리(CloudFront-Viewer-*·x-amzn-waf-*·x-peaket-arrival)를 지우고, gw-scanner는 늘 지운다', () => {
  requireDefinitions();
  for (const gw of BEHIND_CLOUDFRONT) {
    const lua = gatewayPolicies('EnvoyExtensionPolicy', gw).map(luaOf).join('\n');
    assert.ok(lua !== '', `${gw}: 게이트웨이에 건 Lua가 없다`);
    for (const s of [ORIGIN_VERIFY, 'cloudfront-viewer-', 'x-amzn-waf-', 'x-peaket-arrival']) assert.ok(lc(lua).includes(s), `${gw}: Lua에 ${s}가 없다`);
  }
  // gw-scanner: 원본 확인 없이 늘 지운다(earlyRequestHeaders나 Lua)
  const gw = 'gw-scanner';
  const lua = lc(gatewayPolicies('EnvoyExtensionPolicy', gw).map(luaOf).join('\n'));
  for (const h of ['cloudfront-viewer-ja4-fingerprint', 'cloudfront-viewer-asn', 'x-amzn-waf-bot-labels', 'x-peaket-arrival']) {
    const prefix = h.startsWith('cloudfront-viewer-') ? 'cloudfront-viewer-' : h.startsWith('x-amzn-waf-') ? 'x-amzn-waf-' : h;
    assert.ok(earlyRemoves(gw, h) || lua.includes(prefix), `${gw}: ${h}를 지우지 않는다`);
  }
  // 원본 확인 값은 저장소에 두지 않는다(정의에 값 칸이 없다)
  for (const o of OBJECTS) for (const v of findKey(o, 'name')) if (lc(v) === ORIGIN_VERIFY) assert.fail(`${o.__file}: ${ORIGIN_VERIFY} 값을 정의에 적었다`);
});

test('B-T18 ⑤ ScoreRiskRequest에 JA4·끝단 라벨 칸이 없고 게이트웨이 정의 어디에도 awswaf:managed:token이 없다', () => {
  requireDefinitions();
  const proto = readFileSync(join(REPO, 'docs', 'api', 'proto', 'peaket', 'trust', 'v1', 'trust.proto'), 'utf8');
  const message = (name) => {
    const m = new RegExp(`message ${name} \\{([\\s\\S]*?)\\n\\}`).exec(proto);
    assert.ok(m, `trust.proto에 ${name}가 없다`);
    return m[1]
      .split('\n')
      .filter((l) => !l.trim().startsWith('//'))
      .join('\n');
  };
  const body = message('ScoreRiskRequest');
  const nested = [...body.matchAll(/^\s*([A-Z]\w+)\s+\w+\s*=\s*\d+;/gm)].map((m) => m[1]).filter((t) => new RegExp(`message ${t} \\{`).test(proto));
  for (const text of [body, ...nested.map(message)]) {
    assert.doesNotMatch(text, /ja4|bot_?label|edge_?bot|waf/i);
  }
  assert.doesNotMatch(RAW, /awswaf:managed:token/i);
});

// ===================== 클라이언트 IP·TLS =====================

test('[ASVS v5.0.0-15.3.4] CloudFront 뒤 넷은 numTrustedHops 1, gw-scanner는 연결 상대 주소(0)를 쓴다', () => {
  requireDefinitions();
  for (const gw of BEHIND_CLOUDFRONT) {
    const hops = clientPolicy(gw).spec?.clientIPDetection?.xForwardedFor?.numTrustedHops;
    assert.equal(hops, 1, `${gw}: numTrustedHops`);
  }
  const xff = clientPolicy('gw-scanner').spec?.clientIPDetection?.xForwardedFor;
  assert.ok(xff === undefined || xff.numTrustedHops === 0, `gw-scanner: x-forwarded-for를 믿는다(${JSON.stringify(xff)})`);
});

test('[ASVS v5.0.0-3.7.2] 게이트웨이 라우트는 요청을 다른 주소로 돌려보내지 않는다(리디렉션 필터 0, 3xx 응답 고치기 0)', () => {
  requireDefinitions();
  const routes = byKind('HTTPRoute');
  assert.ok(routes.length > 0);
  for (const r of routes) for (const rule of r.spec.rules ?? []) for (const f of rule.filters ?? []) assert.notEqual(f.type, 'RequestRedirect', r.metadata.name);
  const overrides = byKind('BackendTrafficPolicy').flatMap((p) => p.spec.responseOverride ?? []);
  assert.ok(overrides.length > 0);
  for (const o of overrides) assert.equal(o.redirect, undefined, JSON.stringify(o.redirect));
});

test('[ASVS v5.0.0-12.2.1] 게이트웨이 다섯은 TLS를 끝내는 HTTPS 리스너만 열고 평문 HTTP 리스너가 없다', () => {
  requireDefinitions();
  const gateways = byKind('Gateway');
  assert.deepEqual(gateways.map((g) => g.metadata.name).sort(), [...GATEWAYS].sort());
  for (const g of gateways) {
    assert.ok(g.spec.listeners?.length > 0, `${g.metadata.name}: 리스너가 없다`);
    for (const l of g.spec.listeners) {
      assert.equal(l.protocol, 'HTTPS', `${g.metadata.name}/${l.name}: ${l.protocol}`);
      assert.equal(l.tls?.mode ?? 'Terminate', 'Terminate', `${g.metadata.name}/${l.name}`);
      assert.ok(l.tls?.certificateRefs?.length > 0, `${g.metadata.name}/${l.name}: 인증서가 없다`);
    }
  }
});

test('[ASVS v5.0.0-12.2.1] [ASVS v5.0.0-12.1.1] [ASVS v5.0.0-12.1.2] 게이트웨이 TLS는 1.2 이상이고 1.2 스위트가 ECDHE+AEAD뿐이다', () => {
  requireDefinitions();
  const AEAD = /^ECDHE-(ECDSA|RSA)-(AES128-GCM-SHA256|AES256-GCM-SHA384|CHACHA20-POLY1305)$/;
  for (const gw of GATEWAYS) {
    for (const l of gatewayOf(gw)?.spec?.listeners ?? []) assert.equal(l.protocol, 'HTTPS', `${gw}/${l.name}: 평문 리스너`);
    const t = clientPolicy(gw).spec?.tls ?? {};
    assert.ok(['1.2', '1.3'].includes(String(t.minVersion)), `${gw}: minVersion ${t.minVersion}`);
    if (t.maxVersion !== undefined) assert.equal(String(t.maxVersion), '1.3', `${gw}: maxVersion`);
    if (String(t.minVersion) === '1.2') {
      const suites = (t.ciphers ?? []).flatMap((c) => String(c).replace(/^\[|\]$/g, '').split('|'));
      assert.ok(suites.length > 0, `${gw}: 1.2 스위트를 고르지 않았다(기본 목록에는 CBC가 든다)`);
      for (const s of suites) assert.match(s, AEAD, `${gw}: ${s}`);
    }
  }
});

test('[ASVS v5.0.0-4.1.2] 게이트웨이는 평문 HTTP를 듣지 않고, 어느 라우트도 HTTPS 주소로 다시 보내지 않는다', () => {
  requireDefinitions();
  for (const gw of GATEWAYS) {
    const listeners = gatewayOf(gw)?.spec?.listeners ?? [];
    assert.ok(listeners.length > 0, `${gw}: 리스너가 없다`);
    assert.deepEqual([...new Set(listeners.map((l) => `${l.protocol}:${l.port}`))], ['HTTPS:443'], gw);
  }
  const routes = OBJECTS.filter((o) => o.kind === 'HTTPRoute');
  assert.ok(routes.length > 0, '라우트가 없다');
  for (const r of routes) assert.deepEqual(findKey(r.spec, 'requestRedirect'), [], `${r.metadata.name}: 리디렉션`);
});

// ===================== 토큰 확인과 인가 =====================

/** 게이트웨이에 닿는 jwt 제공자 전부 */
const providersOf = (gw) => policiesOf('SecurityPolicy', gw).flatMap((p) => p.spec?.jwt?.providers ?? []);

test('I-T36 [ASVS v5.0.0-7.2.1] [ASVS v5.0.0-9.1.1] [ASVS v5.0.0-9.1.3] 게이트웨이마다 jwt 제공자가 자기 키 셋의 공개키 묶음 하나뿐이고 캐시는 300초다', () => {
  requireDefinitions();
  for (const gw of GATEWAYS) {
    const ps = providersOf(gw);
    assert.ok(ps.length > 0, `${gw}: jwt 제공자가 없다`);
    const uris = new Set(ps.map((p) => p.remoteJWKS?.uri));
    assert.equal(uris.size, 1, `${gw}: 공개키 묶음이 여럿이다 ${[...uris]}`);
    const uri = [...uris][0] ?? '';
    assert.match(uri, new RegExp(`/internal/jwks/${KEYSET[gw]}\\.json$`), `${gw}: ${uri}`);
    for (const other of ['fan', 'admin', 'staff'].filter((k) => k !== KEYSET[gw])) assert.ok(!uri.includes(`/${other}.json`), `${gw}: ${other} 키 셋을 믿는다`);
    for (const p of ps) {
      const cache = findKey(p.remoteJWKS ?? {}, 'cacheDuration');
      assert.equal(cache.length, 1, `${gw}/${p.name}: 공개키 묶음 캐시 기간이 없다`);
      assert.equal(seconds(cache[0]), JWKS_CACHE_SECONDS, `${gw}/${p.name}: 캐시 기간`);
    }
  }
});

/**
 * 공통 Lua 요청 처리기(envoy_on_request)에서 checkTyp 갈래의 글(설정 "checkTyp"을 읽는 곳부터 다음 설정 갈래 "admission" 앞까지).
 * 입장 토큰 확인(BAT-057, docs/infra.md §4.1 '입장 토큰 확인')이 같은 Lua에 admission+jwt를 들이므로, 액세스 토큰 typ 확인은 이 갈래만 본다
 */
function checkTypBranch(lua) {
  const handler = lua.slice(lua.indexOf('function envoy_on_request'));
  const from = handler.indexOf('"checkTyp"');
  assert.ok(from >= 0, '요청 처리기에 checkTyp 갈래가 없다');
  const to = handler.indexOf('"admission"', from);
  return to >= 0 ? handler.slice(from, to) : handler.slice(from);
}
/** 글 안에 그 이름이 낱말로 있는가(앞뒤가 이름 글자가 아님) */
const wordIn = (text, name) => [...text.matchAll(/[A-Za-z_][A-Za-z0-9_]*/g)].some((m) => m[0] === name);

// 이 시험은 Lua 원문의 글자만 본다(동작은 VF-01의 정적·kind 시험과 기존 kind I-T36이 본다, 계획 §14 VF-01 ③).
// BAT-057: 공통 Lua가 입장 토큰 확인에 admission+jwt를 쓰게 되어, 'admission+jwt 글자 없음'은 checkTyp 갈래(액세스 토큰 자리)에만 건다
test('I-T36 [ASVS v5.0.0-9.2.2] 게이트웨이마다 issuer를 확인하고 공통 Lua의 checkTyp 갈래가 typ을 at+jwt 하나와만 견준다(reauth+jwt는 어디에도 없고 admission+jwt는 그 갈래에 없다)', () => {
  requireDefinitions();
  const issuers = new Set();
  for (const gw of GATEWAYS) {
    for (const p of providersOf(gw)) {
      assert.ok(typeof p.issuer === 'string' && p.issuer !== '', `${gw}/${p.name}: issuer가 없다`);
      issuers.add(p.issuer);
    }
    const lua = luaFor(gw);
    assert.ok(lua.includes('at+jwt'), `${gw}: Lua가 typ at+jwt를 보지 않는다`);
    assert.ok(!lua.includes('reauth+jwt'), `${gw}: Lua가 reauth+jwt를 다룬다`);
    const branch = checkTypBranch(lua);
    // 갈래가 견주는 값: 글자 그대로 at+jwt이거나, 값이 at+jwt인 Lua 지역 이름
    const names = [...lua.matchAll(/local\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*"at\+jwt"/g)].map((m) => m[1]);
    assert.ok(branch.includes('at+jwt') || names.some((n) => wordIn(branch, n)), `${gw}: checkTyp 갈래가 at+jwt와 견주지 않는다`);
    // 그 갈래가 받는 typ 목록에 다른 값을 더하지 않는다(입장 토큰 typ이나 그것을 담은 이름이 그 갈래에 없다)
    const admissionNames = [...lua.matchAll(/local\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*"admission\+jwt"/g)].map((m) => m[1]);
    assert.ok(!/admission\+jwt|reauth\+jwt/.test(branch), `${gw}: checkTyp 갈래가 다른 typ을 받는다`);
    for (const n of admissionNames) assert.ok(!wordIn(branch, n), `${gw}: checkTyp 갈래가 ${n}(admission+jwt)을 받는다`);
  }
  assert.equal(issuers.size, 1, `identity 토큰의 iss는 하나다: ${[...issuers]}`);
});

test('[ASVS v5.0.0-9.2.3] [ASVS v5.0.0-9.2.4] [ASVS v5.0.0-10.3.1] gw-partner는 aud partner만, gw-ops는 aud ops만 받고 다섯 게이트웨이가 자기 대상 하나만 받는다', () => {
  requireDefinitions();
  for (const gw of GATEWAYS) {
    const ps = providersOf(gw);
    assert.ok(ps.length > 0, `${gw}: jwt 제공자가 없다`);
    for (const p of ps) assert.deepEqual(p.audiences, [AUDIENCE[gw]], `${gw}/${p.name}: audiences`);
  }
});

test('HOT-400 identity §3 토큰 자리(액세스 쿠키·Bearer)와 검증한 클레임을 내부 신원 머리에 넣는다', () => {
  requireDefinitions();
  for (const gw of GATEWAYS) {
    for (const p of providersOf(gw)) {
      const map = Object.fromEntries((p.claimToHeaders ?? []).map((c) => [c.claim, lc(c.header)]));
      for (const [claim, header] of [['sub', 'x-user-id'], ['sid', 'x-session-id'], ['aud', 'x-user-aud'], ['scope', 'x-user-scope']]) assert.equal(map[claim], header, `${gw}/${p.name}: ${claim}`);
      if (KEYSET[gw] === 'fan') {
        assert.equal(map.pid, 'x-user-pid', `${gw}/${p.name}: pid`);
        assert.ok(Object.values(map).includes('x-user-pid-prev'), `${gw}/${p.name}: 옛 pid 머리`);
        const cookies = (p.extractFrom?.cookies ?? []).map(String);
        assert.ok(cookies.includes(ACCESS_COOKIE), `${gw}/${p.name}: ${ACCESS_COOKIE}를 읽지 않는다`);
        const headers = p.extractFrom?.headers ?? [];
        assert.ok(headers.some((h) => lc(h.name) === 'authorization' && /bearer/i.test(h.valuePrefix ?? '')), `${gw}/${p.name}: Authorization Bearer를 읽지 않는다`);
      }
    }
  }
});

test('HOT-400 authz-matrix §5.1 인가는 defaultAction Deny이고 대기열 진입·입장 확정은 ticket:buy를 요구한다', () => {
  requireDefinitions();
  const auths = byKind('SecurityPolicy').map((p) => p.spec?.authorization).filter(Boolean);
  assert.ok(auths.length > 0, 'authorization이 없다');
  for (const a of auths) assert.equal(a.defaultAction, 'Deny');
  for (const path of ['/v1/queues/e2e-event-10/entries', '/v1/queues/e2e-event-10/admission']) {
    const hit = routeFor('gw-queue', 'queue.peaket.example', 'POST', path);
    assert.ok(hit, `gw-queue POST ${path}를 받는 라우트가 없다`);
    const a = routePolicies('SecurityPolicy', hit.route)
      .map((p) => p.spec?.authorization)
      .filter(Boolean);
    assert.equal(a.length, 1, `${path}: 인가 규칙`);
    assert.equal(a[0].defaultAction, 'Deny');
    const allow = (a[0].rules ?? []).filter((r) => r.action === 'Allow');
    assert.ok(allow.length > 0 && allow.every((r) => findKey(r.principal ?? {}, 'scopes').flat().includes('ticket:buy')), `${path}: Allow 규칙마다 ticket:buy`);
  }
});

// ===================== 교차 출처·출처 확인 =====================

test('[ASVS v5.0.0-3.4.2] 게이트웨이마다 허용 출처가 화면 호스트 하나이고 *·목록 밖 출처가 없다', () => {
  requireDefinitions();
  for (const gw of GATEWAYS) {
    const all = policiesOf('SecurityPolicy', gw).map((p) => p.spec?.cors).filter(Boolean);
    assert.ok(all.length > 0, `${gw}: CORS 설정이 없다`);
    for (const c of all) {
      const origins = (c.allowOrigins ?? []).map(matcherText);
      assert.deepEqual(origins, [SCREEN[gw]], `${gw}: allowOrigins`);
      for (const bad of outsideOrigins(gw)) assert.ok(!origins.includes(bad), `${gw}: ${bad}를 허용한다`);
    }
  }
});

test('Q-T41 ② gw-queue queue 호스트의 CORS는 Allow-Credentials·Retry-After·Date를 내고 사전 요청 응답 Max-Age가 7200초다', () => {
  requireDefinitions();
  const routes = routesOnHost('gw-queue', 'queue.peaket.example');
  assert.ok(routes.length > 0, 'queue 호스트 라우트가 없다');
  for (const r of routes) {
    const cs = corsFor(r);
    assert.equal(cs.length, 1, `${r.metadata?.name}: CORS 설정 하나`);
    const c = cs[0];
    assert.equal(seconds(c.maxAge), MAX_AGE_SECONDS, `${r.metadata?.name}: maxAge`);
    assert.notEqual(seconds(c.maxAge), MAX_AGE_SECONDS - 1);
    assert.equal(c.allowCredentials, true, `${r.metadata?.name}: allowCredentials`);
    const expose = (c.exposeHeaders ?? []).map(lc);
    for (const h of ['retry-after', 'date', 'x-trace-id']) assert.ok(expose.includes(h), `${r.metadata?.name}: Expose-Headers에 ${h}`);
  }
});

test('Q-T41 ⑦ queue-files 라우트의 CORS는 www 하나, Expose-Headers Retry-After만이고 Allow-Credentials가 없다', () => {
  requireDefinitions();
  const routes = routesOnHost('gw-queue', 'queue-files.peaket.example');
  assert.ok(routes.length > 0, 'queue-files 호스트 라우트가 없다');
  for (const r of routes) {
    const cs = corsFor(r);
    assert.equal(cs.length, 1, `${r.metadata?.name}: CORS 설정 하나`);
    const c = cs[0];
    assert.deepEqual((c.allowOrigins ?? []).map(matcherText), ['https://www.peaket.example']);
    assert.notEqual(c.allowCredentials, true, `${r.metadata?.name}: 쿠키를 받지 않는 파일에 Allow-Credentials`);
    assert.deepEqual((c.exposeHeaders ?? []).map(lc), ['retry-after'], `${r.metadata?.name}: 캐시 응답의 Date는 노출하지 않는다`);
  }
});

/** 손으로 둔 좌석 델타 WebSocket 라우트(ADR-0429 결정 1~4). 교차 출처를 걸지 않고(결정 2) 입장 토큰을 하위 프로토콜에서 본다(결정 3).
 * 그 정의는 seats-stream.test.mjs(S-T44)가 본다. 아래 두 시험은 이 이름만 대상에서 빼고 다른 라우트는 그대로 막는다(F-09-9, HOT-415) */
const WS_ROUTE = 'gw-fan-seats-stream';

test('HOT-400 CIFIXMQ ⑦ gw-fan api의 CORS는 Allow-Credentials와 Date·X-Trace-Id·ETag 노출, 사전 요청 Max-Age 7200초다(교차 출처를 걸지 않는 좌석 델타 WebSocket 라우트와, CORS·출처 확인이 없어야 하는 텔레메트리 입구 라우트는 뺀다)', () => {
  requireDefinitions();
  // 대신 단언: 같은 출처로만 오는 텔레메트리 입구에는 CORS가 하나도 닿지 않고 출처 확인(csrf)도 없다(쓰지 않는 교차 출처 허용을 넓히지 않는다)
  const t = telemetryRoute();
  assert.deepEqual(corsFor(t), [], `${TELEMETRY_ROUTE}: CORS가 닿는다`);
  assert.deepEqual(
    routePolicies('SecurityPolicy', t).flatMap((p) => findKey(p.spec ?? {}, 'csrf')),
    [],
    `${TELEMETRY_ROUTE}: 출처 확인(csrf)이 닿는다`,
  );
  const routes = routesOnHost('gw-fan', 'api.peaket.example').filter((r) => r.metadata?.name !== WS_ROUTE && r.metadata?.name !== TELEMETRY_ROUTE);
  assert.ok(routes.length > 0, 'api 호스트 라우트가 없다');
  for (const r of routes) {
    const cs = corsFor(r);
    assert.equal(cs.length, 1, `${r.metadata?.name}: CORS 설정 하나`);
    assert.equal(seconds(cs[0].maxAge), MAX_AGE_SECONDS);
    assert.equal(cs[0].allowCredentials, true);
    const expose = (cs[0].exposeHeaders ?? []).map(lc);
    for (const h of ['date', 'x-trace-id', 'etag']) assert.ok(expose.includes(h), `${r.metadata?.name}: Expose-Headers에 ${h}`);
  }
});

/** 게이트웨이에 닿는 CSRF 설정의 허용 출처(SecurityPolicy·EnvoyPatchPolicy 어디에 두든) */
function csrfOrigins(gw) {
  const objs = OBJECTS.filter((o) => targetsGateway(o, gw) || routesOf(gw).some((r) => targetsRoute(o, r)));
  const csrf = objs.flatMap((o) => findKey(o.spec ?? {}, 'csrf'));
  return csrf.map((c) => findKey(c, 'additionalOrigins').flat().map(matcherText));
}

test('[ASVS v5.0.0-3.5.1] 쿠키로 인증하는 쓰기 라우트에 출처 확인(csrf)이 붙고 additionalOrigins가 그 게이트웨이의 화면 호스트 하나다', () => {
  requireDefinitions();
  for (const gw of ['gw-queue', 'gw-fan', 'gw-partner']) {
    const sets = csrfOrigins(gw);
    assert.ok(sets.length > 0, `${gw}: 출처 확인이 없다`);
    for (const origins of sets) {
      assert.deepEqual(origins, [SCREEN[gw]], `${gw}: additionalOrigins`);
      for (const bad of outsideOrigins(gw)) assert.ok(!origins.includes(bad), `${gw}: ${bad}를 허용한다`);
    }
  }
  // gw-ops에 두면 관제 콘솔 하나만
  for (const origins of csrfOrigins('gw-ops')) assert.deepEqual(origins, [SCREEN['gw-ops']]);
});

test('HOT-400 gw-fan identity 경로(PRF-030·BOT-044·BOT-047): 토큰 갱신·로그인한 기기·계정 요약·가입 마무리가 identity-svc 앱 포트로 간다', () => {
  requireDefinitions();
  for (const [method, path] of [
    ['POST', '/v1/identity/access-tokens'],
    ['GET', '/v1/identity/sessions'],
    ['DELETE', '/v1/identity/sessions/0190a8f2-0000-7000-8000-000000000010'],
    ['GET', '/v1/identity/me'],
    ['POST', '/v1/identity/signup-completions'],
    ['POST', '/v1/identity/nickname-checks'],
    ['POST', '/v1/identity/signup-cancellations'],
  ]) {
    const hit = routeFor('gw-fan', 'api.peaket.example', method, path);
    assert.ok(hit, `gw-fan ${method} ${path}를 받는 라우트가 없다`);
    assert.ok(backendNames(hit.rule).some((b) => /identity/.test(b)), `${method} ${path}: ${backendNames(hit.rule)}`);
    // identity-svc 앱 포트는 8080이다(공용 차트 deploy/charts/peaket-service/values.yaml의 service.port, 계획 §14 VF-08)
    for (const b of (hit.rule.backendRefs ?? []).filter((x) => /identity/.test(x.name))) assert.equal(b.port, 8080, `${method} ${path}: ${b.name} 포트`);
  }
});

// ===================== 응답 머리 =====================

test('[ASVS v5.0.0-3.4.1] 다섯 게이트웨이 응답에 HSTS max-age=31536000; includeSubDomains를 덮어 붙인다', () => {
  requireDefinitions();
  for (const gw of GATEWAYS) {
    const routes = routesOf(gw);
    assert.ok(routes.length > 0, `${gw}: 라우트가 없다`);
    for (const r of routes) {
      const t = boundText(r);
      assert.match(t, /strict-transport-security/i, `${gw}/${r.metadata?.name}: HSTS가 없다`);
      assert.ok(t.includes(HSTS), `${gw}/${r.metadata?.name}: HSTS 값이 ${HSTS}가 아니다`);
      assert.doesNotMatch(t, /max-age=(?!31536000\b)\d+;\s*includeSubDomains/, `${gw}/${r.metadata?.name}: 다른 HSTS 값`);
    }
  }
});

test('[ASVS v5.0.0-3.2.1] [ASVS v5.0.0-3.4.4] 다섯 게이트웨이 응답에 X-Content-Type-Options nosniff를 붙인다', () => {
  requireDefinitions();
  for (const gw of GATEWAYS) {
    const routes = routesOf(gw);
    assert.ok(routes.length > 0, `${gw}: 라우트가 없다`);
    for (const r of routes) {
      const t = boundText(r);
      assert.match(t, /x-content-type-options/i, `${gw}/${r.metadata?.name}`);
      assert.match(t, /nosniff/, `${gw}/${r.metadata?.name}`);
    }
  }
});

test("[ASVS v5.0.0-3.4.3] [ASVS v5.0.0-3.4.6] API 응답에 기본 CSP default-src 'none'; frame-ancestors 'none'을 붙이고 앱 서버 라우트의 CSP는 덮어쓰지 않는다", () => {
  requireDefinitions();
  for (const gw of GATEWAYS) {
    const api = routesOf(gw).filter((r) => r.metadata?.name !== `${gw}-app`);
    assert.ok(api.length > 0, `${gw}: API 라우트가 없다`);
    for (const r of api) assert.ok(boundText(r).includes(API_CSP), `${gw}/${r.metadata?.name}: 기본 CSP가 없다`);
  }
  for (const gw of Object.keys(APP_SERVER)) {
    const app = named('HTTPRoute', `${gw}-app`);
    assert.ok(app, `${gw}-app 라우트가 없다`);
    // 앱 서버 라우트는 응답 CSP를 set(덮어쓰기)하지 않는다
    for (const rule of routeRules(app))
      for (const f of filtersOf(rule).filter((x) => x.type === 'ResponseHeaderModifier'))
        for (const h of f.responseHeaderModifier?.set ?? []) assert.notEqual(lc(h.name), 'content-security-policy', `${gw}-app: CSP를 덮어쓴다`);
    // 앱 서버 라우트에 건 정책·필터는 기본 CSP 값을 싣지 않는다(앱 값을 그대로 둔다)
    const own = OBJECTS.filter((o) => targetsRoute(o, app));
    assert.ok(!JSON.stringify([app.spec, ...own.map((o) => o.spec)]).includes(API_CSP), `${gw}-app: 기본 CSP를 싣는다`);
  }
});

// ===================== 접근 로그 =====================

/** EnvoyProxy 접근 로그의 JSON 형식들 */
const accessLogFormats = () => byKind('EnvoyProxy').flatMap((p) => (p.spec?.telemetry?.accessLog?.settings ?? []).map((s) => s.format).filter((f) => f?.type === 'JSON'));

test('B-T18 ① 접근 로그 JSON의 조사 칸 ja4·asn·edgeBotLabels가 끝단 머리를 읽고 x-peaket-app 칸이 있다', () => {
  requireDefinitions();
  const formats = accessLogFormats();
  assert.ok(formats.length > 0, 'EnvoyProxy JSON 접근 로그가 없다');
  for (const f of formats) {
    const j = Object.fromEntries(Object.entries(f.json ?? {}).map(([k, v]) => [k, lc(v)]));
    assert.equal(j.ja4, '%req(cloudfront-viewer-ja4-fingerprint)%');
    assert.equal(j.asn, '%req(cloudfront-viewer-asn)%');
    assert.equal(j.edgeBotLabels, '%req(x-amzn-waf-bot-labels)%');
    assert.ok(Object.values(j).includes('%req(x-peaket-app)%'), 'x-peaket-app 칸');
  }
  // 다섯 게이트웨이가 모두 이 EnvoyProxy를 쓴다(GatewayClass나 Gateway의 parametersRef)
  const proxies = new Set(byKind('EnvoyProxy').map((p) => p.metadata?.name));
  const viaClass = new Set(byKind('GatewayClass').filter((c) => proxies.has(c.spec?.parametersRef?.name)).map((c) => c.metadata?.name));
  for (const gw of GATEWAYS) {
    const g = gatewayOf(gw);
    assert.ok(viaClass.has(g?.spec?.gatewayClassName) || proxies.has(g?.spec?.infrastructure?.parametersRef?.name), `${gw}: 접근 로그 EnvoyProxy를 쓰지 않는다`);
  }
});

test('HOT-400 BOT-010 접근 로그의 경로 칸은 쿼리를 뗀 %REQ_WITHOUT_QUERY(:PATH)%이고 쿼리를 싣는 칸이 없다(infra §9)', () => {
  requireDefinitions();
  const formats = accessLogFormats();
  assert.ok(formats.length > 0, 'EnvoyProxy JSON 접근 로그가 없다');
  for (const f of formats) {
    const values = Object.values(f.json ?? {}).map(String);
    assert.ok(values.some((v) => v.toUpperCase() === '%REQ_WITHOUT_QUERY(:PATH)%'), '쿼리를 뗀 경로 칸이 없다');
    for (const v of values) assert.doesNotMatch(v.toUpperCase(), /%REQ\((X-ENVOY-ORIGINAL-PATH\?)?:PATH\)%|%REQ\(:PATH\)%|%PATH%|:QUERY|%QUERY/, `쿼리를 싣는 칸: ${v}`);
  }
});

// ===================== 검색 IP 한도 =====================

test('SR-T13 ② gw-fan /v1/search* 라우트에 IP마다(IPv4 0.0.0.0/0·IPv6 ::/0 각각) 초당 50건 한도가 붙고 모아 두기 칸을 따로 두지 않는다', () => {
  requireDefinitions();
  for (const path of ['/v1/search', '/v1/search/suggestions']) {
    const hit = routeFor('gw-fan', 'api.peaket.example', 'GET', path);
    assert.ok(hit, `gw-fan GET ${path}를 받는 라우트가 없다`);
    const ps = routePolicies('BackendTrafficPolicy', hit.route).filter((p) => p.spec?.rateLimit);
    assert.ok(ps.length > 0, `${path}: 한도 정책이 없다`);
    const rules = ps.flatMap((p) => p.spec.rateLimit.local?.rules ?? []);
    assert.ok(rules.length > 0, `${path}: 로컬 한도 규칙이 없다`);
    const perIp = rules.filter((r) => (r.clientSelectors ?? []).some((s) => s.sourceCIDR?.type === 'Distinct'));
    // IPv4·IPv6 규칙을 하나씩 두고 각각 주소마다 센다(docs/features/search.md §8 '첫 값')
    assert.equal(perIp.length, 2, `${path}: IP마다 따로 세는 규칙(sourceCIDR Distinct)은 IPv4·IPv6 둘`);
    const cidrs = perIp.map((r) => r.clientSelectors.find((s) => s.sourceCIDR?.type === 'Distinct').sourceCIDR.value).sort();
    assert.deepEqual(cidrs, ['0.0.0.0/0', '::/0'], `${path}: 덮는 주소`);
    for (const r of perIp) {
      assert.equal(r.limit?.requests, 50, `${path} ${JSON.stringify(r.clientSelectors)}: 초당 건수`);
      assert.equal(r.limit?.unit, 'Second', `${path}: 단위`);
    }
    // 모아 두기는 초당 건수와 같다(이 판의 CRD에 없는 칸을 적지 않는다)
    for (const k of ['maxTokens', 'burst', 'bucketSize']) assert.deepEqual(findKey(ps.map((p) => p.spec), k), [], `${path}: BackendTrafficPolicy에 ${k} 칸`);
  }
  // 두 경로는 한 한도를 함께 쓴다(같은 정책)
  const a = routeFor('gw-fan', 'api.peaket.example', 'GET', '/v1/search');
  const b = routeFor('gw-fan', 'api.peaket.example', 'GET', '/v1/search/suggestions');
  assert.deepEqual(routePolicies('BackendTrafficPolicy', a.route).map((p) => p.metadata?.name), routePolicies('BackendTrafficPolicy', b.route).map((p) => p.metadata?.name));
});

// ===================== 리뷰 반영(계획 §13) =====================

/** openapi에서 모든 보안 요구가 fanCookie와 admissionToken을 함께 요구하는 작업(구매 경로, 계획 §13 RV-03). 손으로 적은 목록을 쓰지 않는다 */
function purchaseOperations() {
  const doc = parseAllDocuments(readFileSync(join(REPO, 'docs', 'api', 'openapi.yaml'), 'utf8'))[0].toJS();
  const out = [];
  for (const [path, item] of Object.entries(doc.paths ?? {}))
    for (const [method, op] of Object.entries(item ?? {})) {
      if (!['get', 'post', 'put', 'patch', 'delete'].includes(method) || !Array.isArray(op?.security) || op.security.length === 0) continue;
      if (op.security.every((r) => 'fanCookie' in r && 'admissionToken' in r)) out.push({ method: method.toUpperCase(), path, sample: path.replace(/\{[^}]+\}/g, 'e2e-id-10') });
    }
  return out;
}

test('HOT-400 authz-matrix §5.1 RV-03 openapi에서 admissionToken을 요구하는 gw-fan 작업마다 라우트가 purchase-svc로 가고 ticket:buy를 요구한다', () => {
  requireDefinitions();
  const ops = purchaseOperations();
  // 좌석 스냅샷, 홀드 잡기·조회·해제·연장, 구매 세션 끝내기, 주문 생성, 결제 시작, 결제 접수(2026-11-16 openapi). 비면 시험이 뜻을 잃는다
  assert.ok(ops.length >= 9, `구매 작업이 ${ops.length}개뿐이다`);
  for (const { method, path, sample } of ops) {
    const hit = routeFor('gw-fan', 'api.peaket.example', method, sample);
    assert.ok(hit, `gw-fan ${method} ${path}를 받는 라우트가 없다`);
    assert.ok(backendNames(hit.rule).length > 0 && backendNames(hit.rule).every((b) => /^purchase-svc$/.test(b)), `${method} ${path}: 백엔드 ${backendNames(hit.rule)}`);
    const a = routePolicies('SecurityPolicy', hit.route)
      .map((p) => p.spec?.authorization)
      .filter(Boolean);
    assert.equal(a.length, 1, `${method} ${path}: 인가 규칙`);
    assert.equal(a[0].defaultAction, 'Deny', `${method} ${path}: defaultAction`);
    const allow = (a[0].rules ?? []).filter((r) => r.action === 'Allow');
    assert.ok(allow.length > 0 && allow.every((r) => findKey(r.principal ?? {}, 'scopes').flat().includes('ticket:buy')), `${method} ${path}: Allow 규칙마다 ticket:buy`);
  }
});

test('[ASVS v5.0.0-3.5.1] RV-02 출처 확인(csrf)은 API 호스트 라우트에만 붙고 gw-fan-app·gw-partner-app·gw-staff-app에는 없다', () => {
  requireDefinitions();
  for (const gw of Object.keys(APP_SERVER)) {
    const app = named('HTTPRoute', `${gw}-app`);
    assert.ok(app, `${gw}-app 라우트가 없다`);
    // 앱 서버 라우트에 닿는 정책(라우트에 건 것, 없으면 게이트웨이에 건 것)에 csrf가 없다. 앱 서버가 Origin을 본다(docs/architecture.md §4)
    const onApp = [...routePolicies('SecurityPolicy', app), ...OBJECTS.filter((o) => o.kind === 'EnvoyPatchPolicy' && targetsRoute(o, app))];
    assert.deepEqual(onApp.flatMap((p) => findKey(p.spec ?? {}, 'csrf')), [], `${gw}-app: 출처 확인이 붙었다`);
    // API 호스트 라우트는 그대로 출처 확인을 받는다
    // gw-staff는 화면과 API가 한 호스트라 앱 서버 라우트만 뺀다
    const apiHost = HOSTS[gw].find((h) => h !== APP_SERVER[gw]) ?? APP_SERVER[gw];
    const apiRoutes = routesOnHost(gw, apiHost).filter((r) => r !== app && routeRules(r).some((x) => (x.backendRefs ?? []).length > 0));
    assert.ok(apiRoutes.length > 0, `${gw}: ${apiHost} 라우트가 없다`);
    assert.ok(apiRoutes.some((r) => routePolicies('SecurityPolicy', r).some((p) => findKey(p.spec ?? {}, 'csrf').length > 0)), `${gw}: ${apiHost}의 출처 확인이 없다`);
  }
});

// ===================== 검증 반영(계획 §14): 라우트마다, 그 라우트나 그 Gateway를 겨눈 정책만 본다 =====================

/** 그 라우트에 닿는 정책(라우트에 건 것이 있으면 그것, 없으면 부모 Gateway에 건 것). routePolicies와 같은 차례 */
const effective = (kind, route) => routePolicies(kind, route);
/** 그 라우트에 닿는 jwt 제공자 */
const routeProviders = (route) => effective('SecurityPolicy', route).flatMap((p) => p.spec?.jwt?.providers ?? []);
const WRITE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
/** 라우트에 쓰기 매치가 있는가(메서드를 적지 않은 매치는 모든 메서드다) */
const hasWrite = (route) => routeRules(route).some((r) => (r.backendRefs ?? []).length > 0 && (r.matches ?? [{}]).some((m) => !m.method || WRITE.has(m.method)));
/** 공통 Lua(ConfigMap peaket-gateway-edge-lua)를 쓰는 EnvoyExtensionPolicy의 filterContext들 */
const commonLuaContexts = (policies) =>
  policies.flatMap((p) => (p.spec?.lua ?? []).filter((l) => l.type === 'ValueRef' && l.valueRef?.kind === 'ConfigMap' && l.valueRef?.name === 'peaket-gateway-edge-lua').map((l) => l.filterContext ?? {}));

test('I-T36 VF-01 jwt 제공자가 닿는 HTTPRoute마다 공통 Lua EnvoyExtensionPolicy가 checkTyp: true로 붙는다', () => {
  requireDefinitions();
  for (const gw of GATEWAYS) {
    const routes = routesOf(gw).filter((r) => routeProviders(r).length > 0);
    assert.ok(routes.length > 0, `${gw}: jwt가 닿는 라우트가 없다`);
    for (const r of routes) {
      const ctx = commonLuaContexts(effective('EnvoyExtensionPolicy', r));
      assert.ok(ctx.length > 0, `${gw}/${r.metadata?.name}: 공통 Lua가 닿지 않는다`);
      for (const x of ctx) assert.equal(x.checkTyp, true, `${gw}/${r.metadata?.name}: checkTyp`);
    }
  }
});

/** 정본이 정한 출처 확인 없는 쓰기 라우트(이름으로 적는다). 지금은 없다: 앱 서버 라우트(RV-02)는 API 호스트가 아니라 여기 들지 않는다 */
const CSRF_EXCEPTIONS = [];

test('[ASVS v5.0.0-3.5.1] VF-02 API 호스트의 쿠키 인증 쓰기 라우트마다 그 라우트를 겨눈 csrf가 있고 additionalOrigins가 그 게이트웨이의 화면 출처 하나다', () => {
  requireDefinitions();
  for (const gw of BEHIND_CLOUDFRONT) {
    const apiHosts = HOSTS[gw].filter((h) => (HOSTS[gw].length === 1 || h !== APP_SERVER[gw]) && h !== 'queue-files.peaket.example');
    const routes = routesOf(gw).filter((r) => r.metadata?.name !== `${gw}-app` && (r.spec?.hostnames ?? []).some((h) => apiHosts.includes(h)) && hasWrite(r) && routeProviders(r).some((p) => (p.extractFrom?.cookies ?? []).length > 0));
    assert.ok(routes.length > 0, `${gw}: 쿠키로 인증하는 쓰기 라우트가 없다`);
    for (const r of routes) {
      if (CSRF_EXCEPTIONS.includes(r.metadata?.name)) continue;
      const csrf = effective('SecurityPolicy', r).map((p) => p.spec?.csrf).filter(Boolean);
      assert.equal(csrf.length, 1, `${gw}/${r.metadata?.name}: 그 라우트에 닿는 csrf`);
      const origins = (csrf[0].additionalOrigins ?? []).map(matcherText);
      assert.deepEqual(origins, [SCREEN[gw]], `${gw}/${r.metadata?.name}: additionalOrigins`);
      for (const bad of outsideOrigins(gw)) assert.ok(!origins.includes(bad), `${gw}/${r.metadata?.name}: ${bad}를 허용한다`);
    }
  }
});

test('[ASVS v5.0.0-15.3.4] VF-03 CloudFront 뒤 넷의 백엔드로 넘기는 규칙마다 x-forwarded-for를 %DOWNSTREAM_REMOTE_ADDRESS_WITHOUT_PORT% 하나로 set한다', () => {
  requireDefinitions();
  for (const gw of BEHIND_CLOUDFRONT) {
    const rules = routesOf(gw).flatMap((r) => routeRules(r).filter((x) => (x.backendRefs ?? []).length > 0).map((x) => [r, x]));
    assert.ok(rules.length > 0, `${gw}: 백엔드로 넘기는 규칙이 없다`);
    for (const [r, rule] of rules) {
      const mods = filtersOf(rule).filter((f) => f.type === 'RequestHeaderModifier').map((f) => f.requestHeaderModifier ?? {});
      const sets = mods.flatMap((m) => m.set ?? []).filter((h) => lc(h.name) === 'x-forwarded-for');
      assert.deepEqual(sets.map((h) => h.value), ['%DOWNSTREAM_REMOTE_ADDRESS_WITHOUT_PORT%'], `${gw}/${r.metadata?.name}: x-forwarded-for 다시 쓰기`);
      const adds = mods.flatMap((m) => m.add ?? []).filter((h) => lc(h.name) === 'x-forwarded-for');
      assert.deepEqual(adds, [], `${gw}/${r.metadata?.name}: x-forwarded-for를 덧붙인다`);
    }
  }
});

test('HOT-400 identity §3 VF-04 [ASVS v5.0.0-4.1.3] 다섯 게이트웨이의 earlyRequestHeaders에 x-user- 앞부분 지우기(removeOnMatch)가 있다', () => {
  requireDefinitions();
  for (const gw of GATEWAYS) {
    const on = early(gw).removeOnMatch ?? [];
    assert.ok(on.some((m) => m.type === 'Prefix' && lc(m.value) === 'x-user-'), `${gw}: removeOnMatch ${JSON.stringify(on)}`);
  }
});

test('F-03-1 T4 FE-T28 ④ gw-ops는 액세스 토큰 exp를 X-User-Token-Exp로 넣고, 바깥 요청의 같은 머리는 x-user- 앞부분 지우기가 먼저 지운다(frontend §4.4.4 닫힘, ADR-0360 결정 5)', () => {
  requireDefinitions();
  const ps = providersOf('gw-ops');
  assert.ok(ps.length > 0, 'gw-ops jwt 제공자가 없다');
  for (const p of ps) {
    const map = Object.fromEntries((p.claimToHeaders ?? []).map((c) => [c.claim, lc(c.header)]));
    assert.equal(map.exp, 'x-user-token-exp', `gw-ops/${p.name}: exp`);
  }
  assert.ok(earlyRemoves('gw-ops', 'X-User-Token-Exp') || (early('gw-ops').removeOnMatch ?? []).some((m) => m.type === 'Prefix' && 'x-user-token-exp'.startsWith(lc(m.value))), 'gw-ops: 바깥 X-User-Token-Exp를 지우지 않는다');
  // 다른 게이트웨이는 exp를 머리로 넣지 않는다(관제 흐름만 쓴다)
  for (const gw of GATEWAYS.filter((g) => g !== 'gw-ops')) for (const p of providersOf(gw)) assert.ok(!(p.claimToHeaders ?? []).some((c) => c.claim === 'exp'), `${gw}/${p.name}: exp 머리`);
});

test('B-T18 ② VF-05 접근 로그 JSON 형식에 정본 칸(시각·메서드·경로·상태·지연·clientIp·app·ja4·asn·edgeBotLabels·sub·pid)이 모두 있다', () => {
  requireDefinitions();
  const formats = accessLogFormats();
  assert.ok(formats.length > 0, 'EnvoyProxy JSON 접근 로그가 없다');
  for (const f of formats) {
    const j = f.json ?? {};
    const values = Object.values(j).map((v) => String(v).toUpperCase());
    // 이름이 정본에 없는 칸은 명령으로 본다(docs/infra.md §4.1 '접근 로그')
    assert.ok(values.some((v) => v.startsWith('%START_TIME')), '시각 칸');
    for (const op of ['%REQ(:METHOD)%', '%REQ_WITHOUT_QUERY(:PATH)%', '%RESPONSE_CODE%', '%DURATION%']) assert.ok(values.includes(op), `${op} 칸`);
    // 이름이 정본에 있는 칸은 이름과 명령을 함께 본다
    const named = {
      clientIp: '%DOWNSTREAM_REMOTE_ADDRESS_WITHOUT_PORT%',
      app: '%REQ(X-PEAKET-APP)%',
      ja4: '%REQ(CLOUDFRONT-VIEWER-JA4-FINGERPRINT)%',
      asn: '%REQ(CLOUDFRONT-VIEWER-ASN)%',
      edgeBotLabels: '%REQ(X-AMZN-WAF-BOT-LABELS)%',
      sub: '%REQ(X-USER-ID)%',
      pid: '%REQ(X-USER-PID)%',
    };
    for (const [k, v] of Object.entries(named)) assert.equal(String(j[k] ?? '').toUpperCase(), v, `${k} 칸`);
  }
});

/** 게이트웨이에 건 ClientTrafficPolicy의 응답 머리 */
const late = (gw) => clientPolicy(gw).spec?.headers?.lateResponseHeaders ?? {};
const headerValues = (list, name) => (list ?? []).filter((h) => lc(h.name) === lc(name)).map((h) => h.value);
/** 게이트웨이에 건 BackendTrafficPolicy의 responseOverride 응답마다 */
const overrides = (gw) => gatewayPolicies('BackendTrafficPolicy', gw).flatMap((p) => p.spec?.responseOverride ?? []);

test('[ASVS v5.0.0-3.4.1] [ASVS v5.0.0-3.4.4] VF-06 게이트웨이마다 lateResponseHeaders.set과 바꾼 응답(responseOverride)의 머리에 HSTS·nosniff가 따로 있다', () => {
  requireDefinitions();
  for (const gw of GATEWAYS) {
    const set = late(gw).set;
    assert.deepEqual(headerValues(set, 'Strict-Transport-Security'), [HSTS], `${gw}: lateResponseHeaders.set HSTS`);
    assert.deepEqual(headerValues(set, 'X-Content-Type-Options'), ['nosniff'], `${gw}: lateResponseHeaders.set nosniff`);
    const os = overrides(gw);
    assert.ok(os.length > 0, `${gw}: responseOverride가 없다`);
    for (const [i, o] of os.entries()) {
      const hs = o.response?.header?.set;
      assert.deepEqual(headerValues(hs, 'Strict-Transport-Security'), [HSTS], `${gw} responseOverride[${i}]: HSTS`);
      assert.deepEqual(headerValues(hs, 'X-Content-Type-Options'), ['nosniff'], `${gw} responseOverride[${i}]: nosniff`);
    }
  }
});

test('[ASVS v5.0.0-3.4.3] [ASVS v5.0.0-3.4.6] VF-06 lateResponseHeaders는 CSP를 set하지 않고 addIfAbsent에만 기본 CSP를 두며, 바꾼 응답에도 기본 CSP가 있다', () => {
  requireDefinitions();
  for (const gw of GATEWAYS) {
    const l = late(gw);
    assert.deepEqual(headerValues(l.set, 'Content-Security-Policy'), [], `${gw}: CSP를 덮어쓴다(set)`);
    assert.deepEqual(headerValues(l.add, 'Content-Security-Policy'), [], `${gw}: CSP를 덧붙인다(add)`);
    assert.deepEqual(headerValues(l.addIfAbsent, 'Content-Security-Policy'), [API_CSP], `${gw}: addIfAbsent 기본 CSP`);
    for (const [i, o] of overrides(gw).entries()) assert.deepEqual(headerValues(o.response?.header?.set, 'Content-Security-Policy'), [API_CSP], `${gw} responseOverride[${i}]: CSP`);
  }
});

test('Q-T41 ② VF-07 queue 호스트의 POST 매치마다 같은 경로의 OPTIONS 매치가 같은 라우트에 있다', () => {
  requireDefinitions();
  let posts = 0;
  for (const r of routesOnHost('gw-queue', 'queue.peaket.example')) {
    const matches = routeRules(r).flatMap((x) => x.matches ?? []);
    const key = (m) => `${m.path?.type ?? 'PathPrefix'} ${m.path?.value ?? '/'}`;
    const options = new Set(matches.filter((m) => m.method === 'OPTIONS').map(key));
    for (const m of matches.filter((x) => x.method === 'POST')) {
      posts++;
      assert.ok(options.has(key(m)), `${r.metadata?.name}: POST ${key(m)}에 OPTIONS가 없다`);
    }
  }
  assert.ok(posts > 0, 'queue 호스트에 POST 매치가 없다');
});

test('B-T18 ④ VF-09 gw-scanner의 Lua 설정은 originVerify: false다', () => {
  requireDefinitions();
  const ctx = commonLuaContexts(policiesOf('EnvoyExtensionPolicy', 'gw-scanner'));
  assert.ok(ctx.length > 0, 'gw-scanner에 공통 Lua가 없다');
  for (const x of ctx) assert.equal(x.originVerify, false, 'gw-scanner originVerify');
  // 나머지 넷은 originVerify: true(대조)
  for (const gw of BEHIND_CLOUDFRONT) for (const x of commonLuaContexts(policiesOf('EnvoyExtensionPolicy', gw))) assert.equal(x.originVerify, true, `${gw} originVerify`);
});

test('SR-T13 ② VF-09 어떤 EnvoyPatchPolicy도 local_ratelimit을 고치지 않는다', () => {
  requireDefinitions();
  for (const p of byKind('EnvoyPatchPolicy')) assert.doesNotMatch(JSON.stringify(p.spec ?? {}), /local_?rate_?limit/i, `${p.metadata?.name}: 로컬 한도를 고친다`);
});

test('B-T18 ④ VF-13 gw-scanner Gateway와 그 HTTPRoute를 겨눈 EnvoyExtensionPolicy는 모두 originVerify: false다', () => {
  requireDefinitions();
  // 게이트웨이 수준과 라우트 수준을 따로 센다(라우트 정책이 있으면 게이트웨이 정책을 덮으므로 한쪽만 보면 빈틈이 숨는다)
  const atGateway = commonLuaContexts(gatewayPolicies('EnvoyExtensionPolicy', 'gw-scanner'));
  const atRoutes = routesOf('gw-scanner').flatMap((r) => commonLuaContexts(byKind('EnvoyExtensionPolicy').filter((p) => targetsRoute(p, r))).map((x) => [r.metadata?.name, x]));
  assert.ok(atGateway.length > 0, 'gw-scanner Gateway를 겨눈 공통 Lua가 없다');
  for (const x of atGateway) assert.equal(x.originVerify, false, 'gw-scanner Gateway 수준 originVerify');
  assert.ok(atRoutes.length > 0, 'gw-scanner 라우트를 겨눈 공통 Lua가 없다');
  for (const [name, x] of atRoutes) assert.equal(x.originVerify, false, `${name} 라우트 수준 originVerify`);
});

// ===================== 웨이브 끝 리뷰 반영(계획 §15) =====================

test('W7-CON-01 공통 Lua 원문에 되짚기 패턴(.- 나 .* 뒤에 다른 반복이 오고 $로 끝나는 꼴)이 없다', () => {
  requireDefinitions();
  const cm = named('ConfigMap', 'peaket-gateway-edge-lua');
  assert.ok(cm, '공통 Lua ConfigMap이 없다');
  const lua = Object.values(cm.data ?? {}).join('\n');
  // Lua 글자열(큰따옴표·작은따옴표)마다 본다. %로 벗긴 글자(%s·%-·%.)는 반복 기호가 아니다
  const strings = [...lua.matchAll(/"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'/g)].map((m) => m[1] ?? m[2]);
  assert.ok(strings.length > 0, 'Lua 원문에 글자열이 없다');
  const backtracking = strings.filter((s) => {
    const m = /(?<!%)\.[-*]/.exec(s);
    if (!m || !s.endsWith('$')) return false;
    return /[*+?-]/.test(s.slice(m.index + 2).replace(/%./g, ''));
  });
  assert.deepEqual(backtracking, [], `되짚기 패턴: ${backtracking.join(' | ')}`);
});

/** openapi(정본)를 한 번 읽는다 */
let OPENAPI;
const openapi = () => (OPENAPI ??= parseAllDocuments(readFileSync(join(REPO, 'docs', 'api', 'openapi.yaml'), 'utf8'))[0].toJS());
/** '#/components/…' 참조를 푼다 */
const deref = (o) => {
  if (!o?.$ref) return o;
  return o.$ref
    .replace(/^#\//, '')
    .split('/')
    .reduce((x, k) => x?.[k], openapi());
};
/** 화면이 교차 출처로 부르는 API 호스트(app 화면 호스트와 CDN 파일 호스트는 뺀다) */
const API_HOSTS = { 'gw-queue': ['queue.peaket.example'], 'gw-fan': ['api.peaket.example'], 'gw-partner': ['partner-api.peaket.example'], 'gw-ops': ['ops-api.peaket.example'], 'gw-scanner': ['scanner-api.peaket.example'], 'gw-staff': ['staff.peaket.example'] };
/** 사전 요청 없이 늘 허용되는 요청 머리(Fetch 표준 CORS-safelisted). 이것만으로는 사전 요청이 생기지 않는다 */
const SAFELISTED_REQUEST = new Set(['accept', 'accept-language', 'content-language']);
/** 스크립트가 늘 읽을 수 있는 응답 머리(Fetch 표준 CORS-safelisted response-header). Set-Cookie는 노출할 수 없다 */
const SAFELISTED_RESPONSE = new Set(['cache-control', 'content-language', 'content-length', 'content-type', 'expires', 'last-modified', 'pragma', 'set-cookie']);

/** 서버끼리 부르는 외부 수신 작업인가: openapi 태그 webhooks('외부 수신')이고 인증이 없다(security: [], 브라우저 쿠키를 받지 않는다) */
const isServerToServer = (op) => (op.tags ?? []).includes('webhooks') && Array.isArray(op.security) && op.security.length === 0;
/** 교차 출처 대상에서 뺀 작업 목록(빈 결과·뜻밖의 작업이 소리 없이 빠지지 않게 시험이 본다) */
function serverToServerOps() {
  const doc = openapi();
  return Object.entries(doc.paths ?? {}).flatMap(([path, item]) =>
    Object.entries(item ?? {})
      .filter(([m, op]) => ['get', 'post', 'put', 'patch', 'delete'].includes(m) && op && isServerToServer(op))
      .map(([m]) => `${m.toUpperCase()} ${path}`),
  );
}

/** openapi 작업마다 (그 작업이 닿는 게이트웨이 라우트, 요청 머리, 응답 머리). 라우트에 맞지 않는 작업은 뺀다(라우트 빠짐은 BAT-060 몫) */
function operationsOnRoutes() {
  const out = [];
  const doc = openapi();
  const schemes = doc.components?.securitySchemes ?? {};
  for (const [path, item] of Object.entries(doc.paths ?? {})) {
    for (const [method, op] of Object.entries(item ?? {})) {
      if (!['get', 'post', 'put', 'patch', 'delete'].includes(method) || !op) continue;
      const servers = op.servers ?? item.servers;
      // 화면 호스트(www, 같은 출처)와 CDN 파일 호스트(queue-files)로 가는 작업은 교차 출처 API가 아니다
      if (servers?.some((s) => /\/\/(www|queue-files)\./.test(s.url))) continue;
      // 외부 수신(openapi 태그 webhooks, 태그 설명 '외부 수신')은 결제사 서버가 부르는 서버 사이 경로라 교차 출처 API가 아니다. 그 라우트에는
      // CORS를 걸지 않는다(docs/infra.md §4.1 '웹훅 경로', BAT-060 D-T50 ⑥, BAT-060 계획 '시험 이의'의 시험 담당 판단). 빠지는 작업은 serverToServerOps가 따로 본다
      if (isServerToServer(op)) continue;
      const sample = path.replace(/\{[^}]+\}/g, 'e2e-id-10');
      const M = method.toUpperCase();
      const hits = Object.entries(API_HOSTS)
        .flatMap(([gw, hosts]) => hosts.map((h) => ({ gw, host: h, hit: routeFor(gw, h, M, sample) })))
        .filter((x) => x.hit && (x.hit.rule.backendRefs ?? []).length > 0 && !x.hit.route.metadata?.name?.endsWith('-app'));
      if (hits.length === 0) continue;
      // 여러 호스트에 맞으면 경로 앞부분으로 고른다(openapi servers의 호스트 나눔)
      const prefer = /^\/v1\/queues\//.test(path) ? 'queue.' : /^\/v1\/(partner|webhooks)\//.test(path) ? 'partner-api.' : /^\/v1\/ops\//.test(path) ? 'ops-api.' : /^\/v1\/scanner\//.test(path) ? 'scanner-api.' : 'api.';
      const chosen = hits.find((x) => x.host.startsWith(prefer)) ?? hits[0];
      const params = [...(item.parameters ?? []), ...(op.parameters ?? [])].map(deref).filter((p) => p?.in === 'header').map((p) => lc(p.name));
      const security = (op.security ?? doc.security ?? []).flatMap((req) => Object.keys(req));
      const secHeaders = security.map((n) => schemes[n]).flatMap((s) => (s?.type === 'apiKey' && s.in === 'header' ? [lc(s.name)] : s?.type === 'http' ? ['authorization'] : []));
      const responseHeaders = Object.values(op.responses ?? {})
        .map(deref)
        .flatMap((r) => Object.keys(r?.headers ?? {}))
        .map(lc);
      out.push({ method: M, path, ...chosen, requestHeaders: [...new Set([...params, ...secHeaders])].filter((h) => !SAFELISTED_REQUEST.has(h)), responseHeaders: [...new Set(responseHeaders)].filter((h) => !SAFELISTED_RESPONSE.has(h)) });
    }
  }
  return out;
}
const corsOf = (route) => {
  const cs = corsFor(route);
  assert.equal(cs.length, 1, `${route.metadata?.name}: 그 라우트에 닿는 CORS 설정 하나`);
  return cs[0];
};

test('W7-COR-01 API 호스트 라우트마다, openapi에서 그 라우트로 가는 작업의 머리 매개변수와 in: header 보안 머리가 모두 그 라우트를 겨눈 CORS allowHeaders에 있다', () => {
  requireDefinitions();
  const ops = operationsOnRoutes();
  assert.ok(ops.length > 100, `라우트에 맞는 openapi 작업이 ${ops.length}개뿐이다`);
  const missing = [];
  for (const o of ops) {
    const allow = new Set((corsOf(o.hit.route).allowHeaders ?? []).map(lc));
    for (const h of o.requestHeaders) if (!allow.has(h)) missing.push(`${o.gw}/${o.hit.route.metadata?.name} ${o.method} ${o.path}: ${h}`);
  }
  assert.deepEqual([...new Set(missing)], [], '사전 요청에서 허용하지 않는 머리');
});

test('IR-23 gw-fan 결제·주문·양도·반환 preflight가 X-Peaket-Event-Id를 허용한다', () => {
  requireDefinitions();
  const preflight = (path) => {
    const hit = routeFor('gw-fan', 'api.peaket.example', 'OPTIONS', path);
    assert.ok(hit, `gw-fan OPTIONS ${path}를 받는 라우트가 없다`);
    const cors = corsOf(hit.route);
    const allow = new Set((cors.allowHeaders ?? []).map(lc));
    // 브라우저가 Access-Control-Request-Headers로 요청한 머리를 모두 허용해야 한다
    const requested = ['x-peaket-event-id'];
    assert.deepEqual(
      requested.filter((h) => !allow.has(h)),
      [],
      `${hit.route.metadata?.name} ${path}: Access-Control-Allow-Headers에 ${requested.join(', ')}가 없다`,
    );
    assert.ok((cors.allowHeaders ?? []).some((h) => lc(h) === 'x-peaket-event-id'), `${hit.route.metadata?.name}: allowHeaders`);
    assert.equal(cors.allowCredentials, true, `${hit.route.metadata?.name}: allowCredentials`);
  };
  for (const path of ['/v1/orders', '/v1/orders/e2e-id-10/payments', '/v1/orders/e2e-id-10/payment-acceptance', '/v1/tickets/e2e-id-10/transfers', '/v1/tickets/e2e-id-10/returns']) preflight(path);
});

test('W7-COR-01 W7-WIR-09 api는 구매 경로 머리와 X-Requested-With를, ops-api는 X-Requested-With와 Last-Event-ID를 사전 요청에서 허용한다(guidelines §9)', () => {
  requireDefinitions();
  const allowAt = (gw, host, method, path) => {
    const hit = routeFor(gw, host, method, path);
    assert.ok(hit, `${gw} ${method} ${path}를 받는 라우트가 없다`);
    return new Set((corsOf(hit.route).allowHeaders ?? []).map(lc));
  };
  const holds = allowAt('gw-fan', 'api.peaket.example', 'POST', '/v1/events/e2e-id-10/holds');
  for (const h of ['x-admission-token', 'x-purchase-seq', 'x-purchase-mac', 'idempotency-key']) assert.ok(holds.has(h), `api 홀드: ${h}`);
  assert.ok(allowAt('gw-fan', 'api.peaket.example', 'GET', '/v1/events/e2e-id-10/seatmap-snapshot').has('x-client-ephemeral-key'), 'api 스냅샷: x-client-ephemeral-key');
  assert.ok(allowAt('gw-fan', 'api.peaket.example', 'POST', '/v1/review-images').has('x-requested-with'), 'api 후기 사진: x-requested-with');
  const ops = allowAt('gw-ops', 'ops-api.peaket.example', 'POST', '/v1/ops/home-layout/banner-images');
  assert.ok(ops.has('x-requested-with'), 'ops-api 배너 이미지: x-requested-with');
  assert.ok(allowAt('gw-ops', 'ops-api.peaket.example', 'GET', '/v1/ops/live').has('last-event-id'), 'ops-api 관제 SSE: last-event-id');
});

test('W7-WIR-04 API 호스트 라우트마다 작업 응답 머리 가운데 CORS 기본 노출이 아닌 것(Set-Cookie 빼고)이 그 라우트를 겨눈 exposeHeaders에 있고, api·ops-api·scanner-api는 Retry-After를 노출한다', () => {
  requireDefinitions();
  const ops = operationsOnRoutes();
  const missing = [];
  for (const o of ops) {
    const expose = new Set((corsOf(o.hit.route).exposeHeaders ?? []).map(lc));
    for (const h of o.responseHeaders) if (!expose.has(h)) missing.push(`${o.gw}/${o.hit.route.metadata?.name} ${o.method} ${o.path}: ${h}`);
    if (['gw-fan', 'gw-ops', 'gw-scanner'].includes(o.gw) && !expose.has('retry-after')) missing.push(`${o.gw}/${o.hit.route.metadata?.name}: retry-after`);
  }
  assert.deepEqual([...new Set(missing)], [], '노출하지 않는 응답 머리');
});

/**
 * 외부 수신 앞부분(infra §4.1 '웹훅 경로'): 결제사 웹훅 `/v1/webhooks/`(payment.md §5)와, 같은 gw-partner 웹훅 입구로 받는
 * 알림 제공자 웹훅 `/v1/notify-webhooks/`(ADR-0388 결정 5, notify.md §4.9.3, 2026-11-26)
 */
const SERVER_TO_SERVER_PREFIXES = ['/v1/webhooks/', '/v1/notify-webhooks/'];

test("W7-COR-01 W7-WIR-04 infra §4.1 '웹훅 경로' 교차 출처 대상에서 빠지는 것은 외부 수신 작업(태그 webhooks·security: [], 결제·알림 제공자 웹훅)뿐이고 그 작업이 닿는 라우트에는 CORS가 없다", () => {
  requireDefinitions();
  const skipped = serverToServerOps();
  assert.ok(skipped.length > 0, '빠지는 외부 수신 작업이 없다(규칙이 아무것도 고르지 못한다)');
  // 앞부분마다 빠지는 작업이 있다(한 앞부분이 소리 없이 비지 않게)
  for (const pre of SERVER_TO_SERVER_PREFIXES) assert.ok(skipped.some((k) => k.split(' ')[1].startsWith(pre)), `${pre} 아래 외부 수신 작업이 없다`);
  for (const key of skipped) {
    const [method, path] = key.split(' ');
    assert.ok(SERVER_TO_SERVER_PREFIXES.some((pre) => path.startsWith(pre)), `${key}: 외부 수신 앞부분 밖의 작업이 교차 출처 대상에서 빠진다`);
    const hit = routeFor('gw-partner', 'partner-api.peaket.example', method, path);
    assert.ok(hit && (hit.rule.backendRefs ?? []).length > 0, `${key}: 받는 라우트가 없다`);
    assert.deepEqual(corsFor(hit.route), [], `${key}: ${hit.route.metadata?.name}에 CORS가 있다(외부 수신에는 걸지 않는다)`);
  }
  // 교차 출처 대상(operationsOnRoutes)에는 외부 수신 작업이 없고, 나머지 작업은 그대로 남는다
  const ops = operationsOnRoutes();
  assert.ok(!ops.some((o) => skipped.includes(`${o.method} ${o.path}`)), '외부 수신 작업이 교차 출처 대상에 남았다');
  assert.ok(ops.length > 100, `교차 출처 대상이 ${ops.length}개뿐이다`);
});

/** EnvoyProxy의 추적 설정 */
const tracingOf = (name) => named('EnvoyProxy', name)?.spec?.telemetry?.tracing;
/** 게이트웨이가 받는 EnvoyProxy 이름: Gateway의 infrastructure.parametersRef가 있으면 그것, 없으면 GatewayClass의 것 */
function proxyNameOf(gw) {
  const g = gatewayOf(gw);
  const own = g?.spec?.infrastructure?.parametersRef;
  if (own?.kind === 'EnvoyProxy') return own.name;
  return named('GatewayClass', g?.spec?.gatewayClassName)?.spec?.parametersRef?.name;
}
/** 고정 태그 값(customTags의 Literal이나 tags 표) */
const literalTag = (t, key) => t?.customTags?.[key]?.literal?.value ?? t?.tags?.[key];

test('W7-COR-02 gw-queue Gateway는 자기 EnvoyProxy를 받고 추적 비율이 1/1000이며 고정 태그 peaket.sample.mode=head가 있다', () => {
  requireDefinitions();
  const ref = gatewayOf('gw-queue')?.spec?.infrastructure?.parametersRef;
  assert.equal(ref?.kind, 'EnvoyProxy', 'gw-queue Gateway의 infrastructure.parametersRef');
  const classProxy = named('GatewayClass', gatewayOf('gw-queue')?.spec?.gatewayClassName)?.spec?.parametersRef?.name;
  assert.notEqual(ref?.name, classProxy, 'gw-queue가 공통 EnvoyProxy를 그대로 받는다');
  const t = tracingOf(ref?.name);
  assert.ok(t, `EnvoyProxy ${ref?.name}에 추적 설정이 없다`);
  assert.deepEqual({ numerator: Number(t.samplingFraction?.numerator), denominator: Number(t.samplingFraction?.denominator) }, { numerator: 1, denominator: 1000 }, '추적 비율');
  assert.equal(t.samplingRate, undefined, 'samplingRate와 samplingFraction을 함께 두지 않는다');
  assert.equal(literalTag(t, 'peaket.sample.mode'), 'head', '고정 태그 peaket.sample.mode');
});

test('W7-COR-02 나머지 넷은 공통 EnvoyProxy의 samplingRate 100이다', () => {
  requireDefinitions();
  for (const gw of GATEWAYS.filter((g) => g !== 'gw-queue')) {
    const name = proxyNameOf(gw);
    const t = tracingOf(name);
    assert.ok(t, `${gw}: EnvoyProxy ${name}에 추적 설정이 없다`);
    assert.equal(t.samplingRate, 100, `${gw}: samplingRate`);
    assert.equal(t.samplingFraction, undefined, `${gw}: samplingFraction`);
  }
});

// ===================== BAT-057 입장 토큰 확인(계획 §6 S1·S2·S3, docs/infra.md §4.1 '입장 토큰 확인', ADR-0288 결정 4·5·6) =====================
// 값은 정본에서 적는다: 발급자 https://queue.peaket.example [가정](ADR-0288 결정 8), 교차 출처 화면 https://www.peaket.example, 프록시 환경 값 PEAKET_ADMISSION_JWKS,
// ConfigMap peaket-admission-jwks의 키 jwks(optional: true), 라우트 원천 이름 gw-fan-buy(나뉜 라우트는 이름표 peaket.io/route: gw-fan-buy).

const ADMISSION_ISSUER = 'https://queue.peaket.example';
const ADMISSION_ENV = 'PEAKET_ADMISSION_JWKS';
const ADMISSION_CONFIGMAP = { name: 'peaket-admission-jwks', key: 'jwks' };
const BUY_ROUTE = 'gw-fan-buy';
/** 라우트 원천 gw-fan-buy에서 만든 라우트(나뉘면 <이름>-2 등, 이름표로 고른다) */
const buyRoutes = () => byKind('HTTPRoute').filter((r) => r.metadata?.labels?.['peaket.io/route'] === BUY_ROUTE);
/** 공통 Lua를 쓰는 EnvoyExtensionPolicy의 (정책, filterContext) 쌍 */
const commonLuaUses = () => byKind('EnvoyExtensionPolicy').flatMap((p) => commonLuaContexts([p]).map((ctx) => ({ p, ctx })));
/** openapi에서 모든 security 갈래에 admissionToken이 있는 작업(ADR-0288 결정 4의 '구매 경로'). fanCookie는 따지지 않는다 */
function allAdmissionOperations() {
  const out = [];
  for (const [path, item] of Object.entries(openapi().paths ?? {}))
    for (const [method, op] of Object.entries(item ?? {})) {
      if (!['get', 'post', 'put', 'patch', 'delete'].includes(method) || !Array.isArray(op?.security) || op.security.length === 0) continue;
      if (op.security.every((r) => 'admissionToken' in r)) out.push({ method: method.toUpperCase(), path });
    }
  return out;
}
/** openapi 경로 틀을 라우트 매치의 꼴로(매개변수 → [^/]+, 매개변수 없으면 Exact) */
const matchOf = (path) => (/\{[^}]+\}/.test(path) ? { type: 'RegularExpression', value: path.replace(/\{[^}]+\}/g, '[^/]+') } : { type: 'Exact', value: path });

test('S-T28 ① [ASVS v5.0.0-9.2.3] gw-fan-buy(나뉜 라우트 포함)에 붙은 공통 Lua 설정에 admission 참·admissionIssuer https://queue.peaket.example·corsOrigin www 하나가 있고 checkTyp도 그대로다', () => {
  requireDefinitions();
  const routes = buyRoutes();
  assert.ok(routes.length > 0, `이름표 peaket.io/route: ${BUY_ROUTE}인 라우트가 없다`);
  assert.ok(routes.every((r) => (r.spec?.parentRefs ?? []).every((p) => p.name === 'gw-fan')), 'gw-fan-buy가 gw-fan 밖에 붙었다');
  for (const r of routes) {
    // 그 라우트를 겨눈 EnvoyExtensionPolicy(게이트웨이에 건 것으로 대신하지 않는다)
    const own = byKind('EnvoyExtensionPolicy').filter((p) => targetsRoute(p, r));
    const ctx = commonLuaContexts(own);
    assert.equal(ctx.length, 1, `${r.metadata?.name}: 그 라우트를 겨눈 공통 Lua가 하나여야 한다(${ctx.length})`);
    const x = ctx[0];
    assert.equal(x.admission, true, `${r.metadata?.name}: admission`);
    assert.equal(x.admissionIssuer, ADMISSION_ISSUER, `${r.metadata?.name}: admissionIssuer`);
    assert.equal(x.corsOrigin, SCREEN['gw-fan'], `${r.metadata?.name}: corsOrigin`);
    assert.equal(x.checkTyp, true, `${r.metadata?.name}: checkTyp(팬 토큰 typ 확인은 그대로)`);
    assert.equal(x.originVerify, true, `${r.metadata?.name}: originVerify`);
  }
});

test('S-T28 ① [ASVS v5.0.0-9.2.3] admission 설정은 gw-fan-buy와 좌석 델타 WebSocket 라우트 밖(다른 gw-fan 라우트, gw-queue 등 다른 게이트웨이, 게이트웨이에 건 정책)에 없다', () => {
  requireDefinitions();
  const buy = new Set(buyRoutes().map((r) => r.metadata?.name));
  // 좌석 델타 WebSocket 라우트도 입장 토큰을 본다(ADR-0429 결정 3, 그 설정은 seats-stream.test.mjs S-T44 ②③이 본다)
  const allowed = new Set([...buy, WS_ROUTE]);
  const withAdmission = commonLuaUses().filter(({ ctx }) => 'admission' in ctx || 'admissionIssuer' in ctx);
  assert.ok(withAdmission.length > 0, 'admission 설정이 어디에도 없다');
  for (const { p, ctx } of withAdmission) {
    const targets = targetsOf(p);
    assert.ok(targets.length > 0 && targets.every((t) => t.kind === 'HTTPRoute' && allowed.has(t.name)), `${p.metadata?.name}: gw-fan-buy·${WS_ROUTE} 밖을 겨눈다 ${JSON.stringify(targets)}`);
    assert.equal(ctx.admission, true, `${p.metadata?.name}: admission이 참이 아닌 채 남았다`);
  }
  // 게이트웨이 다섯 각각: 그 게이트웨이의 라우트 가운데 gw-fan-buy·좌석 델타 WebSocket 라우트가 아닌 것에 닿는 공통 Lua에는 admission이 없다
  for (const gw of GATEWAYS) {
    for (const r of routesOf(gw).filter((x) => !allowed.has(x.metadata?.name))) {
      for (const x of commonLuaContexts(effective('EnvoyExtensionPolicy', r))) assert.equal(x.admission, undefined, `${gw}/${r.metadata?.name}: admission이 붙었다`);
    }
    for (const x of commonLuaContexts(gatewayPolicies('EnvoyExtensionPolicy', gw))) assert.equal(x.admission, undefined, `${gw}: 게이트웨이에 건 Lua에 admission`);
  }
});

test('S-T28 ① gw-fan-buy의 (경로, 메서드)는 openapi에서 모든 security 갈래에 admissionToken이 있는 작업과 그 OPTIONS와 같다(더도 덜도 아님)', () => {
  requireDefinitions();
  const want = new Set();
  const ops = allAdmissionOperations();
  // 좌석 스냅샷, 홀드 잡기·조회·해제·연장, 구매 세션 끝내기, 주문 생성, 결제 시작, 결제 접수(openapi가 정본). 비면 시험이 뜻을 잃는다
  assert.ok(ops.length >= 9, `구매 작업이 ${ops.length}개뿐이다`);
  for (const { method, path } of ops) {
    const m = matchOf(path);
    want.add(`${method} ${m.type} ${m.value}`);
    want.add(`OPTIONS ${m.type} ${m.value}`);
  }
  const got = new Set();
  for (const r of buyRoutes())
    for (const rule of routeRules(r))
      for (const m of rule.matches ?? []) {
        assert.ok(m.method, `${r.metadata?.name}: 메서드 없는 매치(모든 메서드)`);
        got.add(`${m.method} ${m.path?.type} ${m.path?.value}`);
      }
  assert.deepEqual([...got].sort(), [...want].sort());
});

test('[ASVS v5.0.0-9.1.3] EnvoyProxy peaket-proxy가 PEAKET_ADMISSION_JWKS를 ConfigMap peaket-admission-jwks의 jwks에서 optional: true로 받고, gw-fan이 그 프록시를 쓰며, Lua allowedEnvVars에 그 이름이 있다. 정의 어디에도 키 값이 없다', () => {
  requireDefinitions();
  assert.equal(proxyNameOf('gw-fan'), 'peaket-proxy', 'gw-fan의 EnvoyProxy');
  const proxy = named('EnvoyProxy', 'peaket-proxy');
  assert.ok(proxy, 'EnvoyProxy peaket-proxy가 없다');
  const envs = findKey(proxy.spec ?? {}, 'env').flat();
  const e = envs.filter((x) => x?.name === ADMISSION_ENV);
  assert.equal(e.length, 1, `${ADMISSION_ENV} 환경 값이 하나여야 한다(${e.length})`);
  assert.deepEqual(e[0].valueFrom, { configMapKeyRef: { name: ADMISSION_CONFIGMAP.name, key: ADMISSION_CONFIGMAP.key, optional: true } });
  assert.equal(e[0].value, undefined, '환경 값에 묶음 값을 바로 넣었다');
  assert.ok((proxy.spec?.lua?.strictValidation?.allowedEnvVars ?? []).includes(ADMISSION_ENV), 'peaket-proxy Lua allowedEnvVars');
  // 같은 공통 Lua를 검증하는 다른 EnvoyProxy도 그 이름을 허용해야 엄격 검증을 지난다(값은 받지 않아도 된다)
  for (const p of byKind('EnvoyProxy').filter((x) => x.spec?.lua?.validationType === 'Strict')) assert.ok((p.spec.lua.strictValidation?.allowedEnvVars ?? []).includes(ADMISSION_ENV), `${p.metadata?.name}: allowedEnvVars`);
  // 저장소의 게이트웨이 정의는 키 목록 값을 싣지 않는다(키 값은 배포 때 ConfigMap으로. 로컬 kind는 cluster.mjs가 시험 키로 만든다)
  assert.equal(named('ConfigMap', ADMISSION_CONFIGMAP.name), undefined, '정의 폴더에 키 목록 ConfigMap이 있다');
  assert.doesNotMatch(RAW, /"x"\s*:/, '정의에 JWK 좌표 값이 있다');
  assert.doesNotMatch(RAW, /"kty"\s*:\s*"EC"/, '정의에 JWK가 있다');
});

// ===================== BAT-057 리뷰 반영 R057-1(S8, docs/infra.md §4.1 '거절 응답의 교차 출처 머리'의 '403') =====================

/** 그 응답 고치기가 맞추는 상태 값들 */
const overrideStatuses = (o) => (o.match?.statusCodes ?? []).map((s) => Number(s.value));
/** 그 응답 고치기의 응답 머리 조건 */
const overrideHeaders = (o) => o.match?.responseHeaders ?? [];
/** 응답 고치기가 싣는 머리(이름 소문자 → 값) */
const overrideSet = (o) => Object.fromEntries((o.response?.header?.set ?? []).map((h) => [lc(h.name), h.value]));

test('S-T28 ① R057-1 gw-fan-responses에 상태 403·응답 머리 Access-Control-Allow-Origin이 정확히 www인 Local 고치기가 하나 있고, 차례는 대상 거절(invalid_token → 401) 뒤·조건 없는 403 앞이며, 본문은 조건 없는 403과 같고 보안 머리 셋과 교차 출처 머리 넷을 싣는다. 그 출처는 gw-fan-buy의 corsOrigin·cors.allowOrigins와 같다', () => {
  requireDefinitions();
  const WWW = 'https://www.peaket.example';
  const p = named('BackendTrafficPolicy', 'gw-fan-responses');
  assert.ok(p, 'BackendTrafficPolicy gw-fan-responses가 없다');
  const list = p.spec?.responseOverride ?? [];
  const is403 = (o) => overrideStatuses(o).length === 1 && overrideStatuses(o)[0] === 403 && o.source === 'Local';
  const invalid = list.findIndex((o) => is403(o) && overrideHeaders(o).some((h) => lc(h.name) === 'www-authenticate'));
  const plain = list.findIndex((o) => is403(o) && overrideHeaders(o).length === 0);
  const cors = list.map((o, i) => [o, i]).filter(([o]) => is403(o) && overrideHeaders(o).some((h) => lc(h.name) === 'access-control-allow-origin'));
  assert.ok(invalid >= 0, '대상 거절(invalid_token) 403 고치기가 없다');
  assert.ok(plain >= 0, '조건 없는 403 고치기가 없다');
  assert.equal(cors.length, 1, `Access-Control-Allow-Origin 조건 403 고치기가 하나여야 한다(${cors.length})`);
  const [o, i] = cors[0];
  // 조건: 그 머리 하나, 값은 정확히(Exact) www 출처
  assert.equal(overrideHeaders(o).length, 1, '응답 머리 조건은 하나다');
  assert.deepEqual(overrideHeaders(o)[0].value, { type: 'Exact', value: WWW }, '조건 값');
  // 차례: 먼저 맞는 것이 이긴다
  assert.ok(invalid < i && i < plain, `차례: invalid_token ${invalid} < 교차 출처 ${i} < 조건 없는 ${plain}`);
  // 본문·형식은 조건 없는 403과 같다(상태는 그대로 403)
  assert.ok(o.response?.statusCode === undefined || o.response.statusCode === 403, `상태 ${o.response?.statusCode}`);
  assert.equal(o.response?.contentType, list[plain].response?.contentType, '형식');
  assert.deepEqual(o.response?.body, list[plain].response?.body, '본문');
  assert.deepEqual(JSON.parse(o.response?.body?.inline ?? '{}'), { type: 'about:blank', title: 'Forbidden', status: 403 }, '본문 값');
  const set = overrideSet(o);
  const want = {
    'strict-transport-security': HSTS,
    'x-content-type-options': 'nosniff',
    'content-security-policy': API_CSP,
    'access-control-allow-origin': WWW,
    'access-control-allow-credentials': 'true',
    vary: 'Origin',
    'access-control-expose-headers': 'WWW-Authenticate',
  };
  for (const [k, v] of Object.entries(want)) assert.equal(set[k], v, `머리 ${k}`);
  assert.deepEqual(Object.keys(set).sort(), Object.keys(want).sort(), '그 밖의 머리를 싣지 않는다');
  // 한 값을 세 곳에 적는다: 고치기의 출처, gw-fan-buy Lua corsOrigin, gw-fan-buy-security cors.allowOrigins
  const lua = commonLuaContexts(byKind('EnvoyExtensionPolicy').filter((x) => buyRoutes().some((r) => targetsRoute(x, r))));
  assert.ok(lua.length > 0 && lua.every((x) => x.corsOrigin === WWW), 'gw-fan-buy corsOrigin');
  assert.deepEqual(named('SecurityPolicy', 'gw-fan-buy-security')?.spec?.cors?.allowOrigins, [WWW], 'gw-fan-buy-security cors.allowOrigins');
});

test('O-T37 ① gw-scanner scanner-api CORS는 스캐너 PWA 출처 하나, Allow-Credentials 없음, Authorization·DPoP·Content-Type 허용, Date·WWW-Authenticate 노출이다', () => {
  requireDefinitions();
  const routes = routesOnHost('gw-scanner', 'scanner-api.peaket.example');
  assert.ok(routes.length > 0, 'scanner-api 호스트 라우트가 없다');
  for (const r of routes) {
    const cs = corsFor(r);
    assert.equal(cs.length, 1, `${r.metadata?.name}: CORS 설정 하나`);
    const c = cs[0];
    assert.deepEqual((c.allowOrigins ?? []).map(matcherText), ['https://scanner.peaket.example'], `${r.metadata?.name}: allowOrigins`);
    // 사전 요청과 본 요청 모두 자격 증명 없이 끝난다(credentials: 'omit', offline-gate §6.1 기기 키 + DPoP)
    assert.notEqual(c.allowCredentials, true, `${r.metadata?.name}: 스캐너 API에 Allow-Credentials`);
    const allow = (c.allowHeaders ?? []).map(lc);
    for (const h of ['authorization', 'dpop', 'content-type']) assert.ok(allow.includes(h), `${r.metadata?.name}: Allow-Headers에 ${h}`);
    const expose = (c.exposeHeaders ?? []).map(lc);
    for (const h of ['date', 'www-authenticate']) assert.ok(expose.includes(h), `${r.metadata?.name}: Expose-Headers에 ${h}`);
  }
});

test('O-T29 ⑤ gw-scanner는 PUT /v1/scanner/queue-reports/{eventId}를 기기 인증 경로(이름표 optional, ticket-svc)로 보내고 토큰 경로로 보내지 않는다 [ASVS v5.0.0-3.5.1]', () => {
  requireDefinitions();
  // 정본 offline-gate §7.3 '큐 비움 보고': 기기 인증만으로도 된다(역할 유효 끝 뒤에는 스태프 토큰이 만료된다). 계획 docs/review/plans/F-05-6.md §5
  const path = '/v1/scanner/queue-reports/0190f3a1-7c2e-7a00-8000-0000000f0691';
  const hit = routeFor('gw-scanner', 'scanner-api.peaket.example', 'PUT', path);
  assert.ok(hit, `PUT ${path}를 받는 라우트가 없다`);
  assert.equal(hit.route.metadata?.labels?.['peaket.io/auth'], 'optional', `PUT ${path}: 이름표`);
  assert.deepEqual(backendNames(hit.rule), ['ticket-svc'], `PUT ${path}: 백엔드`);
  // 스캔 올리기와 같은 라우트다(같은 출처·JSON 확인을 받는 기기 인증 경로)
  const scans = routeFor('gw-scanner', 'scanner-api.peaket.example', 'POST', '/v1/scanner/scans');
  assert.equal(hit.route.metadata?.name, scans?.route.metadata?.name, '스캔 올리기와 같은 라우트');
});

// ---- CIFIX-mq-2026-12-07 CIFIXMQ ④: 머리 고치기 꼴을 kind 없이 막는다 ----
// 고정한 Envoy Gateway v1.10.0(tools/local/cluster.mjs PINNED, 설치 파일 https://github.com/envoyproxy/gateway/releases/download/v1.10.0/install.yaml
// sha256 f87f4d59…905944e)의 ClientTrafficPolicy CRD에서 spec.headers.earlyRequestHeaders·lateResponseHeaders는 HTTPHeaderMutation이다:
// 키는 add·addIfAbsent·mutations·remove·removeOnMatch·set 여섯, remove는 글 목록, mutations 항목은 키가 정확히 하나(minProperties·maxProperties 1)이고
// remove(글 하나)·removeOnMatch({type?, value})·write({action?: Add|Set|AddIfAbsent|SetIfExists, header: {name, value}, keepEmptyValue?}) 가운데 하나다.
// 어긋난 꼴은 tools-check를 지나 kind의 kubectl apply에서야 막혔다(2026-12-07 run 47737896830 'mutations[1].remove: got "array"', 'mutations[2]: unknown field "set"')
const HEADER_MUTATION_KEYS = ['add', 'addIfAbsent', 'mutations', 'remove', 'removeOnMatch', 'set'];
const MUTATION_ITEM_KEYS = ['remove', 'removeOnMatch', 'write'];
const WRITE_ACTIONS = ['Add', 'Set', 'AddIfAbsent', 'SetIfExists'];
const MATCH_TYPES = ['Exact', 'Prefix', 'Suffix', 'RegularExpression'];
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const nonEmpty = (v) => typeof v === 'string' && v.length > 0;

/** HTTPHeaderMutation 하나가 CRD 꼴을 어기는 까닭들 */
function headerMutationErrors(where, hm) {
  if (!isObj(hm)) return [`${where}: 객체가 아니다`];
  const out = [];
  for (const k of Object.keys(hm)) if (!HEADER_MUTATION_KEYS.includes(k)) out.push(`${where}: 알 수 없는 키 ${k}`);
  if (hm.remove !== undefined && !(Array.isArray(hm.remove) && hm.remove.every(nonEmpty))) out.push(`${where}.remove: 글 목록이 아니다`);
  for (const k of ['add', 'addIfAbsent', 'set'])
    if (hm[k] !== undefined && !(Array.isArray(hm[k]) && hm[k].every((h) => isObj(h) && nonEmpty(h.name) && nonEmpty(h.value)))) out.push(`${where}.${k}: {name, value} 목록이 아니다`);
  if (hm.removeOnMatch !== undefined && !(Array.isArray(hm.removeOnMatch) && hm.removeOnMatch.every((m) => isObj(m) && nonEmpty(m.value) && (m.type === undefined || MATCH_TYPES.includes(m.type)))))
    out.push(`${where}.removeOnMatch: {type?, value} 목록이 아니다`);
  if (hm.mutations === undefined) return out;
  if (!Array.isArray(hm.mutations)) return [...out, `${where}.mutations: 목록이 아니다`];
  hm.mutations.forEach((m, i) => {
    const at = `${where}.mutations[${i}]`;
    if (!isObj(m)) return out.push(`${at}: 객체가 아니다`);
    const keys = Object.keys(m);
    if (keys.length !== 1) return out.push(`${at}: 키가 하나가 아니다(${keys.join(',')})`);
    const [k] = keys;
    const v = m[k];
    if (!MUTATION_ITEM_KEYS.includes(k)) return out.push(`${at}: 알 수 없는 키 ${k}`);
    if (k === 'remove' && !nonEmpty(v)) return out.push(`${at}.remove: 글이 아니다(${JSON.stringify(v)})`);
    if (k === 'removeOnMatch' && !(isObj(v) && nonEmpty(v.value) && (v.type === undefined || MATCH_TYPES.includes(v.type)))) return out.push(`${at}.removeOnMatch: {type?, value}가 아니다`);
    if (k === 'write') {
      const okKeys = isObj(v) && Object.keys(v).every((x) => ['action', 'header', 'keepEmptyValue'].includes(x));
      const okAction = isObj(v) && (v.action === undefined || WRITE_ACTIONS.includes(v.action));
      const okHeader = isObj(v) && isObj(v.header) && nonEmpty(v.header.name) && nonEmpty(v.header.value);
      const okKeep = isObj(v) && (v.keepEmptyValue === undefined || typeof v.keepEmptyValue === 'boolean');
      if (!(okKeys && okAction && okHeader && okKeep)) return out.push(`${at}.write: {action?, header: {name, value}, keepEmptyValue?}가 아니다(${JSON.stringify(v)})`);
    }
    return undefined;
  });
  return out;
}

test('CIFIXMQ ④ 대조기 자체 시험 — 목록 remove·set 항목·키 둘 항목·틀린 action을 잡고 CRD 꼴은 통과시킨다', () => {
  const good = {
    remove: ['traceparent'],
    set: [{ name: 'x-a', value: 'b' }],
    removeOnMatch: [{ type: 'Prefix', value: 'x-user-' }],
    mutations: [{ remove: 'x-a' }, { write: { action: 'Set', header: { name: 'x-a', value: '%REQ(x-b)%' } } }, { removeOnMatch: { value: 'x-c' } }],
  };
  assert.deepEqual(headerMutationErrors('good', good), []);
  assert.deepEqual(
    headerMutationErrors('bad', {
      mutations: [{ remove: ['x-a'] }, { set: [{ name: 'x-a', value: 'b' }] }, { remove: 'x-a', write: { header: { name: 'x-a', value: 'b' } } }, { write: { action: 'Replace', header: { name: 'x-a', value: 'b' } } }],
    }),
    [
      'bad.mutations[0].remove: 글이 아니다(["x-a"])',
      'bad.mutations[1]: 알 수 없는 키 set',
      'bad.mutations[2]: 키가 하나가 아니다(remove,write)',
      'bad.mutations[3].write: {action?, header: {name, value}, keepEmptyValue?}가 아니다({"action":"Replace","header":{"name":"x-a","value":"b"}})',
    ],
  );
  assert.deepEqual(headerMutationErrors('top', { remove: 'x-a', replace: [] }), ['top: 알 수 없는 키 replace', 'top.remove: 글 목록이 아니다']);
});

test('CIFIXMQ ④ 다섯 게이트웨이의 earlyRequestHeaders.mutations 항목은 Envoy Gateway v1.10 CRD 꼴(키 하나, remove는 글)이다(lateResponseHeaders와 바깥 키도 함께 본다)', () => {
  requireDefinitions();
  const errors = [];
  let items = 0;
  for (const gw of GATEWAYS) {
    const policies = gatewayPolicies('ClientTrafficPolicy', gw);
    const early = policies.filter((p) => p.spec?.headers?.earlyRequestHeaders !== undefined);
    // 빈 통과를 막는다: 게이트웨이마다 바깥 머리를 지우는 earlyRequestHeaders가 있어야 한다(infra §4.1 '들어올 때 지우고 넣는 머리')
    assert.ok(early.length > 0, `${gw}: earlyRequestHeaders를 둔 ClientTrafficPolicy가 없다`);
    for (const p of policies)
      for (const field of ['earlyRequestHeaders', 'lateResponseHeaders']) {
        const hm = p.spec?.headers?.[field];
        if (hm === undefined) continue;
        items += Array.isArray(hm.mutations) ? hm.mutations.length : 0;
        errors.push(...headerMutationErrors(`${p.__file} ${p.metadata?.name}.spec.headers.${field}`, hm));
      }
  }
  // gw-fan(앱 머리 보존)과 gw-partner(브라우저 추적 문맥)는 mutations를 쓴다
  assert.ok(items >= 2, `본 mutations 항목 수 ${items}`);
  assert.deepEqual(errors, [], 'ClientTrafficPolicy 머리 고치기가 Envoy Gateway v1.10.0 CRD 꼴이 아니다(kind의 kubectl apply가 막는다)');
});

// ---- CIFIX-mq2-2026-12-07 CIFIXMQ2 ①: 게이트웨이 내부 전용 앱 머리 x-peaket-origin-app이 바깥 값으로 백엔드에 닿지 않는다 ----
// gw-fan은 CloudFront가 붙인 앱 이름을 텔레메트리 입구까지 살리려고 earlyRequestHeaders.mutations에서 x-peaket-app을 x-peaket-origin-app으로 옮긴다
// (ADR-0439 결정 4, infra §4.1 '`/_t/*` 앱 머리 보존'). mutations는 라우팅 전 그 게이트웨이의 모든 요청에 걸리므로(Envoy Gateway v1.10.0 CRD 설명),
// 바깥이 보낸 x-peaket-app이 x-peaket-origin-app이 되어 모든 백엔드로 간다. 바깥에서 온 머리는 백엔드에 닿지 않는다(docs/features/identity.md §3,
// infra §4.1 '들어올 때 지우고 넣는 머리'). x-peaket-browser-traceparent(V-T31 ②)와 같은 꼴로, 만드는 게이트웨이(gw-fan)는 백엔드로 넘기는 라우트
// 규칙마다 지우고(텔레메트리 입구는 Lua가 라우트 머리 고치기보다 먼저 읽는다), 만들지 않는 게이트웨이는 라우팅 전에 지운다(2026-12-07 kind 실패, 계획 3절 A)
const ORIGIN_APP = 'x-peaket-origin-app';

test('CIFIXMQ2 ① HOT-400 identity §3 다섯 게이트웨이는 바깥 x-peaket-origin-app을 라우팅 전에 지우고, 그 머리를 옮겨 만드는 gw-fan은 백엔드로 넘기는 모든 라우트 규칙에서 그것을 지운다', () => {
  requireDefinitions();
  const problems = [];
  const writers = [];
  for (const gw of GATEWAYS) {
    const e = early(gw);
    const muts = Array.isArray(e.mutations) ? e.mutations : [];
    const writeAt = muts.findIndex((m) => lc(m?.write?.header?.name ?? '') === ORIGIN_APP);
    const removeAt = muts.findIndex((m) => typeof m?.remove === 'string' && lc(m.remove) === ORIGIN_APP);
    if (writeAt >= 0) {
      writers.push(gw);
      // 옮기기 전에 바깥 값을 지운다(mutations는 적은 차례대로 돈다)
      if (removeAt < 0 || removeAt > writeAt) problems.push(`${gw}: mutations가 ${ORIGIN_APP}를 옮기기 전에 바깥 값을 지우지 않는다`);
      // 뒤에 도는 remove 목록에 넣으면 옮긴 값까지 지워 텔레메트리 입구가 앱 이름을 잃는다(ADR-0439 결정 4)
      if ((e.remove ?? []).some((h) => lc(h) === ORIGIN_APP)) problems.push(`${gw}: 옮긴 ${ORIGIN_APP}를 earlyRequestHeaders.remove가 다시 지운다`);
    } else if (removeAt < 0 && !earlyRemoves(gw, ORIGIN_APP)) {
      problems.push(`${gw}: earlyRequestHeaders가 바깥 ${ORIGIN_APP}를 지우지 않는다`);
    }
  }
  // 지금 그 머리를 만드는 것은 gw-fan 하나다(ADR-0439 결정 3·4). 다른 게이트웨이가 만들기 시작하면 이 시험의 라우트 대조도 그쪽으로 넓힌다
  assert.deepEqual(writers, ['gw-fan'], `${ORIGIN_APP}를 옮겨 만드는 게이트웨이`);
  let rules = 0;
  for (const gw of writers)
    for (const r of routesOf(gw))
      routeRules(r).forEach((rule, i) => {
        if ((rule.backendRefs ?? []).length === 0) return; // 직접 응답만 하는 규칙(404·405 등)은 넘기지 않는다
        rules++;
        const removes = filtersOf(rule).some((f) => f.type === 'RequestHeaderModifier' && (f.requestHeaderModifier?.remove ?? []).some((h) => lc(h) === ORIGIN_APP));
        if (!removes) problems.push(`${gw}/${r.metadata?.name} 규칙 ${i}: 백엔드로 넘기기 전에 ${ORIGIN_APP}를 지우지 않는다`);
      });
  // 빈 통과를 막는다: gw-fan에는 백엔드로 넘기는 규칙이 여럿 있다(api·www·좌석 델타·텔레메트리)
  assert.ok(rules >= 8, `본 gw-fan 백엔드 규칙 수 ${rules}`);
  assert.deepEqual(problems, [], `바깥 ${ORIGIN_APP}가 게이트웨이 뒤 백엔드에 닿는다`);
});

test('ADR-0573 gw-staff는 aud staff 토큰만 받고, /v1 아래는 계약 라우트나 404이며, 화면만 앱 서버로 간다', () => {
  requireDefinitions();
  const host = 'staff.peaket.example';
  const providers = routesOf('gw-staff').flatMap(routeProviders);
  assert.ok(providers.length > 0, '스태프 토큰을 보는 라우트가 없다');
  for (const p of providers) {
    assert.deepEqual(p.audiences, ['staff']);
    assert.deepEqual(p.extractFrom?.cookies, ['__Secure-peaket_staff_at']);
    assert.match(p.remoteJWKS.uri, /\/internal\/jwks\/staff\.json$/);
  }
  const token = [['POST', '/v1/staff-invitation-lookups'], ['POST', '/v1/staff-invitation-acceptances'], ['POST', '/v1/device-approvals'], ['GET', '/v1/staff-assignments'], ['DELETE', '/v1/identity/scanner-sessions/s1'], ['POST', '/v1/identity/verifications']];
  for (const [method, path] of token) {
    const hit = routeFor('gw-staff', host, method, path);
    assert.equal(hit?.route.metadata.name, 'gw-staff-api', `${method} ${path}`);
    assert.deepEqual(backendNames(hit.rule), ['identity-svc']);
  }
  assert.deepEqual(backendNames(routeFor('gw-staff', host, 'POST', '/v1/staff/identity/access-tokens').rule), ['identity-svc']);
  assert.deepEqual(backendNames(routeFor('gw-staff', host, 'GET', '/v1/events/e1').rule), ['core-svc']);
  // 팬 API와 내부 경로는 앱 서버로도 새지 않는다
  for (const [method, path] of [['GET', '/v1/identity/me'], ['GET', '/v1/tickets'], ['DELETE', '/v1/staff-assignments'], ['GET', '/v1/events/e1/seatmap-snapshot'], ['POST', '/v1'], ['GET', '/v1/zz-no-such']])
    assert.equal(routeFor('gw-staff', host, method, path)?.route.metadata.name, 'gw-staff-not-found', `${method} ${path}`);
  for (const path of ['/', '/staff', '/staff/approve', '/verify/return', '/v1x']) assert.deepEqual(backendNames(routeFor('gw-staff', host, 'GET', path).rule), ['web'], path);
  // 팬 입구에는 스태프 경로가 남아 있지 않다
  for (const [method, path] of [...token.slice(0, 5), ['POST', '/v1/staff/identity/access-tokens']]) assert.equal(routeFor('gw-fan', 'api.peaket.example', method, path)?.route.metadata.name, 'gw-fan-not-found', `gw-fan ${method} ${path}`);
});
