// F-02-8(OPS-300) 제어 포트·헤드리스 <서비스>-control Service·admission-ctrl 리더 Lease/표시의 정적 시험.
// 클러스터 없이 helm 렌더만 본다. kind의 실제 교체·끝점 이동·serving 중복 0은 tools/local/e2e/f028-leader-swap.e2e.mjs가 본다.
// 정본: ADR-0102(제어 포트는 업무 포트와 분리하고 <서비스>-control Service로만 연다),
// ADR-0131(리더가 role=leader 라벨과 controller.kubernetes.io/pod-deletion-cost: "1000"을 달고 놓을 때 지운다),
// ADR-0182(Lease 15초·갱신 5초), ADR-0365 결정 3(헤드리스 Service 이름으로 받는 파드를 찾는다),
// docs/infra.md §8(리더 전용 Service는 리더 파드만 엔드포인트로 내놓는다), docs/features/control-tower.md(명령을 받는 네 서비스).
// 시험 이름: F028 ①~③(계획 docs/review/plans/F-02-8.md §5). Q-T12·G-09는 장부 시나리오라 이름에 넣지 않는다.
// 실행(저장소 뿌리): node --test "deploy/workloads/test/*.test.mjs"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, parseAllDocuments } from 'yaml';
import { ensureTool } from '../../../tools/local/tools.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..', '..');
const WORKLOADS = join(REPO, 'deploy', 'workloads');
const CHART = join(REPO, 'deploy', 'charts', 'peaket-service');
const helm = await ensureTool('helm');

const CONTROL_PORT = 50061;
const APP_PORT = 8080;
const MANAGEMENT_PORT = 9464;
const GRPC_PORT = 50051;
/** 제어를 받는 네 서비스와 네임스페이스(docs/devops.md §5.2, deploy/platform/mesh/port-allow.yaml) */
const RECEIVERS = [
  ['admission-ctrl', 'queue'],
  ['queue-svc', 'queue'],
  ['purchase-svc', 'purchase'],
  ['payment-svc', 'purchase'],
];

const load = (name) => parse(readFileSync(join(WORKLOADS, name, 'values.yaml'), 'utf8'));
const docsOf = (stdout) => parseAllDocuments(stdout).map((d) => d.toJS()).filter(Boolean);
const find = (objs, kind, name) => objs.find((o) => o.kind === kind && o.metadata?.name === name);
const all = (objs, kind) => objs.filter((o) => o.kind === kind);

/** 배포 단위 값 하나를 공용 차트로 렌더한다(이미지·환경은 local 시험 값) */
function render(name, namespace, sets = []) {
  const r = spawnSync(
    helm,
    [
      'template', name, CHART, '--namespace', namespace,
      '-f', join(WORKLOADS, name, 'values.yaml'),
      '--set', `image.repository=peaket/${name}`, '--set', 'image.tag=local', '--set', 'env.PEAKET_ENV=local',
      ...sets.flatMap((s) => ['--set', s]),
    ],
    { encoding: 'utf8' },
  );
  if (r.status !== 0) return { error: r.stderr };
  return { objects: docsOf(r.stdout) };
}

/** 차트 기본값에 시험 값만 덧대 렌더한다(검사 ①~⑦과 꺼짐 기본값) */
function renderChart(sets = []) {
  const r = spawnSync(
    helm,
    [
      'template', 'rel', CHART, '--namespace', 'queue',
      '--set', 'name=example-svc', '--set', 'image.repository=peaket/example-svc', '--set', 'image.tag=local', '--set', 'env.PEAKET_ENV=local',
      ...sets.flatMap((s) => ['--set', s]),
    ],
    { encoding: 'utf8' },
  );
  if (r.status !== 0) return { error: r.stderr };
  return { objects: docsOf(r.stdout) };
}

const deployment = (objs, name) => {
  const dep = find(objs, 'Deployment', name);
  assert.ok(dep, `Deployment ${name}이 없다`);
  return dep;
};
const container = (dep) => dep.spec.template.spec.containers[0];
const containerPorts = (dep) => container(dep).ports ?? [];
const envOf = (dep) => Object.fromEntries((container(dep).env ?? []).filter((e) => 'value' in e).map((e) => [e.name, e.value]));
const servicePorts = (svc) => svc.spec.ports ?? [];

// ---- F028 ①: 네 서비스의 제어 포트·<서비스>-control Service ----

for (const [name, namespace] of RECEIVERS) {
  test(`F028 ① ${name}: 제어 포트 ${CONTROL_PORT}는 컨테이너와 헤드리스 ${name}-control Service에만 있고 일반 Service에는 없다`, () => {
    const r = render(name, namespace);
    assert.equal(r.error, undefined, r.error);
    const control = find(r.objects, 'Service', `${name}-control`);
    assert.ok(control, `Service ${name}-control이 없다`);
    assert.equal(control.spec.clusterIP, 'None', `${name}-control은 헤드리스여야 한다`);
    assert.deepEqual(control.spec.ports, [{ name: 'control', port: CONTROL_PORT, targetPort: 'control' }], `${name}-control 포트`);
    assert.equal(control.spec.selector?.['app.kubernetes.io/name'], name, `${name}-control 고르개 이름`);
    assert.equal(control.spec.selector?.['app.kubernetes.io/component'], 'service', `${name}-control 고르개 컴포넌트`);

    const dep = deployment(r.objects, name);
    assert.deepEqual(
      containerPorts(dep).filter((p) => p.name === 'control'),
      [{ name: 'control', containerPort: CONTROL_PORT }],
      `${name} 컨테이너 control 포트`,
    );

    const main = find(r.objects, 'Service', name);
    assert.ok(main, `Service ${name}이 없다`);
    assert.equal(servicePorts(main).some((p) => Number(p.port) === CONTROL_PORT || p.name === 'control'), false, `${name} 일반 Service에 제어 포트가 있다`);
    // 업무 Service의 앱 포트는 그대로다
    assert.equal(servicePorts(main).some((p) => Number(p.port) === APP_PORT), true, `${name} 일반 Service에 앱 포트가 없다`);
    // 관리 포트도 일반 Service에 넣지 않는다(기존 규칙)
    assert.equal(servicePorts(main).some((p) => Number(p.port) === MANAGEMENT_PORT), false, `${name} 일반 Service에 관리 포트가 있다`);
  });
}

test('F028 ① queue·purchase·payment의 control Service 고르개는 role 라벨 없이 이름·컴포넌트만 고른다(리더만 고르는 것은 admission-ctrl뿐)', () => {
  for (const [name, namespace] of [['queue-svc', 'queue'], ['purchase-svc', 'purchase'], ['payment-svc', 'purchase']]) {
    const r = render(name, namespace);
    assert.equal(r.error, undefined, r.error);
    const control = find(r.objects, 'Service', `${name}-control`);
    assert.deepEqual(
      control.spec.selector,
      { 'app.kubernetes.io/name': name, 'app.kubernetes.io/component': 'service' },
      `${name}-control은 모든 파드를 고른다(리더만이 아니다)`,
    );
  }
});

test('F028 ① queue-svc: 제어 포트를 extraPorts에서 빼고 업무 gRPC 50051만 일반 Service·컨테이너에 남긴다', () => {
  const v = load('queue-svc');
  assert.deepEqual(v.service?.control, { enabled: true, port: CONTROL_PORT }, 'queue-svc service.control');
  assert.deepEqual((v.service?.extraPorts ?? []).map((p) => ({ name: p.name, port: p.port })), [{ name: 'grpc', port: GRPC_PORT }], 'queue-svc extraPorts');
  const r = render('queue-svc', 'queue');
  assert.equal(r.error, undefined, r.error);
  const main = find(r.objects, 'Service', 'queue-svc');
  assert.deepEqual(servicePorts(main).map((p) => [p.name, Number(p.port)]).sort(), [['grpc', GRPC_PORT], ['http', APP_PORT]].sort(), 'queue-svc 일반 Service 포트');
  assert.deepEqual(containerPorts(deployment(r.objects, 'queue-svc')).map((p) => [p.name, p.containerPort]).sort(), [['control', CONTROL_PORT], ['grpc', GRPC_PORT], ['http', APP_PORT], ['management', MANAGEMENT_PORT]].sort(), 'queue-svc 컨테이너 포트');
});

test('F028 ① 구매·결제·입장 제어 포트 환경 값: 네 서비스 값 파일이 PEAKET_*_CONTROL_GRPC_PORT=50061을 준다', () => {
  const want = {
    'admission-ctrl': 'PEAKET_ADMISSION_CONTROL_GRPC_PORT',
    'queue-svc': 'PEAKET_QUEUE_CONTROL_GRPC_PORT',
    'purchase-svc': 'PEAKET_PURCHASE_CONTROL_GRPC_PORT',
    'payment-svc': 'PEAKET_PAYMENT_CONTROL_GRPC_PORT',
  };
  for (const [name, key] of Object.entries(want)) {
    const v = load(name);
    const env = { ...(v.env ?? {}), ...(v.service?.env ?? {}) };
    assert.equal(env[key], String(CONTROL_PORT), `${name} ${key}`);
    const r = render(name, name === 'admission-ctrl' || name === 'queue-svc' ? 'queue' : 'purchase');
    assert.equal(r.error, undefined, r.error);
    assert.equal(envOf(deployment(r.objects, name))[key], String(CONTROL_PORT), `${name} 렌더 ${key}`);
  }
});

test('F028 ① 꺼짐 기본값은 지금 렌더와 같다: control Service·제어 컨테이너 포트·리더 표시·Lease RBAC가 없다', () => {
  const r = renderChart();
  assert.equal(r.error, undefined, r.error);
  assert.equal(find(r.objects, 'Service', 'example-svc-control'), undefined, '기본값에 control Service가 생겼다');
  const dep = deployment(r.objects, 'example-svc');
  assert.equal(containerPorts(dep).some((p) => p.name === 'control' || p.containerPort === CONTROL_PORT), false, '기본값에 제어 컨테이너 포트가 생겼다');
  assert.equal(servicePorts(find(r.objects, 'Service', 'example-svc')).some((p) => Number(p.port) === CONTROL_PORT), false, '기본값에 제어 Service 포트가 생겼다');
  assert.equal(envOf(dep).PEAKET_LEADER_POD_MARK, undefined, '기본값에 리더 표시 환경 값이 생겼다');
  assert.equal(all(r.objects, 'Lease').length, 0, '기본값에 Lease가 생겼다');
  assert.equal(all(r.objects, 'Role').some((x) => x.metadata?.name?.includes('leader-lease')), false, '기본값에 Lease RBAC가 생겼다');
});

// ---- F028 ②: admission-ctrl Lease·RBAC·리더 전용 Service·리더 표시 ----

test('F028 ② admission-ctrl 값: 제어 리더 Service·leaderPodMark·Lease admission-ctrl·제어 포트 환경 값', () => {
  const v = load('admission-ctrl');
  assert.deepEqual(v.service?.control, { enabled: true, port: CONTROL_PORT, leaderOnly: true }, 'service.control');
  assert.equal(v.service?.leaderPodMark, true, 'service.leaderPodMark');
  assert.equal(v.service?.leaderLease, 'admission-ctrl', 'service.leaderLease');
  assert.equal(v.service?.env?.PEAKET_ADMISSION_CONTROL_GRPC_PORT, String(CONTROL_PORT), 'PEAKET_ADMISSION_CONTROL_GRPC_PORT');
  assert.equal(v.service?.replicas, 3, '복제 3 유지');
  assert.deepEqual(v.service?.pdb, { enabled: true, minAvailable: 2 }, 'PDB 정족수 2 유지');
  assert.deepEqual(v.service?.rollingUpdate, { enabled: true, maxUnavailable: 1, maxSurge: 0 }, '순차 롤링 유지');
});

test('F028 ② 렌더: Lease admission-ctrl·leases 규칙 둘·pods patch·RoleBinding·role=leader 고르개·리더 표시 환경 값', () => {
  const r = render('admission-ctrl', 'queue');
  assert.equal(r.error, undefined, r.error);

  // Lease는 차트가 빈 spec으로 미리 만든다(배포가 보유자를 지우지 않는다)
  const lease = find(r.objects, 'Lease', 'admission-ctrl');
  assert.ok(lease, 'Lease admission-ctrl이 없다');
  assert.deepEqual(lease.spec ?? {}, {}, 'Lease spec이 비어 있지 않다(배포가 보유자를 덮어쓴다)');
  assert.deepEqual(all(r.objects, 'Lease').map((x) => x.metadata.name), ['admission-ctrl'], 'Lease가 하나가 아니다');

  const role = find(r.objects, 'Role', 'admission-ctrl-leader-lease');
  assert.ok(role, 'Role admission-ctrl-leader-lease가 없다');
  const rules = role.rules ?? [];
  const leases = rules.filter((x) => x.apiGroups?.length === 1 && x.apiGroups[0] === 'coordination.k8s.io' && x.resources?.length === 1 && x.resources[0] === 'leases');
  assert.equal(leases.length, 2, `leases 규칙이 둘이 아니다(${leases.length})`);
  const create = leases.find((x) => x.verbs?.includes('create'));
  assert.ok(create, 'leases create 규칙이 없다');
  assert.deepEqual(create.verbs, ['create'], 'create 규칙 verbs');
  assert.equal(create.resourceNames, undefined, 'create 규칙은 이름으로 좁힐 수 없다(resourceNames를 붙였다)');
  const scoped = leases.find((x) => x.verbs?.includes('get'));
  assert.ok(scoped, 'leases get/update/patch 규칙이 없다');
  assert.deepEqual(scoped.resourceNames, ['admission-ctrl'], 'leases 읽기·고치기·패치 이름');
  assert.deepEqual(scoped.verbs, ['get', 'update', 'patch'], 'leases 이름 한정 verbs');
  const pods = rules.filter((x) => x.apiGroups?.length === 1 && x.apiGroups[0] === '' && x.resources?.length === 1 && x.resources[0] === 'pods');
  assert.equal(pods.length, 1, 'pods patch 규칙이 하나가 아니다');
  assert.deepEqual(pods[0].verbs, ['patch'], 'pods 규칙은 patch만 준다');
  assert.equal(pods[0].resourceNames, undefined, '파드 이름은 런타임에 정해져 resourceNames로 좁힐 수 없다');

  const binding = find(r.objects, 'RoleBinding', 'admission-ctrl-leader-lease');
  assert.ok(binding, 'RoleBinding admission-ctrl-leader-lease가 없다');
  assert.deepEqual(binding.roleRef, { apiGroup: 'rbac.authorization.k8s.io', kind: 'Role', name: 'admission-ctrl-leader-lease' }, 'RoleBinding roleRef');
  assert.deepEqual(binding.subjects, [{ kind: 'ServiceAccount', name: 'admission-ctrl', namespace: 'queue' }], 'RoleBinding 주체');

  const control = find(r.objects, 'Service', 'admission-ctrl-control');
  assert.ok(control, 'Service admission-ctrl-control이 없다');
  assert.equal(control.spec.clusterIP, 'None', '리더 전용 Service는 헤드리스다');
  assert.deepEqual(control.spec.ports, [{ name: 'control', port: CONTROL_PORT, targetPort: 'control' }], '리더 전용 Service 포트');
  assert.deepEqual(
    control.spec.selector,
    { 'app.kubernetes.io/name': 'admission-ctrl', 'app.kubernetes.io/component': 'service', role: 'leader' },
    '리더 전용 Service는 role=leader만 고른다',
  );

  const dep = deployment(r.objects, 'admission-ctrl');
  const env = envOf(dep);
  assert.equal(env.PEAKET_LEADER_POD_MARK, '1', 'PEAKET_LEADER_POD_MARK');
  assert.equal(env.PEAKET_ADMISSION_CONTROL_GRPC_PORT, String(CONTROL_PORT), 'PEAKET_ADMISSION_CONTROL_GRPC_PORT');
  assert.equal(dep.spec.template.spec.automountServiceAccountToken, true, 'Lease·파드 패치를 부르므로 서비스 계정 토큰을 붙인다');
  assert.equal(dep.spec.replicas, 3, '복제 3');
  assert.deepEqual(dep.spec.strategy, { type: 'RollingUpdate', rollingUpdate: { maxUnavailable: 1, maxSurge: 0 } }, '순차 롤링');
  const pdb = find(r.objects, 'PodDisruptionBudget', 'admission-ctrl');
  assert.equal(pdb?.spec.minAvailable, 2, 'PDB 정족수 2');

  const main = find(r.objects, 'Service', 'admission-ctrl');
  assert.equal(servicePorts(main).some((p) => Number(p.port) === CONTROL_PORT), false, '일반 Service에 제어 포트가 있다');
});

// ---- F028 ③: ops-svc가 부르는 네 제어 DNS와 차트 검사 ----

test('F028 ③ ops-svc 값의 네 제어 DNS가 mesh 원천의 네임스페이스·제어 포트와 같다(없으면 staging·prod는 시작하지 않는다)', () => {
  const v = load('ops-svc');
  const env = { ...(v.env ?? {}), ...(v.service?.env ?? {}) };
  const source = parse(readFileSync(join(REPO, 'deploy', 'platform', 'mesh', 'port-allow.yaml'), 'utf8'));
  const want = {
    'admission-ctrl': 'PEAKET_ADMISSION_CONTROL_GRPC_DNS',
    'queue-svc': 'PEAKET_QUEUE_CONTROL_GRPC_DNS',
    'purchase-svc': 'PEAKET_PURCHASE_CONTROL_GRPC_DNS',
    'payment-svc': 'PEAKET_PAYMENT_CONTROL_GRPC_DNS',
  };
  for (const [service, key] of Object.entries(want)) {
    const w = source.workloads?.[service];
    assert.ok(w, `port-allow.yaml에 ${service}가 없다`);
    assert.equal(w.ports?.control?.port, CONTROL_PORT, `${service} 제어 포트(mesh 원천)`);
    const wantDns = `${service}-control.${w.namespace}.svc.cluster.local:${CONTROL_PORT}`;
    assert.equal(env[key], wantDns, `ops-svc ${key}`);
    const u = new URL(`http://${env[key]}`);
    assert.equal(u.hostname, `${service}-control.${w.namespace}.svc.cluster.local`, `${key} 호스트`);
    assert.equal(Number(u.port), CONTROL_PORT, `${key} 포트`);
  }
  // DNS는 service.env에 넣는다(배포 단위 기본 값). 환경 덧씌우기가 다른 주소로 바꾸지 않는지도 본다
  for (const o of ['demo', 'staging', 'prod']) {
    const file = join(REPO, 'deploy', 'envs', o, 'ops-svc.yaml');
    let overlay;
    try {
      overlay = parse(readFileSync(file, 'utf8'));
    } catch {
      continue;
    }
    const oenv = { ...(overlay.env ?? {}), ...(overlay.service?.env ?? {}) };
    for (const key of Object.values(want)) {
      if (oenv[key] !== undefined) assert.equal(oenv[key], env[key], `${o}/ops-svc.yaml ${key}`);
    }
  }
});

const INVALID = [
  ['검사 ① 제어 포트 0', ['service.control.enabled=true', 'service.control.port=0']],
  ['검사 ① 제어 포트 65536', ['service.control.enabled=true', 'service.control.port=65536']],
  ['검사 ② service.port와 겹침', [`service.control.enabled=true`, `service.control.port=${APP_PORT}`, `service.port=${APP_PORT}`]],
  ['검사 ② managementPort와 겹침', [`service.control.enabled=true`, `service.control.port=${MANAGEMENT_PORT}`, `managementPort=${MANAGEMENT_PORT}`]],
  ['검사 ② extraPorts 포트와 겹침', ['service.control.enabled=true', 'service.control.port=50051', 'service.extraPorts[0].name=grpc', 'service.extraPorts[0].port=50051']],
  ['검사 ③ extraPorts 이름 control', ['service.control.enabled=true', 'service.extraPorts[0].name=control', 'service.extraPorts[0].port=50051']],
  ['검사 ④ leaderOnly인데 leaderLease가 빔', ['service.control.enabled=true', 'service.control.leaderOnly=true']],
  ['검사 ⑤ leaderPodMark인데 leaderLease가 빔', ['service.leaderPodMark=true']],
  ['검사 ⑥ leaderOnly인데 leaderPodMark가 꺼짐', ['service.control.enabled=true', 'service.control.leaderOnly=true', 'service.leaderLease=example-lease']],
  ['검사 ⑦ worker.enabled인데 control.enabled', ['worker.enabled=true', 'service.control.enabled=true', 'service.control.port=50061']],
];
for (const [name, sets] of INVALID) {
  test(`F028 ③ 차트 검사 ${name}: 렌더를 멈춘다`, () => {
    const r = renderChart(sets);
    assert.notEqual(r.error, undefined, `잘못된 값인데 렌더가 통과했다: ${sets.join(' ')}`);
    assert.ok(String(r.error).trim().length > 0, '렌더 오류 글이 비었다');
  });
}
