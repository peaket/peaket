// 관제의 엣지 권한 모듈(infra/modules/ops-edge-control) 정적 시험 C-T58(RC-05, docs/features/control-tower.md §5 'AWS WAF API' 행, ASVS 13.2.2).
// HCL 글만 읽는다(Terraform·AWS를 부르지 않는다). 실행(저장소 루트): node --test tools/ci/ops-edge-control.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseAllDocuments } from 'yaml';

const read = (rel) => readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8');
const MODULE = 'infra/modules/ops-edge-control';
const hcl = (file) => read(`${MODULE}/${file}`).replace(/^\s*#.*$/gm, '');

/** 정책 문서 하나의 문장마다 [동작, 자원 식] */
function statements(text, name) {
  const from = text.indexOf(`data "aws_iam_policy_document" "${name}"`);
  assert.ok(from >= 0, name);
  const body = text.slice(from, text.indexOf('\n}\n', from));
  return [...body.matchAll(/actions\s*=\s*\[([^\]]*)\]\s*\n\s*resources\s*=\s*(.+)/g)].map((m) => [[...m[1].matchAll(/"([^"]+)"/g)].map((a) => a[1]).sort(), m[2].trim()]);
}

test('C-T58 ①~⑥ ops-svc는 관제용 IP 집합 둘과 대기열 파일 배포 하나만 바꾸고, 정리 작업은 IP 집합 둘만 바꾼다 [ASVS v5.0.0-13.2.2]', () => {
  const main = hcl('main.tf');
  assert.deepEqual(statements(main, 'ip_sets'), [[['wafv2:GetIPSet', 'wafv2:UpdateIPSet'], 'local.ip_set_arns']]);
  assert.deepEqual(statements(main, 'ops_svc'), [[['cloudfront:GetDistributionConfig', 'cloudfront:UpdateDistribution'], '[var.queue_files_distribution_arn]']]);
  assert.match(main, /ip_set_arns\s*=\s*\[for set in aws_wafv2_ip_set\.ops_block : set\.arn\]/, '이 모듈이 만든 집합만');
  assert.match(main, /resource "aws_iam_role_policy" "expirer"[^}]*policy_document\.ip_sets\.json/, '정리 작업에는 CloudFront 권한이 없다');
  // 그 밖의 동작은 이 모듈에 없다(웹 ACL·규칙·IAM)
  const actions = [...main.matchAll(/"((?:wafv2|cloudfront|iam|s3|kms):[^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(actions)].sort(), ['cloudfront:GetDistributionConfig', 'cloudfront:UpdateDistribution', 'wafv2:GetIPSet', 'wafv2:UpdateIPSet']);
  assert.doesNotMatch(main, /resources\s*=\s*\[?\s*"[^"]*\*/, '와일드카드 자원이 없다');
  assert.doesNotMatch(main, /policy_attachment|managed_policy_arns/, '관리형 정책을 붙이지 않는다');
});

test('C-T58 IP 집합은 주소 판마다 하나이고, 명령이 바꾼 주소를 Terraform이 되돌리지 않는다', () => {
  const main = hcl('main.tf');
  assert.match(main, /ip_set_versions\s*=\s*\{\s*v4 = "IPV4", v6 = "IPV6"\s*\}/);
  assert.match(main, /ignore_changes\s*=\s*\[addresses\]/);
});

test('C-T61 ⑧ 정리 작업의 역할은 CronJob의 서비스 계정과 범위에 맞고, iac-check가 이 모듈을 검증한다', () => {
  const cron = parseAllDocuments(read('deploy/jobs/waf-block-expirer.yaml')).map((d) => d.toJS()).find((o) => o?.kind === 'CronJob');
  const vars = hcl('variables.tf');
  const fallback = (name) => new RegExp(`variable "${name}" \\{[\\s\\S]*?default\\s*=\\s*"([^"]*)"`).exec(vars)[1];
  assert.equal(fallback('service_account'), cron.spec.jobTemplate.spec.template.spec.serviceAccountName);
  assert.equal(fallback('namespace'), cron.metadata.namespace);
  const env = cron.spec.jobTemplate.spec.template.spec.containers[0].env;
  assert.match(hcl('main.tf'), new RegExp(`scope\\s*=\\s*"${env.find((e) => e.name === 'PEAKET_WAF_SCOPE').value}"`));
  assert.ok(read('.github/workflows/iac-check.yml').includes(MODULE));
});
