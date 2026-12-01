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

function application(rel, { chart, version, values }) {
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
  assert.equal(sources[0].repoURL, 'https://grafana.github.io/helm-charts', `${rel}: 차트 저장소`);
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

test('OPS-080 T3 Tempo Application은 차트 판을 고정하고 Kafka 큐·S3·보존 336시간을 싣는다', () => {
  application('deploy/platform/observability/tempo/application.yaml', {
    chart: 'tempo-distributed',
    version: '1.61.3',
    values: 'deploy/platform/observability/tempo/values.yaml',
  });
  const values = yaml('deploy/platform/observability/tempo/values.yaml');
  const config = yaml('deploy/platform/observability/tempo/config.yaml');
  assert.equal(values.kafka.topic, config.ingest.kafka.topic);
  assert.equal(values.traces.kafka.topic, '${PEAKET_OBS_KAFKA_TOPIC}');
  assert.equal(values.traces.otlp.grpc.enabled, true);
  assert.equal(values.traces.otlp.http.enabled, true);
  assert.equal(values.storage.trace.backend, config.storage.trace.backend);
  assert.equal(values.storage.trace.s3.bucket, config.storage.trace.s3.bucket);
  assert.equal(values.storage.trace.s3.region, config.storage.trace.s3.region);
  assert.equal(values.tempo.structuredConfig.backend_worker.compaction.block_retention, config.backend_worker.compaction.block_retention);
  assert.equal(values.tempo.structuredConfig.stream_over_http_enabled, config.stream_over_http_enabled);
  assert.deepEqual(values.tempo.structuredConfig.metrics_generator.storage.remote_write, config.metrics_generator.storage.remote_write);
  assert.deepEqual(values.overrides.defaults.metrics_generator.processors, config.overrides.defaults.metrics_generator.processors);
  assert.equal(values.compactor.replicas, 1);
  assert.equal(values.global.priorityClassName, 'peaket-addon');
  assert.ok(values.global.extraArgs.includes('-config.expand-env=true'), 'Kafka 주소 환경 변수 펼치기');
  for (const part of ['distributor', 'ingester', 'querier', 'queryFrontend', 'compactor', 'metricsGenerator']) {
    assert.deepEqual(values[part].nodeSelector, { 'peaket.io/pool': 'observability' }, `${part}: 관측 풀`);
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
