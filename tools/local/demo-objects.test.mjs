// BAT-087 데모 오버레이가 실제 백엔드를 보는지(DS-03), 출처·호스트·포트·SAN(DS-04),
// 생성 객체에 비밀·개인정보가 없는지(DS-12), 서버 액션 키가 Secret으로만 가는지(W12S-03, docs/review/plans/W12-ci-sec.md §3)를 순수 함수로 본다.
// 정본: docs/review/plans/BAT-087.md §5 '이미지·워크로드'·'호스트·포트', §6 DS-03·04·12, §9 M2·M3·M4·M12.
// 실행(저장소 뿌리): node --test "tools/local/*.test.mjs"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';
import { gatewayCertArgs, listenerCertificates, readGatewayObjects } from './gateway-objects.mjs';
import * as demoObjects from './demo-objects.mjs';
import {
  DEMO_CLUSTER,
  DEMO_GATEWAY_BASE_PORT,
  DEMO_GATEWAY_PORTS,
  DEMO_HOSTS,
  DEMO_IMAGES as DEMO_WORKLOAD_IMAGES,
  DEMO_NAMESPACES,
  DEMO_OVERLAY_DIR,
  DEMO_WORKLOADS,
  demoAppObjects,
  demoDatabaseUrls,
  demoExpectedWorkloads,
  demoGatewayBasePort,
  demoGatewayObjects,
  demoGatewayPorts,
  demoHosts,
  demoNamespaces,
  demoNotifyEnv,
  demoOrigins,
  demoPortEnvOverrides,
  demoPostgresObjects,
  demoSecrets,
  demoTopics,
  demoValkeyObjects,
} from './demo-objects.mjs';
import { V1_KAFKA_TOPICS, V1_PRELOAD_IMAGES, kafkaTopicArgs } from './v1-objects.mjs';
import { renderCsp } from '../../packages/config/headers/security-headers.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const GATEWAY_DIR = join(REPO, 'deploy', 'gateways');
/** backendRef로 설 수 있는 워크로드 이름(계획 §6 DS-03). realtime-gw는 gw-fan 좌석 델타 WebSocket 라우트의 백엔드다(ADR-0429 결정 1, F-09-9 시험 이의 TO-01) */
const ALLOWED_BACKENDS = new Set(['identity-svc', 'core-svc', 'ticket-svc', 'purchase-svc', 'payment-svc', 'queue-svc', 'ops-svc', 'realtime-gw', 'web', 'partner', 'console-host', 'scanner', 'queue-room', 'mock-oidc', 'mock-idv', 'demo-image-origin']);
/** 게이트웨이 다섯 + console·scanner 앱 호스트(포트는 게이트웨이별) */
const HOST_KEYS = ['www', 'api', 'queue', 'queue-files', 'partner', 'partner-api', 'ops-api', 'console', 'scanner-api', 'scanner'];
/** 대기실 정규식 셋(계획 §5 B5·DS-04) */
const QUEUE_ROOM_PATHS = ['^/queue/[^/]+/?$', '^/(en|ja|zh)/queue/[^/]+/?$', '^/events/[^/]+/?$', '^/(en|ja|zh)/events/[^/]+/?$', '^/shop/[^/]+/queue$'];

const objects = () => demoGatewayObjects(readGatewayObjects(GATEWAY_DIR));
const stringify = (o) => JSON.stringify(o);
const walk = (value, visit) => {
  if (Array.isArray(value)) {
    for (const v of value) walk(v, visit);
  } else if (value && typeof value === 'object') {
    visit(value);
    for (const v of Object.values(value)) walk(v, visit);
  }
  return value;
};
const originStrings = (value) => {
  const out = [];
  walk(value, (o) => {
    for (const key of ['allowOrigins', 'additionalOrigins']) if (Array.isArray(o[key])) out.push(...o[key]);
  });
  return out;
};
const routesByName = (defs, name) => defs.find((o) => o.kind === 'HTTPRoute' && o.metadata?.name === name);
const backendRefs = (defs) => defs.filter((o) => o.kind === 'HTTPRoute').flatMap((o) => (o.spec?.rules ?? []).flatMap((r) => r.backendRefs ?? []));

/** demoSecrets가 요구하는 시험용 키(값은 가짜다) */
function demoSecretKeys() {
  return {
    dbPassword: 'abcdefghijklmnop',
    idvSecret: 'idv-secret',
    pgSim: { secretKey: 'sim_sk_x', clientKey: 'sim_ck_x' },
    tokenKeys: { fan: { privateJwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y', d: 'd', kid: 'fan' } } },
    pepperKey: 'pepper',
    totpKey: 'totp',
    internalToken: 'internal',
    serverActionsKey: Buffer.alloc(32, 6).toString('base64'),
    webAuthSecret: Buffer.alloc(32, 7).toString('base64'),
    invRefDeviceKey: Buffer.alloc(32, 8).toString('base64'),
    invRefContactKey: Buffer.alloc(32, 9).toString('base64'),
    admission: { privateJwk: { kty: 'EC', d: 'd' }, jwks: { keys: [] } },
    ecdh: { privateJwk: { kty: 'EC', d: 'd' }, publicJwk: { kty: 'EC', x: 'x', y: 'y' } },
  };
}

const demoSecretsOf = () => demoSecrets({ keys: demoSecretKeys(), bootstrap: { version: 1, accounts: [], promoters: [] } });
const secretNamed = (name) => demoSecretsOf().find((s) => s.metadata.name === name);

test('DS-03 게이트웨이 객체는 실제 서비스 backendRef만 쓰고 gateway-echo·localGatewayObjects 흔적이 없다', () => {
  const defs = objects();
  const refs = backendRefs(defs);
  assert.ok(refs.length > 0, 'HTTPRoute backendRef가 하나도 없다');
  for (const ref of refs) {
    assert.ok(ALLOWED_BACKENDS.has(ref.name), `backendRef ${ref.name}이 실제 워크로드가 아니다`);
    assert.notEqual(ref.name, 'gateway-echo', '대역 백엔드 gateway-echo를 가리킨다');
    assert.notEqual(ref.name, 'peaket-echo', '대역 백엔드 peaket-echo를 가리킨다');
  }
  // 계획 B7의 실제 백엔드가 모두 어딘가에 선다
  const names = new Set(refs.map((r) => r.name));
  for (const name of ['identity-svc', 'core-svc', 'ticket-svc', 'purchase-svc', 'payment-svc', 'queue-svc', 'ops-svc']) {
    assert.ok(names.has(name), `${name} backendRef가 없다`);
  }
  // bundle이 덮는 네 서비스는 purchase 네임스페이스의 bundle 파드 하나를 본다(감독 결정 2).
  // admission-ctrl은 게이트웨이가 직접 부르지 않는다(내부 gRPC) — backendRef 목록에 없어도 된다.
  for (const name of ['queue-svc', 'purchase-svc', 'payment-svc']) {
    const hits = refs.filter((r) => r.name === name);
    assert.ok(hits.length > 0, `${name} backendRef가 없다`);
    for (const ref of hits) assert.equal(ref.namespace, 'purchase', `${name} backendRef 네임스페이스`);
  }
  // 좌석 델타 WebSocket은 데모의 realtime-gw 파드(purchase 네임스페이스, docs/devops.md §5.2)로 간다(F-09-9 시험 이의 TO-01)
  const realtime = refs.filter((r) => r.name === 'realtime-gw');
  assert.ok(realtime.length > 0, 'realtime-gw backendRef가 없다');
  for (const ref of realtime) assert.equal(ref.namespace, 'purchase', 'realtime-gw backendRef 네임스페이스');
  assert.doesNotMatch(stringify(defs), /gateway-echo/, '객체 어딘가에 gateway-echo가 남아 있다');
});

test('DS-03 ReferenceGrant가 데모 네임스페이스 여섯에 남아 있다', () => {
  const defs = objects();
  const namespaces = new Set(defs.filter((o) => o.kind === 'ReferenceGrant').map((o) => o.metadata?.namespace));
  for (const ns of DEMO_NAMESPACES) assert.ok(namespaces.has(ns), `${ns} 네임스페이스 ReferenceGrant가 없다(라우트가 Programmed되지 않는다)`);
  assert.equal(DEMO_NAMESPACES.length, 6, `데모 네임스페이스 수 ${DEMO_NAMESPACES.length}`);
  assert.deepEqual([...DEMO_NAMESPACES].sort(), ['core', 'purchase', 'queue', 'ticket', 'trust', 'web'].sort(), '데모 네임스페이스 목록');
});

// 데모 무대에는 텔레메트리 수집기 배포도 observability 네임스페이스도 없다(DEMO_NAMESPACES 여섯). 수집기를 kind에 싣는 일은 F-01-12의 남은 몫
// (V-T56 ⑤, ADR-0439 결정 8)이고, 데모는 실제 백엔드만 가리킨다(BAT-087 계획 §6 DS-03). otel ReferenceGrant를 빼는 것과 같은 꼴로
// 텔레메트리 라우트와 그 라우트를 겨눈 정책, observability ReferenceGrant가 빠져야 한다(CIFIX-mq-2026-12-07 3절 P)
test('CIFIXMQ ⑧ 데모 게이트웨이 객체에 observability 네임스페이스 객체·gw-fan-telemetry 라우트가 없고, 라우트를 겨눈 정책의 targetRefs는 모두 데모 객체 안의 라우트를 가리킨다(매달린 정책 없음)', () => {
  const defs = objects();
  const problems = [];
  for (const o of defs) if (o.metadata?.namespace === 'observability') problems.push(`observability 네임스페이스 객체 ${o.kind}/${o.metadata?.name}`);
  if (routesByName(defs, 'gw-fan-telemetry')) problems.push('텔레메트리 라우트 HTTPRoute/gw-fan-telemetry');
  for (const ref of backendRefs(defs)) if (ref.namespace === 'observability') problems.push(`observability backendRef ${ref.name}`);
  // ReferenceGrant는 데모 네임스페이스에만 둔다(대상이 없는 네임스페이스면 적용이 'namespaces not found'로 막힌다)
  for (const g of defs.filter((o) => o.kind === 'ReferenceGrant')) if (!DEMO_NAMESPACES.includes(g.metadata?.namespace)) problems.push(`데모 밖 네임스페이스 ReferenceGrant ${g.metadata?.namespace}/${g.metadata?.name}`);
  // 정책이 겨누는 라우트·게이트웨이는 데모 객체 안에 있어야 한다
  const has = (kind, name) => defs.some((o) => o.kind === kind && o.metadata?.name === name);
  let routeTargets = 0;
  for (const o of defs) {
    const refs = [...(o.spec?.targetRefs ?? []), ...(o.spec?.targetRef ? [o.spec.targetRef] : [])];
    for (const t of refs) {
      if (t.kind !== 'HTTPRoute' && t.kind !== 'Gateway') continue;
      if (t.kind === 'HTTPRoute') routeTargets++;
      if (!has(t.kind, t.name)) problems.push(`${o.kind}/${o.metadata?.name}가 데모에 없는 ${t.kind}/${t.name}를 겨눈다`);
    }
  }
  // 빈 통과를 막는다: 데모에는 라우트를 겨눈 정책(CORS·토큰 확인·한도 등)이 여럿 있다
  assert.ok(routeTargets >= 10, `라우트를 겨눈 정책 대상 수 ${routeTargets}`);
  assert.deepEqual(problems, [], '데모 무대에 대상 없는 텔레메트리 객체가 남는다(demoGatewayObjects가 otel처럼 뺀다)');
});

test('DS-03 게이트웨이 객체는 입력을 바꾸지 않고 앱 리스너·라우트를 더한다', () => {
  const input = readGatewayObjects(GATEWAY_DIR);
  const before = stringify(input);
  const defs = demoGatewayObjects(input);
  assert.equal(stringify(input), before, '입력 게이트웨이 객체를 바꿨다');
  const ops = defs.find((o) => o.kind === 'Gateway' && o.metadata?.name === 'gw-ops');
  const scanner = defs.find((o) => o.kind === 'Gateway' && o.metadata?.name === 'gw-scanner');
  assert.ok(ops?.spec?.listeners?.some((l) => l.name === 'console' && l.hostname === DEMO_HOSTS.console), 'gw-ops에 console 리스너가 없다');
  assert.ok(scanner?.spec?.listeners?.some((l) => l.name === 'scanner' && l.hostname === DEMO_HOSTS.scanner), 'gw-scanner에 scanner 리스너가 없다');
  assert.equal(routesByName(defs, 'demo-console')?.spec?.rules?.[0]?.backendRefs?.[0]?.name, 'console-host', 'console 앱 라우트');
  assert.equal(routesByName(defs, 'demo-scanner')?.spec?.rules?.[0]?.backendRefs?.[0]?.name, 'scanner', 'scanner 앱 라우트');
  assert.equal(routesByName(defs, 'demo-queue-room')?.spec?.rules?.[0]?.backendRefs?.[0]?.name, 'queue-room', '대기실 라우트');
  assert.equal(routesByName(defs, 'demo-queue-verify')?.spec?.rules?.[0]?.backendRefs?.[0]?.name, 'web', '/verify는 소비자 웹으로 간다');
});

test('DS-04 호스트·포트 지도가 18441~18445와 identity gRPC·모의 기관 포트를 지킨다', () => {
  assert.equal(DEMO_CLUSTER, 'lane4-demo', '데모 클러스터 이름');
  assert.equal(DEMO_GATEWAY_BASE_PORT, 18441, '게이트웨이 시작 포트');
  assert.deepEqual(DEMO_GATEWAY_PORTS, {
    www: 18441,
    api: 18441,
    queue: 18442,
    'queue-files': 18442,
    partner: 18443,
    'partner-api': 18443,
    'ops-api': 18444,
    console: 18444,
    'scanner-api': 18445,
    scanner: 18445,
  });
  const origins = demoOrigins();
  assert.deepEqual(Object.keys(origins).sort(), [...HOST_KEYS].sort(), '출처 호스트 키');
  for (const key of HOST_KEYS) {
    assert.equal(origins[key], `https://${DEMO_HOSTS[key]}:${DEMO_GATEWAY_PORTS[key]}`, `${key}의 포트 붙은 출처`);
    assert.match(origins[key], /:1844[1-5]$/, `${key}의 출처에 18441~18445 포트가 없다`);
  }
  assert.deepEqual(demoHosts(), DEMO_HOSTS, 'demoHosts가 정본 호스트 표와 다르다');
  // 호스트 이름은 정본 그대로이고 포트가 붙지 않는다
  for (const key of HOST_KEYS) assert.doesNotMatch(DEMO_HOSTS[key], /:\d+$/, `${key} 호스트에 포트가 붙었다`);
  // 이 PC 포트다(게이트웨이 호스트 포트 18441~18445, gRPC 19051, 모의 기관 18920)
  assert.deepEqual(listenerCertificates(objects()).map((c) => c.listener).sort(), [...HOST_KEYS].sort(), '게이트웨이 리스너 목록');
});

test('DS-04 다른 kind 클러스터가 18441~18445를 쓰면 데모 시작 포트를 옮길 수 있다', () => {
  assert.equal(demoGatewayBasePort({ PEAKET_DEMO_GATEWAY_BASE_PORT: '19441' }), 19441);
  assert.equal(demoGatewayBasePort({ PEAKET_GATEWAY_BASE_PORT: '19441' }), 19441);
  const ports = demoGatewayPorts(19441);
  assert.deepEqual(ports, {
    www: 19441,
    api: 19441,
    queue: 19442,
    'queue-files': 19442,
    partner: 19443,
    'partner-api': 19443,
    'ops-api': 19444,
    console: 19444,
    'scanner-api': 19445,
    scanner: 19445,
  });
  assert.equal(demoOrigins(ports).www, 'https://www.peaket.example:19441');
});

test('DS-04 포트를 옮긴 무대는 오버레이의 출처 환경 값을 그 포트로 덮는다', () => {
  // 기본 포트에서도 웹 CSP 출처만은 demoOrigins()의 포트 붙은 값으로 덮는다(포트 없는 PROD_ORIGINS로 떨어지지 않게, FIXDBR ①).
  assert.deepEqual(Object.keys(demoPortEnvOverrides(demoGatewayPorts(18441))), ['web'], '기본 포트도 웹 CSP만 덮는다');
  const over = demoPortEnvOverrides(demoGatewayPorts(19441));
  assert.deepEqual(Object.keys(over).sort(), ['console-host', 'core-svc', 'identity-svc', 'realtime-gw', 'ticket-svc', 'web']);
  assert.equal(over['identity-svc'].PEAKET_OPS_CONSOLE_ORIGIN, 'https://console.peaket.example:19444');
  assert.equal(over['identity-svc'].PEAKET_PARTNER_CONSOLE_ORIGIN, 'https://partner.peaket.example:19443');
  assert.equal(over['identity-svc'].PEAKET_SCANNER_PWA_ORIGIN, 'https://scanner.peaket.example:19445');
  assert.equal(over['identity-svc'].PEAKET_PUBLIC_ORIGIN, 'https://scanner-api.peaket.example:19445');
  assert.equal(over['identity-svc'].PEAKET_STAFF_INVITATION_URL, 'https://www.peaket.example:19441/staff/invitations');
  assert.equal(over['ticket-svc'].PEAKET_SCANNER_PWA_ORIGIN, 'https://scanner.peaket.example:19445');
  assert.equal(over['realtime-gw'].PEAKET_WEB_ORIGIN, 'https://www.peaket.example:19441');
  assert.equal(over['realtime-gw'].PEAKET_ADMISSION_ISSUER, 'https://queue.peaket.example:19442');
  assert.equal(over['console-host'].PEAKET_OPS_API_ORIGIN, 'https://ops-api.peaket.example:19444');
  assert.equal(over['console-host'].PEAKET_SCANNER_ORIGIN, 'https://scanner.peaket.example:19445');
  assert.deepEqual(JSON.parse(over.web.PEAKET_CSP_ORIGINS), {
    api: 'https://api.peaket.example:19441',
    queue: 'https://queue.peaket.example:19442',
    queueFiles: 'https://queue-files.peaket.example:19442',
    partnerApi: 'https://partner-api.peaket.example:19443',
    opsApi: 'https://ops-api.peaket.example:19444',
    scannerApi: 'https://scanner-api.peaket.example:19445',
    apiWs: 'wss://api.peaket.example:19441',
  });
  assert.equal(over['core-svc'].PEAKET_IMAGE_BASE_URL, 'https://www.peaket.example:19441');
});

// ---------- FIX-demo-browser-repro: 기본 포트(18441) 데모의 웹 CSP·gw-ops API 원본 확인 ----------
// 정본: docs/review/plans/FIX-demo-browser-repro.md §4.1·§4.2, docs/infra.md §4.1 '로컬 데모 무대'·'원본 확인 머리',
// docs/frontend.md §5.14.1(CSP), deploy/gateways/gw-ops.yaml의 정책 주석. 시험은 구현 전 ①③이 빨강, ②④는 지금도 초록인 보호 시험이다.

/** EnvoyExtensionPolicy 하나의 ValueRef filterContext 목록(없으면 던진다) */
function filterContextsOf(defs, name) {
  const policy = defs.find((o) => o.kind === 'EnvoyExtensionPolicy' && o.metadata?.name === name);
  assert.ok(policy, `EnvoyExtensionPolicy ${name}가 없다`);
  return (policy.spec?.lua ?? []).filter((l) => l.type === 'ValueRef').map((l) => l.filterContext ?? {});
}

/** CSP 정책 문자열에서 지시문 하나의 출처 목록 */
function directiveSources(policy, directive) {
  const part = policy.split('; ').find((p) => p === directive || p.startsWith(`${directive} `));
  assert.ok(part, `CSP에 ${directive} 지시문이 없다: ${policy}`);
  return part.slice(directive.length).trim().split(/\s+/).filter(Boolean);
}

test('FIXDBR ① 기본 포트(18441) 데모는 웹 CSP 출처를 demoOrigins()의 포트 붙은 값으로 넘기고 connect-src에 :18441이 있다', () => {
  const ports = demoGatewayPorts(18441);
  const over = demoPortEnvOverrides(ports);
  assert.deepEqual(Object.keys(over).sort(), ['web'], '기본 포트에서도 웹 CSP 오버레이 하나를 돌려준다(없으면 CSP가 포트 없는 PROD_ORIGINS로 떨어진다)');
  const origins = demoOrigins(ports);
  const cspOrigins = JSON.parse(over.web.PEAKET_CSP_ORIGINS);
  assert.deepEqual(cspOrigins, {
    api: origins.api,
    queue: origins.queue,
    queueFiles: origins['queue-files'],
    partnerApi: origins['partner-api'],
    opsApi: origins['ops-api'],
    scannerApi: origins['scanner-api'],
    apiWs: origins.api.replace('https://', 'wss://'),
  }, '웹 CSP 출처는 demoOrigins()와 같은 값이어야 한다(YAML에 숫자를 옮겨 적지 않는다)');
  for (const key of ['api', 'queue', 'queueFiles', 'partnerApi', 'opsApi', 'scannerApi']) assert.match(cspOrigins[key], /:1844[1-5]$/, `${key} 출처에 기본 포트가 없다`);
  assert.equal(cspOrigins.apiWs, 'wss://api.peaket.example:18441', '좌석 WebSocket 출처');
  // 브라우저가 보는 실제 CSP: 포트 붙은 API 출처가 connect-src에 있어야 /my/tickets의 fetch가 막히지 않는다
  const policy = renderCsp('B', { nonce: 'A'.repeat(22), origins: cspOrigins });
  const connect = directiveSources(policy, 'connect-src');
  assert.ok(connect.includes('https://api.peaket.example:18441'), `connect-src에 :18441 API 출처가 없다: ${connect.join(' ')}`);
  assert.ok(connect.includes('https://queue.peaket.example:18442'), `connect-src에 :18442 대기열 출처가 없다: ${connect.join(' ')}`);
  assert.ok(connect.includes('https://queue-files.peaket.example:18442'), `connect-src에 :18442 대기열 파일 출처가 없다: ${connect.join(' ')}`);
  for (const bare of ['https://api.peaket.example', 'https://queue.peaket.example', 'https://queue-files.peaket.example']) {
    assert.ok(!connect.includes(bare), `connect-src에 포트 없는 정본 출처 ${bare}가 남아 있다(포트 붙은 브라우저 출처와 맞지 않는다)`);
  }
});

test('FIXDBR ② 비기본 포트(19441) 데모는 기존 여섯 키 오버레이와 포트 붙은 웹 CSP 값을 그대로 유지한다', () => {
  const ports = demoGatewayPorts(19441);
  const over = demoPortEnvOverrides(ports);
  assert.deepEqual(Object.keys(over).sort(), ['console-host', 'core-svc', 'identity-svc', 'realtime-gw', 'ticket-svc', 'web'], '비기본 포트 오버레이 키');
  assert.deepEqual(JSON.parse(over.web.PEAKET_CSP_ORIGINS), {
    api: 'https://api.peaket.example:19441',
    queue: 'https://queue.peaket.example:19442',
    queueFiles: 'https://queue-files.peaket.example:19442',
    partnerApi: 'https://partner-api.peaket.example:19443',
    opsApi: 'https://ops-api.peaket.example:19444',
    scannerApi: 'https://scanner-api.peaket.example:19445',
    apiWs: 'wss://api.peaket.example:19441',
  }, '비기본 포트 웹 CSP 값');
  // 기본 포트 고침이 비기본 포트 경로를 줄이지 않았는지 나머지 다섯 키도 다시 잠근다
  assert.equal(over['core-svc'].PEAKET_IMAGE_BASE_URL, 'https://www.peaket.example:19441');
  assert.equal(over['identity-svc'].PEAKET_OPS_CONSOLE_ORIGIN, 'https://console.peaket.example:19444');
  assert.equal(over['identity-svc'].PEAKET_STAFF_INVITATION_URL, 'https://www.peaket.example:19441/staff/invitations');
  assert.equal(over['realtime-gw'].PEAKET_ADMISSION_ISSUER, 'https://queue.peaket.example:19442');
  assert.equal(over['ticket-svc'].PEAKET_SCANNER_PWA_ORIGIN, 'https://scanner.peaket.example:19445');
  assert.equal(over['console-host'].PEAKET_OPS_API_ORIGIN, 'https://ops-api.peaket.example:19444');
  assert.equal(over['console-host'].PEAKET_SCANNER_ORIGIN, 'https://scanner.peaket.example:19445');
});

test('FIXDBR ③ 데모 오버레이는 gw-ops API 라우트 정책 둘의 원본 확인 필수·허용 IP만 끄고 JWT·CSRF·CORS·쿠키 설정은 남긴다', () => {
  const defs = objects();
  // (가) 두 라우트 정책: requireOriginVerify만 끄고 opsAllowedIpsEnv를 뺀다. 나머지 공통 Lua 설정은 그대로다
  for (const [name, checkTyp] of [['gw-ops-api-edge', true], ['gw-ops-public-edge', false]]) {
    const ctxs = filterContextsOf(defs, name);
    assert.equal(ctxs.length, 1, `${name}의 filterContext가 하나가 아니다: ${JSON.stringify(ctxs)}`);
    const c = ctxs[0];
    assert.equal(c.requireOriginVerify, false, `${name}.requireOriginVerify가 꺼져 있지 않다(브라우저는 원본 확인 머리를 보낼 수 없다)`);
    assert.equal(Object.hasOwn(c, 'opsAllowedIpsEnv'), false, `${name}에 opsAllowedIpsEnv가 남아 있다(CloudFront 머리 없는 브라우저 요청을 403으로 끝낸다)`);
    assert.equal(c.originVerify, true, `${name}.originVerify(끝단 머리 지우기)를 끄면 안 된다`);
    assert.equal(c.checkTyp, checkTyp, `${name}.checkTyp`);
    assert.equal(c.tokenCookie, '__Host-peaket_ops_at', `${name}.tokenCookie`);
    assert.equal(c.tokenScheme, 'Bearer', `${name}.tokenScheme`);
    assert.equal(c.refreshCookie, '__Host-peaket_ops_rt', `${name}.refreshCookie`);
    assert.equal(c.refreshPath, '/v1/ops/auth/access-tokens', `${name}.refreshPath`);
    assert.equal(c.csrfOrigin, 'https://console.peaket.example:18444', `${name}.csrfOrigin(데모 출처 rewrite)`);
  }
  // (나) 게이트웨이 수준 정책은 데모에서도 엄격하다: 예외는 API 라우트 정책 둘에만 닿고, 이름이 비슷한 정책을 함께 풀면 안 된다(RV-02)
  const gatewayEdge = filterContextsOf(defs, 'gw-ops-edge');
  assert.equal(gatewayEdge.length, 1, 'gw-ops-edge의 filterContext가 하나가 아니다');
  assert.equal(gatewayEdge[0].requireOriginVerify, true, '데모에서도 게이트웨이 정책 gw-ops-edge는 원본 확인을 요구한다');
  assert.equal(gatewayEdge[0].opsAllowedIpsEnv, 'PEAKET_OPS_ALLOWED_IPS', '데모에서도 gw-ops-edge는 허용 IP를 본다');
  // (다) 한 대상에 정책 하나: 새 정책을 더하지 않고 기존 정책 사본만 바꿨는지 라우트마다 센다
  const extensions = defs.filter((o) => o.kind === 'EnvoyExtensionPolicy');
  for (const [route, expected] of [
    ['gw-ops-api', 'gw-ops-api-edge'],
    ['gw-ops-api-2', 'gw-ops-api-edge'],
    ['gw-ops-api-3', 'gw-ops-api-edge'],
    ['gw-ops-api-4', 'gw-ops-api-edge'],
    ['gw-ops-api-5', 'gw-ops-api-edge'],
    ['gw-ops-public', 'gw-ops-public-edge'],
  ]) {
    const hits = extensions.filter((o) => (o.spec?.targetRefs ?? []).some((t) => t.kind === 'HTTPRoute' && t.name === route));
    assert.deepEqual(hits.map((o) => o.metadata.name), [expected], `${route}를 겨누는 EnvoyExtensionPolicy는 ${expected} 하나여야 한다(v1.10은 한 대상에 하나만 붙인다)`);
  }
  // (다) JWT·CSRF·CORS는 건드리지 않는다: gw-ops-api-security의 admin-ops JWT와 Deny 기본 인가가 그대로다
  const apiSecurity = defs.find((o) => o.kind === 'SecurityPolicy' && o.metadata?.name === 'gw-ops-api-security');
  assert.ok(apiSecurity, 'gw-ops-api-security가 없다');
  const provider = (apiSecurity.spec?.jwt?.providers ?? []).find((p) => p.name === 'admin-ops');
  assert.ok(provider, 'gw-ops-api-security에 admin-ops JWT 제공자가 없다');
  assert.ok((provider.audiences ?? []).includes('ops'), 'admin-ops JWT audience에 ops가 없다');
  assert.equal(provider.remoteJWKS?.uri, 'http://identity-svc.core.svc.cluster.local:8080/internal/jwks/admin.json', 'JWT 공개키 주소를 바꾸면 안 된다');
  assert.equal(apiSecurity.spec?.authorization?.defaultAction, 'Deny', '인가 기본 동작(Deny)');
  const allow = (apiSecurity.spec?.authorization?.rules ?? []).find((r) => r.name === 'valid-token');
  assert.ok(allow && allow.action === 'Allow', 'valid-token Allow 규칙이 없다');
  for (const securityName of ['gw-ops-api-security', 'gw-ops-public-security']) {
    const security = defs.find((o) => o.kind === 'SecurityPolicy' && o.metadata?.name === securityName);
    assert.ok(security, `${securityName}가 없다`);
    assert.deepEqual(security.spec?.csrf?.additionalOrigins, ['https://console.peaket.example:18444'], `${securityName}.csrf.additionalOrigins`);
    assert.ok((security.spec?.cors?.allowOrigins ?? []).includes('https://console.peaket.example:18444'), `${securityName}.cors.allowOrigins에 데모 콘솔 출처가 없다`);
  }
});

test('FIXDBR ④ 운영 정의의 gw-ops 세 정책과 demo-console-edge는 그대로이고 demoGatewayObjects는 입력을 바꾸지 않는다', () => {
  const source = readGatewayObjects(GATEWAY_DIR);
  const before = stringify(source);
  // (가) deploy/gateways 원본은 운영·스테이징 그대로다(이 묶음은 데모 사본만 바꾼다)
  for (const name of ['gw-ops-edge', 'gw-ops-api-edge', 'gw-ops-public-edge']) {
    const ctxs = filterContextsOf(source, name);
    assert.equal(ctxs.length, 1, `${name}의 filterContext가 하나가 아니다: ${JSON.stringify(ctxs)}`);
    assert.equal(ctxs[0].requireOriginVerify, true, `원본 ${name}.requireOriginVerify를 껐다(운영 정의를 약화하면 안 된다)`);
    assert.equal(ctxs[0].opsAllowedIpsEnv, 'PEAKET_OPS_ALLOWED_IPS', `원본 ${name}.opsAllowedIpsEnv`);
  }
  assert.equal(source.some((o) => o.metadata?.name === 'demo-console-edge'), false, 'demo-console-edge가 deploy/gateways 원본에 있다');
  // (나) 데모 객체를 만들어도 입력 배열은 바뀌지 않는다
  const defs = demoGatewayObjects(source);
  assert.equal(stringify(source), before, 'demoGatewayObjects가 입력 게이트웨이 객체를 바꿨다');
  // (다) demoConsoleEdge는 demo-console 라우트 하나에만 붙고 값이 그대로다(로컬 데모 전용)
  const consoleEdge = defs.find((o) => o.kind === 'EnvoyExtensionPolicy' && o.metadata?.name === 'demo-console-edge');
  assert.ok(consoleEdge, '데모 콘솔 문서 라우트의 원본 확인 예외(demo-console-edge)가 없다');
  assert.deepEqual(consoleEdge.spec?.targetRefs, [{ group: 'gateway.networking.k8s.io', kind: 'HTTPRoute', name: 'demo-console' }], 'demo-console-edge 대상');
  const ctxs = filterContextsOf(defs, 'demo-console-edge');
  assert.equal(ctxs.length, 1, 'demo-console-edge의 filterContext가 하나가 아니다');
  assert.deepEqual(ctxs[0], { originVerify: true, requireOriginVerify: false, checkTyp: false, tokenCookie: '__Host-peaket_ops_at', tokenScheme: 'Bearer' }, 'demo-console-edge filterContext');
});

test('DS-04 CORS 허용 출처와 CSRF 추가 출처가 모두 포트 붙은 값이다', () => {
  const defs = objects();
  const origins = new Set(Object.values(demoOrigins()));
  const found = originStrings(defs);
  assert.ok(found.length > 0, 'CORS 허용 출처가 하나도 없다');
  for (const value of found) {
    assert.match(value, /^https:\/\/[a-z.-]+:\d{5}$/, `출처 ${value}에 포트가 없거나 모양이 틀렸다`);
    assert.ok(origins.has(value), `출처 ${value}가 demoOrigins에 없다`);
  }
  // 원본 정의(포트 없음)가 새어 나오지 않는다
  assert.ok(!found.includes('https://www.peaket.example'), '포트 없는 www 출처가 남아 있다');
  assert.ok(!found.includes('https://console.peaket.example'), '포트 없는 console 출처가 남아 있다');
});

test('DS-04 인증서 SAN에 열 호스트가 모두 들어간다', () => {
  const hosts = [...new Set(listenerCertificates(objects()).map((c) => c.host))];
  assert.deepEqual(hosts.sort(), HOST_KEYS.map((k) => DEMO_HOSTS[k]).sort(), '인증서에 넣을 호스트 목록');
  const args = gatewayCertArgs('key.pem', 'cert.pem', hosts);
  const san = args[args.indexOf('-addext') + 1];
  assert.match(san, /^subjectAltName=/, 'subjectAltName이 없다');
  for (const host of Object.values(DEMO_HOSTS)) assert.ok(san.includes(`DNS:${host}`), `SAN에 ${host}가 없다`);
});

test('DS-04 대기실 정규식은 /queue·/events를 잡고 /{id}/verify를 잡지 않는다', () => {
  const defs = objects();
  const route = routesByName(defs, 'demo-queue-room');
  assert.ok(route, '대기실 HTTPRoute가 없다');
  const matches = route.spec.rules[0].matches.map((m) => m.path);
  // /_q/ PathPrefix는 자산 경로에서 게이트웨이 not-found 정규식에 먼저 잡혀 404가 났다.
  // 정규식 ^/_q/.*로 자산·셸을 함께 잡는다(배포 확인 2026-11-21)
  assert.deepEqual(matches.map((p) => p.value), ['^/_q/.*', ...QUEUE_ROOM_PATHS], '대기실 경로 목록');
  for (const p of matches) assert.equal(p.type, 'RegularExpression', `대기실 경로 ${p.value}의 종류`);
  const regexes = QUEUE_ROOM_PATHS.map((p) => new RegExp(p));
  for (const ok of ['/queue/abc', '/queue/abc/', '/en/queue/abc', '/ja/queue/abc/', '/zh/queue/abc', '/events/abc', '/events/abc/', '/en/events/abc', '/ja/events/abc/', '/zh/events/abc', '/shop/event-1/queue']) {
    assert.ok(regexes.some((r) => r.test(ok)), `대기실 경로 ${ok}를 잡지 않는다`);
  }
  for (const bad of ['/queue/abc/verify', '/queue/abc/verify/', '/en/queue/abc/verify', '/events/abc/verify', '/events/abc/verify/', '/en/events/abc/verify', '/shop/event-1/queue/extra']) {
    assert.ok(!regexes.some((r) => r.test(bad)), `대기실 정규식이 ${bad}까지 잡는다(추가 검증 화면이 대기실 셸로 간다)`);
  }
  // verify는 소비자 웹 라우트가 따로 받는다
  const verify = routesByName(defs, 'demo-queue-verify');
  assert.ok(verify, '/verify 라우트가 없다');
  const verifyRegex = new RegExp(verify.spec.rules[0].matches[0].path.value);
  assert.ok(verifyRegex.test('/queue/abc/verify'), '/queue/{id}/verify를 잡는 라우트가 없다');
  assert.ok(verifyRegex.test('/en/queue/abc/verify'), '/en/queue/{id}/verify를 잡는 라우트가 없다');
  assert.ok(verifyRegex.test('/events/abc/verify'), '/events/{id}/verify를 잡는 라우트가 없다');
  assert.ok(verifyRegex.test('/en/events/abc/verify'), '/en/events/{id}/verify를 잡는 라우트가 없다');
});

test('DS-04 로컬 데모 www 좌석맵 파일 경로는 core-svc의 공개 파일 읽기로 간다', () => {
  const defs = objects();
  const route = routesByName(defs, 'demo-www-seatmap');
  assert.ok(route, 'www 좌석맵 파일 HTTPRoute가 없다');
  assert.deepEqual(route.spec.parentRefs, [{ name: 'gw-fan', sectionName: 'www' }], 'www 리스너에 붙지 않았다');
  assert.deepEqual(route.spec.hostnames, [DEMO_HOSTS.www], 'www 호스트가 아니다');
  const ref = route.spec.rules[0].backendRefs[0];
  assert.deepEqual({ name: ref.name, namespace: ref.namespace, port: ref.port }, { name: 'core-svc', namespace: 'core', port: 8080 }, 'core-svc로 보내지 않는다');
  const match = route.spec.rules[0].matches[0].path;
  assert.equal(match.type, 'RegularExpression', '좌석맵 파일 경로 종류');
  const re = new RegExp(match.value);
  assert.ok(re.test('/v1/events/0190a8c2-7b3e-7d4a-9c61-0f3e8b7a6d25/seatmap-layouts/1.json'), '게시한 판 파일을 잡는다');
  assert.ok(re.test('/v1/events/0190a8c2-7b3e-7d4a-9c61-0f3e8b7a6d25/seatmap-layouts/4294967295.json'), '최대 판 파일을 잡는다');
  for (const bad of ['/v1/events/e/seatmap-layouts/0.json', '/v1/events/e/seatmap-layouts/01.json', '/v1/events/e/seatmap-layouts/1.json.tmp', '/v1/events/e/seatmap-layouts/1.json/x']) {
    assert.ok(!re.test(bad), `${bad}를 잡으면 안 된다`);
  }
});

const PHOTO = '/review/01a27d5d-76f8-71ca-8a3e-f33e4eca4fdf/240.webp';
/** 라우트가 그 경로를 잡는가(게이트웨이처럼 정규식은 경로 전체로 본다) */
const routeTakes = (route, path) =>
  (route.spec?.rules ?? []).some((r) =>
    (r.matches ?? []).some(({ path: m }) => {
      if (m?.type === 'RegularExpression') return new RegExp(`^(?:${m.value})$`).test(path);
      if (m?.type === 'Exact') return m.value === path;
      const prefix = (m?.value ?? '/').replace(/\/$/, '');
      return path === prefix || path.startsWith(`${prefix}/`);
    }),
  );

test('LCH150-T2 ① [F-07-10] 로컬 데모 www의 게시된 이미지 경로만 이미지 출처로 가고, 원본·준비 위치·버킷 경로는 가지 않는다', () => {
  const route = routesByName(objects(), 'demo-www-images');
  assert.ok(route, 'www 이미지 HTTPRoute가 없다');
  assert.deepEqual(route.spec.parentRefs, [{ name: 'gw-fan', sectionName: 'www' }], 'www 리스너에 붙지 않았다');
  assert.deepEqual(route.spec.hostnames, [DEMO_HOSTS.www], 'www 호스트가 아니다');
  assert.equal(route.spec.rules.length, 1);
  assert.deepEqual(route.spec.rules[0].backendRefs, [{ group: '', kind: 'Service', name: 'demo-image-origin', namespace: 'core', port: 8080 }], '이미지 출처로 보내지 않는다');
  assert.ok(routeTakes(route, PHOTO), '후기 사진 경로를 잡지 않는다');
  for (const name of ['production', 'banner']) assert.ok(routeTakes(route, PHOTO.replace('/review/', `/${name}/`).replace('240.webp', '640.avif')), `${name} 경로를 잡지 않는다`);
  // 반복 횟수를 적은 정규식은 Envoy가 '너무 크다'며 거절해 www 라우트 전체가 적용되지 않는다
  assert.doesNotMatch(route.spec.rules[0].matches[0].path.value, /\{\d/, '게이트웨이 정규식에 반복 횟수를 적었다');
  for (const bad of [`/quarantine${PHOTO}`, `/staging${PHOTO}`, `/peaket-image${PHOTO}`, '/review', '/review/', PHOTO.replace('/240.webp', ''), '/events/abc', '/']) {
    assert.ok(!routeTakes(route, bad), `${bad}를 잡으면 안 된다`);
  }
  // core-svc가 만드는 사진 주소의 출처가 이 라우트의 호스트다(포트를 옮긴 무대 포함)
  assert.equal(demoChartValues('core-svc').env.PEAKET_IMAGE_BASE_URL, demoOrigins(DEMO_GATEWAY_PORTS).www);
  const moved = demoGatewayPorts(19441);
  assert.equal(demoObjects.demoPortEnvOverrides(moved)['core-svc'].PEAKET_IMAGE_BASE_URL, demoOrigins(moved).www);
});

test('LCH150-T2 ② [F-07-10] 이미지 출처 길은 로컬 데모에만 있다: 운영 게이트웨이 정의·다른 환경 값·워크로드 값에 없다', () => {
  // 운영 정의(deploy/gateways)에는 사진 경로를 따로 잡는 라우트도 이 백엔드도 없다. www의 모든 경로를 받는 웹 라우트만 겹친다
  const prod = readGatewayObjects(GATEWAY_DIR);
  const routes = prod.filter((o) => o.kind === 'HTTPRoute' && (o.spec?.hostnames ?? []).includes(DEMO_HOSTS.www));
  assert.ok(routes.length > 0, 'www 라우트를 하나도 찾지 못했다');
  const backends = routes.filter((r) => routeTakes(r, PHOTO)).flatMap((r) => backendRefs([r]).map((b) => b.name));
  assert.ok(backends.every((b) => b === 'web'), `운영 www의 사진 경로 백엔드: ${backends}`);
  // demoGatewayObjects 밖(kind CI 무대·운영·스테이징·클라우드 데모)의 파일 어디에도 이름이 없다
  const files = (dir) => readdirSync(join(REPO, dir), { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && /\.(ya?ml|json)$/.test(e.name)).map((e) => join(e.parentPath, e.name));
  const deployed = files('deploy');
  assert.ok(deployed.length > 50, `deploy 파일 수 ${deployed.length}`);
  for (const f of deployed) assert.doesNotMatch(readFileSync(f, 'utf8'), /demo-image-origin|demo-www-images/, `${f}에 로컬 데모 전용 길이 섞였다`);
  for (const f of ['gateway-objects.mjs', 'v1-objects.mjs', 'f028-objects.mjs', 'mesh-netpol-objects.mjs']) {
    assert.doesNotMatch(readFileSync(join(REPO, 'tools', 'local', f), 'utf8'), /demo-image-origin|demo-www-images/, `${f}에 로컬 데모 전용 길이 섞였다`);
  }
});

test('DS-04 로컬 데모 www도 기기실 경로(/_q/·/queue/{id}·/shop/{id}/queue)를 같은 출처로 연다', () => {
  const defs = objects();
  const route = routesByName(defs, 'demo-www-queue-room');
  assert.ok(route, 'www용 기기실 경로가 없다');
  assert.deepEqual(route.spec.parentRefs, [{ name: 'gw-fan', sectionName: 'www' }], 'www 리스너에 붙지 않았다');
  assert.deepEqual(route.spec.hostnames, [DEMO_HOSTS.www], 'www 호스트가 아니다');
  const ref = route.spec.rules[0].backendRefs[0];
  assert.deepEqual({ name: ref.name, namespace: ref.namespace, port: ref.port }, { name: 'queue-room', namespace: 'web', port: 8080 }, '기기실 서비스로 보내지 않는다');
  const vals = route.spec.rules[0].matches.map((m) => m.path.value);
  assert.deepEqual(vals, ['^/_q/.*', '^/queue/[^/]+/?$', '^/(en|ja|zh)/queue/[^/]+/?$', '^/shop/[^/]+/queue$'], 'www 기기실 경로 목록');
  for (const p of route.spec.rules[0].matches) assert.equal(p.path.type, 'RegularExpression', `${p.path.value} 종류`);
  for (const staysWeb of ['/events/abc', '/queue/abc/verify', '/', '/shop/abc']) {
    assert.ok(!vals.some((v) => new RegExp(v).test(staysWeb)), `${staysWeb}가 기기실 경로로 새면 안 된다`);
  }
});

test('DS-04 게이트웨이 프록시는 로컬 kind 값(ClusterIP·100m·추적 없음)을 쓴다', () => {
  const defs = objects();
  for (const p of defs.filter((o) => o.kind === 'EnvoyProxy')) {
    const k = p.spec?.provider?.kubernetes;
    assert.equal(k?.envoyService?.type, 'ClusterIP', `${p.metadata.name}의 프록시 Service 종류`);
    assert.equal(k?.envoyDeployment?.container?.resources?.requests?.cpu, '100m', `${p.metadata.name}의 CPU 요청`);
    assert.equal(p.spec?.telemetry?.tracing, undefined, `${p.metadata.name}에 추적이 남아 있다(로컬에 수집기가 없다)`);
  }
});

test('RV-02 합본 환경 파일이 결제 복귀·대기열 CORS에 실제 웹 출처를 쓴다', () => {
  const env = secretNamed('demo-bundle-env')?.stringData ?? {};
  const origin = demoOrigins().www;
  assert.equal(origin, 'https://www.peaket.example:18441', '데모 웹 출처');
  for (const svc of ['queue-svc', 'payment-svc']) {
    const lines = String(env[`${svc}.env`] ?? '').split('\n');
    assert.ok(env[`${svc}.env`], `${svc}.env가 없다`);
    assert.ok(lines.includes(`PEAKET_WEB_ORIGIN=${origin}`), `${svc}.env에 PEAKET_WEB_ORIGIN=${origin}이 없다(결제 복귀·대기열 CORS가 다른 출처를 쓴다)`);
  }
});

test('RV-03 core 실행 Secret은 슈퍼유저 DSN을 주지 않고 부트스트랩 Secret이 따로 있다', () => {
  const core = secretNamed('demo-core');
  assert.ok(core, 'demo-core Secret이 없다');
  assert.equal(core.stringData.PEAKET_BOOTSTRAP_DATABASE_URL, undefined, 'demo-core가 슈퍼유저 DSN을 준다(core-svc 파드가 envFrom으로 받는다)');
  assert.doesNotMatch(JSON.stringify(core.stringData), /postgres:\/\/postgres:/, 'demo-core에 슈퍼유저 DSN이 있다');
  const boot = secretNamed('demo-bootstrap-core');
  assert.ok(boot, 'demo-bootstrap-core Secret이 없다(부트스트랩 Job 전용)');
  assert.match(String(boot.stringData.PEAKET_BOOTSTRAP_DATABASE_URL ?? ''), /^postgres:\/\/postgres:/, '부트스트랩 Secret에 슈퍼유저 DSN이 없다');
  // core-svc 오버레이는 demo-core만 받는다(부트스트랩 Secret을 envFrom으로 받지 않는다)
  const overlay = parseYaml(readFileSync(join(REPO, 'deploy/envs/local/demo/core-svc.yaml'), 'utf8'));
  assert.equal(overlay.secretEnvFrom, 'demo-core', 'core-svc 오버레이의 Secret');
  // 시드 적용기는 core 부트스트랩 Job에만 demo-bootstrap-core를 준다
  const seedSource = readFileSync(join(REPO, 'tools', 'local', 'demo-seed.mjs'), 'utf8');
  assert.match(seedSource, /name: 'demo-bootstrap-core'[^}]*secret: 'demo-bootstrap-core'/, 'core 부트스트랩 Job이 demo-bootstrap-core를 쓰지 않는다');
  assert.doesNotMatch(seedSource, /name: 'demo-bootstrap-core'[^}]*secret: 'demo-core'/, 'core 부트스트랩 Job이 demo-core(역할 주소)를 쓴다');
});

test('F-06-6 데모 발송 설정은 비밀 파일에 있을 때만 demo-core로 간다', () => {
  // 값이 없으면 아무것도 넣지 않는다(있지도 않은 키를 빈 값으로 넣어 fail-closed를 흐리지 않는다)
  assert.deepEqual(demoNotifyEnv(undefined), {});
  assert.deepEqual(demoNotifyEnv({}), {});
  assert.deepEqual(demoNotifyEnv({ mail: { from: '' }, sms: null, vapid: {} }), {});

  const env = demoNotifyEnv({
    sesRegion: 'ap-northeast-2',
    mail: { from: 'no-reply@peaket.site', fromDomain: 'peaket.site', configurationSet: 'peaket-notify', snsTopicArn: 'arn:aws:sns:ap-northeast-2:1:t', ratePerSec: 14 },
    sms: { apiKey: 'k', apiSecret: 's', senderNumber: '01012345678', webhookSecret: 'f0e1d2c3b4a5968778695a4b3c2d1e0f12345678', ratePerSec: 20 },
    vapid: { privateKey: 'priv', publicKey: 'pub', subject: 'mailto:no-reply@peaket.site' },
    optoutKey: 'optout',
    topicKey: 'topic',
  });
  assert.equal(env.PEAKET_NOTIFY_MAIL_PROVIDER, 'ses');
  assert.equal(env.PEAKET_NOTIFY_MAIL_FROM, 'no-reply@peaket.site');
  assert.equal(env.PEAKET_NOTIFY_MAIL_RATE_PER_SEC, '14');
  assert.equal(env.PEAKET_NOTIFY_SMS_PROVIDER, 'solapi');
  assert.equal(env.PEAKET_NOTIFY_SMS_RATE_PER_SEC, '20');
  assert.equal(env.PEAKET_NOTIFY_ALIMTALK_PROVIDER, 'off', '알림톡은 채널·템플릿 승인 전까지 꺼야 한다');
  assert.equal(env.PEAKET_VAPID_SUBJECT, 'mailto:no-reply@peaket.site');
  assert.equal(env.PEAKET_NOTIFY_OPTOUT_KEY, 'optout');
  assert.equal(env.PEAKET_NOTIFY_TOPIC_KEY, 'topic');

  const alimtalk = demoNotifyEnv({ sms: { apiKey: 'k' }, alimtalk: { pfId: 'pf', templates: 'TICKET_ISSUED=tpl' } });
  assert.equal(alimtalk.PEAKET_NOTIFY_ALIMTALK_PROVIDER, 'solapi');
  assert.equal(alimtalk.PEAKET_SOLAPI_ALIMTALK_PF_ID, 'pf');
  assert.equal(alimtalk.PEAKET_NOTIFY_ALIMTALK_TEMPLATES, 'TICKET_ISSUED=tpl');
});

test('DS-12 데모 객체·시드에 개인 키·Bearer 토큰·비밀 값이 없다', () => {
  const generated = [demoNamespaces(), demoPostgresObjects(), demoValkeyObjects(), demoAppObjects(), objects()];
  for (const list of generated) {
    const text = stringify(list);
    assert.doesNotMatch(text, /BEGIN (?:RSA |EC )?PRIVATE KEY/, '생성 객체에 개인 키가 있다');
    assert.doesNotMatch(text, /Bearer\s+[A-Za-z0-9._-]{20,}/, '생성 객체에 Bearer 토큰이 있다');
    assert.doesNotMatch(text, /"(?:password|totp|privateKey|secret)"\s*:\s*"(?!\$)/i, '생성 객체에 비밀 값 칸이 있다');
    // JWK 개인키(d)가 공개 객체에 섞이지 않는다
    walk(list, (o) => {
      if (o.kty && o.d) assert.fail(`생성 객체에 개인 JWK가 있다(${o.kid ?? o.kty})`);
    });
  }
  // Deployment/Job이 참조하는 Secret 이름만 있고 값은 객체에 없다
  for (const o of demoAppObjects()) {
    for (const c of o.spec?.template?.spec?.containers ?? []) {
      for (const e of c.env ?? []) assert.doesNotMatch(String(e.value ?? ''), /^(?:Bearer|secret_|totp_)/i, `${o.metadata.name}의 환경 값 ${e.name}에 비밀이 있다`);
    }
  }
  // DB 주소는 비밀번호가 16자 이상일 때만 만들고, 값은 Secret에만 둔다
  assert.throws(() => demoDatabaseUrls('short'), /16자/);
  const keys = {
    dbPassword: 'abcdefghijklmnop',
    idvSecret: 'idv-secret',
    pgSim: { secretKey: 'sim_sk_x', clientKey: 'sim_ck_x' },
    tokenKeys: { fan: { privateJwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y', d: 'd', kid: 'fan' } } },
    pepperKey: 'pepper',
    totpKey: 'totp',
    internalToken: 'internal',
    invRefDeviceKey: Buffer.alloc(32, 8).toString('base64'),
    invRefContactKey: Buffer.alloc(32, 9).toString('base64'),
    admission: { privateJwk: { kty: 'EC', d: 'd' }, jwks: { keys: [] } },
    ecdh: { privateJwk: { kty: 'EC', d: 'd' }, publicJwk: { kty: 'EC', x: 'x', y: 'y' } },
  };
  const secrets = demoSecrets({ keys, bootstrap: { version: 1, accounts: [], promoters: [] } });
  const names = secrets.map((s) => s.metadata.name).sort();
  for (const name of ['demo-postgres', 'demo-identity', 'demo-core', 'demo-ops', 'demo-ticket', 'demo-trust', 'demo-bundle-env', 'demo-pg-simulator', 'demo-realtime', 'demo-idv', 'demo-bootstrap']) {
    assert.ok(names.includes(name), `데모 Secret ${name}이 없다`);
  }
  for (const s of secrets) assert.equal(s.kind, 'Secret', `${s.metadata?.name}이 Secret이 아니다`);
  const identity = secrets.find((s) => s.metadata?.name === 'demo-identity');
  assert.equal(identity?.stringData?.PEAKET_INV_REF_DEVICE_KEY, keys.invRefDeviceKey, 'demo-identity에 기기 가명 키가 없다');
  assert.equal(identity?.stringData?.PEAKET_INV_REF_CONTACT_KEY, keys.invRefContactKey, 'demo-identity에 연락처 가명 키가 없다');
  // 시드·객체 목록(Secret 제외)에는 값이 아니라 환경 값 이름만 있다
  const workloadNames = new Set(DEMO_WORKLOADS.map((w) => w.name));
  assert.equal(workloadNames.size, 14, `데모 워크로드 수 ${workloadNames.size}`);
});

test('DS-12 demo-status가 견줄 기대 워크로드는 19개이고 차트 밖 다섯을 포함한다', () => {
  const expected = demoExpectedWorkloads();
  assert.equal(expected.length, 19, `기대 워크로드 수 ${expected.length}`);
  assert.deepEqual(expected.slice(0, 14).map((w) => w.name), DEMO_WORKLOADS.map((w) => w.name), '차트 워크로드 순서');
  assert.deepEqual(expected.slice(14), [
    { name: 'mock-idv', namespace: 'core', expected: 1 },
    { name: 'mock-oidc', namespace: 'web', expected: 1 },
    { name: 'core-seatmap-worker', namespace: 'core', expected: 1 },
    { name: 'mock-malware-scanner', namespace: 'core', expected: 1 },
    { name: 'demo-image-origin', namespace: 'core', expected: 1 },
  ]);
  for (const w of expected) {
    assert.ok(w.name && w.namespace, '워크로드 이름·네임스페이스가 비었다');
    assert.ok(Number.isInteger(w.expected) && w.expected >= 1, `${w.name}의 기대 복제 수가 0이다`);
  }
});

test('LOCAL-LOGIN ① 데모 클러스터는 모의 OIDC 제공자를 web 이미지로 띄우고 공개 경로 /mock-oidc로 잇는다', () => {
  const app = demoAppObjects();
  const dep = app.find((o) => o.kind === 'Deployment' && o.metadata?.name === 'mock-oidc');
  assert.ok(dep, 'mock-oidc Deployment가 없다');
  assert.equal(dep.metadata.namespace, 'web');
  const container = dep.spec.template.spec.containers[0];
  assert.equal(container.image, DEMO_WORKLOAD_IMAGES.web);
  assert.deepEqual(container.command, ['node', 'scripts/mock-oidc.mjs', '18900']);
  const env = Object.fromEntries((container.env ?? []).map((e) => [e.name, e.value]));
  assert.equal(env.PEAKET_MOCK_OIDC_HOST, '0.0.0.0');
  assert.equal(env.PEAKET_MOCK_OIDC_INTERNAL_BASE, 'http://mock-oidc.web.svc.cluster.local:18900');
  assert.equal(env.PEAKET_MOCK_OIDC_PUBLIC_BASE, `${demoOrigins().www}/mock-oidc`);
  assert.equal(env.PEAKET_MOCK_OIDC_PATH_PREFIX, '/mock-oidc');
  const users = JSON.parse(env.PEAKET_MOCK_OIDC_USERS);
  assert.deepEqual(users.kakao, { sub: 'demo-kakao-jimin', email: 'jimin@example.test' });
  assert.deepEqual(users.google, { sub: 'demo-google-haneul', email: 'haneul@example.test' });
  const svc = app.find((o) => o.kind === 'Service' && o.metadata?.name === 'mock-oidc');
  assert.ok(svc, 'mock-oidc Service가 없다');
  assert.equal(svc.metadata.namespace, 'web');
  assert.equal(svc.spec.ports[0].port, 18900);
  const route = routesByName(objects(), 'demo-mock-oidc');
  assert.ok(route, 'www /mock-oidc HTTPRoute가 없다');
  assert.deepEqual(route.spec.hostnames, ['www.peaket.example']);
  assert.deepEqual(route.spec.rules[0].matches[0].path, { type: 'PathPrefix', value: '/mock-oidc' });
  assert.deepEqual(route.spec.rules[0].backendRefs[0], { group: '', kind: 'Service', name: 'mock-oidc', namespace: 'web', port: 18900 });
});

test('LOCAL-LOGIN ③ 로컬 데모 본인확인은 같은 출처 /mock-idv 공개 경로로 연다', () => {
  const app = demoAppObjects();
  const dep = app.find((o) => o.kind === 'Deployment' && o.metadata?.name === 'mock-idv');
  assert.ok(dep, 'mock-idv Deployment가 없다');
  const env = Object.fromEntries((dep.spec.template.spec.containers[0].env ?? []).map((e) => [e.name, e.value]));
  assert.equal(env.PEAKET_MOCK_IDV_PATH_PREFIX, '/mock-idv');
  const route = routesByName(objects(), 'demo-mock-idv');
  assert.ok(route, 'www /mock-idv HTTPRoute가 없다');
  assert.deepEqual(route.spec.hostnames, ['www.peaket.example']);
  assert.deepEqual(route.spec.rules[0].matches[0].path, { type: 'PathPrefix', value: '/mock-idv' });
  assert.deepEqual(route.spec.rules[0].backendRefs[0], { group: '', kind: 'Service', name: 'mock-idv', namespace: 'core', port: 18920 });
  const identity = parseYaml(readFileSync(join(REPO, 'deploy/envs/local/demo/identity-svc.yaml'), 'utf8'));
  assert.equal(identity.env.PEAKET_TEST_VERIFICATION_URL, `${demoOrigins().www}/mock-idv/verify`);
  const web = parseYaml(readFileSync(join(REPO, 'deploy/envs/local/demo/web.yaml'), 'utf8'));
  assert.equal(web.env.PEAKET_TEST_VERIFICATION_URL, `${demoOrigins().www}/mock-idv/verify`);
});

test('LOCAL-LOGIN ② 웹 파드는 실제 소셜 로그인 설정과 모의 제공자 사용자 매핑을 받는다', async () => {
  const web = parseYaml(readFileSync(join(REPO, 'deploy/envs/local/demo/web.yaml'), 'utf8'));
  const env = web.env ?? {};
  assert.equal(env.PEAKET_WEB_ORIGIN, demoOrigins().www);
  assert.equal(env.PEAKET_COOKIE_DOMAIN, 'peaket.example');
  assert.equal(env.PEAKET_IDENTITY_GRPC, 'identity-svc.core.svc.cluster.local:50051');
  assert.equal(env.PEAKET_FAN_TOKEN_JWKS_URL, 'http://identity-svc.core.svc.cluster.local:8080/internal/jwks/fan.json');
  assert.equal(env.PEAKET_TOKEN_ISSUER, 'https://identity.peaket.example');
  const { CLIENT } = await import('../../apps/web/scripts/mock-oidc.mjs');
  const secret = secretNamed('demo-web');
  assert.ok(secret, 'demo-web Secret이 없다');
  assert.equal(Buffer.from(secret.stringData.PEAKET_WEB_AUTH_SECRET ?? '', 'base64').length, 32, '웹 앱 서버 비밀은 32바이트 base64다');
  for (const p of ['kakao', 'naver', 'google']) {
    const up = p.toUpperCase();
    assert.equal(env[`PEAKET_OIDC_${up}_CLIENT_ID`], CLIENT[p].id, `${p} 클라이언트 ID`);
    assert.equal(env[`PEAKET_OIDC_${up}_ISSUER`], `http://mock-oidc.web.svc.cluster.local:18900/${p}`, `${p} 내부 발급자`);
    assert.equal(secret.stringData[`PEAKET_OIDC_${up}_CLIENT_SECRET`], CLIENT[p].secret, `${p} 모의 클라이언트 비밀`);
  }
  assert.equal(demoPortEnvOverrides(demoGatewayPorts(19441)).web.PEAKET_WEB_ORIGIN, 'https://www.peaket.example:19441');
});

// ---------- W12S-03 서버 액션 키는 무대마다 만든 값을 Secret으로만(docs/review/plans/W12-ci-sec.md §3) ----------
// 정본: docs/infra.md '로컬 데모의 비밀'(서버 액션 키도 같은 비밀 파일에서 무작위 32바이트로 만들어 웹·파트너가 같은 값을 Secret으로만 받고,
// 오버레이 값 파일에는 굽지 않는다), docs/devops.md §4.4 '시험·데모 값의 꼴과 도구 판' ②.
const SERVER_ACTIONS_ENV = 'NEXT_SERVER_ACTIONS_ENCRYPTION_KEY';
/** 예전 데모 상수(공개된 값). 글자 그대로 두지 않고 문구 조각을 이어 그 자리에서 base64로 만든다(계획 §3 첫 줄) */
const OLD_DEMO_KEY = Buffer.from(`${['peaket', 'demo', 'server', 'actions', 'key'].join('-')}--`).toString('base64');

test('W12S-03 ① demoSecrets의 demo-web·demo-partner(네임스페이스 web)가 입력 keys.serverActionsKey를 그대로 싣는다', () => {
  // 시험 값은 실행 때 무작위로 만든다(예전 상수와도 다르다)
  const serverActionsKey = randomBytes(32).toString('base64');
  assert.notEqual(serverActionsKey, OLD_DEMO_KEY);
  const secrets = demoSecrets({ keys: { ...demoSecretKeys(), serverActionsKey }, bootstrap: { version: 1, accounts: [], promoters: [] } });
  const webNamespace = DEMO_WORKLOADS.find((w) => w.name === 'web')?.namespace;
  const partnerNamespace = DEMO_WORKLOADS.find((w) => w.name === 'partner')?.namespace;
  assert.equal(webNamespace, 'web', 'web 워크로드의 네임스페이스');
  assert.equal(partnerNamespace, 'web', 'partner 워크로드의 네임스페이스');
  for (const [name, namespace] of [['demo-web', webNamespace], ['demo-partner', partnerNamespace]]) {
    const s = secrets.find((o) => o.metadata?.name === name);
    assert.ok(s, `데모 Secret ${name}이 없다`);
    assert.equal(s.kind, 'Secret', `${name}의 종류`);
    assert.equal(s.metadata.namespace, namespace, `${name}의 네임스페이스(워크로드와 같아야 envFrom으로 읽는다)`);
    assert.equal(s.stringData?.[SERVER_ACTIONS_ENV], serverActionsKey, `${name}의 ${SERVER_ACTIONS_ENV}가 입력 keys.serverActionsKey가 아니다`);
  }
});

test('W12S-03 ② demo-objects 모듈이 예전 데모 상수 DEMO_SERVER_ACTIONS_KEY를 내놓지 않는다', async () => {
  const mod = await import('./demo-objects.mjs');
  assert.equal(Object.hasOwn(mod, 'DEMO_SERVER_ACTIONS_KEY'), false, 'DEMO_SERVER_ACTIONS_KEY가 아직 있다(무대마다 만든 값을 쓴다)');
  // 이름만 바꿔 같은 값을 내놓아도 안 된다
  const same = Object.entries(mod).filter(([, v]) => v === OLD_DEMO_KEY).map(([k]) => k);
  assert.deepEqual(same, [], `예전 데모 상수 값을 내놓는 이름: ${same.join(', ')}`);
});

test('W12S-03 ③ 데모 오버레이 값 파일의 env에 서버 액션 키가 없고 web·partner는 secretEnvFrom으로 demo-web·demo-partner를 받는다', () => {
  const files = readdirSync(join(REPO, DEMO_OVERLAY_DIR)).filter((f) => f.endsWith('.yaml'));
  assert.equal(files.length, DEMO_WORKLOADS.length, `${DEMO_OVERLAY_DIR}의 값 파일 수`);
  const withKey = [];
  for (const f of files) {
    const values = parseYaml(readFileSync(join(REPO, DEMO_OVERLAY_DIR, f), 'utf8'));
    if (values?.env && Object.hasOwn(values.env, SERVER_ACTIONS_ENV)) withKey.push(f);
  }
  assert.deepEqual(withKey, [], `값 파일 env에 ${SERVER_ACTIONS_ENV}가 있다(Secret으로만 준다): ${withKey.join(', ')}`);
  const web = parseYaml(readFileSync(join(REPO, DEMO_OVERLAY_DIR, 'web.yaml'), 'utf8'));
  const partner = parseYaml(readFileSync(join(REPO, DEMO_OVERLAY_DIR, 'partner.yaml'), 'utf8'));
  assert.equal(web.secretEnvFrom, 'demo-web', 'web 오버레이의 secretEnvFrom');
  assert.equal(partner.secretEnvFrom, 'demo-partner', 'partner 오버레이의 secretEnvFrom');
});

test('W12S-03 ④ 예전 데모 상수 값이 오버레이 폴더·데모 이미지 Dockerfile·데모 도구 원본에 남지 않는다', () => {
  const files = [
    ...readdirSync(join(REPO, DEMO_OVERLAY_DIR)).map((f) => `${DEMO_OVERLAY_DIR}/${f}`),
    'apps/web/Dockerfile',
    'apps/partner/Dockerfile',
    ...readdirSync(join(REPO, 'tools', 'local')).filter((f) => f.endsWith('.mjs') && !f.endsWith('.test.mjs')).map((f) => `tools/local/${f}`),
  ];
  assert.ok(files.length > DEMO_WORKLOADS.length + 2, `볼 파일이 너무 적다: ${files.length}`);
  const unpadded = OLD_DEMO_KEY.replace(/=+$/, '');
  const hits = files.filter((f) => readFileSync(join(REPO, f), 'utf8').includes(unpadded));
  assert.deepEqual(hits, [], `예전 데모 상수 값이 남은 파일: ${hits.join(', ')}`);
});

// ─── F-06-1 RECLASS 남은 몫(계획 docs/review/plans/F-06-1.md §12.3 ①~③·§12.5, ADR-0421 결정 4) ───
// 알림 kind 한 줄기(identity 사건 → Kafka → core 알림, 병합 통지 gRPC)가 데모 무대에서 늘 갖춰야 하는 값을 무대 없이 본다.
// 차트 값은 demo 명령(cluster.mjs demo)과 같은 차례로 겹친다: 차트 기본 → deploy/workloads/<이름>/values.yaml → 데모 오버레이.

/** Helm 값 겹치기: 맵은 칸마다 깊게 합치고, 목록·글·수는 뒤 값이 이긴다. null은 그 칸을 지운다 */
function helmMerge(base, over) {
  if (over === undefined) return base;
  if (!isMap(base) || !isMap(over)) return over;
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) {
    if (v === null) delete out[k];
    else out[k] = helmMerge(base[k], v);
  }
  return out;
}
const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
/** demo가 워크로드 하나에 넘기는 최종 차트 값 */
function demoChartValues(workload) {
  const layers = [join(REPO, 'deploy', 'charts', 'peaket-service', 'values.yaml'), join(REPO, 'deploy', 'workloads', workload, 'values.yaml'), join(REPO, DEMO_OVERLAY_DIR, `${workload}.yaml`)];
  return layers.filter((f) => existsSync(f)).reduce((acc, f) => helmMerge(acc, parseYaml(readFileSync(f, 'utf8')) ?? {}), {});
}

test('I-T34 ② 데모 Kafka 토픽에 identity.login-methods-changed·identity.accounts-merged가 있고 v1 무대 목록은 그대로다', () => {
  const topics = demoTopics();
  for (const topic of ['identity.login-methods-changed', 'identity.accounts-merged']) {
    assert.ok(topics.includes(topic), `데모 토픽에 ${topic}가 없다(로컬 Kafka는 토픽 자동 생성을 끈다, 계획 §12.3 ②)`);
    assert.ok(!V1_KAFKA_TOPICS.includes(topic), `v1 무대 목록(V1_KAFKA_TOPICS)에 ${topic}를 더했다(데모 목록에만 더한다)`);
  }
  for (const topic of V1_KAFKA_TOPICS) assert.ok(topics.includes(topic), `데모 토픽에서 v1 무대 토픽 ${topic}가 빠졌다`);
  assert.equal(new Set(topics).size, topics.length, '데모 토픽이 겹친다');
  // demo는 토픽마다 kafkaTopicArgs로 만들기 인자를 짓는다(cluster.mjs demoKafka). 데모 토픽 모두에 인자가 나와야 무대에 실제로 생긴다
  for (const topic of topics) {
    const args = kafkaTopicArgs(topic);
    assert.equal(args[args.indexOf('--topic') + 1], topic, `${topic}의 만들기 인자`);
    assert.ok(args.includes('--if-not-exists'), `${topic}를 두 번 만들 때 실패한다`);
  }
});

test('N-T23 ⑦ 데모 core-svc 워크로드는 gRPC 50051을 서비스 포트로 연다', () => {
  // demo-status·안내가 보는 데모 워크로드 표: gRPC를 여는 다른 서비스(identity·ticket·trust)와 같은 꼴로 적는다
  const core = DEMO_WORKLOADS.find((w) => w.name === 'core-svc');
  assert.ok(core, 'DEMO_WORKLOADS에 core-svc가 없다');
  assert.deepEqual((core.extraPorts ?? []).filter((p) => p.name === 'grpc'), [{ name: 'grpc', port: 50051 }], 'DEMO_WORKLOADS core-svc 줄에 grpc 50051이 없다(계획 §12.5)');
  // demo가 차트에 넘기는 값도 같은 포트를 Service·컨테이너 포트로 연다(차트 peaket.extraPorts)
  const values = demoChartValues('core-svc');
  assert.ok((values.service?.extraPorts ?? []).some((p) => p.name === 'grpc' && Number(p.port) === 50051), `core-svc 차트 값의 service.extraPorts에 grpc 50051이 없다: ${JSON.stringify(values.service?.extraPorts)}`);
  // core가 듣는 업무 gRPC 포트(PEAKET_GRPC_PORT, 없으면 공용 설정 기본 50051)와 identity가 병합 확인·병합 통지에 부르는 주소의 포트가 같다
  const listen = values.env?.PEAKET_GRPC_PORT ?? values.service?.env?.PEAKET_GRPC_PORT ?? '50051';
  assert.equal(String(listen), '50051');
  assert.equal(demoChartValues('identity-svc').env?.PEAKET_CORE_GRPC_URL, 'core-svc.core.svc.cluster.local:50051');
});

test('I-T34 ③ 데모 identity 값은 Outbox 릴레이를 켠다', () => {
  const values = demoChartValues('identity-svc');
  const relay = values.outboxRelay ?? {};
  assert.equal(relay.enabled, true, '데모 identity 값의 outboxRelay.enabled가 참이 아니다(identity 사건이 Kafka로 나가지 않는다, 계획 §12.3 ①)');
  assert.equal(relay.replicas, 1, '데모 릴레이 복제 수(계획 §12.3 ①: 복제 1)');
  assert.ok((relay.command ?? []).some((a) => String(a).endsWith('dist/relay.js')), `릴레이 명령이 dist/relay.js가 아니다: ${JSON.stringify(relay.command)}`);
  // 릴레이 파드가 envFrom으로 받는 Secret은 데모가 core 네임스페이스에 만드는 것뿐이다(운영 이름 identity-svc-relay-secrets는 데모에 없다)
  const coreSecrets = demoSecretsOf().filter((s) => s.metadata.namespace === 'core');
  const refs = [values.secretEnvFrom, relay.secretEnvFrom].filter((r) => typeof r === 'string' && r !== '');
  for (const ref of refs) assert.ok(coreSecrets.some((s) => s.metadata.name === ref), `릴레이가 받는 Secret ${ref}를 데모가 만들지 않는다`);
  // 릴레이가 시작에 요구하는 주소 넷(packages/platform relay-process loadOutboxRelayProcessConfig의 셋, identity 정비 일이 쓰는 서비스 역할 DB
  // PEAKET_DATABASE_URL, docs/data.md §2 '정비 역할이 도는 일과 권한')이 값이나 그 Secret에 있다. PEAKET_POD는 차트가 준다
  const provided = new Map([
    ...Object.entries(values.env ?? {}),
    ...Object.entries(relay.env ?? {}),
    ...refs.flatMap((ref) => Object.entries(coreSecrets.find((s) => s.metadata.name === ref)?.stringData ?? {})),
  ]);
  for (const name of ['PEAKET_OUTBOX_DATABASE_URL', 'PEAKET_MAINTENANCE_DATABASE_URL', 'PEAKET_KAFKA_BROKERS', 'PEAKET_DATABASE_URL']) {
    const v = provided.get(name);
    assert.ok(typeof v === 'string' && v.trim() !== '', `데모 identity 릴레이에 ${name}가 없다`);
  }
  assert.match(provided.get('PEAKET_KAFKA_BROKERS'), /^[a-z0-9.-]+:\d+(,[a-z0-9.-]+:\d+)*$/, 'PEAKET_KAFKA_BROKERS는 호스트:포트 목록이다');
  assert.match(provided.get('PEAKET_OUTBOX_DATABASE_URL'), /\/peaket_demo_identity(\?|$)/, '릴레이 Outbox 주소가 데모 identity DB가 아니다');
});

// CIFIX-ql-2026-12-08: 비밀 파일의 notify.sms.webhookSecret은 Secrets Manager에 넣는 값과 같은 SHA1(secret) 소문자 hex 40자다
// (notify §4.9.3, 런북 F-06-6 §5 단계 4·§6). 무대는 그 값을 그대로 옮기고 SHA-1을 계산하지 않는다(CodeQL 알림 #46, 계획 3절 A-1)
test('W4CI5 ④ CIFIXQL ② 데모 무대는 비밀 파일의 SHA1(secret) hex를 core 환경에 그대로 옮기고, hex 40자가 아닌 값은 값을 싣지 않은 오류로 멈춘다', () => {
  const sms = (webhookSecret) => ({ sms: { apiKey: 'k', apiSecret: 's', senderNumber: '01012345678', webhookSecret, ratePerSec: 20 } });
  // ㉮ 소문자 hex 40자는 같은 값으로 간다(다시 해시하지 않는다)
  for (const hex of [randomBytes(20).toString('hex'), '0123456789abcdef0123456789abcdef01234567']) {
    assert.equal(demoNotifyEnv(sms(hex)).PEAKET_NOTIFY_SMS_WEBHOOK_SECRET, hex);
  }
  // ㉯ 원래 비밀 꼴(base64url 43자)·대문자 hex·39자·41자·hex 밖 글자는 던진다. 오류 문구에 값은 없고 칸 이름·SHA1·런북 위치가 있다
  const bad = [
    randomBytes(32).toString('base64url'),
    randomBytes(20).toString('hex').toUpperCase().replace(/^[0-9]/, 'A'),
    randomBytes(20).toString('hex').slice(0, 39),
    `${randomBytes(20).toString('hex')}a`,
    `${randomBytes(20).toString('hex').slice(0, 39)}g`,
  ];
  for (const value of bad) {
    assert.throws(
      () => demoNotifyEnv(sms(value)),
      (e) => {
        assert.ok(e instanceof Error, String(e));
        assert.ok(!e.message.includes(value), `오류 문구에 비밀 값이 들어갔다: ${e.message.replace(value, '<값>')}`);
        assert.match(e.message, /notify\.sms\.webhookSecret/);
        assert.match(e.message, /SHA1/);
        assert.match(e.message, /F-06-6/);
        return true;
      },
      `hex 40자가 아닌 값(길이 ${value.length})을 받았다`,
    );
  }
  // ㉰ 키가 없거나 빈 글자면 칸을 만들지 않는다(core가 fail-closed로 멈춘다, TRW5-03)
  assert.equal('PEAKET_NOTIFY_SMS_WEBHOOK_SECRET' in demoNotifyEnv({ sms: { apiKey: 'k' } }), false);
  assert.equal('PEAKET_NOTIFY_SMS_WEBHOOK_SECRET' in demoNotifyEnv(sms('')), false);
});

// ---------- LCH-150 T1: kind 데모에 image-worker·로컬 S3 대역 붙이기 ----------
// 정본: docs/BUILD_ORDER.md LCH-150 줄 남은 T1, 계획 docs/review/plans/F-10-2.md E5·E6, docs/infra.md §3 로컬 데모 무대,
// docs/data.md §1 S3 이미지, docs/security/asvs/catalog-review.md 5.4.3·16.5.3.
// 구현 전에는 데모 오버레이·스캐너 객체·순수 함수가 없어 실패한다.

test('LCH150 ① image-worker 데모 오버레이가 core-svc 이미지를 재사용하고 core-svc에서만 50051로 들어오게 병합된다', () => {
  const file = join(REPO, DEMO_OVERLAY_DIR, 'image-worker.yaml');
  assert.ok(existsSync(file), `${DEMO_OVERLAY_DIR}/image-worker.yaml이 없다`);
  const raw = parseYaml(readFileSync(file, 'utf8'));
  assert.equal(raw.name, 'image-worker', '오버레이 name');
  assert.equal(raw.image?.repository, 'peaket/core-svc', '이미지는 peaket/core-svc:demo를 재사용한다(새 빌드 이미지 아님)');
  assert.equal(raw.image?.tag, 'demo', '이미지 태그');
  assert.equal(raw.image?.pullPolicy, 'Never', 'pullPolicy');
  assert.equal(raw.env?.PEAKET_ENV, 'local', 'top-level PEAKET_ENV(차트 image helper가 요구)');
  assert.equal(raw.secretEnvFrom, undefined, 'DB·Kafka·Redis Secret을 받지 않는다');
  assert.doesNotMatch(readFileSync(file, 'utf8'), /DATABASE_URL|KAFKA|REDIS/i, '오버레이에 금지 자격 증명 이름이 있다');
  const values = demoChartValues('image-worker');
  assert.equal(values.name, 'image-worker');
  assert.equal(values.image?.repository, 'peaket/core-svc', '병합 이미지 저장소');
  assert.equal(values.image?.tag, 'demo');
  assert.equal(values.image?.pullPolicy, 'Never');
  assert.equal(values.env?.PEAKET_ENV, 'local');
  assert.equal(values.service?.enabled, true, 'image-worker를 올린다');
  assert.equal(values.service?.replicas, 1, '복제 수');
  assert.equal(values.service?.port, 50051, '업무 gRPC 포트 50051을 그대로 쓴다(mesh-policies MG-11)');
  assert.deepEqual(values.service?.command, ['node', 'dist/image-worker/main.js'], '다른 진입점');
  assert.equal(values.service?.env?.PEAKET_GRPC_PORT, '50051', 'gRPC 포트');
  assert.equal(values.service?.env?.PEAKET_IMAGE_BUCKET, 'peaket-image', '버킷');
  assert.equal(values.service?.env?.PEAKET_IMAGE_S3_ENDPOINT, 'http://aws.peaket-local.svc.cluster.local:5000', 'moto S3 endpoint');
  assert.equal(values.service?.env?.PEAKET_IMAGE_S3_REGION, 'ap-northeast-2', '리전');
  assert.equal(values.service?.env?.PEAKET_IMAGE_CONCURRENCY, '1', '동시 처리 1');
  assert.equal(String(values.service?.env?.PEAKET_IMAGE_SCAN_WAIT_MS), '5000', '로컬 스캔 태그 대기 시한');
  assert.equal(values.secretEnvFrom ?? '', '', '병합 값에도 Secret envFrom이 없다');
  for (const key of Object.keys({ ...(values.env ?? {}), ...(values.service?.env ?? {}) })) {
    assert.doesNotMatch(key, /DATABASE_URL|KAFKA|REDIS/i, `image-worker 환경 값 ${key}가 금지 이름이다`);
  }
  assert.equal(values.service?.networkPolicy?.enabled, true, '들어오는 곳을 좁히는 NetworkPolicy');
  assert.deepEqual(values.service?.networkPolicy?.appFromPodLabels, { 'app.kubernetes.io/name': 'core-svc' }, 'core-svc 파드만 50051로 들어온다');
  const egress = values.service?.networkPolicy?.egress ?? {};
  assert.equal(egress.publicHttps, false, '공인 HTTPS는 열지 않는다');
  assert.ok(
    (egress.internal ?? []).some((r) => (r.namespaces ?? []).includes('peaket-local') && r.podLabels?.app === 'aws' && (r.ports ?? []).includes(5000)),
    'peaket-local/aws:5000 egress가 있다',
  );
  assert.ok((egress.internal ?? []).some((r) => (r.cidrs ?? []).includes('10.20.0.0/16') && (r.ports ?? []).includes(443)), 'S3 VPC 443 egress가 있다');
});

test('LCH150 ② core-svc 데모 오버레이가 image-worker gRPC와 로컬 moto S3·버킷을 가리킨다', () => {
  const file = join(REPO, DEMO_OVERLAY_DIR, 'core-svc.yaml');
  const text = readFileSync(file, 'utf8');
  const raw = parseYaml(text);
  const env = raw.env ?? {};
  assert.equal(env.PEAKET_IMAGE_GRPC_URL, 'image-worker.core.svc.cluster.local:50051', 'core-svc가 image-worker gRPC를 본다');
  assert.equal(env.PEAKET_IMAGE_BUCKET, 'peaket-image', '이미지 버킷');
  assert.equal(env.PEAKET_IMAGE_S3_ENDPOINT, 'http://aws.peaket-local.svc.cluster.local:5000', '로컬 S3(moto) endpoint');
  assert.equal(env.PEAKET_IMAGE_S3_REGION, 'ap-northeast-2', 'S3 리전');
  assert.equal(env.PEAKET_IMAGE_STORE_DIR, undefined, 'S3를 쓰므로 개발용 폴더를 가리키지 않는다');
  assert.doesNotMatch(text, /127\.0\.0\.1:59999/, 'image-worker가 없는 59999 자리 표시자가 남아 있다');
  assert.equal(raw.secretEnvFrom, 'demo-core', 'core-svc Secret은 demo-core 하나다');
});

test('LCH150 ③ 데모 moto·버킷·정리 목록이 deploy/local/aws.yaml과 순수 함수로 고정된다', () => {
  assert.equal(demoObjects.DEMO_LOCAL_NAMESPACE, 'peaket-local', 'moto 네임스페이스');
  assert.equal(demoObjects.DEMO_IMAGE_BUCKET, 'peaket-image', '이미지 버킷 이름');
  assert.equal(demoObjects.DEMO_IMAGE_S3_ENDPOINT, 'http://aws.peaket-local.svc.cluster.local:5000', 'moto Service 주소');
  assert.equal(demoObjects.DEMO_IMAGE_S3_REGION, 'ap-northeast-2', '리전');
  assert.deepEqual(demoObjects.DEMO_CLEANUP_NAMESPACES, [...DEMO_NAMESPACES, 'peaket-local'], '데모 정리 네임스페이스는 여섯 + peaket-local');
  assert.equal(demoObjects.demoLocalNamespace?.()?.metadata?.name, 'peaket-local', 'peaket-local Namespace 객체');
  assert.equal(demoObjects.demoLocalNamespace?.()?.kind, 'Namespace');
  // moto 배포 원본: demo가 적용하는 deploy/local/aws.yaml의 Service·Deployment가 상수와 같다
  const awsDocs = readFileSync(join(REPO, 'deploy/local/aws.yaml'), 'utf8').split(/\r?\n---\r?\n/);
  const aws = parseYaml(awsDocs[0]);
  const dep = parseYaml(awsDocs[1] ?? '');
  assert.equal(aws.kind, 'Service');
  assert.equal(aws.metadata?.name, demoObjects.DEMO_MOTO?.service, 'Service 이름');
  assert.equal(aws.metadata?.namespace, demoObjects.DEMO_LOCAL_NAMESPACE, 'Service 네임스페이스');
  assert.equal(aws.spec?.ports?.[0]?.port, demoObjects.DEMO_MOTO?.port, 'Service 포트');
  assert.deepEqual(aws.spec?.selector, { app: 'aws' }, 'moto Service 셀렉터');
  assert.equal(dep.kind, 'Deployment');
  assert.equal(dep.metadata?.name, demoObjects.DEMO_MOTO?.deployment, 'Deployment 이름');
  assert.equal(dep.metadata?.namespace, demoObjects.DEMO_LOCAL_NAMESPACE, 'Deployment 네임스페이스');
  assert.equal(dep.spec?.template?.metadata?.labels?.app, 'aws', 'moto 파드 라벨(image-worker egress가 겨눈다)');
  const image = dep.spec?.template?.spec?.containers?.[0]?.image;
  assert.equal(image, demoObjects.DEMO_MOTO?.image, 'moto 이미지');
  assert.ok(V1_PRELOAD_IMAGES.includes(image), `${image}가 V1_PRELOAD_IMAGES에 없다`);
  assert.equal(demoObjects.DEMO_MOTO?.manifest, 'deploy/local/aws.yaml', 'moto 적용 원본');
  // 버킷 만들기 명령은 moto 파드 안에서 PUT하고 이미 있음(409)을 성공으로 본다
  const args = demoObjects.demoS3BucketEnsureArgs?.();
  assert.ok(Array.isArray(args), 'demoS3BucketEnsureArgs가 없다');
  assert.deepEqual(args.slice(0, 7), ['-n', 'peaket-local', 'exec', 'deploy/aws', '--', 'python', '-c'], 'kubectl exec 인자');
  assert.match(args.at(-1), /127\.0\.0\.1:5000\/peaket-image/, 'moto 로컬 주소와 버킷');
  assert.match(args.at(-1), /PUT/i, '버킷 PUT');
  assert.match(args.at(-1), /409/, '이미 있음(409)을 성공으로 본다');
  assert.throws(() => demoObjects.demoS3BucketEnsureArgs('Bad_Bucket'), /버킷|bucket/i, '잘못된 버킷 이름을 받지 않는다');
  assert.equal(demoObjects.demoS3BucketEnsureArgs('other-bucket').at(-1).includes('other-bucket'), true, '버킷 이름 인자');
});

test('LCH150 ④ 데모 모의 스캐너 ConfigMap·Deployment는 DB·Kafka·Redis 비밀 없이 100ms 주기로 뜬다', () => {
  const script = readFileSync(join(REPO, 'tools', 'local', 'mock-malware-scanner.mjs'), 'utf8');
  const list = demoObjects.demoMockScannerObjects?.(script);
  assert.ok(Array.isArray(list), 'demoMockScannerObjects가 없다');
  const cm = list.find((o) => o.kind === 'ConfigMap');
  const dep = list.find((o) => o.kind === 'Deployment');
  assert.ok(cm && dep, 'ConfigMap과 Deployment가 있다');
  assert.equal(cm.metadata.name, demoObjects.DEMO_MOCK_SCANNER?.configMap, 'ConfigMap 이름');
  assert.equal(cm.metadata.namespace, 'core', 'ConfigMap 네임스페이스');
  assert.equal(Object.keys(cm.data ?? {}).sort().join(','), 'mock-malware-scanner.mjs', 'ConfigMap 키 하나에 스크립트를 싣는다');
  assert.equal(cm.data['mock-malware-scanner.mjs'], script, 'ConfigMap에 저장소 스크립트 원문을 싣는다');
  assert.equal(dep.metadata.name, demoObjects.DEMO_MOCK_SCANNER?.name, 'Deployment 이름');
  assert.equal(dep.metadata.namespace, 'core', 'Deployment 네임스페이스(데모 네임스페이스 정리에 함께 든다)');
  assert.deepEqual(dep.spec?.selector?.matchLabels, dep.spec?.template?.metadata?.labels, '셀렉터와 파드 라벨');
  assert.equal(dep.spec?.replicas, 1, '복제 수 1');
  const pod = dep.spec?.template?.spec;
  assert.equal(pod?.automountServiceAccountToken, false, '서비스 계정 토큰을 붙이지 않는다');
  assert.equal(pod?.volumes?.some((v) => v.configMap?.name === cm.metadata.name), true, 'ConfigMap 볼륨');
  const c = pod?.containers?.[0];
  assert.ok(c, '컨테이너');
  assert.equal(c.image, 'peaket/core-svc:demo', 'core-svc 이미지의 node를 재사용한다');
  assert.equal(c.imagePullPolicy, 'Never', 'pullPolicy Never');
  assert.equal(c.command?.[0], 'node', 'node로 실행');
  assert.equal(c.command?.[1], '/scripts/mock-malware-scanner.mjs', 'ConfigMap 마운트 경로의 스크립트');
  for (const part of ['--endpoint', demoObjects.DEMO_IMAGE_S3_ENDPOINT, '--bucket', 'peaket-image', '--watch', '--interval-ms', String(demoObjects.DEMO_MOCK_SCANNER?.intervalMs)]) {
    assert.ok(c.command?.includes(part), `스캐너 명령에 ${part}가 없다: ${JSON.stringify(c.command)}`);
  }
  assert.ok(Number(demoObjects.DEMO_MOCK_SCANNER?.intervalMs) >= 1 && Number(demoObjects.DEMO_MOCK_SCANNER?.intervalMs) < 1000, 'watch 간격이 기본 1초보다 짧다');
  assert.ok((c.args ?? []).length === 0, 'args가 아니라 command에 인자를 싣는다');
  const mount = (c.volumeMounts ?? []).find((m) => m.mountPath === '/scripts');
  assert.ok(mount, '/scripts 마운트');
  assert.equal(mount.readOnly, true, '스크립트 마운트는 읽기 전용');
  assert.equal(c.securityContext?.readOnlyRootFilesystem, true, '읽기 전용 루트');
  assert.equal(c.securityContext?.allowPrivilegeEscalation, false, '권한 상승 금지');
  assert.equal(pod?.securityContext?.runAsNonRoot, true, '비루트');
  assert.equal(c.envFrom, undefined, 'Secret envFrom이 없다');
  assert.doesNotMatch(JSON.stringify(dep), /DATABASE_URL|KAFKA_|REDIS_/i, 'DB·Kafka·Redis 이름이 없다');
  assert.doesNotMatch(JSON.stringify(list), /BEGIN (?:RSA |EC )?PRIVATE KEY|Bearer\s+/, '개인 키·Bearer 토큰이 없다');
  // 워크로드 표와 이미지 매핑: image-worker는 core-svc 이미지를 재사용한다
  const iw = DEMO_WORKLOADS.find((w) => w.name === 'image-worker');
  assert.ok(iw, 'DEMO_WORKLOADS에 image-worker가 없다');
  assert.equal(iw.namespace, 'core', 'image-worker 네임스페이스');
  assert.equal(iw.port, 50051, 'image-worker 포트');
  assert.equal(iw.replicas, 1, 'image-worker 복제 수');
  assert.equal(demoObjects.DEMO_IMAGES['image-worker'], 'peaket/core-svc:demo', 'image-worker 이미지는 core-svc와 같다');
  assert.equal(demoObjects.DEMO_IMAGES['image-worker'], demoObjects.DEMO_IMAGES['core-svc'], 'core-svc 이미지 재사용');
});

test('LCH150-T2 ③ [F-07-10] 이미지 출처 파드는 S3 자격 증명·비밀·서비스 계정 토큰 없이 읽기 전용으로 뜬다', () => {
  const script = readFileSync(join(REPO, 'tools', 'local', 'demo-image-origin.mjs'), 'utf8');
  const list = demoObjects.demoImageOriginObjects(script);
  const [cm, dep, svc] = ['ConfigMap', 'Deployment', 'Service'].map((kind) => list.find((o) => o.kind === kind));
  assert.deepEqual(cm.data, { 'demo-image-origin.mjs': script }, 'ConfigMap에 저장소 스크립트 원문만 싣는다');
  // 파드에는 이 파일 하나만 있으므로 상대 경로 가져오기가 있으면 뜨지 않는다
  assert.doesNotMatch(script, /from\s+['"]\.|import\(/, '스크립트가 다른 파일을 가져온다');
  for (const o of list) assert.equal(o.metadata.namespace, 'core', `${o.kind} 네임스페이스`);
  const pod = dep.spec.template.spec;
  const [c] = pod.containers;
  assert.deepEqual(dep.spec.selector.matchLabels, dep.spec.template.metadata.labels);
  assert.deepEqual(svc.spec.selector, dep.spec.template.metadata.labels, 'Service가 파드를 고른다');
  assert.equal(svc.metadata.name, 'demo-image-origin');
  assert.deepEqual(svc.spec.ports, [{ name: 'http', port: 8080, targetPort: 8080 }]);
  assert.equal(svc.spec.type, undefined, '클러스터 밖으로 따로 열지 않는다');
  assert.equal(c.image, 'peaket/core-svc:demo');
  assert.equal(c.imagePullPolicy, 'Never');
  assert.deepEqual(c.command, ['node', '/scripts/demo-image-origin.mjs', '--endpoint', 'http://aws.peaket-local.svc.cluster.local:5000', '--bucket', 'peaket-image', '--host', '0.0.0.0', '--port', '8080']);
  assert.deepEqual(c.env, [{ name: 'PEAKET_ENV', value: 'local' }], '환경 값은 환경 이름 하나다');
  assert.equal(c.envFrom, undefined, 'Secret을 받지 않는다');
  assert.equal(pod.automountServiceAccountToken, false);
  assert.equal(pod.securityContext.runAsNonRoot, true);
  assert.equal(c.securityContext.readOnlyRootFilesystem, true);
  assert.equal(c.securityContext.allowPrivilegeEscalation, false);
  assert.equal(c.volumeMounts.every((m) => m.readOnly), true);
  assert.throws(() => demoObjects.demoImageOriginObjects(' '), TypeError);
});

// 배포 단위 기본 값은 ExternalSecret을 켜지만(판매 자격 명단 파일 확인 키, ADR-0471 결정 3) 로컬에는 비밀 보관소가 없다.
// 켠 채 두면 차트가 환경 이름을 요구하며 렌더를 멈춘다. PEAKET_ENV가 local이라 키가 없어도 고정 시험 키로 뜬다(결정 4).
test('HOT-250 로컬 데모 core-svc는 ExternalSecret 없이 demo-core만 받는다', () => {
  const values = demoChartValues('core-svc');
  assert.equal(values.externalSecret?.enabled, false, '데모 core-svc가 ExternalSecret을 만든다');
  assert.equal(values.secretEnvFrom, 'demo-core');
  assert.equal(values.env?.PEAKET_ENV, 'local');
});

test('F-07-15 J-T32 ⑤ 데모 ops-svc가 부르는 payment 주소는 합본 Service가 실제로 여는 포트다', () => {
  // 차트가 마지막에 쓰는 칸은 service.env다. 기본 값(http://payment-svc:8080)은 데모 core 네임스페이스에서 풀리지 않아
  // 미수금 목록·정산 브리프·조정 요청이 모두 503이었다(docs/review/browser-check/F-07-15/scr049-cause-2026-12-24.md)
  const values = demoChartValues('ops-svc');
  const url = new URL(String(values.service?.env?.PEAKET_PAYMENT_HTTP_URL ?? values.env?.PEAKET_PAYMENT_HTTP_URL));
  assert.equal(url.hostname, 'bundle.purchase.svc.cluster.local');
  const payment = (demoChartValues('bundle').service?.extraPorts ?? []).find((p) => p.name === 'payment');
  assert.ok(payment, '합본 Service에 payment 포트가 없다');
  assert.equal(Number(url.port), Number(payment.port));
});

test('F-06-3 BC-14 데모 합본의 payment-svc·purchase-svc와 ops-svc가 같은 내부 토큰을 받는다', () => {
  // payment가 승인 적용 때 ops의 승인 업무를 이 토큰으로 되묻는다. 없으면 403이라 승인이 FAILED로 끝난다
  const ops = secretNamed('demo-ops')?.stringData?.PEAKET_INTERNAL_TOKEN;
  assert.ok(ops, 'demo-ops에 내부 토큰이 없다');
  for (const svc of ['payment-svc', 'purchase-svc']) {
    const lines = String(secretNamed('demo-bundle-env')?.stringData?.[`${svc}.env`] ?? '').split('\n');
    assert.ok(lines.includes(`PEAKET_INTERNAL_TOKEN=${ops}`), `${svc}.env의 내부 토큰이 ops-svc와 다르거나 없다`);
  }
});

test('LCH-080 데모 구매 서버는 판 파일이 없는 회차의 좌석맵을 core-svc에서 읽는다', () => {
  const lines = String(secretNamed('demo-bundle-env')?.stringData?.['purchase-svc.env'] ?? '').split('\n');
  assert.ok(lines.includes('PEAKET_CORE_HTTP_URL=http://core-svc.core.svc.cluster.local:8080'), lines.filter((l) => l.startsWith('PEAKET_CORE')).join());
});
