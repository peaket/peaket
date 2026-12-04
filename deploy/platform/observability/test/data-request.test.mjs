// 법정 자료 추출 경보(C-T78 ② ⓕ, 계획 docs/review/plans/F-03-8-ops-retry.md §3.4·§5, 감독 결정 R-4)의 합성 시계열 시험 실행기.
// 같은 폴더의 data-request.test.yaml에서 묶음 이름 앞머리로 고른 것만 임시 저장소에 두고 node tools/ci/prom-rules.mjs test --root <임시 저장소>로 돌린다.
// promtool은 실행기가 고정 이미지로 부른다(Docker가 없으면 실행기가 2를 내고 이 시험은 실패한다). 접속기록 점검 경보 실행기(access-review.test.mjs)와 같은 꼴이다.
// 실행(저장소 뿌리, Docker 잠금 필요): node --test deploy/platform/observability/test/data-request.test.mjs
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
const FILE = 'data-request.test.yaml';
const ALERTS = `${OBS}/alerts/data-request.yaml`;
const LOCAL_OBS = 'deploy/local/observability.yaml';

/** 이름이 prefix로 시작하는 묶음만 남긴 시험 파일을 임시 저장소에 두고 실행기를 부른다 */
function runGroups(prefix) {
  const spec = parse(readFileSync(join(REPO, TEST_DIR, FILE), 'utf8'));
  assert.equal(spec.evaluation_interval, '30s', `${FILE}의 evaluation_interval`);
  assert.deepEqual(spec.rule_files, [ALERTS], `${FILE}의 rule_files`);
  const tests = (spec.tests ?? []).filter((t) => typeof t.name === 'string' && t.name.startsWith(prefix));
  assert.ok(tests.length >= 1, `${FILE}에 '${prefix}'로 시작하는 시험 묶음이 없다(0개 실행을 통과로 내지 않는다)`);
  tests.forEach((t) => assert.equal(t.interval, '15s', `${t.name}의 interval`));
  const root = tempDir('data-request-rules-');
  cpSync(join(REPO, OBS), join(root, OBS), { recursive: true });
  mkdirSync(join(root, 'deploy/local'), { recursive: true });
  cpSync(join(REPO, LOCAL_OBS), join(root, LOCAL_OBS));
  rmSync(join(root, TEST_DIR), { recursive: true, force: true });
  mkdirSync(join(root, TEST_DIR), { recursive: true });
  writeFileSync(join(root, TEST_DIR, FILE), stringify({ ...spec, tests }, { lineWidth: 0 }));
  const r = spawnSync(process.execPath, [RUNNER, 'test', '--root', root], { encoding: 'utf8', cwd: REPO });
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  assert.equal(r.status, 0, out);
  assert.deepEqual(out.split(/\r?\n/).filter((l) => l.startsWith('막음:')), []);
}

/** 경보 파일의 묶음과 규칙(이름 → 규칙) */
function alertFile() {
  const abs = join(REPO, ALERTS);
  assert.ok(existsSync(abs), `${ALERTS}이 없다`);
  const docs = parseAllDocuments(readFileSync(abs, 'utf8')).map((d) => d.toJS()).filter(Boolean);
  assert.equal(docs.length, 1, `${ALERTS}의 문서 수`);
  const rule = docs[0];
  assert.equal(rule.kind, 'PrometheusRule');
  return rule;
}

test('C-T78 ② ⓕ 경보 파일: 묶음 data-request(30초)에 경보 둘이 있고, 둘 다 legal·런북 RB-16·관제 대시보드를 단다', () => {
  const rule = alertFile();
  const groups = rule.spec?.groups ?? [];
  assert.deepEqual(
    groups.map((g) => [g.name, String(g.interval)]),
    [['data-request', '30s']],
  );
  const rules = groups[0].rules ?? [];
  assert.deepEqual(rules.map((r) => r.alert).sort(), ['data_request_approved_stuck', 'data_request_due_soon_unextracted']);
  const by = Object.fromEntries(rules.map((r) => [r.alert, r]));
  assert.deepEqual(by.data_request_approved_stuck.labels, { severity: 'sev3', kind: 'legal' });
  assert.deepEqual(by.data_request_due_soon_unextracted.labels, { severity: 'sev2', kind: 'legal' });
  for (const r of rules) {
    assert.equal(String(r.for), '5m', `${r.alert}의 for`);
    assert.match(String(r.annotations?.runbook_url ?? ''), /\/docs\/runbooks\/RB-16\.md$/, `${r.alert}의 runbook_url`);
    assert.equal(r.annotations?.dashboard_url, '/d/peaket-svc-ops-svc', `${r.alert}의 dashboard_url`);
    assert.ok(String(r.annotations?.summary ?? '').length > 0, `${r.alert}의 summary`);
    assert.ok(String(r.annotations?.description ?? '').length > 0, `${r.alert}의 description`);
    // 이름표에 요청 ID·기관·대상자 값을 싣지 않는다(지표 이름표가 result뿐이다)
    assert.doesNotMatch(String(r.expr), /request_?id|agency|subject/i, `${r.alert}의 expr`);
  }
});

test('C-T78 ② ⓕ ① 승인 뒤 1시간을 넘겨 머문 건은 5분 지속 뒤 SEV3, 1시간 안은 울리지 않는다', () => {
  runGroups('C-T78 ② ⓕ ①');
});

test('C-T78 ② ⓕ ② 제출 기한 6시간 안인데 뽑지 못한 건은 5분 지속 뒤 SEV2, 6시간 밖은 울리지 않는다', () => {
  runGroups('C-T78 ② ⓕ ②');
});

test('C-T78 ② ⓕ ③ APPROVED 건이 없어 기한 시계열이 없으면 울리지 않는다', () => {
  runGroups('C-T78 ② ⓕ ③');
});
