// INF-020-evidence-2026-12-16 정적 시험(INF-020 ⑩·⑪, F-01-1, F-01-6).
// 정본: docs/BUILD_ORDER.md:833 ⑩⑪, docs/infra.md:563(진단 증거 통제)·564(증거 버킷과의 구분),
// docs/observability.md §5 '진단 증거'·'경보 보내는 길'·§9 681행, docs/security/asvs/delivery.md 14.2.4,
// docs/security/secrets-and-keys.md '진단 증거 KMS 키', docs/devops.md:281·462, ADR-0070 결정 1, ADR-0331 결정 9.
// - Terraform·AWS·Docker·클러스터는 부르지 않는다. HCL 조각과 YAML을 읽어 값의 모양만 본다.
// 실행(저장소 뿌리): node --test tools/ci/inf020-evidence.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const MODULE = 'infra/modules/evidence-bucket';
const MODULE_DIR = join(REPO, 'infra', 'modules', 'evidence-bucket');
const STAGING_DIR = join(REPO, 'infra', 'stacks', 'staging');
const AM_DIR = join(REPO, 'deploy', 'platform', 'observability', 'alertmanager');

const read = (rel) => readFileSync(join(REPO, ...rel.split('/')), 'utf8');
const readFile = (file) => readFileSync(file, 'utf8');
const exists = (rel) => existsSync(join(REPO, ...rel.split('/')));

// ---- HCL 조각 읽기(f06-6-t3.test.mjs와 같은 방법: 주석은 지우고 문자열 밖 괄호만 센다) ----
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
    } else if (c === '<' && n === '<') {
      const m = /^<<-?([A-Za-z_][A-Za-z0-9_]*)\r?\n/.exec(src.slice(i));
      if (!m) {
        out += c;
        i += 1;
        continue;
      }
      const end = new RegExp(`\\n\\s*${m[1]}\\s*(\\r?\\n|$)`).exec(src.slice(i + m[0].length));
      const stop = end ? i + m[0].length + end.index + end[0].length : src.length;
      out += src.slice(i, stop);
      i = stop;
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

function stringEnd(code, at) {
  let j = at + 1;
  while (j < code.length && code[j] !== '"') j += code[j] === '\\' ? 2 : 1;
  return j;
}

function balancedFrom(code, open) {
  const close = { '{': '}', '[': ']' }[code[open]];
  if (!close) throw new Error(`여는 괄호가 아니다(위치 ${open}: ${code[open]})`);
  let depth = 0;
  for (let i = open; i < code.length; i += 1) {
    const c = code[i];
    if (c === '"') {
      i = stringEnd(code, i);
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

function readCode(file) {
  assert.ok(existsSync(file), `파일이 없다: ${file.slice(REPO.length + 1).split('\\').join('/')}`);
  return stripComments(readFile(file));
}

function loadModule() {
  for (const file of ['versions.tf', 'variables.tf', 'main.tf', 'outputs.tf']) {
    assert.ok(existsSync(join(MODULE_DIR, file)), `모듈 파일이 없다: ${MODULE}/${file}`);
  }
  assert.ok(existsSync(join(MODULE_DIR, 'README.md')), `모듈 README가 없다: ${MODULE}/README.md`);
  const code = ['versions.tf', 'variables.tf', 'main.tf', 'outputs.tf'].map((f) => readCode(join(MODULE_DIR, f))).join('\n');
  return { code, blocks: blocksOf(code) };
}

function blockOf(blocks, kind, ...labels) {
  const found = blocks.filter((b) => b.kind === kind && labels.every((label, i) => b.labels[i] === label));
  assert.equal(found.length, 1, `${kind} ${labels.join('.')} 블록이 ${found.length}개다(하나여야 한다)`);
  return found[0].body;
}
const resource = (blocks, type, name) => blockOf(blocks, 'resource', type, name);
const variable = (blocks, name) => blockOf(blocks, 'variable', name);
const output = (blocks, name) => blockOf(blocks, 'output', name);
function defaultOf(body) {
  const m = /^\s*default\s*=\s*(.+)$/m.exec(body);
  if (!m) return undefined;
  const value = m[1].trim();
  const s = /^"((?:[^"\\]|\\.)*)"$/.exec(value);
  return s ? s[1] : value;
}

test('INF020-EV ① [ASVS v5.0.0-14.2.4] 진단 증거 버킷 모듈은 lifecycle.json을 그대로 싣고 공개 차단·버전·SSE-KMS·태그 쓰기 거부·암호화만 하는 서비스 역할을 두며 Object Lock을 켜지 않는다', () => {
  const { code, blocks } = loadModule();

  // lifecycle.json은 원천 그대로(14일 standard·30일 hold·이전 판 1일·조각 1일)이고 main.tf가 file()로 읽는다
  const lifecyclePath = join(MODULE_DIR, 'lifecycle.json');
  assert.ok(existsSync(lifecyclePath), 'lifecycle.json이 없다');
  const lifecycle = JSON.parse(readFile(lifecyclePath));
  assert.equal(lifecycle.Rules.find((r) => r.Filter?.Tag?.Value === 'standard')?.Expiration?.Days, 14);
  assert.equal(lifecycle.Rules.find((r) => r.Filter?.Tag?.Value === 'hold')?.Expiration?.Days, 30);
  assert.equal(lifecycle.Rules.find((r) => r.Expiration?.ExpiredObjectDeleteMarker === true)?.NoncurrentVersionExpiration?.NoncurrentDays, 1);
  assert.equal(lifecycle.Rules.find((r) => r.Expiration?.ExpiredObjectDeleteMarker === true)?.AbortIncompleteMultipartUpload?.DaysAfterInitiation, 1);
  assert.match(code, /jsondecode\(\s*file\("\$\{path\.module\}\/lifecycle\.json"\)\s*\)/, 'main.tf가 lifecycle.json을 jsondecode(file())로 읽지 않는다');

  // 진단 증거 버킷은 Object Lock을 쓰지 않는다(14일 태그 수명 주기와 충돌한다). 7년 보존은 조사 증거·공개 감사 체크포인트 버킷 몫이다
  assert.doesNotMatch(code, /aws_s3_bucket_object_lock_configuration/, '진단 증거 버킷에 Object Lock 설정이 있다');
  const bucket = resource(blocks, 'aws_s3_bucket', 'evidence');
  assert.match(bucket, /object_lock_enabled\s*=\s*false/, '진단 증거 버킷은 Object Lock을 끈 채로 만든다');
  assert.match(bucket, /force_destroy\s*=\s*false/);
  assert.match(code, /\$\{var\.name_prefix\}-evidence/, '버킷 이름이 name_prefix로 만들어진다');

  const versioning = resource(blocks, 'aws_s3_bucket_versioning', 'evidence');
  assert.match(versioning, /status\s*=\s*"Enabled"/);
  const pab = resource(blocks, 'aws_s3_bucket_public_access_block', 'evidence');
  for (const key of ['block_public_acls', 'block_public_policy', 'ignore_public_acls', 'restrict_public_buckets']) {
    assert.match(pab, new RegExp(`${key}\\s*=\\s*true`), `공개 차단 ${key}`);
  }
  const sse = resource(blocks, 'aws_s3_bucket_server_side_encryption_configuration', 'evidence');
  assert.match(sse, /sse_algorithm\s*=\s*"aws:kms"/);
  assert.match(sse, /kms_master_key_id\s*=\s*aws_kms_key\.evidence\.arn/);
  assert.match(sse, /bucket_key_enabled\s*=\s*true/);

  // 수명 주기 규칙은 lifecycle.json을 그대로 옮긴다(규칙 값을 여기에 손으로 다시 적지 않는다)
  const lifecycleRule = resource(blocks, 'aws_s3_bucket_lifecycle_configuration', 'evidence');
  assert.match(lifecycleRule, /for_each\s*=\s*local\.lifecycle_rules/);
  assert.match(lifecycleRule, /rule\.value\.ID/);
  assert.match(lifecycleRule, /rule\.value\.Status/);
  assert.match(lifecycleRule, /NoncurrentVersionExpiration/);
  assert.match(lifecycleRule, /AbortIncompleteMultipartUpload/);
  assert.match(lifecycleRule, /ExpiredObjectDeleteMarker/);
  assert.match(lifecycleRule, /depends_on\s*=\s*\[aws_s3_bucket_versioning\.evidence\]/);

  // 전용 KMS 키: 자동 회전·관리 문·서비스 역할은 암호화만·긴급 접근 역할만 복호화
  const key = resource(blocks, 'aws_kms_key', 'evidence');
  assert.match(key, /enable_key_rotation\s*=\s*true/);
  assert.match(key, /policy\s*=\s*local\.evidence_key_policy/);
  const alias = resource(blocks, 'aws_kms_alias', 'evidence');
  assert.match(alias, /alias\/\$\{var\.name_prefix\}-evidence/);
  assert.match(code, /kms:Decrypt/, '긴급 접근 역할의 복호화 문이 없다');
  assert.match(code, /var\.emergency_access_role_arns/, '복호화 주체가 emergency_access_role_arns가 아니다');
  assert.match(code, /kms:GenerateDataKey/);
  assert.match(code, /kms:Encrypt/);
  assert.equal(defaultOf(variable(blocks, 'emergency_access_role_arns')), '[]', '긴급 접근 역할 기본값은 빈 목록이어야 한다');
  assert.match(variable(blocks, 'emergency_access_role_arns'), /type\s*=\s*list\(string\)/);

  // 버킷 정책: TLS 아닌 요청 거부, peaket-retention이 standard가 아닌 쓰기 거부(태그 없는 쓰기도 StringNotEquals로 거부된다)
  const bucketPolicyDoc = blockOf(blocks, 'data', 'aws_iam_policy_document', 'evidence');
  assert.match(bucketPolicyDoc, /DenyInsecureTransport/);
  assert.match(bucketPolicyDoc, /aws:SecureTransport/);
  assert.match(bucketPolicyDoc, /values\s*=\s*\["false"\]/);
  assert.match(bucketPolicyDoc, /DenyWriteWithoutRetentionTag|DenyMissingRetentionTag|s3:RequestObjectTag\/peaket-retention/);
  assert.match(bucketPolicyDoc, /s3:RequestObjectTag\/peaket-retention/);
  assert.match(bucketPolicyDoc, /StringNotEquals/);
  assert.match(bucketPolicyDoc, /values\s*=\s*\["standard"\]/);
  assert.match(bucketPolicyDoc, /actions\s*=\s*\["s3:PutObject"\]/);
  assert.equal((bucketPolicyDoc.match(/effect\s*=\s*"Deny"/g) ?? []).length, 2, '버킷 정책 거부 문은 둘이어야 한다');
  resource(blocks, 'aws_s3_bucket_policy', 'evidence');

  // 서비스 역할: 자기 접두사 evidence-collector/*에만 PutObject·PutObjectTagging, KMS는 Encrypt·GenerateDataKey만(Decrypt 없음)
  const role = resource(blocks, 'aws_iam_role', 'evidence_collector');
  assert.match(role, /name\s*=\s*"\$\{var\.name_prefix\}-evidence-collector"/);
  const allDocs = blocks.filter((b) => b.kind === 'data' && b.labels[0] === 'aws_iam_policy_document').map((b) => b.body).join('\n');
  assert.match(allDocs, /pods\.eks\.amazonaws\.com/);
  assert.ok(/sts:AssumeRole/.test(allDocs) && /sts:TagSession/.test(allDocs), '서비스 역할 신뢰에 sts:AssumeRole·sts:TagSession이 없다');
  const writerPolicy = resource(blocks, 'aws_iam_policy', 'evidence_collector');
  assert.match(writerPolicy, /s3:PutObject/);
  assert.match(writerPolicy, /s3:PutObjectTagging/);
  assert.match(writerPolicy, /\$\{aws_s3_bucket\.evidence\.arn\}\/evidence-collector\/\*/, '쓰기 범위가 evidence-collector/* 접두사가 아니다');
  assert.match(writerPolicy, /kms:Encrypt/);
  assert.match(writerPolicy, /kms:GenerateDataKey/);
  assert.match(writerPolicy, /aws_kms_key\.evidence\.arn/);
  assert.doesNotMatch(writerPolicy, /kms:Decrypt/, '서비스 역할에 복호화 권한이 있다');
  assert.doesNotMatch(writerPolicy, /s3:GetObject|s3:DeleteObject|s3:\*/, '서비스 역할에 읽기·삭제·전체 S3 권한이 있다');
  const attachment = resource(blocks, 'aws_iam_role_policy_attachment', 'evidence_collector');
  assert.match(attachment, /policy_arn\s*=\s*aws_iam_policy\.evidence_collector\.arn/);

  // Pod Identity 연결: 스위치로만, 기본 네임스페이스 platform·서비스 계정 evidence-collector
  const assoc = resource(blocks, 'aws_eks_pod_identity_association', 'evidence_collector');
  assert.match(assoc, /count\s*=\s*var\.enable_pod_identity\s*\?\s*1\s*:\s*0/);
  assert.match(assoc, /cluster_name\s*=\s*var\.cluster_name/);
  assert.match(assoc, /namespace\s*=\s*var\.namespace/);
  assert.match(assoc, /service_account\s*=\s*var\.service_account/);
  assert.match(assoc, /role_arn\s*=\s*aws_iam_role\.evidence_collector\.arn/);
  assert.match(assoc, /precondition[\s\S]*var\.cluster_name/);
  assert.equal(defaultOf(variable(blocks, 'enable_pod_identity')), 'false');
  assert.equal(defaultOf(variable(blocks, 'cluster_name')), '');
  assert.equal(defaultOf(variable(blocks, 'namespace')), 'platform');
  assert.equal(defaultOf(variable(blocks, 'service_account')), 'evidence-collector');

  // 출력과 단서: 계정 ID·버킷 ARN·프로파일 상수가 없다
  for (const name of ['bucket_name', 'bucket_arn', 'kms_key_arn', 'kms_key_alias', 'writer_role_arn', 'writer_role_name', 'pod_identity_association_arn']) {
    output(blocks, name);
  }
  assert.doesNotMatch(code, /\b\d{12}\b/, '모듈에 12자리 AWS 계정 ID 상수가 있다');
  assert.doesNotMatch(code, /arn:aws[^"']*:s3:::peaket/, '모듈에 버킷 ARN 상수가 있다');
  const readme = readFile(join(MODULE_DIR, 'README.md'));
  assert.match(readme, /진단 증거/, 'README에 진단 증거 버킷 설명이 없다');
  assert.match(readme, /증거 버킷|조사|Object Lock/, 'README에 조사·감사 버킷과의 구분이 없다');
  assert.match(readme, /CloudTrail/, 'README에 CloudTrail 데이터 이벤트 T4 몫이 없다');
});

test('INF020-EV ② 스테이징 evidence.tf는 기본 false 스위치로 증거 버킷 모듈을 부르고 변수·출력·예시·iac-check·platform-security에 잇는다', () => {
  assert.ok(exists('infra/stacks/staging/evidence.tf'), 'infra/stacks/staging/evidence.tf가 없다');
  const stack = blocksOf(readCode(join(STAGING_DIR, 'evidence.tf')));
  const mod = blockOf(stack, 'module', 'evidence_bucket');
  assert.match(mod, /count\s*=\s*var\.enable_evidence_bucket\s*\?\s*1\s*:\s*0/);
  assert.match(mod, /source\s*=\s*"\.\.\/\.\.\/modules\/evidence-bucket"/);
  assert.match(mod, /name_prefix\s*=\s*local\.name_prefix/);
  assert.match(mod, /emergency_access_role_arns\s*=\s*var\.evidence_emergency_access_role_arns/);
  assert.match(mod, /enable_pod_identity\s*=\s*var\.enable_evidence_pod_identity/);
  assert.match(mod, /cluster_name\s*=\s*var\.cluster_name/);
  assert.match(mod, /tags\s*=\s*local\.common_tags/);

  const vars = blocksOf(readCode(join(STAGING_DIR, 'variables.tf')));
  assert.equal(defaultOf(blockOf(vars, 'variable', 'enable_evidence_bucket')), 'false');
  assert.equal(defaultOf(blockOf(vars, 'variable', 'enable_evidence_pod_identity')), 'false');
  assert.match(blockOf(vars, 'variable', 'evidence_emergency_access_role_arns'), /default\s*=\s*\[\s*\]/);

  const outs = blocksOf(readCode(join(STAGING_DIR, 'outputs.tf')));
  assert.match(blockOf(outs, 'output', 'evidence_bucket_name'), /try\(\s*module\.evidence_bucket\[0\]\.bucket_name\s*,\s*null\s*\)/);
  assert.match(blockOf(outs, 'output', 'evidence_kms_key_arn'), /try\(\s*module\.evidence_bucket\[0\]\.kms_key_arn\s*,\s*null\s*\)/);
  assert.match(blockOf(outs, 'output', 'evidence_writer_role_arn'), /try\(\s*module\.evidence_bucket\[0\]\.writer_role_arn\s*,\s*null\s*\)/);

  const example = readFile(join(STAGING_DIR, 'terraform.tfvars.example'));
  assert.match(example, /enable_evidence_bucket\s*=\s*false/);
  assert.match(example, /enable_evidence_pod_identity\s*=\s*false/);
  assert.match(example, /evidence_emergency_access_role_arns\s*=\s*\[\s*\]/);
  assert.match(readFile(join(STAGING_DIR, 'README.md')), /evidence\.tf/, '스테이징 README 파일 표에 evidence.tf가 없다');

  const iac = read('.github/workflows/iac-check.yml');
  const line = iac.split(/\r?\n/).find((l) => /for module in infra\/modules\//.test(l));
  assert.ok(line, 'iac-check에 모듈 검증 줄이 없다');
  assert.ok(line.split(/[\s;]+/).includes('infra/modules/evidence-bucket'), `iac-check 모듈 줄에 evidence-bucket이 없다: ${line.trim()}`);
  assert.ok(read('.github/workflows/iac-check.yml').includes('terraform fmt -check -recursive infra'));
  assert.match(read('tools/ci/platform-security.mjs'), /infra\/modules\/evidence-bucket/, 'platform-security.mjs의 필수 iac-check 모듈 목록에 evidence-bucket이 없다');
});

test('INF020-EV ③ Alertmanager 수신 ExternalSecret은 비밀 파일 아홉을 값 없이 경로만 가리키고 README가 T4 적용을 적는다', () => {
  const rel = 'deploy/platform/observability/alertmanager/receivers-externalsecret.yaml';
  assert.ok(exists(rel), `${rel}이 없다`);
  const text = read(rel);
  const doc = parseYaml(text);
  assert.equal(doc.apiVersion, 'external-secrets.io/v1');
  assert.equal(doc.kind, 'ExternalSecret');
  assert.equal(doc.metadata?.name, 'peaket-alertmanager-receivers');
  assert.equal(doc.metadata?.namespace, 'observability');
  assert.equal(doc.spec?.refreshInterval, '1h');
  assert.deepEqual(doc.spec?.secretStoreRef, { kind: 'ClusterSecretStore', name: 'peaket-secrets' });
  assert.deepEqual(doc.spec?.target, { name: 'peaket-alertmanager-receivers', creationPolicy: 'Owner' });

  const expected = {
    'irm-oncall-url': 'peaket/<환경>/alertmanager/irm-oncall-url',
    'slack-ops-url': 'peaket/<환경>/alertmanager/slack-ops-url',
    'alert-issue-relay-url': 'peaket/<환경>/alertmanager/alert-issue-relay-url',
    'alert-issue-relay-token': 'peaket/<환경>/alertmanager/alert-issue-relay-token',
    'healthchecks-ping-url': 'peaket/<환경>/alertmanager/healthchecks-ping-url',
    'evidence-collector-url': 'peaket/<환경>/alertmanager/evidence-collector-url',
    'evidence-collector-token': 'peaket/<환경>/evidence/webhook-token',
    'ops-svc-webhook-url': 'peaket/<환경>/alertmanager/ops-svc-webhook-url',
    'ops-svc-webhook-token': 'peaket/<환경>/alertmanager/ops-svc-webhook-token',
  };
  const data = doc.spec?.data ?? [];
  assert.equal(data.length, 9, `ExternalSecret data는 아홉이어야 한다(${data.length})`);
  assert.deepEqual(Object.fromEntries(data.map((d) => [d.secretKey, d.remoteRef?.key])), expected);
  for (const d of data) {
    assert.deepEqual(Object.keys(d).sort(), ['remoteRef', 'secretKey'], `${d.secretKey}: 값 칸(value·valueFrom)을 두지 않는다`);
    assert.deepEqual(Object.keys(d.remoteRef).sort(), ['key'], `${d.secretKey}: remoteRef는 key 경로만 둔다`);
  }
  assert.doesNotMatch(text, /^(?:\s*)(?:value|valueFrom)\s*:/m, '값 칸이 있다');
  assert.doesNotMatch(text, /https?:\/\//i, 'ExternalSecret에 실제 URL이 있다');
  assert.doesNotMatch(text, /Bearer\s+[A-Za-z0-9._~+/=-]{8,}/, 'ExternalSecret에 토큰 글이 있다');

  const readme = readFile(join(AM_DIR, 'README.md'));
  assert.match(readme, /receivers-externalsecret\.yaml/, 'README에 ExternalSecret 파일이 없다');
  assert.match(readme, /peaket-alertmanager-receivers/, 'README에 Secret 이름이 없다');
  assert.match(readme, /kubectl apply|환경 오버레이/, 'README에 T4 적용 방법이 없다');
  assert.match(readme, /evidence\/webhook-token/, 'README에 증거 수집기와 같은 토큰 경로 안내가 없다');
});
