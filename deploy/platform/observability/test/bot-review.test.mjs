// 봇 표본 적재 작업자의 소비 밀림·지표 없음 경보(F-11-2-bot-sample-metrics, BOT-080, FR-049, INT-02)의 합성 시계열 시험 실행기. 시험 F112M ⑤·⑥.
// 정본: docs/observability.md §5 '스트림 작업자 신호'의 '계속 늘어남'·'지표 없음'. 계획: docs/review/plans/F-11-2-bot-sample-metrics.md '시험'.
// 같은 폴더의 bot-review.test.yaml을 임시 저장소에서 실행기(node tools/ci/prom-rules.mjs test --root <임시>)로 돌린다.
// 식의 글자와 다른 파일의 이름 짝은 tools/ci/bot-review-alert.test.mjs(F112M ④)가 보고, 여기서는 울리는 때와 울리지 않는 때를 본다.
// promtool은 실행기가 PEAKET_PROMTOOL이나 고정 이미지로 부른다(둘 다 없으면 실행기가 2를 내고 이 시험은 실패한다).
// 실행(저장소 뿌리): node --test deploy/platform/observability/test/bot-review.test.mjs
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
const OBS = 'deploy/platform/observability';
const TEST_DIR = `${OBS}/test`;
const FILE = 'bot-review.test.yaml';
const RULE_FILE = `${OBS}/alerts/bot-review.yaml`;
const LOCAL_OBS = 'deploy/local/observability.yaml';

/** 이름이 prefix로 시작하는 묶음만 골라 promtool로 돌린다. 묶음 수를 정확히 세어 0개 실행이 통과로 새지 않게 한다 */
function runGroups(prefix, expectedGroups) {
  assert.ok(existsSync(join(REPO, RULE_FILE)), `${RULE_FILE}이 없다`);
  const spec = parse(readFileSync(join(HERE, FILE), 'utf8'));
  assert.equal(spec.evaluation_interval, '30s', '평가 간격(§4)');
  assert.deepEqual(spec.rule_files, [RULE_FILE]);
  const tests = spec.tests.filter((t) => t.name.startsWith(prefix));
  assert.equal(tests.length, expectedGroups, `${prefix} 묶음 수`);
  for (const t of tests) {
    assert.equal(t.interval, '15s', `${t.name}: 긁는 간격(§4 '그 밖의 긁기 작업')`);
    assert.ok(t.promql_expr_test.length >= 1, `${t.name}에 단언이 없다`);
  }

  const root = tempDir('bot-review-rules-');
  cpSync(join(REPO, OBS), join(root, OBS), { recursive: true });
  mkdirSync(join(root, 'deploy/local'), { recursive: true });
  cpSync(join(REPO, LOCAL_OBS), join(root, LOCAL_OBS));
  rmSync(join(root, TEST_DIR), { recursive: true, force: true });
  mkdirSync(join(root, TEST_DIR), { recursive: true });
  writeFileSync(join(root, TEST_DIR, FILE), stringify({ ...spec, tests }, { lineWidth: 0 }));
  const r = spawnSync(process.execPath, [join(REPO, 'tools', 'ci', 'prom-rules.mjs'), 'test', '--root', root], { encoding: 'utf8', cwd: REPO });
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
}

test('F112M ⑤ 한 파티션의 밀림이 10분 동안 계속 늘 때만 울리고, 머물거나 줄거나 파티션이 번갈아 늘면 울리지 않는다', () => {
  runGroups('F112M ⑤ ', 11);
});

test('F112M ⑥ 작업자가 복제 수만큼 긁히지 않거나 준비되지 않은 채 10분이면 울리고, 밀림 지표가 없는 것만으로는 울리지 않는다', () => {
  runGroups('F112M ⑥ ', 8);
});
