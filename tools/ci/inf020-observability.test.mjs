// INF-020 관측 배포 자리·대조 시험(INF020-OBS ①~⑩, docs/BUILD_ORDER.md INF-020 ④⑤⑦⑧⑨⑫⑬⑭).
// 정본: docs/observability.md §1·§4·§5·§7·§8·§9·§10, docs/devops.md §5.2·§9.4·§10.4, docs/infra.md §4·§9,
// docs/architecture.md §5, docs/security/asvs/delivery.md 16.1.1·16.2.2·16.2.3·16.2.4, docs/security/auth-controls.md AC-T7 ④,
// ADR-0076·0077·0078·0120·0125·0356, deploy/projects/appprojects.yaml.
// 클러스터·AWS·Helm·Docker 없이 저장소 파일만 읽는다. 실제 동기화·런타임 확인은 T4 미실행이다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, parseAllDocuments } from 'yaml';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const OBS = 'deploy/platform/observability';
const read = (rel) => {
  const f = join(ROOT, rel);
  assert.ok(existsSync(f), `파일이 없다: ${rel}`);
  return readFileSync(f, 'utf8');
};
const norm = (s) => s.replace(/\r\n/g, '\n').trimEnd();
const yaml = (rel) => parse(read(rel));
const yamlDocs = (rel) =>
  parseAllDocuments(read(rel))
    .map((d) => {
      assert.equal(d.errors.length, 0, `${rel}: YAML 오류 ${d.errors[0]?.message}`);
      return d.toJS();
    })
    .filter(Boolean);
const docsOf = (rel, kind, name) => {
  const d = yamlDocs(rel).find((o) => o.kind === kind && o.metadata?.name === name);
  assert.ok(d, `${rel}: ${kind}/${name}이 없다`);
  return d;
};
const findOne = (rel, kind, name) => docsOf(rel, kind, name);
const appSpec = (rel) => {
  const a = yaml(rel);
  assert.equal(a.apiVersion, 'argoproj.io/v1alpha1', `${rel}: apiVersion`);
  assert.equal(a.kind, 'Application', `${rel}: kind`);
  assert.equal(a.metadata?.namespace, 'argocd', `${rel}: namespace`);
  const src = a.spec?.sources?.[0] ?? a.spec?.source;
  assert.ok(src, `${rel}: source`);
  return { a, src };
};
const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const merge = (a, b) => {
  if (!isMap(a) || !isMap(b)) return b === undefined ? a : b;
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = k in a ? merge(a[k], v) : v;
  return out;
};
const principal = (ns, name) => `cluster.local/ns/${ns}/sa/${name}`;
/** 파드 수준 보안 맥락: hostNetwork 금지·비루트 사용자·RuntimeDefault seccomp(Trivy KSV-0009·KSV-0118). */
const assertPodSecurity = (podSpec, label, uid) => {
  assert.notEqual(podSpec?.hostNetwork, true, `${label}: hostNetwork를 쓰지 않는다`);
  const sc = podSpec?.securityContext;
  assert.equal(sc?.runAsNonRoot, true, `${label}: runAsNonRoot`);
  assert.equal(sc?.runAsUser, uid, `${label}: runAsUser`);
  assert.equal(sc?.runAsGroup, uid, `${label}: runAsGroup`);
  assert.equal(sc?.seccompProfile?.type, 'RuntimeDefault', `${label}: seccompProfile`);
};

test('INF020-OBS ① 관측 Application은 peaket-observability, 수집기·exporter는 peaket-platform/otel이고 AppProject whitelist가 이를 허용한다', () => {
  const obsApps = [
    `${OBS}/loki/application.yaml`,
    `${OBS}/tempo/application.yaml`,
    `${OBS}/mimir/application.yaml`,
    `${OBS}/grafana/application.yaml`,
    `${OBS}/alertmanager/application.yaml`,
    `${OBS}/access-log/application.yaml`,
    `${OBS}/pyroscope/application.yaml`,
    `${OBS}/prometheus/application.yaml`,
    `${OBS}/rules-application.yaml`,
    `${OBS}/alerts-application.yaml`,
    `${OBS}/mimir/rules-sync-application.yaml`,
  ];
  for (const rel of obsApps) {
    const { a } = appSpec(rel);
    assert.equal(a.spec.project, 'peaket-observability', `${rel}: project`);
    assert.equal(a.spec.destination?.namespace, 'observability', `${rel}: namespace`);
  }
  const otelApps = [
    `${OBS}/collector/application.yaml`,
    `${OBS}/exporters/application.yaml`,
    `${OBS}/exporters/kube-state-metrics/application.yaml`,
    `${OBS}/exporters/node-exporter/application.yaml`,
  ];
  for (const rel of otelApps) {
    const { a } = appSpec(rel);
    assert.equal(a.spec.project, 'peaket-platform', `${rel}: project`);
    assert.equal(a.spec.destination?.namespace, 'otel', `${rel}: namespace`);
  }
  const projects = yamlDocs('deploy/projects/appprojects.yaml').filter((o) => o.kind === 'AppProject');
  const obs = projects.find((p) => p.metadata?.name === 'peaket-observability');
  assert.ok(obs, 'peaket-observability AppProject');
  assert.deepEqual(obs.spec?.destinations?.map((d) => d.namespace).sort(), ['observability', 'platform']);
  const platform = projects.find((p) => p.metadata?.name === 'peaket-platform');
  assert.ok(platform, 'peaket-platform AppProject');
  const kinds = (platform.spec?.clusterResourceWhitelist ?? []).map((w) => `${w.group}/${w.kind}`);
  assert.ok(kinds.includes('policies.kyverno.io/ImageValidatingPolicy'), `peaket-platform whitelist: ${kinds.join(', ')}`);
});

test('INF020-OBS ② 수집기 셋 배포·RBAC·Egress NetworkPolicy·설정 ConfigMap·:8888 PodMonitor가 원천과 맞다', () => {
  const agent = read(`${OBS}/collector/agent.yaml`);
  const access = read(`${OBS}/collector/access-log.yaml`);
  const gateway = read(`${OBS}/collector/gateway.yaml`);
  const tail = read(`${OBS}/collector/generated/tail-sampling.yaml`);
  const pii = read(`${OBS}/collector/generated/pii-masking.yaml`);
  const cluster = read(`${OBS}/collector/cluster.yaml`);
  assert.match(agent, /service:\s*otel-gateway-headless\.otel/);
  assert.match(agent, /endpoint:\s*otel-gateway\.otel\.svc:4317/);
  assert.match(agent, /\/var\/log\/pods\/otel_otel-\*/);
  assert.match(access, /\/var\/log\/pods\/otel_otel-\*/);
  assert.match(cluster, /lease_namespace:\s*otel/);

  const k8s = `${OBS}/collector/k8s/collector.yaml`;
  const cms = yamlDocs(k8s).filter((o) => o.kind === 'ConfigMap');
  const cm = (name) => cms.find((o) => o.metadata?.name === name)?.data;
  assert.deepEqual(Object.keys(cm('otel-agent') ?? {}).sort(), ['access-log.yaml', 'agent.yaml']);
  assert.equal(norm(cm('otel-agent')['agent.yaml']), norm(agent));
  assert.equal(norm(cm('otel-agent')['access-log.yaml']), norm(access));
  assert.deepEqual(Object.keys(cm('otel-gateway') ?? {}).sort(), ['gateway.yaml', 'pii-masking.yaml', 'tail-sampling.yaml']);
  assert.equal(norm(cm('otel-gateway')['gateway.yaml']), norm(gateway));
  assert.equal(norm(cm('otel-gateway')['tail-sampling.yaml']), norm(tail));
  assert.equal(norm(cm('otel-gateway')['pii-masking.yaml']), norm(pii));
  assert.deepEqual(Object.keys(cm('otel-cluster') ?? {}), ['cluster.yaml']);
  assert.equal(norm(cm('otel-cluster')['cluster.yaml']), norm(cluster));

  const image = /otel\/opentelemetry-collector-contrib:[0-9.]+@sha256:[0-9a-f]{64}/.exec(read(`${OBS}/collector/README.md`))?.[0];
  assert.ok(image, 'README의 고정 이미지');
  const ds = docsOf(k8s, 'DaemonSet', 'otel-agent');
  assert.equal(ds.metadata?.namespace, 'otel');
  assertPodSecurity(ds.spec.template.spec, 'otel-agent', 10001);
  const agentC = ds.spec.template.spec.containers[0];
  assert.ok(agentC.image.includes(image), 'agent 이미지');
  assert.deepEqual(agentC.args, ['--config=/etc/otelcol/agent.yaml', '--config=/etc/otelcol/access-log.yaml']);
  assert.ok(ds.spec.template.spec.volumes.some((v) => v.hostPath?.path === '/var/log/pods'));
  assert.ok(ds.spec.template.spec.volumes.some((v) => v.hostPath?.path === '/var/lib/otelcol'));
  assert.ok(agentC.env.some((e) => e.name === 'K8S_NODE_NAME' && e.valueFrom?.fieldRef?.fieldPath === 'spec.nodeName'));
  assert.ok(agentC.env.some((e) => e.name === 'PEAKET_CLUSTER'), 'PEAKET_CLUSTER 환경 값 자리');
  assert.equal(ds.metadata?.labels?.['app.kubernetes.io/name'], 'otel-collector');

  for (const [name, replicas, args] of [
    ['otel-gateway', 3, ['--config=/etc/otelcol/gateway.yaml', '--config=/etc/otelcol/tail-sampling.yaml', '--config=/etc/otelcol/pii-masking.yaml']],
    ['otel-cluster', 2, ['--config=/etc/otelcol/cluster.yaml']],
  ]) {
    const dep = docsOf(k8s, 'Deployment', name);
    assert.equal(dep.metadata?.namespace, 'otel');
    assertPodSecurity(dep.spec.template.spec, name, 10001);
    assert.equal(dep.spec?.replicas, replicas, `${name}: replicas`);
    assert.equal(dep.spec.template.metadata?.labels?.['app.kubernetes.io/name'], 'otel-collector');
    assert.equal(dep.spec.template.metadata?.labels?.['peaket.io/collector'], name.replace('otel-', ''));
    const c = dep.spec.template.spec.containers[0];
    assert.ok(c.image.includes(image), `${name}: 이미지`);
    assert.deepEqual(c.args, args, `${name}: args`);
    assert.ok(c.env.some((e) => e.name === 'PEAKET_CLUSTER'), `${name}: PEAKET_CLUSTER 자리`);
    if (name === 'otel-gateway') {
      assert.deepEqual(dep.spec.template.spec.nodeSelector, { 'peaket.io/pool': 'observability' });
      assert.equal(dep.spec.template.spec.priorityClassName, 'peaket-addon');
    }
  }

  for (const sa of ['otel-agent', 'otel-gateway', 'otel-cluster']) docsOf(k8s, 'ServiceAccount', sa);
  const crA = docsOf(k8s, 'ClusterRole', 'otel-agent');
  assert.ok(JSON.stringify(crA.rules).includes('pods') && JSON.stringify(crA.rules).includes('namespaces'));
  const crC = docsOf(k8s, 'ClusterRole', 'otel-cluster');
  assert.ok(JSON.stringify(crC.rules).includes('events'));
  const roleC = docsOf(k8s, 'Role', 'otel-cluster');
  assert.equal(roleC.metadata?.namespace, 'otel');
  assert.ok(JSON.stringify(roleC.rules).includes('leases'));
  docsOf(k8s, 'ClusterRoleBinding', 'otel-agent');
  docsOf(k8s, 'ClusterRoleBinding', 'otel-cluster');
  docsOf(k8s, 'RoleBinding', 'otel-cluster');

  const svc = docsOf(k8s, 'Service', 'otel-gateway');
  assert.deepEqual(svc.spec.ports.map((p) => p.port).sort((a, b) => a - b), [4317, 4318, 8888]);
  const head = docsOf(k8s, 'Service', 'otel-gateway-headless');
  assert.equal(head.spec.clusterIP, 'None');
  assert.equal(head.spec.ports[0].port, 4317);

  const np = docsOf(`${OBS}/collector/k8s/networkpolicy.yaml`, 'NetworkPolicy', 'otel-collectors');
  assert.equal(np.metadata?.namespace, 'otel');
  assert.deepEqual(np.spec.policyTypes, ['Egress']);
  assert.equal(np.spec.ingress, undefined, '수집기 NetworkPolicy는 들어옴 규칙을 만들지 않는다(MS-20)');
  assert.ok(Array.isArray(np.spec.egress) && np.spec.egress.length > 0);
  assert.ok(JSON.stringify(np.spec.egress).includes('3100'));
  assert.ok(JSON.stringify(np.spec.egress).includes('9098'));

  const app = appSpec(`${OBS}/collector/application.yaml`).a;
  assert.equal(app.spec.source.path, `${OBS}/collector/k8s`);
  assert.equal(app.spec.destination.namespace, 'otel');

  const pm = yaml(`${OBS}/prometheus/scrape-otel-collectors.yaml`);
  assert.equal(pm.kind, 'PodMonitor');
  assert.equal(pm.metadata?.namespace, 'observability');
  assert.deepEqual(pm.spec.namespaceSelector, { matchNames: ['otel'] });
  assert.equal(pm.spec.selector?.matchLabels?.['app.kubernetes.io/name'], 'otel-collector');
  assert.equal(pm.spec.podMetricsEndpoints.length, 1);
  const ep = pm.spec.podMetricsEndpoints[0];
  assert.deepEqual([ep.port, ep.path, ep.interval], ['metrics', '/metrics', '15s']);
});

test('INF020-OBS ③ 수집기 이미지 서명 정책과 Tempo 전용 MSK IAM 계획이 자리 표시자만 쓴다', () => {
  const pol = yamlDocs(`${OBS}/collector/k8s/collector-image-policy.yaml`).find((o) => o.kind === 'ImageValidatingPolicy');
  assert.ok(pol, 'ImageValidatingPolicy');
  assert.equal(pol.apiVersion, 'policies.kyverno.io/v1');
  assert.equal(pol.metadata?.namespace, undefined, 'ImageValidatingPolicy는 클러스터 범위');
  const spec = pol.spec ?? {};
  assert.deepEqual(spec.validationActions, ['Deny']);
  assert.equal(spec.failurePolicy, 'Fail');
  assert.equal(spec.validationConfigurations?.required, true);
  assert.equal(spec.validationConfigurations?.verifyDigest, true);
  const matchText = JSON.stringify(pol);
  assert.ok(matchText.includes('otel'), 'otel 네임스페이스만 검증');
  assert.ok(matchText.includes('opentelemetry-collector-contrib'), '수집기 이미지 참조');
  const id = spec.attestors?.[0]?.cosign?.keyless?.identities?.[0];
  assert.equal(id?.issuer, 'https://token.actions.githubusercontent.com');
  assert.ok(String(id?.subject).includes('opentelemetry'), '공급자 서명 신원');
  assert.ok(JSON.stringify(spec.validations ?? '').includes('verifyImageSignatures'));

  const plan = yaml(`${OBS}/tempo/msk-iam.yaml`);
  assert.equal(plan.roleName, 'peaket-msk-tempo');
  assert.equal(plan.roleArn, 'arn:aws:iam::<ACCOUNT_ID>:role/peaket-msk-tempo');
  assert.equal(plan.sessionName, 'tempo-{env}');
  assert.equal(plan.cluster, 'observability');
  assert.equal(plan.topic, 'tempo-ingest');
  assert.match(String(plan.credentialsFile), /^\/var\/run\//);
  const tv = yaml(`${OBS}/tempo/values.yaml`);
  const env = tv.defaults?.extraEnv ?? [];
  const role = env.find((e) => e.name === 'PEAKET_OBS_KAFKA_MSK_ROLE_ARN');
  assert.equal(role?.value, plan.roleArn);
  assert.equal(env.find((e) => e.name === 'AWS_REGION')?.value, 'ap-northeast-2');
  for (const rel of [`${OBS}/tempo/msk-iam.yaml`, `${OBS}/tempo/values.yaml`]) {
    assert.doesNotMatch(read(rel), /\b\d{12}\b/, `${rel}: 12자리 계정 ID`);
  }
});

test('INF020-OBS ④ delivery 16.1.1 로그 목록·보존과 16.2.3 목록 밖 내보내기 금지가 정본과 같다', () => {
  const obs = read('docs/observability.md').split(/\r?\n/);
  const row = (prefix) => {
    const l = obs.find((x) => x.startsWith(`| ${prefix} |`) || x.startsWith(`| ${prefix}(`));
    assert.ok(l, `docs/observability.md §9 '${prefix}' 행`);
    return l;
  };
  assert.match(row('정형 로그'), /30일/);
  assert.match(row('분산 트레이스'), /14일/);
  assert.match(row('런타임 프로파일'), /7일/);
  assert.match(row('쿠버네티스 이벤트'), /30일/);
  assert.match(row('진단 증거'), /14일/);
  assert.match(read('docs/devops.md'), /### 10\.4 감사 기록/);

  const loki = yaml(`${OBS}/loki/values.yaml`);
  assert.equal(loki.loki.limits_config.retention_period, '30d');
  const tempo = yaml(`${OBS}/tempo/values.yaml`);
  assert.equal(tempo.tempo.structuredConfig.backend_worker.compaction.block_retention, '336h');
  const pyro = yaml(`${OBS}/pyroscope/values.yaml`);
  const sc = pyro.pyroscope?.structuredConfig ?? {};
  assert.equal(sc.limits?.retention_period, '168h');
  assert.equal(sc.limits?.max_query_lookback, '168h');
  const lifecycle = read('infra/modules/evidence-bucket/lifecycle.json');
  assert.match(lifecycle, /14/);
  assert.match(lifecycle, /30/);

  // 16.2.3: 수집기 셋의 내보내기 허용 목록(목록 밖 exporter 금지)
  const agentCfg = merge(yaml(`${OBS}/collector/agent.yaml`), yaml(`${OBS}/collector/access-log.yaml`));
  const gatewayCfg = merge(merge(yaml(`${OBS}/collector/gateway.yaml`), yaml(`${OBS}/collector/generated/tail-sampling.yaml`)), yaml(`${OBS}/collector/generated/pii-masking.yaml`));
  const clusterCfg = yaml(`${OBS}/collector/cluster.yaml`);
  assert.deepEqual(Object.keys(agentCfg.exporters).sort(), ['clickhouse/access-log', 'kafka/investigation', 'load_balancing', 'otlp_grpc/gateway']);
  assert.deepEqual(Object.keys(gatewayCfg.exporters).sort(), ['kafka/tempo', 'otlp_http/loki']);
  assert.deepEqual(Object.keys(clusterCfg.exporters).sort(), ['otlp_http/loki']);
  const allowedHosts = new Set(['otel-gateway', 'otel-gateway-headless', 'loki-gateway', 'obs-kafka-bootstrap', 'telemetry-kafka-bootstrap', 'clickhouse-access-log']);
  const walkStrings = (v, out = []) => {
    if (typeof v === 'string') out.push(v);
    else if (Array.isArray(v)) for (const x of v) walkStrings(x, out);
    else if (isMap(v)) for (const x of Object.values(v)) walkStrings(x, out);
    return out;
  };
  for (const [name, cfg] of [['agent', agentCfg], ['gateway', gatewayCfg], ['cluster', clusterCfg]]) {
    const ex = JSON.stringify(cfg.exporters);
    assert.doesNotMatch(ex, /(^|[^a-z])(debug|zpages|pprof)([^a-z]|$)/i, `${name}: 디버그 내보내기·확장`);
    for (const s of walkStrings(cfg.exporters)) {
      if (s.startsWith('http://') || s.startsWith('https://') || s.startsWith('tcp://')) {
        const u = new URL(s);
        if (!u.hostname.endsWith('.svc')) continue;
        const host = u.hostname.split('.')[0];
        assert.ok(allowedHosts.has(host), `${name}: 허용 목록 밖 호스트 ${s}`);
        assert.match(u.hostname, /^(clickhouse-access-log\.data|[\w-]+\.(observability|otel))\.svc$/, `${name}: 내부 네임스페이스 밖 ${s}`);
      } else if (/^[a-z0-9-]+\.(observability|otel)\.svc(?::\d+)?$/.test(s)) {
        assert.ok(allowedHosts.has(s.split('.')[0]), `${name}: 허용 목록 밖 브로커 ${s}`);
      }
    }
  }
  // 수집기 filelog 입력 경로는 목록 셋뿐이다
  const includes = [];
  const collectFilelog = (v) => {
    if (Array.isArray(v)) for (const x of v) collectFilelog(x);
    else if (isMap(v)) {
      if (Array.isArray(v.include)) includes.push(...v.include);
      for (const x of Object.values(v)) collectFilelog(x);
    }
  };
  collectFilelog(agentCfg.receivers);
  assert.deepEqual([...new Set(includes)].sort(), [
    '/var/log/pods/*/*/*.log',
    '/var/log/pods/core_identity-svc-*_*/identity-svc/*.log',
    '/var/log/pods/envoy-gateway-system_*_*/envoy/*.log',
  ]);
});

test('INF020-OBS ⑤ AC-T7 ④ HIBP 경로 틀·2차 마스킹·정규 로그 시험이 정적으로 이어져 있다', () => {
  const hibp = read('services/identity-svc/src/modules/admin/adapters/hibp-breach-list.ts');
  assert.match(hibp, /createExternalHttpClient\(\{ provider: 'hibp'/);
  assert.match(hibp, /path: '\/range\/\{prefix\}'/);
  assert.match(hibp, /'Add-Padding': 'true'/);
  assert.doesNotMatch(hibp.replace(/\/\/.*$/gm, ''), /traceparent/);
  const rt = read('services/identity-svc/test/outbound-trace.test.ts');
  assert.match(rt, /AC-T7③/);
  assert.match(rt, /url\.full/);
  assert.match(rt, /traceparent/);
  const gateway = merge(merge(yaml(`${OBS}/collector/gateway.yaml`), yaml(`${OBS}/collector/generated/tail-sampling.yaml`)), yaml(`${OBS}/collector/generated/pii-masking.yaml`));
  assert.ok(gateway.processors?.['transform/pii'], '게이트웨이 2차 마스킹 처리기');
  assert.ok(gateway.processors?.['transform/loki-labels'], '게이트웨이 Loki 라벨 처리기');
  const k8s = read(`${OBS}/collector/k8s/collector.yaml`);
  assert.match(k8s, /pii-masking\.yaml/, '게이트웨이 배포가 2차 마스킹 설정을 싣는다');
  const pii = yaml(`${OBS}/collector/generated/pii-masking.yaml`);
  assert.ok(JSON.stringify(pii).includes('transform/pii'));
});

test('INF020-OBS ⑥ 16.2.2 node_exporter 시계 오프셋·exporter 배포·ClickHouse·MSK 열린 모니터링·Mimir 측정 항목이 있다', () => {
  const ksm = yaml(`${OBS}/exporters/kube-state-metrics/application.yaml`);
  assert.equal(ksm.spec.project, 'peaket-platform');
  assert.equal(ksm.spec.destination.namespace, 'otel');
  assert.equal(ksm.spec.sources[0].chart, 'kube-state-metrics');
  assert.equal(ksm.spec.sources[0].targetRevision, '9.2.0');
  const ksmV = yaml(`${OBS}/exporters/kube-state-metrics/values.yaml`);
  assert.deepEqual(ksmV.nodeSelector, { 'peaket.io/pool': 'observability' });
  assert.equal(ksmV.prometheus?.monitor?.enabled, false);

  const ne = yaml(`${OBS}/exporters/node-exporter/application.yaml`);
  assert.equal(ne.spec.project, 'peaket-platform');
  assert.equal(ne.spec.destination.namespace, 'otel');
  assert.equal(ne.spec.sources[0].chart, 'prometheus-node-exporter');
  assert.equal(ne.spec.sources[0].targetRevision, '6.0.0');
  const neV = yaml(`${OBS}/exporters/node-exporter/values.yaml`);
  assert.ok((neV.extraArgs ?? []).includes('--collector.timex'), 'node_exporter timex 수집기');
  assert.ok((neV.extraArgs ?? []).includes('--collector.netstat'), 'node_exporter netstat 수집기');
  assert.equal(neV.prometheus?.monitor?.enabled, false);
  assert.match(read('docs/observability.md'), /node_timex_offset_seconds/);

  const sms = yamlDocs(`${OBS}/prometheus/scrape-exporters.yaml`).filter((o) => o.kind === 'ServiceMonitor');
  const sm = (name) => sms.find((o) => o.metadata?.name === name);
  for (const [name, port, selector] of [
    ['postgres-exporter', 'metrics', 'postgres-exporter'],
    ['yace', 'metrics', 'yace'],
    ['kube-state-metrics', 'http', 'kube-state-metrics'],
    ['node-exporter', 'metrics', 'prometheus-node-exporter'],
  ]) {
    const m = sm(name);
    assert.ok(m, `ServiceMonitor ${name}`);
    assert.equal(m.metadata?.namespace, 'observability');
    assert.deepEqual(m.spec.namespaceSelector, { matchNames: ['otel'] });
    assert.equal(m.spec.selector?.matchLabels?.['app.kubernetes.io/name'], selector);
    assert.equal(m.spec.endpoints.length, 1);
    assert.deepEqual([m.spec.endpoints[0].port, m.spec.endpoints[0].path, m.spec.endpoints[0].interval], [port, '/metrics', '15s']);
  }

  const pg = yaml(`${OBS}/exporters/postgres-exporter.yaml`);
  const yace = yaml(`${OBS}/exporters/yace.yaml`);
  const ex = `${OBS}/exporters/k8s/exporters.yaml`;
  const cm = docsOf(ex, 'ConfigMap', 'yace-config');
  assert.equal(norm(cm.data?.['config.yml']), norm(read(`${OBS}/exporters/yace.yaml`)));
  const pgDep = docsOf(ex, 'Deployment', 'postgres-exporter');
  assert.equal(pgDep.metadata?.namespace, 'otel');
  assertPodSecurity(pgDep.spec.template.spec, 'postgres-exporter', 65534);
  const pgC = pgDep.spec.template.spec.containers[0];
  assert.equal(pgC.image, pg.image);
  assert.deepEqual(pgC.args, pg.args);
  const dsn = pgC.env?.find((e) => e.name === 'DATA_SOURCE_NAME');
  assert.equal(dsn?.value, undefined, '접속 주소 값을 박지 않는다');
  assert.equal(dsn?.valueFrom?.secretKeyRef?.name, 'peaket-postgres-exporter');
  assert.ok(pgC.ports.some((p) => p.name === 'metrics' && p.containerPort === 9187));
  const pgSvc = docsOf(ex, 'Service', 'postgres-exporter');
  assert.ok(pgSvc.spec.ports.some((p) => p.name === 'metrics' && p.port === 9187));
  const yaceDep = docsOf(ex, 'Deployment', 'yace');
  assertPodSecurity(yaceDep.spec.template.spec, 'yace', 65534);
  const yaceC = yaceDep.spec.template.spec.containers[0];
  assert.match(yaceC.image, /yet-another-cloudwatch-exporter:v0\.68\.0$/);
  assert.ok(yaceC.args.includes('--config.file=/config/config.yml'));
  assert.ok(yaceC.env.some((e) => e.name === 'AWS_REGION' && e.value === 'us-east-1'));
  assert.ok(yaceDep.spec.template.spec.volumes.some((v) => v.configMap?.name === 'yace-config'));
  const yaceSvc = docsOf(ex, 'Service', 'yace');
  assert.ok(yaceSvc.spec.ports.some((p) => p.name === 'metrics' && p.port === 5000));
  assert.ok(yace.discovery.jobs.length === 2);
  const exApp = appSpec(`${OBS}/exporters/application.yaml`).a;
  assert.equal(exApp.spec.source.path, `${OBS}/exporters/k8s`);

  // T-30분 점검의 저장소·합성 점검 원천(ADR-0677 결정 1): 비밀번호·주소를 박지 않고, 점검 이름표가 ops-svc 질의와 같다
  for (const [name, port, volume] of [
    ['redis-exporter', 9121, { secret: { secretName: 'peaket-redis-exporter' } }],
    ['blackbox-exporter', 9115, { configMap: { name: 'blackbox-config' } }],
  ]) {
    const { spec } = docsOf(ex, 'Deployment', name).spec.template;
    assertPodSecurity(spec, name, 65534);
    assert.match(spec.containers[0].image, /@sha256:[0-9a-f]{64}$/, `${name} 이미지 고정`);
    assert.partialDeepStrictEqual(spec.volumes[0], volume);
    assert.deepEqual(docsOf(ex, 'Service', name).spec.ports.map((p) => p.port), [port]);
  }
  const jobs = yamlDocs(`${OBS}/prometheus/scrape-exporters.yaml`).filter((o) => o.kind === 'ScrapeConfig');
  const jobOf = (name) => jobs.find((o) => o.metadata?.name === name).spec;
  const pages = jobOf('onsale-pages');
  assert.deepEqual(pages.staticConfigs[0].labels, { probe_group: 'onsale' });
  assert.equal(pages.staticConfigs[0].targets.length, 3, '대기실·공연 상세·결제');
  assert.ok(parse(docsOf(ex, 'ConfigMap', 'blackbox-config').data['config.yml']).modules[pages.params.module[0]], '긁기가 부르는 확인 방법이 있다');
  assert.equal(jobOf('redis-targets').staticConfigs[0].targets.length, 3, 'ElastiCache 셋');
  for (const job of [pages, jobOf('redis-targets')]) assert.ok(job.staticConfigs[0].targets.every((t) => t.includes('<')), '주소는 자리 표시자');

  const ch = yaml(`${OBS}/exporters/clickhouse-prometheus.yaml`);
  assert.match(String(ch.prometheus?.endpoint), /:9363$/);
  assert.equal(ch.prometheus?.metrics, true);
  const chPm = yaml(`${OBS}/prometheus/scrape-clickhouse.yaml`);
  assert.equal(chPm.kind, 'PodMonitor');
  assert.deepEqual(chPm.spec.namespaceSelector, { matchNames: ['data'] });
  assert.equal(chPm.spec.selector?.matchLabels?.['app.kubernetes.io/name'], 'clickhouse');
  assert.deepEqual([chPm.spec.podMetricsEndpoints[0].port, chPm.spec.podMetricsEndpoints[0].path, chPm.spec.podMetricsEndpoints[0].interval], ['metrics', '/metrics', '15s']);

  const msk = yamlDocs(`${OBS}/prometheus/scrape-msk-open-monitoring.yaml`).find((o) => o.kind === 'ScrapeConfig');
  assert.ok(msk, 'MSK 열린 모니터링 ScrapeConfig');
  assert.equal(msk.metadata?.namespace, 'observability');
  assert.equal(msk.spec?.scheme, 'https');
  assert.equal(msk.spec?.scrapeInterval ?? msk.spec?.interval, '15s');
  const targets = (msk.spec?.staticConfigs ?? []).flatMap((c) => c.targets ?? []);
  assert.ok(targets.length > 0 && targets.every((t) => t.endsWith(':11001')));
  assert.ok(targets.some((t) => t.includes('<')), 'MSK 브로커 주소는 자리 표시자');
  assert.equal(msk.spec?.metricsPath, '/metrics');

  const meas = read(`${OBS}/mimir/measurements.yaml`);
  for (const needle of ['raw', 'agg5m', '활성 시계열', 'compactor', 'store-gateway', '28일', '운영 시간', 'ADR-0120']) {
    assert.ok(meas.includes(needle), `mimir/measurements.yaml에 ${needle}`);
  }
});

test('INF020-OBS ⑦ 16.2.4 Loki 라벨·온세일 주석·Grafana 데이터 소스/공급자가 맞고 SSO 비밀 값을 지어 넣지 않는다', () => {
  const loki = yaml(`${OBS}/loki/values.yaml`);
  const attrs = loki.loki.limits_config.otlp_config.resource_attributes.attributes_config.find((x) => x.action === 'index_label').attributes;
  assert.deepEqual([...attrs].sort(), ['cluster', 'env', 'namespace', 'service']);
  const labels = yaml(`${OBS}/collector/gateway.yaml`).processors['transform/loki-labels'].log_statements.flatMap((g) => g.statements);
  for (const s of [
    'set(resource.attributes["namespace"], resource.attributes["k8s.namespace.name"])',
    'set(resource.attributes["service"], resource.attributes["service.name"])',
    'set(resource.attributes["env"], resource.attributes["deployment.environment"])',
    'set(resource.attributes["cluster"], "${env:PEAKET_CLUSTER}")',
  ]) assert.ok(labels.includes(s), `loki-labels 문장: ${s}`);

  const prov = yaml(`${OBS}/grafana/provisioning/dashboards.yaml`).providers;
  const gv = yaml(`${OBS}/grafana/values.yaml`);
  const providers = gv.dashboardProviders?.['dashboardproviders.yaml']?.providers ?? [];
  const brief = (list) => list.map((p) => ({ name: p.name, orgId: p.orgId, folder: p.folder, folderUid: p.folderUid, path: p.options?.path })).sort((a, b) => a.name.localeCompare(b.name));
  assert.deepEqual(brief(providers), brief(prov));
  assert.ok(providers.some((p) => p.folderUid === 'onsale' && p.options?.path === '/var/lib/grafana/dashboards/onsale'));
  const mounts = gv.extraConfigmapMounts ?? [];
  for (const p of prov) {
    assert.ok(mounts.some((m) => m.mountPath === p.options.path && m.readOnly === true), `대시보드 마운트 ${p.options.path}`);
  }
  const ds = gv.datasources['datasources.yaml'].datasources.find((d) => d.uid === 'loki');
  assert.deepEqual([ds?.orgId, ds?.type, ds?.url], [1, 'loki', 'http://loki.observability.svc:3100']);
  const onsale = JSON.parse(read('deploy/local/dashboards/onsale/onsale.json'));
  assert.equal(onsale.annotations?.list?.length, 3);
  for (const a of onsale.annotations.list) assert.deepEqual([a.datasource?.uid, a.enable], ['loki', true]);
  assert.equal(onsale.annotations.list.filter((a) => /ops_event/.test(a.expr)).length, 1);

  // SSO 정본에 공급자 구체 값이 없어 값·비밀을 넣지 않는다(남은 설계 결정).
  const ini = gv['grafana.ini'];
  assert.equal(ini['auth.anonymous']?.enabled, false);
  assert.equal(ini.users?.allow_sign_up, false);
  assert.equal(ini['auth.generic_oauth'], undefined, '공급자 구체 값이 정본에 없어 넣지 않는다');
  assert.doesNotMatch(read(`${OBS}/grafana/values.yaml`), /client_secret/);
  const access = yaml(`${OBS}/grafana/access.yaml`);
  assert.deepEqual(access.roles.map((r) => r.group).sort(), ['peaket-grafana-admins', 'peaket-grafana-db-owners', 'peaket-grafana-engineers', 'peaket-grafana-operators']);
  assert.ok(access.folders.some((f) => f.uid === 'onsale' && f.title === '온세일 공용'));
});

test('INF020-OBS ⑧ Pyroscope·버킷·mesh 정책이 정본 7일·허용 주체와 같다', () => {
  const { a, src } = appSpec(`${OBS}/pyroscope/application.yaml`);
  assert.equal(src.repoURL, 'https://grafana.github.io/helm-charts');
  assert.equal(src.chart, 'pyroscope');
  assert.equal(src.targetRevision, '2.5.1');
  assert.ok(src.helm?.valueFiles?.includes(`$values/${OBS}/pyroscope/values.yaml`));
  assert.equal(a.spec.project, 'peaket-observability');
  const v = yaml(`${OBS}/pyroscope/values.yaml`);
  const p = v.pyroscope;
  assert.equal(p.replicaCount, 2);
  assert.deepEqual(p.nodeSelector, { 'peaket.io/pool': 'observability' });
  assert.ok((p.tolerations ?? []).some((t) => t.key === 'peaket.io/pool' && t.value === 'observability' && t.effect === 'NoSchedule'));
  assert.equal(p.priorityClassName, 'peaket-addon');
  assert.equal(p.podDisruptionBudget?.enabled, true);
  assert.equal(p.service?.port, 4040);
  assert.equal(p.structuredConfig?.storage?.backend, 's3');
  assert.equal(p.structuredConfig?.storage?.s3?.bucket_name, 'peaket-obs-pyroscope-profiles');
  assert.equal(p.structuredConfig?.storage?.s3?.region, 'ap-northeast-2');
  assert.equal(p.structuredConfig?.storage?.s3?.endpoint, 's3.ap-northeast-2.amazonaws.com');
  assert.equal(p.structuredConfig?.limits?.retention_period, '168h');
  assert.equal(v.alloy?.enabled, false);
  assert.equal(v.minio?.enabled, false);
  assert.equal(v.agent?.enabled, false);
  assert.equal(v.serviceMonitor?.enabled, true);
  assert.equal(v.serviceMonitor?.interval, '15s');

  const tf = read('infra/stacks/staging/observability.tf');
  assert.match(tf, /pyroscope\s*=\s*\{/);
  assert.match(tf, /var\.pyroscope_bucket_name/);
  const vars = read('infra/stacks/staging/variables.tf');
  const m = /variable "pyroscope_bucket_name" \{[\s\S]*?default\s*=\s*"([^"]+)"/.exec(vars);
  assert.equal(m?.[1], 'peaket-obs-pyroscope-profiles');

  const ns = yamlDocs('deploy/platform/mesh/namespaces.yaml').filter((o) => o.kind === 'Namespace');
  assert.ok(ns.some((o) => o.metadata?.name === 'otel' && o.metadata?.labels?.['istio.io/dataplane-mode'] === 'ambient'), 'otel 앰비언트 네임스페이스');
  const policies = yamlDocs('deploy/platform/mesh/policies.yaml').filter((o) => o.kind === 'AuthorizationPolicy');
  const meshless = yamlDocs('deploy/platform/mesh/meshless-networkpolicies.yaml').filter((o) => o.kind === 'NetworkPolicy');
  const callers = {
    loki: [
      ['otel-gateway', 'otel'],
      ['otel-cluster', 'otel'],
      ['grafana', 'observability'],
      ['prometheus', 'observability'],
    ],
    pyroscope: [
      ['prometheus', 'observability'],
      ['grafana', 'observability'],
      ['admission-ctrl', 'queue'],
      ['core-svc', 'core'],
      ['identity-svc', 'core'],
      ['image-worker', 'core'],
      ['ops-svc', 'core'],
      ['payment-svc', 'purchase'],
      ['purchase-svc', 'purchase'],
      ['queue-svc', 'queue'],
      ['realtime-gw', 'purchase'],
      ['seatmap-worker', 'core'],
      ['ticket-svc', 'ticket'],
      ['trust-svc', 'trust'],
    ],
  };
  const ports = { loki: 3100, pyroscope: 4040 };
  for (const [w, list] of Object.entries(callers)) {
    const pol = policies.find((o) => o.metadata?.name === `${w}-ports`);
    assert.ok(pol, `policies.yaml ${w}-ports`);
    assert.equal(pol.metadata?.namespace, 'observability');
    const principals = new Set();
    for (const r of pol.spec.rules ?? [])
      for (const t of r.to ?? [])
        if ((t.operation?.ports ?? []).map(String).includes(String(ports[w]))) for (const f of r.from ?? []) for (const pr of f.source?.principals ?? []) principals.add(pr);
    assert.deepEqual([...principals].sort(), list.map(([n, ns]) => principal(ns, n)).sort(), `${w} 허용 주체`);
    const np = meshless.find((o) => o.metadata?.name === `${w}-ports`);
    assert.ok(np, `meshless ${w}-ports`);
    assert.equal(np.metadata?.namespace, 'observability');
    const rule = (np.spec.ingress ?? []).find((r) => (r.ports ?? []).some((p) => p.port === ports[w]));
    assert.ok(rule, `meshless ${w}:${ports[w]}`);
    assert.equal(rule.from.length, list.length, `${w} 출처 칸 수`);
    for (const [n, nsName] of list) {
      const ok = rule.from.some((peer) => {
        const nsl = peer.namespaceSelector?.matchLabels?.['kubernetes.io/metadata.name'];
        const pod = peer.podSelector?.matchLabels ?? {};
        return nsl === nsName && pod['app.kubernetes.io/name'] === n;
      });
      assert.ok(ok, `meshless ${w}:${ports[w]}에 ${nsName}/${n} 없음`);
    }
  }
  const arch = read('docs/architecture.md');
  assert.match(arch, /3100/);
  assert.match(arch, /4040/);
});

test('INF020-OBS ⑨ 일반 15초 긁기·긁기/규칙 Application·Mimir 규칙 동기·Mimir 보존이 있다', () => {
  const pm = yaml(`${OBS}/prometheus/scrape-general.yaml`);
  assert.equal(pm.kind, 'PodMonitor');
  assert.equal(pm.metadata?.namespace, 'observability');
  assert.equal(pm.spec.namespaceSelector?.any, true);
  assert.deepEqual(pm.spec.selector?.matchLabels, { 'app.kubernetes.io/component': 'service' });
  const expr = pm.spec.selector?.matchExpressions ?? [];
  const ex = expr.find((e) => e.key === 'app.kubernetes.io/name');
  assert.ok(ex, 'name selector');
  assert.equal(ex.operator, 'NotIn');
  assert.deepEqual([...ex.values].sort(), ['admission-ctrl', 'analytics-ingest', 'inv-ingest', 'ops-rt', 'ops-svc-bot-sample', 'payment-svc', 'purchase-svc', 'queue-svc', 'realtime-gw', 'telemetry-ingest', 'trust-reassess']);
  assert.equal(pm.spec.podMetricsEndpoints.length, 1);
  const ep = pm.spec.podMetricsEndpoints[0];
  assert.deepEqual([ep.port, ep.path, ep.interval], ['management', '/metrics', '15s']);
  assert.ok((ep.relabelings ?? []).some((r) => r.sourceLabels?.includes('__meta_kubernetes_pod_label_app_kubernetes_io_name') && r.targetLabel === 'app'));
  // 고른다/뺀다를 직접 흉내 낸다
  const selects = (labels) =>
    Object.entries(pm.spec.selector.matchLabels).every(([k, v]) => labels[k] === v) &&
    expr.every((e) => {
      const has = Object.hasOwn(labels, e.key);
      if (e.operator === 'NotIn') return !has || !e.values.includes(labels[e.key]);
      if (e.operator === 'In') return has && e.values.includes(labels[e.key]);
      return true;
    });
  for (const n of ['queue-svc', 'purchase-svc', 'payment-svc', 'admission-ctrl', 'realtime-gw', 'telemetry-ingest', 'ops-svc-bot-sample', 'ops-rt', 'analytics-ingest', 'inv-ingest', 'trust-reassess']) {
    assert.equal(selects({ 'app.kubernetes.io/component': 'service', 'app.kubernetes.io/name': n }), false, `${n}은 일반 긁기에서 빠진다`);
  }
  for (const n of ['core-svc', 'ops-svc', 'identity-svc', 'ticket-svc', 'trust-svc', 'core-webhook-dispatcher', 'alert-issue-relay']) {
    assert.equal(selects({ 'app.kubernetes.io/component': 'service', 'app.kubernetes.io/name': n }), true, `${n}은 일반 긁기에 든다`);
  }

  for (const [rel, path, extra] of [
    [`${OBS}/prometheus/application.yaml`, `${OBS}/prometheus`, 'scrape-*.yaml'],
    [`${OBS}/rules-application.yaml`, `${OBS}/rules`, null],
    [`${OBS}/alerts-application.yaml`, `${OBS}/alerts`, null],
    [`${OBS}/mimir/rules-sync-application.yaml`, `${OBS}/mimir/rules-sync`, null],
  ]) {
    const { a, src } = appSpec(rel);
    assert.equal(a.spec.project, 'peaket-observability', `${rel}: project`);
    assert.equal(a.spec.destination.namespace, 'observability', `${rel}: namespace`);
    assert.equal(src.path, path, `${rel}: path`);
    assert.equal(src.repoURL, 'https://github.com/peaket/peaket');
    assert.equal(src.targetRevision, 'develop');
    assert.deepEqual(a.spec.syncPolicy?.automated, { prune: true, selfHeal: true }, `${rel}: 자동 동기화`);
    if (extra) assert.equal(src.directory?.include, extra, `${rel}: include`);
  }

  const sync = `${OBS}/mimir/rules-sync/rules-sync.yaml`;
  const cm = docsOf(sync, 'ConfigMap', 'mimir-rules-raw');
  assert.equal(cm.metadata?.namespace, 'observability');
  assert.equal(norm(cm.data?.['slo-budget28d.yaml']), norm(read(`${OBS}/mimir/rules/slo-budget28d.yaml`)));
  const job = docsOf(sync, 'Job', 'mimir-rules-sync');
  assert.equal(job.metadata?.namespace, 'observability');
  assertPodSecurity(job.spec.template.spec, 'mimir-rules-sync', 65534);
  const c = job.spec.template.spec.containers[0];
  assert.match(c.image, /curl:[0-9]+\.[0-9]+\.[0-9]+$/);
  const args = c.args.join(' ');
  assert.ok(args.includes('http://mimir.observability.svc:8080/prometheus/config/v1/rules/slo-budget28d'));
  assert.ok(args.includes('X-Scope-OrgID: raw'));
  assert.ok(args.includes('Content-Type: application/yaml'));
  assert.ok(args.includes('@/etc/mimir/rules/slo-budget28d.yaml'));
  assert.ok(job.spec.template.spec.volumes.some((v) => v.configMap?.name === 'mimir-rules-raw'));

  const mv = yaml(`${OBS}/mimir/values.yaml`);
  assert.equal(mv.ruler?.enabled, true);
  assert.equal(mv.mimir?.structuredConfig?.ruler_storage?.backend, 's3');
  const rt = yaml(`${OBS}/mimir/runtime-overrides.yaml`);
  assert.equal(rt.overrides?.raw?.compactor_blocks_retention_period, '90d');
  assert.equal(rt.overrides?.agg5m?.compactor_blocks_retention_period, '403d');
});

test('INF020-OBS ⑩ CloudFront 배포 여덟에 peaket.io/distribution 태그가 있고 YACE 엣지 작업이 queue·api만 고른다', () => {
  const tf = read('infra/modules/cloudfront-waf/main.tf');
  const starts = [...tf.matchAll(/^resource "aws_cloudfront_distribution" "([a-z_]+)" \{/gm)];
  assert.equal(starts.length, 8, 'CloudFront 배포 여덟');
  const want = { www: 'www', queue: 'queue', queue_files: 'queue-files', api: 'api', partner: 'partner', console: 'console', scanner: 'scanner', developers: 'developers' };
  const tags = {};
  for (let i = 0; i < starts.length; i++) {
    const name = starts[i][1];
    const block = tf.slice(starts[i].index, starts[i + 1]?.index ?? tf.length);
    const m = /"peaket\.io\/distribution"\s*=\s*"([^"]+)"/.exec(block);
    assert.ok(m, `${name}: peaket.io/distribution 태그가 없다`);
    assert.equal(m[1], want[name], `${name}: 태그 값`);
    assert.match(block, new RegExp(`Name\\s*=\\s*"peaket-${want[name]}"`), `${name}: Name 태그`);
    tags[name] = m[1];
  }
  const jobs = yaml(`${OBS}/exporters/yace.yaml`).discovery.jobs;
  const edge = jobs.find((j) => j.searchTags?.length);
  const tagKey = edge.searchTags[0].key;
  assert.equal(tagKey, 'peaket.io/distribution');
  const re = new RegExp(String(edge.searchTags[0].value));
  const picked = Object.values(tags).filter((v) => re.test(v)).sort();
  assert.deepEqual(picked, ['api', 'queue']);
  assert.equal(jobs.filter((j) => !j.searchTags?.length).length, 1, '전체 배포 요청 수 작업 하나');
  for (const rel of ['infra/modules/cloudfront-waf/main.tf', 'infra/stacks/staging/observability.tf', 'infra/stacks/staging/variables.tf']) {
    assert.doesNotMatch(read(rel), /\b\d{12}\b/, `${rel}: 12자리 AWS 계정 ID`);
  }
});
