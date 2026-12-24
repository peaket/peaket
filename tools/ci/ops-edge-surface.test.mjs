// 관제 콘솔·ops-api가 바깥에 드러나는 면의 정적 시험(CLEANUP-ops, 2026-12-24).
// 정본: docs/security/asvs/control-tower.md·forensic-replay.md·analytics.md·support.md의 V3·V4·V12·V13 행, docs/infra.md §4.1·§9, control-tower C-T21, ADR-0050 결정 6·ADR-0144 결정 2.
// 실제 AWS·클러스터를 부르지 않는다. 엣지 계획(edge-plan.json)·HCL·게이트웨이 정의를 읽어 배포될 값만 본다. 실제 응답은 kind E2E(tools/local/e2e/gateways.e2e.mjs)와 배포 뒤 확인이 본다.
// 실행: node --test tools/ci/ops-edge-surface.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAllDocuments } from 'yaml';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (path) => readFileSync(join(REPO, path), 'utf8');
const plan = JSON.parse(read('infra/modules/cloudfront-waf/edge-plan.json'));
const hcl = read('infra/modules/cloudfront-waf/main.tf').split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
const consoleEdge = plan.distributions.find((d) => d.name === 'console');
const behaviors = [consoleEdge.defaultBehavior, ...consoleEdge.behaviors];
const gateways = readdirSync(join(REPO, 'deploy/gateways'))
  .filter((n) => /\.ya?ml$/.test(n))
  .flatMap((n) => parseAllDocuments(read(`deploy/gateways/${n}`)).map((d) => d.toJS()))
  .filter(Boolean);
const named = (kind, name) => gateways.find((o) => o.kind === kind && o.metadata?.name === name);
const NAMES = ['gw-fan', 'gw-queue', 'gw-partner', 'gw-ops', 'gw-scanner'];

/** HCL의 최상위 블록 하나(중괄호 짝을 센다) */
function block(start) {
  const at = hcl.indexOf(start);
  assert.ok(at >= 0, `HCL에 ${start}가 없다`);
  let depth = 0;
  for (let i = hcl.indexOf('{', at); i < hcl.length; i += 1) {
    if (hcl[i] === '{') depth += 1;
    else if (hcl[i] === '}' && (depth -= 1) === 0) return hcl.slice(at, i + 1);
  }
  throw new Error(`${start} 블록이 닫히지 않는다`);
}

test('OPS-EDGE ① [ASVS v5.0.0-4.1.2] 관제 배포는 화면 경로만 HTTPS로 옮기고, /v1 API는 평문 요청을 옮기지 않고 거절한다', () => {
  assert.deepEqual(consoleEdge.hosts, ['console.peaket.example', 'ops-api.peaket.example']);
  const api = behaviors.filter((b) => b.path.startsWith('/v1/'));
  assert.ok(api.length > 0);
  for (const b of api) assert.equal(b.viewerProtocolPolicy, 'https-only', `${b.path}가 평문 요청을 옮긴다`);
  for (const b of behaviors.filter((x) => !x.path.startsWith('/v1/'))) assert.equal(b.viewerProtocolPolicy, 'redirect-to-https', `${b.path}가 평문을 받는다`);
  // 팬·대기열 API 호스트도 같다(고객 지원 행)
  for (const name of ['api', 'queue']) {
    const d = plan.distributions.find((x) => x.name === name);
    for (const b of [d.defaultBehavior, ...d.behaviors]) assert.equal(b.viewerProtocolPolicy, 'https-only', `${name} ${b.path}`);
  }
  // 게이트웨이에는 평문 수신기가 없다
  for (const name of NAMES) {
    const listeners = named('Gateway', name)?.spec?.listeners ?? [];
    assert.ok(listeners.length > 0, `${name} 수신기가 없다`);
    for (const l of listeners) assert.equal(l.protocol, 'HTTPS', `${name}/${l.name}가 평문을 받는다`);
  }
});

test('OPS-EDGE ② [ASVS v5.0.0-12.1.1] [ASVS v5.0.0-12.1.2] TLS는 1.2 이상이고 1.3을 받으며, 게이트웨이는 ECDHE·AEAD 스위트만 켠다', () => {
  assert.equal(plan.tls.viewerMinimumProtocolVersion, 'TLSv1.2_2021');
  const distribution = block('resource "aws_cloudfront_distribution" "console"');
  assert.match(distribution, /minimum_protocol_version\s*=\s*"TLSv1\.2_2021"/);
  for (const name of NAMES) {
    const tls = named('ClientTrafficPolicy', `${name}-client`)?.spec?.tls;
    assert.ok(tls, `${name} TLS 설정이 없다`);
    assert.deepEqual([tls.minVersion, tls.maxVersion], ['1.2', '1.3'], name);
    assert.ok(tls.ciphers.length > 0);
    for (const c of tls.ciphers) assert.match(c, /^ECDHE-(ECDSA|RSA)-(AES(128|256)-GCM-SHA(256|384)|CHACHA20-POLY1305)$/, `${name}: ${c}`);
  }
});

test('OPS-EDGE ③ [ASVS v5.0.0-12.2.1] [ASVS v5.0.0-12.2.2] 바깥에 드러난 배포는 모두 ACM 공인 인증서를 쓰고 CloudFront 기본 인증서로 물러나지 않으며, 원본도 HTTPS로만 부른다', () => {
  const distributions = [...hcl.matchAll(/resource "aws_cloudfront_distribution" "([\w-]+)"/g)].map((m) => m[1]);
  assert.equal(distributions.length, plan.distributions.length);
  for (const name of distributions) {
    const b = block(`resource "aws_cloudfront_distribution" "${name}"`);
    assert.match(b, /acm_certificate_arn\s*=\s*var\.certificate_arn/, name);
    assert.doesNotMatch(b, /cloudfront_default_certificate\s*=\s*true/, name);
  }
  assert.equal(plan.tls.originProtocolPolicy, 'https-only');
});

test('OPS-EDGE ④ [ASVS v5.0.0-13.4.3] 선언한 버킷(증거·감사 기록)은 공개를 넷 다 막고, 바깥이나 CDN에 목록 보기를 열지 않는다', () => {
  const files = readdirSync(join(REPO, 'infra'), { recursive: true }).map((f) => String(f).replaceAll('\\', '/')).filter((f) => f.endsWith('.tf') && !f.includes('.terraform/'));
  assert.ok(files.length > 10);
  let blocked = 0;
  for (const f of files) {
    const text = read(`infra/${f}`).split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
    // 누구나(Principal *)나 CDN에 허용하는 구문에 목록 권한이 없다
    for (const m of text.matchAll(/statement\s*\{[\s\S]*?\n\s{2,4}\}/g)) {
      const s = m[0];
      if (/effect\s*=\s*"Deny"/.test(s)) continue;
      const open = /identifiers\s*=\s*\[\s*"\*"\s*\]/.test(s) || /cloudfront\.amazonaws\.com/.test(s);
      if (!open) continue;
      assert.doesNotMatch(s, /s3:List|"s3:\*"/, `${f}: 바깥에 목록 권한을 준다`);
    }
    for (const m of text.matchAll(/resource "aws_s3_bucket_public_access_block" "[\w-]+" \{[^}]*\}/g)) {
      blocked += 1;
      for (const k of ['block_public_acls', 'block_public_policy', 'ignore_public_acls', 'restrict_public_buckets']) assert.match(m[0], new RegExp(`${k}\\s*=\\s*true`), `${f}: ${k}`);
    }
    for (const m of text.matchAll(/resource "aws_s3_bucket" "([\w-]+)"/g)) assert.ok(text.includes(`aws_s3_bucket.${m[1]}`) && text.includes('aws_s3_bucket_public_access_block'), `${f}: 버킷 ${m[1]}에 공개 차단이 없다`);
    assert.doesNotMatch(text, /acl\s*=\s*"public-read/, f);
    assert.doesNotMatch(text, /block_public_(acls|policy)\s*=\s*false/, f);
  }
  assert.ok(blocked >= 2, '공개 차단을 선언한 버킷이 둘(증거·감사)보다 적다');
});

test('OPS-EDGE ⑤ C-T21 관제 배포의 웹 ACL은 허용 IP 규칙을 맨 앞에 두고 콘솔·ops-api 두 호스트에 붙으며, gw-ops는 원본 확인 머리와 시청자 주소를 한 번 더 본다', () => {
  assert.equal(consoleEdge.webAcl, 'screen-partner-console');
  const acl = plan.webAcls.find((w) => w.name === consoleEdge.webAcl);
  const [first] = acl.rules;
  assert.equal(first.action, 'block');
  assert.ok(first.allowlist.length > 0, '허용 대역이 비었다');
  assert.ok(first.allowlist.every((cidr) => /^\d+\.\d+\.\d+\.\d+\/\d+$/.test(cidr) && !cidr.endsWith('/0')), '허용 대역이 모든 주소다');
  assert.deepEqual([...first.scopeDown.hosts].sort(), [...consoleEdge.hosts].sort());
  const ctx = (named('EnvoyExtensionPolicy', 'gw-ops-edge')?.spec?.lua ?? []).map((l) => JSON.stringify(l.filterContext ?? {})).join('');
  assert.match(ctx, /origin/i, 'gw-ops에 원본 확인이 없다');
  assert.match(ctx, /allow/i, 'gw-ops에 허용 IP 재확인이 없다');
});

test('OPS-EDGE ⑥ [ASVS v5.0.0-4.2.1] 게이트웨이는 메시지 경계가 모호한 요청을 받아 주는 설정(HTTP/1.0·느슨한 머리)을 켜지 않고, 밑줄 머리를 버린다', () => {
  for (const name of NAMES) {
    const spec = named('ClientTrafficPolicy', `${name}-client`)?.spec;
    assert.ok(spec, name);
    assert.equal(spec.http1?.http10, undefined, `${name}: HTTP/1.0을 받는다`);
    assert.equal(spec.headers?.withUnderscoresAction, 'DropHeader', name);
  }
  // Envoy의 엄격한 기본 해석(Transfer-Encoding과 Content-Length가 함께 오면 거절)을 끄는 확장 설정을 넣지 않았다
  const all = JSON.stringify(gateways);
  for (const loose of ['allow_chunked_length', 'allowChunkedLength', 'override_stream_error_on_invalid_http_message', 'overrideStreamErrorOnInvalidHttpMessage']) assert.ok(!all.includes(loose), `${loose}를 켰다`);
  // Node 서버도 느슨한 해석을 켜지 않는다
  for (const service of ['ops-svc', 'core-svc']) {
    const files = readdirSync(join(REPO, 'services', service, 'src'), { recursive: true }).map((f) => String(f).replaceAll('\\', '/')).filter((f) => f.endsWith('.ts'));
    for (const f of files) assert.doesNotMatch(read(`services/${service}/src/${f}`), /insecureHTTPParser|insecure-http-parser/, `${service}/${f}`);
  }
  assert.doesNotMatch(read('packages/platform/src/service.ts'), /insecureHTTPParser/);
});
