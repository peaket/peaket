// F-01-12-kind: 수집기 kind 배포·텔레메트리 라우트의 정적 시험 V-T56 ⑤ S1·S2(F-01-12, OPS-070, ADR-0439).
// 정본: docs/verification.md V-T56 ⑤, docs/api/guidelines.md §9, docs/infra.md §4.1, docs/observability.md §1·§8,
//       docs/devops.md §5.2, 계획 docs/review/plans/F-01-12-kind.md §5.1~§5.3·§6.1.
// 클러스터 없이 돈다. 구현 담당이 만드는 tools/local/telemetry-objects.mjs의 공개 함수와 배포 값 파일만 본다.
// 실행(저장소 뿌리): node --test tools/local/telemetry-objects.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, parseAllDocuments } from 'yaml';
import { ensureTool } from './tools.mjs';
import { GATEWAY_ECHO, localGatewayObjects, readGatewayObjects } from './gateway-objects.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ROUTE = 'gw-fan-telemetry';
const BACKEND = { group: '', kind: 'Service', name: 'telemetry-ingest', namespace: 'observability', port: 8080 };
const CHART = join(REPO, 'deploy', 'charts', 'peaket-service');
const WORKLOAD_VALUES = join(REPO, 'deploy', 'workloads', 'telemetry-ingest', 'values.yaml');
const LOCAL_VALUES = join(REPO, 'deploy', 'envs', 'local', 'telemetry-ingest.yaml');
const PORT_ALLOW = join(REPO, 'deploy', 'platform', 'mesh', 'port-allow.yaml');
const DOCKERFILE = join(REPO, 'services', 'telemetry-ingest', 'Dockerfile');

const read = (file) => {
  assert.ok(existsSync(file), `${file}이 없다`);
  return readFileSync(file, 'utf8');
};
const docsOf = (text) => parseAllDocuments(text).map((d) => d.toJS()).filter(Boolean);
const refsOf = (route) => (route.spec?.rules ?? []).flatMap((rule) => rule.backendRefs ?? []);
const byKind = (objects, kind) => objects.filter((o) => o.kind === kind);

let mod;
/** 구현 모듈은 이 묶음에서 새로 생긴다. 없으면 각 시험이 그 까닭으로 실패한다 */
async function telemetryModule() {
  if (!mod) mod = await import('./telemetry-objects.mjs');
  return mod;
}

/** -f/--values 짝의 값을 꺼낸다(두 꼴을 받는다) */
const flagValues = (args, flag, long) =>
  args.flatMap((a, i) => (a === flag || a === long ? [args[i + 1]] : []));

test('V-T56 ⑤ S1 텔레메트리 덧씌우기는 그 라우트만 실제 수집기로 돌리고 나머지는 대역에 둔다', async () => {
  const { TELEMETRY, telemetryOverlay, telemetryEchoRoute, telemetryHelmArgs, telemetryBuildArgs } = await telemetryModule();
  // 공개 상수(계획 §5.1): 이름·네임스페이스·포트·이미지·Prometheus 일 이름은 이 상수가 정한다
  assert.deepEqual(TELEMETRY, {
    route: ROUTE,
    namespace: 'observability',
    service: 'telemetry-ingest',
    image: 'peaket/telemetry-ingest:local',
    app: 'telemetry-ingest',
    appPort: 8080,
    managementPort: 9464,
    prometheusJob: 'telemetry-ingest',
  });

  const defs = readGatewayObjects(join(REPO, 'deploy', 'gateways'));
  const snapshot = JSON.parse(JSON.stringify(defs));
  const overlay = telemetryOverlay(defs);

  // ① 덧씌우기 라우트의 모든 백엔드가 실제 수집기다
  assert.ok(Array.isArray(overlay), 'telemetryOverlay는 배열을 돌려준다');
  assert.deepEqual(overlay.map((o) => o.kind), ['HTTPRoute', 'ReferenceGrant'], '덧씌우기는 라우트 하나와 ReferenceGrant 하나다');
  const route = overlay.find((o) => o.kind === 'HTTPRoute' && o.metadata?.name === ROUTE);
  assert.ok(route, `덧씌우기에 ${ROUTE} 라우트가 없다`);
  const realRefs = refsOf(route);
  assert.ok(realRefs.length > 0, `${ROUTE}에 백엔드가 없다`);
  assert.deepEqual(realRefs, realRefs.map(() => BACKEND), `${ROUTE}의 백엔드는 실제 수집기 Service여야 한다`);

  // ② 덧씌우기 전 로컬 객체는 그 라우트도 대역을 가리키고, 덧씌운 뒤에도 다른 라우트는 모두 대역이다
  const local = localGatewayObjects(defs);
  const localRoutes = byKind(local, 'HTTPRoute');
  const localTelemetry = localRoutes.find((r) => r.metadata?.name === ROUTE);
  assert.ok(localTelemetry, `localGatewayObjects에 ${ROUTE}가 없다`);
  for (const ref of refsOf(localTelemetry)) assert.equal(ref.name, GATEWAY_ECHO.name, `${ROUTE}: 로컬 덧씌우기가 대역을 가리키지 않는다`);
  const merged = localRoutes.map((r) => (r.metadata?.name === ROUTE ? route : r));
  assert.equal(merged.length, localRoutes.length);
  for (const r of merged) {
    if (r.metadata?.name === ROUTE) continue;
    for (const ref of refsOf(r)) assert.equal(ref.name, GATEWAY_ECHO.name, `${r.metadata?.name}: 다른 라우트가 대역이 아닌 ${ref.name}을 가리킨다`);
  }

  // ③ 남는 ReferenceGrant는 observability/peaket-gateways 하나뿐이고 원천과 같다
  assert.equal(byKind(local, 'ReferenceGrant').length, 0, 'localGatewayObjects는 ReferenceGrant를 모두 뺀다');
  const grants = byKind(overlay, 'ReferenceGrant');
  assert.equal(grants.length, 1, '덧씌우기의 ReferenceGrant는 하나다');
  assert.deepEqual([grants[0].metadata?.namespace, grants[0].metadata?.name], ['observability', 'peaket-gateways']);
  const sourceGrant = defs.find((o) => o.kind === 'ReferenceGrant' && o.metadata?.namespace === 'observability');
  assert.ok(sourceGrant, '원천 deploy/gateways에 observability ReferenceGrant가 없다');
  assert.deepEqual(grants[0].spec, sourceGrant.spec, 'ReferenceGrant의 from·to가 원천과 같아야 한다');

  // ④ 라우트를 겨눈 정책 둘(앱 머리 승격·64KiB)이 남아 있다
  const targeted = defs
    .filter((o) => o.kind === 'EnvoyExtensionPolicy' || o.kind === 'BackendTrafficPolicy')
    .filter((p) => (p.spec?.targetRefs ?? []).some((t) => t.kind === 'HTTPRoute' && t.name === ROUTE))
    .map((p) => `${p.kind}/${p.metadata?.name}`)
    .sort();
  assert.deepEqual(targeted, ['BackendTrafficPolicy/gw-fan-telemetry-limits', 'EnvoyExtensionPolicy/gw-fan-telemetry-edge']);

  // ⑤ 되돌리기 라우트는 라우트 하나이고 모든 백엔드가 대역이다
  const echoRoute = telemetryEchoRoute(defs);
  assert.equal(Array.isArray(echoRoute), false, 'telemetryEchoRoute는 HTTPRoute 하나를 돌려준다');
  assert.deepEqual([echoRoute.kind, echoRoute.metadata?.name], ['HTTPRoute', ROUTE]);
  const echoRefs = refsOf(echoRoute);
  assert.ok(echoRefs.length > 0, `${ROUTE} 대역 라우트에 백엔드가 없다`);
  for (const ref of echoRefs) assert.equal(ref.name, GATEWAY_ECHO.name, `대역 라우트의 백엔드 ${ref.name}`);

  // ⑥ 입력 불변·두 번 적용 동일
  assert.deepEqual(defs, snapshot, 'telemetryOverlay/telemetryEchoRoute가 입력을 바꿨다');
  assert.deepEqual(telemetryOverlay(defs), overlay, '두 번 적용한 덧씌우기가 다르다');
  assert.deepEqual(telemetryEchoRoute(defs), echoRoute, '두 번 적용한 대역 라우트가 다르다');
  assert.deepEqual(defs, snapshot, '두 번째 적용이 입력을 바꿨다');

  // ⑦ helm·docker 인자가 차트·값 파일 둘·이미지·Dockerfile을 가리킨다
  const helm = telemetryHelmArgs(REPO);
  assert.ok(Array.isArray(helm), 'telemetryHelmArgs는 인자 배열이다');
  assert.deepEqual(helm.slice(0, 3), ['upgrade', '--install', 'telemetry-ingest']);
  assert.equal(resolve(helm[3]), CHART, '차트 경로');
  const nsAt = Math.max(helm.indexOf('-n'), helm.indexOf('--namespace'));
  assert.ok(nsAt >= 0, 'helm 인자에 네임스페이스가 없다');
  assert.equal(helm[nsAt + 1], 'observability', 'helm 네임스페이스');
  const values = flagValues(helm, '-f', '--values');
  assert.deepEqual(values.map((v) => resolve(v)), [WORKLOAD_VALUES, LOCAL_VALUES], '기본 값·로컬 값 파일 둘');
  assert.ok(helm.includes('--wait') || helm.includes('--wait=true'), 'helm은 롤아웃을 기다린다');
  assert.ok(
    helm.includes('--timeout=300s') || helm[helm.indexOf('--timeout') + 1] === '300s',
    'helm 시간 한도 300s',
  );

  const docker = telemetryBuildArgs(REPO);
  assert.ok(Array.isArray(docker), 'telemetryBuildArgs는 인자 배열이다');
  assert.equal(docker[0], 'build', 'docker build');
  const dockerfileAt = Math.max(docker.indexOf('-f'), docker.indexOf('--file'));
  assert.ok(dockerfileAt >= 0, 'docker 인자에 Dockerfile이 없다');
  assert.equal(resolve(docker[dockerfileAt + 1]), DOCKERFILE, 'Dockerfile 경로');
  const tagAt = Math.max(docker.indexOf('-t'), docker.indexOf('--tag'));
  assert.ok(tagAt >= 0, 'docker 인자에 이미지 이름이 없다');
  assert.equal(docker[tagAt + 1], 'peaket/telemetry-ingest:local', '이미지 이름');
  assert.equal(resolve(docker.at(-1)), REPO, '빌드 맥락은 저장소 뿌리다');
});

test('V-T56 ⑤ S2 수집기 배포 값은 메시 원천·공용 차트와 맞는다', async () => {
  const helm = await ensureTool('helm');
  const r = spawnSync(helm, ['template', 'telemetry-ingest', CHART, '--namespace', 'observability', '-f', WORKLOAD_VALUES, '-f', LOCAL_VALUES], { encoding: 'utf8' });
  assert.equal(r.status, 0, `helm template: ${r.stderr}`);
  const objects = docsOf(r.stdout);
  const deployments = byKind(objects, 'Deployment');
  const services = byKind(objects, 'Service');
  assert.equal(deployments.length, 1, `Deployment는 하나다: ${deployments.map((d) => d.metadata?.name)}`);
  const [deployment] = deployments;
  const [service] = services;
  // ① 이름은 observability/telemetry-ingest다(차트는 metadata.namespace를 내지 않으므로 --namespace로 고정한다)
  assert.equal(deployment.metadata?.name, 'telemetry-ingest');
  assert.ok(service, 'Service가 없다');
  assert.equal(service.metadata?.name, 'telemetry-ingest');

  // ② 파드 라벨이 메시 원천 port-allow.yaml의 podLabels와 같다
  const mesh = parse(read(PORT_ALLOW));
  const workload = mesh.workloads?.['telemetry-ingest'];
  assert.ok(workload, 'port-allow.yaml에 telemetry-ingest 워크로드가 없다');
  assert.equal(workload.namespace, 'observability');
  const pod = deployment.spec.template;
  for (const [k, v] of Object.entries(workload.podLabels ?? {})) assert.equal(pod.metadata?.labels?.[k], v, `파드 라벨 ${k}`);

  // ③ 컨테이너 8080·9464, Service 8080
  const container = pod.spec.containers[0];
  const ports = Object.fromEntries((container.ports ?? []).map((p) => [p.name, p.containerPort]));
  assert.deepEqual(ports, { http: 8080, management: 9464 }, '컨테이너 포트');
  assert.deepEqual((service.spec.ports ?? []).map((p) => [p.name, p.port]), [['http', 8080]], 'Service 포트');

  // ④ 파드 주석의 수집 표시
  const ann = pod.metadata?.annotations ?? {};
  assert.deepEqual([ann['prometheus.io/scrape'], ann['prometheus.io/port'], ann['prometheus.io/path']], ['true', '9464', '/metrics']);

  // ⑤ 로컬 환경·이미지·시작 명령(차트 기본 template/dist/main.js가 아니다)
  const env = Object.fromEntries((container.env ?? []).map((e) => [e.name, e.value]));
  assert.equal(env.PEAKET_ENV, 'local', 'PEAKET_ENV');
  assert.equal(container.image, 'peaket/telemetry-ingest:local', '이미지');
  assert.equal(container.imagePullPolicy, 'Never', '로컬 태그는 노드에 미리 싣는다');
  assert.deepEqual(container.command, ['node', '--import', '@peaket/platform/telemetry/register', 'dist/main.js'], '시작 명령');
  assert.ok(!container.command.join(' ').includes('template/dist'), '차트 기본 template/dist/main.js를 쓰면 안 된다');

  // ⑥ Secret·Outbox 릴레이 없음
  assert.equal(container.envFrom, undefined, 'Secret envFrom이 없어야 한다');
  assert.equal(byKind(objects, 'Secret').length, 0, 'Secret을 렌더하지 않는다');
  assert.equal(byKind(objects, 'ExternalSecret').length, 0, 'ExternalSecret을 렌더하지 않는다');
  assert.ok(!deployments.some((d) => String(d.metadata?.name).includes('outbox-relay')), 'Outbox 릴레이를 렌더하지 않는다');

  // ⑦ 프로브는 관리 포트의 /ready·/livez
  for (const [probe, path] of [['readinessProbe', '/ready'], ['livenessProbe', '/livez'], ['startupProbe', '/livez']]) {
    assert.equal(container[probe]?.httpGet?.path, path, `${probe} 경로`);
    assert.equal(container[probe]?.httpGet?.port, 'management', `${probe} 포트`);
  }

  // 메시 정책 생성 대조도 그대로 통과한다(새 워크로드가 원천과 맞는지)
  const meshCheck = spawnSync(process.execPath, [join(REPO, 'tools', 'ci', 'mesh-policies.mjs'), '--check'], { encoding: 'utf8' });
  assert.equal(meshCheck.status, 0, `mesh-policies --check: ${meshCheck.stdout}${meshCheck.stderr}`);
});
