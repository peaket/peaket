// 나머지 경보 규칙(OPS-100, F-01-10)의 합성 시계열 시험 실행기(시험 V-T52 ①~⑬).
// 정본: docs/verification.md V-T52, docs/observability.md §5 'OPS-100 규칙과 이름이 없던 지표', docs/verification.md §2.7.
// 같은 폴더의 ops-100.test.yaml에서 시험 ID로 시작하는 묶음만 골라 임시 저장소에서 실행기로 돌린다:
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
const FILE = 'ops-100.test.yaml';
// 운영·스테이징 전용 경보 파일(alerts/ops-100-deployed.yaml)과 조사 수집 경보를 함께 올리는 시험(V-T52 ⑫-3·⑫-4)은 따로 둔다.
// ops-100.test.yaml의 rule_files에 아직 없는 파일을 더하면 기존 ①~⑩이 함께 깨지기 때문이다
const DEPLOYED_FILE = 'ops-100-deployed.test.yaml';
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
  const root = tempDir('ops-100-rules-');
  cpSync(join(REPO, OBS), join(root, OBS), { recursive: true });
  mkdirSync(join(root, 'deploy/local'), { recursive: true });
  cpSync(join(REPO, LOCAL_OBS), join(root, LOCAL_OBS));
  rmSync(join(root, TEST_DIR), { recursive: true, force: true });
  mkdirSync(join(root, TEST_DIR), { recursive: true });
  return root;
}

/** 시험 파일에서 이름이 prefix로 시작하는 묶음만 남긴 사본을 임시 저장소에 쓴다. 고른 묶음 수를 돌려준다 */
function placeGroups(root, prefix, file) {
  const spec = parse(read(REPO, `${TEST_DIR}/${file}`));
  const tests = (spec.tests ?? []).filter((t) => typeof t.name === 'string' && t.name.startsWith(prefix));
  assert.ok(tests.length >= 1, `${file}에 '${prefix}'로 시작하는 시험 묶음이 없다(0개 실행을 통과로 내지 않는다)`);
  writeFileSync(join(root, TEST_DIR, file), stringify({ ...spec, tests }, { lineWidth: 0 }));
  return tests;
}

/** 시험 ID 하나의 합성 시계열 시험을 돌려 통과를 단언한다 */
function runGroups(prefix, file = FILE) {
  const spec = parse(read(REPO, `${TEST_DIR}/${file}`));
  // 시험 입력 간격 = 운영 간격(docs/verification.md §2.7 '시험 입력의 간격', V-T20 ③)
  assert.equal(spec.evaluation_interval, '30s', `${file}의 evaluation_interval`);
  const root = fixture();
  const tests = placeGroups(root, prefix, file);
  tests.forEach((t) => assert.equal(t.interval, '15s', `${t.name}의 interval`));
  const r = runner('test', '--root', root);
  assert.equal(r.status, 0, r.out);
  assert.deepEqual(blocked(r.out), []);
  return tests;
}

test('V-T52 ① 외부 의존 오류 비율 1%·5분과 첫 429·CDN 80%가 경계에서만 울린다', () => {
  runGroups('V-T52 ①');
});

test('V-T52 ② 위생 신호는 시계 20ms·백업 26시간·인증서 수명 절반의 경계에서만 울린다', () => {
  runGroups('V-T52 ②');
});

test('V-T52 ③ 현장 신호는 동기화 2분과 중복 10분 10건의 경계에서만 울린다', () => {
  runGroups('V-T52 ③');
});

test('V-T52 ④ 차례 전 입장은 1건에 SEV1이고 예산 50% 감축 실행만 SEV2다', () => {
  runGroups('V-T52 ④');
});

test('V-T52 ⑤ 보안 사고 법정 기한은 2시간·12시간 남음과 기한 초과에서 울린다', () => {
  runGroups('V-T52 ⑤');
});

test('V-T52 ⑥ 브로커 신호는 오프라인·최소 ISR·복제 부족·디스크 70%·85%를 가른다', () => {
  runGroups('V-T52 ⑥');
});

test('V-T52 ⑦ 당기기·조회 실패·보류 사건은 결제·주문 토픽만 SEV2다', () => {
  runGroups('V-T52 ⑦');
});

test('V-T52 ⑧ 증거 수집 실패는 한 시간 2회, 웹훅 거절은 10분 5회부터 울린다', () => {
  runGroups('V-T52 ⑧');
});

test('V-T52 ⑨ 관제 실시간 표 신호는 Degraded 1과 거래 사건 끊김에서 SEV3이다', () => {
  runGroups('V-T52 ⑨');
});

test('V-T52 ⑩ 수집기 자체 신호는 보내기·받기·큐·수집량·판정 전 버림을 5분 지속으로 본다', () => {
  runGroups('V-T52 ⑩');
});

test('V-T52 ⑫-1 조사용 가명 계산 실패 수는 5분 지속 뒤에만 서비스별 SEV3이고 한 번 튄 것은 울리지 않는다', () => {
  runGroups('V-T52 ⑫-1');
});

test('V-T52 ⑫-2 KMS_ERROR 0 시계열이 함께 있어도 NO_KEY 증가가 가려지지 않는다', () => {
  runGroups('V-T52 ⑫-2');
});

test('V-T52 ⑫-3 pay NO_KEY는 운영·스테이징 전용 SEV2로 바로 울리고 조사 수집 SEV3는 울리지 않는다', () => {
  runGroups('V-T52 ⑫-3', DEPLOYED_FILE);
});

test('V-T52 ⑫-4 pay의 KMS_ERROR·THROTTLED는 SEV3만, CARD_SHAPE만 늘면 아무것도 울리지 않는다', () => {
  runGroups('V-T52 ⑫-4', DEPLOYED_FILE);
});

test('V-T52 ⑫-5 KMS 요청 한도 사용률은 70%를 넘고 5분 지속일 때만 SEV3이다', () => {
  runGroups('V-T52 ⑫-5');
});

test('V-T52 ⑬-1 적재 지연은 300초를 넘고 진행 중인 회차가 있을 때만 토픽마다 SEV3 하나다', () => {
  runGroups('V-T52 ⑬-1');
});

test('V-T52 ⑬-2 날짜 없는 사건 수는 5분 지속 증가에서만 SEV3이다', () => {
  runGroups('V-T52 ⑬-2');
});

// F-04-10-partition(F0410P ②): 적재 지연 파티션 경보. 같은 지표를 (topic, partition)으로 나눠 10분 지속에만 그 파티션을 지목한다.
test('F0410P ② 적재 지연 파티션 경보는 300초를 넘고 10분 지속일 때만 그 토픽·파티션 하나를 지목한다', () => {
  runGroups('F0410P ②');
});

// F-01-11-s2(OPS-140): 정비·보존 지표 경보 셋. 원천 배선은 같은 슬라이스가 붙인다(계획 §3).
test('OPS-140-S2-A1 보존 미완료는 1시간 59분에는 울리지 않고 2시간 지속에 SEV3이며 0으로 돌아가면 푼다', () => {
  runGroups('OPS-140-S2-A1');
});

test('OPS-140-S2-A2 보존 기한 5일에는 울리지 않고 5일+1초가 5분 이어지면 SEV2 legal이다', () => {
  runGroups('OPS-140-S2-A2');
});

test('OPS-140-S2-A3 미리 만든 달이 2에는 울리지 않고 1이 10분 이어지면 SEV2 hygiene이다', () => {
  runGroups('OPS-140-S2-A3');
});

// F-01-11-s3(OPS-140): 정비 일의 침묵(stale·실패·absent). 리더 join, for 경계, 서비스별 absent를 본다(계획 §5).
test('OPS-140-S3-A1 지금 리더의 26시간 stale은 5분 뒤 SEV2이고 옛 리더의 낡은 series는 리더 join에서 빠진다', () => {
  runGroups('OPS-140-S3-A1');
});

test('OPS-140-S3-A2 정비 일 실패 증가는 30초에는 울리지 않고 한 시간 창에 1이 늘면 바로 SEV3이다', () => {
  runGroups('OPS-140-S3-A2');
});

test('OPS-140-S3-A3 세 지표가 없으면 26시간 뒤 서비스별 SEV2가 울리고 정상 값이 있으면 울리지 않는다', () => {
  runGroups('OPS-140-S3-A3');
});
