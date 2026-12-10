// F-09-10 배포 직전 준비(T3, OPS-430) 정적 시험.
// KEDA·Argo Rollouts 설치 값과 Karpenter EC2NodeClass·NodePool·Terraform 계약이
// 서로 같은 이름·태그를 가리키는지 본다. 클러스터·Docker·AWS·helm 다운로드 없이 파일만 읽는다.
// 실행(저장소 루트): node --test tools/ci/f09-10-t3.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml, parseAllDocuments } from 'yaml';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => readFileSync(join(REPO, ...rel.split('/')), 'utf8');
const exists = (rel) => existsSync(join(REPO, ...rel.split('/')));
const yaml = (rel) => parseYaml(read(rel));

test('OPS-430 ⑪ Karpenter EC2NodeClass default는 Terraform 노드 역할·discovery 태그와 IMDSv2·암호화 루트 볼륨을 쓴다', () => {
  const rel = 'deploy/platform/karpenter/ec2nodeclass.yaml';
  assert.ok(exists(rel), `EC2NodeClass 파일이 없다: ${rel}`);
  const nodeClass = yaml(rel);
  assert.equal(nodeClass.apiVersion, 'karpenter.k8s.aws/v1');
  assert.equal(nodeClass.kind, 'EC2NodeClass');
  assert.equal(nodeClass.metadata?.name, 'default', 'NodePool의 nodeClassRef와 같은 이름이어야 한다');

  // AMI는 alias 하나로 고른다. amiFamily를 따로 적지 않아도 alias가 AL2023을 정한다.
  const terms = nodeClass.spec?.amiSelectorTerms ?? [];
  assert.equal(terms.length, 1, 'AMI 선택 항은 하나여야 한다');
  assert.match(String(terms[0]?.alias ?? ''), /^al2023@(latest|v\d{8})$/, 'AL2023 EKS 최적화 AMI 별칭');

  // 노드 IAM 역할은 Terraform이 만드는 이름과 같아야 한다.
  assert.equal(nodeClass.spec?.role, 'peaket-staging-karpenter-node', 'Terraform 노드 역할 이름');

  // 서브넷·보안 그룹은 EKS 스택이 만든 것에 붙인 discovery 태그로 찾는다.
  for (const key of ['subnetSelectorTerms', 'securityGroupSelectorTerms']) {
    const selectors = nodeClass.spec?.[key] ?? [];
    assert.equal(selectors.length, 1, `${key}: 선택 항 하나`);
    assert.deepEqual(selectors[0]?.tags, { 'karpenter.sh/discovery': 'peaket-staging' }, `${key}: discovery 태그`);
  }

  assert.equal(nodeClass.spec?.metadataOptions?.httpEndpoint, 'enabled', 'IMDS를 켠다');
  assert.equal(nodeClass.spec?.metadataOptions?.httpTokens, 'required', 'IMDSv2만 받는다');
  assert.equal(nodeClass.spec?.metadataOptions?.httpPutResponseHopLimit, 1, '컨테이너가 호스트 IMDS에 닿지 않게 한다');

  const root = (nodeClass.spec?.blockDeviceMappings ?? [])[0];
  assert.ok(root, '루트 볼륨 설정이 있다');
  assert.equal(root.ebs?.encrypted, true, '루트 볼륨 암호화');
  assert.equal(root.ebs?.volumeType, 'gp3', 'gp3 루트 볼륨');
  assert.equal(root.ebs?.deleteOnTermination, true, '노드와 함께 지운다');
});

test('OPS-430 ⑫ Karpenter Application은 EC2NodeClass·NodePool만 적용하고 Terraform은 노드 역할·태그를 만든다', () => {
  const appRel = 'deploy/platform/karpenter/application.yaml';
  assert.ok(exists(appRel), `Karpenter Application이 없다: ${appRel}`);
  const app = yaml(appRel);
  assert.equal(app.apiVersion, 'argoproj.io/v1alpha1');
  assert.equal(app.kind, 'Application');
  assert.equal(app.metadata?.namespace, 'argocd');
  assert.equal(app.spec?.project, 'peaket-platform');
  assert.equal(app.spec?.destination?.server, 'https://kubernetes.default.svc');
  assert.equal(app.spec?.destination?.namespace, 'karpenter');
  assert.deepEqual(app.spec?.syncPolicy?.automated, { prune: true, selfHeal: true });
  assert.ok((app.spec?.syncPolicy?.syncOptions ?? []).includes('CreateNamespace=true'));
  // application.yaml 자신을 다시 적용하지 않도록 두 매니페스트만 include한다.
  assert.equal(app.spec?.source?.path, 'deploy/platform/karpenter');
  assert.equal(app.spec?.source?.directory?.include, '{ec2nodeclass,nodepools}.yaml');

  const tfRel = 'infra/stacks/staging/karpenter.tf';
  assert.ok(exists(tfRel), `Karpenter Terraform이 없다: ${tfRel}`);
  const tf = read(tfRel);
  for (const token of [
    'aws_iam_role" "karpenter_node',
    'aws_iam_instance_profile" "karpenter_node',
    'aws_eks_access_entry" "karpenter_node',
    'aws_ec2_tag" "karpenter_subnet',
    'aws_ec2_tag" "karpenter_node_security_group',
    '"karpenter.sh/discovery"',
  ]) {
    assert.ok(tf.includes(token), `karpenter.tf: ${token}`);
  }
  assert.match(tf, /count\s*=\s*var\.enable_karpenter \? 1 : 0/, '실제 자원은 var.enable_karpenter로만 만든다');
  assert.equal(/\b\d{12}\b/.test(tf), false, '12자리 AWS 계정 ID를 적지 않는다');

  const variables = read('infra/stacks/staging/variables.tf');
  assert.match(variables, /variable "enable_karpenter"[\s\S]*?default\s*=\s*false/, 'enable_karpenter 기본 false');
  assert.match(variables, /variable "karpenter_node_security_group_id"/, '노드 보안 그룹 변수');

  const outputs = read('infra/stacks/staging/outputs.tf');
  assert.match(outputs, /output "karpenter_node_role_name"/, '노드 역할 출력');
  assert.match(outputs, /output "karpenter_discovery_tag"/, 'discovery 태그 출력');

  // NodePool 넷이 모두 이 EC2NodeClass를 가리킨다(설치 순서가 바뀌어도 계약은 같다).
  const pools = parseAllDocuments(read('deploy/platform/karpenter/nodepools.yaml'))
    .map((doc) => doc.toJS())
    .filter((doc) => doc?.kind === 'NodePool');
  assert.equal(pools.length, 4, 'NodePool 넷');
  for (const pool of pools) {
    assert.deepEqual(pool.spec?.template?.spec?.nodeClassRef, { group: 'karpenter.k8s.aws', kind: 'EC2NodeClass', name: 'default' }, `${pool.metadata?.name}: nodeClassRef`);
  }
});
