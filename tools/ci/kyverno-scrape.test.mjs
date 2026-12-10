// F011C ⑫ Kyverno 이미지 입장 검증 지표 긁기 정적 시험(F-01-11-close 계획 §3.4·§4).
// 정본: docs/observability.md §4 '긁기·평가·알림 간격'(15초), §5 SEV2 '이미지 입장 검증 오류'(RB-27),
//       docs/runbooks/RB-27.md, ADR-0054. 계획 §3.4: Kyverno 1.20 admission controller의
//       kyverno_image_validating_policy_results_total{execution_cause="admission_request",result="error"}를 긁는 ServiceMonitor.
// ⑬ kind 확인(T2)이 실제 포트 이름을 고정한다. 이 시험은 계획값 metrics-port·/metrics·15초와 namespace/selector를 본다.
// 실행(저장소 뿌리): node --test tools/ci/kyverno-scrape.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAllDocuments } from 'yaml';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCRAPE = join(REPO, 'deploy', 'platform', 'observability', 'prometheus', 'scrape-kyverno.yaml');
const RULES = join(REPO, 'deploy', 'platform', 'observability', 'alerts', 'ops-140.yaml');
const ALERT_CHECK = join(REPO, 'tools', 'ci', 'alert-check.mjs');
const METRIC = 'kyverno_image_validating_policy_results_total';

test('F011C ⑫-1 scrape-kyverno.yaml은 kyverno 네임스페이스 admission-controller를 15초마다 /metrics에서 긁는다', () => {
  assert.ok(existsSync(SCRAPE), 'deploy/platform/observability/prometheus/scrape-kyverno.yaml이 없다');
  const docs = parseAllDocuments(readFileSync(SCRAPE, 'utf8'))
    .map((d) => d.toJS())
    .filter(Boolean);
  assert.equal(docs.length, 1, `문서 수 ${docs.length}`);
  const sm = docs[0];
  assert.equal(sm.apiVersion, 'monitoring.coreos.com/v1');
  assert.equal(sm.kind, 'ServiceMonitor');
  // 규칙 파일과 함께 두는 자리는 관측 네임스페이스다(다른 scrape-*.yaml과 같다). 대상은 kyverno 네임스페이스다
  assert.ok(['observability', 'kyverno'].includes(sm.metadata?.namespace), `namespace ${sm.metadata?.namespace}`);
  assert.equal(sm.metadata?.labels?.['app.kubernetes.io/part-of'], 'peaket');
  assert.deepEqual(sm.spec?.namespaceSelector?.matchNames, ['kyverno']);
  assert.equal(sm.spec?.selector?.matchLabels?.['app.kubernetes.io/component'], 'admission-controller');
  if (sm.spec?.selector?.matchLabels?.['app.kubernetes.io/name'] !== undefined) {
    assert.equal(sm.spec.selector.matchLabels['app.kubernetes.io/name'], 'kyverno');
  }
  assert.equal((sm.spec?.endpoints ?? []).length, 1, 'endpoint 하나');
  const ep = sm.spec.endpoints[0];
  assert.equal(ep.port, 'metrics-port');
  assert.equal(ep.path, '/metrics');
  assert.equal(ep.interval, '15s');
  // 규칙이 읽는 result·execution_cause 라벨을 떼지 않는다
  for (const r of ep.metricRelabelings ?? []) assert.notEqual(r.action, 'labeldrop', '지표 라벨을 떼면 규칙이 못 읽는다');
  assert.doesNotMatch(readFileSync(SCRAPE, 'utf8'), /(password|passwd|secret|token|api[_-]?key)\s*[:=]\s*['"]?[A-Za-z0-9+/_=-]{8,}/i);
});

test('F011C ⑫-2 이미지 입장 검증 규칙이 scrape의 지표 이름과 result=error·execution_cause=admission_request를 쓴다', () => {
  const docs = parseAllDocuments(readFileSync(RULES, 'utf8'))
    .map((d) => d.toJS())
    .filter(Boolean);
  const groups = docs.flatMap((d) => d?.spec?.groups ?? []);
  const rule = groups.flatMap((g) => g.rules ?? []).find((r) => r.alert === 'image_admission_verification_error_high');
  assert.ok(rule, 'image_admission_verification_error_high 규칙이 없다');
  const expr = String(rule.expr);
  assert.ok(expr.includes(METRIC), `지표 이름이 없다: ${expr}`);
  assert.match(expr, /execution_cause="admission_request"/);
  assert.match(expr, /result="error"/);
  // fail은 정상 거절이라 분자에 넣지 않는다
  assert.doesNotMatch(expr, /result="fail"/);
  // 5분 창이 차면 바로 울린다(계획 §3.4 for 0m). for 5m이면 5분에 pending이라 ⑪ 합성 시험이 실패한다
  assert.ok(rule.for === undefined || /^0[smh]?$/.test(String(rule.for)), `for ${rule.for}`);
});

test('F011C ⑫-3 정적 alert-check가 0이다', () => {
  const r = spawnSync(process.execPath, [ALERT_CHECK], { encoding: 'utf8', cwd: REPO });
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
});
