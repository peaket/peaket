// INF-050-D2: 데모 Terraform(`infra/stacks/demo`) 정적 검사기 시험.
// 정본: docs/planning/05-portfolio-scope.md §3.1, docs/devops.md §11, ADR-0410 결정 5, ADR-0325,
// 계획 docs/review/plans/INF-050-demo-2026-12-16.md. Terraform·AWS를 부르지 않고 검사기만 돌린다.
// 실행(저장소 뿌리): node --test tools/ci/demo-infra.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const checker = join(repoRoot, 'tools', 'ci', 'demo-infra.mjs');
const stackDir = join(repoRoot, 'infra', 'stacks', 'demo');

function runChecker(root) {
  const out = spawnSync(process.execPath, [checker, '--root', root, '--json'], { cwd: repoRoot, encoding: 'utf8' });
  let parsed = null;
  try {
    parsed = JSON.parse(out.stdout);
  } catch {
    parsed = null;
  }
  return { code: out.status, parsed, stdout: out.stdout, stderr: out.stderr };
}

function copyFixture() {
  const dir = mkdtempSync(join(tmpdir(), 'peaket-demo-infra-'));
  cpSync(stackDir, dir, { recursive: true });
  return dir;
}

function replaceIn(dir, file, from, to) {
  const path = join(dir, file);
  const before = readFileSync(path, 'utf8');
  assert.ok(before.includes(from), `${file}에 바꿀 조각이 없다: ${from}`);
  writeFileSync(path, before.replace(from, to));
}

function appendTo(dir, file, text) {
  const path = join(dir, file);
  writeFileSync(path, `${readFileSync(path, 'utf8')}\n${text}\n`);
}

function expectRule(mutate, rule, label) {
  const dir = copyFixture();
  try {
    mutate(dir);
    const r = runChecker(dir);
    assert.ok(r.parsed, `${label}: 검사기가 JSON을 내지 않았다(끝 코드 ${r.code}): ${r.stderr || r.stdout}`);
    assert.equal(r.parsed.ok, false, `${label}: 막지 않았다`);
    assert.ok(
      r.parsed.findings.some((f) => f.rule === rule),
      `${label}: ${rule}가 없다. 실제 ${JSON.stringify(r.parsed.findings)}`,
    );
    assert.equal(r.code, 1, `${label}: 끝 코드가 1이 아니다`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('INF-050-D2 실제 infra/stacks/demo 스택이 데모 정적 검사를 통과한다', () => {
  assert.ok(existsSync(stackDir), `infra/stacks/demo 폴더가 없다: ${stackDir}`);
  const r = runChecker(repoRoot);
  assert.ok(r.parsed, `검사기가 JSON을 내지 않았다(끝 코드 ${r.code}): ${r.stderr || r.stdout}`);
  assert.equal(r.parsed.ok, true, `막음 ${JSON.stringify(r.parsed.findings)}`);
  assert.equal(r.code, 0);
});

test('INF-050-D2 기본 태그·TTL을 어기면 TAG-DEFAULT·TAG-TTL로 막는다', () => {
  expectRule(
    (dir) => replaceIn(dir, 'locals.tf', '  ttl                = local.ttl_expires_at\n', ''),
    'TAG-DEFAULT',
    'ttl 태그 없음',
  );
  expectRule(
    (dir) => replaceIn(dir, 'variables.tf', '  default     = 6\n', '  default     = 7\n'),
    'TAG-TTL',
    'ttl_hours 기본값 7',
  );
  expectRule(
    (dir) => replaceIn(dir, 'locals.tf', 'timeadd(timestamp(), "${var.ttl_hours}h")', '"2099-01-01T00:00:00Z"'),
    'TAG-TTL',
    'ttl_expires_at 식',
  );
});

test('INF-050-D2 예산 50·80·100%·이메일 변수·주소 저장소 밖 규칙을 어기면 BUDGET·EMAIL-LITERAL로 막는다', () => {
  expectRule(
    (dir) => {
      const path = join(dir, 'budgets.tf');
      const text = readFileSync(path, 'utf8');
      const next = text.replace(/\n  notification \{\n(?:    [^\n]*\n)*?    threshold\s*=\s*50\n(?:    [^\n]*\n)*?  \}\n/, '\n');
      assert.notEqual(next, text, '50% 알림 블록을 찾지 못했다');
      writeFileSync(path, next);
    },
    'BUDGET',
    '50% 알림 없음',
  );
  expectRule(
    (dir) => replaceIn(dir, 'budgets.tf', 'threshold                  = 80', 'threshold                  = 70'),
    'BUDGET',
    '80% 알림이 70%로 바뀜',
  );
  expectRule(
    (dir) => replaceIn(dir, 'budgets.tf', 'threshold                  = 100', 'threshold                  = 90'),
    'BUDGET',
    '100% 알림이 90%로 바뀜',
  );
  expectRule(
    (dir) => replaceIn(dir, 'budgets.tf', 'subscriber_email_addresses = var.budget_alert_emails', 'subscriber_email_addresses = ["owner@company.com"]'),
    'EMAIL-LITERAL',
    '실제 이메일 리터럴',
  );
  expectRule(
    (dir) => replaceIn(dir, 'variables.tf', 'variable "budget_alert_emails" {\n  description = "Budgets 경보를 받을 메일 주소. 실제 주소는 저장소에 적지 않고 terraform.tfvars에만 둔다(docs/devops.md §11)"\n  type        = list(string)\n}', 'variable "budget_alert_emails" {\n  description = "Budgets 경보를 받을 메일 주소"\n  type        = list(string)\n  default     = ["owner@example.com"]\n}'),
    'BUDGET',
    'budget_alert_emails에 기본값',
  );
});

test('INF-050-D2 정리 막힘·관리형 서비스·IMDS·루트 볼륨·보안 그룹·비밀의 규칙을 지킨다', () => {
  expectRule(
    (dir) => appendTo(dir, 'main.tf', 'resource "null_resource" "lock" {\n  lifecycle {\n    prevent_destroy = true\n  }\n}'),
    'LIFECYCLE-LOCK',
    'prevent_destroy',
  );
  expectRule(
    (dir) => appendTo(dir, 'main.tf', 'resource "aws_eks_cluster" "forbidden" {\n  name = "x"\n}'),
    'COMPOSITION',
    'EKS 클러스터',
  );
  expectRule(
    (dir) => appendTo(dir, 'main.tf', 'resource "aws_db_instance" "forbidden" {\n  engine = "postgres"\n}'),
    'COMPOSITION',
    '관리형 DB',
  );
  expectRule(
    (dir) => replaceIn(dir, 'main.tf', 'http_tokens                 = "required"', 'http_tokens                 = "optional"'),
    'IMDS',
    'IMDSv2 강제 아님',
  );
  expectRule(
    (dir) => replaceIn(dir, 'main.tf', 'encrypted             = true', 'encrypted             = false'),
    'ROOT-VOLUME',
    '루트 볼륨 암호화 끔',
  );
  expectRule(
    (dir) =>
      appendTo(
        dir,
        'network.tf',
        'resource "aws_security_group" "bad" {\n  name   = "bad"\n  vpc_id = "vpc-00000000"\n  ingress {\n    from_port   = 22\n    to_port     = 22\n    protocol    = "tcp"\n    cidr_blocks = ["0.0.0.0/0"]\n  }\n}',
      ),
    'SG-ALLOWLIST',
    '22번 포트 공개',
  );
  expectRule(
    (dir) => appendTo(dir, 'main.tf', 'resource "x" "y" {\n  password = "not-a-real-secret"\n}'),
    'SECRETS',
    '비밀 리터럴',
  );
  expectRule(
    (dir) => replaceIn(dir, 'outputs.tf', 'output "ttl_expires_at"', 'output "ttl_expired"'),
    'OUTPUTS',
    'ttl_expires_at 출력 없음',
  );
  expectRule(
    (dir) => replaceIn(dir, 'backend.tf', 'key          = "demo/terraform.tfstate"', 'key          = "staging/terraform.tfstate"'),
    'BACKEND',
    '상태 키가 demo/ 아래가 아님',
  );
  expectRule(
    (dir) => unlinkSync(join(dir, 'budgets.tf')),
    'STACK-MISSING',
    '필수 파일 budgets.tf 없음',
  );
});

test('INF-050-D2 스택 폴더가 없으면 exit 2다', () => {
  const r = runChecker(join(tmpdir(), 'peaket-demo-infra-does-not-exist-20261216'));
  assert.equal(r.code, 2, `끝 코드 ${r.code}: ${r.stderr || r.stdout}`);
});
