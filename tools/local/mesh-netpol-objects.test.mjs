// FIX-mergetrain-2026-12-09: mesh-netpol 대역 Deployment가 실제 워크로드와 이름이 같으면 kind가 바꿀 수 없는
// .spec.selector를 바꾸려다 실패한다(실행 48258173262, observability/telemetry-ingest). 대역 Deployment만
// <워크로드>-mesh-netpol-standin으로 가르고, 정본 e2e 호스트(<워크로드>.<ns>.svc.cluster.local)가 보는
// Service 이름 <워크로드>는 지킨다. cluster.mjs의 롤아웃이 대역 Deployment를 기다리는지도 소스로 본다.
// 정본: docs/devops.md D-T36, docs/infra.md §4.1, tools/local/README.md 'mesh-netpol' 절,
//       계획 docs/review/plans/FIX-mergetrain-2026-12-09.md §4.2·시험 계획 FIXMT ②.
// 클러스터·Docker 없이 도는 정적 시험이다. 실행(저장소 뿌리): node --test tools/local/mesh-netpol-objects.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import * as mesh from './mesh-netpol-objects.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const IMAGE = 'peaket/gateway-echo:test';
/** 대역 Deployment 이름에만 붙는 꼬리. Service 이름(정본 host)은 워크로드 이름 그대로다 */
const STANDIN_SUFFIX = '-mesh-netpol-standin';

const sourceText = () => {
  const file = join(REPO, mesh.MESH_NETPOL_SOURCE);
  return readFileSync(file, 'utf8');
};
const layout = () => mesh.meshNetpolLayout(sourceText());
const standIns = () => mesh.meshNetpolStandIns(layout(), IMAGE);
const tuple = (o) => `${o.kind}/${o.metadata.namespace}/${o.metadata.name}`;
/**
 * cluster.mjs의 meshNetpol() 본문만 잘라 낸다(다음 최상위 async function 앞까지).
 * 파일 전체에는 demo()의 정당한 `deploy/${w.name}` 롤아웃이 있어 파일 전체를 보면 안 된다(RV-01).
 */
function meshNetpolBody(source) {
  const start = source.indexOf('async function meshNetpol(');
  assert.ok(start >= 0, 'cluster.mjs에 meshNetpol()이 있다');
  const rest = source.slice(start);
  const end = rest.indexOf('\nasync function ', 1);
  return end < 0 ? rest : rest.slice(0, end);
}

test('FIXMT ② 대역 Deployment 이름은 <워크로드>-mesh-netpol-standin이고 Service 이름은 워크로드 이름 그대로다', () => {
  const l = layout();
  const sourceNames = Object.keys(parse(sourceText()).workloads ?? {}).sort();
  // 원천에 있는 워크로드를 하나도 빠뜨리지 않는다. 0개가 통과하지 않게 최소 개수도 센다
  assert.deepEqual(l.workloads.map((w) => w.name).sort(), sourceNames, `${mesh.MESH_NETPOL_SOURCE}의 워크로드를 모두 배치로 옮긴다`);
  assert.ok(sourceNames.length >= 10, `원천 워크로드가 ${sourceNames.length}개뿐이라 대역을 다 보지 못한다`);

  const objects = standIns();
  const deployments = objects.filter((o) => o.kind === 'Deployment');

  // 첫 이름 단언: 하나라도 워크로드 이름을 그대로 쓰면 여기서 실패한다. kind는 같은 이름 Deployment의 selector를 바꾸지 못한다
  const collisions = deployments
    .filter((d) => l.workloads.some((w) => w.namespace === d.metadata.namespace && w.name === d.metadata.name))
    .map((d) => `${d.metadata.namespace}/${d.metadata.name}`);
  assert.deepEqual(collisions, [], `대역 Deployment가 실제 워크로드와 같은 이름이다: ${collisions.join(', ')}`);

  // 객체를 (kind, namespace, name)으로 정렬해 견준다: Deployment는 꼬리를 붙이고 Service는 워크로드 이름 그대로 하나씩
  const expected = l.workloads
    .flatMap((w) => [`Deployment/${w.namespace}/${w.name}${STANDIN_SUFFIX}`, `Service/${w.namespace}/${w.name}`])
    .sort();
  assert.deepEqual(objects.map(tuple).sort(), expected, '대역 객체 목록(kind/namespace/name)');
});

test('FIXMT ② 대역 Deployment·Service의 라벨·고르개는 원천 podLabels에 대역 라벨을 더한 것이고 접속 host는 Service 이름을 쓴다', () => {
  const l = layout();
  const objects = standIns();
  for (const w of l.workloads) {
    const want = { ...w.podLabels, ...mesh.MESH_NETPOL_STANDIN_LABEL };
    const deploy = objects.find(
      (o) => o.kind === 'Deployment' && o.metadata.namespace === w.namespace && (o.metadata.name === w.name || o.metadata.name === `${w.name}${STANDIN_SUFFIX}`),
    );
    assert.ok(deploy, `${w.namespace}/${w.name}: 대역 Deployment가 없다`);
    assert.deepEqual(deploy.metadata.labels, want, `${w.name}: Deployment metadata.labels`);
    assert.deepEqual(deploy.spec.selector.matchLabels, want, `${w.name}: Deployment selector(원천 podLabels + 대역 라벨)`);
    assert.deepEqual(deploy.spec.template.metadata.labels, want, `${w.name}: 대역 파드 라벨`);

    const svc = objects.find((o) => o.kind === 'Service' && o.metadata.namespace === w.namespace && o.metadata.name === w.name);
    assert.ok(svc, `${w.namespace}/${w.name}: 대역 Service가 없다`);
    assert.deepEqual(svc.metadata.labels, want, `${w.name}: Service metadata.labels`);
    assert.deepEqual(svc.spec.selector, want, `${w.name}: Service selector(원천 podLabels + 대역 라벨)`);
  }

  const contract = mesh.meshNetpolContract(l, IMAGE);
  assert.deepEqual(contract.standInLabel, mesh.MESH_NETPOL_STANDIN_LABEL);
  assert.equal(contract.reply, mesh.MESH_NETPOL_REPLY);
  assert.deepEqual(Object.keys(contract.workloads).sort(), l.workloads.map((w) => w.name).sort());
  // ingest 포트만 있는 저장소 둘과 webhook 포트도 대역이 듣는다(mesh-policies.mjs PORT_KINDS와 맞춤)
  const portsOf = (name) => {
    const d = objects.find((o) => o.kind === 'Deployment' && o.metadata.name === `${name}${STANDIN_SUFFIX}`);
    assert.ok(d, `${name}: 대역 Deployment가 없다`);
    return d.spec.template.spec.containers[0].ports.map((p) => `${p.name}:${p.containerPort}`);
  };
  assert.deepEqual(portsOf('loki'), ['ingest:3100'], 'Loki ingest 포트');
  assert.deepEqual(portsOf('pyroscope'), ['ingest:4040'], 'Pyroscope ingest 포트');
  assert.ok(portsOf('ops-svc').includes('webhook:8081'), 'ops-svc webhook 포트');
  for (const w of l.workloads) {
    // host는 Service 이름으로 만든다. Deployment 이름을 붙이면 정본 e2e가 없는 호스트를 본다
    assert.equal(contract.workloads[w.name].host, `${w.name}.${w.namespace}.svc.cluster.local`, `${w.name}: 접속 host`);
  }
});

test('FIXMT ② meshNetpolStandInName·meshNetpolRolloutTargets가 대역 Deployment 이름을 돌려주고 cluster.mjs 롤아웃이 그것을 본다', () => {
  assert.equal(typeof mesh.meshNetpolStandInName, 'function', 'mesh-netpol-objects.mjs가 meshNetpolStandInName을 내보낸다');
  assert.equal(typeof mesh.meshNetpolRolloutTargets, 'function', 'mesh-netpol-objects.mjs가 meshNetpolRolloutTargets를 내보낸다');
  const l = layout();
  const objects = standIns();
  const standInNames = l.workloads.map((w) => `${w.name}${STANDIN_SUFFIX}`).sort();
  for (const w of l.workloads) {
    assert.equal(mesh.meshNetpolStandInName(w.name), `${w.name}${STANDIN_SUFFIX}`, `${w.name}: 대역 Deployment 이름 규칙`);
    assert.ok(
      objects.some((o) => o.kind === 'Deployment' && o.metadata.namespace === w.namespace && o.metadata.name === `${w.name}${STANDIN_SUFFIX}`),
      `${w.name}: 만든 Deployment 이름이 meshNetpolStandInName과 같다`,
    );
  }

  // 롤아웃 대상은 cluster.mjs가 기다릴 이름 그대로다: 워크로드 순서, 대역 Deployment 이름, 실제 네임스페이스
  const targets = mesh.meshNetpolRolloutTargets(l);
  assert.equal(targets.length, l.workloads.length, '롤아웃 대상은 워크로드마다 하나');
  assert.deepEqual(targets.map((t) => t.name).sort(), standInNames, '롤아웃 대상 이름은 대역 Deployment 이름');
  for (const [i, w] of l.workloads.entries()) {
    assert.equal(targets[i].namespace, w.namespace, `${w.name}: 롤아웃 네임스페이스`);
    assert.equal(targets[i].name, `${w.name}${STANDIN_SUFFIX}`, `${w.name}: 롤아웃 대상(대역 Deployment)`);
  }

  // cluster.mjs가 같은 규칙을 쓰는지: 새 함수를 가져와 targets를 돌고, 워크로드 이름(실제 Deployment)을 기다리지 않는다.
  // import는 파일 수준이고, 롤아웃 단언은 meshNetpol() 본문만 본다(파일 전체에는 demo()의 정당한 deploy/${w.name}가 있다, RV-01).
  const cluster = readFileSync(join(REPO, 'tools', 'local', 'cluster.mjs'), 'utf8');
  assert.match(cluster, /import \{[^}]*meshNetpolRolloutTargets[^}]*\} from '\.\/mesh-netpol-objects\.mjs'/, 'cluster.mjs가 meshNetpolRolloutTargets를 가져온다');
  const body = meshNetpolBody(cluster);
  assert.match(body, /meshNetpolRolloutTargets\(layout\)/, 'meshNetpol()이 롤아웃에 meshNetpolRolloutTargets(layout)을 쓴다');
  // targets를 도는 루프가 그 대상의 name(대역 Deployment 이름)을 기다리는지 직접 본다. 기준 트리의 deploy/${w.name}는 여기서 실패한다(RV-02)
  const loop = body.match(/for \(const ([^()]*?) of meshNetpolRolloutTargets\(layout\)\)/);
  assert.ok(loop, 'meshNetpol()이 meshNetpolRolloutTargets(layout)를 도는 루프를 쓴다');
  const loopVar = loop[1].trim();
  const fields = /^\{(.+)\}$/.exec(loopVar)?.[1].split(',').map((f) => f.trim().split(':').map((s) => s.trim()));
  const nameField = fields?.find(([key]) => key === 'name');
  const targetName = fields ? (nameField?.[1] ?? 'name') : `${loopVar}.name`;
  const rollouts = [...body.matchAll(/'rollout',\s*'status',\s*`deploy\/\$\{([^}]+)\}`/g)].map((m) => m[1].trim());
  assert.deepEqual(rollouts, [targetName], `meshNetpol()은 롤아웃 대상의 대역 Deployment(${targetName}) 하나를 기다린다`);
  assert.ok(!/\$\{\s*w\.name\s*\}/.test(body), 'meshNetpol() 안에서 워크로드 이름(실제 Deployment)을 기다리지 않는다');
});
