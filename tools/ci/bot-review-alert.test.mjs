// 봇 표본 적재 지연 경보(deploy/platform/observability/alerts/bot-review.yaml)의 정적 시험(묶음 BOT-080-t1, BOT080-T1 ①).
// 정본: docs/observability.md §5 '스트림 작업자 신호'(소비 밀림이 10분 이어지면 SEV3·kind hygiene, RB-34),
// docs/features/bot-defense.md §13, ADR-0406, 계획 docs/review/plans/BOT-080-t1-2026-12-07.md §1.1.
// - 묶음 bot-review 하나·평가 30초·경보 bot_sample_ingest_lag_high 하나
// - 식은 플랫폼의 stream_consumer_lag_records{worker="ops-svc-bot-sample"}가 0보다 큰 상태를 max로 본다
// - for 10m, severity sev3, kind hygiene, runbook RB-34, 대시보드 /d/peaket-observability-pipeline
// - 다른 규칙 파일과 경보 이름이 겹치지 않고, 파일에 자격 증명 글자가 없다
// 실행(저장소 뿌리): node --test tools/ci/bot-review-alert.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAllDocuments } from 'yaml';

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

test('BOT080-T1 ① 적재 지연 경보는 ops-svc-bot-sample 작업자의 소비 밀림이 10분 이어지면 SEV3이고 런북·대시보드를 가리킨다', () => {
  const { text, rules } = ruleFile();
  assert.deepEqual(
    rules.map((r) => r.alert),
    ['bot_sample_ingest_lag_high'],
    '경보는 bot_sample_ingest_lag_high 하나다',
  );
  const alert = rules[0];
  assert.equal(alert.expr, 'max(stream_consumer_lag_records{worker="ops-svc-bot-sample"}) > 0', '적재 지연 식');
  assert.equal(String(alert.for), '10m', '10분 이어지면 울린다');
  assert.equal(alert.labels?.severity, 'sev3', 'SEV3');
  assert.equal(alert.labels?.kind, 'hygiene', 'kind hygiene');
  for (const key of ['summary', 'runbook_url', 'dashboard_url']) {
    assert.ok(typeof alert.annotations?.[key] === 'string' && alert.annotations[key].trim() !== '', `주석 ${key}`);
  }
  assert.match(alert.annotations.runbook_url, /RB-34/, '런북은 RB-34(스트림 작업자 복구)다');
  assert.match(alert.annotations.runbook_url, /^https:\/\/github\.com\/peaket\/peaket\/blob\/develop\/docs\//, 'runbook_url은 정본 문서를 가리킨다');
  assert.equal(alert.annotations.dashboard_url, '/d/peaket-observability-pipeline', '대시보드는 관측 파이프라인이다');

  // 다른 규칙 파일과 경보 이름이 겹치지 않는다
  const other = elsewhere();
  for (const name of rules.map((r) => r.alert)) assert.ok(!other.has(name), `${name}이 다른 규칙 파일에도 있다`);
  // 경보 파일에 자격 증명·토큰 값을 두지 않는다
  assert.doesNotMatch(text, /(password|passwd|secret|token|api[_-]?key)\s*[:=]\s*['"]?[A-Za-z0-9+/_=-]{8,}/i);
});
