// F-01-5 로컬 Prometheus rule_files의 Prometheus /api/v1/rules 대조 도우미 시험(INF-040).
// 정본: deploy/local/observability.yaml의 prometheus-config ConfigMap(rules.yaml), docs/review/measurements/F-09-8-kind-recheck.md.
// 실행(저장소 뿌리): node --test tools/local/observability-rules.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPromRules, expectedLocalRules } from './observability.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const OBSERVABILITY = readFileSync(join(REPO, 'deploy', 'local', 'observability.yaml'), 'utf8');
const NOW = Date.parse('2026-12-16T00:00:00Z');
const FRESH = '2026-12-15T23:59:30Z';

function responseOf(expected) {
  return {
    status: 'success',
    data: {
      groups: expected.groups.map((g) => ({
        name: g.name,
        interval: g.intervalSeconds,
        rules: g.rules.map((r) => ({ type: r.type, name: r.name, labels: r.labels, health: 'ok', lastError: '', lastEvaluation: FRESH })),
      })),
    },
  };
}

test('F-01-5 로컬 규칙 대조 도우미: expectedLocalRules는 rules.yaml의 두 묶음과 기대 규칙·경보 수를 읽는다', () => {
  const expected = expectedLocalRules(OBSERVABILITY);
  assert.deepEqual(expected.groups.map((g) => [g.name, g.intervalSeconds]), [['peaket-local-slo', 5], ['peaket-local-alerts', 30]]);
  assert.deepEqual(expected.counts, { recording: 7, alerting: 10 });
  assert.equal(expected.groups.flatMap((g) => g.rules).length, 17);
  const slo = expected.groups[0];
  assert.ok(slo.rules.some((r) => r.type === 'recording' && r.name === 'peaket:slo_error_budget:ratio' && r.labels.journey === 'hold'));
  assert.ok(slo.rules.some((r) => r.type === 'recording' && r.name === 'peaket:admission:downstream_p99_seconds:30s'));
  const alerts = expected.groups[1];
  assert.ok(alerts.rules.some((r) => r.type === 'alerting' && r.name === 'payment_pg_throttled_first' && r.labels.severity === 'sev2'));
  assert.ok(alerts.rules.every((r) => r.type === 'alerting'));
  assert.throws(() => expectedLocalRules('apiVersion: v1\nkind: ConfigMap\nmetadata: { name: other }\n'), /prometheus-config/);
});

test('F-01-5 로컬 규칙 대조 도우미: checkPromRules는 rules.yaml의 모든 규칙이 health ok이고 최근 평가되면 빈 문제 목록을 돌려준다', () => {
  const expected = expectedLocalRules(OBSERVABILITY);
  const response = responseOf(expected);
  assert.deepEqual(checkPromRules(response, expected, { nowMs: NOW, maxAgeMs: 120_000 }), []);
});

test('F-01-5 로컬 규칙 대조 도우미: checkPromRules는 빠진 묶음·규칙, 기대 밖 규칙, 간격·health·평가 시각 어긋남을 잡는다', () => {
  const expected = expectedLocalRules(OBSERVABILITY);
  const base = () => responseOf(expected);
  const problems = (mutate) => {
    const r = base();
    mutate(r);
    return checkPromRules(r, expected, { nowMs: NOW, maxAgeMs: 120_000 });
  };
  assert.ok(problems((r) => { r.status = 'error'; }).some((p) => p.includes('status')));
  assert.ok(problems((r) => { r.data.groups = r.data.groups.filter((g) => g.name !== 'peaket-local-alerts'); }).some((p) => p.includes('peaket-local-alerts')));
  assert.ok(problems((r) => { r.data.groups[0].rules.pop(); }).some((p) => p.includes('peaket-local-slo') && p.includes('규칙')));
  assert.ok(problems((r) => { r.data.groups[0].rules.push({ type: 'recording', name: 'peaket:extra', labels: {}, health: 'ok', lastEvaluation: FRESH }); }).some((p) => p.includes('peaket:extra')));
  assert.ok(problems((r) => { r.data.groups[0].interval = 6; }).some((p) => p.includes('평가 간격')));
  assert.ok(problems((r) => { r.data.groups[0].rules[0].health = 'err'; r.data.groups[0].rules[0].lastError = 'bad expr'; }).some((p) => p.includes('health')));
  assert.ok(problems((r) => { r.data.groups[0].rules[0].lastEvaluation = '2026-12-15T23:50:00Z'; }).some((p) => p.includes('낡았다')));
  assert.ok(problems((r) => { r.data.groups[0].rules[0].lastEvaluation = '0001-01-01T00:00:00Z'; }).some((p) => p.includes('lastEvaluation')));
  assert.ok(problems((r) => { r.data.groups.push({ name: 'extra-group', interval: 5, rules: [] }); }).some((p) => p.includes('extra-group')));
});
