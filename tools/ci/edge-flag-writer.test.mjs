// 엣지 쓰기 함수와 대기열 공개 파일의 최소 권한(docs/features/queue-admission.md Q-T71 ⑧, ADR-0456 결정 1·5·6·7, docs/infra.md §4.1·§9, 계획 docs/review/plans/HOT-012-edge-adapters.md §2.4).
// 원천 infra/modules/edge-flag-writer/writer-plan.json과 그 HCL, 검사기(platform-security.mjs all의 checkEdgeWriter)를 본다. 실제 AWS·Terraform은 부르지 않는다.
// 실행(저장소 뿌리): node --test tools/ci/edge-flag-writer.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CLI = join(REPO, 'tools', 'ci', 'platform-security.mjs');
const MODULE = 'infra/modules/edge-flag-writer';
const PLAN = `${MODULE}/writer-plan.json`;
const IAC_CHECK = '.github/workflows/iac-check.yml';

// 정본의 값(ADR-0456 결정 1·5·6·7). 검사기의 상수를 가져오지 않는다
const SALE = 'peaket-edge-flag-writer-sale';
const MODE = 'peaket-edge-flag-writer-mode';
const STORE_ACTIONS = ['cloudfront-keyvaluestore:DeleteKey', 'cloudfront-keyvaluestore:DescribeKeyValueStore', 'cloudfront-keyvaluestore:GetKey', 'cloudfront-keyvaluestore:PutKey'];
const LOG_ACTIONS = ['logs:CreateLogStream', 'logs:PutLogEvents'];
const KEYS = 'queue/fallback/v1/queues/*';

const read = (rel) => {
  assert.ok(existsSync(join(REPO, rel)), `${rel}이 없다`);
  return readFileSync(join(REPO, rel), 'utf8');
};
const plan = () => JSON.parse(read(PLAN));
/** 주석을 뺀 HCL */
const hcl = (file) =>
  read(`${MODULE}/${file}`)
    .split('\n')
    .filter((l) => !/^\s*(#|\/\/)/.test(l))
    .join('\n');
const sorted = (list) => [...(list ?? [])].sort();
/** 글 안의 IAM 동작 이름(접두사:동작). 리소스 ARN의 조각은 동작 꼴이 아니다 */
const actionsIn = (text) => [...new Set([...text.matchAll(/"((?:cloudfront-keyvaluestore|cloudfront|lambda|s3|logs|iam|kms|sts):[A-Za-z*]+)"/g)].map((m) => m[1]))].sort();

test('Q-T71 ⑧ 함수는 sale·mode 둘로 나눠 배포하고, 별칭 live·제한 시간 3초·sale의 예약 동시성 5다', () => {
  const { functions } = plan();
  assert.deepEqual(sorted(functions.map((f) => `${f.name}=${f.scope}`)), [`${MODE}=mode`, `${SALE}=sale`]);
  for (const f of functions) {
    assert.equal(f.alias, 'live', `${f.name} 별칭`);
    assert.equal(f.timeoutSeconds, 3, `${f.name} 제한 시간`);
    assert.equal(f.handler, 'lambda.handler', `${f.name} 진입점`);
    assert.match(f.runtime, /^nodejs24\.x$/, `${f.name} 실행 환경`);
    assert.ok(Number.isInteger(f.memoryMb) && f.memoryMb >= 128, `${f.name} 메모리`);
    assert.ok(Number.isInteger(f.reservedConcurrency) && f.reservedConcurrency >= 1, `${f.name} 예약 동시성`);
  }
  assert.equal(functions.find((f) => f.name === SALE).reservedConcurrency, 5);
});

test('Q-T71 ⑧ [ASVS v5.0.0-13.3.2] 함수 역할의 저장소 동작은 정확히 넷이고 키 목록·묶음 바꾸기가 없다', () => {
  assert.deepEqual(sorted(plan().iam.writer), STORE_ACTIONS);
});

test('Q-T71 ⑧ [ASVS v5.0.0-13.3.2] 부르는 권한은 queue-svc가 sale 함수의 별칭 live 하나를 부르는 것뿐이고 저장소 권한은 없다', () => {
  const p = plan();
  assert.deepEqual(p.iam.callers, [{ workload: 'queue-svc', function: SALE, actions: ['lambda:InvokeFunction'] }]);
  const alias = p.functions.find((f) => f.name === p.iam.callers[0].function).alias;
  assert.match(`${p.iam.callers[0].function}:${alias}`, /-sale:live$/);
});

test('Q-T71 ⑧ [ASVS v5.0.0-13.3.2] 대기열 공개 파일 버킷에는 정한 접두사의 쓰기만 있다', () => {
  const rows = plan().iam.queueFiles.map((r) => ({ workload: r.workload, actions: r.actions, keyPatterns: sorted(r.keyPatterns) }));
  assert.deepEqual(
    rows.sort((a, b) => a.workload.localeCompare(b.workload)),
    [
      { workload: 'admission-ctrl', actions: ['s3:PutObject'], keyPatterns: [`${KEYS}/batch-results/*.json`, `${KEYS}/shuffle-results/*.json`] },
      { workload: 'queue-svc', actions: ['s3:PutObject'], keyPatterns: [`${KEYS}/segment-states/*.json`] },
    ],
  );
});

test('Q-T71 ⑧ [ASVS v5.0.0-13.3.2] HCL은 계획 JSON을 읽고, 함수 역할의 자원은 저장소 ARN 변수 하나이며, 계획 밖의 동작과 별표 권한이 없다', () => {
  const main = hcl('main.tf');
  assert.ok(main.includes('jsondecode(file("${path.module}/writer-plan.json"))'), 'writer-plan.json을 읽지 않는다');
  // 저장소 문장: 동작은 계획에서, 자원은 변수 하나
  const statement = /Action\s*=\s*local\.plan\.iam\.writer\s*\n\s*Resource\s*=\s*(.+)/.exec(main);
  assert.ok(statement, '함수 역할의 저장소 문장(Action = local.plan.iam.writer, 다음 줄 Resource)이 없다');
  const variable = /^\[?\s*var\.(\w+)\s*\]?$/.exec(statement[1].trim());
  assert.ok(variable, `저장소 문장의 자원이 변수 하나가 아니다: ${statement[1]}`);
  assert.match(hcl('variables.tf'), new RegExp(`variable "${variable[1]}"`), `${variable[1]} 변수가 없다`);
  // 글자로 적은 동작은 로그 둘과 역할 맡기기뿐이어도 되고, 계획에 있는 것은 겹쳐도 된다
  const allowed = new Set([...STORE_ACTIONS, ...LOG_ACTIONS, 'lambda:InvokeFunction', 's3:PutObject', 'sts:AssumeRole', 'sts:TagSession']);
  const literal = actionsIn(main + hcl('outputs.tf'));
  assert.deepEqual(literal.filter((a) => !allowed.has(a)), [], '계획 밖의 동작이 HCL에 있다');
  for (const a of LOG_ACTIONS) assert.ok(literal.includes(a), `함수 로그 권한 ${a}가 없다`);
  assert.doesNotMatch(main, /(?:Action|Resource)\s*=\s*\[?\s*"\*"/, '별표 권한이 있다');
});

test('Q-T71 ⑧ HCL은 별칭을 만들고 예약 동시성·제한 시간·범위를 계획에서 읽으며, 함수 묶음 버킷이 비면 함수를 만들지 않는다', () => {
  const main = hcl('main.tf');
  assert.match(main, /resource "aws_lambda_alias"/, '별칭이 없다');
  assert.match(main, /publish\s*=\s*true/, '별칭이 가리킬 판을 내지 않는다');
  for (const [arg, column] of [
    ['reserved_concurrent_executions', 'reservedConcurrency'],
    ['timeout', 'timeoutSeconds'],
    ['handler', 'handler'],
    ['runtime', 'runtime'],
  ]) {
    assert.match(main, new RegExp(`${arg}\\s*=\\s*[\\w.\\[\\]"]+\\.${column}\\b`), `${arg}를 계획의 ${column}에서 읽지 않는다`);
  }
  assert.match(main, /PEAKET_EDGE_WRITER_SCOPE\s*=\s*[\w.[\]"]+\.scope\b/, '범위를 계획에서 읽지 않는다');
  assert.match(main, /PEAKET_EDGE_WRITER_KVS_ARN\s*=\s*var\.\w+/, '저장소 ARN을 변수로 넘기지 않는다');
  assert.doesNotMatch(main, /PEAKET_EDGE_WRITER_KVS_ENDPOINT/, '운영 함수에 흉내 주소가 있다');
  assert.match(main, /var\.\w*bucket\w*\s*==\s*""/, '함수 묶음 버킷이 빈 경우를 가르지 않는다');
  for (const file of ['outputs.tf', 'versions.tf']) assert.ok(existsSync(join(REPO, MODULE, file)), `${file}이 없다`);
});

test('Q-T71 ⑧ iac-check가 새 모듈을 validate한다', () => {
  assert.ok(read(IAC_CHECK).includes(MODULE), `iac-check.yml에 ${MODULE}이 없다`);
});

// ── 검사기: 칸 하나씩 망가뜨린 사본 ─────────────────────────────────────────

/** platform-security.mjs all이 읽는 경로 */
const INPUTS = ['infra/modules', 'deploy/data/peaket-data.yaml', 'deploy/platform/pgbouncer', 'docs/features/payment.md', 'docs/features/identity.md', 'docs/runbooks/F-09-4-rotation-and-edge.md', IAC_CHECK];
const made = [];
test.after(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

function check(change) {
  const root = mkdtempSync(join(tmpdir(), 'peaket-edge-writer-'));
  made.push(root);
  for (const p of INPUTS) cpSync(join(REPO, p), join(root, p), { recursive: true });
  change?.(root);
  const r = spawnSync(process.execPath, [CLI, 'all', '--root', root], { cwd: REPO, encoding: 'utf8', timeout: 60_000 });
  return { status: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}
const editPlan = (f) => (root) => {
  const at = join(root, PLAN);
  const p = JSON.parse(readFileSync(at, 'utf8'));
  f(p);
  writeFileSync(at, `${JSON.stringify(p, null, 2)}\n`);
};
const editText = (rel, f) => (root) => {
  const before = readFileSync(join(root, rel), 'utf8');
  const after = f(before);
  assert.notEqual(after, before, `${rel}을 망가뜨리지 못했다(시험이 아무것도 바꾸지 않았다)`);
  writeFileSync(join(root, rel), after);
};
const fn = (p, name) => p.functions.find((f) => f.name === name);
const files = (p, workload) => p.iam.queueFiles.find((r) => r.workload === workload);

test('Q-T71 ⑧ 양성 대조: 저장소 그대로의 사본은 검사기가 통과시킨다', () => {
  assert.ok(existsSync(join(REPO, PLAN)), `${PLAN}이 없다`);
  const r = check();
  assert.equal(r.status, 0, r.out);
});

const BROKEN = [
  ['함수 역할에 키 목록 읽기를 더함', editPlan((p) => p.iam.writer.push('cloudfront-keyvaluestore:ListKeys'))],
  ['함수 역할에 묶음 바꾸기를 더함', editPlan((p) => p.iam.writer.push('cloudfront-keyvaluestore:UpdateKeys'))],
  ['함수 역할에 별표 동작', editPlan((p) => (p.iam.writer = ['cloudfront-keyvaluestore:*']))],
  ['함수 역할에서 판 표시 읽기를 뺌', editPlan((p) => (p.iam.writer = p.iam.writer.filter((a) => !a.endsWith('DescribeKeyValueStore'))))],
  ['queue-svc에 함수 바꾸기를 더함', editPlan((p) => p.iam.callers[0].actions.push('lambda:UpdateFunctionCode'))],
  ['queue-svc가 mode 함수를 부름', editPlan((p) => (p.iam.callers[0].function = MODE))],
  ['부르는 워크로드가 하나 더 있음', editPlan((p) => p.iam.callers.push({ workload: 'core-svc', function: SALE, actions: ['lambda:InvokeFunction'] }))],
  ['파일 버킷에 읽기를 더함', editPlan((p) => files(p, 'queue-svc').actions.push('s3:GetObject'))],
  ['파일 버킷에 지우기를 더함', editPlan((p) => files(p, 'admission-ctrl').actions.push('s3:DeleteObject'))],
  ['queue-svc의 접두사를 넓힘', editPlan((p) => (files(p, 'queue-svc').keyPatterns = ['queue/*']))],
  ['queue-svc가 결과 파일까지 씀', editPlan((p) => files(p, 'queue-svc').keyPatterns.push(`${KEYS}/shuffle-results/*.json`))],
  ['admission-ctrl의 접두사를 옛 키로 씀', editPlan((p) => (files(p, 'admission-ctrl').keyPatterns = ['queue/shuffle-results/*', 'queue/batch-results/*']))],
  ['함수 둘의 범위를 바꿈', editPlan((p) => ((fn(p, SALE).scope = 'mode'), (fn(p, MODE).scope = 'sale')))],
  ['mode 함수를 뺌', editPlan((p) => (p.functions = p.functions.filter((f) => f.name !== MODE)))],
  ['별칭이 $LATEST', editPlan((p) => (fn(p, SALE).alias = '$LATEST'))],
  ['예약 동시성 0(늘 멈춤)', editPlan((p) => (fn(p, SALE).reservedConcurrency = 0))],
  ['예약 동시성 50', editPlan((p) => (fn(p, SALE).reservedConcurrency = 50))],
  ['제한 시간이 저장소 작업 마감보다 짧음(1초)', editPlan((p) => (fn(p, SALE).timeoutSeconds = 1))],
  ['HCL이 저장소 자원을 별표로 씀', editText(`${MODULE}/main.tf`, (t) => t.replace(/(Action\s*=\s*local\.plan\.iam\.writer\s*\n\s*Resource\s*=\s*).+/, '$1"*"'))],
  ['HCL이 계획 JSON을 읽지 않음', editText(`${MODULE}/main.tf`, (t) => t.replaceAll('writer-plan.json', 'other.json'))],
  ['iac-check에서 모듈을 뺌', editText(IAC_CHECK, (t) => t.replaceAll(MODULE, 'infra/modules/kms'))],
];
for (const [name, change] of BROKEN) {
  test(`Q-T71 ⑧ [ASVS v5.0.0-13.3.2] 음성: ${name} 사본을 검사기가 막는다`, () => {
    assert.ok(existsSync(join(REPO, PLAN)), `${PLAN}이 없다`);
    const r = check(change);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /막음: .*edge-flag-writer/);
  });
}
