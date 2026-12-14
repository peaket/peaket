// 지급 만료 밀림 경보(J-T44 ⑦, F-06-3 IR-02, 계획 docs/review/plans/F-06-3-ir02-impl.md §2.6·§4.2 U-22)의 정적 단언과 합성 시계열 시험 실행기.
// 같은 폴더의 payout-expiry.test.yaml에서 묶음 이름 앞머리로 고른 것만 임시 저장소에 두고 node tools/ci/prom-rules.mjs test --root <임시 저장소>로 돌린다.
// promtool은 실행기가 고정 이미지로 부른다(Docker가 없으면 실행기가 2를 내고 이 시험은 실패한다). 법정 자료 추출 경보 실행기(data-request.test.mjs)와 같은 꼴이다.
// 실행(저장소 뿌리, Docker 잠금 필요): node --test deploy/platform/observability/test/payout-expiry.test.mjs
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
const FILE = 'payout-expiry.test.yaml';
const ALERTS = `${OBS}/alerts/payout-expiry.yaml`;
const LOCAL_OBS = 'deploy/local/observability.yaml';

/** 이름이 prefix로 시작하는 묶음만 남긴 시험 파일을 임시 저장소에 두고 실행기를 부른다 */
function runGroups(prefix) {
  const spec = parse(readFileSync(join(REPO, TEST_DIR, FILE), 'utf8'));
  assert.equal(spec.evaluation_interval, '30s', `${FILE}의 evaluation_interval`);
  assert.deepEqual(spec.rule_files, [ALERTS], `${FILE}의 rule_files`);
  const tests = (spec.tests ?? []).filter((t) => typeof t.name === 'string' && t.name.startsWith(prefix));
  assert.ok(tests.length >= 1, `${FILE}에 '${prefix}'로 시작하는 시험 묶음이 없다(0개 실행을 통과로 내지 않는다)`);
  tests.forEach((t) => assert.equal(t.interval, '15s', `${t.name}의 interval`));
  const root = tempDir('payout-expiry-rules-');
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

/** 이름으로 고른 규칙 하나. 묶음은 모두 30초마다 본다 */
function ruleOf(name) {
  const groups = alertFile().spec?.groups ?? [];
  assert.deepEqual([...new Set(groups.map((g) => String(g.interval)))], ['30s']);
  const rules = groups.flatMap((g) => g.rules ?? []);
  // 이 파일의 경보는 둘뿐이다(F-06-3-notice가 settlement_batch_unapproved를 더했다)
  assert.deepEqual(rules.map((r) => r.alert).sort(), ['payout_expiry_attempt_stuck', 'settlement_batch_unapproved']);
  return rules.find((r) => r.alert === name);
}

test('F-06-3 IR-02 J-T44 ⑦ U-22 경보 파일: 30초마다 보는 규칙이 settlement §11의 900초를 넘으면 1분 뒤 SEV3이고 RB-19·관제 대시보드를 단다', () => {
  const rule = ruleOf('payout_expiry_attempt_stuck');
  assert.equal(String(rule.expr).replace(/\s+/g, ' ').trim(), 'max by (state) (ops_payout_expiry_open_oldest_seconds) > 900');
  assert.equal(String(rule.for), '1m');
  assert.deepEqual(rule.labels, { severity: 'sev3', kind: 'cause' });
  assert.match(String(rule.annotations?.runbook_url ?? ''), /\/docs\/runbooks\/RB-19\.md$/);
  assert.equal(rule.annotations?.dashboard_url, '/d/peaket-svc-ops-svc');
  assert.ok(String(rule.annotations?.summary ?? '').length > 0, 'summary');
  assert.ok(String(rule.annotations?.description ?? '').length > 0, 'description');
});

test('F-06-3 IR-02 J-T44 ⑦ U-22 런북 RB-19가 경보 이름·두 상태·열린 행을 읽는 SQL을 싣고 행을 손으로 닫지 말라고 적는다', () => {
  const runbook = readFileSync(join(REPO, 'docs/runbooks/RB-19.md'), 'utf8');
  assert.match(runbook, /지급 연기 확인·알림 밀림/);
  for (const word of ['payout_expiry_attempt_stuck', 'unconfirmed', 'undelivered', 'dedupeKey', '손으로 고쳐 닫지 않는다']) assert.ok(runbook.includes(word), `RB-19에 ${word}이(가) 없다`);
  assert.match(runbook, /select[\s\S]+from\s+payout_expiry_attempt/i);
});

test('F-06-3 IR-02 J-T44 ⑦ U-22 ① 기준 값 900초 정각은 울리지 않는다', () => {
  runGroups('J-T44 ⑦ U-22 ①');
});

test('F-06-3 IR-02 J-T44 ⑦ U-22 ② 901초면 1분 지속 뒤 그 state만 SEV3으로 울린다', () => {
  runGroups('J-T44 ⑦ U-22 ②');
});

test('F-06-3 IR-02 J-T44 ⑦ U-22 ③ state마다 따로 울리고 닫힌 쪽만 풀린다', () => {
  runGroups('J-T44 ⑦ U-22 ③');
});

test('F-06-3 NOTICE J-T47 ⑤ 경보 파일: settlement_batch_unapproved가 1건 이상인 채 1분이면 SEV3 cause이고, 이름표는 pg뿐이며 RB-19를 단다', () => {
  const rule = ruleOf('settlement_batch_unapproved');
  // 묶음 ID·파드 이름표를 흘리지 않게 pg로만 묶는다(ADR-0468 결정 4)
  assert.equal(String(rule.expr).replace(/\s+/g, ' ').trim(), 'max by (pg) (settlement_batch_unapproved) > 0');
  assert.equal(String(rule.for), '1m');
  assert.deepEqual(rule.labels, { severity: 'sev3', kind: 'cause' });
  assert.match(String(rule.annotations?.runbook_url ?? ''), /\/docs\/runbooks\/RB-19\.md$/);
  assert.ok(String(rule.annotations?.summary ?? '').length > 0, 'summary');
  assert.ok(String(rule.annotations?.description ?? '').length > 0, 'description');
  const runbook = readFileSync(join(REPO, 'docs/runbooks/RB-19.md'), 'utf8');
  assert.ok(runbook.includes('settlement_batch_unapproved'), 'RB-19에 경보 이름이 없다');
});

test('F-06-3 NOTICE J-T47 ⑤ ① 1건 이상이 1분이면 그 결제사만 울리고 0이 되면 풀린다', () => {
  runGroups('J-T47 ⑤ ①');
});

test('F-06-3 NOTICE J-T47 ⑤ ② 두 결제사가 모두 밀리면 따로 울린다', () => {
  runGroups('J-T47 ⑤ ②');
});
