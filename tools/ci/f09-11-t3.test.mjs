// F-09-11 배포 직전 준비(T3, OPS-440) 정적 시험.
// 카나리 분석 템플릿 적용 Application, 리더 인지 롤링·그림자 배포 값, 분석·그림자 경보와 런북이
// 서로 이어지는지 본다. 클러스터·Argo 실행·Prometheus 응답·Docker 없이 파일만 읽는다.
// 실행(저장소 루트): node --test tools/ci/f09-11-t3.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { parse as parseYaml, parseAllDocuments } from 'yaml';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => readFileSync(join(REPO, ...rel.split('/')), 'utf8');
const exists = (rel) => existsSync(join(REPO, ...rel.split('/')));
const yaml = (rel) => parseYaml(read(rel));
const yamlDocs = (rel) => parseAllDocuments(read(rel)).map((d) => d.toJS()).filter(Boolean);

test('OPS-440 ⑧ 카나리 분석 Application은 생성 템플릿만 적용하고 정책과 생성물이 같다', () => {
  const appRel = 'deploy/platform/argo-rollouts/analysis-application.yaml';
  assert.ok(exists(appRel), `분석 Application이 없다: ${appRel}`);
  const app = yaml(appRel);
  assert.equal(app.apiVersion, 'argoproj.io/v1alpha1');
  assert.equal(app.kind, 'Application');
  assert.equal(app.metadata?.namespace, 'argocd');
  assert.equal(app.spec?.project, 'peaket-platform');
  assert.equal(app.spec?.destination?.server, 'https://kubernetes.default.svc');
  assert.deepEqual(app.spec?.syncPolicy?.automated, { prune: true, selfHeal: true });
  assert.ok((app.spec?.syncPolicy?.syncOptions ?? []).includes('CreateNamespace=true'));
  assert.equal(app.spec?.source?.path, 'deploy/platform/argo-rollouts');
  // 같은 폴더의 values.yaml·application.yaml은 적용하지 않는다(RV0911-07)
  assert.equal(app.spec?.source?.directory?.include, 'analysis-templates.yaml');

  const templates = yamlDocs('deploy/platform/argo-rollouts/analysis-templates.yaml');
  assert.equal(templates.length, 3, 'ClusterAnalysisTemplate 셋');
  const names = templates.map((t) => t.metadata?.name).sort();
  assert.deepEqual(names, ['peaket-canary-error-ratio', 'peaket-canary-event-loop', 'peaket-canary-latency']);
  for (const template of templates) {
    assert.equal(template.kind, 'ClusterAnalysisTemplate');
    assert.equal(template.spec?.metrics?.[0]?.count, 2);
    assert.equal(template.spec?.metrics?.[0]?.interval, '1m');
    assert.equal(template.spec?.metrics?.[0]?.failureLimit, 1);
  }

  // 생성 파일은 도구가 만든 것과 같아야 한다. 손으로 고치면 여기서 멈춘다.
  const generated = spawnSync(process.execPath, ['tools/ci/canary-analysis.mjs', '--check'], { cwd: REPO, encoding: 'utf8' });
  assert.equal(generated.status, 0, `canary-analysis --check 실패: ${generated.stderr || generated.stdout}`);
});

test('OPS-440 ⑨ 리더 인지 롤링·그림자 배포 값은 정족수·순차 재시작·읽기 전용 경계를 지킨다', () => {
  const leaderRel = 'deploy/workloads/admission-ctrl/values.yaml';
  assert.ok(exists(leaderRel), `admission-ctrl 값이 없다: ${leaderRel}`);
  const leader = yaml(leaderRel);
  assert.equal(leader.name, 'admission-ctrl');
  assert.equal(leader.service?.replicas, 3, '리더 1 + 대기 2');
  assert.deepEqual(leader.service?.rollingUpdate, { enabled: true, maxUnavailable: 1, maxSurge: 0 }, '순차 재시작');
  assert.deepEqual(leader.service?.pdb, { enabled: true, minAvailable: 2 }, '정족수 2');
  assert.equal(leader.leaderLease, undefined, 'Lease RBAC는 F-09-8 몫이라 값에 없다');
  // F-02-8(ADR-0102): 일반 Service <name>은 앱 포트 8080만 열고, 제어 포트 50061은 extraPorts에 없다.
  // 제어 포트는 <name>-control 헤드리스 Service(service.control, leaderOnly)와 컨테이너 control 포트에만 있다.
  assert.equal(leader.service?.port, 8080, '일반 Service는 앱 포트 8080만 연다');
  assert.equal((leader.service?.extraPorts ?? []).some((entry) => Number(entry?.port) === 50061 || entry?.name === 'control'), false, '제어 포트 50061·control은 일반 Service의 extraPorts에 열지 않는다');
  assert.deepEqual(leader.service?.control, { enabled: true, port: 50061, leaderOnly: true }, '제어 포트 50061은 service.control로 리더 전용 <name>-control Service에 연다');

  const shadowRel = 'deploy/workloads/admission-ctrl-shadow/values.yaml';
  assert.ok(exists(shadowRel), `그림자 값이 없다: ${shadowRel}`);
  const shadow = yaml(shadowRel);
  assert.equal(shadow.name, 'admission-ctrl-shadow');
  assert.equal(shadow.worker?.enabled, true, '앱 포트·Service 없는 작업자 모드');
  assert.equal(shadow.service?.replicas, 1, '그림자는 복제 1');
  assert.equal(shadow.leaderLease, undefined, '그림자는 Lease에 참여하지 않는다(Lease RBAC도 없다)');
  assert.equal(shadow.secretEnvFrom, 'admission-ctrl-shadow-secrets', '리더와 다른 Secret');
  assert.notEqual(shadow.secretEnvFrom, leader.secretEnvFrom, '리더 Secret을 쓰지 않는다');
  assert.equal(shadow.service?.env?.PEAKET_ADMISSION_SHADOW, '1', '그림자 모드');
  assert.ok(shadow.service?.env?.PEAKET_PROMETHEUS_URL, 'Prometheus 주소');

  const egress = shadow.service?.networkPolicy?.egress?.internal ?? [];
  assert.ok(egress.some((rule) => (rule.ports ?? []).includes(6379) && (rule.namespaces ?? []).length > 0), 'Redis 목적지를 namespace로 좁힌다');
  assert.ok(egress.some((rule) => (rule.ports ?? []).includes(9090) && (rule.namespaces ?? []).length > 0), 'Prometheus 목적지를 namespace로 좁힌다');
  assert.equal(JSON.stringify(egress).includes('0.0.0.0/0'), false, '전체 대역을 열지 않는다');

  const values = yaml('deploy/platform/argo-rollouts/values.yaml');
  assert.equal(values.controller?.metrics?.enabled, true, '롤아웃 컨트롤러 지표');
  assert.equal(values.controller?.metrics?.serviceMonitor?.enabled, true, 'ServiceMonitor로 긁는다');
});

test('OPS-440 ⑩ 분석 실패·판정 불가·그림자 불일치 경보는 RB-23 런북으로 이어진다', () => {
  const alertRel = 'deploy/platform/observability/alerts/argo-rollouts.yaml';
  assert.ok(exists(alertRel), `경보 파일이 없다: ${alertRel}`);
  const rule = yaml(alertRel);
  const alerts = new Map((rule.spec?.groups ?? []).flatMap((g) => g.rules ?? []).map((r) => [r.alert, r]));
  for (const [name, severity, forValue] of [
    ['peaket_canary_analysis_failed', 'sev2', '0m'],
    ['peaket_canary_analysis_inconclusive', 'sev3', '5m'],
    ['admission_shadow_diverged', 'sev3', '10m'],
  ]) {
    const alert = alerts.get(name);
    assert.ok(alert, `경보 ${name}`);
    assert.equal(alert.labels?.severity, severity, `${name}: 심각도`);
    assert.equal(alert.for, forValue, `${name}: 지속 시간`);
    assert.ok(alert.annotations?.summary, `${name}: summary`);
    assert.ok(alert.annotations?.dashboard_url, `${name}: dashboard_url`);
    assert.match(String(alert.annotations?.runbook_url ?? ''), /RB-23\.md/, `${name}: RB-23 런북 링크`);
  }

  const runbook = read('docs/runbooks/RB-23.md');
  assert.match(runbook, /## 그림자 목표 불일치/, 'RB-23 그림자 절');
  assert.match(runbook, /admission_shadow_diff/, 'RB-23 그림자 지표');
  assert.match(runbook, /admission-ctrl-shadow-secrets/, 'RB-23 읽기 전용 Redis Secret');
  assert.match(runbook, /ZRANGE/, 'RB-23 activeEvents 읽기 명령');
  assert.match(runbook, /승격을 멈추/, 'RB-23 승격 중단');
});
