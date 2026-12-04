// F-01-9 배포 직전 준비(T3, OPS-080) 정적 시험.
// Loki·Tempo·Grafana 운영 무대 Helm 값·Argo Application이 정본(설정 원천·보존·데이터 소스 연결)과 같은지 본다.
// 클러스터·Docker·AWS·helm 다운로드 없이 파일만 읽는다.
// 실행(저장소 루트): node --test tools/ci/f01-9-t3.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => readFileSync(join(REPO, ...rel.split('/')), 'utf8');
const exists = (rel) => existsSync(join(REPO, ...rel.split('/')));
const yaml = (rel) => parseYaml(read(rel));

const OLD_REPO = 'https://grafana.github.io/helm-charts';
const COMMUNITY_REPO = 'https://grafana-community.github.io/helm-charts';

function application(rel, { chart, version, values, repoURL = OLD_REPO }) {
  assert.ok(exists(rel), `Application이 없다: ${rel}`);
  const app = yaml(rel);
  assert.equal(app.apiVersion, 'argoproj.io/v1alpha1', `${rel}: apiVersion`);
  assert.equal(app.kind, 'Application', `${rel}: kind`);
  assert.equal(app.metadata?.namespace, 'argocd', `${rel}: namespace`);
  assert.equal(app.spec?.project, 'peaket-platform', `${rel}: project`);
  assert.equal(app.spec?.destination?.server, 'https://kubernetes.default.svc', `${rel}: destination`);
  assert.equal(app.spec?.destination?.namespace, 'observability', `${rel}: observability namespace`);
  assert.deepEqual(app.spec?.syncPolicy?.automated, { prune: true, selfHeal: true }, `${rel}: 자동 동기화`);
  assert.ok((app.spec?.syncPolicy?.syncOptions ?? []).includes('CreateNamespace=true'), `${rel}: CreateNamespace`);
  const sources = app.spec?.sources ?? [];
  assert.equal(sources.length, 2, `${rel}: source 둘(차트+값)`);
  assert.equal(sources[0].repoURL, repoURL, `${rel}: 차트 저장소`);
  assert.equal(sources[0].chart, chart, `${rel}: 차트 이름`);
  assert.equal(sources[0].targetRevision, version, `${rel}: 차트 판 고정`);
  assert.ok(sources[0].helm?.valueFiles?.includes(`$values/${values}`), `${rel}: 값 파일`);
  assert.equal(sources[1].repoURL, 'https://github.com/peaket/peaket', `${rel}: 값 저장소`);
  assert.equal(sources[1].targetRevision, 'develop', `${rel}: 값 저장소 판`);
  assert.equal(sources[1].ref, 'values', `${rel}: values ref`);
}

test('OPS-080 T3 Loki Application은 차트 판을 고정하고 관측 네임스페이스에 둔다', () => {
  application('deploy/platform/observability/loki/application.yaml', {
    chart: 'loki',
    version: '7.6.0',
    values: 'deploy/platform/observability/loki/values.yaml',
  });
  const values = yaml('deploy/platform/observability/loki/values.yaml');
  assert.equal(values.deploymentMode, 'SimpleScalable', '읽기·쓰기·백엔드 3역할 모드');
  assert.equal(values.write.replicas, 3);
  assert.equal(values.read.replicas, 2);
  assert.equal(values.backend.replicas, 3);
  assert.equal(values.global.priorityClassName, 'peaket-addon');
  for (const part of ['write', 'read', 'backend', 'gateway']) {
    assert.deepEqual(values[part].nodeSelector, { 'peaket.io/pool': 'observability' }, `${part}: 관측 풀`);
    assert.ok(values[part].tolerations.some((t) => t.key === 'peaket.io/pool' && t.value === 'observability' && t.effect === 'NoSchedule'), `${part}: toleration`);
  }
});

test('OPS-080 T3 Loki 값의 복제·버킷·보존·라벨·한도는 config.yaml 정본과 같다', () => {
  const values = yaml('deploy/platform/observability/loki/values.yaml');
  const config = yaml('deploy/platform/observability/loki/config.yaml');
  assert.equal(values.loki.commonConfig.replication_factor, config.common.replication_factor);
  assert.equal(values.loki.commonConfig.ring.zone_awareness_enabled, config.common.ring.zone_awareness_enabled);
  assert.equal(values.loki.storage.bucketNames.chunks, config.common.storage.s3.bucketnames);
  assert.deepEqual(values.loki.storage.bucketNames, { chunks: config.common.storage.s3.bucketnames, ruler: config.common.storage.s3.bucketnames });
  assert.equal(values.loki.limits_config.retention_period, config.limits_config.retention_period);
  assert.equal(values.loki.limits_config.ingestion_rate_mb, config.limits_config.ingestion_rate_mb);
  assert.equal(values.loki.limits_config.ingestion_burst_size_mb, config.limits_config.ingestion_burst_size_mb);
  assert.equal(values.loki.limits_config.per_stream_rate_limit, config.limits_config.per_stream_rate_limit);
  assert.equal(values.loki.limits_config.per_stream_rate_limit_burst, config.limits_config.per_stream_rate_limit_burst);
  assert.deepEqual(values.loki.limits_config.otlp_config, config.limits_config.otlp_config);
  assert.deepEqual(values.loki.schemaConfig, config.schema_config);
  assert.equal(values.loki.compactor.retention_enabled, config.compactor.retention_enabled);
  assert.equal(values.loki.compactor.delete_request_store, config.compactor.delete_request_store);
  assert.equal(values.loki.analytics.reporting_enabled, config.analytics.reporting_enabled);
});

// Tempo는 grafana/helm-charts의 deprecated tempo-distributed 1.61.3에서 grafana-community/helm-charts의 4.4.0으로 옮긴다
// (docs/review/plans/F-01-9-tempo.md 감독 결정 D-1). 새 차트 키 자리는 tempo-distributed-4.4.0 태그의 values.yaml을 읽어 맞췄다.
const TEMPO_APP = 'deploy/platform/observability/tempo/application.yaml';
const TEMPO_VALUES = 'deploy/platform/observability/tempo/values.yaml';
const TEMPO_CONFIG = 'deploy/platform/observability/tempo/config.yaml';
const pick = (obj, path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
// 차트가 그린 설정 위에 tempo.structuredConfig가 덮인다. 그래서 실제 값은 structuredConfig 쪽이 있으면 그것, 없으면 차트 키다.
function effective(values, configPath, chartPath) {
  const structured = pick(values.tempo?.structuredConfig, configPath);
  return structured !== undefined ? structured : pick(values, chartPath);
}
const POOL = { 'peaket.io/pool': 'observability' };

test('OPS-080 T3 ⑥① Tempo Application은 grafana-community 저장소의 tempo-distributed 새 판을 고정한다', () => {
  application(TEMPO_APP, { chart: 'tempo-distributed', version: '4.4.0', values: TEMPO_VALUES, repoURL: COMMUNITY_REPO });
  const revision = yaml(TEMPO_APP).spec.sources[0].targetRevision;
  assert.match(revision, /^\d+\.\d+\.\d+$/, '범위·latest가 아닌 정확한 판');
  assert.doesNotMatch(revision, /^1\./, '옛 1.x 판(1.61.3)이 아니다');
});

test('OPS-080 T3 ⑥② 운영 Tempo 파일에 deprecated 저장소·옛 판이 남지 않는다', () => {
  for (const rel of [TEMPO_APP, TEMPO_VALUES]) {
    const text = read(rel);
    assert.ok(!text.includes('grafana.github.io/helm-charts'), `${rel}: 옛 저장소 주소가 남았다`);
    assert.ok(!text.includes('1.61.3'), `${rel}: 옛 차트 판 1.61.3이 남았다`);
    assert.doesNotMatch(text, /deprecated/i, `${rel}: deprecated 안내문이 남았다`);
  }
  // Loki·Grafana는 이 묶음 밖(D-3)이라 옛 저장소를 그대로 써도 된다.
  assert.equal(yaml('deploy/platform/observability/loki/application.yaml').spec.sources[0].repoURL, OLD_REPO);
  assert.equal(yaml('deploy/platform/observability/grafana/application.yaml').spec.sources[0].repoURL, OLD_REPO);
});

test('OPS-080 T3 ⑥③ Tempo 값은 새 차트 스키마 키로 정본 config.yaml과 같다', () => {
  const values = yaml(TEMPO_VALUES);
  const config = yaml(TEMPO_CONFIG);
  // 옛 차트 키: 새 차트에는 ingester·compactor가 없고, Kafka는 distributor 수신(traces.kafka)이 아니라 ingest.kafka로 잇는다.
  assert.equal(values.ingester, undefined, '옛 ingester 키가 남았다(새 차트는 live-store·block-builder)');
  assert.equal(values.compactor, undefined, '옛 compactor 키가 남았다(새 차트는 backend-scheduler·backend-worker)');
  assert.equal(values.kafka, undefined, '옛 최상위 kafka 키가 남았다');
  assert.ok(!values.traces?.kafka || Object.keys(values.traces.kafka).length === 0, '옛 distributor Kafka 수신(traces.kafka) 우회가 남았다');
  assert.equal(values.tempo?.structuredConfig?.ingester, undefined, 'structuredConfig에 옛 ingester가 남았다');

  // 쓰기 큐: 관측 전용 Kafka(정본 ingest.kafka). 주소는 환경 변수로 받아 -config.expand-env=true로 펼친다.
  assert.equal(effective(values, 'ingest.kafka.address', 'ingest.kafka.address'), config.ingest.kafka.address);
  assert.equal(effective(values, 'ingest.kafka.topic', 'ingest.kafka.topic'), config.ingest.kafka.topic);
  assert.ok(values.global.extraArgs.includes('-config.expand-env=true'), 'Kafka 주소 환경 변수 펼치기');
  const envNames = [...config.ingest.kafka.address.matchAll(/\$\{([A-Z0-9_]+)\}/g)].map((m) => m[1]);
  assert.ok(envNames.length > 0, '정본 Kafka 주소는 환경 변수로 받는다');
  // Kafka를 읽고 쓰는 부품(distributor 쓰기, block-builder·live-store·metrics-generator 소비)마다 그 변수가 있어야 한다.
  for (const part of ['distributor', 'blockBuilder', 'liveStore', 'metricsGenerator']) {
    const env = [...(values.global.extraEnv ?? []), ...(values[part]?.extraEnv ?? [])];
    for (const name of envNames) {
      const entry = env.find((e) => e.name === name);
      assert.ok(entry && (entry.value || entry.valueFrom), `${part}: 환경 변수 ${name}이 없다`);
    }
  }
  for (const part of ['liveStore', 'blockBuilder', 'backendScheduler', 'backendWorker']) {
    assert.notEqual(values[part]?.enabled, false, `${part}: 꺼져 있으면 안 된다`);
  }

  // 수신·저장소·보존·지표 생성기
  assert.equal(values.traces.otlp.grpc.enabled, true);
  assert.equal(values.traces.otlp.http.enabled, true);
  assert.equal(effective(values, 'storage.trace.backend', 'storage.trace.backend'), config.storage.trace.backend);
  assert.equal(effective(values, 'storage.trace.s3.bucket', 'storage.trace.s3.bucket'), config.storage.trace.s3.bucket);
  assert.equal(effective(values, 'storage.trace.s3.region', 'storage.trace.s3.region'), config.storage.trace.s3.region);
  // 보존은 backend-scheduler 기본값(차트 48h)이 아니라 정본 336h여야 한다. worker는 scheduler 값을 물려받고 덮어쓸 수 있다.
  const retention = config.backend_worker.compaction.block_retention;
  const schedulerRetention = effective(values, 'backend_scheduler.provider.compaction.compaction.block_retention', 'backendScheduler.config.provider.compaction.compaction.block_retention');
  assert.equal(schedulerRetention, retention, 'backend-scheduler 보존');
  const workerRetention = pick(values.tempo?.structuredConfig, 'backend_worker.compaction.block_retention')
    ?? pick(values, 'backendWorker.config.compaction.block_retention') ?? schedulerRetention;
  assert.equal(workerRetention, retention, 'backend-worker 보존');
  assert.equal(effective(values, 'stream_over_http_enabled', 'streamOverHTTPEnabled'), config.stream_over_http_enabled);
  assert.equal(effective(values, 'usage_report.reporting_enabled', 'reportingEnabled'), config.usage_report.reporting_enabled);
  assert.equal(values.metricsGenerator.enabled, true);
  assert.equal(effective(values, 'metrics_generator.storage.path', 'metricsGenerator.config.storage.path'), config.metrics_generator.storage.path);
  assert.deepEqual(effective(values, 'metrics_generator.storage.remote_write', 'metricsGenerator.config.storage.remote_write'), config.metrics_generator.storage.remote_write);
  assert.deepEqual(effective(values, 'overrides.defaults.metrics_generator.processors', 'overrides.defaults.metrics_generator.processors'), config.overrides.defaults.metrics_generator.processors);

  // 배치: 애드온 우선순위, 관측 풀
  assert.equal(values.global.priorityClassName, 'peaket-addon');
  for (const part of ['distributor', 'liveStore', 'blockBuilder', 'querier', 'queryFrontend', 'backendScheduler', 'backendWorker', 'metricsGenerator']) {
    assert.deepEqual(values[part]?.nodeSelector, POOL, `${part}: 관측 풀`);
    assert.ok((values[part]?.tolerations ?? []).some((t) => t.key === 'peaket.io/pool' && t.value === 'observability' && t.effect === 'NoSchedule'), `${part}: toleration`);
  }
});

test('OPS-080 T3 Grafana Application과 값은 데이터 소스 연결(Loki↔Tempo)을 정본 YAML과 같게 싣는다', () => {
  application('deploy/platform/observability/grafana/application.yaml', {
    chart: 'grafana',
    version: '10.5.15',
    values: 'deploy/platform/observability/grafana/values.yaml',
  });
  const values = yaml('deploy/platform/observability/grafana/values.yaml');
  const canonical = yaml('deploy/platform/observability/grafana/provisioning/datasources-platform.yaml');
  assert.equal(values.replicas, 2);
  assert.equal(values.priorityClassName, 'peaket-addon');
  assert.deepEqual(values.nodeSelector, { 'peaket.io/pool': 'observability' });
  assert.equal(values.admin.existingSecret, 'peaket-grafana-admin');
  assert.equal(values.persistence.enabled, true);
  assert.equal(values['grafana.ini'].analytics.reporting_enabled, false);
  assert.equal(values['grafana.ini']['auth.anonymous'].enabled, false);
  const ds = values.datasources['datasources.yaml'].datasources;
  assert.deepEqual(ds, canonical.datasources, '데이터 소스는 datasources-platform.yaml과 같은 내용이어야 한다');
  const byUid = Object.fromEntries(ds.map((d) => [d.uid, d]));
  assert.equal(byUid.loki.jsonData.derivedFields[0].datasourceUid, 'tempo', 'Loki traceId → Tempo');
  assert.equal(byUid.tempo.jsonData.tracesToLogsV2.datasourceUid, 'loki', 'Tempo → Loki');
  assert.equal(byUid.tempo.jsonData.tracesToLogsV2.filterByTraceID, true);
  assert.equal(byUid['mimir-raw'].jsonData.exemplarTraceIdDestinations[0].datasourceUid, 'tempo', 'Prometheus exemplar → Tempo');
  assert.equal(byUid['mimir-raw'].orgId, byUid.tempo.orgId, '같은 조직');
});

test('OPS-080 T3 보존 값은 정본 문서 표와 맞고 값을 줄이는 변경을 찾을 수 있다', () => {
  const loki = yaml('deploy/platform/observability/loki/values.yaml');
  const tempo = yaml('deploy/platform/observability/tempo/values.yaml');
  const obs = read('docs/observability.md');
  assert.match(obs, /정형 로그[\s\S]{0,400}?30일/, '정본 §9 정형 로그 30일');
  assert.match(obs, /분산 트레이스[\s\S]{0,400}?14일|분산 트레이스[\s\S]{0,400}?336시간/, '정본 §9 분산 트레이스 14일/336시간');
  assert.equal(loki.loki.limits_config.retention_period, '30d');
  assert.equal(tempo.tempo.structuredConfig.backend_worker.compaction.block_retention, '336h');
});
