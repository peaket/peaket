// F0112S ④ CloudFront 화면 배포 넷이 /_t/*를 POST로 받아 원본 확인·앱 머리를 붙여 gw-fan으로 보낸다.
// 정본: docs/review/plans/F-01-12-sentry.md §2.2·§4·§6.1 ④, docs/infra.md §4.1·§9,
// docs/security/secrets-and-keys.md 'CloudFront 원본 확인 헤더 값', ADR-0439 결정 4.
// 실행(저장소 뿌리): node --test tools/ci/f0112s-edge.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => readFileSync(join(REPO, ...rel.split('/')), 'utf8');
const MODULE = 'infra/modules/cloudfront-waf';
const SCREEN = ['www', 'partner', 'console', 'scanner'];
const APPS = { www: 'web', partner: 'partner', console: 'console', scanner: 'scanner' };
const TELEMETRY_ORIGIN = { www: 'www-origin', partner: 'partner-origin', console: 'telemetry-origin', scanner: 'telemetry-origin' };

const plan = JSON.parse(read(`${MODULE}/edge-plan.json`));
const main = read(`${MODULE}/main.tf`);
const variables = read(`${MODULE}/variables.tf`);

/** 문자열 안의 중괄호를 건너뛰며 여는 중괄호부터 짝이 맞는 닫는 중괄호 안쪽을 돌려준다. */
function braceBody(text, open) {
  let depth = 0;
  let quoted = false;
  for (let i = open; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '\\') i += 1;
      else if (ch === '"') quoted = false;
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(open + 1, i);
    }
  }
  throw new Error('HCL 블록 괄호가 닫히지 않았다');
}

function blockFrom(text, head) {
  const m = head.exec(text);
  assert.ok(m, `HCL 블록을 찾지 못했다: ${head}`);
  const open = text.indexOf('{', m.index + m[0].length - 1);
  assert.ok(open >= 0, `HCL 블록에 여는 괄호가 없다: ${head}`);
  return braceBody(text, open);
}

function resourceBody(text, type, name) {
  return blockFrom(text, new RegExp(`resource\\s+"${type}"\\s+"${name}"\\s*\\{`));
}

function originBlocks(distBody) {
  const out = new Map();
  const re = /\borigin\s*\{/g;
  let m;
  while ((m = re.exec(distBody))) {
    const open = distBody.indexOf('{', m.index);
    const body = braceBody(distBody, open);
    const id = /origin_id\s*=\s*"([^"]+)"/.exec(body)?.[1];
    if (id) out.set(id, body);
    re.lastIndex = open + body.length + 2;
  }
  return out;
}

function customHeaders(originBody) {
  const out = [];
  const re = /\bcustom_header\s*\{/g;
  let m;
  while ((m = re.exec(originBody))) {
    const open = originBody.indexOf('{', m.index);
    const body = braceBody(originBody, open);
    out.push({
      name: /name\s*=\s*"([^"]+)"/.exec(body)?.[1],
      value: /value\s*=\s*([^\n]+)/.exec(body)?.[1]?.trim(),
    });
    re.lastIndex = open + body.length + 2;
  }
  return out;
}

function itemsIn(text, head) {
  const body = blockFrom(text, head);
  const items = /items\s*=\s*\[([^\]]*)\]/s.exec(body)?.[1];
  assert.ok(items !== undefined, `items 목록이 없다: ${head}`);
  return [...items.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
}

function distribution(name) {
  const found = plan.distributions.find((d) => d.name === name);
  assert.ok(found, `edge-plan.json에 ${name} 배포가 없다`);
  return found;
}

function telemetryBehavior(name) {
  const dist = distribution(name);
  const behavior = dist.behaviors?.find((b) => b.path === '/_t/*');
  assert.ok(behavior, `edge-plan.json의 ${name} 배포에 /_t/* 캐시 동작이 없다`);
  return { dist, behavior };
}

test('F0112S ④ 화면 배포 넷의 /_t/* 동작은 no-store·전체 메서드·배포와 같은 시청자 프로토콜이다', () => {
  const noStore = plan.cachePolicies.find((p) => p.name === 'no-store');
  assert.ok(noStore, 'no-store 캐시 정책이 없다');
  assert.deepEqual([noStore.minTtl, noStore.defaultTtl, noStore.maxTtl], [0, 0, 0], 'no-store가 캐시한다');
  for (const name of SCREEN) {
    const { dist, behavior } = telemetryBehavior(name);
    assert.equal(behavior.cachePolicy, 'no-store', `${name}: 캐시 정책이 no-store가 아니다`);
    assert.equal(behavior.methods, 'all', `${name}: /_t/* methods가 all이 아니다`);
    assert.equal(behavior.originRequestPolicy, name === 'www' ? 'www-app' : 'telemetry', `${name}: 원본 요청 정책이 다르다`);
    assert.ok(['redirect-to-https', 'https-only'].includes(behavior.viewerProtocolPolicy), `${name}: 시청자 프로토콜이 허용 밖이다`);
    assert.equal(behavior.viewerProtocolPolicy, dist.defaultBehavior.viewerProtocolPolicy, `${name}: 시청자 프로토콜이 앱 배포와 다르다`);
    const paths = dist.behaviors.map((b) => b.path);
    assert.ok(paths.indexOf('/_t/*') >= 0, `${name}: /_t/* 동작이 없다`);
    if (name === 'www') assert.ok(paths.indexOf('/_t/*') < paths.indexOf('/serwist/*'), 'www: /_t/*가 /serwist/*보다 앞에 있어야 한다');
  }
  assert.equal(SCREEN.includes('queue-files'), false, 'queue-files는 화면 배포가 아니다');
  assert.equal(SCREEN.includes('developers'), false, 'developers는 화면 배포가 아니다');
});

test('F0112S ④ console·scanner의 /_t/*는 telemetry-origin(① gw-fan NLB)으로 가고 www·partner는 기존 원본을 쓴다', () => {
  for (const name of SCREEN) {
    const { behavior } = telemetryBehavior(name);
    assert.equal(behavior.origin, TELEMETRY_ORIGIN[name], `${name}: /_t/* 동작의 원본이 다르다`);
  }
  assert.notEqual(telemetryBehavior('console').behavior.origin, 'console-origin', 'console /_t/*가 gw-ops 원본으로 간다');
  assert.notEqual(telemetryBehavior('scanner').behavior.origin, 'scanner-origin', 'scanner /_t/*가 정적 원본으로 간다');

  for (const name of ['www', 'partner', 'console', 'scanner']) {
    const body = resourceBody(main, 'aws_cloudfront_distribution', name);
    const origins = originBlocks(body);
    const expected = TELEMETRY_ORIGIN[name];
    assert.ok(origins.has(expected), `main.tf ${name} 배포에 ${expected} 원본이 없다`);
    if (name === 'console' || name === 'scanner') {
      assert.ok(origins.has(`${name}-origin`), `main.tf ${name} 배포의 기존 ${name}-origin이 사라졌다`);
      assert.match(origins.get(expected), /domain_name\s*=\s*var\.telemetry_origin_domain_name/, `${name}: telemetry-origin이 telemetry_origin_domain_name을 쓰지 않는다`);
      assert.match(body, /ordered_cache_behavior\.value\.origin/, `${name}: 정렬 캐시 동작이 원본을 edge-plan에서 고르지 않는다`);
    }
  }
});

test('F0112S ④ /_t/*가 닿는 원본 셋은 x-peaket-origin-verify와 X-Peaket-App 원본 헤더를 단다', () => {
  for (const name of SCREEN) {
    const { behavior } = telemetryBehavior(name);
    assert.equal(behavior.xPeaketApp, APPS[name], `${name}: edge-plan의 X-Peaket-App 값이 다르다`);
  }

  const checked = new Set();
  for (const name of SCREEN) {
    const body = resourceBody(main, 'aws_cloudfront_distribution', name);
    const originId = TELEMETRY_ORIGIN[name];
    const originBody = originBlocks(body).get(originId);
    assert.ok(originBody, `main.tf ${name} 배포의 ${originId} 원본이 없다`);
    const headers = customHeaders(originBody);
    const verify = headers.find((h) => h.name === 'x-peaket-origin-verify');
    const app = headers.find((h) => h.name === 'X-Peaket-App');
    assert.ok(verify, `${name}: ${originId}에 x-peaket-origin-verify custom_header가 없다`);
    assert.equal(verify.value, 'var.origin_verify_value', `${name}: 원본 확인 헤더 값이 민감 변수가 아니다`);
    assert.ok(app, `${name}: ${originId}에 X-Peaket-App custom_header가 없다`);
    assert.match(app.value ?? '', new RegExp(`^local\\.telemetry_app\\["${name}"\\]$`), `${name}: X-Peaket-App 값을 edge-plan에서 읽지 않는다`);
    checked.add(`${originId}:${name}`);
  }
  assert.equal(checked.size, 4, '원본 헤더 확인이 화면 배포 넷에 닿지 않았다');
  for (const forbidden of ['console-origin', 'scanner-origin']) {
    // 기존 원본은 F-09-4 경계(§4)대로 이 열차에서 원본 확인 헤더를 닫지 않는다.
    for (const name of ['console', 'scanner']) {
      const body = resourceBody(main, 'aws_cloudfront_distribution', name);
      const origin = originBlocks(body).get(forbidden);
      if (origin) assert.doesNotMatch(origin, /x-peaket-origin-verify/, `${name}의 ${forbidden}는 이 열차의 /_t/* 원본이 아니다`);
    }
  }
});

test('F0112S ④ 원본 요청 정책은 content-type을 넘기고 www는 쿠키를, 나머지 셋은 쿠키·쿼리 문자열을 넘기지 않는다', () => {
  const policies = new Map((plan.originRequestPolicies ?? []).map((p) => [p.name, p]));
  const telemetry = policies.get('telemetry');
  assert.ok(telemetry, 'edge-plan.json에 telemetry 원본 요청 정책이 없다');
  assert.deepEqual(telemetry.headers, ['content-type'], 'telemetry가 content-type만 넘기지 않는다');
  assert.equal(telemetry.cookies, 'none', 'telemetry가 쿠키를 넘긴다');
  assert.equal(telemetry.queryStrings, 'none', 'telemetry가 쿼리 문자열을 넘긴다');
  const www = policies.get('www-app');
  assert.ok(www, 'edge-plan.json에 www-app 원본 요청 정책이 없다');
  assert.ok((www.headers ?? []).includes('CloudFront-Viewer-ASN'), 'www-app에 ASN 헤더가 없다');
  assert.ok((www.headers ?? []).includes('content-type'), 'www-app에 content-type 헤더가 없다');
  assert.equal(www.cookies, 'all', 'www-app이 쿠키를 넘기지 않는다');

  const mainTelemetry = resourceBody(main, 'aws_cloudfront_origin_request_policy', 'telemetry');
  assert.deepEqual(itemsIn(mainTelemetry, /headers_config\s*\{/).filter((h) => h === 'content-type'), ['content-type'], 'main.tf telemetry가 content-type을 넘기지 않는다');
  assert.match(mainTelemetry, /cookie_behavior\s*=\s*"none"/, 'main.tf telemetry가 쿠키를 넘긴다');
  assert.match(mainTelemetry, /query_string_behavior\s*=\s*"none"/, 'main.tf telemetry가 쿼리 문자열을 넘긴다');

  const mainWww = resourceBody(main, 'aws_cloudfront_origin_request_policy', 'www_app');
  const wwwHeaders = itemsIn(mainWww, /headers_config\s*\{/);
  assert.ok(wwwHeaders.includes('CloudFront-Viewer-ASN'), 'main.tf www-app에 ASN 헤더가 없다');
  assert.ok(wwwHeaders.includes('content-type'), 'main.tf www-app에 content-type 헤더가 없다');
  assert.match(mainWww, /cookie_behavior\s*=\s*"all"/, 'main.tf www-app이 쿠키를 넘기지 않는다');

  for (const name of SCREEN) {
    const { behavior } = telemetryBehavior(name);
    assert.equal(behavior.originRequestPolicy, name === 'www' ? 'www-app' : 'telemetry', `${name}: /_t/* 원본 요청 정책이 다르다`);
  }
});

test('F0112S ④ main.tf는 methods를 매핑하고 variables.tf에 원본 확인·텔레메트리 원본 변수가 있다', () => {
  assert.ok(/behavior_methods\s*=\s*\{/.test(main), 'main.tf에 behavior_methods 매핑이 없다');
  assert.ok(/read\s*=\s*\[\s*"GET"\s*,\s*"HEAD"\s*,\s*"OPTIONS"\s*\]/.test(main), 'main.tf에 read 메서드 묶음이 없다');
  assert.ok(
    /all\s*=\s*\[\s*"GET"\s*,\s*"HEAD"\s*,\s*"OPTIONS"\s*,\s*"PUT"\s*,\s*"POST"\s*,\s*"PATCH"\s*,\s*"DELETE"\s*\]/.test(main),
    'main.tf에 all 메서드 묶음이 없다',
  );
  assert.ok(/allowed_methods\s*=\s*local\.behavior_methods\[try\(\s*ordered_cache_behavior\.value\.methods\s*,\s*"read"\s*\)\]/.test(main), 'main.tf가 캐시 동작 methods를 edge-plan에서 읽지 않는다');
  assert.ok(!/allowed_methods\s*=\s*\[\s*"[A-Z]/.test(main), 'main.tf가 allowed_methods를 글자 목록으로 굳혔다');

  for (const name of ['www', 'partner', 'console', 'scanner']) {
    const body = resourceBody(main, 'aws_cloudfront_distribution', name);
    assert.match(body, /allowed_methods\s*=\s*local\.behavior_methods\[try\(\s*local\.distribution\["[a-z-]+"\]\.defaultBehavior\.methods\s*,\s*"read"\s*\)\]/, `${name}: 기본 동작이 methods 매핑을 읽지 않는다`);
    assert.match(body, /ordered_cache_behavior\.value\.origin/, `${name}: 정렬 동작이 origin을 edge-plan에서 읽지 않는다`);
  }

  const verifyVar = blockFrom(variables, /variable\s+"origin_verify_value"\s*\{/);
  assert.match(verifyVar, /type\s*=\s*string/, 'origin_verify_value 타입이 string이 아니다');
  assert.match(verifyVar, /sensitive\s*=\s*true/, 'origin_verify_value가 sensitive가 아니다');
  assert.doesNotMatch(verifyVar, /\bdefault\s*=/, 'origin_verify_value에 기본값을 두면 값을 저장소에 두게 된다');
  const telemetryVar = blockFrom(variables, /variable\s+"telemetry_origin_domain_name"\s*\{/);
  assert.match(telemetryVar, /type\s*=\s*string/, 'telemetry_origin_domain_name 타입이 string이 아니다');
});

test('F0112S ④ 기존 F-09-4 정적 검사(platform-security all)가 그대로 통과한다', () => {
  const result = spawnSync(process.execPath, [join(REPO, 'tools', 'ci', 'platform-security.mjs'), 'all'], {
    cwd: REPO,
    encoding: 'utf8',
    timeout: 30_000,
  });
  assert.equal(result.status, 0, `platform-security all 실패\n${result.stdout}\n${result.stderr}`);
});
