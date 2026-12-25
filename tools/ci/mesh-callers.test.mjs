// 서비스 코드가 부르는 안쪽 서비스와 메시 허용 표의 대조(D25-7, D-T36, ADR-0285 결정 9). 본보기: tools/ci/kafka-acl.test.mjs.
// 코드가 읽는 주소 환경 값의 이름(PEAKET_<받는 쪽>_HTTP_URL·_JWKS_URL·_GRPC_URL·_GRPC_ADDR)으로 '누가 누구를 부르는가'를 뽑아
// 원천 deploy/platform/mesh/port-allow.yaml과 견준다. 표에 없으면 운영에서 연결이 막히므로 실패한다.
// 노드 프록시는 REST를 포트까지만 거른다(메서드·경로를 모른다). 그래서 D25-7의 네 쌍은 부르는 메서드와 경로를 여기서 못 박는다.
// 실행(저장소 뿌리): node --test tools/ci/mesh-callers.test.mjs
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ALLOW = parse(readFileSync(join(ROOT, 'deploy', 'platform', 'mesh', 'port-allow.yaml'), 'utf8'));
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
/** 주석은 부르는 코드가 아니다 */
const code = (p) => read(p).replace(/\/\*[^]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '');
const walk = (dir) => readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`) : /(?<!\.test)\.(ts|mjs)$/.test(e.name) ? [`${dir}/${e.name}`] : []));

/** 이름만으로 받는 쪽이 드러나지 않는 주소 */
const NAMED = {
  PEAKET_ADMISSION_JWKS_URL: 'queue-svc',
  PEAKET_FAN_TOKEN_JWKS_URL: 'identity-svc',
  PEAKET_STAFF_TOKEN_JWKS_URL: 'identity-svc',
  PEAKET_IDENTITY_FAN_JWKS_URL: 'identity-svc',
  PEAKET_IMAGE_GRPC_URL: 'image-worker',
  PEAKET_WEB_INTERNAL_URL: 'web',
};
const SVC = ['core', 'identity', 'ops', 'payment', 'purchase', 'queue', 'ticket', 'trust'];

/** 원본 글 → [받는 쪽, 'rest' | 'grpc'] 쌍 */
export function targetsIn(text) {
  const out = new Map();
  for (const [name] of text.matchAll(/\bPEAKET_[A-Z0-9_]+_(?:HTTP_URL|JWKS_URL|INTERNAL_URL|GRPC_URL|GRPC_ADDR)\b/g)) {
    const m = /^PEAKET_([A-Z]+)_(?:HTTP_URL|JWKS_URL|GRPC_URL|GRPC_ADDR)$/.exec(name);
    const to = NAMED[name] ?? (m && SVC.includes(m[1].toLowerCase()) ? `${m[1].toLowerCase()}-svc` : m?.[1] === 'SEATMAP' ? 'seatmap-worker' : undefined);
    if (to) out.set(`${to} ${/GRPC/.test(name) ? 'grpc' : 'rest'}`, name);
  }
  return out;
}

/** 릴레이·정비 파드는 서비스와 다른 서비스 계정(<서비스>-outbox-relay)으로 돈다(deploy/charts/peaket-service/templates/outbox-relay.yaml) */
const RELAY_FILES = /\/src\/(?:relay|relay-app|relay-[a-z-]+|maintenance-tasks|modules\/kopis\/adapters\/grpc-reconciled-ledger)\.ts$/;

function usage() {
  const pairs = new Map();
  const add = (from, files) => {
    for (const f of files) for (const [k, name] of targetsIn(code(f))) if (!k.startsWith(`${from} `)) pairs.set(`${from} -> ${k}`, `${f} ${name}`);
  };
  for (const w of Object.keys(ALLOW.workloads)) {
    const dir = existsSync(join(ROOT, 'services', w, 'src')) ? `services/${w}/src` : existsSync(join(ROOT, 'apps', w, 'src')) ? `apps/${w}/src` : undefined;
    if (!dir) continue;
    const files = walk(dir).filter((f) => !f.includes('/jobs/'));
    add(w, files.filter((f) => !RELAY_FILES.test(f)));
    if (files.some((f) => /\/src\/relay\.ts$/.test(f))) add(`${w}-outbox-relay`, files.filter((f) => RELAY_FILES.test(f)));
  }
  return pairs;
}

function allowed(allow = ALLOW) {
  const out = new Set();
  for (const [to, w] of Object.entries(allow.workloads)) {
    for (const from of w.ports?.rest?.callers ?? []) out.add(`${from} -> ${to} rest`);
    for (const s of Object.values(w.ports?.grpc?.services ?? {})) {
      const lists = Array.isArray(s) ? [s] : [s.callers ?? [], ...Object.values(s.methods ?? {})];
      for (const from of lists.flat()) out.add(`${from} -> ${to} grpc`);
    }
  }
  return out;
}

/** 아직 열지 않은 쌍과 까닭. 새로 부르는 코드가 생기면 표를 열거나 여기에 까닭을 적는다(연 뒤에도 남아 있으면 실패한다) */
const KNOWN_CLOSED = {};

const PAIRS = usage();
const missingOf = (pairs, allow) => [...pairs.keys()].filter((p) => !allow.has(p)).sort();

test('D-T36 D25-7 [ASVS v5.0.0-13.1.1] 서비스 코드가 부르는 안쪽 서비스는 모두 메시 허용 표에 있거나 까닭을 적은 목록에 있다', () => {
  const pairs = PAIRS;
  assert.ok(pairs.size >= 40, `뽑은 쌍 ${pairs.size}개`);
  assert.deepEqual(missingOf(pairs, allowed()), Object.keys(KNOWN_CLOSED).sort(), '운영에서 막힐 호출이다. port-allow.yaml에 더하거나 KNOWN_CLOSED에 까닭을 적는다');
  for (const [p, why] of Object.entries(KNOWN_CLOSED)) assert.ok(why.length >= 10, `${p}: 까닭이 없다`);
});

test('D-T36 ADR-0560 공연예술통합전산망 원장 읽기는 릴레이만 조립한다(서비스 파드의 호출로 세지 않는 근거)', () => {
  assert.match(code('services/core-svc/src/relay.ts'), /assembleKopisWiring\(/);
  const users = walk('services/core-svc/src').filter((f) => /(?<!function )assembleKopisWiring\(/.test(code(f)));
  assert.deepEqual(users, ['services/core-svc/src/relay.ts']);
});

/** ADR-0560이 릴레이에 연 쌍. 하나씩 빼면 막힌 호출로 알려야 한다 */
test('D-T36 ADR-0560 릴레이가 부르는 열 쌍과 core-svc → web은 열려 있고, 안쪽 서비스를 부르지 않는 릴레이는 표에 없다', () => {
  const relayPairs = [...PAIRS.keys()].filter((p) => p.includes('-outbox-relay ->')).sort();
  assert.deepEqual(relayPairs, [
    'core-svc-outbox-relay -> ops-svc rest',
    'core-svc-outbox-relay -> payment-svc grpc',
    'core-svc-outbox-relay -> purchase-svc grpc',
    'core-svc-outbox-relay -> purchase-svc rest',
    'payment-svc-outbox-relay -> core-svc rest',
    'purchase-svc-outbox-relay -> core-svc rest',
    'purchase-svc-outbox-relay -> ops-svc rest',
    'purchase-svc-outbox-relay -> payment-svc grpc',
    'purchase-svc-outbox-relay -> payment-svc rest',
    'purchase-svc-outbox-relay -> ticket-svc grpc',
  ]);
  // 거꾸로도 본다: 코드가 부르지 않는 릴레이 쌍은 표에도 없다
  assert.deepEqual([...allowed()].filter((p) => p.includes('-outbox-relay ->')).sort(), relayPairs);
  assert.ok(PAIRS.has('core-svc -> web rest') && allowed().has('core-svc -> web rest'));
});

/** D25-7이 연 네 쌍: [부르는 쪽, 받는 쪽, 메서드, 경로] */
const FOUR = [
  ['purchase-svc', 'identity-svc', 'GET', '/internal/jwks/{file}'],
  ['ticket-svc', 'identity-svc', 'GET', '/internal/jwks/{file}'],
  ['identity-svc', 'purchase-svc', 'GET', '/internal/v1/orders/{orderId}/minor-contract-basis'],
  ['queue-svc', 'ops-svc', 'POST', '/internal/v1/ops/audit-records'],
];

test('D-T36 D25-7 새로 연 네 쌍은 하나씩 빼면 막힌 호출로 알린다', () => {
  const pairs = PAIRS;
  for (const [from, to] of FOUR) {
    const key = `${from} -> ${to} rest`;
    assert.ok(pairs.has(key), `${key}: 코드가 부르지 않는다`);
    const cut = structuredClone(ALLOW);
    const rest = cut.workloads[to].ports.rest;
    rest.callers = rest.callers.filter((c) => c !== from);
    assert.ok(missingOf(pairs, allowed(cut)).includes(key), key);
  }
});

test('D-T36 D25-7 배포 값이 네 쌍의 주소를 정한 경로로 넣고, 받는 서비스에 그 메서드와 경로가 있다', () => {
  const env = (w) => {
    const v = parse(read(`deploy/workloads/${w}/values.yaml`));
    return { ...v.env, ...v.service?.env };
  };
  for (const w of ['purchase-svc', 'ticket-svc']) {
    assert.equal(env(w).PEAKET_IDENTITY_FAN_JWKS_URL, 'http://identity-svc.core.svc.cluster.local:8080/internal/jwks/fan.json', w);
    assert.equal(env(w).PEAKET_IDENTITY_ISSUER, env('identity-svc').PEAKET_TOKEN_ISSUER, `${w}: 발급자가 다르면 재인증이 늘 403이다`);
  }
  assert.equal(env('identity-svc').PEAKET_PURCHASE_HTTP_URL, 'http://purchase-svc.purchase.svc.cluster.local:8080');
  assert.equal(env('queue-svc').PEAKET_OPS_HTTP_URL, 'http://ops-svc.core.svc.cluster.local:8080');
  for (const [from, to, method, path] of FOUR) {
    const nest = path.slice(1).replace(/\{(\w+)\}/g, ':$1');
    const verb = method === 'GET' ? 'Get' : 'Post';
    // 컨트롤러 접두사와 처리기 경로를 이은 것이 그 경로인 파일이 있어야 한다
    const hit = walk(`services/${to}/src`).some((f) => {
      const text = code(f);
      const prefix = /@Controller\((?:'([^']*)')?\)/.exec(text);
      return prefix && [...text.matchAll(new RegExp(`@${verb}\\((?:'([^']*)')?\\)`, 'g'))].some((m) => [prefix[1], m[1]].filter(Boolean).join('/').replace(/^\//, '') === nest);
    });
    assert.ok(hit, `${to}에 ${method} ${path} 처리기가 없다(부르는 쪽 ${from})`);
  }
});

test('주소 이름에서 받는 쪽을 뽑는다', () => {
  assert.deepEqual([...targetsIn("env.PEAKET_OPS_HTTP_URL; env.PEAKET_ADMISSION_JWKS_URL; env.PEAKET_TRUST_GRPC_ADDR; env.PEAKET_OTHER_HTTP_URL").keys()], ['ops-svc rest', 'queue-svc rest', 'trust-svc grpc']);
});
