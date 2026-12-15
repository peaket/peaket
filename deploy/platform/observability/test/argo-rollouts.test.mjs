// 카나리 롤아웃 중단 경보(F-09-11-canary-abort-2026-12-16, F0911C ⑦, RV0911-19)의 정적·합성 시계열 시험.
// 정본: docs/observability.md §5 '변경 신호'(카나리 자동 중단·경보 규칙 검사), docs/verification.md §2.7,
//   docs/devops.md §6.2, docs/runbooks/RB-23.md, docs/lanes/lane1-cleanup.md RV0911-19.
// 계획: docs/review/plans/F-09-11-canary-abort-2026-12-16.md.
// 같은 폴더의 argo-rollouts.test.yaml을 임시 저장소에서 실행기(node tools/ci/prom-rules.mjs test --root <임시>)로 돌린다.
// promtool은 실행기가 고정 이미지로 부르거나(PEAKET_PROMTOOL이 없을 때) PEAKET_PROMTOOL 실행 파일로 돌린다.
// Docker도 PEAKET_PROMTOOL도 없으면 실행기가 2를 내고 이 시험은 실패한다(못 돌린 것을 통과로 내지 않는다).
// 실행(저장소 뿌리): node --test deploy/platform/observability/test/argo-rollouts.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, parseAllDocuments, stringify } from 'yaml';
import { tempDir } from '../../../../tools/ci/git-fixture.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..', '..', '..');
const RUNNER = join(REPO, 'tools', 'ci', 'prom-rules.mjs');
const OBS = 'deploy/platform/observability';
const TEST_DIR = `${OBS}/test`;
const FILE = 'argo-rollouts.test.yaml';
const RULE_FILE = `${OBS}/alerts/argo-rollouts.yaml`;
const LOCAL_OBS = 'deploy/local/observability.yaml';
const DOC = 'docs/observability.md';

const NEW_ALERT = 'peaket_canary_rollout_aborted';
const EXISTING_ALERTS = [
  ['peaket_canary_analysis_failed', 'sev2', 'cause', '0m', /analysis_run_phase\{phase="Failed"\}\s*==\s*1/],
  ['peaket_canary_analysis_inconclusive', 'sev3', 'cause', '5m', /analysis_run_phase\{phase="Inconclusive"\}\s*==\s*1/],
  ['admission_shadow_diverged', 'sev3', 'cause', '10m', /admission_shadow_diff\s*>\s*0/],
];

const read = (rel) => {
  assert.ok(existsSync(join(REPO, rel)), `${rel}이 없다`);
  return readFileSync(join(REPO, rel), 'utf8');
};

/** 규칙 파일(PrometheusRule)의 묶음 목록 */
function ruleGroups() {
  const docs = parseAllDocuments(read(RULE_FILE));
  for (const d of docs) assert.deepEqual(d.errors, [], `${RULE_FILE}: YAML을 읽지 못했다`);
  const values = docs.map((d) => d.toJS()).filter((v) => v !== null && v !== undefined);
  assert.equal(values.length, 1, `${RULE_FILE}: YAML 문서 하나`);
  assert.equal(values[0].apiVersion, 'monitoring.coreos.com/v1', `${RULE_FILE}: apiVersion`);
  assert.equal(values[0].kind, 'PrometheusRule', `${RULE_FILE}: kind`);
  assert.equal(values[0].metadata?.name, 'argo-rollouts', `${RULE_FILE}: metadata.name`);
  assert.equal(values[0].metadata?.namespace, 'observability', `${RULE_FILE}: metadata.namespace`);
  const groups = values[0].spec?.groups;
  assert.ok(Array.isArray(groups) && groups.length === 1, `${RULE_FILE}: 묶음 하나`);
  assert.equal(groups[0].name, 'argo-rollouts', `${RULE_FILE}: 묶음 이름`);
  assert.equal(String(groups[0].interval), '30s', `${RULE_FILE}: 평가 간격`);
  return groups[0].rules ?? [];
}

function runner(...args) {
  const r = spawnSync(process.execPath, [RUNNER, ...args], { encoding: 'utf8', cwd: REPO });
  return { status: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}
const blocked = (out) => out.split(/\r?\n/).filter((l) => l.startsWith('막음:'));

function fixture() {
  const root = tempDir('argo-rollouts-rules-');
  cpSync(join(REPO, OBS), join(root, OBS), { recursive: true });
  mkdirSync(join(root, 'deploy/local'), { recursive: true });
  cpSync(join(REPO, LOCAL_OBS), join(root, LOCAL_OBS));
  rmSync(join(root, TEST_DIR), { recursive: true, force: true });
  mkdirSync(join(root, TEST_DIR), { recursive: true });
  return root;
}

function runGroups(prefix, expectedGroups) {
  const spec = parse(read(`${TEST_DIR}/${FILE}`));
  assert.equal(spec.evaluation_interval, '30s', `${FILE}의 evaluation_interval`);
  assert.deepEqual(spec.rule_files, [RULE_FILE], `${FILE}의 rule_files`);
  read(RULE_FILE);
  const tests = (spec.tests ?? []).filter((t) => typeof t.name === 'string' && t.name.startsWith(prefix));
  assert.equal(tests.length, expectedGroups, `${prefix} 묶음 수(0개 실행을 통과로 내지 않는다)`);
  tests.forEach((t) => assert.ok((t.promql_expr_test ?? []).length >= 1, `${t.name}에 단언이 없다`));
  const root = fixture();
  writeFileSync(join(root, TEST_DIR, FILE), stringify({ ...spec, tests }, { lineWidth: 0 }));
  const r = runner('test', '--root', root);
  assert.equal(r.status, 0, `${r.out}\n(promtool 준비: PEAKET_PROMTOOL에 promtool 실행 파일 경로를 주거나 Docker를 쓴다)`);
  assert.deepEqual(blocked(r.out), []);
}

test('F0911C ⑦ 카나리 롤아웃 중단 경보는 RolloutAborted 증가를 5분 창으로 보고 SEV2·cause·RB-23이며 기존 경보 셋을 그대로 둔다', () => {
  const rules = ruleGroups();
  const by = (name) => {
    const hits = rules.filter((r) => r.alert === name);
    assert.equal(hits.length, 1, `${RULE_FILE}: 경보 ${name}이 하나가 아니다(${hits.length})`);
    return hits[0];
  };
  assert.deepEqual(
    rules.filter((r) => r.alert).map((r) => r.alert).sort(),
    [...EXISTING_ALERTS.map(([n]) => n), NEW_ALERT].sort(),
    `${RULE_FILE}: 경보 이름 집합`,
  );

  const r = by(NEW_ALERT);
  assert.equal(
    String(r.expr).replace(/\s+/g, ' ').trim(),
    'increase(rollout_events_total{reason=~"RolloutAborted.*"}[5m]) > 0',
    `${NEW_ALERT}: 식`,
  );
  assert.equal(String(r.for), '0m', `${NEW_ALERT}: 즉시`);
  assert.deepEqual(r.labels, { severity: 'sev2', kind: 'cause' }, `${NEW_ALERT}: 라벨`);
  // 집계하지 않아 원천 라벨(namespace·name·type·reason)이 경보에 남고, 허용 밖 라벨을 by/without에 쓰지 않는다
  assert.doesNotMatch(String(r.expr), /\b(sum|by|without)\s*\(/, `${NEW_ALERT}: sum·by·without으로 집계하면 롤아웃 이름을 잃거나 허용 밖 라벨을 쓴다`);
  assert.ok(String(r.annotations?.summary ?? '').trim() !== '', `${NEW_ALERT}: summary`);
  assert.ok(String(r.annotations?.description ?? '').trim() !== '', `${NEW_ALERT}: description`);
  assert.match(String(r.annotations?.runbook_url ?? ''), /\/docs\/runbooks\/RB-23\.md#/, `${NEW_ALERT}: runbook_url은 RB-23`);
  assert.ok(String(r.annotations?.dashboard_url ?? '').includes('docs/devops.md#62-카나리-분석'), `${NEW_ALERT}: dashboard_url은 §6.2`);
  assert.equal(r.annotations?.game_day, 'G-18', `${NEW_ALERT}: game_day`);
  // §8 허용 라벨 밖인 name·type·reason을 주석 틀로 읽지 않는다(alert-check가 본다)
  for (const [key, value] of Object.entries(r.annotations ?? {})) {
    assert.doesNotMatch(String(value), /\$labels\.(?:name|type|reason)\b/, `${NEW_ALERT}: 주석 ${key}`);
  }

  for (const [name, severity, kind, forValue, exprRe] of EXISTING_ALERTS) {
    const old = by(name);
    assert.equal(old.labels?.severity, severity, `${name}: severity`);
    assert.equal(old.labels?.kind, kind, `${name}: kind`);
    assert.equal(String(old.for), forValue, `${name}: for`);
    assert.match(String(old.expr), exprRe, `${name}: 식`);
  }
});

test('F0911C ⑦ 정본 docs/observability.md는 rollout_aborted_total 대신 rollout_events_total과 peaket_canary_rollout_aborted를 적는다', () => {
  const text = read(DOC);
  const line = text.split(/\r?\n/).find((l) => l.startsWith('- 변경 신호(ADR-0054'));
  assert.ok(line, `${DOC}: '변경 신호(ADR-0054' 줄이 없다`);
  assert.ok(line.includes('`rollout_events_total{reason=~"RolloutAborted.*"}`'), `정본 줄에 rollout_events_total 거르개가 없다: ${line}`);
  assert.ok(line.includes(`\`${NEW_ALERT}\``), `정본 줄에 ${NEW_ALERT}가 없다: ${line}`);
  assert.ok(line.includes('SEV2') && line.includes('RB-23'), `정본 줄에 SEV2·RB-23이 없다: ${line}`);
  assert.ok(line.includes('T4'), `정본 줄에 정확한 reason 값은 T4에서 확인한다는 뜻이 없다: ${line}`);
  assert.ok(!text.includes('rollout_aborted_total'), `${DOC}에 Argo Rollouts에 없는 지표 rollout_aborted_total이 남아 있다`);
});

test('F0911C ⑦ 시험 YAML은 argo-rollouts 규칙 파일·평가 30초·입력 15초·합성 묶음 둘이다', () => {
  const spec = parse(read(`${TEST_DIR}/${FILE}`));
  assert.deepEqual(spec.rule_files, [RULE_FILE], `${FILE}: rule_files`);
  assert.equal(spec.evaluation_interval, '30s', `${FILE}: evaluation_interval`);
  const tests = spec.tests ?? [];
  assert.equal(tests.length, 2, `${FILE}: 시험 묶음 둘`);
  for (const t of tests) {
    assert.equal(t.interval, '15s', `${t.name}: 입력 간격`);
    assert.ok(Array.isArray(t.input_series) && t.input_series.length >= 1, `${t.name}: input_series`);
    assert.ok(Array.isArray(t.promql_expr_test) && t.promql_expr_test.length >= 1, `${t.name}: promql_expr_test`);
  }
});

test('F0911C ⑦ ① 합성 시계열: RolloutAborted 증가는 바로 SEV2로 울리고 5분 창을 지나면 꺼진다', () => {
  runGroups('F0911C ⑦ ①', 1);
});

test('F0911C ⑦ ② 합성 시계열: RolloutAborted 변형은 울리고 다른 reason과 늘지 않는 카운터는 울리지 않는다', () => {
  runGroups('F0911C ⑦ ②', 1);
});
