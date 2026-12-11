// F-02-7-t3 ①~⑥·⑬: 비상 런북 Job 차트·메시 신원·Kyverno·Argo 밖 적용·문서의 정적·렌더 시험.
// 정본: docs/features/control-tower.md §5·§14 C-T13·C-T28, docs/infra.md §9 '비상 런북 통제',
// docs/runbooks/RB-08.md, ADR-0102·ADR-0443·ADR-0449, 계획 docs/review/plans/F-02-7-t3.md §3.1·§4.1.
// - Helm은 tools/local/tools.mjs가 받는 고정 판으로 실제 렌더한다. Terraform·AWS·클러스터·Docker는 부르지 않는다.
// - 기대값은 정본과 계획 §3.1에서 가져온다. 차트 기본값에서 기대값을 만들지 않는다(값 파일이 틀리면 시험이 잡는다).
// 실행(저장소 뿌리): node --test tools/ci/f027t3-runbook-job.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml, parseAllDocuments } from 'yaml';
import { ensureTool } from '../local/tools.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CHART_DIR = join(REPO, 'deploy', 'charts', 'runbook-job');
const NAMESPACE = 'ops-breakglass';
const DIGEST = `sha256:${'a'.repeat(64)}`;
const IMAGE = '000000000000.dkr.ecr.ap-northeast-2.amazonaws.com/runbook';
const AUDIT_BUCKET = 'peaket-prod-audit-anchor';
const CONTROL_NAMES = [
  'PEAKET_PURCHASE_CONTROL_GRPC_ADDRS',
  'PEAKET_ADMISSION_CONTROL_GRPC_ADDRS',
  'PEAKET_QUEUE_CONTROL_GRPC_ADDRS',
  'PEAKET_PAYMENT_CONTROL_GRPC_ADDRS',
];
const ENV_NAMES = ['PEAKET_ENV', 'AWS_REGION', 'PEAKET_RUNBOOK_AUDIT_BUCKET', 'PEAKET_RUNBOOK_COMMANDER_KEYS', ...CONTROL_NAMES];
const BREAKGLASS_PRINCIPAL = 'cluster.local/ns/ops-breakglass/sa/ops-breakglass';
const CONTROL_WORKLOADS = ['admission-ctrl', 'purchase-svc', 'queue-svc', 'payment-svc'];
const CONTROL_PORT = 50061;

const read = (rel) => readFileSync(join(REPO, ...rel.split('/')), 'utf8');
const exists = (rel) => existsSync(join(REPO, ...rel.split('/')));
const chartValues = () => parseYaml(read('deploy/charts/runbook-job/values.yaml'));
const yamlDocs = (rel) => parseAllDocuments(read(rel)).map((d) => d.toJS()).filter(Boolean);
const helm = await ensureTool('helm');

/** 기준 렌더. 필수 값은 계획 §3.1 기본값 밖의 필수 입력이라 여기서 채운다 */
function render(extra = []) {
  const result = spawnSync(
    helm,
    [
      'template', 'runbook', CHART_DIR,
      '--namespace', NAMESPACE,
      '--set', 'env=prod',
      '--set', `image.repository=${IMAGE}`,
      '--set', `image.digest=${DIGEST}`,
      '--set', 'bundle.configMap=runbook-bundle',
      '--set', 'commanderKeys.configMap=runbook-commander-keys',
      '--set', `auditBucket=${AUDIT_BUCKET}`,
      ...extra,
    ],
    { cwd: REPO, encoding: 'utf8', timeout: 60_000 },
  );
  assert.equal(result.status, 0, `helm template 실패: ${result.stderr}`);
  return parseAllDocuments(result.stdout).map((d) => d.toJS()).filter(Boolean);
}

const ofKind = (objects, kind) => objects.filter((o) => o.kind === kind);
const only = (objects, kind) => {
  const list = ofKind(objects, kind);
  assert.equal(list.length, 1, `${kind}가 ${list.length}개다(하나여야 한다)`);
  return list[0];
};
const jobOf = (objects) => only(objects, 'Job');
const podOf = (job) => job.spec.template.spec;
const containerOf = (job) => {
  const list = podOf(job).containers ?? [];
  assert.equal(list.length, 1, `Job 컨테이너가 ${list.length}개다(하나여야 한다)`);
  return list[0];
};
const envOf = (container) => Object.fromEntries((container.env ?? []).map((e) => [e.name, e]));
const portsOf = (rule) => (rule.ports ?? []).map((p) => Number(p.port));
const mountOf = (container, path) => (container.volumeMounts ?? []).find((m) => m.mountPath === path);
const volumeOf = (pod, name) => (pod.volumes ?? []).find((v) => v.name === name);

// ===================== ① 메시 신원 =====================

test('F027T3 ① prod 렌더의 ServiceAccount는 ops-breakglass이고, 메시 주체·메시 없는 출처와 네 받는 쪽 제어 규칙이 정본과 같다', () => {
  const objects = render();
  const sa = only(objects, 'ServiceAccount');
  assert.equal(sa.metadata.name, NAMESPACE);
  assert.equal(sa.automountServiceAccountToken, false, 'ServiceAccount 토큰 자동 마운트를 끈다');
  const job = jobOf(objects);
  assert.equal(podOf(job).serviceAccountName, NAMESPACE, 'Job 파드가 ops-breakglass ServiceAccount를 쓴다');

  const source = parseYaml(read('deploy/platform/mesh/port-allow.yaml'));
  assert.equal(source.callers[NAMESPACE].principal, BREAKGLASS_PRINCIPAL);
  assert.deepEqual(source.callers[NAMESPACE].meshless, { namespace: NAMESPACE }, '메시 없는 실행은 네임스페이스만으로 식별한다');
  for (const workload of CONTROL_WORKLOADS) {
    assert.deepEqual(source.workloads[workload].ports.control.callers, ['ops-svc', 'ops-breakglass'], `${workload}: 제어 포트 호출자`);
  }
  const leaked = Object.entries(source.workloads)
    .filter(([workload]) => !CONTROL_WORKLOADS.includes(workload))
    .filter(([, value]) => JSON.stringify(value).includes('ops-breakglass'))
    .map(([workload]) => workload);
  assert.deepEqual(leaked, [], '제어 포트가 아닌 워크로드에 ops-breakglass가 있다');

  const policies = yamlDocs('deploy/platform/mesh/policies.yaml');
  const meshless = yamlDocs('deploy/platform/mesh/meshless-networkpolicies.yaml');
  for (const workload of CONTROL_WORKLOADS) {
    const authz = policies.find((p) => p.kind === 'AuthorizationPolicy' && p.metadata?.name === `${workload}-ports`);
    assert.ok(authz, `${workload}-ports AuthorizationPolicy가 없다`);
    const rule = (authz.spec?.rules ?? []).find((r) => (r.to ?? []).some((t) => (t.operation?.ports ?? []).includes(String(CONTROL_PORT))));
    assert.ok(rule, `${workload}: ${CONTROL_PORT} 제어 규칙이 없다`);
    const principals = [...new Set((rule.from ?? []).flatMap((f) => f.source?.principals ?? []))].sort();
    assert.deepEqual(principals, ['ops-svc', 'ops-breakglass'].map((n) => `cluster.local/ns/${n === 'ops-svc' ? 'core' : 'ops-breakglass'}/sa/${n}`).sort(), `${workload}: 제어 포트 신원`);

    const np = meshless.find((p) => p.kind === 'NetworkPolicy' && p.metadata?.name === `${workload}-ports`);
    assert.ok(np, `${workload}-ports NetworkPolicy가 없다`);
    const ingress = (np.spec?.ingress ?? []).find((r) => (r.ports ?? []).some((p) => String(p.port) === String(CONTROL_PORT)));
    assert.ok(ingress, `${workload}: 메시 없는 ${CONTROL_PORT} 출처가 없다`);
    assert.equal(ingress.from?.length, 2, `${workload}: 메시 없는 제어 출처가 둘이 아니다`);
    assert.equal(JSON.stringify(ingress).includes('ipBlock'), false, `${workload}: 메시 없는 제어 출처에 ipBlock이 있다`);
    const namespaces = (ingress.from ?? []).map((f) => f.namespaceSelector?.matchLabels?.['kubernetes.io/metadata.name']).filter(Boolean);
    assert.ok(namespaces.includes(NAMESPACE), `${workload}: ops-breakglass 네임스페이스 출처가 없다`);
    assert.ok(
      (ingress.from ?? []).some((f) => f.namespaceSelector?.matchLabels?.['kubernetes.io/metadata.name'] === 'core' && f.podSelector?.matchLabels?.['app.kubernetes.io/name'] === 'ops-svc'),
      `${workload}: ops-svc 출처가 없다`,
    );
  }
});

// ===================== ② Job 안전 =====================

test('F027T3 ② Job은 backoffLimit 0·activeDeadlineSeconds 300·ttlSecondsAfterFinished 3600·restartPolicy Never이고 관제 풀에 선다', () => {
  const values = chartValues();
  assert.equal(values.job.backoffLimit, 0, '기본 backoffLimit');
  assert.equal(values.job.activeDeadlineSeconds, 300, '기본 activeDeadlineSeconds');
  assert.equal(values.job.ttlSecondsAfterFinished, 3600, '기본 ttlSecondsAfterFinished');
  assert.equal(values.job.name, 'runbook', '기본 Job 이름');
  assert.equal(values.job.priorityClassName, 'peaket-control');
  assert.deepEqual(values.job.nodeSelector, { 'peaket.io/pool': 'ops' });
  assert.deepEqual(values.job.tolerations, [{ key: 'peaket.io/pool', operator: 'Equal', value: 'ops', effect: 'NoSchedule' }]);

  const job = jobOf(render());
  assert.equal(job.spec.backoffLimit, 0);
  assert.equal(job.spec.activeDeadlineSeconds, 300);
  assert.equal(job.spec.ttlSecondsAfterFinished, 3600);
  const pod = podOf(job);
  assert.equal(pod.restartPolicy, 'Never');
  assert.equal(pod.priorityClassName, 'peaket-control');
  assert.deepEqual(pod.nodeSelector, { 'peaket.io/pool': 'ops' });
  assert.deepEqual(pod.tolerations, [{ key: 'peaket.io/pool', operator: 'Equal', value: 'ops', effect: 'NoSchedule' }]);
});

// ===================== ③ 환경·볼륨 =====================

test('F027T3 ③ 환경은 여덟 이름뿐이고 PEAKET_ENV는 직접 값, 묶음·키 목록은 ConfigMap, /bundle 읽기 전용·/tmp emptyDir이며 흉내 값이 없다', () => {
  const values = chartValues();
  assert.equal(values.bundle.configMap, '');
  assert.equal(values.bundle.key, 'bundle.json');
  assert.equal(values.commanderKeys.configMap, '');
  assert.equal(values.commanderKeys.key, 'commander-keys.json');
  assert.equal(values.auditBucket, '');
  assert.equal(values.awsRegion, 'ap-northeast-2');
  const addresses = Object.values(values.controlAddresses ?? {});
  assert.equal(addresses.length, 4, '제어 주소 기본값이 넷이 아니다');
  for (const address of addresses) assert.match(String(address), /:50061$/, `제어 주소 기본값이 50061로 끝나지 않는다: ${address}`);

  const job = jobOf(render());
  const pod = podOf(job);
  const container = containerOf(job);
  const env = envOf(container);
  assert.deepEqual(Object.keys(env).sort(), [...ENV_NAMES].sort(), `Job 환경 이름이 다르다: ${Object.keys(env).sort().join(', ')}`);
  assert.equal(env.PEAKET_ENV.value, 'prod', 'PEAKET_ENV는 ConfigMap이 아니라 직접 값이다');
  assert.equal(env.PEAKET_ENV.valueFrom, undefined);
  assert.equal(env.AWS_REGION.value, 'ap-northeast-2');
  assert.equal(env.PEAKET_RUNBOOK_AUDIT_BUCKET.value, AUDIT_BUCKET);
  assert.equal(env.PEAKET_RUNBOOK_COMMANDER_KEYS.valueFrom?.configMapKeyRef?.name, 'runbook-commander-keys');
  assert.equal(env.PEAKET_RUNBOOK_COMMANDER_KEYS.valueFrom?.configMapKeyRef?.key, 'commander-keys.json');
  const addressesByName = {
    PEAKET_PURCHASE_CONTROL_GRPC_ADDRS: /^purchase-svc-control\.purchase(?:\.svc\.cluster\.local)?:50061$/,
    PEAKET_ADMISSION_CONTROL_GRPC_ADDRS: /^admission-ctrl-control\.queue(?:\.svc\.cluster\.local)?:50061$/,
    PEAKET_QUEUE_CONTROL_GRPC_ADDRS: /^queue-svc-control\.queue(?:\.svc\.cluster\.local)?:50061$/,
    PEAKET_PAYMENT_CONTROL_GRPC_ADDRS: /^payment-svc-control\.purchase(?:\.svc\.cluster\.local)?:50061$/,
  };
  for (const [name, pattern] of Object.entries(addressesByName)) assert.match(env[name].value, pattern, `${name} 기본 주소`);

  for (const forbidden of ['PEAKET_RUNBOOK_AUDIT_DIR', 'PEAKET_RUNBOOK_AUDIT_S3_ENDPOINT', 'PEAKET_KMS_ENDPOINT', 'SIMULATOR']) {
    assert.equal(forbidden in env, false, `운영 Job 환경에 ${forbidden}가 있다`);
  }
  assert.doesNotMatch(JSON.stringify(container), /secretKeyRef/, 'Job 컨테이너 환경에 Secret 참조가 있다');

  const sequence = [...(container.command ?? []), ...(container.args ?? [])];
  assert.deepEqual(sequence, ['node', 'dist/runbook-cli.js', 'run', '--in', '/bundle/bundle.json'], `Job 명령·인자: ${sequence.join(' ')}`);

  const bundleMount = mountOf(container, '/bundle');
  assert.ok(bundleMount, '/bundle 마운트가 없다');
  assert.equal(bundleMount.readOnly, true, '/bundle은 읽기 전용이다');
  const bundleVolume = volumeOf(pod, bundleMount.name);
  assert.ok(bundleVolume, '/bundle 볼륨이 없다');
  assert.equal(bundleVolume.configMap?.name, 'runbook-bundle');
  assert.ok(
    (bundleVolume.configMap?.items ?? []).some((item) => item.key === 'bundle.json' && (item.path ?? item.key) === 'bundle.json'),
    '묶음 ConfigMap에서 bundle.json을 /bundle로 꺼내지 않는다',
  );
  const tmpMount = mountOf(container, '/tmp');
  assert.ok(tmpMount, '/tmp 마운트가 없다');
  const tmpVolume = volumeOf(pod, tmpMount.name);
  assert.ok(tmpVolume?.emptyDir, '/tmp 볼륨이 emptyDir이 아니다');
});

// ===================== ④ 보안·NetworkPolicy·RBAC =====================

test('F027T3 ④ 파드·컨테이너 보안 문맥과 NetworkPolicy(Egress만: 제어 50061·DNS 53·공인 443)와 Role(secrets·pods/exec·* 없음)이 정본과 같다', () => {
  const objects = render();
  const job = jobOf(objects);
  const pod = podOf(job);
  const container = containerOf(job);

  assert.equal(pod.securityContext?.runAsNonRoot, true);
  assert.equal(pod.securityContext?.runAsUser, 1000);
  assert.equal(pod.securityContext?.seccompProfile?.type, 'RuntimeDefault');
  assert.equal(container.securityContext?.allowPrivilegeEscalation, false);
  assert.equal(container.securityContext?.readOnlyRootFilesystem, true);
  assert.deepEqual(container.securityContext?.capabilities?.drop, ['ALL']);
  assert.equal(container.securityContext?.runAsNonRoot, true);
  assert.deepEqual(container.resources?.requests, { cpu: '50m', memory: '128Mi' });
  assert.equal(container.resources?.limits?.memory, '384Mi');

  const np = only(objects, 'NetworkPolicy');
  assert.deepEqual(np.spec.policyTypes, ['Egress'], 'NetworkPolicy는 Egress만 다룬다');
  assert.deepEqual(np.spec.podSelector?.matchLabels, { 'app.kubernetes.io/name': 'runbook-job' });
  assert.ok(
    np.spec.ingress === undefined || (Array.isArray(np.spec.ingress) && np.spec.ingress.length === 0),
    `Ingress 규칙을 두지 않는다: ${JSON.stringify(np.spec.ingress)}`,
  );
  const egress = np.spec.egress ?? [];
  assert.ok(egress.length > 0, 'Egress 규칙이 없다');
  for (const rule of egress) {
    assert.ok((rule.ports ?? []).length > 0, `Egress 규칙에 포트가 없다: ${JSON.stringify(rule.to)}`);
    for (const port of portsOf(rule)) assert.ok([53, 443, CONTROL_PORT].includes(port), `허용하지 않은 Egress 포트: ${port}`);
  }

  const control = egress.filter((rule) => portsOf(rule).includes(CONTROL_PORT));
  assert.ok(control.length > 0, '제어 50061 규칙이 없다');
  const controlNamespaces = new Set();
  for (const rule of control) {
    const targets = rule.to ?? [];
    assert.ok(targets.length > 0, `제어 50061 규칙에 대상이 없다: ${JSON.stringify(rule)}`);
    let namespaces = 0;
    for (const to of targets) {
      assert.equal(Boolean(to.ipBlock), false, `제어 규칙에 ipBlock이 있다: ${JSON.stringify(to)}`);
      const selector = to.namespaceSelector;
      if (!selector) continue;
      const expression = (selector.matchExpressions ?? []).find((e) => e.key === 'kubernetes.io/metadata.name');
      const values = [...(expression?.values ?? [])];
      if (selector.matchLabels?.['kubernetes.io/metadata.name']) values.push(selector.matchLabels['kubernetes.io/metadata.name']);
      for (const value of values) {
        controlNamespaces.add(value);
        namespaces += 1;
      }
    }
    assert.ok(namespaces > 0, `제어 50061 규칙에 네임스페이스 선택자가 없다: ${JSON.stringify(rule.to)}`);
  }
  assert.deepEqual([...controlNamespaces].sort(), ['purchase', 'queue'], `제어 50061 대상 네임스페이스: ${[...controlNamespaces].join(', ')}`);

  const dns = egress.filter((rule) => portsOf(rule).includes(53));
  assert.equal(dns.length, 1, 'DNS 규칙이 하나가 아니다');
  assert.equal(dns[0].to?.[0]?.namespaceSelector?.matchLabels?.['kubernetes.io/metadata.name'], 'kube-system');
  assert.equal(dns[0].to?.[0]?.podSelector?.matchLabels?.['k8s-app'], 'kube-dns');
  assert.deepEqual(portsOf(dns[0]).sort(), [53, 53], 'DNS는 UDP·TCP 53');

  const https = egress.filter((rule) => portsOf(rule).includes(443));
  assert.ok(https.length >= 1, '공인 443 규칙이 없다');
  const blocks = https.flatMap((rule) => rule.to ?? []).flatMap((to) => (to.ipBlock ? [to.ipBlock] : []));
  const v4 = blocks.find((b) => b.cidr === '0.0.0.0/0');
  const v6 = blocks.find((b) => b.cidr === '::/0');
  assert.ok(v4, 'IPv4 0.0.0.0/0 규칙이 없다');
  assert.ok(v6, 'IPv6 ::/0 규칙이 없다');
  for (const cidr of ['10.0.0.0/8', '169.254.0.0/16', '100.64.0.0/10', '127.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16']) {
    assert.ok((v4.except ?? []).includes(cidr), `공인 443 제외에 ${cidr}가 없다`);
  }
  for (const cidr of ['::1/128', 'fe80::/10', 'fc00::/7', '64:ff9b::/96', '2002::/16']) {
    assert.ok((v6.except ?? []).includes(cidr), `공인 443 제외에 ${cidr}가 없다`);
  }
  assert.equal(JSON.stringify(blocks).includes('169.254.169.254'), false, '메타데이터 주소를 여는 규칙이 있다');

  const role = only(objects, 'Role');
  const rules = role.rules ?? [];
  const ruleOf = (apiGroup, resource) => {
    const found = rules.filter((r) => (r.apiGroups ?? []).includes(apiGroup) && (r.resources ?? []).includes(resource));
    assert.equal(found.length, 1, `Role 규칙 ${apiGroup}/${resource}가 하나가 아니다`);
    return found[0];
  };
  assert.deepEqual([...ruleOf('batch', 'jobs').verbs].sort(), ['create', 'delete', 'get', 'list', 'watch']);
  assert.deepEqual([...ruleOf('', 'configmaps').verbs].sort(), ['create', 'delete', 'get']);
  assert.deepEqual([...ruleOf('', 'pods').verbs].sort(), ['get', 'list']);
  assert.deepEqual([...ruleOf('', 'pods/log').verbs].sort(), ['get', 'list']);
  for (const rule of rules) {
    for (const forbidden of ['secrets', 'pods/exec']) assert.equal((rule.resources ?? []).includes(forbidden), false, `Role에 ${forbidden} 권한이 있다`);
    for (const field of ['resources', 'verbs', 'apiGroups']) assert.equal((rule[field] ?? []).includes('*'), false, `Role ${field}에 *가 있다`);
  }

  const binding = only(objects, 'RoleBinding');
  assert.equal(binding.roleRef?.kind, 'Role');
  assert.equal(binding.roleRef?.name, role.metadata.name);
  assert.equal(binding.subjects?.length, 1, 'RoleBinding 주체가 하나가 아니다');
  assert.equal(binding.subjects[0].kind, 'Group');
  assert.equal(binding.subjects[0].name, 'peaket-breakglass-operators');

  const off = render(['--set', 'rbac.enabled=false']);
  assert.equal(off.filter((o) => o.kind === 'Role' || o.kind === 'RoleBinding').length, 0, 'rbac.enabled=false인데 Role·RoleBinding이 나온다');
  assert.equal(ofKind(off, 'Job').length, 1, 'rbac.enabled=false가 Job을 없앴다');
});

// ===================== ⑤ Kyverno =====================

test('F027T3 ⑤ 렌더는 다이제스트 고정·latest 없음·데모 이미지 없음·PEAKET_ENV 직접 값·PSS Restricted·자원 한도이고 Kyverno의 서비스 네임스페이스 정책에 ops-breakglass가 있으며 리더 표시 정책은 queue 전용이다', () => {
  const values = chartValues();
  assert.equal(values.env, '', 'env 기본값은 비어 있고 배포할 때 필수로 받는다');
  const objects = render();
  const job = jobOf(objects);
  const pod = podOf(job);
  const container = containerOf(job);

  assert.match(container.image, /@sha256:[0-9a-f]{64}$/, `이미지가 다이제스트로 고정되지 않았다: ${container.image}`);
  assert.doesNotMatch(container.image, /:latest(?:$|@)/, 'latest 태그를 쓴다');
  for (const demo of ['pg-simulator', 'identity-simulator', 'demo-helper', 'bundle', 'example-svc']) {
    assert.equal(container.image.includes(`/${demo}:`), false, `데모 이미지 ${demo}를 쓴다`);
    assert.equal(container.image.includes(`${demo}@`), false, `데모 이미지 ${demo}를 쓴다`);
  }

  const env = envOf(container);
  assert.equal(env.PEAKET_ENV.value, 'prod');
  assert.equal(env.PEAKET_ENV.valueFrom, undefined, 'PEAKET_ENV가 값 참조다(Kyverno가 직접 값을 본다)');

  assert.equal(pod.securityContext?.runAsNonRoot, true);
  assert.equal(pod.securityContext?.seccompProfile?.type, 'RuntimeDefault');
  assert.equal(container.securityContext?.allowPrivilegeEscalation, false);
  assert.equal(container.securityContext?.readOnlyRootFilesystem, true);
  assert.equal(container.securityContext?.runAsNonRoot, true);
  assert.deepEqual(container.securityContext?.capabilities?.drop, ['ALL']);
  assert.ok(Object.keys(container.resources?.requests ?? {}).length > 0, 'requests가 없다');
  assert.ok(Object.keys(container.resources?.limits ?? {}).length > 0, 'limits가 없다');

  const policyValues = parseYaml(read('deploy/policies/kyverno/policy-values.yaml'));
  assert.ok(policyValues.namespaces.includes('ops-breakglass'), 'Kyverno 원천 네임스페이스에 ops-breakglass가 없다');
  for (const envName of ['demo', 'staging', 'prod']) {
    const docs = yamlDocs(`deploy/policies/kyverno/envs/${envName}/policies.yaml`);
    assert.ok(docs.length > 0, `${envName}: 생성 정책이 없다`);
    for (const doc of docs) {
      // 네임스페이스 목록은 첫 조건이 아니라 이름이 peaket-service-namespace인 조건에 있다.
      const conditions = doc.spec?.matchConditions ?? [];
      const name = doc.metadata?.name;
      if (name === 'peaket-leader-pod-mark') {
        // F-02-8: queue의 admission-ctrl 서비스 계정만 보는 정책이라 네임스페이스 목록이 없다.
        assert.ok(
          conditions.some((c) => (c.expression ?? '').includes("object.metadata.namespace == 'queue'")),
          `${envName}/${name}: queue 네임스페이스 조건이 없다`,
        );
        continue;
      }
      const namespace = conditions.find((c) => c.name === 'peaket-service-namespace');
      assert.ok(namespace, `${envName}/${name}: peaket-service-namespace 조건이 없다`);
      assert.ok(namespace.expression.includes("'ops-breakglass'"), `${envName}/${name}: 네임스페이스 목록에 ops-breakglass가 없다`);
    }
  }
});

// ===================== ⑥ Argo 밖 =====================

test('F027T3 ⑥ 차트는 Application·ApplicationSet·자동 동기화를 렌더하지 않고 Argo ApplicationSet·deploy/jobs에 들어가지 않으며 README가 수동 적용을 안내한다', () => {
  const objects = render();
  assert.equal(objects.filter((o) => o.kind === 'Application' || o.kind === 'ApplicationSet').length, 0, '차트가 Argo Application을 렌더한다');
  assert.doesNotMatch(JSON.stringify(objects), /"syncPolicy"|"automated"/, '차트가 자동 동기화 설정을 낸다');

  const applicationsets = read('deploy/projects/applicationsets.yaml');
  assert.equal(applicationsets.includes('runbook-job'), false, 'ApplicationSet이 runbook-job 차트를 가리킨다');

  const jobsDir = join(REPO, 'deploy', 'jobs');
  const jobFiles = readdirSync(jobsDir).filter((name) => /\.ya?ml$/.test(name));
  assert.ok(jobFiles.length > 0, 'deploy/jobs에 YAML이 없다');
  for (const name of jobFiles) {
    assert.doesNotMatch(readFileSync(join(jobsDir, name), 'utf8'), /runbook/i, `deploy/jobs/${name}에 런북 Job이 들어갔다`);
  }

  const readme = read('deploy/charts/runbook-job/README.md');
  assert.match(readme, /helm upgrade --install/, 'README에 수동 적용 명령이 없다');
  assert.match(readme, /Argo/, 'README에 Argo 밖 적용 경고가 없다');
  assert.ok(exists('deploy/charts/runbook-job/Chart.yaml'), 'Chart.yaml이 없다');
  const chart = parseYaml(read('deploy/charts/runbook-job/Chart.yaml'));
  assert.equal(chart.apiVersion, 'v2');
  assert.equal(chart.name, 'runbook-job');
  assert.equal(chart.type, 'application');
  assert.equal(chart.version, '0.1.0');
});

// ===================== ⑬ 문서 =====================

test('F027T3 ⑬ RB-08이 차트 경로·수동 적용·op-key- 이름 규칙·흉내 주소 금지·T4 한계를 적고, infra §9와 devops 차트 지도에 runbook-job이 있다', () => {
  const runbook = read('docs/runbooks/RB-08.md');
  for (const must of ['deploy/charts/runbook-job', 'helm upgrade --install', 'op-key-', 'PEAKET_RUNBOOK_AUDIT_S3_ENDPOINT']) {
    assert.ok(runbook.includes(must), `RB-08에 '${must}'가 없다`);
  }
  assert.match(runbook, /local·CI|local·ci/, 'RB-08이 흉내 주소를 local·CI로 한정하지 않는다');
  assert.match(runbook, /T4|미실행/, 'RB-08에 실제 AWS·Job 실행의 한계(T4·미실행)가 없다');

  const infra = read('docs/infra.md');
  const start = infra.indexOf('## 9.');
  const end = infra.indexOf('## 10.');
  assert.ok(start >= 0 && end > start, 'docs/infra.md §9를 찾지 못했다');
  assert.ok(infra.slice(start, end).includes('runbook-job'), 'docs/infra.md §9에 runbook-job이 없다');

  const devops = read('docs/devops.md');
  assert.match(devops, /^\s*charts\/runbook-job\b/m, 'docs/devops.md 차트 지도에 runbook-job이 없다');
});
