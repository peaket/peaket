// F-09-1 스테이징 Terraform 정적 시험(docs/review/plans/F-09-1.md §6).
// 검사기 `tools/ci/staging-infra.mjs`를 임시 나무와 실제 저장소에 돌린다.
// Terraform·AWS를 부르지 않는다. 좋은 나무는 §5의 공개 인터페이스를 최소로 채운 HCL이다.
// 실행(저장소 뿌리): node --test tools/ci/staging-infra.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const checker = join(repoRoot, 'tools', 'ci', 'staging-infra.mjs');

function runChecker(root, extra = []) {
  const out = spawnSync(process.execPath, [checker, '--root', root, '--json', ...extra], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
  let parsed = null;
  try {
    parsed = JSON.parse(out.stdout);
  } catch {
    parsed = null;
  }
  return { code: out.status, stdout: out.stdout, stderr: out.stderr, parsed };
}

function expectOk(result, label) {
  assert.ok(
    result.parsed,
    `${label}: 검사기가 JSON을 내지 않았다(끝 코드 ${result.code}). ${result.stderr || result.stdout}`,
  );
  assert.equal(
    result.parsed.ok,
    true,
    `${label}: 막음 ${JSON.stringify(result.parsed.findings)}`,
  );
  assert.equal(result.code, 0, `${label}: 끝 코드가 0이 아니다`);
}

function expectRule(result, rule, label) {
  assert.ok(result.parsed, `${label}: 검사기가 JSON을 내지 않았다. ${result.stderr || result.stdout}`);
  assert.equal(result.parsed.ok, false, `${label}: 위반을 잡지 않았다`);
  assert.ok(
    result.parsed.findings.some((finding) => finding.rule === rule),
    `${label}: ${rule}이 없다. 실제 ${JSON.stringify(result.parsed.findings)}`,
  );
  assert.equal(result.code, 1, `${label}: 끝 코드가 1이 아니다`);
}

function fixture() {
  return {
    'versions.tf': `terraform {
  required_version = ">= 1.11.0, < 2.0.0"

  required_providers {
    aws = {
      source  = "registry.terraform.io/hashicorp/aws"
      version = "6.74.0"
    }
    helm = {
      source  = "registry.terraform.io/hashicorp/helm"
      version = "3.3.0"
    }
  }
}
`,
    'backend.tf': `terraform {
  backend "s3" {
    key          = "staging/terraform.tfstate"
    region       = "ap-northeast-2"
    encrypt      = true
    use_lockfile = true
  }
}
`,
    'providers.tf': `provider "aws" {
  region = var.region

  default_tags {
    tags = {
      Project            = "peaket"
      Environment        = "staging"
      ManagedBy          = "terraform"
      Owner              = "portfolio"
      "peaket-portfolio" = "true"
      ttl                = local.ttl_expires_at
    }
  }
}

provider "aws" {
  alias  = "us_east_1"
  region = "us-east-1"
}
`,
    'variables.tf': `variable "region" {
  type    = string
  default = "ap-northeast-2"
}

variable "domain_name" {
  type    = string
  default = "staging.peaket.example"
}

variable "hosted_zone_id" {
  type = string
}

variable "vpc_id" {
  type = string
}

variable "vpc_cidr_block" {
  type    = string
  default = "10.0.0.0/16"
}

variable "private_subnet_ids" {
  type = list(string)
}

variable "public_subnet_ids" {
  type = list(string)
}

variable "cluster_name" {
  type = string
}

variable "ttl_hours" {
  type    = number
  default = 6
}

variable "budget_alert_emails" {
  type = list(string)
}

variable "enable_msk" {
  type    = bool
  default = false
}

variable "enable_cert_manager" {
  type    = bool
  default = false
}

variable "web_acl_arns" {
  type    = map(string)
  default = {}
}
`,
    'locals.tf': `locals {
  ttl_expires_at = timeadd(timestamp(), "\${var.ttl_hours}h")
}
`,
    'msk.tf': `resource "aws_msk_configuration" "trading" {
  name           = "peaket-staging-trading"
  kafka_versions = ["3.9.1"]

  server_properties = <<-EOT
    unclean.leader.election.enable=false
    auto.create.topics.enable=false
    default.replication.factor=3
    min.insync.replicas=2
  EOT
}

resource "aws_msk_configuration" "telemetry" {
  name           = "peaket-staging-telemetry"
  kafka_versions = ["3.9.1"]

  server_properties = <<-EOT
    unclean.leader.election.enable=false
    auto.create.topics.enable=false
    default.replication.factor=3
    min.insync.replicas=2
  EOT
}

resource "aws_msk_cluster" "trading" {
  count                  = var.enable_msk ? 1 : 0
  cluster_name           = "peaket-staging-trading"
  kafka_version          = "3.9.1"
  number_of_broker_nodes = 6

  broker_node_group_info {
    instance_type   = "kafka.m7g.large"
    client_subnets  = var.private_subnet_ids
    security_groups = [aws_security_group.msk.id]
  }

  client_authentication {
    sasl {
      iam = true
    }
  }

  encryption_in_transit {
    client_broker = "TLS"
    in_cluster    = true
  }

  configuration_info {
    arn      = aws_msk_configuration.trading.arn
    revision = aws_msk_configuration.trading.latest_revision
  }
}

resource "aws_msk_cluster" "telemetry" {
  count                  = var.enable_msk ? 1 : 0
  cluster_name           = "peaket-staging-telemetry"
  kafka_version          = "3.9.1"
  number_of_broker_nodes = 3

  broker_node_group_info {
    instance_type   = "kafka.m7g.large"
    client_subnets  = var.private_subnet_ids
    security_groups = [aws_security_group.msk.id]
  }

  client_authentication {
    sasl {
      iam = true
    }
  }

  encryption_in_transit {
    client_broker = "TLS"
    in_cluster    = true
  }

  configuration_info {
    arn      = aws_msk_configuration.telemetry.arn
    revision = aws_msk_configuration.telemetry.latest_revision
  }
}

resource "aws_msk_cluster" "observability" {
  count                  = var.enable_msk ? 1 : 0
  cluster_name           = "peaket-staging-observability"
  kafka_version          = "3.9.1"
  number_of_broker_nodes = 3

  broker_node_group_info {
    instance_type   = "kafka.m7g.large"
    client_subnets  = var.private_subnet_ids
    security_groups = [aws_security_group.msk.id]
  }

  client_authentication {
    sasl {
      iam = true
    }
  }

  encryption_in_transit {
    client_broker = "TLS"
    in_cluster    = true
  }
}

resource "aws_security_group" "msk" {
  name   = "peaket-staging-msk"
  vpc_id = var.vpc_id
}
`,
    'network.tf': `resource "aws_lb" "fan" {
  name                             = "peaket-staging-fan"
  load_balancer_type               = "network"
  internal                         = true
  subnets                          = var.private_subnet_ids
  security_groups                  = [aws_security_group.nlb_fan.id]
  enable_cross_zone_load_balancing = true
  enable_zonal_shift               = true
}

resource "aws_lb" "ops" {
  name                             = "peaket-staging-ops"
  load_balancer_type               = "network"
  internal                         = true
  subnets                          = var.private_subnet_ids
  security_groups                  = [aws_security_group.nlb_ops.id]
  enable_cross_zone_load_balancing = true
  enable_zonal_shift               = true
}

resource "aws_lb" "scanner" {
  name                             = "peaket-staging-scanner"
  load_balancer_type               = "network"
  internal                         = false
  subnets                          = var.public_subnet_ids
  security_groups                  = [aws_security_group.nlb_scanner.id]
  enable_cross_zone_load_balancing = true
  enable_zonal_shift               = true
}

resource "aws_security_group" "nlb_fan" {
  name   = "peaket-staging-nlb-fan"
  vpc_id = var.vpc_id
}

resource "aws_security_group" "nlb_ops" {
  name   = "peaket-staging-nlb-ops"
  vpc_id = var.vpc_id
}

resource "aws_security_group" "nlb_scanner" {
  name   = "peaket-staging-nlb-scanner"
  vpc_id = var.vpc_id
}

resource "aws_vpc_security_group_ingress_rule" "fan_443" {
  security_group_id = aws_security_group.nlb_fan.id
  cidr_ipv4         = var.vpc_cidr_block
  from_port         = 443
  to_port           = 443
  ip_protocol       = "tcp"
}

resource "aws_vpc_security_group_ingress_rule" "ops_443" {
  security_group_id = aws_security_group.nlb_ops.id
  cidr_ipv4         = var.vpc_cidr_block
  from_port         = 443
  to_port           = 443
  ip_protocol       = "tcp"
}

resource "aws_vpc_security_group_ingress_rule" "scanner_443" {
  security_group_id = aws_security_group.nlb_scanner.id
  cidr_ipv4         = "0.0.0.0/0"
  from_port         = 443
  to_port           = 443
  ip_protocol       = "tcp"
}

resource "aws_cloudfront_vpc_origin" "fan" {
  vpc_origin_endpoint_config {
    name                   = "peaket-staging-fan"
    arn                    = aws_lb.fan.arn
    http_port              = 80
    https_port             = 443
    origin_protocol_policy = "https-only"

    origin_ssl_protocols {
      items    = ["TLSv1.2"]
      quantity = 1
    }
  }
}
`,
    'edge.tf': `resource "aws_cloudfront_response_headers_policy" "edge" {
  name = "peaket-staging-edge"

  security_headers_config {
    strict_transport_security {
      access_control_max_age_sec = 31536000
      include_subdomains         = true
      preload                    = false
      override                   = true
    }

    content_type_options {
      override = true
    }

    frame_options {
      frame_option = "DENY"
      override     = true
    }
  }
}

resource "aws_cloudfront_distribution" "edge" {
  enabled         = true
  is_ipv6_enabled = true
  aliases         = [var.domain_name]
  web_acl_id      = length(var.web_acl_arns) == 0 ? null : var.web_acl_arns["edge"]

  origin {
    domain_name = aws_lb.fan.dns_name
    origin_id   = "fan"

    vpc_origin_config {
      vpc_origin_id = aws_cloudfront_vpc_origin.fan.id
    }
  }

  default_cache_behavior {
    target_origin_id           = "fan"
    viewer_protocol_policy     = "redirect-to-https"
    allowed_methods            = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
    cached_methods             = ["GET", "HEAD"]
    cache_policy_id            = "managed-caching-disabled"
    response_headers_policy_id = aws_cloudfront_response_headers_policy.edge.id
  }

  viewer_certificate {
    acm_certificate_arn      = aws_acm_certificate_validation.edge.certificate_arn
    ssl_support_method       = "sni-only"
    minimum_protocol_version = "TLSv1.2_2021"
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }
}
`,
    'dns.tf': `resource "aws_acm_certificate" "edge" {
  provider          = aws.us_east_1
  domain_name       = var.domain_name
  validation_method = "DNS"
}

resource "aws_route53_record" "edge_validation" {
  for_each = {
    for dvo in aws_acm_certificate.edge.domain_validation_options : dvo.domain_name => {
      name   = dvo.resource_record_name
      record = dvo.resource_record_value
      type   = dvo.resource_record_type
    }
  }

  zone_id         = var.hosted_zone_id
  name            = each.value.name
  type            = each.value.type
  records         = [each.value.record]
  ttl             = 60
  allow_overwrite = true
}

resource "aws_acm_certificate_validation" "edge" {
  provider                = aws.us_east_1
  certificate_arn         = aws_acm_certificate.edge.arn
  validation_record_fqdns = [for record in aws_route53_record.edge_validation : record.fqdn]
}

resource "aws_route53_record" "edge" {
  zone_id = var.hosted_zone_id
  name    = var.domain_name
  type    = "A"

  alias {
    name                   = aws_cloudfront_distribution.edge.domain_name
    zone_id                = aws_cloudfront_distribution.edge.hosted_zone_id
    evaluate_target_health = false
  }
}
`,
    'cert-manager.tf': `data "aws_iam_policy_document" "cert_manager_assume" {
  statement {
    actions = ["sts:AssumeRole", "sts:TagSession"]

    principals {
      type        = "Service"
      identifiers = ["pods.eks.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "cert_manager" {
  name               = "peaket-staging-cert-manager"
  assume_role_policy = data.aws_iam_policy_document.cert_manager_assume.json
}

data "aws_iam_policy_document" "cert_manager_route53" {
  statement {
    actions   = ["route53:ChangeResourceRecordSets"]
    resources = ["arn:aws:route53:::hostedzone/\${var.hosted_zone_id}"]
  }

  statement {
    actions   = ["route53:GetChange"]
    resources = ["arn:aws:route53:::change/*"]
  }
}

resource "aws_iam_role_policy" "cert_manager" {
  name   = "peaket-staging-cert-manager"
  role   = aws_iam_role.cert_manager.id
  policy = data.aws_iam_policy_document.cert_manager_route53.json
}

resource "aws_eks_pod_identity_association" "cert_manager" {
  cluster_name    = var.cluster_name
  namespace       = "cert-manager"
  service_account = "cert-manager"
  role_arn        = aws_iam_role.cert_manager.arn
}

resource "helm_release" "cert_manager" {
  count            = var.enable_cert_manager ? 1 : 0
  name             = "cert-manager"
  repository       = "https://charts.jetstack.io"
  chart            = "cert-manager"
  version          = "v1.21.3"
  namespace        = "cert-manager"
  create_namespace = true

  set {
    name  = "crds.enabled"
    value = "true"
  }
}
`,
    'budgets.tf': `resource "aws_budgets_budget" "portfolio_50" {
  name         = "peaket-staging-portfolio-50"
  budget_type  = "COST"
  limit_amount = "50"
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  cost_filter {
    name   = "TagKeyValue"
    values = ["user:peaket-portfolio$true"]
  }

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 80
    threshold_type             = "PERCENTAGE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = var.budget_alert_emails
  }

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 100
    threshold_type             = "PERCENTAGE"
    notification_type          = "FORECASTED"
    subscriber_email_addresses = var.budget_alert_emails
  }
}

resource "aws_budgets_budget" "account_100" {
  name         = "peaket-staging-account-100"
  budget_type  = "COST"
  limit_amount = "100"
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 80
    threshold_type             = "PERCENTAGE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = var.budget_alert_emails
  }

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 100
    threshold_type             = "PERCENTAGE"
    notification_type          = "FORECASTED"
    subscriber_email_addresses = var.budget_alert_emails
  }
}
`,
    'outputs.tf': `output "ttl_expires_at" {
  value = local.ttl_expires_at
}

output "cloudfront_domain_name" {
  value = aws_cloudfront_distribution.edge.domain_name
}
`,
    'lock-policy.json': `${JSON.stringify(
      {
        terraform: '1.16.2',
        hosts: ['registry.terraform.io'],
        platforms: ['linux_amd64'],
        providers: [
          { source: 'registry.terraform.io/hashicorp/aws', version: '6.74.0' },
          { source: 'registry.terraform.io/hashicorp/helm', version: '3.3.0' },
        ],
        generatedBy: 'terraform providers lock -platform=linux_amd64',
      },
      null,
      2,
    )}\n`,
    '.terraform.lock.hcl': `provider "registry.terraform.io/hashicorp/aws" {
  version     = "6.74.0"
  constraints = "6.74.0"
  hashes = [
    "h1:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa=",
    "zh:0000000000000000000000000000000000000000000000000000000000000000",
  ]
}

provider "registry.terraform.io/hashicorp/helm" {
  version     = "3.3.0"
  constraints = "3.3.0"
  hashes = [
    "h1:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb=",
    "zh:1111111111111111111111111111111111111111111111111111111111111111",
  ]
}
`,
    '.gitignore': `.terraform/
*.tfstate
*.tfstate.*
*.tfvars
!terraform.tfvars.example
`,
    'README.md': `# 스테이징 Terraform(F-09-1)

\`ttl\` 태그는 적용 시각 + 6시간이다. 정리 스크립트는 \`terraform destroy\`를 부르고 남은
\`peaket-portfolio\` 태그 자원을 확인한다. 예산은 \`$50\`(태그)과 \`$100\`(계정)이다.
`,
    'scripts/teardown.mjs': `#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export function teardownPlan({ root, expiresAt, now = new Date() } = {}) {
  if (!root) throw new Error('root가 필요하다');
  const expires = new Date(expiresAt).getTime();
  if (!Number.isFinite(expires)) throw new Error('expiresAt이 틀렸다');
  const nowMs = now instanceof Date ? now.getTime() : new Date(now).getTime();
  return {
    root: resolve(root),
    expired: nowMs >= expires,
    command: ['terraform', '-chdir=' + resolve(root), 'destroy', '-auto-approve'],
  };
}

export function runTeardown({ plan, run, listTagged, confirm } = {}) {
  if (!plan?.expired) return { destroyed: false, leftovers: [], reason: 'TTL_NOT_EXPIRED' };
  if (confirm !== 'destroy') return { destroyed: false, leftovers: [], reason: 'CONFIRM_REQUIRED' };
  const result = run(plan.command);
  if (result?.status !== 0) return { destroyed: false, leftovers: [], reason: 'DESTROY_FAILED' };
  const leftovers = listTagged({ tagKey: 'peaket-portfolio', tagValue: 'true' });
  return {
    destroyed: true,
    leftovers,
    reason: leftovers.length === 0 ? 'OK' : 'LEFTOVERS',
  };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  const yes = process.argv.includes('--yes');
  const dryRun = !yes || process.env.PEAKET_STAGING_CONFIRM !== 'destroy';
  const output = spawnSync('terraform', ['output', '-raw', 'ttl_expires_at'], { encoding: 'utf8' });
  if (output.status !== 0) {
    console.error('ttl_expires_at을 읽지 못했다');
    process.exit(2);
  }
  const plan = teardownPlan({ root: '.', expiresAt: output.stdout.trim() });
  if (dryRun) {
    console.log(plan.command.join(' '));
    process.exit(0);
  }
  const run = (command) => spawnSync(command[0], command.slice(1), { stdio: 'inherit' });
  const listTagged = () => [];
  const result = runTeardown({ plan, run, listTagged, confirm: 'destroy' });
  console.log(JSON.stringify(result));
  process.exit(result.reason === 'OK' ? 0 : 1);
}
`,
  };
}

function makeRoot({ overrides = {}, remove = [] } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'peaket-staging-'));
  const files = { ...fixture(), ...overrides };
  for (const [name, body] of Object.entries(files)) {
    if (remove.includes(name)) continue;
    const path = join(root, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, body);
  }
  return root;
}

function withRoot(t, options, body) {
  const root = makeRoot(options);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return body(root);
}

test('D-T16 스테이징 스택의 모든 자원에 ttl 태그가 있다', async () => {
  const result = runChecker(repoRoot);
  expectOk(result, '실제 저장소');
});

test('D-T16 ttl 태그가 없는 나무를 막는다', (t) =>
  withRoot(t, {}, (root) => {
    const good = runChecker(root);
    expectOk(good, '좋은 나무');
    const providers = fixture()['providers.tf'].replace('      ttl                = local.ttl_expires_at\n', '');
    const broken = makeRoot({ overrides: { 'providers.tf': providers } });
    t.after(() => rmSync(broken, { recursive: true, force: true }));
    const result = runChecker(broken);
    expectRule(result, 'TAG-DEFAULT', 'ttl 없는 나무');
  }));

test('D-T16 삭제를 막는 설정을 두지 않는다', (t) =>
  withRoot(t, {}, (root) => {
    const msk = fixture()['msk.tf'].replace(
      'resource "aws_security_group" "msk" {\n  name   = "peaket-staging-msk"\n  vpc_id = var.vpc_id\n}',
      'resource "aws_security_group" "msk" {\n  name   = "peaket-staging-msk"\n  vpc_id = var.vpc_id\n\n  lifecycle {\n    prevent_destroy = true\n  }\n}',
    );
    const broken = makeRoot({ overrides: { 'msk.tf': msk } });
    t.after(() => rmSync(broken, { recursive: true, force: true }));
    expectRule(runChecker(broken), 'LIFECYCLE-LOCK', 'prevent_destroy');
    expectOk(runChecker(root), '좋은 나무');
  }));

test('D-T46 ① 거래·제어 MSK 설정에 unclean.leader.election.enable=false가 있다', (t) =>
  withRoot(t, {}, (root) => {
    expectOk(runChecker(root), '좋은 나무');
    const brokenMsk = fixture()['msk.tf'].replace(
      '    unclean.leader.election.enable=false\n    auto.create.topics.enable=false\n    default.replication.factor=3\n    min.insync.replicas=2\n  EOT\n}\n\nresource "aws_msk_configuration" "telemetry"',
      '    unclean.leader.election.enable=true\n    auto.create.topics.enable=false\n    default.replication.factor=3\n    min.insync.replicas=2\n  EOT\n}\n\nresource "aws_msk_configuration" "telemetry"',
    );
    const broken = makeRoot({ overrides: { 'msk.tf': brokenMsk } });
    t.after(() => rmSync(broken, { recursive: true, force: true }));
    expectRule(runChecker(broken), 'MSK-CONFIG-TRADING', 'unclean=true');
  }));

test('D-T46 ② 텔레메트리 MSK 설정에 auto.create.topics.enable=false가 있다', (t) =>
  withRoot(t, {}, (root) => {
    expectOk(runChecker(root), '좋은 나무');
    const brokenMsk = fixture()['msk.tf'].replace(
      '  server_properties = <<-EOT\n    unclean.leader.election.enable=false\n    auto.create.topics.enable=false\n    default.replication.factor=3\n    min.insync.replicas=2\n  EOT\n}\n\nresource "aws_msk_cluster" "trading"',
      '  server_properties = <<-EOT\n    unclean.leader.election.enable=false\n    auto.create.topics.enable=true\n    default.replication.factor=3\n    min.insync.replicas=2\n  EOT\n}\n\nresource "aws_msk_cluster" "trading"',
    );
    const broken = makeRoot({ overrides: { 'msk.tf': brokenMsk } });
    t.after(() => rmSync(broken, { recursive: true, force: true }));
    expectRule(runChecker(broken), 'MSK-CONFIG-TELEMETRY', 'auto.create=true');
  }));

test('D-T46 ③ 거래·제어와 텔레메트리에 replication factor 3·min.insync 2가 있다', (t) =>
  withRoot(t, {}, (root) => {
    expectOk(runChecker(root), '좋은 나무');
    const brokenMsk = fixture()['msk.tf'].replace('    min.insync.replicas=2\n  EOT\n}\n\nresource "aws_msk_configuration" "telemetry"', '    min.insync.replicas=1\n  EOT\n}\n\nresource "aws_msk_configuration" "telemetry"');
    const broken = makeRoot({ overrides: { 'msk.tf': brokenMsk } });
    t.after(() => rmSync(broken, { recursive: true, force: true }));
    expectRule(runChecker(broken), 'MSK-CONFIG-TRADING', 'min.insync=1');
  }));

test('D-T46 ④ 관측 전용 MSK 클러스터는 기본값을 쓴다', (t) =>
  withRoot(t, {}, (root) => {
    expectOk(runChecker(root), '좋은 나무');
    const brokenMsk = fixture()['msk.tf'].replace(
      '  encryption_in_transit {\n    client_broker = "TLS"\n    in_cluster    = true\n  }\n}\n\nresource "aws_security_group" "msk"',
      '  encryption_in_transit {\n    client_broker = "TLS"\n    in_cluster    = true\n  }\n\n  configuration_info {\n    arn      = aws_msk_configuration.trading.arn\n    revision = aws_msk_configuration.trading.latest_revision\n  }\n}\n\nresource "aws_security_group" "msk"',
    );
    const broken = makeRoot({ overrides: { 'msk.tf': brokenMsk } });
    t.after(() => rmSync(broken, { recursive: true, force: true }));
    expectRule(runChecker(broken), 'MSK-OBSERVABILITY', '관측 전용 설정');
  }));

test('[ASVS v5.0.0-13.2.3] MSK는 IAM 인증만 쓰고 기본 자격 증명을 두지 않는다', (t) =>
  withRoot(t, {}, (root) => {
    expectOk(runChecker(root), '좋은 나무');
    const brokenMsk = fixture()['msk.tf'].replace(
      '  client_authentication {\n    sasl {\n      iam = true\n    }\n  }\n\n  encryption_in_transit {\n    client_broker = "TLS"\n    in_cluster    = true\n  }\n\n  configuration_info {\n    arn      = aws_msk_configuration.trading.arn',
      '  client_authentication {\n    unauthenticated = true\n    sasl {\n      iam = true\n    }\n  }\n\n  encryption_in_transit {\n    client_broker = "TLS"\n    in_cluster    = true\n  }\n\n  configuration_info {\n    arn      = aws_msk_configuration.trading.arn',
    );
    const broken = makeRoot({ overrides: { 'msk.tf': brokenMsk } });
    t.after(() => rmSync(broken, { recursive: true, force: true }));
    expectRule(runChecker(broken), 'MSK-AUTH', 'unauthenticated');
  }));

test('[ASVS v5.0.0-13.2.4] NLB 보안 그룹은 필요한 곳만 연다', (t) =>
  withRoot(t, {}, (root) => {
    expectOk(runChecker(root), '좋은 나무');
    const brokenNetwork = fixture()['network.tf'].replace(
      'resource "aws_vpc_security_group_ingress_rule" "ops_443" {\n  security_group_id = aws_security_group.nlb_ops.id\n  cidr_ipv4         = var.vpc_cidr_block',
      'resource "aws_vpc_security_group_ingress_rule" "ops_443" {\n  security_group_id = aws_security_group.nlb_ops.id\n  cidr_ipv4         = "0.0.0.0/0"',
    );
    const broken = makeRoot({ overrides: { 'network.tf': brokenNetwork } });
    t.after(() => rmSync(broken, { recursive: true, force: true }));
    expectRule(runChecker(broken), 'SG-ALLOWLIST', '사설 NLB 전체 허용');
  }));

test('provider 잠금 정책은 registry.terraform.io와 linux_amd64만 쓴다', (t) =>
  withRoot(t, {}, (root) => {
    expectOk(runChecker(root), '좋은 나무');
    const policy = fixture()['lock-policy.json'].replace('"linux_amd64"', '"linux_amd64",\n    "windows_amd64"');
    const broken = makeRoot({ overrides: { 'lock-policy.json': policy } });
    t.after(() => rmSync(broken, { recursive: true, force: true }));
    expectRule(runChecker(broken), 'LOCK-POLICY', '플랫폼 둘');
  }));

test('잠금 파일은 정책의 판과 linux_amd64 해시만 담는다', (t) =>
  withRoot(t, {}, (root) => {
    expectOk(runChecker(root), '좋은 나무');
    const lock = fixture()['.terraform.lock.hcl'].replace(
      '    "zh:0000000000000000000000000000000000000000000000000000000000000000",',
      '    "zh:0000000000000000000000000000000000000000000000000000000000000000",\n    "zh:2222222222222222222222222222222222222222222222222222222222222222",',
    );
    const broken = makeRoot({ overrides: { '.terraform.lock.hcl': lock } });
    t.after(() => rmSync(broken, { recursive: true, force: true }));
    expectRule(runChecker(broken), 'LOCK-FILE', '해시 둘');
  }));

test('S3 상태는 use_lockfile과 환경별 key를 쓴다', (t) =>
  withRoot(t, {}, (root) => {
    expectOk(runChecker(root), '좋은 나무');
    const backend = fixture()['backend.tf'].replace('    use_lockfile = true\n', '');
    const broken = makeRoot({ overrides: { 'backend.tf': backend } });
    t.after(() => rmSync(broken, { recursive: true, force: true }));
    expectRule(runChecker(broken), 'BACKEND', 'use_lockfile 없음');
  }));

test('Budgets는 50달러와 100달러 두 개다', (t) =>
  withRoot(t, {}, (root) => {
    expectOk(runChecker(root), '좋은 나무');
    const budgets = fixture()['budgets.tf'].replace('limit_amount = "50"', 'limit_amount = "25"');
    const broken = makeRoot({ overrides: { 'budgets.tf': budgets } });
    t.after(() => rmSync(broken, { recursive: true, force: true }));
    expectRule(runChecker(broken), 'BUDGET', '50 대신 25');
  }));

test('NLB 셋은 교차 영역과 영역 빼기를 켠다', (t) =>
  withRoot(t, {}, (root) => {
    expectOk(runChecker(root), '좋은 나무');
    const network = fixture()['network.tf'].replace(
      '  enable_cross_zone_load_balancing = true\n  enable_zonal_shift               = true\n}\n\nresource "aws_lb" "ops"',
      '  enable_cross_zone_load_balancing = true\n}\n\nresource "aws_lb" "ops"',
    );
    const broken = makeRoot({ overrides: { 'network.tf': network } });
    t.after(() => rmSync(broken, { recursive: true, force: true }));
    expectRule(runChecker(broken), 'NLB', '영역 빼기 없음');
  }));

test('CloudFront는 VPC 원본과 최소 TLS 1.2를 쓴다', (t) =>
  withRoot(t, {}, (root) => {
    expectOk(runChecker(root), '좋은 나무');
    const edge = fixture()['edge.tf'].replace('minimum_protocol_version = "TLSv1.2_2021"', 'minimum_protocol_version = "TLSv1"');
    const broken = makeRoot({ overrides: { 'edge.tf': edge } });
    t.after(() => rmSync(broken, { recursive: true, force: true }));
    expectRule(runChecker(broken), 'EDGE', 'TLSv1');
  }));

test('[ASVS v5.0.0-12.2.2] ACM은 us_east_1에서 DNS 검증하고 Route53 별칭으로 잇는다', (t) =>
  withRoot(t, {}, (root) => {
    expectOk(runChecker(root), '좋은 나무');
    const dns = fixture()['dns.tf'].replace('  provider          = aws.us_east_1\n  domain_name', '  domain_name');
    const broken = makeRoot({ overrides: { 'dns.tf': dns } });
    t.after(() => rmSync(broken, { recursive: true, force: true }));
    expectRule(runChecker(broken), 'DNS-ACM', '서울 ACM');
  }));

test('cert-manager는 Route53 호스팅 영역 하나만 바꾼다', (t) =>
  withRoot(t, {}, (root) => {
    expectOk(runChecker(root), '좋은 나무');
    const cert = fixture()['cert-manager.tf'].replace('actions   = ["route53:ChangeResourceRecordSets"]', 'actions   = ["route53:*"]');
    const broken = makeRoot({ overrides: { 'cert-manager.tf': cert } });
    t.after(() => rmSync(broken, { recursive: true, force: true }));
    expectRule(runChecker(broken), 'CERT-MANAGER', 'route53:*');
  }));

test('스택에 액세스 키·비밀번호를 적지 않는다', (t) =>
  withRoot(t, {}, (root) => {
    expectOk(runChecker(root), '좋은 나무');
    const providers = fixture()['providers.tf'].replace('  region = var.region\n', '  region     = var.region\n  access_key = "AKIAEXAMPLE"\n  secret_key = "secret"\n');
    const broken = makeRoot({ overrides: { 'providers.tf': providers } });
    t.after(() => rmSync(broken, { recursive: true, force: true }));
    expectRule(runChecker(broken), 'SECRETS', '액세스 키');
  }));

test('teardown은 --yes 없이 destroy를 부르지 않는다', async () => {
  const modulePath = join(repoRoot, 'infra', 'stacks', 'staging', 'scripts', 'teardown.mjs');
  const { teardownPlan, runTeardown } = await import(pathToFileURL(modulePath).href);
  const plan = teardownPlan({
    root: 'infra/stacks/staging',
    expiresAt: '2026-11-29T12:00:00Z',
    now: new Date('2026-11-29T13:00:00Z'),
  });
  let calls = 0;
  const result = runTeardown({
    plan,
    run: () => {
      calls += 1;
      return { status: 0 };
    },
    listTagged: () => [],
    confirm: 'no',
  });
  assert.equal(calls, 0);
  assert.equal(result.reason, 'CONFIRM_REQUIRED');
});

test('teardown은 TTL 전에 거절하고 남은 태그를 보고한다', async () => {
  const modulePath = join(repoRoot, 'infra', 'stacks', 'staging', 'scripts', 'teardown.mjs');
  const { teardownPlan, runTeardown } = await import(pathToFileURL(modulePath).href);
  const early = teardownPlan({
    root: 'infra/stacks/staging',
    expiresAt: '2026-11-29T15:00:00Z',
    now: new Date('2026-11-29T13:00:00Z'),
  });
  assert.equal(early.expired, false);
  assert.equal(runTeardown({ plan: early, run: () => ({ status: 0 }), listTagged: () => [], confirm: 'destroy' }).reason, 'TTL_NOT_EXPIRED');

  const late = teardownPlan({
    root: 'infra/stacks/staging',
    expiresAt: '2026-11-29T12:00:00Z',
    now: new Date('2026-11-29T13:00:00Z'),
  });
  const leftovers = [{ arn: 'arn:aws:logs:ap-northeast-2:123:log-group:/peaket/staging' }];
  const result = runTeardown({
    plan: late,
    run: () => ({ status: 0 }),
    listTagged: () => leftovers,
    confirm: 'destroy',
  });
  assert.equal(result.reason, 'LEFTOVERS');
  assert.equal(result.leftovers.length, 1);
});

test('검사기는 없는 폴더에 끝 코드 2다', () => {
  const result = runChecker(join(tmpdir(), 'peaket-staging-does-not-exist-20261129'));
  assert.equal(result.code, 2, `끝 코드 ${result.code}: ${result.stderr || result.stdout}`);
});
