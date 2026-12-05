// WAF 로그·CloudTrail 보안 감사 경보(F-09-6-t1, BOT-140, 시험 S441-09·S441-10)의 실행기.
// 정본: docs/review/plans/F-09-6-t1.md §3.3·§6, docs/observability.md §5, docs/verification.md §2.7.
// ①~⑥: 같은 폴더의 security-audit.test.yaml에서 시험 ID로 시작하는 묶음만 골라 임시 저장소에서 실행기로 돌린다:
//   node tools/ci/prom-rules.mjs test --root <임시 저장소>. promtool은 실행기가 고정 이미지로 부른다
//   (Docker가 없으면 실행기가 2를 내고 이 시험은 실패한다).
// ⑦~⑧: 규칙 파일을 읽어 경보 17개의 이름·severity·kind·for·런북·대시보드 주석을 정본 표와 대조하고,
//   alert-check를 돌린다. 구현 전에는 alerts/security-audit.yaml이 없어 모든 시험이 그 까닭으로 실패한다.
// 실행(저장소 뿌리): node --test deploy/platform/observability/test/security-audit.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, parseAllDocuments, stringify } from 'yaml';
import { tempDir } from '../../../../tools/ci/git-fixture.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..', '..', '..');
const RUNNER = join(REPO, 'tools', 'ci', 'prom-rules.mjs');
const ALERT_CHECK = join(REPO, 'tools', 'ci', 'alert-check.mjs');
const OBS = 'deploy/platform/observability';
const TEST_DIR = `${OBS}/test`;
const FILE = 'security-audit.test.yaml';
const RULES = `${OBS}/alerts/security-audit.yaml`;
const LOCAL_OBS = 'deploy/local/observability.yaml';
const DOC = 'docs/observability.md';
const RUNBOOK = 'docs/runbooks/RB-42.md';

const read = (rel) => {
  assert.ok(existsSync(join(REPO, ...rel.split('/'))), `${rel}이 없다`);
  return readFileSync(join(REPO, ...rel.split('/')), 'utf8');
};

/** 정본 표(계획 §3.3). 경보 이름 → { expr, for, severity, kind, runbook }. expr은 공백을 지우고 견준다 */
const EXPECTED = {
  waf_blocked_spike: {
    expr: 'sum by (webacl) (security_audit_window_events{source="waf",rule="blocked"}) > 100',
    for: '5m', severity: 'sev2', kind: 'security', runbook: 'RB-42',
  },
  waf_console_ip_denied_spike: {
    expr: 'sum(security_audit_window_events{source="waf",rule="console_ip_denied"}) > 20',
    for: '5m', severity: 'sev2', kind: 'security', runbook: 'RB-42',
  },
  waf_rate_limit_hits: {
    expr: 'sum(security_audit_window_events{source="waf",rule="rate_limit"}) > 50',
    for: '5m', severity: 'sev2', kind: 'security', runbook: 'RB-42',
  },
  waf_count_mode_spike: {
    expr: 'sum(security_audit_window_events{source="waf",rule="count_mode"}) > 500',
    for: '10m', severity: 'sev3', kind: 'security', runbook: 'RB-42',
  },
  waf_bot_control_count_spike: {
    expr: 'sum(security_audit_window_events{source="waf",rule="bot_control"}) > 200',
    for: '10m', severity: 'sev3', kind: 'security', runbook: 'RB-42',
  },
  cloudtrail_root_activity: {
    expr: 'sum(security_audit_window_events{source="cloudtrail",rule="root_activity"}) > 0',
    for: '0m', severity: 'sev1', kind: 'security', runbook: 'RB-37',
  },
  cloudtrail_trail_tampered: {
    expr: 'sum(security_audit_window_events{source="cloudtrail",rule="trail_tampered"}) > 0',
    for: '0m', severity: 'sev1', kind: 'security', runbook: 'RB-37',
  },
  cloudtrail_break_glass_used: {
    expr: 'sum(security_audit_window_events{source="cloudtrail",rule="break_glass_used"}) > 0',
    for: '0m', severity: 'sev1', kind: 'security', runbook: 'RB-37',
  },
  cloudtrail_protected_kms_disabled: {
    expr: 'sum(security_audit_window_events{source="cloudtrail",rule="protected_kms_disabled"}) > 0',
    for: '0m', severity: 'sev1', kind: 'security', runbook: 'RB-37',
  },
  cloudtrail_protected_kms_policy_change: {
    expr: 'sum(security_audit_window_events{source="cloudtrail",rule="protected_kms_policy_change"}) > 0',
    for: '5m', severity: 'sev2', kind: 'security', runbook: 'RB-37',
  },
  cloudtrail_iam_change: {
    expr: 'sum(security_audit_window_events{source="cloudtrail",rule="iam_change"}) > 0',
    for: '5m', severity: 'sev2', kind: 'security', runbook: 'RB-42',
  },
  cloudtrail_log_bucket_change: {
    expr: 'sum(security_audit_window_events{source="cloudtrail",rule="log_bucket_change"}) > 0',
    for: '5m', severity: 'sev2', kind: 'security', runbook: 'RB-42',
  },
  cloudtrail_security_group_change: {
    expr: 'sum(security_audit_window_events{source="cloudtrail",rule="security_group_change"}) > 0',
    for: '5m', severity: 'sev2', kind: 'security', runbook: 'RB-42',
  },
  cloudtrail_console_login_without_mfa: {
    expr: 'sum(security_audit_window_events{source="cloudtrail",rule="console_login_without_mfa"}) > 0',
    for: '5m', severity: 'sev2', kind: 'security', runbook: 'RB-37',
  },
  waf_log_scan_stale: {
    expr: 'max(kube_cronjob_status_last_successful_time{namespace="platform",cronjob="waf-log-scan"}) > 0 and time() - max(kube_cronjob_status_last_successful_time{namespace="platform",cronjob="waf-log-scan"}) > 900',
    for: '5m', severity: 'sev3', kind: 'hygiene', runbook: 'RB-42',
  },
  cloudtrail_audit_scan_stale: {
    expr: 'max(kube_cronjob_status_last_successful_time{namespace="platform",cronjob="cloudtrail-audit-scan"}) > 0 and time() - max(kube_cronjob_status_last_successful_time{namespace="platform",cronjob="cloudtrail-audit-scan"}) > 300',
    for: '5m', severity: 'sev3', kind: 'hygiene', runbook: 'RB-42',
  },
  security_audit_scan_failed: {
    expr: 'max(security_audit_scan_result{result="failure"}) == 1',
    for: '5m', severity: 'sev3', kind: 'hygiene', runbook: 'RB-42',
  },
};

/** 규칙 파일의 경보 목록 */
function alertRules() {
  const docs = parseAllDocuments(read(RULES));
  for (const d of docs) assert.deepEqual(d.errors, [], `${RULES}: YAML을 읽지 못했다`);
  const values = docs.map((d) => d.toJS()).filter((v) => v !== null && v !== undefined);
  assert.equal(values.length, 1, `${RULES}: YAML 문서 하나`);
  assert.equal(values[0].kind, 'PrometheusRule', `${RULES}: kind`);
  const groups = values[0].spec?.groups;
  assert.ok(Array.isArray(groups) && groups.length >= 1, `${RULES}: spec.groups가 비었다`);
  return groups.flatMap((g) => (Array.isArray(g.rules) ? g.rules : [])).filter((r) => r?.alert);
}

/** 이름이 prefix로 시작하는 묶음만 남긴 시험 파일을 임시 저장소에 두고 실행기를 부른다 */
function runGroups(prefix) {
  assert.ok(existsSync(join(REPO, ...RULES.split('/'))), `규칙 파일이 없다: ${RULES}`);
  const spec = parse(read(`${TEST_DIR}/${FILE}`));
  assert.deepEqual(spec.rule_files, [RULES], `${FILE}의 rule_files`);
  assert.equal(spec.evaluation_interval, '30s', `${FILE}의 evaluation_interval`);
  const tests = (spec.tests ?? []).filter((t) => typeof t.name === 'string' && t.name.startsWith(prefix));
  assert.ok(tests.length >= 1, `${FILE}에 '${prefix}'로 시작하는 시험 묶음이 없다(0개 실행을 통과로 내지 않는다)`);
  tests.forEach((t) => assert.equal(t.interval, '15s', `${t.name}의 interval`));

  const root = tempDir('security-audit-rules-');
  cpSync(join(REPO, OBS), join(root, OBS), { recursive: true });
  mkdirSync(join(root, 'deploy/local'), { recursive: true });
  cpSync(join(REPO, LOCAL_OBS), join(root, LOCAL_OBS));
  rmSync(join(root, TEST_DIR), { recursive: true, force: true });
  mkdirSync(join(root, TEST_DIR), { recursive: true });
  writeFileSync(join(root, TEST_DIR, FILE), stringify({ ...spec, tests }, { lineWidth: 0 }));
  const r = spawnSync(process.execPath, [RUNNER, 'test', '--root', root], { encoding: 'utf8', cwd: REPO });
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  assert.equal(r.status, 0, out);
  assert.deepEqual(out.split(/\r?\n/).filter((l) => l.startsWith('막음:')), []);
}

test('S441-09 ① 경보 파일은 17개이고 이름·severity·kind·for·런북·대시보드 주석이 정본 표와 같다', () => {
  const rules = alertRules();
  assert.equal(rules.length, 17);
  assert.deepEqual(rules.map((r) => r.alert).sort(), Object.keys(EXPECTED).sort());

  for (const rule of rules) {
    const want = EXPECTED[rule.alert];
    assert.ok(want, `정본 표에 없는 경보 ${rule.alert}`);
    assert.equal(rule.for, want.for, `${rule.alert}: for`);
    assert.equal(rule.labels?.severity, want.severity, `${rule.alert}: severity`);
    assert.equal(rule.labels?.kind, want.kind, `${rule.alert}: kind`);
    // 식은 공백만 지우고 정확히 견준다. 다른 rule을 읽거나 임계가 바뀌면 통과하지 않는다.
    assert.equal(String(rule.expr ?? '').replace(/\s+/g, ''), want.expr.replace(/\s+/g, ''), `${rule.alert}: expr`);
    assert.ok(String(rule.annotations?.summary ?? '').trim(), `${rule.alert}: summary`);
    assert.match(String(rule.annotations?.runbook_url ?? ''), new RegExp(`/docs/runbooks/${want.runbook}\\.md$`), `${rule.alert}: runbook_url`);
    assert.equal(rule.annotations?.dashboard_url, '/d/peaket-svc-ops-svc', `${rule.alert}: dashboard_url`);
  }
  // 새 경보 경로(SNS·CloudWatch)를 만들지 않는다(주석에 적은 '만들지 않는다'는 세지 않는다).
  const text = read(RULES);
  assert.doesNotMatch(text, /aws_cloudwatch_metric_alarm|AWS::CloudWatch::Alarm|aws_sns_topic/, 'CloudWatch·SNS 경보를 만들었다');
});

test('S441-09 ② WAF 급증 다섯의 발생·비발생 시계열이 promtool을 통과한다', () => {
  runGroups('S441-09 ①');
});

test('S441-09 ③ CloudTrail 즉시 경보 넷의 발생·비발생 시계열이 promtool을 통과한다', () => {
  runGroups('S441-09 ②');
});

test('S441-09 ④ CloudTrail 5분 경보 다섯의 발생·비발생 시계열이 promtool을 통과한다', () => {
  runGroups('S441-09 ③');
});

test('S441-09 ⑤ 스캔 stale·실패 세 경보의 발생·비발생 시계열이 promtool을 통과한다', () => {
  runGroups('S441-09 ④');
});

test('S441-09 ⑥ 한 번도 성공하지 않은 환경(0)의 stale 비발생 시계열이 promtool을 통과한다', () => {
  runGroups('S441-09 ⑤');
});

test('S441-10 ① alert-check가 통과하고 정본 허용 라벨에 webacl이 있다', () => {
  read(RULES);
  const doc = read(DOC);
  const allowed = doc.split(/\r?\n/).find((l) => l.startsWith('- 허용 라벨(Label):'));
  assert.ok(allowed, `${DOC}: §8 허용 라벨 줄이 없다`);
  assert.match(allowed, /`webacl`/, `${DOC}: 허용 라벨에 webacl이 없다`);

  const r = spawnSync(process.execPath, [ALERT_CHECK], { encoding: 'utf8', cwd: REPO });
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  assert.equal(r.status, 0, out);
  assert.match(out, /alert-check: .* 통과/);
});

test('S441-10 ② RB-42 런북이 17개 경보 이름과 T4 미실행 경계를 담는다', () => {
  // 경보 파일이 없으면 런북만 맞아도 이 묶음은 끝난 것이 아니다.
  assert.ok(existsSync(join(REPO, ...RULES.split('/'))), `규칙 파일이 없다: ${RULES}`);
  const runbook = read(RUNBOOK);
  for (const name of Object.keys(EXPECTED)) assert.ok(runbook.includes(name), `RB-42에 ${name}이 없다`);
  assert.match(runbook, /미실행/, 'RB-42에 T4 미실행 표시가 없다');
  for (const link of ['RB-37', 'RB-26', 'RB-13']) assert.ok(runbook.includes(link), `RB-42에 ${link} 링크가 없다`);
});
