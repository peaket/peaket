// 재평가 격리 상한 도달 경보(F-04-21-close, OPS-250-C ⑧, B-T12 '상한 도달 SEV3')의 규칙 모양과 합성 시계열 시험 실행기.
// 정본: docs/observability.md §5 '재평가 후보 소비 신호'(경보 이름·식·SEV3·kind control·지속 0분·평가 30초 [가정]),
// docs/features/bot-defense.md §8·B-T12. 계획: docs/review/plans/F-04-21-close.md §4.2, §7 열린 질문 7(trust-svc 지표).
// 같은 폴더의 reassess.test.yaml을 임시 저장소에서 실행기(node tools/ci/prom-rules.mjs test --root <임시>)로 돌린다.
// promtool은 실행기가 고정 이미지로 부른다(Docker가 없으면 실행기가 2를 내고 이 시험은 실패한다).
// 실행(저장소 뿌리): node --test deploy/platform/observability/test/reassess.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, stringify } from 'yaml';
import { tempDir } from '../../../../tools/ci/git-fixture.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..', '..', '..');
const RUNNER = join(REPO, 'tools', 'ci', 'prom-rules.mjs');
const OBS = 'deploy/platform/observability';
const TEST_DIR = `${OBS}/test`;
const FILE = 'reassess.test.yaml';
const RULE_FILE = `${OBS}/alerts/reassess.yaml`;
const LOCAL_OBS = 'deploy/local/observability.yaml';
const ALERT = 'reassess_isolation_cap_reached';
const METRIC = 'trust_reassess_isolations_total';
const TRUST_SRC = 'services/trust-svc/src';

const read = (root, rel) => {
  assert.ok(existsSync(join(root, rel)), `${rel}이 없다`);
  return readFileSync(join(root, rel), 'utf8');
};

/** 규칙 파일의 경보 하나와 묶음 간격 */
function ruleOf() {
  const doc = parse(read(REPO, RULE_FILE));
  const groups = doc?.spec?.groups ?? [];
  const found = [];
  for (const g of groups) for (const r of g.rules ?? []) if (r.alert === ALERT) found.push({ group: g, rule: r });
  assert.equal(found.length, 1, `${RULE_FILE}에 ${ALERT}가 하나 있어야 한다`);
  return found[0];
}

function runner(...args) {
  const r = spawnSync(process.execPath, [RUNNER, ...args], { encoding: 'utf8', cwd: REPO });
  return { status: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}
const blocked = (out) => out.split(/\r?\n/).filter((l) => l.startsWith('막음:'));

function fixture() {
  const root = tempDir('reassess-rules-');
  cpSync(join(REPO, OBS), join(root, OBS), { recursive: true });
  mkdirSync(join(root, 'deploy/local'), { recursive: true });
  cpSync(join(REPO, LOCAL_OBS), join(root, LOCAL_OBS));
  rmSync(join(root, TEST_DIR), { recursive: true, force: true });
  mkdirSync(join(root, TEST_DIR), { recursive: true });
  return root;
}

function runGroups(prefix, expectedGroups) {
  const spec = parse(read(REPO, `${TEST_DIR}/${FILE}`));
  assert.equal(spec.evaluation_interval, '30s', `${FILE}의 evaluation_interval`);
  assert.deepEqual(spec.rule_files, [RULE_FILE], `${FILE}의 rule_files`);
  read(REPO, RULE_FILE);
  const tests = (spec.tests ?? []).filter((t) => typeof t.name === 'string' && t.name.startsWith(prefix));
  assert.equal(tests.length, expectedGroups, `${prefix} 묶음 수(0개 실행을 통과로 내지 않는다)`);
  tests.forEach((t) => assert.ok((t.promql_expr_test ?? []).length >= 1, `${t.name}에 단언이 없다`));
  const root = fixture();
  writeFileSync(join(root, TEST_DIR, FILE), stringify({ ...spec, tests }, { lineWidth: 0 }));
  const r = runner('test', '--root', root);
  assert.equal(r.status, 0, r.out);
  assert.deepEqual(blocked(r.out), []);
}

/** trust-svc 원본(.ts) 글 전체 */
function trustSource() {
  const out = [];
  const walk = (rel) => {
    for (const e of readdirSync(join(REPO, rel), { withFileTypes: true })) {
      const p = `${rel}/${e.name}`;
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.ts')) out.push(readFileSync(join(REPO, p), 'utf8'));
    }
  };
  walk(TRUST_SRC);
  return out.join('\n');
}

test('OPS-250-C ⑧ 재평가 격리 상한 도달 경보는 정본의 식·SEV3 control·지속 0분·평가 30초다', () => {
  const { group, rule } = ruleOf();
  assert.equal(group.interval, '30s', '평가 간격');
  assert.ok(rule.for === undefined || rule.for === '0m' || rule.for === '0s', `지속은 0분(지금 ${rule.for})`);
  // 라벨 허용 목록: severity·kind뿐(회차·pid 같은 높은 카디널리티 라벨을 올리지 않는다)
  assert.deepEqual(rule.labels, { severity: 'sev3', kind: 'control' });
  const expr = String(rule.expr).replace(/\s+/g, '');
  assert.equal(expr, `sum(increase(${METRIC}{mode="ENFORCE",result="cap_reached"}[10m]))>0`);
  for (const k of ['summary', 'runbook_url', 'description']) assert.ok(typeof rule.annotations?.[k] === 'string' && rule.annotations[k].length > 0, `annotations.${k}`);
  assert.match(rule.annotations.runbook_url, /bot-defense\.md/);
});

test('OPS-250-C ⑧ 규칙이 읽는 지표 이름·라벨 값이 trust-svc 원본 글자와 같다', () => {
  const src = trustSource();
  assert.ok(src.includes(`'${METRIC}'`), `${TRUST_SRC}에 ${METRIC} 지표 이름이 없다`);
  for (const v of ['ENFORCE', 'cap_reached']) assert.ok(src.includes(`'${v}'`), `${TRUST_SRC}에 라벨 값 ${v}가 없다`);
});

test('OPS-250-C ⑧ ① 적용 모드 상한 도달이 한 번 늘면 바로 울리고 10분 뒤 꺼진다(B-T12)', () => {
  runGroups('OPS-250-C ⑧ ①', 1);
});

test('OPS-250-C ⑧ ② 그림자 모드·격리 성공·늘지 않는 계수·queue 지표로는 울리지 않는다', () => {
  runGroups('OPS-250-C ⑧ ②', 1);
});
