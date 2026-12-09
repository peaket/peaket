// F-01-12-kind: 운영 긁기 원천이 수집기를 따로 긁는지 보는 정적 시험 V-T56 ⑤ S5(F-01-12, OPS-070, ADR-0439).
// 정본: docs/verification.md V-T56 ⑤, docs/observability.md §1(294행)·§4·§8, 계획 docs/review/plans/F-01-12-kind.md §4·§6.1.
// 새 PodMonitor(deploy/platform/observability/prometheus/scrape-telemetry-ingest.yaml)가 수집기 파드만 골라
// management 포트 /metrics를 honorLabels: true로 긁어 지표의 app 라벨을 지키는지 본다. 다른 PodMonitor는 이 파드를 고르지 않는다.
// 적용(Prometheus Operator)은 INF-020이다. 실행(저장소 뿌리): node --test deploy/platform/observability/test/scrape-telemetry-ingest.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAllDocuments } from 'yaml';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..', '..', '..');
const PROM_DIR = join(REPO, 'deploy', 'platform', 'observability', 'prometheus');
const NEW_MONITOR = join(PROM_DIR, 'scrape-telemetry-ingest.yaml');

const docsOf = (file) => {
  assert.ok(existsSync(file), `${file}이 없다`);
  return parseAllDocuments(readFileSync(file, 'utf8'))
    .map((d) => d.toJS())
    .filter(Boolean);
};

/** 고르개가 수집기를 고르는가(matchLabels의 name과 matchExpressions의 In 값) */
function selectsCollector(selector) {
  if (selector?.matchLabels?.['app.kubernetes.io/name'] === 'telemetry-ingest') return true;
  return (selector?.matchExpressions ?? []).some(
    (e) => e.key === 'app.kubernetes.io/name' && e.operator === 'In' && (e.values ?? []).includes('telemetry-ingest'),
  );
}

test('V-T56 ⑤ S5 운영 긁기 원천도 수집기를 따로 긁고 화면 앱 라벨을 지킨다', () => {
  const docs = docsOf(NEW_MONITOR);
  assert.equal(docs.length, 1, 'scrape-telemetry-ingest.yaml은 PodMonitor 하나다');
  const pm = docs[0];
  // ① PodMonitor 하나가 app.kubernetes.io/name In [telemetry-ingest]로 고른다
  assert.equal(pm.kind, 'PodMonitor');
  assert.equal(pm.metadata?.namespace, 'observability');
  assert.equal(pm.spec?.namespaceSelector?.any, true, '모든 네임스페이스의 수집기 파드를 본다');
  assert.deepEqual(pm.spec?.selector?.matchExpressions, [{ key: 'app.kubernetes.io/name', operator: 'In', values: ['telemetry-ingest'] }], '고르개는 수집기 하나다');
  assert.equal(pm.spec?.selector?.matchLabels, undefined, '고르개에 matchLabels를 더하지 않는다');

  // ② management 포트 /metrics를 5초마다, honorLabels: true로 긁는다
  const eps = pm.spec?.podMetricsEndpoints ?? [];
  assert.equal(eps.length, 1, 'podMetricsEndpoints는 하나다');
  const [ep] = eps;
  assert.equal(ep.port, 'management');
  assert.equal(ep.path, '/metrics');
  assert.equal(ep.interval, '5s');
  assert.equal(ep.honorLabels, true, '지표의 app 라벨을 지키려면 honorLabels: true다');
  const toApp = (ep.relabelings ?? []).filter((r) => r.targetLabel === 'app');
  assert.equal(toApp.length, 1, '파드 라벨→app relabeling 하나');
  assert.deepEqual(toApp[0].sourceLabels, ['__meta_kubernetes_pod_label_app_kubernetes_io_name']);

  // ③ 다른 PodMonitor는 honorLabels가 없고 수집기를 고르지 않는다(slo-fast·gateway-edge 그대로)
  const others = readdirSync(PROM_DIR)
    .filter((f) => /\.ya?ml$/.test(f) && join(PROM_DIR, f) !== NEW_MONITOR)
    .flatMap((f) => docsOf(join(PROM_DIR, f)))
    .filter((o) => o.kind === 'PodMonitor');
  assert.ok(others.some((o) => o.metadata?.name === 'slo-fast'), 'slo-fast PodMonitor가 없어졌다');
  assert.ok(others.some((o) => o.metadata?.name === 'gateway-edge'), 'gateway-edge PodMonitor가 없어졌다');
  for (const o of others) {
    assert.ok(!o.spec?.podMetricsEndpoints?.some((e) => e.honorLabels), `${o.metadata?.name}: honorLabels를 켰다`);
    assert.ok(!selectsCollector(o.spec?.selector), `${o.metadata?.name}: 수집기 파드를 함께 고른다`);
  }

  // ④ 경보 규칙 검사와 V-T51 ⑧(slo-fast 긁기 설정)은 그대로 통과한다
  const alert = spawnSync(process.execPath, [join(REPO, 'tools', 'ci', 'alert-check.mjs')], { encoding: 'utf8', cwd: REPO });
  assert.equal(alert.status, 0, `alert-check: ${alert.stdout}${alert.stderr}`);
  const slo = spawnSync(
    process.execPath,
    ['--test', '--test-name-pattern=V-T51 ⑧', join(REPO, 'deploy', 'platform', 'observability', 'test', 'slo-rules.test.mjs')],
    { encoding: 'utf8', cwd: REPO },
  );
  assert.equal(slo.status, 0, `V-T51 ⑧: ${slo.stdout}${slo.stderr}`);
});
