// 엣지 쓰기 함수와 대기열 공개 파일의 최소 권한(docs/features/queue-admission.md Q-T71 ⑧, ADR-0456 결정 1·5·6·7, docs/infra.md §4.1·§9, 계획 docs/review/plans/HOT-012-edge-adapters.md §2.4).
// 원천 infra/modules/edge-flag-writer/writer-plan.json과 그 HCL, 검사기(platform-security.mjs all의 checkEdgeWriter)를 본다. 실제 AWS·Terraform은 부르지 않는다.
// 실행(저장소 뿌리): node --test tools/ci/edge-flag-writer.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
/** 모듈의 HCL 전부(정책 문서가 어느 파일에 있든 본다) */
const allHcl = (root = REPO) =>
  readdirSync(join(root, MODULE))
    .filter((f) => f.endsWith('.tf'))
    .sort();
/**
 * 정책 문장(바로 이어진 Action = …, Resource = …)을 자리와 함께 모은다. Resource가 [ … ]로 여러 줄이면 닫힐 때까지 읽는다.
 * 문장의 종류: store(함수 역할의 저장소), logs, assume, invoke(함수 부르기), files(공개 파일 버킷). 모르는 문장은 other다
 */
function statements(text) {
  const out = [];
  for (const m of text.matchAll(/\bAction\s*=\s*(.+)\r?\n\s*Resource\s*=\s*/g)) {
    const from = m.index + m[0].length;
    let end = text.indexOf('\n', from);
    if (text[from] === '[') {
      let depth = 0;
      for (end = from; end < text.length; end++) {
        if (text[end] === '[') depth++;
        else if (text[end] === ']' && --depth === 0) break;
      }
      end++;
    }
    out.push({ action: m[1].trim(), resource: text.slice(from, end).trim(), from, end });
  }
  return out.map((s) => ({ ...s, kind: kindOf(s) }));
}
function kindOf({ action, resource }) {
  if (/iam\.writer\b/.test(action)) return 'store';
  if (/"logs:/.test(action)) return 'logs';
  if (/keyPatterns|bucket/i.test(resource)) return 'files';
  if (/lambda|\.function\b/i.test(resource) || /lambda:InvokeFunction/.test(action)) return 'invoke';
  return 'other';
}
const sorted = (list) => [...(list ?? [])].sort();
/** 글 안의 IAM 동작 이름(접두사:동작). 리소스 ARN의 조각은 동작 꼴이 아니다 */
const actionsIn = (text) => [...new Set([...text.matchAll(/"((?:cloudfront-keyvaluestore|cloudfront|lambda|s3|logs|iam|kms|sts):[A-Za-z*]+)"/g)].map((m) => m[1]))].sort();

test('Q-T71 ⑧ 함수는 sale·mode 둘로 나눠 배포하고, 별칭 live·제한 시간 3초·예약 동시성 sale 5, mode 1이다', () => {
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
  assert.equal(functions.find((f) => f.name === MODE).reservedConcurrency, 1);
});

test('Q-T71 ⑧ [ASVS v5.0.0-13.3.2] 함수 역할의 저장소 동작은 정확히 넷이고 키 목록·묶음 바꾸기가 없다', () => {
  assert.deepEqual(sorted(plan().iam.writer), STORE_ACTIONS);
});

test('Q-T71 ⑧ [ASVS v5.0.0-13.3.2] 부르는 권한은 queue-svc가 sale 함수, ops-svc가 mode 함수의 별칭 live를 부르는 것뿐이고 저장소 권한은 없다', () => {
  const p = plan();
  assert.deepEqual(p.iam.callers, [
    { workload: 'queue-svc', function: SALE, actions: ['lambda:InvokeFunction'] },
    { workload: 'ops-svc', function: MODE, actions: ['lambda:InvokeFunction'] },
  ]);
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
  const everything = allHcl().map(hcl).join('\n');
  const literal = actionsIn(everything);
  assert.deepEqual(literal.filter((a) => !allowed.has(a)), [], '계획 밖의 동작이 HCL에 있다');
  for (const a of LOG_ACTIONS) assert.ok(literal.includes(a), `함수 로그 권한 ${a}가 없다`);
  assert.doesNotMatch(everything, /(?:Action|Resource)\s*=\s*\[?\s*"\*"/, '별표 권한이 있다');
});

test('Q-T71 ⑧ [ASVS v5.0.0-13.3.2] 부르기 정책의 자원은 계획의 함수와 별칭이고, 파일 버킷 정책의 자원은 버킷 변수와 계획의 keyPatterns다', () => {
  const list = allHcl().flatMap((f) => statements(hcl(f)));
  assert.deepEqual(list.filter((s) => s.kind === 'other'), [], '무엇을 여는지 알 수 없는 정책 문장이 있다');
  const invoke = list.filter((s) => s.kind === 'invoke');
  const files = list.filter((s) => s.kind === 'files');
  assert.ok(invoke.length >= 1, '함수 부르기 문장(Action 다음 줄 Resource)이 없다');
  assert.ok(files.length >= 1, '파일 버킷 문장(Action 다음 줄 Resource)이 없다');
  for (const s of [...invoke, ...files]) assert.match(s.action, /\.actions\b/, `동작을 계획에서 읽지 않는다: ${s.action}`);
  for (const s of invoke) {
    // 별칭 리소스의 ARN이거나, 계획의 함수 이름 뒤에 계획의 별칭을 붙인 글이다
    assert.match(s.resource, /aws_lambda_alias\.\w+\[[^\]]*\.function\]\.arn\b|:function:\$\{[^}]*\.function\}:\$\{[^}]*\.alias\}"/, `부르는 자원이 별칭까지 붙은 함수 하나가 아니다: ${s.resource}`);
    assert.doesNotMatch(s.resource, /\*|aws_lambda_function\./, `부르는 자원이 넓다: ${s.resource}`);
  }
  for (const s of files) {
    assert.match(s.resource, /\bin\s+[\w.]+\.keyPatterns\b/, `버킷 자원이 keyPatterns에서 오지 않는다: ${s.resource}`);
    assert.match(s.resource, /"[^"]*\$\{var\.\w+\}\/\$\{\w+\}"/, `버킷 자원이 \${var.버킷}/\${키 꼴}이 아니다: ${s.resource}`);
    assert.doesNotMatch(s.resource, /\*/, `버킷 자원이 넓다: ${s.resource}`);
  }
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

/** HCL 머리(예: resource "…" "…") 다음 { … }의 안쪽. 없으면 null */
function hclBlockBody(text, head) {
  const m = head.exec(text);
  if (!m) return null;
  const open = text.indexOf('{', m.index + m[0].length);
  if (open < 0) return null;
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '"') {
      for (i += 1; i < text.length && text[i] !== '"'; i++) if (text[i] === '\\') i += 1;
      continue;
    }
    if (text[i] === '{') depth += 1;
    else if (text[i] === '}' && --depth === 0) return text.slice(open + 1, i);
  }
  return null;
}

test('IR-04 함수 묶음 버킷과 키는 한 짝으로만 받고, 함수와 별칭은 지우지 못하게 막는다', () => {
  const vars = hcl('variables.tf');
  const bucket = hclBlockBody(vars, /variable\s+"function_bucket"\s*/);
  assert.ok(bucket, 'function_bucket 변수 블록이 없다');
  const validation = /validation\s*\{([\s\S]*?)\}/.exec(bucket);
  assert.ok(validation, 'function_bucket에 validation이 없다');
  assert.match(validation[1], /condition\s*=\s*\(var\.function_bucket == ""\) == \(var\.function_key == ""\)/, '버킷과 키를 한 짝으로만 받지 않는다');
  assert.match(validation[1], /error_message\s*=\s*"[^"]+"/, '검증 오류 메시지가 없다');
  const main = hcl('main.tf');
  for (const [kind, name] of [
    ['aws_lambda_function', 'writer'],
    ['aws_lambda_alias', 'writer'],
  ]) {
    const block = hclBlockBody(main, new RegExp(`resource\\s+"${kind}"\\s+"${name}"\\s*`));
    assert.ok(block, `${kind}.${name} 자원 블록이 없다`);
    const lifecycle = /lifecycle\s*\{([\s\S]*?)\}/.exec(block);
    assert.ok(lifecycle, `${kind}.${name}에 lifecycle이 없다`);
    assert.match(lifecycle[1], /prevent_destroy\s*=\s*true\b/, `${kind}.${name} 삭제를 막지 않는다`);
  }
});

// ── 작업 공간: 시험이 CI에서 실제로 도는가(RV-07) ───────────────────────────

const WRITER = 'services/edge-flag-writer';
/** 저장소의 작업 공간 package.json(폴더 → 내용) */
const workspaces = () =>
  new Map(
    ['apps', 'apps/widgets', 'packages', 'services']
      .flatMap((d) => readdirSync(join(REPO, d)).map((n) => `${d}/${n}`))
      .filter((d) => existsSync(join(REPO, d, 'package.json')))
      .map((d) => [d, JSON.parse(readFileSync(join(REPO, d, 'package.json'), 'utf8'))]),
  );

test('Q-T71 ⑧ 쓰기 함수 작업 공간은 build·typecheck·test를 갖고(turbo는 없는 명령을 조용히 건너뛴다), queue-svc가 그 공간에 기댄다고 적는다', () => {
  const own = JSON.parse(read(`${WRITER}/package.json`));
  assert.equal(own.name, '@peaket/edge-flag-writer');
  assert.equal(own.private, true);
  assert.equal(own.type, 'module');
  assert.equal(own.scripts?.build, 'tsc -p tsconfig.build.json');
  assert.equal(own.scripts?.typecheck, 'tsc --noEmit');
  assert.equal(own.scripts?.test, 'vitest run');
  for (const dep of ['vitest', 'typescript', '@types/node', '@peaket/config']) assert.ok(own.devDependencies?.[dep], `devDependencies에 ${dep}이 없다`);
  // 함수만 고친 커밋에서도 queue-svc 시험이 돈다(--affected)
  const queue = JSON.parse(read('services/queue-svc/package.json'));
  assert.equal(queue.devDependencies?.['@peaket/edge-flag-writer'], 'workspace:*');
  assert.equal(queue.dependencies?.['@peaket/edge-flag-writer'], undefined, '운영 의존이 아니다');
  // 잠금 파일에 없으면 CI 설치(--frozen-lockfile)가 실패한다
  assert.match(read('pnpm-lock.yaml'), /^ {2}services\/edge-flag-writer:$/m);
});

test('Q-T71 ⑧ AWS 패키지 셋은 정본의 정확한 판으로 정한 자리에만 있다(ADR-0456 결정 8, docs/devops.md §4.4)', () => {
  const where = {
    '@aws-sdk/client-cloudfront-keyvaluestore': { at: WRITER, version: '3.1159.0' },
    '@aws-sdk/signature-v4a': { at: WRITER, version: '3.1138.0' },
    '@aws-sdk/client-lambda': { at: ['services/ops-svc', 'services/queue-svc'], version: '3.1159.0' },
  };
  const all = workspaces();
  for (const [name, { at, version }] of Object.entries(where)) {
    const holders = [...all].flatMap(([dir, p]) => ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'].filter((k) => p[k]?.[name]).map((k) => `${dir} ${k} ${p[k][name]}`));
    assert.deepEqual(holders.sort(), [at].flat().map((dir) => `${dir} dependencies ${version}`), name);
  }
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
/** kind 문장의 자원을 모두 resource로 바꾼다. 그 문장이 어느 파일에 있든 찾는다 */
const editResource = (kind, resource) => (root) => {
  let changed = 0;
  for (const f of allHcl(root)) {
    const at = join(root, MODULE, f);
    let text = readFileSync(at, 'utf8');
    for (const s of statements(text).filter((x) => x.kind === kind).reverse()) {
      text = `${text.slice(0, s.from)}${resource}${text.slice(s.end)}`;
      changed++;
    }
    writeFileSync(at, text);
  }
  assert.ok(changed > 0, `${kind} 정책 문장을 찾지 못했다(시험이 아무것도 바꾸지 않았다)`);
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
  ['ops-svc가 sale 함수를 부름', editPlan((p) => (p.iam.callers[1].function = SALE))],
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
  ['mode 함수의 예약 동시성 5', editPlan((p) => (fn(p, MODE).reservedConcurrency = 5))],
  ['제한 시간이 저장소 작업 마감보다 짧음(1초)', editPlan((p) => (fn(p, SALE).timeoutSeconds = 1))],
  ['HCL이 저장소 자원을 별표로 씀', editText(`${MODULE}/main.tf`, (t) => t.replace(/(Action\s*=\s*local\.plan\.iam\.writer\s*\n\s*Resource\s*=\s*).+/, '$1"*"'))],
  ['부르는 자원이 별표', editResource('invoke', '"*"')],
  ['부르는 자원에 별칭이 없음', editResource('invoke', '"arn:aws:lambda:ap-northeast-2:123456789012:function:${c.function}"')],
  ['파일 버킷 전체를 엶', editResource('files', '"${var.queue_files_bucket_arn}/*"')],
  ['계획 파일이 없음', (root) => rmSync(join(root, PLAN))],
  ['HCL이 계획 JSON을 읽지 않음', editText(`${MODULE}/main.tf`, (t) => t.replaceAll('writer-plan.json', 'other.json'))],
  ['iac-check에서 모듈을 뺌', editText(IAC_CHECK, (t) => t.replaceAll(MODULE, 'infra/modules/kms'))],
  [
    '함수 묶음 버킷·키 짝 확인이 없음',
    editText(`${MODULE}/variables.tf`, (t) =>
      t.replace(/condition\s*=\s*\(var\.function_bucket == ""\) == \(var\.function_key == ""\)/, 'condition = true'),
    ),
  ],
  [
    '함수 삭제 방지가 없음',
    editText(`${MODULE}/main.tf`, (t) =>
      t.replace(/(resource "aws_lambda_function" "writer"[\s\S]*?)\n\s*lifecycle\s*\{[\s\S]*?\n\s*\}/, '$1'),
    ),
  ],
  [
    '별칭 삭제 방지가 없음',
    editText(`${MODULE}/main.tf`, (t) =>
      t.replace(/(resource "aws_lambda_alias" "writer"[\s\S]*?)\n\s*lifecycle\s*\{[\s\S]*?\n\s*\}/, '$1'),
    ),
  ],
];
for (const [name, change] of BROKEN) {
  test(`Q-T71 ⑧ [ASVS v5.0.0-13.3.2] 음성: ${name} 사본을 검사기가 막는다`, () => {
    assert.ok(existsSync(join(REPO, PLAN)), `${PLAN}이 없다`);
    const r = check(change);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /막음: .*edge-flag-writer/);
  });
}
