// 봇 표본 적재 작업자의 배포 값·네트워크 정책·긁기가 같은 이름표와 포트로 이어지는지 보는 정적·렌더 시험 F112M ③
// (F-11-2-bot-sample-metrics, BOT-080, FR-049, INT-02).
// 정본: docs/streaming.md §2.3(작업자에는 관리 API가 없고 들어옴은 관측 네임스페이스 → 관리 포트뿐)·§2.7, docs/observability.md §4 '그 밖의 긁기 작업' 15초,
// docs/infra.md §4 '스트림 작업자' 복제 2 [가정], docs/security/secrets-and-keys.md(ops-svc-secrets), ADR-0406.
// 값은 정본·계획에서 그대로 적는다(값 파일에서 가져오지 않는다). helm은 tools/local/tools.mjs의 고정 판을 쓴다.
// 실행(저장소 뿌리): node --test deploy/platform/observability/test/scrape-stream-workers.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, parseAllDocuments } from 'yaml';
import { ensureTool } from '../../../../tools/local/tools.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..', '..', '..');
const PROM_DIR = join(REPO, 'deploy', 'platform', 'observability', 'prometheus');
const MONITOR = join(PROM_DIR, 'scrape-stream-workers.yaml');
const WORKLOADS = join(REPO, 'deploy', 'workloads');
const NAME = 'ops-svc-bot-sample';
const VALUES = join(WORKLOADS, NAME, 'values.yaml');
const NAMESPACE = 'ops';
const PORT = 9464;
/** env에 두면 안 되는 비밀 같은 이름 */
const SECRET_LIKE = /(_KEY|_SECRET|_TOKEN|_PASSWORD|DATABASE_URL)$/;

const docsOf = (file) => {
  assert.ok(existsSync(file), `${file}이 없다`);
  return parseAllDocuments(readFileSync(file, 'utf8')).map((d) => d.toJS()).filter(Boolean);
};
const valuesOf = (name) => parse(readFileSync(join(WORKLOADS, name, 'values.yaml'), 'utf8'));

/** 쿠버네티스 이름표 고르개(matchLabels·matchExpressions 네 연산)를 그대로 계산한다 */
function selects(selector, labels) {
  for (const [k, v] of Object.entries(selector?.matchLabels ?? {})) if (labels[k] !== v) return false;
  for (const e of selector?.matchExpressions ?? []) {
    const has = Object.hasOwn(labels, e.key);
    const ok = { In: has && (e.values ?? []).includes(labels[e.key]), NotIn: !has || !(e.values ?? []).includes(labels[e.key]), Exists: has, DoesNotExist: !has }[e.operator];
    assert.notEqual(ok, undefined, `모르는 연산 ${e.operator}`);
    if (!ok) return false;
  }
  return true;
}
const seesNamespace = (s, ns) => s?.any === true || (s?.matchNames ?? []).includes(ns);

let rendered;
/** 운영 꼴로 한 번 렌더한다: PEAKET_ENV=prod, 다이제스트 이미지, 진단 버킷(운영 필수) */
async function render() {
  if (rendered) return rendered;
  assert.ok(existsSync(VALUES), `배포 단위 값이 없다: deploy/workloads/${NAME}/values.yaml`);
  const helm = await ensureTool('helm');
  const r = spawnSync(
    helm,
    [
      'template', NAME, join(REPO, 'deploy', 'charts', 'peaket-service'), '--namespace', NAMESPACE, '-f', VALUES,
      '--set', 'image.repository=ghcr.io/peaket/ops-svc', '--set', `image.digest=sha256:${'c'.repeat(64)}`,
      '--set', 'env.PEAKET_ENV=prod', '--set', 'diagnose.bucket=peaket-diag-test',
    ],
    { encoding: 'utf8' },
  );
  assert.equal(r.status, 0, `helm template 실패: ${r.stderr}`);
  rendered = parseAllDocuments(r.stdout).map((d) => d.toJS()).filter(Boolean);
  return rendered;
}
const one = (objs, kind) => {
  const found = objs.filter((o) => o.kind === kind);
  assert.equal(found.length, 1, `${kind} ${found.length}개`);
  return found[0];
};

test('F112M ③ PodMonitor stream-workers가 렌더한 작업자 파드를 이름표로 고르고 관리 포트 /metrics를 15초마다 긁는다', async () => {
  const docs = docsOf(MONITOR);
  assert.equal(docs.length, 1, 'PodMonitor 하나');
  const [pm] = docs;
  assert.equal(pm.kind, 'PodMonitor');
  assert.deepEqual([pm.metadata.name, pm.metadata.namespace], ['stream-workers', 'observability']);
  assert.deepEqual(pm.spec.selector, { matchExpressions: [{ key: 'app.kubernetes.io/name', operator: 'In', values: [NAME, 'ops-rt', 'analytics-ingest', 'inv-ingest', 'trust-reassess'] }] });

  const pod = one(await render(), 'Deployment').spec.template;
  assert.ok(selects(pm.spec.selector, pod.metadata.labels), `고르개가 파드를 고르지 않는다: ${JSON.stringify(pod.metadata.labels)}`);
  assert.ok(seesNamespace(pm.spec.namespaceSelector, NAMESPACE), `${NAMESPACE} 네임스페이스를 보지 않는다`);

  assert.equal(pm.spec.podMetricsEndpoints.length, 1);
  const [ep] = pm.spec.podMetricsEndpoints;
  assert.equal(ep.path, '/metrics');
  assert.equal(ep.interval, '15s');
  assert.ok(!ep.honorLabels, 'honorLabels를 켜면 긁은 지표가 대상 이름표를 덮는다');
  assert.deepEqual((ep.relabelings ?? []).filter((r) => r.targetLabel === 'app').map((r) => r.sourceLabels), [['__meta_kubernetes_pod_label_app_kubernetes_io_name']]);
  // 포트는 이름으로 잇는다: 그 이름의 컨테이너 포트가 관리 포트다
  const ports = pod.spec.containers.flatMap((c) => c.ports ?? []);
  assert.deepEqual(ports.filter((p) => p.name === ep.port).map((p) => p.containerPort), [PORT], `포트 이름 ${ep.port}`);

  // 같은 파드를 두 번 긁지 않는다
  const others = readdirSync(PROM_DIR)
    .filter((f) => /\.ya?ml$/.test(f) && join(PROM_DIR, f) !== MONITOR)
    .flatMap((f) => docsOf(join(PROM_DIR, f)))
    .filter((o) => ['PodMonitor', 'ServiceMonitor'].includes(o.kind));
  assert.ok(others.length >= 3, `견줄 다른 긁기 원천이 ${others.length}개뿐이다`);
  for (const o of others) {
    assert.ok(!(seesNamespace(o.spec.namespaceSelector, NAMESPACE) && selects(o.spec.selector, pod.metadata.labels)), `${o.metadata.name}도 이 파드를 고른다`);
  }
});

test('F112M ③ ST-T8 들어오는 연결은 관측 네임스페이스에서 관리 포트로 하나뿐이고 Service·앱 포트가 없으며, 프로브는 작업자가 내는 경로만 부른다', async () => {
  const objs = await render();
  const dep = one(objs, 'Deployment');
  const labels = dep.spec.template.metadata.labels;
  const policies = objs.filter((o) => o.kind === 'NetworkPolicy' && selects(o.spec.podSelector, labels));
  assert.equal(policies.length, 1, '이 파드의 네트워크 정책 하나');
  assert.ok(policies[0].spec.policyTypes.includes('Ingress'));
  assert.deepEqual(policies[0].spec.ingress, [
    {
      from: [{ namespaceSelector: { matchExpressions: [{ key: 'kubernetes.io/metadata.name', operator: 'In', values: ['observability'] }] } }],
      ports: [{ protocol: 'TCP', port: PORT }],
    },
  ]);
  assert.equal(objs.filter((o) => o.kind === 'Service').length, 0, '작업자 모드인데 Service가 있다');
  const [container, ...rest] = dep.spec.template.spec.containers;
  assert.equal(rest.length, 0);
  assert.deepEqual(container.ports.map((p) => p.containerPort), [PORT], '컨테이너 포트는 관리 포트 하나다');
  const paths = ['startupProbe', 'livenessProbe', 'readinessProbe'].flatMap((k) => (container[k] ? [container[k].httpGet.path] : []));
  assert.ok(paths.includes('/livez') && paths.includes('/ready'), `프로브 경로: ${paths}`);
  for (const p of paths) assert.ok(['/livez', '/ready'].includes(p), `작업자가 내지 않는 경로 ${p}(F112M ②)`);
});

test('F112M ③ 배포 값은 ops-svc 이미지의 작업자 명령·복제 2·관제 풀 배치이고, 비밀은 ops-svc-secrets로만 받는다', async () => {
  const objs = await render();
  const v = valuesOf(NAME);
  assert.equal(v.name, NAME);
  assert.equal(v.worker?.enabled, true);
  assert.equal(v.service.replicas, 2);
  assert.equal(v.image, undefined, '이미지는 승격 값이 넣는다');
  assert.notEqual(v.migration?.enabled, true, '마이그레이션은 ops-svc가 한다');
  const command = v.service.command;
  assert.deepEqual(command, ['node', '--import', '@peaket/platform/telemetry/register', 'dist/bot-sample-ingest.js']);
  assert.ok(existsSync(join(REPO, 'services', 'ops-svc', 'src', 'bot-sample-ingest.ts')), '시작 파일의 원본이 없다');

  const pod = one(objs, 'Deployment').spec.template.spec;
  const [container] = pod.containers;
  assert.deepEqual(container.command ?? container.args, command);
  assert.deepEqual(container.envFrom, [{ secretRef: { name: 'ops-svc-secrets' } }]);
  const env = Object.fromEntries((container.env ?? []).map((e) => [e.name, e.value]));
  assert.equal(env.PEAKET_ANALYTICS_CLICKHOUSE_URL, 'https://clickhouse.data.svc.cluster.local:8443');
  assert.equal(env.PEAKET_BOT_SAMPLE_CLICKHOUSE_USER, 'bot_sample_writer');
  // 앱이 듣는 포트(기본 9464)를 다른 값으로 바꾸면 긁기·프로브·정책이 모두 빗나간다
  assert.ok(env.PEAKET_ADMIN_PORT === undefined || env.PEAKET_ADMIN_PORT === String(PORT), `PEAKET_ADMIN_PORT=${env.PEAKET_ADMIN_PORT}`);
  for (const k of Object.keys({ ...v.env, ...v.service.env })) assert.doesNotMatch(k, SECRET_LIKE, `비밀 같은 이름 ${k}를 env에 두었다`);
  // 관제 풀 배치(docs/infra.md §1 '관제 풀'): ops-svc와 같은 노드 고르개·견딤 값이 파드에 닿는다
  assert.deepEqual(pod.nodeSelector, { 'peaket.io/pool': 'ops' });
  assert.deepEqual(pod.tolerations, valuesOf('ops-svc').service.tolerations);
});
