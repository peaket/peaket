// WAF 로그·CloudTrail 보안 감사 T1의 정적 시험(F-09-6-t1, BOT-140, 시험 S441-01·S441-11~S441-14).
// 정본: docs/review/plans/F-09-6-t1.md §4·§5.4·§6, ADR-0441 결정 1·2·4·7, docs/infra.md §9, docs/observability.md §5·§8·§9.
// AWS·Terraform·Docker를 부르지 않는다. 파일을 읽어 HCL 블록·YAML·JSON을 본다.
// 구현 전에는 infra/modules/security-audit·deploy/jobs/security-log-scan.yaml·deploy/security/audit-rules.json이 없어 실패한다.
// 실행(저장소 뿌리): node --test tools/ci/f09-6-t1.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAllDocuments } from 'yaml';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const MODULE_DIR = join(REPO, 'infra', 'modules', 'security-audit');
const MODULE_FILES = ['versions.tf', 'variables.tf', 'main.tf', 'outputs.tf'];
const STAGING_DIR = join(REPO, 'infra', 'stacks', 'staging');
const IAC_CHECK = join(REPO, '.github', 'workflows', 'iac-check.yml');
const RULES_FILE = join(REPO, 'deploy', 'security', 'audit-rules.json');
const JOB_FILE = join(REPO, 'deploy', 'jobs', 'security-log-scan.yaml');
const ALERT_FILE = join(REPO, 'deploy', 'platform', 'observability', 'alerts', 'security-audit.yaml');
const JOB_SOURCE = join(REPO, 'services', 'ops-svc', 'src', 'jobs', 'security-log-scan.ts');

const RULE_IDS = [
  'waf-blocked',
  'waf-console-ip-denied',
  'waf-rate-limit',
  'waf-count-mode',
  'waf-bot-control',
  'cloudtrail-root-activity',
  'cloudtrail-trail-tampered',
  'cloudtrail-break-glass-used',
  'cloudtrail-protected-kms-disabled',
  'cloudtrail-protected-kms-policy-change',
  'cloudtrail-iam-change',
  'cloudtrail-log-bucket-change',
  'cloudtrail-security-group-change',
  'cloudtrail-console-login-without-mfa',
];

const ALERT_NAMES = [
  'waf_blocked_spike',
  'waf_console_ip_denied_spike',
  'waf_rate_limit_hits',
  'waf_count_mode_spike',
  'waf_bot_control_count_spike',
  'cloudtrail_root_activity',
  'cloudtrail_trail_tampered',
  'cloudtrail_break_glass_used',
  'cloudtrail_protected_kms_disabled',
  'cloudtrail_protected_kms_policy_change',
  'cloudtrail_iam_change',
  'cloudtrail_log_bucket_change',
  'cloudtrail_security_group_change',
  'cloudtrail_console_login_without_mfa',
  'waf_log_scan_stale',
  'cloudtrail_audit_scan_stale',
  'security_audit_scan_failed',
];

const rel = (abs) => relative(REPO, abs).split(sep).join('/');
const read = (abs) => {
  assert.ok(existsSync(abs), `파일이 없다: ${rel(abs)}`);
  return readFileSync(abs, 'utf8');
};
const exists = (abs) => existsSync(abs);

// ---- HCL 조각 읽기(주석은 지우고, 문자열 안의 괄호는 세지 않는다) ----

function stripComments(src) {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1];
    if (c === '"') {
      let j = i + 1;
      while (j < src.length && src[j] !== '"') j += src[j] === '\\' ? 2 : 1;
      out += src.slice(i, j + 1);
      i = j + 1;
    } else if (c === '#' || (c === '/' && n === '/')) {
      while (i < src.length && src[i] !== '\n') i += 1;
    } else if (c === '/' && n === '*') {
      const stop = src.indexOf('*/', i + 2);
      i = stop < 0 ? src.length : stop + 2;
    } else {
      out += c;
      i += 1;
    }
  }
  return out;
}

function balancedFrom(code, open) {
  const close = { '{': '}', '[': ']' }[code[open]];
  if (!close) throw new Error(`여는 괄호가 아니다(위치 ${open})`);
  let depth = 0;
  for (let i = open; i < code.length; i += 1) {
    const c = code[i];
    if (c === '"') {
      let j = i + 1;
      while (j < code.length && code[j] !== '"') j += code[j] === '\\' ? 2 : 1;
      i = j;
      continue;
    }
    if (c === code[open]) depth += 1;
    if (c === close) {
      depth -= 1;
      if (depth === 0) return code.slice(open, i + 1);
    }
  }
  throw new Error(`괄호 짝이 맞지 않는다(위치 ${open})`);
}

function blocksOf(code) {
  const out = [];
  const re = /^(resource|data|variable|output|module|provider|locals|terraform)((?:\s+"[^"]*")*)\s*\{/gm;
  for (let m = re.exec(code); m; m = re.exec(code)) {
    const open = m.index + m[0].length - 1;
    const body = balancedFrom(code, open);
    out.push({ kind: m[1], labels: [...m[2].matchAll(/"([^"]*)"/g)].map((x) => x[1]), body });
    re.lastIndex = open + body.length;
  }
  return out;
}

function loadModule() {
  for (const f of MODULE_FILES) assert.ok(exists(join(MODULE_DIR, f)), `모듈 파일이 없다: infra/modules/security-audit/${f}`);
  const code = MODULE_FILES.map((f) => stripComments(readFileSync(join(MODULE_DIR, f), 'utf8'))).join('\n');
  return { code, blocks: blocksOf(code) };
}
function blockOf(blocks, kind, ...labels) {
  const found = blocks.filter((b) => b.kind === kind && labels.every((l, i) => b.labels[i] === l));
  assert.equal(found.length, 1, `${kind} ${labels.join('.')} 블록이 ${found.length}개다(하나여야 한다)`);
  return found[0].body;
}
const resource = (blocks, type, name) => blockOf(blocks, 'resource', type, name);
const variable = (blocks, name) => blockOf(blocks, 'variable', name);
const listValues = (text) => [...text.matchAll(/"([^"]*)"/g)].map((m) => m[1]);
function defaultOf(body) {
  const m = /^\s*default\s*=\s*(.+)$/m.exec(body);
  if (!m) return undefined;
  const v = m[1].trim();
  const s = /^"((?:[^"\\]|\\.)*)"$/.exec(v);
  return s ? s[1] : v;
}

/** 12자리 계정 ID·AKIA·계정이 박힌 ARN이 없어야 한다(계획 T1-10). */
function assertNoAccountValues(text, label) {
  assert.doesNotMatch(text, /(?<!\d)\d{12}(?!\d)/, `${label}: 12자리 계정 ID가 있다`);
  assert.doesNotMatch(text, /\bAKIA[0-9A-Z]{16}\b/, `${label}: AKIA 액세스 키가 있다`);
  assert.doesNotMatch(text, /arn:aws:[^"\s]*:\d{12}:/, `${label}: 계정이 박힌 ARN이 있다`);
}

function readJson(abs) {
  const text = read(abs);
  try {
    return JSON.parse(text);
  } catch {
    assert.fail(`${rel(abs)}: JSON을 읽지 못했다`);
  }
}

function yamlObjects(abs) {
  const docs = parseAllDocuments(read(abs));
  for (const d of docs) assert.deepEqual(d.errors, [], `${rel(abs)}: YAML을 읽지 못했다`);
  return docs.map((d) => d.toJS()).filter((v) => v !== null && v !== undefined);
}

// ---- 시험 ----

test('S441-11 (BOT-140) security-audit 모듈은 최소 IAM(S3 읽기·LookupEvents 지역 조건·KMS 복호화)과 Pod Identity 자리만 만든다', () => {
  const { code, blocks } = loadModule();

  // 모듈 네 파일·Terraform 판·provider 블록 없음
  const versions = stripComments(readFileSync(join(MODULE_DIR, 'versions.tf'), 'utf8'));
  assert.match(versions, /required_version\s*=\s*">= 1\.11\.0, < 2\.0\.0"/);
  assert.match(versions, /source\s*=\s*"hashicorp\/aws"/);
  assert.equal(blocks.filter((b) => b.kind === 'provider').length, 0, '모듈에 provider 블록이 있다');

  // 입력 기본값(계획 §5.4)
  assert.match(variable(blocks, 'name_prefix'), /type\s*=\s*string/);
  assert.match(variable(blocks, 'waf_log_bucket_arns'), /default\s*=\s*\[\s*\]/);
  assert.match(variable(blocks, 'waf_log_kms_key_arns'), /default\s*=\s*\[\s*\]/);
  assert.match(variable(blocks, 'cloudtrail_regions'), /default\s*=\s*\[\s*"ap-northeast-2"\s*,\s*"us-east-1"\s*\]/);
  assert.equal(defaultOf(variable(blocks, 'enable_pod_identity')), 'false');
  assert.equal(defaultOf(variable(blocks, 'cluster_name')), '');
  assert.equal(defaultOf(variable(blocks, 'namespace')), 'platform');
  assert.equal(defaultOf(variable(blocks, 'service_account')), 'security-log-scan');

  // 정책 동작: 허용 여섯(신뢰 sts 둘 포함) 밖의 동작·쓰기·삭제·iam이 없다
  const actionLists = [...code.matchAll(/\b(?:actions|Action)\s*=\s*(\[[^\]]*\]|"[^"]*")/g)].map((m) => m[1]);
  assert.ok(actionLists.length >= 1, '정책 동작 칸이 없다');
  const actions = [...new Set(actionLists.flatMap(listValues))].sort();
  const allowed = new Set([
    's3:ListBucket',
    's3:GetObject',
    'cloudtrail:LookupEvents',
    'kms:Decrypt',
    'sts:AssumeRole',
    'sts:TagSession',
  ]);
  for (const action of actions) assert.ok(allowed.has(action), `허용하지 않은 IAM 동작: ${action}`);
  for (const needed of ['s3:ListBucket', 's3:GetObject', 'cloudtrail:LookupEvents', 'kms:Decrypt']) assert.ok(actions.includes(needed), `${needed}가 없다`);
  assert.doesNotMatch(code, /\bs3:(Put|Delete|Create|Abort|Restore|Tag)\w*/);
  assert.doesNotMatch(code, /\biam:\w+/);
  assert.doesNotMatch(code, /"s3:\*"|"cloudtrail:\*"|"kms:\*"/);
  assert.doesNotMatch(code, /\bNotAction\b|\bnot_actions\b/);
  assert.doesNotMatch(code, /\b(?:actions|Action)\s*=\s*(\[[^\]]*"\*"|"\*")/);

  // cloudtrail:LookupEvents는 Resource "*"지만 aws:RequestedRegion으로 좁힌다
  const lookupAt = code.indexOf('cloudtrail:LookupEvents');
  assert.ok(lookupAt >= 0, 'cloudtrail:LookupEvents가 없다');
  const lookupWindow = code.slice(Math.max(0, lookupAt - 900), lookupAt + 1400);
  assert.match(lookupWindow, /aws:RequestedRegion|RequestedRegion/);
  assert.match(lookupWindow, /var\.cloudtrail_regions/);

  // S3는 버킷 ARN과 버킷/*만, KMS는 키 ARN만
  for (const action of ['s3:ListBucket', 's3:GetObject', 'kms:Decrypt']) {
    const at = code.indexOf(action);
    assert.ok(at >= 0, `${action}가 없다`);
    const window = code.slice(Math.max(0, at - 500), at + 900);
    if (action === 'kms:Decrypt') assert.match(window, /var\.waf_log_kms_key_arns/);
    else assert.match(window, /var\.waf_log_bucket_arns/);
    if (action === 's3:GetObject') assert.match(window, /\/\*/);
  }

  // 역할은 EKS Pod Identity만, 연결은 enable_pod_identity로만
  const role = blocks.find((b) => b.kind === 'resource' && b.labels[0] === 'aws_iam_role');
  assert.ok(role, 'IAM 역할이 없다');
  const trustDocName = /assume_role_policy\s*=\s*data\.aws_iam_policy_document\.([A-Za-z0-9_]+)/.exec(role.body)?.[1];
  const trustDocs = trustDocName
    ? blocks.filter((b) => b.kind === 'data' && b.labels[0] === 'aws_iam_policy_document' && b.labels[1] === trustDocName)
    : [];
  const trust = [role.body, ...trustDocs.map((b) => b.body)].join('\n');
  assert.match(trust, /pods\.eks\.amazonaws\.com/);
  assert.match(trust, /sts:AssumeRole/);
  assert.doesNotMatch(trust, /"\*"/, '신뢰 정책에 "*" 주체가 있다');
  const assoc = blocks.find((b) => b.kind === 'resource' && b.labels[0] === 'aws_eks_pod_identity_association');
  assert.ok(assoc, 'Pod Identity 연결이 없다');
  assert.match(assoc.body, /count\s*=\s*var\.enable_pod_identity\s*\?\s*1\s*:\s*0/);
  assert.match(assoc.body, /cluster_name\s*=\s*var\.cluster_name/);
  assert.match(assoc.body, /namespace\s*=\s*var\.namespace/);
  assert.match(assoc.body, /service_account\s*=\s*var\.service_account/);
  assert.match(assoc.body, /role_arn\s*=\s*aws_iam_role\./);
  assert.equal(blocks.filter((b) => b.kind === 'resource' && (b.labels[0] === 'aws_iam_access_key' || b.labels[0] === 'aws_iam_user')).length, 0, '정적 키·IAM 사용자를 만든다');

  // 출력 셋
  for (const name of ['role_arn', 'service_account', 'cloudtrail_regions']) blockOf(blocks, 'output', name);

  assertNoAccountValues(code, 'security-audit 모듈');
});

test('S441-12 (BOT-140) 작업 YAML은 suspend된 CronJob 둘(5분·1분)과 규칙 ConfigMap·최소 권한 파드를 둔다', () => {
  const objects = yamlObjects(JOB_FILE);
  const config = objects.find((o) => o.kind === 'ConfigMap' && o.metadata?.name === 'security-audit-rules');
  assert.ok(config, 'ConfigMap security-audit-rules가 없다');
  const rulesText = config.data?.['rules.json'];
  assert.equal(typeof rulesText, 'string', 'ConfigMap data.rules.json이 문자열이 아니다');
  const rules = JSON.parse(rulesText);
  assert.deepEqual(rules.rules.map((r) => r.id).sort(), [...RULE_IDS].sort());

  const cronJobs = objects.filter((o) => o.kind === 'CronJob');
  assert.deepEqual(cronJobs.map((c) => c.metadata.name).sort(), ['cloudtrail-audit-scan', 'waf-log-scan']);
  const periods = {
    'waf-log-scan': { schedule: /^\*\/5 \* \* \* \*$/, source: 'waf', seconds: 300 },
    'cloudtrail-audit-scan': { schedule: /^\*\/1 \* \* \* \*$/, source: 'cloudtrail', seconds: 60 },
  };
  for (const cron of cronJobs) {
    const want = periods[cron.metadata.name];
    assert.ok(want, `모르는 CronJob ${cron.metadata.name}`);
    assert.equal(cron.metadata.namespace, 'platform');
    assert.match(cron.spec.schedule, want.schedule, `${cron.metadata.name}: 일정`);
    assert.equal(cron.spec.timeZone, 'Etc/UTC');
    assert.equal(cron.spec.concurrencyPolicy, 'Forbid');
    assert.equal(cron.spec.suspend, true, `${cron.metadata.name}: T4 전에는 suspend`);
    assert.ok(cron.spec.startingDeadlineSeconds > 0 && cron.spec.startingDeadlineSeconds < want.seconds, `${cron.metadata.name}: startingDeadlineSeconds`);
    const job = cron.spec.jobTemplate.spec;
    assert.ok(job.activeDeadlineSeconds > 0 && job.activeDeadlineSeconds < want.seconds, `${cron.metadata.name}: activeDeadlineSeconds`);
    assert.ok(job.backoffLimit <= 1, `${cron.metadata.name}: backoffLimit`);

    const pod = job.template.spec;
    assert.equal(pod.restartPolicy, 'Never');
    assert.equal(pod.automountServiceAccountToken, false);
    assert.equal(pod.securityContext?.runAsNonRoot, true);
    assert.equal(pod.securityContext?.seccompProfile?.type, 'RuntimeDefault');
    assert.equal(pod.serviceAccountName, 'security-log-scan');
    assert.equal(pod.containers.length, 1);
    const box = pod.containers[0];
    assert.equal(box.name, cron.metadata.name);
    assert.equal(box.securityContext?.allowPrivilegeEscalation, false);
    assert.equal(box.securityContext?.readOnlyRootFilesystem, true);
    assert.deepEqual(box.securityContext?.capabilities?.drop, ['ALL']);
    assert.equal(box.securityContext?.privileged, undefined);
    const cmd = [...(box.command ?? []), ...(box.args ?? [])].join(' ');
    assert.ok(cmd.includes('dist/jobs/security-log-scan.js'), `${cron.metadata.name}: 실행 파일`);
    assert.match(cmd, new RegExp(`--source(=|\\s)${want.source}`), `${cron.metadata.name}: --source`);
    assert.match(cmd, /--rules(=|\s)\S*rules\.json/, `${cron.metadata.name}: --rules`);
  }

  const text = read(JOB_FILE);
  assert.match(text, /--pushgateway|PEAKET_PUSHGATEWAY_URL/, 'Pushgateway 주소 자리가 없다');
  for (const name of [
    'PEAKET_WAF_LOG_BUCKET',
    'PEAKET_WAF_LOG_PREFIX',
    'PEAKET_WAF_LOG_REGION',
    'PEAKET_CLOUDTRAIL_REGIONS',
    'PEAKET_BREAK_GLASS_ROLE_ARN',
    'PEAKET_PROTECTED_KMS_KEY_IDS',
    'PEAKET_PROTECTED_BUCKET_NAMES',
    'PEAKET_OPS_SECURITY_GROUP_IDS',
    'PEAKET_PUSHGATEWAY_URL',
  ]) {
    assert.ok(text.includes(name), `${name} 환경 값 자리가 없다`);
  }
  assertNoAccountValues(text, 'deploy/jobs/security-log-scan.yaml');
});

test('S441-13 (BOT-140) 스테이징 스택은 enable_security_audit(기본 false)로 모듈을 부르고 iac-check가 모듈을 검증한다', () => {
  const stackFile = join(STAGING_DIR, 'security-audit.tf');
  assert.ok(exists(stackFile), 'infra/stacks/staging/security-audit.tf가 없다');
  const stack = blocksOf(stripComments(readFileSync(stackFile, 'utf8')));
  const mod = blockOf(stack, 'module', 'security_audit');
  assert.match(mod, /count\s*=\s*var\.enable_security_audit\s*\?\s*1\s*:\s*0/);
  assert.match(mod, /source\s*=\s*"\.\.\/\.\.\/modules\/security-audit"/);
  for (const name of [
    'name_prefix',
    'waf_log_bucket_arns',
    'waf_log_kms_key_arns',
    'cloudtrail_regions',
    'enable_pod_identity',
    'cluster_name',
    'tags',
  ]) {
    assert.match(mod, new RegExp(`\\b${name}\\s*=`), `모듈 입력 ${name}이 없다`);
  }

  const vars = blocksOf(stripComments(readFileSync(join(STAGING_DIR, 'variables.tf'), 'utf8')));
  assert.equal(defaultOf(variable(vars, 'enable_security_audit')), 'false');

  const outs = blocksOf(stripComments(readFileSync(join(STAGING_DIR, 'outputs.tf'), 'utf8')));
  const outBodies = outs.filter((b) => b.kind === 'output' && b.body.includes('module.security_audit'));
  assert.ok(outBodies.length >= 1, 'security_audit 모듈 출력이 없다');

  const iac = read(IAC_CHECK);
  const line = iac.split(/\r?\n/).find((l) => /for module in infra\/modules\//.test(l));
  assert.ok(line, 'iac-check에 모듈 검증 줄이 없다');
  assert.ok(line.split(/[\s;]+/).includes('infra/modules/security-audit'), `iac-check 모듈 줄에 security-audit이 없다: ${line.trim()}`);

  assertNoAccountValues(stripComments(readFileSync(stackFile, 'utf8')), 'infra/stacks/staging/security-audit.tf');
});

test('S441-14 (BOT-140) 규칙·경보·런북·정본·도구 등재가 서로 같은 14규칙·17경보를 가리킨다', () => {
  // 규칙 파일
  const rules = readJson(RULES_FILE);
  assert.equal(rules.version, 1);
  assert.deepEqual(rules.windowSeconds, { waf: 300, cloudtrail: 60 });
  assert.deepEqual(rules.rules.map((r) => r.id).sort(), [...RULE_IDS].sort());
  assertNoAccountValues(read(RULES_FILE), 'deploy/security/audit-rules.json');

  // 경보 파일: 17개 이름
  const docs = parseAllDocuments(read(ALERT_FILE));
  const alertRules = docs
    .map((d) => d.toJS())
    .filter((v) => v?.kind === 'PrometheusRule')
    .flatMap((v) => v.spec.groups.flatMap((g) => g.rules ?? []))
    .filter((r) => r.alert);
  assert.deepEqual(alertRules.map((r) => r.alert).sort(), [...ALERT_NAMES].sort());

  // ops-svc 진입점·스크립트·의존성
  const pkg = JSON.parse(read(join(REPO, 'services', 'ops-svc', 'package.json')));
  assert.match(pkg.scripts['security-audit:scan'], /dist\/jobs\/security-log-scan\.js/);
  assert.ok(pkg.dependencies['@aws-sdk/client-cloudtrail'], '@aws-sdk/client-cloudtrail 의존성이 없다');
  const jobSource = read(JOB_SOURCE);
  for (const token of ['--source', '--rules', '--pushgateway', 'return 2', 'return 1', 'return 0']) {
    assert.ok(jobSource.includes(token), `security-log-scan.ts에 ${token}이 없다`);
  }

  // 정본·런북·도구 등재
  const observability = read(join(REPO, 'docs', 'observability.md'));
  for (const metric of [
    'security_audit_window_events',
    'security_audit_rule_enabled',
    'security_audit_scan_result',
    'security_audit_scan_records',
    'security_audit_unknown_rule_records',
    'security_audit_scan_last_success_timestamp_seconds',
  ]) {
    assert.ok(observability.includes(metric), `docs/observability.md에 ${metric}이 없다`);
  }
  for (const name of ['waf_blocked_spike', 'cloudtrail_root_activity', 'security_audit_scan_failed']) {
    assert.ok(observability.includes(name), `docs/observability.md에 ${name} 경보가 없다`);
  }
  const allowed = observability.split(/\r?\n/).find((l) => l.startsWith('- 허용 라벨(Label):'));
  assert.match(String(allowed), /`webacl`/, 'docs/observability.md §8 허용 라벨에 webacl이 없다');

  const infra = read(join(REPO, 'docs', 'infra.md'));
  assert.ok(infra.includes('RB-42'), 'docs/infra.md §9에 RB-42가 없다');
  assert.ok(infra.includes('security-log-scan'), 'docs/infra.md에 security-log-scan이 없다');

  const asvs = read(join(REPO, 'docs', 'security', 'asvs', 'auth.md'));
  assert.ok(asvs.includes('RB-42'), 'docs/security/asvs/auth.md에 RB-42가 없다');

  const runbook = read(join(REPO, 'docs', 'runbooks', 'RB-42.md'));
  for (const name of ALERT_NAMES) assert.ok(runbook.includes(name), `RB-42에 ${name}이 없다`);
  assert.match(runbook, /미실행/, 'RB-42에 T4 미실행 표시가 없다');
  assert.ok(read(join(REPO, 'docs', 'runbooks', 'index.md')).includes('RB-42.md'), '런북 색인에 RB-42가 없다');

  assert.ok(read(join(REPO, 'tools', 'ci', 'README.md')).includes('f09-6-t1.test.mjs'), 'tools/ci/README.md에 f09-6-t1.test.mjs가 없다');
  assert.ok(read(join(REPO, 'deploy', 'jobs', 'README.md')).includes('security-log-scan'), 'deploy/jobs/README.md에 security-log-scan이 없다');
});
