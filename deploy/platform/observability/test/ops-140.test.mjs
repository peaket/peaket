// 처리량 급감·자원 누수 경보(OPS-140, F-01-11-s4)와 '런북 없음' 위생 경보(F-01-11-s5)의 합성 시계열 시험 실행기(시험 V-T11 ①, OPS-140-S4-F1~F6·L1~L4, OPS-140-S5-R1).
// 정본: docs/observability.md §5 '처리량 급감 신호'·'자원 누수 의심 신호', docs/verification.md V-T11·§2.7. 계획: docs/review/plans/F-01-11-s4.md §5.1.
// 같은 폴더의 ops-140.test.yaml에서 시험 ID로 시작하는 묶음만 골라 임시 저장소에서 실행기로 돌린다:
//   node tools/ci/prom-rules.mjs test --root <임시 저장소>. promtool은 실행기가 고정 이미지로 부른다(Docker가 없으면 실행기가 2를 내고 이 시험은 실패한다).
// 실행(저장소 뿌리): node --test deploy/platform/observability/test/ops-140.test.mjs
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
const FILE = 'ops-140.test.yaml';
const RULE_FILE = `${OBS}/alerts/ops-140.yaml`;
const LOCAL_OBS = 'deploy/local/observability.yaml';
// 평시 사례는 일주일 넘는 입력이라 한 묶음에 수십 초가 걸린다
const SLOW = { timeout: 20 * 60_000 };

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
  const root = tempDir('ops-140-rules-');
  cpSync(join(REPO, OBS), join(root, OBS), { recursive: true });
  mkdirSync(join(root, 'deploy/local'), { recursive: true });
  cpSync(join(REPO, LOCAL_OBS), join(root, LOCAL_OBS));
  rmSync(join(root, TEST_DIR), { recursive: true, force: true });
  mkdirSync(join(root, TEST_DIR), { recursive: true });
  return root;
}

/** 시험 파일에서 이름이 prefix로 시작하는 묶음만 남긴 사본을 임시 저장소에 쓴다. 고른 묶음을 돌려준다 */
function placeGroups(root, prefix) {
  const spec = parse(read(REPO, `${TEST_DIR}/${FILE}`));
  const tests = (spec.tests ?? []).filter((t) => typeof t.name === 'string' && t.name.startsWith(prefix));
  assert.ok(tests.length >= 1, `${FILE}에 '${prefix}'로 시작하는 시험 묶음이 없다(0개 실행을 통과로 내지 않는다)`);
  writeFileSync(join(root, TEST_DIR, FILE), stringify({ ...spec, tests }, { lineWidth: 0 }));
  return tests;
}

/** 시험 ID 하나의 합성 시계열 시험을 돌려 통과를 단언한다. 기대 묶음 수가 맞는지도 본다 */
function runGroups(prefix, expectedGroups = 1) {
  const spec = parse(read(REPO, `${TEST_DIR}/${FILE}`));
  // 시험 입력 간격 = 운영 간격(docs/verification.md §2.7 '시험 입력의 간격', V-T20 ③)
  assert.equal(spec.evaluation_interval, '30s', `${FILE}의 evaluation_interval`);
  assert.deepEqual(spec.rule_files, [RULE_FILE], `${FILE}의 rule_files`);
  // 규칙 파일이 없으면 실행기가 막음으로 끝나지만, 까닭을 먼저 분명히 한다(구현 전 트리의 실패)
  read(REPO, RULE_FILE);
  const root = fixture();
  const tests = placeGroups(root, prefix);
  assert.equal(tests.length, expectedGroups, `${prefix} 묶음 수`);
  tests.forEach((t) => assert.equal(t.interval, '15s', `${t.name}의 interval`));
  // 묶음마다 단언이 있다(빈 promql_expr_test로 통과하지 않는다)
  tests.forEach((t) => assert.ok((t.promql_expr_test ?? []).length >= 1, `${t.name}에 단언이 없다`));
  const r = runner('test', '--root', root);
  assert.equal(r.status, 0, r.out);
  assert.deepEqual(blocked(r.out), []);
  return tests;
}

test('C-T35 V-T11 ① 첫 홀드 → 결제 접수 비율 49%·101건인 회차만 울리고 51%·100건은 대기도 없다', () => {
  runGroups('V-T11 ①');
});

test('OPS-140-S4-F1 입장 → 첫 홀드도 49%·101건인 회차만 journey hold로 운다', () => {
  runGroups('OPS-140-S4-F1');
});

test('OPS-140-S4-F2 기준선 게이지가 없으면 기본값 0.8의 절반, 있으면 게이지의 절반이 경계다', () => {
  runGroups('OPS-140-S4-F2');
});

test('OPS-140-S4-F3 결제 접수 시계열이 아예 없어도 첫 홀드 101건이면 울리고 100건이면 울리지 않는다', () => {
  runGroups('OPS-140-S4-F3');
});

test('OPS-140-S4-F4 복제 둘의 기준선과 파드 둘의 카운터를 합쳐 회차마다 경보 하나다', () => {
  runGroups('OPS-140-S4-F4');
});

test('OPS-140-S4-F5 평시 로그인은 지난주 분당 20건 이상·절반 아래만 5분 지속 뒤 울리고 온세일 윈도우는 판정하지 않는다', SLOW, () => {
  // (a)~(f) 여섯 묶음
  runGroups('OPS-140-S4-F5', 6);
});

test('OPS-140-S4-F6 평시 주문 접수는 결제 접수 카운터로 같은 경계를 본다', SLOW, () => {
  runGroups('OPS-140-S4-F6', 2);
});

test('OPS-140-S4-L1 메모리 누수 추세는 6시간 넘게 산 컨테이너만 1시간 지속 뒤 SEV3이고 59분에는 대기만 한다', () => {
  runGroups('OPS-140-S4-L1');
});

test('OPS-140-S4-L2 열린 FD가 24시간 안에 한도에 닿을 추세면 운다', () => {
  runGroups('OPS-140-S4-L2');
});

test('OPS-140-S4-L3 활성 핸들이 24시간 안에 FD 한도에 닿을 추세면 운다', () => {
  runGroups('OPS-140-S4-L3');
});

test('OPS-140-S4-L4 DB 풀 사용 연결이 24시간 안에 풀 상한에 닿을 추세면 운다', () => {
  runGroups('OPS-140-S4-L4');
});

test('OPS-140-S5-R1 런북 없음 위생 경보는 1일 창 증가가 있으면 SEV3 hygiene으로 울리고 하루 뒤 풀리며, 0·시계열 없음은 대기도 없고 재시작은 새 증가가 아니다', SLOW, () => {
  // (a)~(d) 네 묶음, 입력 26시간
  runGroups('OPS-140-S5-R1', 4);
});

test('F011C ⑨ 온세일 윈도우 게이지가 없으면 누수는 SEV3만, active/upcoming=1이면 SEV2만 1시간 지속 뒤 울리고 FD·핸들·DB도 같은 표다', SLOW, () => {
  // (a)~(f) 여섯 묶음: 게이지 없음, active, upcoming, FD, 핸들, DB. 입력 1시간.
  runGroups('OPS-140-F011C-L', 6);
});

test('F011C ⑪ 이미지 입장 검증 오류율은 5분 창 0.9%에서 조용하고 1.1%는 for 0m으로 5분에 바로 SEV2 change로 울리며 fail만·시계열 없음은 울리지 않는다', () => {
  // (a)~(d) 네 묶음
  runGroups('OPS-140-F011C-I', 4);
});
