// 엣지 502·504 몫 규칙(F-01-10, OPS-100)의 합성 시계열 시험 실행기(시험 V-T52 ④).
// 정본: docs/observability.md §4 '엣지에서 끝난 실패'·'28일 남은 예산', docs/verification.md V-T52.
// 같은 폴더의 edge-failures.test.yaml(1분·5분 기록 규칙)과 edge-budget.test.yaml(Mimir 28일 예산)에서
// 시험 ID로 시작하는 묶음만 골라 임시 저장소에서 실행기로 돌린다:
//   node tools/ci/prom-rules.mjs test --root <임시 저장소>. promtool은 실행기가 고정 이미지로 부른다(Docker가 없으면 실행기가 2를 내고 이 시험은 실패한다).
// 실행(저장소 뿌리): node --test "deploy/platform/observability/test/*.test.mjs"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, stringify } from 'yaml';
import { tempDir } from '../../../../tools/ci/git-fixture.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..', '..', '..');
const RUNNER = join(REPO, 'tools', 'ci', 'prom-rules.mjs');
const OBS = 'deploy/platform/observability';
const TEST_DIR = `${OBS}/test`;
const LOCAL_OBS = 'deploy/local/observability.yaml';

const read = (root, rel) => {
  assert.ok(existsSync(join(root, rel)), `${rel}이 없다`);
  return readFileSync(join(root, rel), 'utf8');
};

/** 실행기를 바깥에서 부른다. 끝 코드와 합친 출력 */
function runner(...args) {
  const r = spawnSync(process.execPath, [RUNNER, ...args], { encoding: 'utf8', cwd: REPO });
  return { status: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}
const blocked = (out) => out.split(/\r?\n/).filter((l) => l.startsWith('막음:'));

/** 임시 저장소: 관측 폴더와 promtool 이미지가 적힌 로컬 관측 설정. 시험 폴더는 비운다 */
function fixture() {
  const root = tempDir('edge-failures-rules-');
  cpSync(join(REPO, OBS), join(root, OBS), { recursive: true });
  mkdirSync(join(root, 'deploy/local'), { recursive: true });
  cpSync(join(REPO, LOCAL_OBS), join(root, LOCAL_OBS));
  rmSync(join(root, TEST_DIR), { recursive: true, force: true });
  mkdirSync(join(root, TEST_DIR), { recursive: true });
  return root;
}

/** file에서 이름이 prefix로 시작하는 묶음만 남긴 사본을 임시 저장소에 쓴다. 고른 묶음 수를 돌려준다 */
function placeGroups(root, file, prefix) {
  const spec = parse(read(REPO, `${TEST_DIR}/${file}`));
  const tests = (spec.tests ?? []).filter((t) => typeof t.name === 'string' && t.name.startsWith(prefix));
  assert.ok(tests.length >= 1, `${file}에 '${prefix}'로 시작하는 시험 묶음이 없다(0개 실행을 통과로 내지 않는다)`);
  writeFileSync(join(root, TEST_DIR, file), stringify({ ...spec, tests }, { lineWidth: 0 }));
  return tests;
}

/** 시험 파일 하나의 묶음을 돌려 통과를 단언한다 */
function runGroups(file, prefix, evaluationInterval, defaultInputInterval) {
  const spec = parse(read(REPO, `${TEST_DIR}/${file}`));
  assert.equal(spec.evaluation_interval, evaluationInterval, `${file}의 evaluation_interval`);
  const root = fixture();
  const tests = placeGroups(root, file, prefix);
  for (const t of tests) assert.equal(t.interval ?? spec.evaluation_interval, defaultInputInterval, `${t.name}의 interval`);
  const r = runner('test', '--root', root);
  assert.equal(r.status, 0, r.out);
  assert.deepEqual(blocked(r.out), []);
  return tests;
}

test('V-T52 ④ 엣지 502·504 몫은 5분마다 게이트웨이 응답을 빼고 여정 셋에 나눈다', () => {
  const tests = runGroups('edge-failures.test.yaml', 'V-T52 ④', '1m', '15s');
  assert.equal(tests.length, 5, '경계 묶음 다섯을 모두 돈다(0·음수·분모 0, 502만 여러 파드, 게이트웨이 시계열 없음)');
});

test('V-T52 ④ 28일 예산은 엣지 몫을 실패·전체 수에 더하고, 엣지 값이 없으면 기존 값으로 돌아간다', () => {
  const tests = runGroups('edge-budget.test.yaml', 'V-T52 ④', '5m', '5m');
  assert.equal(tests.length, 1, '28일 예산 묶음 하나를 돈다');
});
