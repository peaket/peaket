// 로컬 관측 최소 시험(docs/observability.md §3 '로컬 관측 최소와 템플릿 대시보드', wbs 1.3.1, BUILD_ORDER BSL-070).
// 템플릿 대시보드 생성기, Prometheus·Grafana 매니페스트, 공용 차트의 수집 주석, cluster.mjs의 관측 명령 인자를 본다.
// 대시보드 대상·폴더·온세일 공용(V-T47 ①~③)은 dashboards.test.mjs, 조직·데이터 소스 배치의 정적 검사(V-T47 ④⑤)는 tools/ci/observability-config.test.mjs다.
// 실제 클러스터에 올려 보는 것은 tools/local/e2e/observability.e2e.mjs다.
// 실행: node --test "tools/local/*.test.mjs"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAllDocuments } from 'yaml';
import { serviceDashboard } from './dashboards.mjs';
import { dashboardsConfigMap, grafanaAdminSecret, grafanaForwardArgs, grafanaFullProvisioningExecArgs, grafanaProvisioningConfigMap, prometheusForwardArgs } from './cluster.mjs';
import { ensureTool } from './tools.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const exprs = (panel) => panel.targets.map((t) => t.expr);
const firstRow = (d) => {
  const rows = d.panels.filter((p) => p.type === 'row');
  const second = d.panels.indexOf(rows[1]);
  return d.panels.slice(d.panels.indexOf(rows[0]) + 1, second < 0 ? undefined : second);
};

test('NFR-011 템플릿 대시보드의 첫 행은 지연·트래픽·오류·포화도 네 신호이고 서비스 지표만 고른다', () => {
  const d = serviceDashboard('v0-monolith');
  assert.equal(d.uid, 'peaket-svc-v0-monolith');
  const row = firstRow(d);
  assert.deepEqual(row.map((p) => p.title), ['지연', '트래픽', '오류', '포화도']);
  for (const p of row) {
    assert.equal(p.datasource.uid, 'prometheus', p.title);
    for (const e of exprs(p)) assert.match(e, /service="v0-monolith"|app="v0-monolith"/, `${p.title}: ${e}`);
  }
  const [lat, traffic, errors, sat] = row;
  // 지연: 성공(5xx 아님)과 실패(5xx)를 나눈 p50·p99·p99.9(docs/observability.md §2 '레이턴시 히스토그램')
  for (const q of ['0.5', '0.99', '0.999']) {
    assert.ok(exprs(lat).some((e) => e.includes(`histogram_quantile(${q},`) && e.includes('status_class!="5xx"')), `성공 p${q}`);
    assert.ok(exprs(lat).some((e) => e.includes(`histogram_quantile(${q},`) && e.includes('status_class="5xx"')), `실패 p${q}`);
  }
  assert.ok(exprs(lat).every((e) => e.includes('http_server_request_duration_seconds_bucket') && e.includes('route=~"$route"')));
  assert.ok(exprs(traffic).some((e) => /sum by \(route\) \(rate\(http_server_request_duration_seconds_count\{/.test(e)));
  // 오류: 5xx 비율과 정상 분기 거절 비율을 따로(같은 409라도 정상 분기는 오류에 넣지 않는다)
  assert.ok(exprs(errors).some((e) => e.includes('http_server_errors_total') && !e.includes('business_rejections')));
  assert.ok(exprs(errors).some((e) => e.includes('http_server_business_rejections_total') && !e.includes('http_server_errors_total')));
  // 포화도: 처리 중 요청 수(ADR-0077)와 이벤트 루프 지연 p99(Node 기본 지표는 service 라벨이 없어 app으로 고른다)
  assert.ok(exprs(sat).some((e) => e.includes('http_server_active_requests')));
  assert.ok(exprs(sat).some((e) => e.includes('nodejs_eventloop_lag_p99_seconds{app="v0-monolith"}')));
  assert.equal(d.templating.list.find((v) => v.name === 'route').query.query, 'label_values(http_server_request_duration_seconds_count{service="v0-monolith"}, route)');
  assert.deepEqual(serviceDashboard('v0-monolith'), d, '같은 입력이면 같은 JSON');
});

test('NFR-011 대시보드: 오류가 한 번도 없어도 오류 패널이 0을 보이고, 창은 수집 간격에 맞추며, 단위가 다른 선은 따로 그린다', () => {
  const d = serviceDashboard('v0-monolith');
  const [, , errors, sat] = firstRow(d);
  // 라벨 있는 카운터는 처음 오를 때까지 시계열이 없다. 분자가 비면 식 전체가 비어 'No data'가 되므로 0으로 메운다
  for (const e of exprs(errors)) assert.match(e, / or 0 \* sum\(rate\(http_server_request_duration_seconds_count\{/, e);
  for (const p of firstRow(d)) for (const e of exprs(p)) if (e.includes('rate(')) assert.match(e, /\[\$__rate_interval\]/, e);
  const lag = sat.fieldConfig.overrides.find((o) => o.matcher.options.startsWith('이벤트 루프'));
  assert.ok(lag, '이벤트 루프 지연 선 덮어쓰기');
  assert.deepEqual(lag.properties.map((x) => x.id).sort(), ['custom.axisPlacement', 'unit']);
  assert.equal(lag.properties.find((x) => x.id === 'unit').value, 's');
  const table = d.panels.find((p) => p.type === 'table');
  const organize = table.transformations.find((t) => t.id === 'organize');
  assert.deepEqual(organize.options.renameByName, { 'Value #A': 'p99(초)', 'Value #B': '요청 수(5분)' });
});

test('NFR-011 대시보드 uid는 Grafana 한도(40자) 안이고, 그보다 긴 서비스 이름은 거부한다', () => {
  assert.ok(serviceDashboard('a'.repeat(28)).uid.length <= 40);
  assert.throws(() => serviceDashboard('a'.repeat(30)));
});

test('NFR-011 커밋된 대시보드 파일은 생성기 결과와 같고, 다르면 --check가 실패한다', () => {
  // 비교 기준(v0-monolith)과 템플릿 예시(example-svc)는 §3.1 표 밖이지만 대시보드가 있다(ADR-0356 결정 1, '/services/' 기본 줄의 팀 폴더)
  const dashDir = join(REPO, 'deploy', 'local', 'dashboards');
  for (const svc of ['v0-monolith', 'example-svc']) assert.equal(JSON.parse(readFileSync(join(dashDir, 'platform', `${svc}.json`), 'utf8')).uid, `peaket-svc-${svc}`);
  const ok = spawnSync(process.execPath, [join(REPO, 'tools', 'local', 'dashboards.mjs'), '--check'], { encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  const dir = mkdtempSync(join(tmpdir(), 'dash-'));
  cpSync(dashDir, dir, { recursive: true });
  const f = join(dir, 'platform', 'v0-monolith.json');
  writeFileSync(f, readFileSync(f, 'utf8').replace('"지연"', '"지연(손으로 고침)"'));
  const bad = spawnSync(process.execPath, [join(REPO, 'tools', 'local', 'dashboards.mjs'), '--check', '--dir', dir], { encoding: 'utf8' });
  assert.equal(bad.status, 1, bad.stdout + bad.stderr);
  assert.match(bad.stdout + bad.stderr, /v0-monolith\.json/);
  // 대상에 없는 서비스의 파일이 남아 있으면(지운 서비스) Grafana에 실리므로 --check가 실패한다: 폴더 밖과 팀 폴더 안 둘 다
  for (const rel of ['gone-svc.json', join('platform', 'gone-svc.json')]) {
    const dir2 = mkdtempSync(join(tmpdir(), 'dash-'));
    cpSync(dashDir, dir2, { recursive: true });
    writeFileSync(join(dir2, rel), '{}');
    const stray = spawnSync(process.execPath, [join(REPO, 'tools', 'local', 'dashboards.mjs'), '--check', '--dir', dir2], { encoding: 'utf8' });
    assert.equal(stray.status, 1, stray.stdout + stray.stderr);
    assert.match(stray.stdout + stray.stderr, /gone-svc\.json/);
  }
});

const obs = parseAllDocuments(readFileSync(join(REPO, 'deploy', 'local', 'observability.yaml'), 'utf8')).map((d) => d.toJS()).filter(Boolean);
const of = (kind, name) => obs.find((o) => o.kind === kind && o.metadata.name === name);
const containers = obs.filter((o) => o.kind === 'Deployment').flatMap((d) => d.spec.template.spec.containers);

test('[ASVS v5.0.0-13.4.5] 로컬 Prometheus·Grafana는 다이제스트로 고정하고 클러스터 안 주소만 연다', () => {
  assert.ok(containers.length >= 2);
  for (const c of containers) assert.match(c.image, /@sha256:[0-9a-f]{64}$/, c.image);
  for (const s of obs.filter((o) => o.kind === 'Service')) assert.ok(!s.spec.type || s.spec.type === 'ClusterIP', s.metadata.name);
  const fwd = grafanaForwardArgs();
  assert.equal(fwd[fwd.indexOf('--address') + 1], '127.0.0.1');
  assert.ok(fwd.includes('svc/grafana') && fwd.includes('observability'));
  const pf = prometheusForwardArgs();
  assert.equal(pf[pf.indexOf('--address') + 1], '127.0.0.1');
  assert.ok(pf.includes('svc/prometheus') && pf.includes('9090:9090'));
});

test('ADR-0077 Prometheus는 주석을 단 파드만 긁고 app·component 라벨을 옮기며 exemplar 저장과 2일 보존을 켠다', () => {
  const prom = of('Deployment', 'prometheus').spec.template.spec.containers[0];
  assert.ok(prom.args.includes('--enable-feature=exemplar-storage'));
  assert.ok(prom.args.includes('--storage.tsdb.retention.time=2d'));
  // 설정(ConfigMap)을 고쳐 다시 올리면 재시작 없이(2일치 자료를 지우지 않고) 다시 읽는다
  assert.ok(prom.args.includes('--enable-feature=auto-reload-config'));
  assert.ok(prom.args.some((a) => a.startsWith('--config.auto-reload-interval=')));
  const cfg = of("ConfigMap", "prometheus-config").data["prometheus.yml"];
  const [scrape] = parseAllDocuments(cfg)[0].toJS().scrape_configs;
  assert.equal(scrape.kubernetes_sd_configs[0].role, 'pod');
  assert.equal(scrape.scrape_interval, '5s');
  const rl = scrape.relabel_configs;
  assert.ok(rl.some((r) => r.action === 'keep' && r.source_labels?.[0] === '__meta_kubernetes_pod_annotation_prometheus_io_scrape' && r.regex === 'true'));
  assert.ok(rl.some((r) => r.target_label === 'app' && r.source_labels?.[0] === '__meta_kubernetes_pod_label_app_kubernetes_io_name'));
  assert.ok(rl.some((r) => r.target_label === 'component' && r.source_labels?.[0] === '__meta_kubernetes_pod_label_app_kubernetes_io_component'));
  assert.ok(!rl.some((r) => r.target_label === 'service'), '지표의 service 라벨을 덮지 않는다');
});

test('[ASVS v5.0.0-13.2.2] Prometheus 권한은 파드 읽기뿐이고 Grafana는 토큰을 싣지 않는다', () => {
  const role = of('ClusterRole', 'prometheus-pods');
  assert.deepEqual(role.rules, [{ apiGroups: [''], resources: ['pods'], verbs: ['get', 'list', 'watch'] }]);
  assert.equal(of('Deployment', 'grafana').spec.template.spec.automountServiceAccountToken, false);
});

test('[ASVS v5.0.0-13.3.1] [ASVS v5.0.0-8.2.1] Grafana는 익명 보기만 열고 관리자 비밀번호는 Secret에서만 받으며 그 값은 매번 무작위다', () => {
  const g = of('Deployment', 'grafana').spec.template.spec.containers[0];
  const env = Object.fromEntries(g.env.map((e) => [e.name, e.value ?? e.valueFrom]));
  assert.equal(env.GF_AUTH_ANONYMOUS_ENABLED, 'true');
  assert.equal(env.GF_AUTH_ANONYMOUS_ORG_ROLE, 'Viewer');
  assert.equal(env.GF_AUTH_DISABLE_LOGIN_FORM, 'true');
  assert.deepEqual(env.GF_SECURITY_ADMIN_PASSWORD, { secretKeyRef: { name: 'grafana-admin', key: 'password' } });
  assert.ok(!obs.some((o) => o.kind === 'Secret'), '저장소의 매니페스트에 Secret 값을 두지 않는다');
  const a = grafanaAdminSecret();
  const b = grafanaAdminSecret();
  assert.equal(a.kind, 'Secret');
  assert.notEqual(a.stringData.password, b.stringData.password);
  assert.ok(a.stringData.password.length >= 32);
  // 저장소 매니페스트에 인라인 프로비저닝을 두지 않는다(원천은 deploy/platform/observability/grafana/provisioning/, ADR-0356 결정 2)
  assert.equal(of('ConfigMap', 'grafana-provisioning'), undefined);
});

const PROVISIONING = join(REPO, 'deploy', 'platform', 'observability', 'grafana', 'provisioning');
const yamlOf = (text) => parseAllDocuments(text)[0].toJS();

test('OPS-040 로컬 Grafana 프로비저닝 ConfigMap은 원천 파일에서 만들고, 시작 몫은 기본 조직 것만 싣는다', () => {
  const cm = grafanaProvisioningConfigMap(REPO);
  assert.equal(cm.kind, 'ConfigMap');
  assert.deepEqual([cm.metadata.name, cm.metadata.namespace], ['grafana-provisioning', 'observability']);
  // 전체는 원천 파일의 바이트 그대로(사본을 두지 않는다). 운영에만 있는 데이터 소스(datasources-platform.yaml)는 싣지 않는다
  assert.equal(cm.data['datasources.yaml'], readFileSync(join(PROVISIONING, 'datasources.yaml'), 'utf8'));
  assert.equal(cm.data['dashboards.yaml'], readFileSync(join(PROVISIONING, 'dashboards.yaml'), 'utf8'));
  assert.deepEqual(Object.keys(cm.data).sort(), ['dashboards.base.yaml', 'dashboards.yaml', 'datasources.base.yaml', 'datasources.yaml']);
  // 시작 몫(base): 빈 Grafana에는 제한 조직이 없으므로 기본 조직(1) 것만. 로컬 Prometheus 주소는 클러스터 안 주소
  const base = yamlOf(cm.data['datasources.base.yaml']).datasources;
  assert.deepEqual(base.map((x) => [x.uid, x.orgId, x.url]), [['prometheus', 1, 'http://prometheus.observability.svc:9090']]);
  // 전체에는 제한 조직(2)의 PostgreSQL 쿼리 문장이 있고, 비밀번호는 환경 변수를 가리키기만 한다
  const full = yamlOf(cm.data['datasources.yaml']).datasources;
  const pg = full.filter((x) => x.orgId !== 1);
  assert.deepEqual(pg.map((x) => [x.orgId, x.type]), [[2, 'grafana-postgresql-datasource']]);
  assert.match(pg[0].secureJsonData.password, /^\$__env\{[A-Z_]+\}$/);
  const providers = yamlOf(cm.data['dashboards.base.yaml']).providers;
  assert.ok(providers.length >= 1 && providers.every((p) => p.orgId === 1 && p.allowUiUpdates === false), JSON.stringify(providers));
  // 전체로 바꾸는 명령은 파드 안에서 ConfigMap 원본을 프로비저닝 자리로 복사한다
  const exec = grafanaFullProvisioningExecArgs();
  assert.deepEqual(exec.slice(0, 7), ['-n', 'observability', 'exec', 'deploy/grafana', '-c', 'grafana', '--']);
  assert.match(exec.at(-1), /cp \/etc\/peaket\/provisioning\/datasources\.yaml \/etc\/grafana\/provisioning\/datasources\//);
});

test('OPS-040 대시보드 ConfigMap 키는 <폴더>__<파일>이고 Grafana 파드의 펼치기가 같은 폴더로 되살린다', () => {
  const dashDir = join(REPO, 'deploy', 'local', 'dashboards');
  const files = readdirSync(dashDir, { withFileTypes: true }).filter((e) => e.isDirectory()).flatMap((e) => readdirSync(join(dashDir, e.name)).map((f) => `${e.name}/${f}`));
  assert.ok(files.length >= 13, files.join(','));
  const cm = dashboardsConfigMap(REPO);
  assert.equal(cm.metadata.name, 'grafana-dashboards');
  assert.deepEqual(Object.keys(cm.data).sort(), files.map((r) => r.replace('/', '__')).sort());
  for (const rel of files) assert.equal(cm.data[rel.replace('/', '__')], readFileSync(join(dashDir, rel), 'utf8'));
  // 폴더 밖 파일은 되살릴 수 없어 거절한다
  const root = mkdtempSync(join(tmpdir(), 'dash-cm-'));
  mkdirSync(join(root, 'deploy', 'local', 'dashboards', 'platform'), { recursive: true });
  writeFileSync(join(root, 'deploy', 'local', 'dashboards', 'loose.json'), '{}');
  assert.throws(() => dashboardsConfigMap(root), /loose\.json/);
  // 파드: 초기화 컨테이너가 ConfigMap 키의 '__' 앞을 폴더로 펼치고, 공급자 경로(/var/lib/grafana/dashboards/<폴더>)에 마운트한다
  const grafana = of('Deployment', 'grafana').spec.template.spec;
  const unpack = grafana.initContainers.find((c) => c.name === 'unpack');
  const script = unpack.command.at(-1);
  assert.match(script, /d="\$\{b%%__\*\}"/);
  assert.match(script, /cp "\$f" "\/work\/dashboards\/\$d\/\$\{b#\*__\}"/);
  assert.match(script, /datasources\.base\.yaml/);
  const mounts = Object.fromEntries(grafana.containers[0].volumeMounts.map((m) => [m.name, m.mountPath]));
  assert.equal(mounts.dashboards, '/var/lib/grafana/dashboards');
  const vols = Object.fromEntries(grafana.volumes.map((v) => [v.name, v]));
  assert.equal(vols['dashboards-src'].configMap.name, 'grafana-dashboards');
  assert.equal(vols['provisioning-src'].configMap.name, 'grafana-provisioning');
  for (const p of yamlOf(readFileSync(join(PROVISIONING, 'dashboards.yaml'), 'utf8')).providers) assert.match(p.options.path, /^\/var\/lib\/grafana\/dashboards\/[a-z0-9-]+$/);
});

test('NFR-011 공용 차트는 서비스·릴레이 파드의 관리 포트 /metrics에 수집 주석을 단다', async () => {
  const helm = await ensureTool('helm');
  const r = spawnSync(helm, ['template', 'rel', join(REPO, 'deploy', 'charts', 'peaket-service'), '--namespace', 'example',
    ...['name=example-svc', 'image.repository=peaket/example-svc', 'image.tag=local', 'env.PEAKET_ENV=local', 'outboxRelay.enabled=true'].flatMap((s) => ['--set', s])], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const objs = parseAllDocuments(r.stdout).map((d) => d.toJS()).filter(Boolean);
  const deps = objs.filter((o) => o.kind === 'Deployment');
  assert.ok(deps.length >= 1);
  for (const d of deps) {
    const ann = d.spec.template.metadata.annotations ?? {};
    const mgmt = d.spec.template.spec.containers[0].ports.find((p) => p.name === 'management').containerPort;
    assert.deepEqual([ann['prometheus.io/scrape'], ann['prometheus.io/port'], ann['prometheus.io/path']], ['true', String(mgmt), '/metrics'], d.metadata.name);
  }
});

// ---------------------------------------------------------------------------
// F-01-12-kind(V-T56 ⑤): 수집기를 따로 긁기, CI kind 단계 배치
// 정본: docs/verification.md V-T56 ⑤, docs/observability.md §1(294행)·§8, 계획 docs/review/plans/F-01-12-kind.md §4·§6.3.
// ---------------------------------------------------------------------------

/** Prometheus relabel 규칙 하나가 'telemetry-ingest'만 고르는가(Prometheus 정규식은 전체 일치라 앵커가 없어도 전체다) */
function selectsOnlyCollector(rule) {
  const regex = String(rule.regex ?? '');
  return regex === 'telemetry-ingest' || regex === '^telemetry-ingest$';
}

test('V-T56 ⑤ S3 로컬 Prometheus는 수집기를 따로 긁고 화면 앱 라벨을 지킨다', () => {
  const cm = of('ConfigMap', 'prometheus-config');
  assert.ok(cm, 'prometheus-config ConfigMap이 없다');
  const config = parseAllDocuments(cm.data['prometheus.yml'])[0].toJS();
  const jobs = config.scrape_configs ?? [];
  const tele = jobs.find((j) => j.job_name === 'telemetry-ingest');
  assert.ok(tele, 'prometheus.yml에 job_name telemetry-ingest가 없다');

  // ① 전용 일은 honor_labels를 켜 지표의 app 라벨을 지킨다
  assert.equal(tele.honor_labels, true, 'telemetry-ingest 일의 honor_labels');
  assert.equal(tele.scrape_interval, '5s', '긁기 간격');
  assert.equal(tele.kubernetes_sd_configs?.[0]?.role, 'pod', '파드 SD');

  // ② keep은 수집기 파드 라벨 하나만 고른다
  const keeps = (tele.relabel_configs ?? []).filter((r) => r.action === 'keep');
  assert.equal(keeps.length, 1, `telemetry-ingest 일의 keep은 하나다: ${JSON.stringify(keeps)}`);
  assert.deepEqual(keeps[0].source_labels, ['__meta_kubernetes_pod_label_app_kubernetes_io_name']);
  assert.ok(selectsOnlyCollector(keeps[0]), `keep 정규식이 수집기만 고르지 않는다: ${keeps[0].regex}`);

  // ③ pods 일은 수집기 파드를 버린다(같은 파드를 두 일이 긁으면 exported_app이 생긴다)
  const pods = jobs.find((j) => j.job_name === 'pods');
  assert.ok(pods, 'pods 일이 없다');
  const drops = (pods.relabel_configs ?? []).filter(
    (r) => r.action === 'drop' && (r.source_labels ?? []).includes('__meta_kubernetes_pod_label_app_kubernetes_io_name') && selectsOnlyCollector(r),
  );
  assert.ok(drops.length >= 1, 'pods 일이 수집기 파드를 drop하지 않는다');

  // ④ 새 일 말고는 honor_labels를 켜지 않는다
  for (const job of jobs) if (job.job_name !== 'telemetry-ingest') assert.ok(!job.honor_labels, `${job.job_name}: honor_labels를 켰다`);

  // ⑤ namespace·pod·component·app을 파드 라벨에서 옮긴다
  const targets = Object.fromEntries((tele.relabel_configs ?? []).filter((r) => r.action === 'replace' || !r.action).map((r) => [r.target_label, r.source_labels]));
  assert.deepEqual(targets.namespace, ['__meta_kubernetes_namespace']);
  assert.deepEqual(targets.pod, ['__meta_kubernetes_pod_name']);
  assert.deepEqual(targets.component, ['__meta_kubernetes_pod_label_app_kubernetes_io_component']);
  assert.deepEqual(targets.app, ['__meta_kubernetes_pod_label_app_kubernetes_io_name']);

  // ⑥ 기존 rule_files·경보 묶음(V-T55)은 그대로다
  assert.deepEqual(config.rule_files, ['/etc/prometheus/rules.yaml']);
  const groups = parseAllDocuments(cm.data['rules.yaml'])[0].toJS().groups ?? [];
  assert.ok(groups.some((g) => g.name === 'peaket-local-slo'), '기록 규칙 묶음 peaket-local-slo가 없어졌다');
  const alerts = groups.find((g) => g.name === 'peaket-local-alerts');
  assert.ok(alerts, '경보 묶음 peaket-local-alerts가 없어졌다');
  assert.equal((alerts.rules ?? []).length, 10, '로컬 경보는 열 가지다(V-T55 ①)');
  assert.ok((alerts.rules ?? []).every((r) => r.alert && !r.record), 'peaket-local-alerts에는 경보만 둔다');
});

/** ci-kind.yml에서 수집기 단계가 든 잡 하나와 그 잡의 run 글(단계 차례로 이어 붙인다). 잡을 나눈 뒤로 차례는 같은 잡 안에서만 뜻이 있다(FIX-ci-split) */
function ciKindRuns() {
  const wf = parseAllDocuments(readFileSync(join(REPO, '.github', 'workflows', 'ci-kind.yml'), 'utf8'))[0].toJS();
  const jobs = Object.values(wf.jobs ?? {}).filter((j) => (j.steps ?? []).some((s) => (s.run ?? '').includes('cluster.mjs telemetry-ingest')));
  assert.equal(jobs.length, 1, `수집기 단계가 든 잡이 하나가 아니다(${jobs.length})`);
  const steps = jobs[0].steps;
  const runs = (list) => list.map((s) => s.run ?? '').join('\n');
  return { job: jobs[0], steps, text: runs(steps), all: runs(Object.values(wf.jobs).flatMap((j) => j.steps ?? [])) };
}

const commandIndex = (text, command) => {
  const i = text.indexOf(command);
  assert.ok(i >= 0, `ci-kind.yml에 '${command}' 명령이 없다`);
  const after = text.slice(i + command.length);
  assert.match(after, /^[ \t]*(?:\r?\n|$)/, `ci-kind.yml의 '${command}' 뒤에 다른 글자가 붙었다(다른 명령인가?)`);
  return i;
};

test('V-T56 ⑤ S4 CI kind가 수집기 단계를 게이트웨이 뒤·메시 앞에 돈다', () => {
  const { job, steps, text, all } = ciKindRuns();
  // 차례: gateways < telemetry-ingest < telemetry-ingress.e2e.mjs < mesh-netpol
  const iGateways = commandIndex(text, 'cluster.mjs gateways');
  const iTelemetry = commandIndex(text, 'cluster.mjs telemetry-ingest');
  const iE2e = text.indexOf('telemetry-ingress.e2e.mjs');
  assert.ok(iE2e >= 0, 'ci-kind.yml에 telemetry-ingress.e2e.mjs가 없다');
  const iMesh = commandIndex(text, 'cluster.mjs mesh-netpol');
  assert.ok(iGateways < iTelemetry, `게이트웨이(${iGateways})가 수집기(${iTelemetry})보다 뒤에 있다`);
  assert.ok(iTelemetry < iE2e, `수집기(${iTelemetry})가 e2e(${iE2e})보다 뒤에 있다`);
  assert.ok(iE2e < iMesh, `e2e(${iE2e})가 메시(${iMesh})보다 뒤에 있다`);

  // 사이에 observability 네임스페이스 삭제가 없다
  const between = text.slice(iTelemetry, iMesh);
  assert.doesNotMatch(between, /delete\s+namespace\s+[^\n]*observability/, '수집기와 메시 단계 사이에 observability 삭제가 있다');

  // 두 단계는 조건 없이 돈다(if: 없음)
  const teleStep = steps.find((s) => (s.run ?? '').includes('cluster.mjs telemetry-ingest'));
  const e2eStep = steps.find((s) => (s.run ?? '').includes('telemetry-ingress.e2e.mjs'));
  assert.ok(teleStep, '수집기 배포 단계가 없다');
  assert.ok(e2eStep, '텔레메트리 e2e 단계가 없다');
  for (const [name, step] of [['수집기 배포', teleStep], ['텔레메트리 e2e', e2eStep]]) {
    assert.equal(step.if, undefined, `${name} 단계에 if:가 있다`);
    assert.equal(step['continue-on-error'], undefined, `${name} 단계가 실패를 삼킨다`);
  }

  // K5(브라우저)는 어느 잡에도 없고, 나눈 잡의 시간 한도는 60분이다(계획 FIX-ci-split §3. 나누기 전에는 F-02-8 f028 단계까지 115분)
  assert.ok(!all.includes('telemetry-browser.e2e.mjs'), 'CI에 K5 브라우저 단계를 넣었다(D-3)');
  assert.equal(job['timeout-minutes'], 60, '수집기 단계가 든 잡의 시간 한도는 60분이다');

  // 복구 절차가 두 명령을 담고, INF-010 ①이 ci-kind의 모든 명령을 대조한다
  const runbook = readFileSync(join(REPO, 'docs', 'runbooks', 'F-09-8-kind-nightly-recovery.md'), 'utf8');
  for (const c of ['cluster.mjs telemetry-ingest', 'telemetry-ingress.e2e.mjs']) assert.ok(runbook.includes(c), `복구 절차에 ${c}가 없다`);
  const check = spawnSync(process.execPath, ['--test', '--test-name-pattern=INF-010 ①', join(REPO, 'tools', 'local', 'kind-recovery.test.mjs')], { encoding: 'utf8', cwd: REPO });
  assert.equal(check.status, 0, `kind-recovery INF-010 ①: ${check.stdout}${check.stderr}`);
});

// ---------------------------------------------------------------------------
// F-01-5(INF-040): 로컬 Prometheus rule_files를 kind에서 실제로 확인하는 e2e
// 정본: docs/review/measurements/F-09-8-kind-recheck.md 'F-01-5 로컬 Prometheus rule_files', deploy/local/observability.yaml rules.yaml.
// ---------------------------------------------------------------------------

test('F-01-5 로컬 Prometheus 규칙 e2e는 /api/v1/rules를 조회해 rules.yaml의 두 묶음을 대조한다', () => {
  const src = readFileSync(join(REPO, 'tools', 'local', 'e2e', 'observability.e2e.mjs'), 'utf8');
  assert.ok(src.includes('/proxy/api/v1/rules'), 'observability.e2e.mjs가 Prometheus /api/v1/rules를 조회하지 않는다');
  for (const name of ['expectedLocalRules', 'checkPromRules']) assert.ok(src.includes(name), `observability.e2e.mjs가 ${name}을 쓰지 않는다`);
  // 기대값의 원천은 손으로 적지 않고 deploy/local/observability.yaml의 rules.yaml에서 읽는다
  const groups = parseAllDocuments(of('ConfigMap', 'prometheus-config').data['rules.yaml'])[0].toJS().groups;
  assert.deepEqual(groups.map((g) => g.name), ['peaket-local-slo', 'peaket-local-alerts']);
  assert.equal(groups[0].rules.filter((r) => r.record).length, 7, 'peaket-local-slo 기록 규칙 수');
  assert.equal(groups[1].rules.filter((r) => r.alert).length, 10, 'peaket-local-alerts 경보 수');
});
