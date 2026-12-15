// F-11-2-rtpulse-deploy-2026-12-16: 심장 박동 rt-pulse 배포 단위(deploy/workloads/rt-pulse/values.yaml)의 정적·렌더 시험 RTDEP ①~③.
// 정본: docs/streaming.md §1(rt-pulse는 복제 1개 [가정]의 작은 Deployment, HTTP 없음)·§3 2, docs/observability.md §5 '스트림 작업자 신호'
// (계속 늘어남 경보가 rt-pulse가 돈다는 조건에 기댄다), docs/devops.md §5.2(data 네임스페이스), docs/api/avro/README.md §3(생산자 스키마 ID),
// ADR-0071, deploy/charts/peaket-service/values.yaml의 worker.enabled·probes·schemaIds, services/rt-pulse/src/main.ts·package.json,
// deploy/data/peaket-data.yaml의 mskIam.workloads rt-pulse, deploy/platform/observability/prometheus/scrape-stream-workers.yaml.
// 값은 정본·코드에서 그대로 읽고, 값 파일에서 기대값을 가져오지 않는다. helm은 tools/local/tools.mjs의 고정 판을 쓴다.
// 실행(저장소 뿌리): node --test "deploy/workloads/test/*.test.mjs"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, parseAllDocuments } from 'yaml';
import { ensureTool } from '../../../tools/local/tools.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const WORKLOADS = resolve(HERE, '..');
const REPO = resolve(WORKLOADS, '..', '..');
const CHART = join(REPO, 'deploy', 'charts', 'peaket-service');
const NAME = 'rt-pulse';
const VALUES = join(WORKLOADS, NAME, 'values.yaml');
const MAIN = join(REPO, 'services', NAME, 'src', 'main.ts');
const PULSE = join(REPO, 'services', NAME, 'src', 'pulse.ts');
const PKG = join(REPO, 'services', NAME, 'package.json');
const DATA = join(REPO, 'deploy', 'data', 'peaket-data.yaml');
const helm = await ensureTool('helm');

/** 관리 포트(공용 차트 기본값, ADR-0285 결정 5). rt-pulse는 HTTP가 없어 아무도 듣지 않는다 */
const MANAGEMENT_PORT = 9464;
/** 코드가 시작할 때 요구하는 환경 값(main.ts의 missing 목록) */
const REQUIRED_ENV = ['PEAKET_ENV', 'PEAKET_TELEMETRY_KAFKA_BROKERS', 'PEAKET_SCHEMA_IDS'];
/** env에 두면 안 되는 비밀 같은 이름 */
const SECRET_LIKE = /(_KEY|_KEYS|_KEY_PREVIOUS|_SECRET|_PASSWORD|_TOKEN|DATABASE_URL)$/;
/** 환경 값 파일이 더하는 이름(값 파일 env에 박지 않는다) */
const ENV_OVERLAY_ONLY = [
  ...REQUIRED_ENV,
  'PEAKET_KAFKA_AUTH',
  'PEAKET_KAFKA_MSK_ROLE_ARN',
  'AWS_REGION',
  'PEAKET_AVRO_DIR',
];

function load() {
  assert.ok(existsSync(VALUES), `배포 단위 값이 없다: deploy/workloads/${NAME}/values.yaml`);
  const text = readFileSync(VALUES, 'utf8');
  return { v: parse(text), text };
}
/** env와 service.env를 합친 것(같은 이름이 둘에 있으면 실패) */
function envOf(v) {
  const top = v?.env ?? {};
  const svc = v?.service?.env ?? {};
  for (const k of Object.keys(top)) assert.ok(!(k in svc), `${k}가 env와 service.env에 둘 다 있다`);
  return { ...top, ...svc };
}
/** 운영 꼴로 렌더한다: PEAKET_ENV=prod, 다이제스트 이미지, 진단 버킷(운영 필수) */
function renderProd() {
  load();
  const r = spawnSync(
    helm,
    [
      'template', NAME, CHART, '--namespace', 'data',
      '-f', VALUES,
      '--set', 'image.repository=ghcr.io/peaket/rt-pulse', '--set', `image.digest=sha256:${'d'.repeat(64)}`,
      '--set', 'env.PEAKET_ENV=prod', '--set', 'diagnose.bucket=peaket-diag-test',
    ],
    { encoding: 'utf8' },
  );
  assert.equal(r.status, 0, `helm template 실패: ${r.stderr}`);
  return parseAllDocuments(r.stdout).map((d) => d.toJS()).filter(Boolean);
}
const one = (objs, kind) => {
  const found = objs.filter((o) => o.kind === kind);
  assert.equal(found.length, 1, `${kind} ${found.length}개`);
  return found[0];
};

test('RTDEP ① rt-pulse 값 파일은 작업자 모드·복제 1·프로브 끔·시작 명령 node dist/main.js이고, 코드가 요구하는 환경 값 이름·T4 안내가 머리 주석에 있으며 그 값들을 env에 박지 않는다', () => {
  const { v, text } = load();
  assert.equal(v.name, NAME);
  assert.equal(v.worker?.enabled, true, '앱 포트·Service가 없는 작업자 모드여야 한다');
  assert.equal(v.service?.replicas, 1, '복제 1개 [가정](docs/streaming.md §1)');
  assert.equal(v.probes?.enabled, false, 'HTTP 서버가 없어 프로브를 끈다');
  assert.equal(v.managementPort, MANAGEMENT_PORT);
  assert.equal(v.image, undefined, '이미지는 승격 값이 넣는다');
  assert.equal(v.secretEnvFrom, undefined, '받는 비밀이 없다');
  assert.notEqual(v.schemaIds?.enabled, true, '코드는 PEAKET_SCHEMA_IDS_FILE이 아니라 PEAKET_SCHEMA_IDS를 읽는다');

  const pkg = JSON.parse(readFileSync(PKG, 'utf8'));
  const start = String(pkg.scripts?.start ?? '').split(' ');
  assert.deepEqual(start, ['node', 'dist/main.js'], 'services/rt-pulse/package.json start');
  assert.deepEqual(v.service?.command, start, '시작 명령은 package.json start와 같다');
  assert.ok(existsSync(MAIN), '시작 파일 services/rt-pulse/src/main.ts가 없다');
  // 플랫폼 telemetry register를 싣지 않는 시작 명령이다(텔레메트리 사전 적재 없음)
  assert.deepEqual(Object.keys(pkg.dependencies ?? {}).sort(), ['@peaket/platform', 'avsc'], 'rt-pulse 의존성');

  // 코드가 요구하는 환경 값 이름과 다른 생산자의 파일 방식(PEAKET_SCHEMA_IDS_FILE)을 섞지 않는다
  const main = readFileSync(MAIN, 'utf8');
  const missing = /const missing = \[([^\]]*)\]/.exec(main)?.[1] ?? '';
  assert.deepEqual([...missing.matchAll(/'([^']+)'/g)].map((m) => m[1]), REQUIRED_ENV, 'main.ts의 필수 환경 값');
  assert.equal(main.includes('PEAKET_SCHEMA_IDS_FILE'), false, 'main.ts는 PEAKET_SCHEMA_IDS_FILE을 읽지 않는다');
  // HTTP 서버가 없다: 프로브를 끄는 까닭이다
  assert.doesNotMatch(main, /\.listen\s*\(|fastify|node:http|createServer/, 'rt-pulse는 HTTP 서버를 열지 않는다');

  const env = envOf(v);
  assert.deepEqual(Object.keys(env), [], '환경 값·추측 값을 env에 박지 않는다');
  for (const k of Object.keys(env)) assert.doesNotMatch(k, SECRET_LIKE, `비밀 같은 이름 ${k}`);
  for (const k of ENV_OVERLAY_ONLY) {
    assert.equal(env[k], undefined, `${k}는 환경 값이 더한다`);
    assert.ok(text.includes(k), `값 파일 머리 주석에 ${k} 안내가 없다`);
  }
  // T4 때 환경 값이 더하는 안내와 이미지의 스키마 자리
  for (const token of ['PEAKET_KAFKA_AUTH', 'PEAKET_KAFKA_MSK_ROLE_ARN', 'AWS_REGION', 'PEAKET_AVRO_DIR', 'diagnose.bucket', 'peaket-rt-pulse', 'peaket-msk-rt-pulse', 'ops-svc-bot-sample']) {
    assert.ok(text.includes(token), `값 파일 머리 주석에 ${token} 안내가 없다`);
  }
  // 새 자원 숫자를 지어내지 않고 차트 기본값을 그대로 쓴다
  assert.deepEqual(v.service?.resources, {
    requests: { cpu: '100m', memory: '256Mi' },
    limits: { memory: '512Mi' },
  });
});

test('RTDEP ② 운영 꼴 렌더: Deployment·ServiceAccount·NetworkPolicy만 있고 Service·프로브·HTTP 포트가 없으며 들어오는 연결이 닫혀 있다', () => {
  const objs = renderProd();
  assert.deepEqual(objs.map((o) => o.kind).sort(), ['Deployment', 'NetworkPolicy', 'ServiceAccount']);
  for (const kind of ['Service', 'HTTPRoute', 'GRPCRoute', 'Ingress', 'Role', 'RoleBinding', 'HorizontalPodAutoscaler', 'ScaledObject', 'Rollout']) {
    assert.equal(objs.filter((o) => o.kind === kind).length, 0, `${kind}가 있다`);
  }

  const dep = one(objs, 'Deployment');
  assert.equal(dep.spec.replicas, 1);
  const pod = dep.spec.template.spec;
  assert.equal(pod.serviceAccountName, NAME);
  assert.equal(pod.automountServiceAccountToken, false);
  assert.equal(pod.securityContext.runAsNonRoot, true);
  assert.deepEqual(pod.securityContext.seccompProfile, { type: 'RuntimeDefault' });
  const sa = one(objs, 'ServiceAccount');
  assert.equal(sa.metadata.name, NAME);
  assert.equal(sa.automountServiceAccountToken, false);

  assert.equal(pod.containers.length, 1);
  const container = pod.containers[0];
  assert.deepEqual(container.command, ['node', 'dist/main.js']);
  assert.deepEqual(container.ports, [{ name: 'management', containerPort: MANAGEMENT_PORT }], '컨테이너 포트는 차트 작업자 모드의 management 하나뿐이다');
  for (const probe of ['readinessProbe', 'livenessProbe', 'startupProbe']) {
    assert.equal(container[probe], undefined, `${probe}가 있으면 HTTP 없는 rt-pulse가 되풀이해 재시작한다`);
  }
  assert.equal(container.securityContext.allowPrivilegeEscalation, false);
  assert.equal(container.securityContext.readOnlyRootFilesystem, true);
  assert.equal(container.securityContext.runAsNonRoot, true);
  assert.deepEqual(container.securityContext.capabilities, { drop: ['ALL'] });

  const env = Object.fromEntries((container.env ?? []).map((e) => [e.name, e]));
  assert.deepEqual(env.PEAKET_POD?.valueFrom, { fieldRef: { fieldPath: 'metadata.name' } });
  assert.equal(env.PEAKET_ENV?.value, 'prod');
  assert.equal(env.PORT, undefined, '작업자 모드에 PORT가 있다');
  // PEAKET_ENV는 이 렌더가 환경 값으로 준 값이다. 나머지 환경 값은 값 파일이 만들지 않는다
  for (const k of ENV_OVERLAY_ONLY.filter((name) => name !== 'PEAKET_ENV')) assert.equal(env[k], undefined, `${k}를 env로 렌더했다`);
  for (const k of Object.keys(env)) assert.doesNotMatch(k, SECRET_LIKE, `비밀 같은 이름 ${k}를 env로 렌더했다`);

  const np = one(objs, 'NetworkPolicy');
  assert.deepEqual(np.spec.podSelector, { matchLabels: { 'app.kubernetes.io/name': NAME, 'app.kubernetes.io/component': 'service' } });
  assert.deepEqual(np.spec.policyTypes, ['Ingress']);
  assert.deepEqual(np.spec.ingress, [], 'HTTP가 없어 들어오는 연결이 필요 없다');
  assert.equal(np.spec.egress, undefined);
});

test('RTDEP ③ MSK IAM 항목이 코드의 PULSE_TOPICS 셋과 같고 세션 이름이 rt-pulse-<env>이며, 지표가 없어 어떤 PodMonitor도 rt-pulse를 고르지 않는다', () => {
  const { text } = load();
  const data = parse(readFileSync(DATA, 'utf8'));
  const entry = (data?.mskIam?.workloads ?? []).find((w) => w.name === NAME);
  assert.ok(entry, `deploy/data/peaket-data.yaml의 mskIam.workloads에 ${NAME}가 없다`);
  assert.equal(entry.kind, 'worker');
  assert.equal(entry.sessionName, 'rt-pulse-<env>');
  assert.equal(entry.podIdentityRole?.name, 'peaket-rt-pulse');
  assert.equal(entry.mskRole?.name, 'peaket-msk-rt-pulse');

  // 코드의 상수(PULSE_TOPICS)와 정본 데이터가 같은 세 토픽을 가리킨다
  const pulse = readFileSync(PULSE, 'utf8');
  const rawTopics = /export const PULSE_TOPICS = \[([^\]]+)\]/.exec(pulse)?.[1] ?? '';
  const topics = [...rawTopics.matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(topics, ['telemetry.queue', 'telemetry.purchase', 'telemetry.trust-verdicts']);
  assert.deepEqual(entry.writeTopics, topics);
  assert.deepEqual(entry.readTopics, []);
  assert.deepEqual(entry.consumerGroups, []);
  assert.ok(text.includes(entry.podIdentityRole.name), '값 파일 머리 주석에 Pod Identity 역할 이름이 없다');
  assert.ok(text.includes(entry.mskRole.name), '값 파일 머리 주석에 MSK 역할 이름이 없다');

  // rt-pulse는 지표를 내지 않는다(HTTP 없음): 어떤 PodMonitor/ServiceMonitor도 이 파드를 고르지 않는다
  const promDir = join(REPO, 'deploy', 'platform', 'observability', 'prometheus');
  const files = readdirSync(promDir).filter((f) => /\.ya?ml$/.test(f));
  assert.ok(files.length > 0, '긁기 원천이 없다');
  for (const f of files) {
    for (const d of parseAllDocuments(readFileSync(join(promDir, f), 'utf8'))) {
      const o = d.toJS();
      if (!o || !['PodMonitor', 'ServiceMonitor'].includes(o.kind)) continue;
      const selector = JSON.stringify(o.spec?.selector ?? {});
      assert.ok(!selector.includes(NAME), `${f}의 ${o.metadata?.name}가 rt-pulse를 고른다(rt-pulse에는 지표가 없다)`);
    }
  }
});
