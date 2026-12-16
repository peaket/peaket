// F-01-10 잔여(2026-12-03) 배포 직전 준비(T3, OPS-100) 정적 시험(ADR-0403 결정 2·3).
// ① Mimir·② Alertmanager 운영 무대 Helm 값·Argo Application이 설정 원천과 같은지,
// ③④ 게이트웨이 502·504 긁기(PodMonitor 지표 이름표 바꾸기)가 Envoy 업스트림 응답 통계를 규칙이 읽는 이름·distribution으로 바꾸는지,
// ⑤ 그 이름이 정본 §5에 등재됐고 distribution이 규칙 검사 허용 목록에 있는지 본다.
// 클러스터·Docker·AWS·helm 다운로드 없이 파일만 읽는다. 실행(저장소 루트): node --test tools/ci/f01-10-t3.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml, parseAllDocuments } from 'yaml';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const OBS = 'deploy/platform/observability';
const read = (rel) => readFileSync(join(REPO, ...rel.split('/')), 'utf8');
const exists = (rel) => existsSync(join(REPO, ...rel.split('/')));
const yaml = (rel) => parseYaml(read(rel));
const POOL = { 'peaket.io/pool': 'observability' };
const tolerates = (t) => (t ?? []).some((x) => x.key === 'peaket.io/pool' && x.value === 'observability' && x.effect === 'NoSchedule');

/** Argo CD Application이 차트 저장소·판·값 파일·동기화 정책을 정본대로 갖췄는지 확인한다 */
function application(rel, { repoURL, chart, version, values }) {
  assert.ok(exists(rel), `Application이 없다: ${rel}`);
  const app = yaml(rel);
  assert.equal(app.apiVersion, 'argoproj.io/v1alpha1', `${rel}: apiVersion`);
  assert.equal(app.kind, 'Application', `${rel}: kind`);
  assert.equal(app.metadata?.namespace, 'argocd', `${rel}: namespace`);
  assert.equal(app.spec?.project, 'peaket-observability', `${rel}: project`);
  assert.equal(app.spec?.destination?.server, 'https://kubernetes.default.svc', `${rel}: destination`);
  assert.equal(app.spec?.destination?.namespace, 'observability', `${rel}: observability namespace`);
  assert.deepEqual(app.spec?.syncPolicy?.automated, { prune: true, selfHeal: true }, `${rel}: 자동 동기화`);
  assert.ok((app.spec?.syncPolicy?.syncOptions ?? []).includes('CreateNamespace=true'), `${rel}: CreateNamespace`);
  const sources = app.spec?.sources ?? [];
  assert.equal(sources.length, 2, `${rel}: source 둘(차트+값)`);
  assert.equal(sources[0].repoURL, repoURL, `${rel}: 차트 저장소`);
  assert.equal(sources[0].chart, chart, `${rel}: 차트 이름`);
  assert.match(String(sources[0].targetRevision), /^\d+\.\d+\.\d+$/, `${rel}: 차트 판은 정확한 판으로 고정`);
  assert.equal(sources[0].targetRevision, version, `${rel}: 차트 판`);
  assert.ok(sources[0].helm?.valueFiles?.includes(`$values/${values}`), `${rel}: 값 파일`);
  assert.equal(sources[1].repoURL, 'https://github.com/peaket/peaket', `${rel}: 값 저장소`);
  assert.equal(sources[1].targetRevision, 'develop', `${rel}: 값 저장소 판`);
  assert.equal(sources[1].ref, 'values', `${rel}: values ref`);
}

test('OPS-100 T3 ① Mimir Application·값은 차트 판을 고정하고 config.yaml·runtime-overrides.yaml과 같은 복제·버킷·보존을 싣는다', () => {
  application(`${OBS}/mimir/application.yaml`, {
    repoURL: 'https://grafana.github.io/helm-charts',
    chart: 'mimir-distributed',
    version: '6.2.3',
    values: `${OBS}/mimir/values.yaml`,
  });
  const values = yaml(`${OBS}/mimir/values.yaml`);
  const config = yaml(`${OBS}/mimir/config.yaml`);
  const runtime = yaml(`${OBS}/mimir/runtime-overrides.yaml`);
  const sc = values.mimir?.structuredConfig ?? {};
  // 고전 구조: 인제스터 링 영역 인식 3중 복제(정본 §1 Mimir 줄)
  assert.deepEqual(sc.ingester?.ring, config.ingester.ring, '인제스터 링(복제 3·영역 인식·memberlist)');
  assert.equal(sc.multitenancy_enabled, config.multitenancy_enabled, '테넌트 나눔');
  assert.deepEqual(sc.blocks_storage?.s3, config.blocks_storage.s3, '블록 버킷');
  assert.equal(sc.blocks_storage?.backend, config.blocks_storage.backend);
  assert.deepEqual(sc.usage_stats, config.usage_stats, '사용 통계 보내지 않음');
  // 이 차트 판의 기본인 Kafka 쓰기 큐 구조를 끈다(ADR-0403 결정 2)
  assert.equal(sc.ingest_storage?.enabled, false, 'ingest_storage 끔');
  assert.equal(values.kafka?.enabled, false, '차트 Kafka 끔');
  assert.equal(values.minio?.enabled, false, '차트 MinIO 끔(S3를 쓴다)');
  assert.equal(values.alertmanager?.enabled, false, '내장 Alertmanager 끔(따로 둔 Alertmanager가 받는다)');
  // 설정 원천의 target: all(한 프로세스)은 싣지 않는다. 차트가 부품마다 target을 준다
  assert.equal(sc.target, undefined, 'structuredConfig에 target을 두지 않는다');
  // 테넌트별 보존은 runtime-overrides.yaml과 같다
  assert.deepEqual(values.runtimeConfig, runtime, '테넌트 보존(raw 90일·agg5m 403일)');
  // 인제스터 셋을 영역마다 하나씩
  assert.equal(values.ingester?.zoneAwareReplication?.enabled, true, '인제스터 영역 인식 배치');
  const zones = values.ingester.zoneAwareReplication.zones ?? [];
  assert.equal(zones.length, 3, '영역 셋');
  assert.equal(new Set(zones.map((z) => z.nodeSelector?.['topology.kubernetes.io/zone'])).size, 3, '영역마다 다른 AZ');
  for (const z of zones) assert.equal(z.nodeSelector?.['peaket.io/pool'], 'observability', `${z.name}: 관측 풀`);
  // 규칙 평가기(28일 남은 예산, mimir/rules/)를 켜고 규칙 저장소는 S3다
  assert.equal(values.ruler?.enabled, true, '규칙 평가기');
  assert.equal(sc.ruler_storage?.backend, 's3', '규칙 저장소 S3');
  for (const part of ['distributor', 'ingester', 'querier', 'query_frontend', 'query_scheduler', 'store_gateway', 'compactor', 'ruler']) {
    assert.deepEqual(values[part]?.nodeSelector, POOL, `${part}: 관측 풀`);
    assert.ok(tolerates(values[part]?.tolerations), `${part}: toleration`);
    assert.equal(values[part]?.priorityClassName, 'peaket-addon', `${part}: 우선순위`);
  }
});

test('OPS-100 T3 ② Alertmanager Application·값은 고정 이미지·원천 설정·문구 틀·비밀 파일 자리를 싣는다', () => {
  application(`${OBS}/alertmanager/application.yaml`, {
    repoURL: 'https://prometheus-community.github.io/helm-charts',
    chart: 'alertmanager',
    version: '2.5.3',
    values: `${OBS}/alertmanager/values.yaml`,
  });
  const values = yaml(`${OBS}/alertmanager/values.yaml`);
  const source = yaml(`${OBS}/alertmanager/alertmanager.yaml`);
  // 이미지는 플랫폼 통합 시험과 같은 판·다이제스트(README '시험에 쓰는 이미지')
  const pinned = /prom\/alertmanager:(v[\d.]+)@(sha256:[0-9a-f]{64})/.exec(read(`${OBS}/alertmanager/README.md`));
  assert.ok(pinned, 'README의 고정 이미지');
  assert.equal(values.image?.repository, 'docker.io/prom/alertmanager');
  assert.equal(values.image?.tag, `${pinned[1]}@${pinned[2]}`, '판과 다이제스트를 함께 고정');
  // 설정은 원천과 같고, 문구 틀 자리만 차트가 거는 /etc/alertmanager로 바뀐다
  assert.equal(values.config?.enabled, true);
  const { enabled, ...config } = values.config;
  assert.deepEqual({ ...config, templates: source.templates }, source, '경로·억제·받는 곳·global이 alertmanager.yaml과 같다');
  assert.deepEqual(config.templates, ['/etc/alertmanager/*.tmpl'], '차트가 문구 틀을 거는 자리');
  assert.equal(values.templates?.['peaket.tmpl'], read(`${OBS}/alertmanager/templates/peaket.tmpl`), '문구 틀이 원천 파일과 같다');
  // 받는 곳 비밀 파일 아홉(F-01-11-s5 계획 §3.1이 ops-svc 둘을 더함)은 Secret을 /etc/alertmanager/secrets에 읽기 전용으로 건다(T4가 Secret을 만든다)
  const mount = (values.extraSecretMounts ?? []).find((m) => m.mountPath === '/etc/alertmanager/secrets');
  assert.ok(mount, '비밀 파일 자리');
  assert.equal(mount.secretName, 'peaket-alertmanager-receivers');
  assert.equal(mount.readOnly, true);
  const files = new Set(JSON.stringify(source).match(/\/etc\/alertmanager\/secrets\/[a-z-]+/g).map((p) => p.split('/').pop()));
  assert.equal(files.size, 9, `비밀 파일 아홉: ${[...files]}`);
  assert.equal(values.replicaCount, 3, '복제 셋(영역마다 하나)');
  assert.equal(values.podAntiAffinity, 'hard');
  assert.equal(values.podAntiAffinityTopologyKey, 'topology.kubernetes.io/zone');
  assert.deepEqual(values.nodeSelector, POOL);
  assert.ok(tolerates(values.tolerations));
  assert.equal(values.priorityClassName, 'peaket-addon');
  assert.equal(values.persistence?.enabled, true, '침묵·알림 기록 유지');
});

// --- ③④ 게이트웨이 502·504 긁기 ---

/** Prometheus 이름표 바꾸기 하나를 적용한다(replace·keep·drop·labeldrop, 정규식은 양 끝 고정, 원천 이름표는 ';'로 잇는다) */
function relabel(labels, rules) {
  let cur = { ...labels };
  for (const r of rules) {
    const action = r.action ?? 'replace';
    const re = new RegExp(`^(?:${r.regex ?? '(.*)'})$`);
    if (action === 'labeldrop') {
      cur = Object.fromEntries(Object.entries(cur).filter(([k]) => !re.test(k)));
      continue;
    }
    const value = (r.sourceLabels ?? []).map((l) => cur[l] ?? '').join(r.separator ?? ';');
    const m = re.exec(value);
    if (action === 'keep' && !m) return null;
    if (action === 'drop' && m) return null;
    if (action === 'replace' && m) {
      const out = (r.replacement ?? '$1').replace(/\$\{(\d+)\}|\$(\d+)/g, (_, a, b) => m[Number(a ?? b)] ?? '');
      if (out === '') delete cur[r.targetLabel];
      else cur[r.targetLabel] = out;
    }
  }
  return cur;
}

const podMonitor = () => yaml(`${OBS}/prometheus/scrape-gateway-edge.yaml`);
const cluster = (route) => `httproute/envoy-gateway-system/${route}/rule/0`;
/** gw-*.routes.yaml의 HTTPRoute 이름 → 호스트 */
function routeHosts() {
  const out = new Map();
  for (const gw of ['gw-fan', 'gw-ops', 'gw-partner', 'gw-queue', 'gw-scanner']) {
    for (const d of parseAllDocuments(read(`deploy/gateways/${gw}.routes.yaml`)).map((x) => x.toJSON())) {
      if (d?.kind === 'HTTPRoute') out.set(d.metadata.name, { gateway: gw, hosts: d.spec.hostnames ?? [] });
    }
  }
  return out;
}

test('OPS-100 T3 ③ 게이트웨이 긁기는 gw-queue·gw-fan 프록시의 Envoy 통계를 15초마다 긁는다', () => {
  const pm = podMonitor();
  assert.equal(pm.kind, 'PodMonitor');
  assert.equal(pm.metadata.namespace, 'observability');
  assert.deepEqual(pm.spec.namespaceSelector, { matchNames: ['envoy-gateway-system'] });
  const sel = pm.spec.selector.matchExpressions.find((e) => e.key === 'gateway.envoyproxy.io/owning-gateway-name');
  assert.ok(sel, '게이트웨이 이름표로 고른다');
  assert.equal(sel.operator, 'In');
  assert.deepEqual([...sel.values].sort(), ['gw-fan', 'gw-queue'], 'queue·api 배포의 원본 게이트웨이 둘');
  assert.equal(pm.spec.podMetricsEndpoints.length, 1);
  const ep = pm.spec.podMetricsEndpoints[0];
  assert.equal(ep.path, '/stats/prometheus');
  assert.equal(ep.port, 'metrics');
  // 그 밖의 긁기 작업 간격(alert-check.yaml)과 같아야 규칙 검사가 1분 창을 맞게 본다
  assert.equal(ep.interval, yaml(`${OBS}/alert-check.yaml`).otherScrapeInterval);
});

test('OPS-100 T3 ④ 이름표 바꾸기는 502·504 업스트림 응답만 남겨 규칙이 읽는 이름·distribution으로 바꾸고 나머지는 버린다', () => {
  const rules = podMonitor().spec.podMetricsEndpoints[0].metricRelabelings;
  const base = { job: 'observability/gateway-edge', pod: 'envoy-gw-queue-0' };
  const up = (code, route) => ({ ...base, __name__: 'envoy_cluster_upstream_rq', envoy_response_code: code, envoy_cluster_name: cluster(route) });
  assert.deepEqual(relabel(up('502', 'gw-queue-api'), rules), {
    ...base,
    __name__: 'gateway_502_responses_total',
    envoy_cluster_name: cluster('gw-queue-api'),
    distribution: 'queue',
  });
  assert.deepEqual(relabel(up('504', 'gw-fan-buy'), rules), {
    ...base,
    __name__: 'gateway_504_responses_total',
    envoy_cluster_name: cluster('gw-fan-buy'),
    distribution: 'api',
  });
  // 다른 응답 코드, 다른 통계, 두 배포 밖 라우트, 모르는 클러스터 꼴은 버린다
  for (const [what, labels] of [
    ['200', up('200', 'gw-queue-api')],
    ['503(게이트웨이가 낸 것은 Envoy 쪽에서 따로 센다)', up('503', 'gw-fan-api')],
    ['5xx 묶음 통계', { ...base, __name__: 'envoy_cluster_upstream_rq_xx', envoy_response_code_class: '5', envoy_cluster_name: cluster('gw-queue-api') }],
    ['관제 라우트', up('502', 'gw-ops-api')],
    ['파트너 라우트', up('504', 'gw-partner-api')],
    ['다른 네임스페이스', { ...up('502', 'gw-queue-api'), envoy_cluster_name: 'httproute/default/gw-queue-api/rule/0' }],
  ]) {
    assert.equal(relabel(labels, rules), null, `${what}: 버려야 한다`);
  }
  // 매핑의 정본은 라우트 호스트다: queue 호스트 라우트는 모두 queue, api 호스트 라우트는 모두 api, 그 밖은 버린다
  const want = { 'queue.peaket.example': 'queue', 'api.peaket.example': 'api' };
  const hosts = routeHosts();
  assert.ok(hosts.size > 0, '라우트 파일');
  for (const [route, { hosts: hs }] of hosts) {
    const dist = [...new Set(hs.map((h) => want[h]))];
    const got = relabel(up('502', route), rules);
    if (dist.length === 1 && dist[0]) assert.equal(got?.distribution, dist[0], `${route}(${hs}) → ${dist[0]}`);
    else assert.equal(got, null, `${route}(${hs})는 두 배포 밖이라 버린다`);
  }
});

test('OPS-100 T3 ⑤ 게이트웨이 502·504 이름이 정본 §5에 등재되고 distribution이 규칙 검사 허용 목록에 있다', () => {
  const obs = read('docs/observability.md');
  const para = obs.split('\n').find((l) => l.startsWith('**OPS-100 규칙과 이름이 없던 지표'));
  assert.ok(para, '§5 OPS-100 지표 등재 문단');
  for (const name of ['gateway_502_responses_total', 'gateway_504_responses_total']) assert.ok(para.includes(`\`${name}`), `${name} 등재`);
  const extra = /- 이용자 식별값: .*?은 §8 허용 라벨, (.*?)만 쓴다/.exec(obs);
  assert.ok(extra, '§5 경보 규칙 검사 허용 목록 글');
  assert.ok(extra[1].includes('`distribution`'), 'distribution 허용');
  // 기록 규칙은 배포별로 모은다(원천 라벨이 달라도 더하고 뺄 수 있게)
  const rule = read(`${OBS}/rules/edge-failures.yaml`);
  assert.match(rule, /sum by \(distribution\)/, '배포별 합');
});
