// 게이트웨이 한도·오류 본문·웹훅 경로·컨트롤러 설정의 정적 시험(BUILD_ORDER HOT-410, 묶음 BAT-060 계획 §6의 '정' 층, D-T43 ①·D-T50 ①~⑥,
// docs/security/asvs/delivery.md 16.5.1). 파일만 읽는다: deploy/gateways/*.yaml(손으로 쓴 정의와 생성 파일 *.routes.yaml)과
// 컨트롤러 설정 deploy/gateways/controller/envoy-gateway.yaml.
// 정본: docs/infra.md §4.1 '경로별 메서드·한도·게이트웨이 오류'('웹훅 경로'·'전역 레이트 리밋 걸기'·'열림 경보'·'게이트웨이 오류의 Problem'),
// docs/api/guidelines.md §2 '게이트웨이 Problem의 요청별 값'·§6, docs/architecture.md §4 '전역 레이트 리밋 서비스', docs/devops.md §14 D-T43·D-T50,
// docs/features/payment.md §5 '웹훅 받기의 첫 구현'(본문 상한은 payment-svc와 같은 64KB = 65,536바이트).
// 시험 값(60·600·30회/분, 웹훅 초당 100건, 65,536바이트, 복제 2, 키 접두사 rl:, 판정 시간 상한 20ms, 상태 문구)은 코드·YAML에서 가져오지 않고 정본 값을 적는다.
// 정책이 라우트에 닿는 법은 Envoy Gateway v1.10의 차례를 따른다: 규칙 이름(sectionName)을 겨눈 정책이 있으면 그 규칙에서는 그것(라우트 전체 정책을 덮는다),
// 없으면 라우트에 건 정책(mergeType이 있으면 게이트웨이 정책과 합침), 그것도 없으면 부모 게이트웨이에 건 정책(breaker.test.mjs와 같은 차례).
// 대상은 targetRefs(이름)나 targetSelectors(이름표)로 고른다(나뉜 생성 라우트 <이름>-2에도 닿는지 본다).
// 실행(저장소 뿌리): node --test "deploy/gateways/test/*.test.mjs"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, parseAllDocuments } from 'yaml';

const HERE = dirname(fileURLToPath(import.meta.url));
const DIR = resolve(HERE, '..');
const REPO = resolve(DIR, '..', '..');
const CONTROLLER_FILE = join(DIR, 'controller', 'envoy-gateway.yaml');

// ---- 정본 값 ----
const GATEWAYS = ['gw-queue', 'gw-fan', 'gw-partner', 'gw-ops', 'gw-scanner', 'gw-staff'];
const API_HOST = { 'gw-queue': 'queue.peaket.example', 'gw-fan': 'api.peaket.example', 'gw-partner': 'partner-api.peaket.example', 'gw-ops': 'ops-api.peaket.example', 'gw-scanner': 'scanner-api.peaket.example', 'gw-staff': 'staff.peaket.example' };
/** 게이트웨이가 만든 응답의 상태와 HTTP 상태 문구(docs/infra.md §4.1 '게이트웨이 오류의 Problem') */
/** 응답 고치기로 내는 상태(404는 뺀다: API 호스트는 직접 응답 필터 peaket-api-not-found, infra §4.1 '게이트웨이 오류의 Problem', 판단: 구현 kind 확인 둘째 2 (다)) */
const PROBLEM_TITLES = { 413: 'Content Too Large', 429: 'Too Many Requests', 503: 'Service Unavailable' };
/** 전역 한도를 거는 원천 라우트(그 밖의 라우트에는 걸지 않는다, infra §4.1 '전역 레이트 리밋 걸기') */
/**
 * 전역 한도를 거는 라우트(infra §4.1 '전역 레이트 리밋 걸기', 대조 리뷰 RV-04): gw-fan은 이름표 peaket.io/auth가 token·optional인 라우트
 * (라우트 이름 목록이 아니라 이름표로 고른다. 새로 나눈 라우트가 빠지지 않게), gw-partner는 gw-partner-api(나뉜 라우트 포함). 그 밖에는 걸지 않는다
 */
const AUTH_LABEL = 'peaket.io/auth';
const globalTarget = (r) => {
  const parents = (r.spec?.parentRefs ?? []).map((p) => p.name);
  if (parents.includes('gw-fan')) return ['token', 'optional'].includes(r.metadata?.labels?.[AUTH_LABEL]);
  if (parents.includes('gw-partner')) return sourceName(r) === 'gw-partner-api';
  // 스태프 계정도 팬 계정과 같은 값이다(ADR-0573)
  if (parents.includes('gw-staff')) return r.metadata?.labels?.[AUTH_LABEL] === 'token';
  // 스캐너는 계정이 아니라 기기마다 센다(ADR-0730)
  if (parents.includes('gw-scanner')) return r.metadata?.labels?.[AUTH_LABEL] === 'token';
  return false;
};
const WEBHOOK_ROUTE = 'gw-partner-webhooks';
/**
 * gw-partner 웹훅 입구가 받는 외부 수신 경로와 받는 서비스(infra §4.1 '웹훅 경로'): 결제사 웹훅 둘은 payment-svc(payment.md §5),
 * 알림 제공자 웹훅 둘은 core-svc(같은 입구에 규칙을 더함, ADR-0388 결정 5, notify.md §4.9.3, 2026-11-26).
 * 무리 하나가 IP 버킷 하나이고 본문 상한 하나다: 결제 두 경로는 한 버킷에 payment-svc와 같은 64KB(65,536바이트, payment.md §5),
 * SES SNS는 256KiB(262,144바이트), Solapi는 32KiB(32,768바이트)다(notify §4.9.3·infra §4.1 '웹훅 경로', 소유자 결정 2026-12-03)
 */
const WEBHOOK_GROUPS = [
  { name: '결제', backend: 'payment-svc', bodyBytes: 65536, paths: ['/v1/webhooks/toss', '/v1/webhooks/portone'], outside: ['/v1/webhooks/tossx', '/v1/webhooks/toss/x', '/v1/webhooks/other'] },
  { name: 'SES SNS', backend: 'core-svc', bodyBytes: 262144, paths: ['/v1/notify-webhooks/ses'], outside: ['/v1/notify-webhooks/sesx', '/v1/notify-webhooks/ses/x', '/v1/notify-webhooks/other'] },
  { name: 'Solapi', backend: 'core-svc', bodyBytes: 32768, paths: ['/v1/notify-webhooks/solapi'], outside: ['/v1/notify-webhooks/solapix', '/v1/notify-webhooks/solapi/x', '/v1/notify-webhooks/other'] },
];
const WEBHOOK_PATHS = WEBHOOK_GROUPS.flatMap((g) => g.paths);
const ROUTE_LABEL = 'peaket.io/route';
const USER_HEADER = 'x-user-id';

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

function requireDefinitions() {
  assert.ok(OBJECTS.length > 0, `deploy/gateways/*.yaml에 게이트웨이 정의가 없다(${DIR})`);
}
/** 컨트롤러 설정(EnvoyGateway 객체 하나) */
function controller() {
  assert.ok(existsSync(CONTROLLER_FILE), `컨트롤러 설정 파일이 없다: ${CONTROLLER_FILE}`);
  const docs = parseAllDocuments(readFileSync(CONTROLLER_FILE, 'utf8')).map((d) => d.toJS()).filter(Boolean);
  assert.equal(docs.length, 1, `컨트롤러 설정은 객체 하나다(${docs.length}개)`);
  return docs[0];
}

const lc = (s) => String(s).toLowerCase();
const byKind = (kind) => OBJECTS.filter((o) => o.kind === kind);
const named = (kind, name) => byKind(kind).find((o) => o.metadata?.name === name);
const routes = () => byKind('HTTPRoute');
const routesOf = (gw) => routes().filter((r) => (r.spec?.parentRefs ?? []).some((p) => p.name === gw));
/** 원천 이름(생성 라우트는 이름표, 손으로 쓴 라우트는 이름) */
const sourceName = (r) => r.metadata?.labels?.[ROUTE_LABEL] ?? r.metadata?.name;
const routesFrom = (name) => routes().filter((r) => sourceName(r) === name);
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

const refsOf = (p) => [...(p.spec?.targetRefs ?? []), ...(p.spec?.targetRef ? [p.spec.targetRef] : [])];
/** 정책이 객체(라우트·게이트웨이) 전체를 고르는가: targetRefs·targetRef의 이름(HTTPRoute는 규칙을 겨눈 sectionName이 없는 것만), targetSelectors의 종류·이름표 */
function targets(p, obj) {
  if (refsOf(p).some((t) => t.kind === obj.kind && t.name === obj.metadata?.name && (obj.kind !== 'HTTPRoute' || t.sectionName === undefined))) return true;
  const labels = obj.metadata?.labels ?? {};
  return (p.spec?.targetSelectors ?? []).some((s) => s.kind === obj.kind && Object.entries(s.matchLabels ?? {}).every(([k, v]) => labels[k] === v) && Object.keys(s.matchLabels ?? {}).length > 0);
}
/** 정책이 라우트의 규칙 하나를 겨누는가(sectionName = 규칙 이름, Envoy Gateway v1.10.0) */
const targetsRule = (p, route, rule) => rule?.name !== undefined && refsOf(p).some((t) => t.kind === 'HTTPRoute' && t.name === route.metadata?.name && t.sectionName === rule.name);
const gatewayPolicies = (kind, gw) => byKind(kind).filter((p) => targets(p, { kind: 'Gateway', metadata: { name: gw } }));
/**
 * 라우트(규칙을 주면 그 규칙)에 닿는 정책: 그 규칙을 겨눈 정책이 있으면 그것, 없으면 라우트 전체를 겨눈 정책, 그것도 없으면 게이트웨이 정책.
 * 고른 정책에 mergeType이 있으면 게이트웨이 정책과 함께다
 */
function effective(kind, route, rule) {
  const parents = (route.spec?.parentRefs ?? []).flatMap((x) => gatewayPolicies(kind, x.name));
  const ruled = rule ? byKind(kind).filter((p) => targetsRule(p, route, rule)) : [];
  const own = ruled.length ? ruled : byKind(kind).filter((p) => targets(p, route));
  if (!own.length) return parents;
  if (own.some((p) => p.spec?.mergeType)) return [...own, ...parents];
  return own;
}
/** 라우트의 규칙마다 닿는 정책(규칙, 정책들) */
const effectiveRules = (kind, route) => (route.spec?.rules ?? []).map((rule) => ({ rule, policies: effective(kind, route, rule) }));
const ruleWhere = (route, rule) => `${route.metadata?.name}${rule?.name ? `/${rule.name}` : ''}`;

/** 경로 맞춤(Exact > 긴 PathPrefix > 정규식) */
function pathScore(match, method, path) {
  if (match.method && match.method !== method) return -1;
  const p = match.path ?? { type: 'PathPrefix', value: '/' };
  const v = p.value ?? '/';
  if (p.type === 'Exact') return v === path ? 100000 : -1;
  // 정규식은 앞부분 맞춤보다 앞서고 긴 정규식이 먼저다(Envoy Gateway 차례. merged 정규식이 남은 경로 '/.*'보다 앞선다)
  if (p.type === 'RegularExpression') return new RegExp(`^(?:${v})$`).test(path) ? 1000 + v.length : -1;
  const pre = v.endsWith('/') ? v : `${v}/`;
  return path === v || path.startsWith(pre) || v === '/' ? 10 + v.length : -1;
}
function routeFor(gw, host, method, path) {
  let best = null;
  for (const route of routesOf(gw)) {
    if (!(route.spec?.hostnames ?? []).includes(host)) continue;
    for (const rule of route.spec?.rules ?? [])
      for (const m of rule.matches ?? [{}]) {
        const s = pathScore(m, method, path);
        if (s >= 0 && (!best || s > best.score)) best = { route, rule, match: m, score: s };
      }
  }
  return best;
}
/** 그 (메서드, 경로)를 받는 원천 라우트가 name인지 보고 라우트를 돌려준다 */
function routeOf(gw, method, path, name) {
  const hit = routeFor(gw, API_HOST[gw], method, path);
  assert.ok(hit, `${gw} ${method} ${path}를 받는 라우트가 없다`);
  assert.equal(sourceName(hit.route), name, `${gw} ${method} ${path}는 ${name}(원천)이 받아야 한다(받는 것: ${hit.route.metadata?.name})`);
  return hit;
}

// ---- 한도 규칙 ----

/** 정책들의 전역 규칙(정책 이름·차례를 붙여 같은 버킷인지 견줄 수 있게) */
const globalRules = (policies) => policies.flatMap((p) => (p.spec?.rateLimit?.global?.rules ?? []).map((rule, i) => ({ policy: p.metadata?.name, index: i, rule })));
const localRules = (policies) => policies.flatMap((p) => (p.spec?.rateLimit?.local?.rules ?? []).map((rule, i) => ({ policy: p.metadata?.name, index: i, rule })));
const selectors = (rule) => rule.clientSelectors ?? [];
/** 판정 키가 X-User-Id 머리의 Distinct인가 */
const byUser = (rule) => selectors(rule).some((s) => (s.headers ?? []).some((h) => lc(h.name) === USER_HEADER && h.type === 'Distinct' && !h.invert));
function selectorPathMatches(p, path) {
  const v = p.value ?? '/';
  let ok;
  if (p.type === 'Exact') ok = v === path;
  else if (p.type === 'RegularExpression') ok = new RegExp(`^(?:${v})$`).test(path);
  else ok = v === '/' || path === v || path.startsWith(v.endsWith('/') ? v : `${v}/`);
  return p.invert ? !ok : ok;
}
/** 규칙이 그 요청(토큰 있음)에 닿는가: 고르개마다 경로·메서드 조건을 본다(나머지 머리·주소 조건은 맞는다고 본다) */
function ruleApplies(rule, method, path) {
  return selectors(rule).every((s) => {
    if (s.path && !selectorPathMatches(s.path, path)) return false;
    if (s.methods?.length) {
      const hit = s.methods.some((m) => (typeof m === 'string' ? m : m.value) === method);
      const inverted = s.methods.every((m) => typeof m === 'object' && m.invert);
      if (inverted ? hit : !hit) return false;
    }
    return true;
  });
}
/** 그 (게이트웨이, 메서드, 경로)에 닿는 전역 규칙 */
function applyingGlobal(gw, method, path, name) {
  const { route } = routeOf(gw, method, path, name);
  return globalRules(effective('BackendTrafficPolicy', route)).filter((g) => ruleApplies(g.rule, method, path));
}
const ruleId = (g) => `${g.policy}#${g.index}`;

// ===================== 게이트웨이 오류의 Problem(D-T43 ①, ASVS 16.5.1) =====================

/** 상태 코드 목록(Value·Range) */
function codesOf(entry) {
  return findKey(entry.match ?? {}, 'statusCodes')
    .flat()
    .flatMap((c) => {
      if (typeof c === 'number') return [c];
      if (c?.range) return Array.from({ length: Number(c.range.end) - Number(c.range.start) + 1 }, (_, i) => Number(c.range.start) + i);
      return [Number(c?.value)];
    });
}
const overrides = (policies) => policies.flatMap((p) => (p.spec?.responseOverride ?? []).map((o) => ({ policy: p.metadata?.name, o })));
const inlineBody = (o) => findKey(o.response ?? {}, 'inline').find((v) => typeof v === 'string');

/** 정책들의 responseOverride가 네 상태마다 고정 Problem 본문을 게이트웨이가 만든 응답에만 내는지 */
function assertProblemOverrides(policies, where) {
  const list = overrides(policies);
  assert.ok(list.length > 0, `${where}: responseOverride가 없다`);
  for (const [code, title] of Object.entries(PROBLEM_TITLES)) {
    const first = list.find(({ o }) => codesOf(o).includes(Number(code)));
    assert.ok(first, `${where}: ${code}의 responseOverride가 없다`);
    const { o, policy } = first;
    assert.deepEqual(findKey(o, 'source'), ['Local'], `${where} ${code}(${policy}): source가 게이트웨이가 만든 응답만(Local)이 아니다`);
    assert.equal(o.response?.contentType, 'application/problem+json', `${where} ${code}(${policy}): 형식`);
    const body = inlineBody(o);
    assert.ok(typeof body === 'string', `${where} ${code}(${policy}): 고정 본문(inline)이 없다`);
    let parsed;
    assert.doesNotThrow(() => (parsed = JSON.parse(body)), `${where} ${code}: 본문이 JSON이 아니다 ${body}`);
    assert.deepEqual(parsed, { type: 'about:blank', title, status: Number(code) }, `${where} ${code}: 본문`);
  }
}

test('D-T43 ① 다섯 게이트웨이 모두 413·429·503에 같은 고정 본문의 responseOverride가 있고 source가 게이트웨이가 만든 응답만(Local)이며, 404는 응답 고치기에 없다(게이트웨이 각각, 라우트 각각)', () => {
  requireDefinitions();
  for (const gw of GATEWAYS) {
    // 라우트에 맞지 않은 요청(없는 경로)에도 닿도록 게이트웨이에 건다
    assertProblemOverrides(gatewayPolicies('BackendTrafficPolicy', gw), `${gw}(게이트웨이)`);
    const rs = routesOf(gw);
    assert.ok(rs.length > 0, `${gw}: 라우트가 없다`);
    // 라우트에 따로 건 BackendTrafficPolicy(한도 등)가 게이트웨이 정책을 가리면 그 라우트에서 빠진다
    // 규칙 이름을 겨눈 정책은 그 규칙에서 라우트 정책을 덮으므로 규칙마다 본다
    for (const r of rs) for (const { rule, policies } of effectiveRules('BackendTrafficPolicy', r)) assertProblemOverrides(policies, `${gw}/${ruleWhere(r, rule)}`);
    // 404를 응답 고치기에 두면 머리를 새로 써 직접 응답의 X-Trace-Id가 빠진다(2026-11-16 kind 확인)
    const plain404 = overrides(gatewayPolicies('BackendTrafficPolicy', gw)).filter(({ o }) => codesOf(o).includes(404));
    assert.deepEqual(plain404.map(({ policy }) => policy), [], `${gw}: 404가 응답 고치기에 있다`);
  }
});

/** HTTPRouteFilter 직접 응답 */
const directOf = (rule) => (rule.filters ?? []).filter((f) => f.type === 'ExtensionRef' && f.extensionRef?.kind === 'HTTPRouteFilter').map((f) => ({ name: f.extensionRef.name, d: named('HTTPRouteFilter', f.extensionRef.name)?.spec?.directResponse }));
const traceIdSet = (d) => [...(d?.header?.set ?? []), ...(d?.header?.add ?? [])].filter((h) => lc(h.name) === 'x-trace-id');

test("D-T43 ① API 호스트 다섯의 남은 경로·맞지 않는 메서드 404는 직접 응답 필터 peaket-api-not-found(about:blank Problem, X-Trace-Id: %TRACE_ID%)이고, queue-files·앱 서버 호스트의 404는 X-Trace-Id가 없다(infra §4.1 '게이트웨이 오류의 Problem')", () => {
  requireDefinitions();
  const cases = [
    ['gw-queue', 'GET', '/v1/zz-no-such'],
    ['gw-fan', 'GET', '/v1/zz-no-such'],
    ['gw-partner', 'GET', '/v1/zz-no-such'],
    ['gw-ops', 'GET', '/v1/zz-no-such'],
    ['gw-scanner', 'GET', '/v1/zz-no-such'],
    ['gw-staff', 'GET', '/v1/zz-no-such'],
    // 맞지 않는 메서드(계약은 POST만)
    ['gw-partner', 'GET', '/v1/partner/productions/p1/events'],
    ['gw-fan', 'PUT', '/v1/events/e1/holds'],
  ];
  for (const [gw, method, path] of cases) {
    const hit = routeFor(gw, API_HOST[gw], method, path);
    const where = `${gw} ${method} ${path}`;
    assert.ok(hit, `${where}: 맞는 라우트가 없다`);
    assert.deepEqual(hit.rule.backendRefs ?? [], [], `${where}(${hit.route.metadata?.name}): 백엔드로 넘긴다`);
    const ds = directOf(hit.rule);
    assert.equal(ds.length, 1, `${where}(${hit.route.metadata?.name}): 직접 응답 필터가 하나가 아니다`);
    assert.equal(ds[0].name, 'peaket-api-not-found', `${where}: 직접 응답 필터 이름`);
    assert.equal(Number(ds[0].d?.statusCode), 404);
    assert.equal(ds[0].d?.contentType, 'application/problem+json');
    assert.deepEqual(JSON.parse(findKey(ds[0].d?.body ?? {}, 'inline')[0] ?? 'null'), { type: 'about:blank', title: 'Not Found', status: 404 }, `${where}: 본문`);
    assert.deepEqual(traceIdSet(ds[0].d).map((h) => h.value), ['%TRACE_ID%'], `${where}: X-Trace-Id 머리`);
  }
  // CDN이 캐시하는 queue-files의 404에는 X-Trace-Id가 없다(캐시된 응답이 다른 사람에게 간다, guidelines §9)
  const files = routeFor('gw-queue', 'queue-files.peaket.example', 'GET', '/zz-no-such');
  assert.ok(files, 'queue-files 남은 경로를 받는 라우트가 없다');
  const fd = directOf(files.rule);
  assert.equal(fd.length, 1, 'queue-files 남은 경로의 직접 응답 필터가 하나가 아니다');
  assert.equal(Number(fd[0].d?.statusCode), 404);
  assert.deepEqual(traceIdSet(fd[0].d), [], 'queue-files 404에 X-Trace-Id가 있다');
  // 앱 서버 호스트(www·partner)와 queue-files의 직접 응답 404(/internal/ 등)에도 X-Trace-Id가 없다
  for (const r of byKind('HTTPRoute').filter((x) => (x.spec?.hostnames ?? []).some((h) => ['www.peaket.example', 'partner.peaket.example', 'queue-files.peaket.example'].includes(h))))
    for (const rule of r.spec?.rules ?? []) for (const { name, d } of directOf(rule)) if (Number(d?.statusCode) === 404) assert.deepEqual(traceIdSet(d), [], `${r.metadata?.name}(${name}): CDN 호스트 404에 X-Trace-Id가 있다`);
});

test('[ASVS v5.0.0-16.5.1] 게이트웨이가 만든 Problem 본문에 detail·instance·경로·서비스 이름·치환 명령이 없고 type·title·status만 있다', () => {
  requireDefinitions();
  const all = overrides(byKind('BackendTrafficPolicy'));
  assert.ok(all.length > 0, 'responseOverride가 하나도 없다');
  for (const { policy, o } of all) {
    const body = inlineBody(o);
    assert.ok(typeof body === 'string', `${policy}: 고정 본문이 없다`);
    const parsed = JSON.parse(body);
    assert.deepEqual(Object.keys(parsed).sort(), ['status', 'title', 'type'], `${policy}: 본문 칸 ${Object.keys(parsed)}`);
    for (const bad of [/detail/i, /instance/i, /\/v1\//, /\/internal/, /-svc\b/, /envoy/i, /upstream/i, /%[A-Z_()]+%/, /traceId/i]) assert.doesNotMatch(body, bad, `${policy}: 본문 ${body}`);
  }
});

// ===================== 전역 레이트 리밋(D-T50 ①~⑤) =====================

test('D-T50 ① gw-fan-api·gw-fan-identity 두 라우트의 전역 한도는 X-User-Id Distinct·60·Minute·shared 한 버킷이고 다른 전역 규칙이 닿지 않는다', () => {
  requireDefinitions();
  const cases = [
    ['GET', '/v1/tickets', 'gw-fan-api'],
    ['GET', '/v1/events/e1/review-eligibility', 'gw-fan-api'],
    ['GET', '/v1/identity/me', 'gw-fan-identity'],
    ['GET', '/v1/identity/sessions', 'gw-fan-identity'],
  ];
  const ids = new Set();
  for (const [method, path, name] of cases) {
    const gs = applyingGlobal('gw-fan', method, path, name);
    assert.equal(gs.length, 1, `${method} ${path}: 닿는 전역 규칙이 하나가 아니다(${gs.length})`);
    const { rule } = gs[0];
    assert.ok(byUser(rule), `${method} ${path}: 판정 키가 X-User-Id Distinct가 아니다 ${JSON.stringify(rule.clientSelectors)}`);
    assert.equal(rule.limit?.requests, 60, `${method} ${path}: 한도 건수`);
    assert.equal(rule.limit?.unit, 'Minute', `${method} ${path}: 단위`);
    assert.equal(rule.shared, true, `${method} ${path}: shared가 아니다(경로마다 버킷)`);
    ids.add(ruleId(gs[0]));
  }
  assert.equal(ids.size, 1, `두 라우트가 한 정책의 한 규칙(한 버킷)을 쓰지 않는다: ${[...ids]}`);
  // 나뉜 생성 라우트(<이름>-2 …)에도 같은 정책이 닿는다
  for (const name of ['gw-fan-api', 'gw-fan-identity']) {
    const rs = routesFrom(name);
    assert.ok(rs.length > 0, `${name} 라우트가 없다`);
    for (const r of rs) assert.ok(globalRules(effective('BackendTrafficPolicy', r)).some((g) => ids.has(ruleId(g))), `${r.metadata?.name}: 60회 버킷 정책이 닿지 않는다`);
  }
});

test('D-T50 ① gw-partner-api의 전역 한도는 X-User-Id Distinct·600·Minute·shared 한 버킷이고 리포트 조회만 30·Minute가 더 닿는다 [ASVS v5.0.0-2.4.1]', () => {
  requireDefinitions();
  const report = applyingGlobal('gw-partner', 'GET', '/v1/partner/events/e1/report', 'gw-partner-api');
  const other = applyingGlobal('gw-partner', 'PATCH', '/v1/partner/events/e1', 'gw-partner-api');
  const team = applyingGlobal('gw-partner', 'POST', '/v1/partner/productions/p1/events', 'gw-partner-api');
  for (const [label, gs] of [['리포트', report], ['회차 고치기', other], ['회차 만들기', team]]) {
    const g600 = gs.filter((g) => g.rule.limit?.requests === 600);
    assert.equal(g600.length, 1, `${label}: 600회 규칙이 하나가 아니다 ${JSON.stringify(gs.map((g) => g.rule.limit))}`);
    assert.equal(g600[0].rule.limit?.unit, 'Minute', `${label}: 600회 단위`);
    assert.ok(byUser(g600[0].rule), `${label}: 600회 판정 키가 X-User-Id Distinct가 아니다`);
    assert.equal(g600[0].rule.shared, true, `${label}: 600회가 shared가 아니다(경로마다 버킷)`);
  }
  assert.equal(new Set([report, other, team].map((gs) => ruleId(gs.find((g) => g.rule.limit?.requests === 600)))).size, 1, '파트너 경로들이 한 600회 버킷을 쓰지 않는다');
  const g30 = report.filter((g) => g.rule.limit?.requests === 30);
  assert.equal(g30.length, 1, `리포트 조회에 30회 규칙이 없다 ${JSON.stringify(report.map((g) => g.rule.limit))}`);
  assert.equal(g30[0].rule.limit?.unit, 'Minute', '리포트 30회 단위');
  assert.ok(byUser(g30[0].rule), '리포트 30회 판정 키가 X-User-Id Distinct가 아니다');
  assert.equal(report.length, 2, `리포트 조회에 닿는 전역 규칙은 600·30 둘이다(${report.length})`);
  for (const [label, gs] of [['회차 고치기', other], ['회차 만들기', team]]) assert.equal(gs.length, 1, `${label}: 리포트 30회가 다른 경로에도 닿는다`);
});

test('D-T50 ⑤ gw-queue·gw-fan-buy·gw-fan-search·gw-ops·gw-partner-webhooks 라우트에는 전역 한도가 붙지 않는다(라우트 각각, 그 밖의 라우트도)', () => {
  requireDefinitions();
  for (const name of ['gw-fan-buy', 'gw-fan-search', WEBHOOK_ROUTE]) assert.ok(routesFrom(name).length > 0, `${name} 라우트가 없다`);
  for (const gw of ['gw-queue', 'gw-ops']) {
    assert.ok(routesOf(gw).length > 0, `${gw}: 라우트가 없다`);
    assert.deepEqual(globalRules(gatewayPolicies('BackendTrafficPolicy', gw)), [], `${gw}: 게이트웨이에 전역 한도를 걸었다`);
  }
  let checked = 0;
  for (const r of routes()) {
    if (globalTarget(r)) continue;
    for (const { rule, policies } of effectiveRules('BackendTrafficPolicy', r)) {
      const gs = globalRules(policies);
      assert.deepEqual(gs, [], `${ruleWhere(r, rule)}(원천 ${sourceName(r)}, 이름표 ${r.metadata?.labels?.[AUTH_LABEL]}): 전역 한도가 닿는다`);
    }
    checked++;
  }
  assert.ok(checked > 0, '본 라우트가 없다');
});

test('RV-04 D-T50 ⑤ gw-fan에서 이름표가 token·optional인 라우트마다 계정당 60회/분 정책의 대상이고, token-buy·public 라우트는 대상이 아니다(생성 라우트의 이름표로 고름)', () => {
  requireDefinitions();
  const fan = routesOf('gw-fan').filter((r) => r.metadata?.labels?.[AUTH_LABEL]);
  const want = fan.filter((r) => ['token', 'optional'].includes(r.metadata.labels[AUTH_LABEL]));
  const not = fan.filter((r) => ['token-buy', 'public'].includes(r.metadata.labels[AUTH_LABEL]));
  for (const label of ['token', 'optional']) assert.ok(want.some((r) => r.metadata.labels[AUTH_LABEL] === label), `gw-fan에 이름표 ${label}인 라우트가 없다`);
  for (const label of ['token-buy', 'public']) assert.ok(not.some((r) => r.metadata.labels[AUTH_LABEL] === label), `gw-fan에 이름표 ${label}인 라우트가 없다`);
  const ids = new Set();
  for (const r of want) {
    const sixty = globalRules(effective('BackendTrafficPolicy', r)).filter((g) => g.rule.limit?.requests === 60 && g.rule.limit?.unit === 'Minute' && g.rule.shared === true && byUser(g.rule));
    assert.equal(sixty.length, 1, `${r.metadata?.name}(${r.metadata.labels[AUTH_LABEL]}): 계정당 60회/분 shared 규칙이 하나가 아니다(${sixty.length})`);
    ids.add(ruleId(sixty[0]));
  }
  assert.equal(ids.size, 1, `token·optional 라우트가 한 버킷을 쓰지 않는다: ${[...ids]}`);
  for (const r of not) assert.deepEqual(globalRules(effective('BackendTrafficPolicy', r)), [], `${r.metadata?.name}(${r.metadata.labels[AUTH_LABEL]}): 전역 한도가 닿는다`);
  // 후기 읽기(optional, GET /v1/reviews/{reviewId})도 그 버킷에 센다
  const review = applyingGlobal('gw-fan', 'GET', '/v1/reviews/r1', 'gw-fan-optional');
  assert.ok(review.some((g) => ids.has(ruleId(g))), 'GET /v1/reviews/{reviewId}에 계정당 60회/분이 닿지 않는다');
});

test('D-T50 ⑧ 스캐너는 토큰의 기기 키 지문마다 분당 600회를 한 버킷으로 세고, 토큰 없이 받는 경로는 출발지마다 초당 100건으로 막는다 [ASVS v5.0.0-2.4.1]', () => {
  requireDefinitions();
  for (const [method, path] of [['GET', '/v1/scanner/events/e1/changes'], ['POST', '/v1/scanner/booth-authorizations']]) {
    const rules = applyingGlobal('gw-scanner', method, path, 'gw-scanner-api');
    assert.deepEqual(rules.map((g) => g.rule), [
      { clientSelectors: [{ headers: [{ name: 'X-User-Jkt', type: 'Distinct' }] }], limit: { requests: 600, unit: 'Minute' }, shared: true },
    ], `${method} ${path}`);
  }
  for (const [method, path, name] of [
    ['POST', '/v1/scanner/device-enrollments', 'gw-scanner-public'],
    ['POST', '/v1/scanner/token', 'gw-scanner-public'],
    ['POST', '/v1/scanner/scans', 'gw-scanner-optional'],
  ]) {
    const { route } = routeOf('gw-scanner', method, path, name);
    const rules = localRules(effective('BackendTrafficPolicy', route)).map((g) => g.rule);
    assert.deepEqual(rules.map((r) => r.clientSelectors[0].sourceCIDR), [{ type: 'Distinct', value: '0.0.0.0/0' }, { type: 'Distinct', value: '::/0' }], path);
    for (const r of rules) assert.deepEqual(r.limit, { requests: 100, unit: 'Second' }, path);
  }
  // 지문 머리는 게이트웨이가 확인한 토큰에서만 온다. 밖에서 온 같은 머리는 들어올 때 지운다
  const early = gatewayPolicies('ClientTrafficPolicy', 'gw-scanner')[0].spec.headers.earlyRequestHeaders;
  assert.ok(early.removeOnMatch.some((m) => m.type === 'Prefix' && 'x-user-jkt'.startsWith(m.value)), '밖에서 온 x-user-jkt를 지우지 않는다');
});

test('D-T50 ⑤ 스캐너 밖의 전역 한도 규칙은 모두 X-User-Id Distinct로 골라 토큰 없는 요청(머리 없음)은 세지 않는다', () => {
  requireDefinitions();
  const scanner = new Set(routesOf('gw-scanner').flatMap((r) => effective('BackendTrafficPolicy', r)));
  const all = globalRules(byKind('BackendTrafficPolicy').filter((p) => !scanner.has(p)));
  assert.ok(all.length > 0, '전역 한도 규칙이 하나도 없다');
  for (const g of all) {
    assert.ok(byUser(g.rule), `${ruleId(g)}: X-User-Id Distinct 고르개가 없다 ${JSON.stringify(g.rule.clientSelectors)}`);
    // 계정을 모아 세는 고르개(머리 없음 뒤집기, Exact 값 하나로 모두 묶기)를 두지 않는다
    for (const s of selectors(g.rule)) for (const h of s.headers ?? []) if (lc(h.name) === USER_HEADER) assert.ok(h.type === 'Distinct' && !h.invert, `${ruleId(g)}: ${JSON.stringify(h)}`);
  }
});

test('D-T50 ③ failClosed가 켜져 있지 않고 판정 시간 상한을 기본 20ms에서 바꾸지 않는다(열림)', () => {
  requireDefinitions();
  assert.ok(globalRules(byKind('BackendTrafficPolicy')).length > 0, '전역 한도 규칙이 하나도 없다(열림을 볼 것이 없다)');
  const cfg = controller();
  for (const o of [...OBJECTS, cfg]) for (const v of findKey(o.spec ?? o, 'failClosed')) assert.notEqual(v, true, `${o.metadata?.name ?? 'EnvoyGateway'}: failClosed가 켜져 있다`);
  for (const v of findKey(cfg.rateLimit ?? {}, 'timeout')) assert.equal(String(v), '20ms', `컨트롤러 rateLimit.timeout: ${v}`);
});

/** 컨트롤러 설정의 레이트 리밋 Redis 접속 판정: 문제 목록(비면 TLS로 붙는다) */
function redisTlsProblems(cfg) {
  const out = [];
  if (cfg?.kind !== 'EnvoyGateway') out.push(`kind가 EnvoyGateway가 아니다: ${cfg?.kind}`);
  const backend = cfg?.rateLimit?.backend;
  if (backend?.type !== 'Redis') out.push(`rateLimit.backend.type이 Redis가 아니다: ${backend?.type}`);
  const redis = backend?.redis;
  if (!redis || typeof redis.url !== 'string' || redis.url === '') out.push('rateLimit.backend.redis.url이 없다');
  else if (/^redis:\/\//i.test(redis.url)) out.push(`평문 주소(redis://): ${redis.url}`);
  const tls = redis?.tls;
  if (!tls || typeof tls !== 'object' || !(tls.certificateRef?.name || Object.keys(tls).length)) out.push('rateLimit.backend.redis.tls가 없다(평문 접속)');
  return out;
}

test('D-T50 ④ 컨트롤러 설정의 Redis 접속에 TLS가 없으면 정적 시험이 실패한다(TLS를 뺀 사본은 거부, 저장소 설정은 TLS)', () => {
  const cfg = controller();
  assert.deepEqual(redisTlsProblems(cfg), [], '저장소 컨트롤러 설정');
  const noTls = structuredClone(cfg);
  delete noTls.rateLimit.backend.redis.tls;
  assert.ok(redisTlsProblems(noTls).length > 0, 'TLS를 뺀 설정을 받아들였다');
  const plain = structuredClone(noTls);
  plain.rateLimit.backend.redis.url = 'redis://peaket-ratelimit-redis.envoy-gateway-system.svc.cluster.local:6379';
  assert.ok(redisTlsProblems(plain).length > 0, '평문 주소를 받아들였다');
  const emptyTls = structuredClone(cfg);
  emptyTls.rateLimit.backend.redis.tls = {};
  assert.ok(redisTlsProblems(emptyTls).length > 0, '빈 tls를 받아들였다');
  const noBackend = structuredClone(cfg);
  delete noBackend.rateLimit;
  assert.ok(redisTlsProblems(noBackend).length > 0, '레이트 리밋 백엔드가 없는 설정을 받아들였다');
});

test("HOT-410 infra §4.1 '전역 레이트 리밋 걸기' 컨트롤러 설정은 EnvoyGateway 하나이고 Lua를 켜며 GatewayClass의 컨트롤러 이름과 같고 레이트 리밋 서비스는 복제 2·키 접두사 rl:이다", () => {
  requireDefinitions();
  const cfg = controller();
  assert.equal(cfg.kind, 'EnvoyGateway');
  assert.equal(cfg.extensionApis?.enableLua, true, 'Lua 확장을 켜지 않았다(원본 확인·typ 검사 Lua가 서지 않는다)');
  const classes = byKind('GatewayClass');
  assert.ok(classes.length > 0, 'GatewayClass가 없다');
  for (const c of classes) assert.equal(cfg.gateway?.controllerName, c.spec?.controllerName, `${c.metadata?.name}: 컨트롤러 이름`);
  const deployment = cfg.provider?.kubernetes?.rateLimitDeployment;
  assert.ok(deployment, '레이트 리밋 서비스 배치(provider.kubernetes.rateLimitDeployment)가 없다');
  assert.ok(findKey(deployment, 'replicas').includes(2), `레이트 리밋 서비스 복제가 2가 아니다: ${JSON.stringify(findKey(deployment, 'replicas'))}`);
  const strings = [];
  (function walk(v) {
    if (typeof v === 'string') strings.push(v);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  })(cfg);
  assert.ok(strings.includes('rl:'), '카운터 키 접두사 rl:을 주지 않는다(docs/data.md §3)');
});

// ===================== 웹훅 경로(D-T50 ⑥) =====================

test("HOT-410 infra §4.1 '웹훅 경로' 결제 웹훅 두 경로는 payment-svc, 알림 제공자 웹훅 두 경로는 core-svc 앱 포트(8080)로 gw-partner partner-api의 gw-partner-webhooks에서 가고 POST 맞춤이며, 토큰 확인은 /v1/partner/… 라우트에 그대로다", () => {
  requireDefinitions();
  for (const { backend, paths } of WEBHOOK_GROUPS)
    for (const path of paths) {
      const hit = routeOf('gw-partner', 'POST', path, WEBHOOK_ROUTE);
      assert.ok(['Exact', 'RegularExpression'].includes(hit.match.path?.type), `${path}: 맞춤 꼴 ${JSON.stringify(hit.match.path)}`);
      assert.equal(hit.match.method, 'POST', `${path}: 메서드`);
      assert.deepEqual((hit.rule.backendRefs ?? []).map((b) => [b.name, b.port]), [[backend, 8080]], `${path}: 백엔드`);
      assert.deepEqual(hit.route.spec?.hostnames, ['partner-api.peaket.example'], `${path}: 호스트`);
      // 계약 밖 메서드(GET·PUT·DELETE 각각)는 서비스에 닿지 않고 게이트웨이 404로 끝난다(infra §4.1 '메서드가 맞지 않는 요청', '호스트와 내부 경로'의
      // <게이트웨이>-not-found, BAT-060 시험 이의 1 판단): 맞는 규칙이 없거나, 맞은 규칙에 백엔드가 없고 그 필터가 404 Problem 직접 응답이다
      for (const method of ['GET', 'PUT', 'DELETE']) {
        const other = routeFor('gw-partner', 'partner-api.peaket.example', method, path);
        if (!other) continue;
        const where = `${method} ${path}(${other.route.metadata?.name})`;
        assert.deepEqual(other.rule.backendRefs ?? [], [], `${where}: 계약 밖 메서드가 백엔드로 간다`);
        const direct = (other.rule.filters ?? []).filter((f) => f.type === 'ExtensionRef' && f.extensionRef?.kind === 'HTTPRouteFilter').map((f) => named('HTTPRouteFilter', f.extensionRef.name)?.spec?.directResponse);
        assert.equal(direct.length, 1, `${where}: 직접 응답 필터가 하나가 아니다(${direct.length})`);
        assert.equal(Number(direct[0]?.statusCode), 404, `${where}: 직접 응답 상태`);
        assert.equal(direct[0]?.contentType, 'application/problem+json', `${where}: 직접 응답 형식`);
        assert.deepEqual(JSON.parse(findKey(direct[0]?.body ?? {}, 'inline')[0] ?? 'null'), { type: 'about:blank', title: 'Not Found', status: 404 }, `${where}: 직접 응답 본문`);
      }
    }
  // 웹훅 라우트는 웹훅 경로 넷만 받고, 규칙마다 그 백엔드 무리의 경로만 맞춘다(결제 웹훅이 core-svc로, 알림 웹훅이 payment-svc로 새지 않게)
  const outside = [
    '/v1/webhooks/other', '/v1/webhooks/toss/x', '/v1/webhooksx/toss', '/v1/webhooks/', '/v1/partner/webhooks/toss',
    '/v1/notify-webhooks/other', '/v1/notify-webhooks/ses/x', '/v1/notify-webhooksx/ses', '/v1/notify-webhooks/', '/v1/partner/notify-webhooks/ses',
  ];
  for (const r of routesFrom(WEBHOOK_ROUTE))
    for (const rule of r.spec?.rules ?? []) {
      const backends = (rule.backendRefs ?? []).map((b) => b.name);
      for (const m of rule.matches ?? [{}]) {
        const hits = WEBHOOK_PATHS.filter((w) => pathScore({ ...m, method: undefined }, 'POST', w) >= 0);
        assert.ok(hits.length > 0, `${r.metadata?.name}: 웹훅 경로를 맞추지 않는 맞춤 ${JSON.stringify(m.path)}`);
        for (const w of hits) assert.deepEqual(backends, [WEBHOOK_GROUPS.find((g) => g.paths.includes(w)).backend], `${r.metadata?.name}: ${w}를 맞추는 규칙의 백엔드 ${JSON.stringify(m.path)}`);
        for (const bad of outside) assert.ok(pathScore({ ...m, method: undefined }, 'POST', bad) < 0, `${r.metadata?.name}: 웹훅 밖 경로 ${bad}를 맞춘다 ${JSON.stringify(m.path)}`);
      }
    }
  // 파트너 API의 토큰 확인은 그대로다(웹훅 앞부분까지 넓히거나 /v1/partner/…를 열지 않는다)
  const partner = routeOf('gw-partner', 'POST', '/v1/partner/productions/p1/events', 'gw-partner-api');
  const sp = effective('SecurityPolicy', partner.route);
  assert.ok(sp.some((p) => (p.spec?.jwt?.providers ?? []).length > 0), 'gw-partner-api에 토큰 확인이 없다');
});

// ===================== IP별 로컬 한도의 버킷 하나(RV-14, '판단: 구현 kind 확인 둘째' 1) =====================

const MATCH_LABEL = 'peaket.io/match';
/** 원천 라우트들에서 그 메서드의 맞춤 조건 전부 */
const matchesFrom = (name, method) => routesFrom(name).flatMap((r) => (r.spec?.rules ?? []).flatMap((rule) => (rule.matches ?? []).filter((m) => m.method === method)));

test('RV-14 SR-T13 ② gw-fan-search 생성 규칙은 GET 맞춤 하나가 /v1/search·/v1/search/suggestions를 함께 맞춘다(버킷 하나)', () => {
  requireDefinitions();
  const gets = matchesFrom('gw-fan-search', 'GET');
  assert.equal(gets.length, 1, `gw-fan-search의 GET 맞춤이 하나가 아니다(${gets.length}): ${JSON.stringify(gets.map((m) => m.path))}`);
  assert.equal(gets[0].path?.type, 'RegularExpression', '묶은 맞춤은 정규식이다');
  for (const p of ['/v1/search', '/v1/search/suggestions']) assert.ok(pathScore(gets[0], 'GET', p) >= 0, `${p}를 맞추지 않는다`);
  for (const p of ['/v1/searchx', '/v1/search/a/b', '/v1/search/', '/v1/search/suggestionsx']) assert.ok(pathScore(gets[0], 'GET', p) < 0, `${p}를 맞춘다`);
});

/** 원천 라우트들에서 백엔드가 그 서비스인 규칙의, 그 메서드 맞춤 조건 전부 */
const matchesTo = (name, backend, method) =>
  routesFrom(name).flatMap((r) => (r.spec?.rules ?? []).filter((rule) => (rule.backendRefs ?? []).some((b) => b.name === backend)).flatMap((rule) => (rule.matches ?? []).filter((m) => m.method === method)));

test('RV-14 D-T50 ⑥ gw-partner-webhooks 생성 규칙은 무리(결제 두 경로·SES SNS·Solapi)마다 POST 맞춤 하나다(결제 두 경로는 버킷 하나)', () => {
  requireDefinitions();
  // 본문 상한이 다른 무리(결제 64KB·SNS 256KiB·Solapi 32KiB, infra §4.1 '웹훅 경로', notify §4.9.3, 소유자 결정 2026-12-03)는 규칙이 갈려 맞춤도 무리 수만큼이다.
  // 무리마다는 하나여야 결제 두 경로를 한 버킷으로 센다
  const posts = matchesFrom(WEBHOOK_ROUTE, 'POST');
  assert.equal(posts.length, WEBHOOK_GROUPS.length, `${WEBHOOK_ROUTE}의 POST 맞춤이 무리 수(${WEBHOOK_GROUPS.length})가 아니다(${posts.length}): ${JSON.stringify(posts.map((m) => m.path))}`);
  for (const g of WEBHOOK_GROUPS) {
    const mine = posts.filter((m) => g.paths.some((p) => pathScore(m, 'POST', p) >= 0));
    assert.equal(mine.length, 1, `${WEBHOOK_ROUTE}의 ${g.name} POST 맞춤이 하나가 아니다(${mine.length}): ${JSON.stringify(mine.map((m) => m.path))}`);
    assert.deepEqual(matchesTo(WEBHOOK_ROUTE, g.backend, 'POST').filter((m) => m === mine[0]).length, 1, `${g.name}: 맞춤의 백엔드가 ${g.backend}가 아니다`);
    for (const p of g.paths) assert.ok(pathScore(mine[0], 'POST', p) >= 0, `${g.name}: ${p}를 맞추지 않는다`);
    for (const p of g.outside) assert.ok(pathScore(mine[0], 'POST', p) < 0, `${g.name}: ${p}를 맞춘다`);
    for (const p of WEBHOOK_PATHS.filter((w) => !g.paths.includes(w))) assert.ok(pathScore(mine[0], 'POST', p) < 0, `${g.name}: 다른 무리 경로 ${p}를 맞춘다`);
  }
});

test("RV-14 infra §4.1 '경로별 메서드 생성기' IP별 로컬 한도(sourceCIDR Distinct)가 걸린 라우트마다 이름표 peaket.io/match: merged가 있다(라우트 각각, 겹친 가드)", () => {
  requireDefinitions();
  const limited = byKind('HTTPRoute').filter((r) => effectiveRules('BackendTrafficPolicy', r).some(({ policies }) => localRules(policies).some((g) => selectors(g.rule).some((s) => s.sourceCIDR?.type === 'Distinct'))));
  const names = new Set(limited.map(sourceName));
  for (const want of ['gw-fan-search', WEBHOOK_ROUTE]) assert.ok(names.has(want), `IP별 로컬 한도 라우트에 ${want}가 없다(${[...names]})`);
  for (const r of limited) assert.equal(r.metadata?.labels?.[MATCH_LABEL], 'merged', `${r.metadata?.name}: IP별 로컬 한도가 걸렸는데 ${MATCH_LABEL}: merged가 없다(경로마다 버킷이 따로 생긴다)`);
});

test('RV-03 웹훅 네 경로(결제·알림 제공자)의 GET·PUT·PATCH·DELETE·OPTIONS는 맞는 규칙이 없거나 404 Problem 직접 응답 규칙에만 맞는다(메서드 다섯 각각)', () => {
  requireDefinitions();
  for (const path of WEBHOOK_PATHS) {
    for (const method of ['GET', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
      const hit = routeFor('gw-partner', 'partner-api.peaket.example', method, path);
      if (!hit) continue;
      const where = `${method} ${path}(${hit.route.metadata?.name})`;
      assert.deepEqual(hit.rule.backendRefs ?? [], [], `${where}: 서비스로 넘긴다(외부 수신 경로에는 계약 메서드 밖을 받지 않는다)`);
      const direct = (hit.rule.filters ?? []).filter((f) => f.type === 'ExtensionRef' && f.extensionRef?.kind === 'HTTPRouteFilter').map((f) => named('HTTPRouteFilter', f.extensionRef.name)?.spec?.directResponse);
      assert.equal(direct.length, 1, `${where}: 직접 응답 필터가 하나가 아니다`);
      assert.equal(Number(direct[0]?.statusCode), 404, `${where}: 직접 응답 상태`);
      assert.equal(direct[0]?.contentType, 'application/problem+json', `${where}: 직접 응답 형식`);
      assert.deepEqual(JSON.parse(findKey(direct[0]?.body ?? {}, 'inline')[0] ?? 'null'), { type: 'about:blank', title: 'Not Found', status: 404 }, `${where}: 직접 응답 본문`);
    }
  }
});

test('D-T50 ⑥ 웹훅 라우트의 규칙마다 로컬 한도는 sourceCIDR Distinct IPv4·IPv6 두 규칙이고 둘 다 100·Second, 전역 한도·토큰 확인·출처 확인·CORS가 없다(규칙 각각)', () => {
  requireDefinitions();
  const rs = routesFrom(WEBHOOK_ROUTE);
  assert.ok(rs.length > 0, `${WEBHOOK_ROUTE} 라우트가 없다`);
  let checked = 0;
  for (const r of rs)
    for (const rule of r.spec?.rules ?? []) {
      const where = ruleWhere(r, rule);
      const btp = effective('BackendTrafficPolicy', r, rule);
      const local = localRules(btp);
      const perIp = local.filter((g) => selectors(g.rule).some((s) => s.sourceCIDR?.type === 'Distinct'));
      assert.equal(perIp.length, 2, `${where}: IP마다 세는 규칙은 IPv4·IPv6 둘이다(${perIp.length})`);
      assert.equal(local.length, 2, `${where}: IP 한도 밖의 로컬 규칙이 있다`);
      assert.deepEqual(perIp.map((g) => selectors(g.rule).find((s) => s.sourceCIDR?.type === 'Distinct').sourceCIDR.value).sort(), ['0.0.0.0/0', '::/0'], `${where}: 덮는 주소`);
      for (const g of perIp) {
        assert.equal(g.rule.limit?.requests, 100, `${where} ${ruleId(g)}: 초당 건수`);
        assert.equal(g.rule.limit?.unit, 'Second', `${where} ${ruleId(g)}: 단위`);
      }
      assert.deepEqual(globalRules(btp), [], `${where}: 전역 한도가 닿는다`);
      for (const p of effective('SecurityPolicy', r, rule)) {
        assert.equal(p.spec?.jwt, undefined, `${where}(${p.metadata?.name}): 토큰 확인이 있다`);
        assert.equal(p.spec?.csrf, undefined, `${where}(${p.metadata?.name}): 출처 확인이 있다`);
        assert.equal(p.spec?.cors, undefined, `${where}(${p.metadata?.name}): CORS가 있다`);
        assert.deepEqual(findKey(p.spec?.authorization ?? {}, 'jwt'), [], `${where}(${p.metadata?.name}): 토큰 주체를 요구하는 인가`);
      }
      checked++;
    }
  assert.ok(checked >= WEBHOOK_GROUPS.length, `본 규칙이 무리 수(${WEBHOOK_GROUPS.length})보다 적다(${checked})`);
});

/** 쿠버네티스 수량(65536·64Ki·64k)을 바이트로 */
function bytes(q) {
  if (typeof q === 'number') return q;
  const m = /^(\d+)(Ki|Mi|Gi|k|M|G)?$/.exec(String(q).trim());
  assert.ok(m, `수량 꼴을 읽지 못했다: ${q}`);
  const unit = { Ki: 1024, Mi: 1024 ** 2, Gi: 1024 ** 3, k: 1000, M: 1000 ** 2, G: 1000 ** 3 }[m[2]] ?? 1;
  return Number(m[1]) * unit;
}

/** 규칙에 닿는 requestBuffer가 하나이고 본문 전체를 받아 상한을 지키는지 보고 그 상한(바이트)을 돌려준다 */
function bodyLimitOf(route, rule) {
  const where = ruleWhere(route, rule);
  const buffers = effective('BackendTrafficPolicy', route, rule)
    .map((p) => p.spec?.requestBuffer)
    .filter(Boolean);
  assert.equal(buffers.length, 1, `${where}: requestBuffer가 하나가 아니다(${buffers.length})`);
  // LimitOnly는 흘려보내는 본문을 막지 못한다(CRD 설명). 기본(BufferAndLimit)이어야 상한이 된다
  assert.ok(buffers[0].mode === undefined || buffers[0].mode === 'BufferAndLimit', `${where}: requestBuffer.mode ${buffers[0].mode}`);
  return bytes(buffers[0].limit);
}

test("HOT-410 D-T50 ⑥ infra §4.1 '웹훅 경로' notify §4.9.3 웹훅 규칙마다 게이트웨이 본문 상한이 정본 값이다(결제 65,536·SES SNS 262,144·Solapi 32,768바이트, 경로 넷 각각)이고 본문 전체를 받아 상한을 지킨다", () => {
  requireDefinitions();
  for (const g of WEBHOOK_GROUPS)
    for (const path of g.paths) {
      const hit = routeOf('gw-partner', 'POST', path, WEBHOOK_ROUTE);
      const limit = bodyLimitOf(hit.route, hit.rule);
      assert.equal(limit, g.bodyBytes, `${path}(${g.name}, ${ruleWhere(hit.route, hit.rule)}): 본문 상한`);
      assert.notEqual(limit, g.bodyBytes - 1);
    }
  // 웹훅 라우트의 어느 규칙도 requestBuffer 없이 남지 않는다(새 규칙이 플랫폼 기본 상한으로 새지 않게)
  for (const r of routesFrom(WEBHOOK_ROUTE)) for (const rule of r.spec?.rules ?? []) bodyLimitOf(r, rule);
});

test('HOT-410 저장소 openapi의 웹훅 네 경로(결제·알림 제공자)는 POST만 있고 인증 없는(security: []) 작업이다(게이트웨이가 토큰을 묻지 않는 근거)', () => {
  const openapi = parse(readFileSync(join(REPO, 'docs', 'api', 'openapi.yaml'), 'utf8'));
  for (const p of WEBHOOK_PATHS) {
    const item = openapi.paths?.[p];
    assert.ok(item, `openapi에 ${p}가 없다`);
    assert.deepEqual(Object.keys(item).filter((k) => ['get', 'put', 'post', 'delete', 'patch', 'options', 'head'].includes(k)), ['post'], `${p}: 메서드`);
    assert.deepEqual(item.post.security, [], `${p}: security`);
  }
});

test('HOT-410 N-T29 저장소 openapi의 알림 제공자 웹훅 413 설명이 그 무리의 본문 상한(SES SNS 256KiB·Solapi 32KiB)을 적는다(소유자 결정 2026-12-03)', () => {
  const openapi = parse(readFileSync(join(REPO, 'docs', 'api', 'openapi.yaml'), 'utf8'));
  for (const g of WEBHOOK_GROUPS.filter((x) => x.backend === 'core-svc'))
    for (const p of g.paths) {
      const desc = String(openapi.paths?.[p]?.post?.responses?.['413']?.description ?? '');
      const kib = [...desc.matchAll(/(\d+)KiB/g)].map((m) => Number(m[1]) * 1024);
      assert.deepEqual(kib, [g.bodyBytes], `${p}(${g.name}): 413 설명 ${JSON.stringify(desc)}`);
    }
});
