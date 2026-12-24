// F0112S ⑤ WAF 화면 ACL이 /_t/*만 IP당 속도 제한으로 세고, 한도는 실제 트래픽 뒤에 조정한다.
// 정본: docs/review/plans/F-01-12-sentry.md §2.3·§5·§6.1 ⑤, docs/infra.md §9 WAF 규칙표.
// 실행(저장소 뿌리): node --test tools/ci/f0112s-waf.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => readFileSync(join(REPO, ...rel.split('/')), 'utf8');
const MODULE = 'infra/modules/cloudfront-waf';
const SCREEN_HOSTS = ['www.peaket.example', 'partner.peaket.example', 'console.peaket.example', 'scanner.peaket.example'];
const ORDER = ['console-allowlist', 'ip-reputation', 'common', 'telemetry-rate', 'admin-login-rate', 'rate', 'bot-control'];

const plan = JSON.parse(read(`${MODULE}/edge-plan.json`));
const main = read(`${MODULE}/main.tf`);
const screenAcl = (plan.webAcls ?? []).find((acl) => acl.name === 'screen-partner-console');
const telemetryRule = screenAcl?.rules?.find((rule) => rule.id === 'telemetry-rate');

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

function rulesIn(aclBody) {
  const out = [];
  const re = /\n  rule\s*\{/g;
  let m;
  while ((m = re.exec(aclBody))) {
    const open = aclBody.indexOf('{', m.index);
    const body = braceBody(aclBody, open);
    out.push({
      name: /name\s*=\s*"([^"]+)"/.exec(body)?.[1],
      priority: Number(/priority\s*=\s*(\d+)/.exec(body)?.[1]),
      body,
    });
    re.lastIndex = open + body.length + 2;
  }
  return out;
}

test('F0112S ⑤ 화면 ACL의 규칙 순서는 console-allowlist → ip-reputation → common → telemetry-rate → admin-login-rate → rate → bot-control이다', () => {
  assert.ok(screenAcl, 'edge-plan.json에 screen-partner-console ACL이 없다');
  assert.deepEqual(screenAcl.rules.map((rule) => rule.id), ORDER, 'edge-plan.json의 화면 ACL 규칙 순서가 다르다');
  assert.ok(screenAcl.rules.findIndex((r) => r.id === 'telemetry-rate') > screenAcl.rules.findIndex((r) => r.id === 'console-allowlist'), 'telemetry-rate가 console-allowlist 뒤가 아니다');
  assert.ok(screenAcl.rules.findIndex((r) => r.id === 'telemetry-rate') < screenAcl.rules.findIndex((r) => r.id === 'bot-control'), 'telemetry-rate가 bot-control 앞이 아니다');
  assert.ok(screenAcl.rules.findIndex((r) => r.id === 'telemetry-rate') < screenAcl.rules.findIndex((r) => r.id === 'rate'), 'telemetry-rate가 전역 rate보다 앞이 아니다');

  const acl = resourceBody(main, 'aws_wafv2_web_acl', 'screen_partner_console');
  const rules = rulesIn(acl);
  assert.deepEqual(rules.map((rule) => rule.name), ORDER, 'main.tf 화면 ACL 규칙 순서가 다르다');
  assert.deepEqual(rules.map((rule) => rule.priority), [1, 2, 3, 4, 5, 6, 7], 'main.tf 화면 ACL priority가 순서와 다르다');
  const byName = new Map(rules.map((rule) => [rule.name, rule]));
  assert.ok(byName.get('telemetry-rate').priority < byName.get('rate').priority, 'telemetry-rate priority가 rate보다 뒤다');
  assert.equal(rules.at(-1).name, 'bot-control', 'Bot Control이 마지막 규칙이 아니다');
});

test('F0112S ⑤ telemetry-rate는 네 화면 호스트의 /_t/에만 IP·300초·한도 60 [가정]을 count로 센다', () => {
  assert.ok(telemetryRule, 'edge-plan.json 화면 ACL에 telemetry-rate 규칙이 없다');
  assert.equal(telemetryRule.action, 'count', '처음 동작이 count가 아니다');
  assert.equal(telemetryRule.windowSec, 300, '집계 창이 300초가 아니다');
  assert.equal(telemetryRule.limit, 60, '한도가 60 [가정]이 아니다');
  assert.equal(telemetryRule.aggregateKeyType, 'IP', '집계 키가 IP가 아니다');
  assert.deepEqual([...(telemetryRule.scopeDown?.hosts ?? [])].sort(), [...SCREEN_HOSTS].sort(), '범위 호스트가 네 화면 호스트가 아니다');
  assert.deepEqual(telemetryRule.scopeDown?.paths, ['/_t/'], '범위 경로가 /_t/ 앞부분 매치가 아니다');

  const acl = resourceBody(main, 'aws_wafv2_web_acl', 'screen_partner_console');
  const rule = rulesIn(acl).find((candidate) => candidate.name === 'telemetry-rate');
  assert.ok(rule, 'main.tf 화면 ACL에 telemetry-rate 규칙이 없다');
  const action = blockFrom(rule.body, /action\s*\{/);
  assert.match(action, /count\s*\{\s*\}/, 'main.tf telemetry-rate action이 count가 아니다');
  assert.doesNotMatch(action, /\bblock\s*\{/, 'main.tf telemetry-rate가 이미 막는다');

  const rate = blockFrom(rule.body, /rate_based_statement\s*\{/);
  assert.match(rate, /limit\s*=\s*60\b/, 'main.tf telemetry-rate 한도가 60이 아니다');
  assert.match(rate, /evaluation_window_sec\s*=\s*300\b/, 'main.tf telemetry-rate 창이 300초가 아니다');
  assert.match(rate, /aggregate_key_type\s*=\s*"IP"/, 'main.tf telemetry-rate 집계 키가 IP가 아니다');
  const scope = blockFrom(rate, /scope_down_statement\s*\{/);
  for (const host of SCREEN_HOSTS) {
    assert.match(scope, new RegExp(`search_string\\s*=\\s*"${host.replaceAll('.', '\\.')}"\\s*\\n\\s*positional_constraint\\s*=\\s*"EXACTLY"`), `main.tf telemetry-rate 범위에 ${host} 호스트가 없다`);
  }
  assert.match(scope, /search_string\s*=\s*"\/_t\/"\s*\n\s*positional_constraint\s*=\s*"STARTS_WITH"/, 'main.tf telemetry-rate 범위에 /_t/ 앞부분 매치가 없다');
  assert.match(scope, /uri_path\s*\{\s*\}/, 'main.tf telemetry-rate가 uri_path를 보지 않는다');
  assert.match(scope, /single_header\s*\{\s*name\s*=\s*"host"\s*\}/, 'main.tf telemetry-rate가 host 머리를 보지 않는다');
  assert.match(rule.body, /visibility_config\s*\{[\s\S]*cloudwatch_metrics_enabled\s*=\s*true/, 'telemetry-rate visibility_config가 꺼져 있다');
  assert.match(rule.body, /metric_name\s*=\s*"screen-partner-console-telemetry-rate"/, 'telemetry-rate 지표 이름이 다르다');
});

test('AC-T8 관리 계정 로그인 두 경로의 POST는 IP당 5분 50회를 넘으면 429로 막고, 같은 웹 ACL에 IP 평판 목록이 있다(docs/security/auth-controls.md §2.1 C1·§5)', () => {
  const LOGIN = ['/v1/partner/auth/sessions', '/v1/ops/auth/sessions'];
  const planned = screenAcl?.rules?.find((rule) => rule.id === 'admin-login-rate');
  assert.ok(planned, 'edge-plan.json 화면 ACL에 admin-login-rate 규칙이 없다');
  assert.deepEqual(
    { action: planned.action, status: planned.responseCode, windowSec: planned.windowSec, limit: planned.limit, key: planned.aggregateKeyType, scope: planned.scopeDown },
    { action: 'block', status: 429, windowSec: 300, limit: 50, key: 'IP', scope: { methods: ['POST'], paths: LOGIN } },
  );
  // 파트너·관제 배포가 이 ACL을 쓴다
  for (const name of ['partner', 'console']) assert.equal(plan.distributions.find((d) => d.name === name)?.webAcl, 'screen-partner-console', `${name} 배포의 웹 ACL`);

  const acl = resourceBody(main, 'aws_wafv2_web_acl', 'screen_partner_console');
  const rule = rulesIn(acl).find((candidate) => candidate.name === 'admin-login-rate');
  assert.ok(rule, 'main.tf 화면 ACL에 admin-login-rate 규칙이 없다');
  const response = blockFrom(blockFrom(blockFrom(rule.body, /action\s*\{/), /block\s*\{/), /custom_response\s*\{/);
  assert.match(response, /response_code\s*=\s*429\b/, '막을 때 429가 아니다');
  const key = /custom_response_body_key\s*=\s*"([^"]+)"/.exec(response)?.[1];
  const body = blockFrom(acl, /custom_response_body\s*\{/);
  assert.equal(/\bkey\s*=\s*"([^"]+)"/.exec(body)?.[1], key, '429 본문을 잇지 않았다');
  assert.match(body, /429/, '429 본문이 비었다');
  const rate = blockFrom(rule.body, /rate_based_statement\s*\{/);
  assert.match(rate, /limit\s*=\s*50\b/);
  assert.match(rate, /evaluation_window_sec\s*=\s*300\b/);
  assert.match(rate, /aggregate_key_type\s*=\s*"IP"/);
  const scope = blockFrom(rate, /scope_down_statement\s*\{/);
  const matches = [...scope.matchAll(/search_string\s*=\s*"([^"]+)"\s*\n\s*positional_constraint\s*=\s*"([A-Z_]+)"/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(matches, [['POST', 'EXACTLY'], ...LOGIN.map((path) => [path, 'EXACTLY'])], '범위가 로그인 두 경로의 POST가 아니다');
  assert.match(scope, /method\s*\{\s*\}/);
  assert.equal((scope.match(/uri_path\s*\{\s*\}/g) ?? []).length, 2);

  const reputation = rulesIn(acl).find((candidate) => candidate.name === 'ip-reputation');
  assert.match(reputation?.body ?? '', /name\s*=\s*"AWSManagedRulesAmazonIpReputationList"/, 'IP 평판 목록이 없다');
});

test('F0112S ⑤ WAF 로그는 BLOCK·COUNT만 남기고 쿼리 문자열을 지우며, queue-files·developers에는 ACL을 붙이지 않는다', () => {
  const logging = plan.logging ?? {};
  assert.equal(logging.destination, 's3', 'WAF 로그 목적지가 S3가 아니다');
  assert.equal(logging.dropAllowedVerdicts, true, '허용 판정을 버리지 않는다');
  assert.equal(logging.queryString, 'excluded', '쿼리 문자열을 로그에 남긴다');
  assert.ok(!(logging.fields ?? []).includes('cs-uri-query'), '로그 칸에 cs-uri-query가 있다');

  const screenLog = resourceBody(main, 'aws_wafv2_web_acl_logging_configuration', 'screen_partner_console');
  assert.match(screenLog, /default_behavior\s*=\s*"DROP"/, '기본 로그 필터가 DROP이 아니다');
  assert.match(screenLog, /action_condition\s*\{\s*action\s*=\s*"BLOCK"\s*\}/, 'BLOCK 로그를 남기지 않는다');
  assert.match(screenLog, /action_condition\s*\{\s*action\s*=\s*"COUNT"\s*\}/, 'COUNT 로그를 남기지 않는다');
  assert.doesNotMatch(screenLog, /action\s*=\s*"ALLOW"/, '허용 판정 로그를 남긴다');
  assert.match(screenLog, /redacted_fields\s*\{\s*query_string\s*\{\s*\}\s*\}/, 'WAF 로그에서 쿼리 문자열을 지우지 않는다');

  for (const name of ['queue-files', 'developers']) {
    const dist = plan.distributions.find((d) => d.name === name);
    assert.ok(dist, `edge-plan.json에 ${name} 배포가 없다`);
    assert.equal(dist.webAcl, null, `${name} 배포에 웹 ACL이 붙었다`);
    const mainName = name.replaceAll('-', '_');
    const body = resourceBody(main, 'aws_cloudfront_distribution', mainName);
    assert.doesNotMatch(body, /web_acl_id\s*=/, `main.tf ${name} 배포에 web_acl_id가 붙었다`);
  }
  for (const acl of plan.webAcls.filter((candidate) => candidate.name !== 'screen-partner-console')) {
    assert.ok(!acl.rules.some((rule) => rule.id === 'telemetry-rate'), `${acl.name}에 telemetry-rate가 있다`);
  }
  const mainAcls = main.match(/name\s*=\s*"telemetry-rate"/g) ?? [];
  assert.equal(mainAcls.length, 1, 'main.tf에 telemetry-rate 규칙이 하나가 아니다');
});
