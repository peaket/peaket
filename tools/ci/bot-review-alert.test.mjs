// 봇 표본 적재 작업자의 경보 둘(deploy/platform/observability/alerts/bot-review.yaml)의 정적 시험(BOT-080, FR-049).
// 묶음 BOT-080-t1의 BOT080-T1 ①을 F-11-2-bot-sample-metrics(F112M ④, INT-02)가 정본의 '계속 늘어남'·'지표 없음' 판정으로 고쳤다.
// 정본: docs/observability.md §5 '스트림 작업자 신호'(파티션마다 3분 기울기가 10분 동안 0보다 큼, 원하는 복제 수보다 긁힌 파드나 준비된 파드가 10분 적음,
// 둘 다 SEV3·kind hygiene, RB-34)·§8 허용 라벨(topic·partition, ADR-0450), docs/features/bot-defense.md §15, ADR-0406.
// 울리는 때와 울리지 않는 때는 합성 시계열 시험(deploy/platform/observability/test/bot-review.test.mjs, F112M ⑤·⑥)이 본다.
// 실행(저장소 뿌리): node --test tools/ci/bot-review-alert.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, parseAllDocuments } from 'yaml';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FILE = join(REPO, 'deploy', 'platform', 'observability', 'alerts', 'bot-review.yaml');
const RULE_DIRS = ['rules', 'alerts', 'mimir/rules'];

function ruleFile() {
  assert.ok(existsSync(FILE), '경보 규칙 파일이 없다: deploy/platform/observability/alerts/bot-review.yaml');
  const text = readFileSync(FILE, 'utf8');
  const docs = parseAllDocuments(text)
    .map((d) => d.toJS())
    .filter(Boolean);
  assert.equal(docs.length, 1, 'PrometheusRule 하나');
  const pr = docs[0];
  assert.equal(pr.apiVersion, 'monitoring.coreos.com/v1');
  assert.equal(pr.kind, 'PrometheusRule');
  assert.equal(pr.metadata.name, 'bot-review');
  assert.equal(pr.metadata.namespace, 'observability');
  const groups = pr.spec.groups ?? [];
  assert.equal(groups.length, 1, '규칙 묶음 하나');
  assert.equal(groups[0].name, 'bot-review');
  assert.equal(String(groups[0].interval), '30s', '평가 간격은 30초다');
  return { text, rules: groups[0].rules ?? [] };
}

/** 다른 규칙 파일(rules/·alerts/·mimir/rules/)의 경보 이름. 이 파일 자신은 뺀다 */
function elsewhere() {
  const names = new Set();
  for (const dir of RULE_DIRS) {
    const abs = join(REPO, 'deploy', 'platform', 'observability', dir);
    if (!existsSync(abs)) continue;
    for (const f of readdirSync(abs).filter((x) => /\.ya?ml$/.test(x))) {
      if (join(abs, f) === FILE) continue;
      for (const d of parseAllDocuments(readFileSync(join(abs, f), 'utf8'))
        .map((x) => x.toJS())
        .filter(Boolean)) {
        for (const g of d?.spec?.groups ?? d?.groups ?? []) for (const r of g.rules ?? []) if (r.alert) names.add(r.alert);
      }
    }
  }
  return names;
}

const oneLine = (expr) => String(expr).replace(/\s+/g, ' ').trim();

test('BOT080-T1 ① F112M ④ 경보는 파티션마다 10분 계속 늘어남과 10분 긁히지 않거나 준비되지 않음 둘이고, 모두 SEV3 hygiene이며 런북·대시보드를 가리킨다', () => {
  const { text, rules } = ruleFile();
  assert.deepEqual(
    rules.map((r) => [r.alert, oneLine(r.expr), String(r.for)]),
    [
      ['bot_sample_ingest_lag_high', 'deriv(max by (topic, partition) (stream_consumer_lag_records{worker="ops-svc-bot-sample"})[3m:30s]) > 0', '10m'],
      [
        'bot_sample_ingest_metrics_missing',
        'max(kube_deployment_spec_replicas{deployment="ops-svc-bot-sample"}) > (sum(up{app="ops-svc-bot-sample"}) or vector(0))' +
          ' or max(kube_deployment_spec_replicas{deployment="ops-svc-bot-sample"})' +
          ' > (max(kube_deployment_status_replicas_available{deployment="ops-svc-bot-sample"}) or vector(0))',
        '10m',
      ],
    ],
  );
  for (const alert of rules) {
    assert.deepEqual(alert.labels, { severity: 'sev3', kind: 'hygiene' }, alert.alert);
    for (const key of ['summary', 'description', 'runbook_url', 'dashboard_url']) {
      assert.ok(typeof alert.annotations?.[key] === 'string' && alert.annotations[key].trim() !== '', `${alert.alert} 주석 ${key}`);
    }
    assert.equal(alert.annotations.runbook_url, 'https://github.com/peaket/peaket/blob/develop/docs/runbooks/RB-34.md', '런북은 RB-34(스트림 작업자 복구)다');
    assert.equal(alert.annotations.dashboard_url, '/d/peaket-observability-pipeline', '대시보드는 관측 파이프라인이다');
    // worker는 §8 허용 라벨이 아니다: 식의 거르개로만 쓰고 묶기·주석에는 쓰지 않는다. absent()만 쓰면 배포 전에 늘 울린다
    const all = `${alert.expr}\n${Object.values(alert.annotations).join('\n')}`;
    assert.doesNotMatch(all, /\b(?:by|on|without|ignoring)\s*\([^)]*\bworker\b/, `${alert.alert}: worker로 묶는다`);
    assert.doesNotMatch(all, /\$labels\.worker/, `${alert.alert}: 주석이 worker 라벨을 읽는다`);
    assert.doesNotMatch(all, /\babsent(?:_over_time)?\s*\(/, `${alert.alert}: absent()를 쓴다`);
  }

  // 다른 규칙 파일과 경보 이름이 겹치지 않는다
  const other = elsewhere();
  for (const name of rules.map((r) => r.alert)) assert.ok(!other.has(name), `${name}이 다른 규칙 파일에도 있다`);
  // 경보 파일에 자격 증명·토큰 값을 두지 않는다
  assert.doesNotMatch(text, /(password|passwd|secret|token|api[_-]?key)\s*[:=]\s*['"]?[A-Za-z0-9+/_=-]{8,}/i);
});

test('F112M ④ 규칙이 읽는 작업자 이름·Deployment 이름·지표 이름이 코드와 배포 값의 것과 같다', () => {
  // 글자가 하나라도 다르면 계열이 하나도 맞지 않아 경보가 조용히 죽는다
  const exprs = ruleFile().rules.map((r) => String(r.expr)).join('\n');
  const valuesOf = (label) => [...new Set([...exprs.matchAll(new RegExp(`\\b${label}="([^"]+)"`, 'g'))].map((m) => m[1]))];
  const worker = /export const BOT_SAMPLE_WORKER\s*=\s*'([^']+)'/.exec(readFileSync(join(REPO, 'services/ops-svc/src/bot-sample-worker.ts'), 'utf8'))?.[1];
  assert.deepEqual(valuesOf('worker'), [worker]);
  const deployment = parse(readFileSync(join(REPO, 'deploy/workloads/ops-svc-bot-sample/values.yaml'), 'utf8')).name;
  assert.deepEqual(valuesOf('deployment'), [deployment]);
  // up의 app은 PodMonitor가 파드 이름표(app.kubernetes.io/name = 배포 값 name)에서 옮긴 것이다(F112M ③)
  assert.deepEqual(valuesOf('app'), [deployment]);
  // 밀림 계열은 파티션의 첫 레코드 뒤에야 생긴다. 있고 없음으로 판단하면 새 사건이 없는 건강한 작업자에게 울린다(§5)
  const missing = ruleFile().rules.find((r) => r.alert === 'bot_sample_ingest_metrics_missing');
  assert.ok(missing, 'bot_sample_ingest_metrics_missing 경보가 없다');
  assert.doesNotMatch(String(missing.expr), /stream_consumer_lag_records/);
  assert.ok(readFileSync(join(REPO, 'packages/platform/src/batch-consumer.ts'), 'utf8').includes("name: 'stream_consumer_lag_records'"), '플랫폼이 이 이름의 지표를 내지 않는다');
});
