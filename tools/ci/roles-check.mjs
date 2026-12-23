#!/usr/bin/env node
// 합치기 전 역할 확인(ADR-0270 결정 5, docs/architecture.md §8.6의 4 '역할 나누기', 계획 docs/review/plans/W7-L1-roles-check.md).
// 작업 가지의 커밋 꼬리말(Batch·Role·Agent-Session·Fix-By·Batch-Kind·Batch-Order)과 바뀐 파일, 머리 커밋의 계획 파일을 읽어
// 역할을 서로 다른 담당이 차례대로 맡았는지 본다. 시험은 tools/ci/roles-check.test.mjs.
// 시험 먼저 코드 묶음(ADR-0372 결정 5, 계획 docs/review/plans/FIX-roles-tdd.md §2 T1~T9): plan·test·review·impl이 하나 이상씩이고
// 처음 나온 커밋끼리 plan < test < review < impl이다. verify는 없어도 되고, 있으면 첫 plan·test·impl 뒤, 마지막 verify는 마지막 코드 고침 뒤다.
// 시험 고정(T3): 시험 파일을 바꾼 마지막 시험 쪽 커밋(test, Fix-By: test) 뒤에 센 review 커밋이 있다. 시험 먼저 코드 묶음과 시험만 묶음에 쓴다.
// 정방향 묶음(ADR-0281 결정 5, 계획 docs/review/plans/W8-L1-roles-implfirst.md, ADR-0372 T4): plan 커밋의 꼬리말
// Batch-Order: impl-first로 밝힌 코드 묶음은 plan·test·impl이면 되고(review·verify는 있으면 첫 test·impl 뒤), 첫 test와 첫 impl 사이 차례와
// 시험 고정은 보지 않으며, 시험 쪽 커밋이 시험 파일·문서만 바꾸는지 본다. Batch-Order 값은 impl-first·test-first 둘이고, 그 묶음에서
// Batch-Order를 단 마지막 plan 커밋의 값이 차례다(T9). 정방향이나 시험 먼저로 바꾸는 plan 커밋은 첫 test·impl 커밋보다 앞서야 한다.
// 시험만 묶음(T5)은 plan·test·review, 문서 묶음은 plan·doc·review다. 계획 파일은 '실패 확인'·'담당 표'를 늘, '리뷰'는 review 커밋이 있거나
// 시험 먼저 코드·시험만 묶음이면, '검증'은 verify 커밋이 있으면 요구한다(T7, 문서 묶음은 '리뷰'·'담당 표').
// A등급 구현 리뷰(ADR-0381, 계획 docs/review/plans/FIX-roles-agrade.md §2 A0~A11): --base의 docs/lanes/coord.md에 'ADR-0381 적용 시각' 줄이
// 있을 때만 본다. 범위 안 첫 plan 커밋의 작성 시각이 그 시각과 같거나 뒤인 묶음(새 묶음)만 Batch-Grade·Review-Of 꼬리말을 읽고,
// plan 커밋이 Batch-Grade: A를 밝힌 코드 묶음(A 묶음)은 '리뷰' 절 아래 하위 절('시험 리뷰'·'구현 리뷰')과 구현 리뷰의 구성·차례·세션을 본다.
// 새 절차(ADR-0523, 계획 docs/review/plans/CHORE-dev-process-qa-2026-12-23.md RB-01~RB-11, 시험 roles-check-build.test.mjs): build나 qa 커밋이
// 하나라도 든 묶음은 위의 차례·구성·계획 파일·담당 표를 보지 않는다. 대신 build·qa·record만 들었는지, 지난 절차로 시작한 묶음(--base에 계획 파일이
// 있음)이 아닌지, qa가 있으면 QA 문서가 있고 마지막 코드 build 뒤에 qa가 있는지 본다. 한 세션은 build와 qa를 함께 맡지 못한다.
//
// 공개 인터페이스(계획 §1, 내놓는 함수는 없다):
//   node tools/ci/roles-check.mjs [--base <리비전>] [--head <리비전>] [--root <저장소>]
//     --base  기본 origin/develop. 여기서 닿는 커밋은 보지 않는다
//     --head  기본 HEAD. 합칠 작업 가지의 끝
//     --root  기본 지금 폴더. git 저장소 뿌리
//   끝 코드: 0 모든 검사 통과, 1 검사 하나라도 실패(실패를 모두 찍은 뒤), 2 실행할 수 없음(인자·리비전·git 오류, 빈 범위, 'ADR-0381 적용 시각' 줄이 둘 이상이거나 시각을 읽지 못함)
//   표준 출력(한 줄에 하나):
//     실패: [<검사 이름>] <묶음 ID 또는 -> <짧은 해시 또는 -> <까닭>
//     묶음 <ID>: <코드|코드(정방향)|코드(A)|코드(정방향·A)|시험만|문서|기록만> 커밋 <k>개(plan a·test b·impl c·review d·review-fix e·verify f·record g·doc h)
//     묶음 <ID>: <구현|QA> 커밋 <k>개(build a·qa b·record c)   (새 절차 묶음, qa 커밋이 있으면 QA)
//     통과: 묶음 <N>개, 커밋 <M>개
//     오류: <까닭>
//   GITHUB_ACTIONS=true이면 앞머리 대신 ::error::를 쓰고 값의 %·줄바꿈을 바꿔 쓴다.
import { spawnSync } from 'node:child_process';
import { cells } from './records.mjs';
import { runIfMain } from './entry.mjs';

// 지난 절차의 역할(묶음 줄이 이 차례로 센다)
const ROLES = ['plan', 'test', 'impl', 'review', 'review-fix', 'verify', 'record', 'doc'];
// 새 절차의 역할(ADR-0523)과 새 절차 묶음에 들 수 있는 역할. record는 두 절차가 함께 쓴다
const NEW_ROLES = ['build', 'qa'];
const NEW_BATCH_ROLES = [...NEW_ROLES, 'record'];
const ALL_ROLES = [...ROLES, ...NEW_ROLES];
// 담당 표의 역할 칸(감독 record와 리뷰 반영 review-fix는 적지 않는다, 계획 §6의 10)
const TABLE_ROLES = ['plan', 'test', 'impl', 'review', 'verify', 'doc'];
const FIX_BY = ['test', 'impl'];
const BATCH = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
// Batch·Finding 값 꼴(파일 이름으로도 쓰므로 '..'를 막는다)
const idOk = (v) => BATCH.test(v) && !v.includes('..');
// 코드 경로: ADR-0270 결정 8의 맨 위 폴더 일곱
const CODE_DIRS = ['apps/', 'services/', 'packages/', 'data/', 'infra/', 'tools/', '.github/'];
// 코드를 쓰지 않는 역할. 이 역할의 커밋은 허용 목록(docs/ 아래, 코드 경로 밖의 .md)만 바꾼다(계획 8의 2, 리뷰 RV-02)
const NO_CODE = new Set(['plan', 'review', 'verify', 'record', 'doc']);
// 시험 파일: 이름이 *.test.*·*.spec.*·test_*.py이거나 폴더 마디가 아래 하나(계획 8의 1, 리뷰 RV-01)
const TEST_DIRS = new Set(['test', 'test-int', 'test-sim', '__tests__', 'e2e']);
const TEST_NAME = /^(?:.+\.(test|spec)\..+|test_.+\.py)$/;
// qa 커밋이 시험 파일·문서 말고 더 바꿔도 되는 폴더(ADR-0523)
const QA_DIRS = ['loadtest/', 'tools/web-checks/'];
// 차례를 보는 역할(처음 나온 커밋끼리)과 꼭 있어야 하는 역할(구성). verify는 차례만 보고 없어도 된다(ADR-0372 T1·T4·T5)
const CODE_ORDER = ['plan', 'test', 'review', 'impl', 'verify'];
const CODE_NEED = ['plan', 'test', 'review', 'impl'];
const FORWARD_NEED = ['plan', 'test', 'impl'];
// 시험만 묶음(plan 커밋의 Batch-Kind: test-only로 밝힘, 계획 W7-L1-roles-testonly 1): 구현 없이 계획 < 시험 < 리뷰(검증은 있으면 시험 뒤)
const TEST_ONLY_ORDER = ['plan', 'test', 'review', 'verify'];
const TEST_ONLY_NEED = ['plan', 'test', 'review'];
const TEST_ONLY = 'test-only';
// Batch-Order 값(ADR-0372 T9): 정방향 묶음(계획 W8-L1-roles-implfirst 1의 1)은 impl-first, 시험 먼저는 test-first(꼬리말 없음과 같다)
const IMPL_FIRST = 'impl-first';
const TEST_FIRST = 'test-first';
const ORDERS = [IMPL_FIRST, TEST_FIRST];
// 차례: 역할마다 첫 커밋보다 앞서야 할 역할들(리뷰·검증 사이는 없다). 시험 먼저는 plan < test < review < impl(ADR-0372 T2)
const CODE_BEFORE = { test: ['plan'], review: ['plan', 'test'], impl: ['plan', 'test', 'review'], verify: ['plan', 'test', 'impl'] };
// 정방향 묶음: 첫 test와 첫 impl 사이만 보지 않는다(첫 review·verify는 여전히 첫 test·impl 뒤, 계획 W8-L1-roles-implfirst 1의 3)
const FORWARD_BEFORE = { test: ['plan'], impl: ['plan'], review: ['plan', 'test', 'impl'], verify: ['plan', 'test', 'impl'] };
const TEST_ONLY_BEFORE = { test: ['plan'], review: ['plan', 'test'], verify: ['plan', 'test'] };
const DOC_BEFORE = { doc: ['plan'], review: ['plan', 'doc'] };
const DOC_ORDER = ['plan', 'doc', 'review'];
const DOC_SECTIONS = ['리뷰', '담당 표'];
// 시험 고정 실패의 까닭(ADR-0372 T3)
const FROZEN = '시험 파일을 고친 마지막 시험 쪽 커밋 뒤에 review 커밋이 없다(시험 고정 전 시험 리뷰, ADR-0372)';
const TABLE_HEADER = ['역할', '세션 ID', '모델', '시작', '끝'];
const TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?(Z|([+-])(\d{2}):(\d{2}))$/;
const SHORT = 10;
// A등급 구현 리뷰(ADR-0381 결정 1·3·4·6·7, 계획 FIX-roles-agrade §2). 적용 시각 줄은 펜스 밖에서 이 글로 시작하고, 시각은 콜론 뒤 공백 다음 토큰이다(A0)
const COORD = 'docs/lanes/coord.md';
const APPLY_LINE = '- ADR-0381 적용 시각:';
const APPLY_TOKEN = /^ ([0-9T:+\-Z]+)/;
const GRADE_A = 'A';
const REVIEW_OF = ['test', 'impl'];
// 리뷰 종류마다 '리뷰' 절 아래 하위 절(###) 이름(A6·A11)
const SUB = { test: '시험 리뷰', impl: '구현 리뷰' };
const A8A = '첫 Review-Of: impl review 커밋이 첫 impl 커밋보다 먼저 왔다';
const A8B = '마지막 코드 고침 커밋 뒤에 Review-Of: impl review 커밋이 없다(고친 곳 다시 보기, ADR-0381 결정 1)';
const A8C = '시험 파일을 고친 마지막 시험 쪽 커밋 뒤에 Review-Of: test review 커밋이 없다(ADR-0381 결정 6)';
const A9A = "구현 리뷰 뒤의 impl 커밋에 'IR-NN 시험 없음: <까닭>' 줄이 없다(지적은 Fix-By: test 먼저, ADR-0381 결정 6)";
// 구현 리뷰 뒤 impl 커밋 본문의 '시험 없음' 줄(A9, ADR-0381 결정 6)
const IR_NO_TEST = /^(IR-\d{2,}) 시험 없음:[ \t]*\S/;

const gh = process.env.GITHUB_ACTIONS === 'true';
// 주석 명령의 값은 %·줄바꿈을 바꿔 쓴다(branch-policy.mjs와 같다). Actions 밖에서도 한 줄에 하나를 지킨다
const escape = (s) => (gh ? s.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A') : s.replace(/\r/g, '\\r').replace(/\n/g, '\\n'));
const errorLine = (msg) => (gh ? `::error::${escape(msg)}` : `오류: ${escape(msg)}`);

class RunError extends Error {}

// ---- 인자 ----

function parseArgs(argv) {
  const opt = {};
  const keys = { '--base': 'base', '--head': 'head', '--root': 'root' };
  for (let i = 0; i < argv.length; i++) {
    const key = keys[argv[i]];
    if (!key) throw new RunError(`모르는 인자: ${argv[i]}`);
    const value = argv[i + 1];
    if (value === undefined || value === '' || value.startsWith('--')) throw new RunError(`${argv[i]}에 값이 없다`);
    if (key in opt) throw new RunError(`${argv[i]}를 두 번 줬다`);
    opt[key] = value;
    i++;
  }
  return { base: opt.base ?? 'origin/develop', head: opt.head ?? 'HEAD', root: opt.root ?? process.cwd() };
}

// ---- git ----

function gitIn(root) {
  return (args, input) => {
    const r = spawnSync('git', args, { cwd: root, input, maxBuffer: 1 << 30, stdio: ['pipe', 'pipe', 'pipe'] });
    if (r.error) throw new RunError(`git을 실행하지 못했다: ${r.error.message}`);
    return { status: r.status, out: r.stdout, err: String(r.stderr ?? '').trim() };
  };
}

function must(run, args, input, what) {
  const r = run(args, input);
  if (r.status !== 0) throw new RunError(`${what}: ${r.err || `git ${args[0]} 끝 코드 ${r.status}`}`);
  return r.out;
}

function resolveCommit(run, rev) {
  const r = run(['rev-parse', '--verify', '--quiet', '--end-of-options', `${rev}^{commit}`]);
  const sha = r.status === 0 ? r.out.toString('utf8').trim() : '';
  if (!/^[0-9a-f]{40,64}$/.test(sha)) throw new RunError(`리비전 ${rev}를 커밋으로 읽지 못했다`);
  return sha;
}

// cat-file --batch 출력: '<sha> commit <크기>\n<내용>\n'이 이어진다
function readCommits(run, shas) {
  const buf = must(run, ['cat-file', '--batch'], `${shas.join('\n')}\n`, '커밋을 읽지 못했다');
  const out = [];
  let at = 0;
  for (const sha of shas) {
    const nl = buf.indexOf(0x0a, at);
    const head = buf.subarray(at, nl).toString('utf8').split(' ');
    if (head[0] !== sha || head[1] !== 'commit') throw new RunError(`커밋 ${sha}를 읽지 못했다`);
    const size = Number(head[2]);
    const raw = buf.subarray(nl + 1, nl + 1 + size).toString('utf8').replace(/\r\n/g, '\n');
    at = nl + 1 + size + 1;
    const split = raw.indexOf('\n\n');
    const headers = split < 0 ? raw : raw.slice(0, split);
    const parents = headers.split('\n').filter((l) => l.startsWith('parent ')).map((l) => l.slice(7).trim());
    // 작성 시각(author 줄의 초, %aI와 같은 순간, 밀리초 UTC). 다시 쌓기·체리픽에도 그대로 남는다(ADR-0381 결정 7)
    const author = headers.split('\n').find((l) => l.startsWith('author '))?.match(/ (\d+) [+-]\d{4}$/);
    out.push({ sha, parents, authorAt: author ? Number(author[1]) * 1000 : null, message: split < 0 ? '' : raw.slice(split + 2) });
  }
  return out;
}

// 커밋마다 바뀐 파일(옮기기는 옛 경로 지우기와 새 경로 더하기 둘, 합치기 커밋은 첫 부모와 견줌)
function readFiles(run, commits) {
  const lines = commits.map((c) => (c.parents.length ? `${c.sha} ${c.parents[0]}` : c.sha));
  const buf = must(run, ['diff-tree', '--stdin', '-r', '--root', '--always', '--no-renames', '--name-only', '-z'], `${lines.join('\n')}\n`, '바뀐 파일을 읽지 못했다');
  const tokens = buf.toString('utf8').split('\0');
  const files = new Map(commits.map((c) => [c.sha, []]));
  let k = -1;
  for (const t of tokens) {
    if (t === '') continue;
    if (k + 1 < commits.length && t === commits[k + 1].sha) {
      k++;
      continue;
    }
    if (k < 0) throw new RunError('바뀐 파일 출력의 꼴을 읽지 못했다');
    files.get(commits[k].sha).push(t);
  }
  if (k !== commits.length - 1) throw new RunError('바뀐 파일 출력에 빠진 커밋이 있다');
  return files;
}

// ---- 꼬리말 ----

// 마지막 꼬리말 덩이: 제목 문단이 아닌 끝 문단이고 모든 줄이 '키: 값'(이어진 줄은 공백으로 시작)이다. 키는 대소문자 그대로 둔다
function trailers(message) {
  const paragraphs = [];
  let cur = [];
  for (const line of message.split('\n')) {
    if (line.trim() === '') {
      if (cur.length) paragraphs.push(cur);
      cur = [];
    } else cur.push(line);
  }
  if (cur.length) paragraphs.push(cur);
  if (paragraphs.length < 2) return null;
  const last = paragraphs.at(-1);
  const out = [];
  for (const line of last) {
    const m = line.match(/^([A-Za-z0-9-]+):(.*)$/);
    if (m) out.push({ key: m[1], value: m[2] });
    else if (/^[ \t]/.test(line) && out.length) out.at(-1).value += ` ${line.trim()}`;
    else return null;
  }
  return out;
}

function readTrailers(c) {
  const problems = [];
  const block = trailers(c.message);
  const all = block ?? [];
  const values = (key) => all.filter((t) => t.key === key).map((t) => t.value.trim());
  const one = (key) => {
    const v = values(key);
    if (v.length === 0) problems.push(`꼬리말 ${key}가 없다${block ? '' : '(마지막 문단이 꼬리말 덩이가 아니다)'}`);
    else if (v.length > 1) problems.push(`꼬리말 ${key}가 ${v.length}개다`);
    return v.length === 1 ? v[0] : null;
  };
  let batch = one('Batch');
  if (batch !== null && !idOk(batch)) {
    problems.push(`Batch 값 '${batch}'의 꼴이 틀렸다(영문·숫자로 시작하고 영문·숫자·. _ -만, '..' 없음)`);
    batch = null;
  }
  let role = one('Role');
  if (role !== null && !ALL_ROLES.includes(role)) {
    problems.push(`Role 값 '${role}'은 목록(${ALL_ROLES.join('·')}) 밖이다`);
    role = null;
  }
  let session = one('Agent-Session');
  if (session !== null && (session === '' || /\s/.test(session))) {
    problems.push(`Agent-Session 값 '${session}'이 비었거나 공백이 있다`);
    session = null;
  }
  const fix = values('Fix-By');
  let fixBy = null;
  if (role === 'review-fix') {
    if (fix.length !== 1) problems.push(`review-fix 커밋에 Fix-By(test 또는 impl)가 ${fix.length === 0 ? '없다' : `${fix.length}개다`}`);
    else if (!FIX_BY.includes(fix[0])) problems.push(`Fix-By 값 '${fix[0]}'은 test·impl이 아니다`);
    else fixBy = fix[0];
  } else if (fix.length) problems.push(`Fix-By는 review-fix 커밋에만 단다(이 커밋은 ${role ?? '역할 모름'})`);
  // Finding: 리뷰 반영이 고치는 지적마다 한 줄(계획 8의 3, 리뷰 RV-03)
  const found = values('Finding');
  const findings = [];
  if (role === 'review-fix') {
    if (found.length === 0) problems.push('review-fix 커밋에 Finding(고치는 지적 번호)이 없다');
    for (const f of found) {
      if (idOk(f)) findings.push(f);
      else problems.push(`Finding 값 '${f}'의 꼴이 틀렸다(Batch와 같은 꼴)`);
    }
  } else if (found.length) problems.push(`Finding은 review-fix 커밋에만 단다(이 커밋은 ${role ?? '역할 모름'})`);
  // Batch-Kind: plan 커밋에만 하나, 값은 그대로 test-only(시험만 묶음을 밝힌다)
  const kinds = values('Batch-Kind');
  let testOnly = false;
  if (kinds.length && role !== 'plan') problems.push(`Batch-Kind는 plan 커밋에만 단다(이 커밋은 ${role ?? '역할 모름'})`);
  else if (kinds.length > 1) problems.push(`꼬리말 Batch-Kind가 ${kinds.length}개다`);
  else if (kinds.length === 1 && kinds[0] !== TEST_ONLY) problems.push(`Batch-Kind 값 '${kinds[0]}'은 ${TEST_ONLY}가 아니다`);
  else testOnly = kinds.length === 1;
  // Batch-Order: plan 커밋에만 하나, 값은 글자 그대로 impl-first(정방향) 또는 test-first(시험 먼저, 꼬리말 없음과 같다, ADR-0372 T9).
  // hasOrder는 값과 상관없이 꼬리말이 있는지(시험만·문서 묶음의 [구성]에 쓴다), order는 바르게 밝힌 값(아니면 null)이다
  const orders = values('Batch-Order');
  const hasOrder = orders.length > 0;
  let order = null;
  if (hasOrder && role !== 'plan') problems.push(`Batch-Order는 plan 커밋에만 단다(이 커밋은 ${role ?? '역할 모름'})`);
  else if (orders.length > 1) problems.push(`꼬리말 Batch-Order가 ${orders.length}개다`);
  else if (orders.length === 1 && !ORDERS.includes(orders[0])) problems.push(`Batch-Order 값 '${orders[0]}'은 ${ORDERS.join('·')}가 아니다`);
  else order = orders.length === 1 ? orders[0] : null;
  // 세션·담당 표에서 세는 역할: 리뷰 반영은 Fix-By 쪽 역할이다(모르면 세지 않는다)
  const acting = role === 'review-fix' ? fixBy : role;
  // Batch-Grade·Review-Of(ADR-0381 결정 4)는 값만 모아 둔다. 꼴은 새 묶음에서만 본다(readGradeTrailers, 계획 FIX-roles-agrade §2 A2·A4)
  const grades = values('Batch-Grade');
  const reviewOfs = values('Review-Of');
  // build·qa 커밋은 적용 시각과 상관없이 막는다. 나머지 지난 꼬리말(Fix-By 등)은 위의 검사가 막는다(RB-09)
  if (NEW_ROLES.includes(role)) {
    if (grades.length) problems.push(`Batch-Grade는 plan 커밋에만 단다(이 커밋은 ${role})`);
    if (reviewOfs.length) problems.push(`Review-Of는 review 커밋에만 단다(이 커밋은 ${role})`);
  }
  return { batch, role, session, fixBy, acting, findings, testOnly, hasOrder, order, grades, reviewOfs, problems };
}

// plan·review 한 역할에만 하나, 값은 목록 그대로인 꼬리말(Batch-Order와 같은 방식). 바르게 단 값(없거나 틀리면 null)을 돌려주고 문제는 c.problems에 더한다.
// allowedText는 까닭에 쓰는 '<값 목록><이|가>'다
function oneOf(c, key, list, owner, allowed, allowedText) {
  if (list.length && c.role !== owner) c.problems.push(`${key}는 ${owner} 커밋에만 단다(이 커밋은 ${c.role ?? '역할 모름'})`);
  else if (list.length > 1) c.problems.push(`꼬리말 ${key}가 ${list.length}개다`);
  else if (list.length === 1 && !allowed.includes(list[0])) c.problems.push(`${key} 값 '${list[0]}'은 ${allowedText} 아니다`);
  else return list[0] ?? null;
  return null;
}

// A2·A4: 새 묶음 커밋의 Batch-Grade(plan에만, 값 A)와 Review-Of(review에만, 값 test·impl). 어긴 꼬리말은 밝힌 것으로 세지 않는다
function readGradeTrailers(c) {
  c.grade = oneOf(c, 'Batch-Grade', c.grades, 'plan', [GRADE_A], 'A가');
  c.reviewOf = oneOf(c, 'Review-Of', c.reviewOfs, 'review', REVIEW_OF, 'test·impl이');
}

// ---- 경로 ----

function isTestPath(p) {
  const parts = p.split('/');
  const name = parts.at(-1);
  return TEST_NAME.test(name) || parts.slice(0, -1).some((d) => TEST_DIRS.has(d));
}
const isCodePath = (p) => CODE_DIRS.some((d) => p.startsWith(d));
// 코드를 쓰지 않는 역할이 바꿔도 되는 경로(허용 목록, 대소문자 그대로)
const isDocPath = (p) => p.startsWith('docs/') || (!isCodePath(p) && p.endsWith('.md'));
const isQaPath = (p) => isTestPath(p) || isDocPath(p) || QA_DIRS.some((d) => p.startsWith(d));

// ---- 계획 파일 ----

// 펜스(``` 또는 ~~~) 밖의 줄: { line, i }(펜스 줄 자체는 뺀다)
function unfenced(lines) {
  const out = [];
  let fence = null;
  lines.forEach((line, i) => {
    const f = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (f) {
      if (!fence) fence = f[1];
      else if (f[1][0] === fence[0] && f[1].length >= fence.length && line.trim() === f[1]) fence = null;
      return;
    }
    if (!fence) out.push({ line, i });
  });
  return out;
}

// 펜스 밖의 제목 줄: { line, level, name }(name은 앞 번호를 뺀 것)
function headings(lines) {
  const out = [];
  for (const { line, i } of unfenced(lines)) {
    const h = line.match(/^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/);
    if (!h) continue;
    const text = (h[2] ?? '').replace(/[ \t]+#+$/, '').trim();
    out.push({ line: i, level: h[1].length, name: text.replace(/^\d+(?:\.\d+)*\.?[ \t]+/, '') });
  }
  return out;
}

// 조건에 맞는 제목마다 [시작 줄, 끝 줄) 범위(끝은 같거나 높은 수준의 다음 제목)
function headingRanges(lines, hs, match) {
  return hs
    .map((h, k) => ({ h, k }))
    .filter(({ h }) => match(h))
    .map(({ h, k }) => {
      const next = hs.slice(k + 1).find((x) => x.level <= h.level);
      return { from: h.line + 1, to: next ? next.line : lines.length };
    });
}

// 절 이름에 맞는 제목(수준 2·3)마다 범위
const sections = (lines, hs, name) => headingRanges(lines, hs, (h) => (h.level === 2 || h.level === 3) && h.name === name);

// 수준 2 '리뷰' 절 안의 수준 3 하위 절(ADR-0381 결정 3: '시험 리뷰'·'구현 리뷰')마다 범위
function subsections(lines, hs, name) {
  const parents = headingRanges(lines, hs, (h) => h.level === 2 && h.name === '리뷰');
  return headingRanges(lines, hs, (h) => h.level === 3 && h.name === name && parents.some((p) => h.line >= p.from && h.line < p.to));
}

// 절 내용(같은 이름의 절 모두, 하위 제목과 그 아래 줄 포함). 빈 줄은 빼고 줄 끝 공백은 지운다. 절이 없으면 null.
// sub면 '리뷰' 절 아래의 그 이름 하위 절(###)을 읽는다
function sectionText(text, name, sub = false) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const hs = headings(lines);
  const found = sub ? subsections(lines, hs, name) : sections(lines, hs, name);
  if (found.length === 0) return null;
  return found.flatMap((r) => lines.slice(r.from, r.to)).map((l) => l.trimEnd()).filter((l) => l !== '').join('\n');
}

function sectionFilled(lines, hs, range) {
  const isHeading = new Set(hs.map((h) => h.line));
  for (let i = range.from; i < range.to; i++) if (lines[i].trim() !== '' && !isHeading.has(i)) return true;
  return false;
}

function readTime(s) {
  const m = s.match(TIME);
  if (!m) return null;
  const [y, mo, d, h, mi, se] = [m[1], m[2], m[3], m[4], m[5], m[6] ?? '0'].map(Number);
  if (mo < 1 || mo > 12 || h > 23 || mi > 59 || se > 59) return null;
  const days = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  if (d < 1 || d > days) return null;
  let off = 0;
  if (m[7] !== 'Z') {
    const oh = Number(m[9]);
    const om = Number(m[10]);
    if (oh > 23 || om > 59) return null;
    off = (m[8] === '-' ? -1 : 1) * (oh * 60 + om);
  }
  return Date.UTC(y, mo - 1, d, h, mi, se) - off * 60000;
}

// 담당 표 절 안의 첫 표를 읽는다. 문제 목록과 (역할, 세션) 줄을 돌려준다
function readTable(lines, range) {
  const problems = [];
  let i = range.from;
  while (i < range.to && !lines[i].trim().startsWith('|')) i++;
  if (i >= range.to) return { problems: ['담당 표 절에 표가 없다'], pairs: [] };
  const rows = [];
  for (; i < range.to && lines[i].trim().startsWith('|'); i++) rows.push({ n: i + 1, cells: cells(lines[i]) });
  const [header, sep, ...data] = rows;
  if (header.cells.join(' | ') !== TABLE_HEADER.join(' | ')) {
    return { problems: [`담당 표 머리가 '${TABLE_HEADER.join(' | ')}'가 아니다(${header.cells.join(' | ')})`], pairs: [] };
  }
  if (!sep || sep.cells.length !== TABLE_HEADER.length || !sep.cells.every((c) => /^:?-{3,}:?$/.test(c))) {
    return { problems: ['담당 표 머리 밑에 구분 줄(| --- | … |)이 없다'], pairs: [] };
  }
  const pairs = [];
  for (const r of data) {
    const at = `담당 표 ${r.n}번째 줄`;
    if (r.cells.length !== TABLE_HEADER.length) {
      problems.push(`${at}의 칸이 ${r.cells.length}개다(${TABLE_HEADER.length}개여야 한다)`);
      continue;
    }
    const empty = TABLE_HEADER.filter((_, k) => r.cells[k] === '');
    if (empty.length) {
      problems.push(`${at}의 ${empty.join('·')} 칸이 비었다`);
      continue;
    }
    const [role, session, , start, end] = r.cells;
    if (!TABLE_ROLES.includes(role)) problems.push(`${at}의 역할 '${role}'은 ${TABLE_ROLES.join('·')} 가운데 하나가 아니다`);
    const a = readTime(start);
    const b = readTime(end);
    if (a === null) problems.push(`${at}의 시작 '${start}'은 오프셋이 붙은 ISO 8601 시각이 아니다`);
    if (b === null) problems.push(`${at}의 끝 '${end}'은 오프셋이 붙은 ISO 8601 시각이 아니다`);
    if (a !== null && b !== null && b < a) problems.push(`${at}의 끝 ${end}이 시작 ${start}보다 이르다`);
    pairs.push(`${role} ${session}`);
  }
  return { problems, pairs };
}

// ---- A등급 구현 리뷰(ADR-0381, 계획 FIX-roles-agrade §2) ----

// A0: --base 커밋 docs/lanes/coord.md의 펜스 밖 적용 시각 줄(계획 §2 정한 세부 1). 파일이나 줄이 없으면 null(A 규칙을 모두 끈다)
function readApplyAt(run, base) {
  const r = run(['cat-file', 'blob', `${base}:${COORD}`]);
  if (r.status !== 0) return null;
  const found = unfenced(r.out.toString('utf8').replace(/\r\n/g, '\n').split('\n')).filter(({ line }) => line.startsWith(APPLY_LINE));
  if (found.length === 0) return null;
  const what = `${COORD}의 'ADR-0381 적용 시각' 줄`;
  if (found.length > 1) throw new RunError(`${what}이 ${found.length}개다(${found.map((f) => f.i + 1).join('·')}번째 줄, 하나만 둔다)`);
  const m = found[0].line.slice(APPLY_LINE.length).match(APPLY_TOKEN);
  const at = m ? readTime(m[1]) : null;
  if (at === null) throw new RunError(`${what}(${found[0].i + 1}번째)의 시각을 읽지 못했다(콜론 뒤 공백 다음에 오프셋이 붙은 ISO 8601 시각을 둔다)`);
  return at;
}

// A1: 범위 안 첫 plan 커밋의 작성 시각이 적용 시각과 같거나 뒤인 묶음(새 묶음). 범위에 plan이 없으면 새 묶음이 아니다(정한 세부 2)
function freshBatches(commits, applyAt) {
  const fresh = new Set();
  if (applyAt === null) return fresh;
  const seen = new Set();
  for (const c of commits) {
    if (!c.batch || c.role !== 'plan' || seen.has(c.batch)) continue;
    seen.add(c.batch);
    if (c.authorAt !== null && c.authorAt >= applyAt) fresh.add(c.batch);
  }
  return fresh;
}

// A 묶음 review 커밋의 종류(c.reviewKind): Review-Of 값, 또는 gradeAt 앞의 Review-Of 없는 review는 test(결정 7), 그 밖은 모름(null).
// c.reviewSub는 자기 하위 절을 바꿔야 세는 커밋(Review-Of를 바르게 단 것)의 하위 절 이름이다(A6).
// gradeAt 뒤의 Review-Of 없는 review는 [꼬리말](A5)
function readReviewKinds(list, gradeAt, id, fail) {
  for (const c of list) {
    if (c.role !== 'review') continue;
    const bare = c.reviewOfs.length === 0;
    c.reviewKind = c.reviewOf ?? (bare && c.index < gradeAt.index ? 'test' : null);
    c.reviewSub = c.reviewOf ? SUB[c.reviewOf] : null;
    if (bare && c.index > gradeAt.index) fail('꼬리말', id, c.sha, 'Batch-Grade: A 묶음의 review 커밋에 Review-Of가 없다');
  }
}

// A7~A10: A 묶음의 구현 리뷰 구성·차례·세션. fixes는 코드 고침 커밋(.md만 바꾼 것을 뺀 구현 쪽 커밋), irText는 머리 계획 파일 '구현 리뷰' 하위 절
function checkGradeA({ id, label, list, counted, first, fixes, irText, fail }) {
  const implReviews = counted.filter((c) => c.reviewKind === 'impl');
  if (implReviews.length === 0) {
    fail('구성', id, null, `${label} 묶음에 Review-Of: impl review 커밋이 없다(구현 리뷰, ADR-0381 결정 8: 완성 기간에도 막는다)`);
  } else {
    const firstReview = implReviews[0];
    const impl = first.get('impl');
    if (impl && firstReview.index < impl.index) fail('차례', id, firstReview.sha, A8A);
    const lastFix = fixes.at(-1);
    if (lastFix && implReviews.at(-1).index < lastFix.index) fail('차례', id, lastFix.sha, A8B);
    // A9: 첫 센 구현 리뷰 뒤의 impl 커밋은 'IR-NN 시험 없음: <까닭>' 줄을 달고, 그 IR-NN은 '구현 리뷰' 하위 절에 '시험 없음'과 함께 있다
    const irLines = (irText ?? '').split('\n');
    for (const c of fixes.filter((x) => x.role === 'impl' && x.index > firstReview.index)) {
      const ids = [...new Set(c.message.split('\n').map((l) => l.match(IR_NO_TEST)?.[1]).filter(Boolean))];
      if (ids.length === 0) fail('차례', id, c.sha, A9A);
      for (const ir of ids) {
        const named = new RegExp(`(?:^|[^A-Za-z0-9-])${ir}(?!\\d)`);
        if (!irLines.some((l) => named.test(l) && l.includes('시험 없음'))) fail('차례', id, c.sha, `${ir}의 '시험 없음'이 계획 파일 '구현 리뷰' 하위 절에 없다`);
      }
    }
  }
  // A10: 시험 리뷰와 구현 리뷰의 세션이 겹치지 않는다(세지 않은 커밋도 그 종류로 센다)
  const by = { test: new Set(), impl: new Set() };
  const told = new Set();
  for (const c of list) {
    if (!c.reviewKind || !c.session) continue;
    by[c.reviewKind].add(c.session);
    if (by.test.has(c.session) && by.impl.has(c.session) && !told.has(c.session)) {
      told.add(c.session);
      fail('세션', id, c.sha, `세션 ${c.session}가 묶음 ${id}에서 시험 리뷰와 구현 리뷰를 함께 맡았다(ADR-0381 결정 2)`);
    }
  }
}

// A11: 머리 계획 파일의 '리뷰' 절 아래 하위 절. 시험 먼저 A 묶음은 '시험 리뷰'·'구현 리뷰', 정방향은 '구현 리뷰'만. 수준 2 제목은 실패(결정 3)
function gradePlanProblems(lines, hs, path, testFirst) {
  const out = [];
  for (const name of testFirst ? [SUB.test, SUB.impl] : [SUB.impl]) {
    const found = subsections(lines, hs, name);
    if (found.length === 0) out.push(`${path}의 '리뷰' 절 아래에 '${name}' 하위 절(###)이 없다`);
    else if (!found.some((r) => sectionFilled(lines, hs, r))) out.push(`${path}의 '${name}' 하위 절이 비었다`);
    else if (name === SUB.impl && !found.some((r) => lines.slice(r.from, r.to).some((l) => l.includes('판정')))) out.push(`${path}의 '${name}' 하위 절에 '판정' 줄이 없다`);
  }
  for (const name of [SUB.test, SUB.impl]) {
    if (hs.some((h) => h.level === 2 && h.name === name)) out.push(`${path}의 '${name}'는 ## 절이 아니라 '리뷰' 아래 ###로 둔다`);
  }
  return out;
}

// 코드 묶음의 코드 고침 커밋: 구현 쪽(impl, Fix-By: impl) 가운데 바꾼 파일이 모두 .md인 것을 뺀 것(ADR-0372 T6, ADR-0381 A8ⓑ·A9)
const codeFixes = (list) => list.filter((c) => c.acting === 'impl' && !c.files.every((p) => p.endsWith('.md')));

// ---- 새 절차 묶음(ADR-0523) ----

// 묶음 줄을 돌려주고 구성(RB-02·RB-03), QA 문서(RB-07), 차례(RB-08)의 실패를 더한다.
// 구성에 걸리면 나머지는 보지 않는다(계획 §4의 5)
function checkNewBatch({ id, list, readBlob, base, head, fail }) {
  const count = (r) => list.filter((c) => c.role === r).length;
  const summary = `묶음 ${id}: ${count('qa') ? 'QA' : '구현'} 커밋 ${list.length}개(${NEW_BATCH_ROLES.map((r) => `${r} ${count(r)}`).join('·')})`;

  const mixed = ROLES.filter((r) => !NEW_BATCH_ROLES.includes(r) && count(r));
  if (mixed.length) fail('구성', id, null, `새 절차 묶음에 지난 절차의 ${mixed.join('·')} 커밋이 섞였다(build·qa·record만 쓴다, ADR-0523)`);
  const planPath = `docs/review/plans/${id}.md`;
  const started = readBlob(base, planPath) !== null;
  if (started) fail('구성', id, null, `바탕에 ${planPath}가 있는 묶음은 지난 절차로 시작했으므로 지난 절차로 끝낸다(build·qa를 달지 않는다, ADR-0523)`);
  if (mixed.length || started || !count('qa')) return summary;

  const qaPath = `docs/review/qa/${id}.md`;
  if (!readBlob(head, qaPath)?.trim()) fail('QA 문서', id, null, `머리 커밋에 ${qaPath}가 없거나 비었다`);
  const lastBuild = list.filter((c) => c.role === 'build' && c.files.some((p) => !p.endsWith('.md'))).at(-1);
  if (lastBuild && !list.some((c) => c.role === 'qa' && c.index > lastBuild.index)) {
    fail('차례', id, lastBuild.sha, '코드를 바꾼 마지막 build 커밋 뒤에 qa 커밋이 없다(고친 곳을 QA가 다시 본다, ADR-0523)');
  }
  return summary;
}

// ---- 본체 ----

/**
 * 범위(base..head)의 커밋을 읽어 묶음마다 꼬리말·차례·구성·계획 파일·담당 표를 본다.
 * 검사 하나가 실패해도 멈추지 않고 실패를 모두 모아 돌려준다(한 번에 고칠 수 있게).
 * @returns {{ fails: string[], summaries: string[], batches: number, commits: number }}
 */
function check(opt) {
  const run = gitIn(opt.root);
  const top = run(['rev-parse', '--git-dir']);
  if (top.status !== 0) throw new RunError(`${opt.root}는 git 저장소가 아니다: ${top.err}`);
  const base = resolveCommit(run, opt.base);
  const head = resolveCommit(run, opt.head);
  const shas = must(run, ['rev-list', '--reverse', '--topo-order', `${base}..${head}`], undefined, '범위를 읽지 못했다')
    .toString('utf8')
    .split('\n')
    .filter(Boolean);
  if (shas.length === 0) throw new RunError(`범위 ${opt.base}..${opt.head}에 커밋이 없다(빈 범위는 통과로 치지 않는다)`);

  const commits = readCommits(run, shas);
  const files = readFiles(run, commits);
  const fails = [];
  const fail = (name, batch, sha, reason) => fails.push(`[${name}] ${batch ?? '-'} ${sha ? sha.slice(0, SHORT) : '-'} ${reason}`);

  commits.forEach((c, i) => {
    Object.assign(c, readTrailers(c), { index: i, files: files.get(c.sha) });
  });
  // A0·A1: 적용 시각 줄이 없으면 새 묶음이 없고 Batch-Grade·Review-Of를 읽지 않는다(지금 동작 그대로)
  const fresh = freshBatches(commits, readApplyAt(run, base));
  for (const c of commits) if (fresh.has(c.batch) && !NEW_ROLES.includes(c.role)) readGradeTrailers(c);
  // 새 절차 묶음: build나 qa 커밋이 하나라도 있다(ADR-0523)
  const newBatches = new Set(commits.filter((c) => c.batch && NEW_ROLES.includes(c.role)).map((c) => c.batch));

  // 커밋 하나로 보는 검사: ① 꼬리말, ② 범위, ⑤ 시험 파일, ⑥ 코드 경로
  for (const c of commits) {
    for (const p of c.problems) fail('꼬리말', c.batch, c.sha, p);
    if (c.parents.length > 1) fail('범위', c.batch, c.sha, `합치기 커밋이다(부모 ${c.parents.length}개). 묶음은 올린 뒤 앞으로 감기로 합친다`);
    if (c.acting === 'impl') {
      for (const p of c.files.filter(isTestPath)) fail('시험 파일', c.batch, c.sha, `${c.role === 'review-fix' ? '구현 쪽 리뷰 반영' : '구현'} 커밋이 시험 파일 ${p}를 바꿨다`);
    }
    if (NO_CODE.has(c.role)) {
      for (const p of c.files.filter((f) => !isDocPath(f))) fail('코드 경로', c.batch, c.sha, `${c.role} 커밋이 문서 밖 경로 ${p}를 바꿨다(docs/ 아래와 코드 경로 밖의 .md만 된다)`);
    }
    if (c.role === 'qa') {
      for (const p of c.files.filter((f) => !isQaPath(f))) fail('코드 경로', c.batch, c.sha, `qa 커밋이 시험 파일·문서·${QA_DIRS.join('·')} 밖 경로 ${p}를 바꿨다(제품 코드는 build 커밋이 고친다)`);
    }
  }

  // ⑦ 세션: 범위 전체에서 세션 하나는 역할 하나(처음 나온 커밋의 역할)만 맡는다. 새 절차 커밋은 아래에서 따로 본다(계획 §4의 6)
  const firstRole = new Map();
  const told = new Set();
  for (const c of commits) {
    if (!c.session || !c.acting || newBatches.has(c.batch) || NEW_ROLES.includes(c.role)) continue;
    const first = firstRole.get(c.session);
    if (first === undefined) firstRole.set(c.session, c.acting);
    else if (first !== c.acting && !told.has(`${c.session} ${c.acting}`)) {
      told.add(`${c.session} ${c.acting}`);
      fail('세션', c.batch, c.sha, `세션 ${c.session}가 ${first}와 ${c.acting}을 함께 맡았다`);
    }
  }

  // 새 절차: 한 세션이 build와 qa를 함께 맡지 않는다(묶음이 달라도, 세션마다 한 번만 적는다)
  const newRole = new Map();
  const toldNew = new Set();
  for (const c of commits) {
    if (!c.session || !NEW_ROLES.includes(c.role)) continue;
    const first = newRole.get(c.session) ?? c.role;
    newRole.set(c.session, first);
    if (first === c.role || toldNew.has(c.session)) continue;
    toldNew.add(c.session);
    fail('세션', c.batch, c.sha, `세션 ${c.session}가 ${first}와 ${c.role}를 함께 맡았다(QA는 구현하지 않은 세션이 한다, ADR-0523)`);
  }

  // 묶음마다: ③ 차례, ④ 구성, ⑧ 계획 파일, ⑨ 담당 표
  const batches = new Map();
  for (const c of commits) {
    if (!c.batch) continue;
    if (!batches.has(c.batch)) batches.set(c.batch, []);
    batches.get(c.batch).push(c);
  }
  const summaries = [];
  const readBlob = (rev, path) => {
    const r = run(['cat-file', 'blob', `${rev}:${path}`]);
    return r.status === 0 ? r.out.toString('utf8') : null;
  };
  for (const [id, list] of batches) {
    if (newBatches.has(id)) {
      summaries.push(checkNewBatch({ id, list, readBlob, base, head, fail }));
      continue;
    }
    const roles = list.map((c) => c.role).filter(Boolean);
    // 종류: Batch-Kind: test-only를 단 plan 커밋 → 시험만, doc 커밋 → 문서, record만 → 기록만, 그 밖 → 코드
    const kind = list.some((c) => c.testOnly)
      ? '시험만'
      : roles.includes('doc')
        ? '문서'
        : roles.length > 0 && roles.every((r) => r === 'record')
          ? '기록만'
          : '코드';
    // 차례: 코드 묶음에서 Batch-Order를 바르게 단 마지막 plan 커밋의 값(없으면 시험 먼저, ADR-0372 T9).
    // impl-first면 정방향(종류는 그대로 코드, 줄에만 '(정방향)')
    const ordered = kind === '코드' ? list.filter((c) => c.role === 'plan' && c.order) : [];
    const forward = ordered.length > 0 && ordered.at(-1).order === IMPL_FIRST;
    // A 묶음(A2): 새 코드 묶음에서 Batch-Grade: A를 바르게 단 첫 plan 커밋(gradeAt)이 있다. 늦게 단 것도 된다(결정 7)
    const gradeAt = fresh.has(id) && kind === '코드' ? list.find((c) => c.role === 'plan' && c.grade === GRADE_A) : undefined;
    const gradeA = gradeAt !== undefined;
    const label = gradeA ? (forward ? '코드(정방향·A)' : '코드(A)') : forward ? '코드(정방향)' : kind;
    const count = (r) => list.filter((c) => c.role === r).length;
    summaries.push(`묶음 ${id}: ${label} 커밋 ${list.length}개(${ROLES.map((r) => `${r} ${count(r)}`).join('·')})`);
    if (kind === '기록만') continue;

    if (gradeA) readReviewKinds(list, gradeAt, id, fail);

    // review·verify 커밋은 그 묶음 계획 파일의 자기 절('리뷰'·'검증')을 첫 부모보다 바꿔야 센다(계획 W7-L1-roles-testonly 8).
    // A 묶음에서 Review-Of를 바르게 단 review는 '리뷰' 절 아래 자기 하위 절('시험 리뷰'·'구현 리뷰')을 바꿔야 센다(A6).
    // 세지 않는 커밋은 구성·차례에서 없는 것으로 보고, 세션·담당 표에서는 그 역할로 센다
    const planPath = `docs/review/plans/${id}.md`;
    const own = { review: '리뷰', verify: '검증' };
    const blobAt = (rev) => readBlob(rev, planPath);
    for (const c of list) {
      const sub = gradeA ? c.reviewSub : null;
      const name = sub ?? own[c.role];
      if (!name || (kind === '문서' && c.role !== 'review')) continue;
      let changed = false;
      if (c.files.includes(planPath)) {
        const now = blobAt(c.sha);
        const mine = now === null ? null : sectionText(now, name, Boolean(sub));
        const old = c.parents.length ? blobAt(c.parents[0]) : null;
        const theirs = old === null ? null : sectionText(old, name, Boolean(sub));
        changed = mine !== null && (theirs === null ? mine !== '' : mine !== theirs);
      }
      if (!changed) {
        c.uncounted = true;
        fail('구성', id, c.sha, sub ? `review 커밋이 계획 파일 '${sub}' 하위 절을 바꾸지 않았다(${planPath}, 첫 부모와 견줌)` : `${c.role} 커밋이 계획 파일 '${name}' 절을 바꾸지 않았다(${planPath}, 첫 부모와 견줌)`);
      }
    }
    const counted = list.filter((c) => !c.uncounted);

    const first = new Map();
    for (const c of counted) if (c.role && !first.has(c.role)) first.set(c.role, c);
    // 차례: 역할마다 처음 나온 커밋이 그보다 앞서야 할 역할의 첫 커밋보다 먼저 오면 그 먼저 나온 커밋의 실패다.
    // 리뷰와 검증 사이의 차례는 보지 않는다(계획 W7-L1-roles-testonly 7의 4)
    const order = kind === '코드' ? CODE_ORDER : kind === '시험만' ? TEST_ONLY_ORDER : DOC_ORDER;
    const before = kind === '문서' ? DOC_BEFORE : kind === '시험만' ? TEST_ONLY_BEFORE : forward ? FORWARD_BEFORE : CODE_BEFORE;
    for (const r of order) {
      const c = first.get(r);
      if (!c) continue;
      const later = (before[r] ?? []).filter((q) => first.has(q) && first.get(q).index > c.index);
      if (later.length) fail('차례', id, c.sha, `첫 ${r} 커밋이 첫 ${later.join('·')} 커밋보다 먼저 왔다`);
    }
    // 차례를 정한 때: 마지막 값을 단 plan 커밋이 이어진 덩이의 첫 커밋이 첫 impl·첫 test보다 앞이다(계획 W8-L1-roles-implfirst 1의 1, ADR-0372 T9).
    // 정방향은 늘 보고, 시험 먼저는 앞의 정방향을 바꿀 때만 본다(꼬리말 없음이 시험 먼저라서). 늦어도 그 값의 차례로 나머지 검사를 한다
    if (ordered.length) {
      const final = ordered.at(-1).order;
      let k = ordered.length - 1;
      while (k > 0 && ordered[k - 1].order === final) k--;
      const declared = ordered[k];
      const passed = ['impl', 'test'].filter((q) => first.has(q) && first.get(q).index < declared.index);
      if ((final === IMPL_FIRST || k > 0) && passed.length) {
        fail('차례', id, declared.sha, `Batch-Order를 단 plan 커밋이 첫 ${passed.join('·')} 커밋보다 늦다(일이 시작된 뒤에는 ${final === IMPL_FIRST ? '정방향' : '시험 먼저'}으로 바꾸지 못한다)`);
      }
    }
    // 시험 고정(ADR-0372 T3): 시험 먼저 코드 묶음과 시험만 묶음은 시험 파일을 바꾼 마지막 시험 쪽 커밋 뒤에 센 review 커밋이 있다.
    // 시험 먼저 A 묶음은 센 시험 리뷰로만 채우고 T3 줄 대신 A8ⓒ 줄을 낸다
    if ((kind === '코드' && !forward) || kind === '시험만') {
      const lastTest = list.filter((c) => c.acting === 'test' && c.files.some(isTestPath)).at(-1);
      const fixed = (c) => c.role === 'review' && (!gradeA || c.reviewKind === 'test') && c.index > lastTest.index;
      if (lastTest && !counted.some(fixed)) fail('차례', id, lastTest.sha, gradeA ? A8C : FROZEN);
    }
    // 마지막 verify는 마지막 고침보다 뒤다(계획 W7-L1-roles-testonly 7의 1·2·5, ADR-0372 T6). 코드 묶음은 .md만 바꾸지 않은 구현 쪽 커밋,
    // 시험만 묶음은 시험 파일을 바꾼 시험 쪽 커밋이 고침이다. verify가 없으면 보지 않는다(verify는 없어도 된다)
    if (kind !== '문서') {
      const fixes = kind === '코드' ? codeFixes(list) : list.filter((c) => c.acting === 'test' && c.files.some(isTestPath));
      const verifies = counted.filter((c) => c.role === 'verify');
      const lastFix = fixes.at(-1);
      if (lastFix && verifies.length && verifies.at(-1).index < lastFix.index) {
        fail('차례', id, lastFix.sha, kind === '코드' ? '마지막 코드 고침 커밋 뒤에 verify 커밋이 없다' : '시험 파일을 고친 마지막 시험 쪽 커밋 뒤에 verify 커밋이 없다');
      }
    }
    if (kind !== '문서' && first.has('review-fix')) {
      const fix = first.get('review-fix');
      const gate = ['review', 'verify'].filter((q) => first.has(q)).map((q) => first.get(q));
      if (gate.length && fix.index < Math.min(...gate.map((c) => c.index))) {
        fail('차례', id, fix.sha, `첫 review-fix 커밋이 첫 ${gate.map((c) => c.role).join('·')} 커밋보다 먼저 왔다`);
      }
    }

    // 리뷰 반영은 지적마다 시험 먼저: Fix-By: impl 커밋의 Finding마다 앞에 같은 값의 Fix-By: test 커밋이 같은 묶음에 있다.
    // 바꾼 파일이 모두 .md인 Fix-By: impl 커밋만 예외다
    const tested = new Set();
    for (const c of list) {
      if (c.acting === 'test' && c.role === 'review-fix') for (const f of c.findings) tested.add(f);
      if (c.acting !== 'impl' || c.role !== 'review-fix' || c.files.every((p) => p.endsWith('.md'))) continue;
      const untested = c.findings.filter((f) => !tested.has(f));
      if (untested.length) fail('차례', id, c.sha, `지적 ${untested.join('·')}의 Fix-By: impl 커밋 앞에 같은 묶음의 Fix-By: test 커밋이 없다(리뷰 반영도 시험 먼저)`);
    }

    // 구성(ADR-0372 T1·T4·T5): verify는 없어도 된다
    const need = kind === '문서' ? DOC_ORDER : kind === '시험만' ? TEST_ONLY_NEED : forward ? FORWARD_NEED : CODE_NEED;
    const missing = need.filter((r) => !first.has(r));
    if (missing.length) fail('구성', id, null, `${label} 묶음에 ${missing.join('·')} 커밋이 없다`);
    if (kind === '시험만') {
      const extra = [...new Set(list.filter((c) => c.role === 'impl' || c.role === 'doc' || (c.role === 'review-fix' && c.fixBy === 'impl')).map((c) => (c.role === 'review-fix' ? 'Fix-By: impl' : c.role)))];
      if (extra.length) fail('구성', id, null, `시험만 묶음에 ${extra.join('·')} 커밋이 섞였다(구현이 있으면 Batch-Kind를 빼고 코드 묶음으로 한다)`);
      // 시험 쪽 커밋(test, Fix-By: test)은 시험 파일과 문서 경로만 바꾼다
      for (const c of list.filter((x) => x.acting === 'test')) {
        for (const p of c.files.filter((f) => !isTestPath(f) && !isDocPath(f))) {
          fail('코드 경로', id, c.sha, `시험만 묶음의 시험 쪽 커밋이 시험 파일·문서 밖 경로 ${p}를 바꿨다`);
        }
      }
    }
    // Batch-Order는 코드 묶음에만 단다(계획 W8-L1-roles-implfirst 1의 2). 값과 상관없이 plan 커밋에 있으면 실패다
    if ((kind === '시험만' || kind === '문서') && list.some((c) => c.role === 'plan' && c.hasOrder)) {
      fail('구성', id, null, `${kind} 묶음에는 Batch-Order를 달지 않는다`);
    }
    // A3: 새 시험만·문서 묶음의 plan 커밋에는 Batch-Grade를 달지 않는다(값 상관없이, ADR-0381 결정 1)
    if (fresh.has(id) && (kind === '시험만' || kind === '문서') && list.some((c) => c.role === 'plan' && c.grades.length)) {
      fail('구성', id, null, `${kind} 묶음에는 Batch-Grade를 달지 않는다`);
    }
    // 정방향 묶음의 시험 쪽 커밋(test, Fix-By: test)은 시험 파일과 문서 경로만 바꾼다(빈 뼈대가 필요 없다, 계획 W8-L1-roles-implfirst 1의 5)
    if (forward) {
      for (const c of list.filter((x) => x.acting === 'test')) {
        for (const p of c.files.filter((f) => !isTestPath(f) && !isDocPath(f))) {
          fail('코드 경로', id, c.sha, `정방향 묶음의 시험 쪽 커밋이 시험 파일·문서 밖 경로 ${p}를 바꿨다`);
        }
      }
    }
    if (kind === '문서') {
      const extra = ['test', 'impl', 'review-fix', 'verify'].filter((r) => first.has(r));
      if (extra.length) fail('구성', id, null, `문서 묶음에 ${extra.join('·')} 커밋이 섞였다`);
    }

    // 계획 파일(머리 커밋의 것)
    const path = `docs/review/plans/${id}.md`;
    const headPlan = blobAt(head);
    // A 묶음의 구현 리뷰 구성·차례·세션(A7~A10)
    if (gradeA) {
      const irText = headPlan === null ? null : sectionText(headPlan, SUB.impl, true);
      checkGradeA({ id, label, list, counted, first, fixes: codeFixes(list), irText, fail });
    }
    if (headPlan === null) {
      fail('계획 파일', id, null, `머리 커밋에 ${path}가 없다`);
      continue;
    }
    const lines = headPlan.replace(/\r\n/g, '\n').split('\n');
    const hs = headings(lines);
    // 절(ADR-0372 T7): '리뷰'는 review 커밋이 있거나 review가 꼭 있어야 하는 묶음(시험 먼저 코드, 시험만), '검증'은 verify 커밋이 있을 때
    const needReview = roles.includes('review') || !forward;
    const codeSections = ['실패 확인', ...(needReview ? ['리뷰'] : []), ...(roles.includes('verify') ? ['검증'] : []), '담당 표'];
    let tableRange = null;
    for (const name of kind === '문서' ? DOC_SECTIONS : codeSections) {
      const found = sections(lines, hs, name);
      if (found.length === 0) fail('계획 파일', id, null, `${path}에 '${name}' 절(## 또는 ###)이 없다`);
      else if (!found.some((r) => sectionFilled(lines, hs, r))) fail('계획 파일', id, null, `${path}의 '${name}' 절이 비었다`);
      if (name === '담당 표' && found.length) tableRange = found[0];
    }
    if (gradeA) for (const p of gradePlanProblems(lines, hs, path, !forward)) fail('계획 파일', id, null, p);

    // 담당 표
    if (!tableRange) continue;
    const table = readTable(lines, tableRange);
    for (const p of table.problems) fail('담당 표', id, null, p);
    if (table.problems.length && table.pairs.length === 0) continue;
    const seen = new Set();
    for (const c of list) {
      if (!c.session || !c.acting || c.acting === 'record') continue;
      const key = `${c.acting} ${c.session}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (!table.pairs.includes(key)) fail('담당 표', id, null, `커밋의 역할 ${c.acting}·세션 ${c.session}가 담당 표에 없다`);
    }
  }

  return { fails, summaries, batches: batches.size, commits: commits.length };
}

function main(argv) {
  let result;
  try {
    result = check(parseArgs(argv));
  } catch (e) {
    console.log(errorLine(e instanceof RunError ? e.message : `실행하지 못했다: ${e.message}`));
    return 2;
  }
  const out = [...result.summaries, ...result.fails.map((f) => (gh ? `::error::${escape(f)}` : `실패: ${escape(f)}`))];
  if (result.fails.length === 0) out.push(`통과: 묶음 ${result.batches}개, 커밋 ${result.commits}개`);
  console.log(out.join('\n'));
  return result.fails.length ? 1 : 0;
}

await runIfMain(import.meta.url, () => main(process.argv.slice(2)));
