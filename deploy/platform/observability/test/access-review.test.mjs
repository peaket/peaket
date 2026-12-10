// 접속기록 점검 경보(OPS-275 ⑱)의 합성 시계열 시험 실행기. 같은 폴더의 access-review.test.yaml만 임시 저장소에 두고
// node tools/ci/prom-rules.mjs test --root <임시 저장소>로 돌린다. promtool은 실행기가 고정 이미지로 부른다(Docker가 없으면 실행기가 2를 내고 이 시험은 실패한다).
// 실행(저장소 뿌리): node --test deploy/platform/observability/test/access-review.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, stringify } from 'yaml';
import { tempDir } from '../../../../tools/ci/git-fixture.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..', '..', '..');
const RUNNER = join(REPO, 'tools', 'ci', 'prom-rules.mjs');
const OBS = 'deploy/platform/observability';
const TEST_DIR = `${OBS}/test`;
const FILE = 'access-review.test.yaml';
const LOCAL_OBS = 'deploy/local/observability.yaml';

/** 이름이 prefix로 시작하는 묶음만 남긴 시험 파일을 임시 저장소에 두고 실행기를 부른다 */
function runGroups(prefix) {
  const spec = parse(readFileSync(join(REPO, TEST_DIR, FILE), 'utf8'));
  assert.equal(spec.evaluation_interval, '30s', `${FILE}의 evaluation_interval`);
  const tests = (spec.tests ?? []).filter((t) => typeof t.name === 'string' && t.name.startsWith(prefix));
  assert.ok(tests.length >= 1, `${FILE}에 '${prefix}'로 시작하는 시험 묶음이 없다(0개 실행을 통과로 내지 않는다)`);
  tests.forEach((t) => assert.equal(t.interval, '15s', `${t.name}의 interval`));
  const root = tempDir('access-review-rules-');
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

test('OPS-275 ⑱ ① 월말 미완료는 5분 지속 뒤 SEV3 legal 하나로 울린다', () => {
  runGroups('OPS-275 ⑱ ①');
});

test('OPS-275 ⑱ ② 하루 탐지 마지막 성공 26시간 초과가 10분 이어지면 SEV3 hygiene이다', () => {
  runGroups('OPS-275 ⑱ ②');
});

test('OPS-275 ⑱ ③ 실패 실행이 늘면 바로 SEV3이고 성공·건너뜀은 울리지 않는다', () => {
  runGroups('OPS-275 ⑱ ③');
});

test('OPS-275 ⑱ ④ 파기는 성공 뒤 26시간 초과가 10분 이어지면 SEV2 legal, 실패는 바로 SEV2다', () => {
  runGroups('OPS-275 ⑱ ④');
});

test('OPS-275 ⑱ ⑤ 파기가 한 번도 돌지 않은 환경은 울리지 않는다', () => {
  runGroups('OPS-275 ⑱ ⑤');
});
