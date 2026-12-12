// ci-base.mjs(푸시 CI의 비교 기준 고르기)와 그 값을 쓰는 워크플로를 보는 시험(CIB ①~⑦, INF-010, 묶음 FIX-ci-push-base).
// 실제 임시 git 저장소와 127.0.0.1 가짜 GitHub API로 스크립트를 자식 프로세스로 띄운다. 바깥 네트워크에는 나가지 않는다.
// 실행(저장소 루트): node --test tools/ci/ci-base.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';
import { commit, git, repo, tempDir } from './git-fixture.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, 'ci-base.mjs');
const CHANGES = join(HERE, 'changes.mjs');
const REPOSITORY = 'example/repo';
const ZERO = '0'.repeat(40);
// 스크립트의 API 시간 제한(20초)보다 길고 Node fetch의 기본 제한(300초)보다 짧다. 넘기면 죽이고 실패로 본다
const CHILD_LIMIT_MS = 60_000;

// ── 도움 함수 ──

/** 주변의 GITHUB_*(CI 자신의 값)·NODE_*·프록시 설정을 뺀 환경에 시험 값만 더한다 */
function cleanEnv(extra) {
  const kept = Object.entries(process.env).filter(([k]) => !/^(GITHUB_|NODE_)|_PROXY$/i.test(k));
  return { ...Object.fromEntries(kept), ...extra };
}

/** 같은 프로세스의 가짜 서버가 답할 수 있게 비동기로 띄운다 */
function runNode(args, { cwd, env = {} }) {
  return new Promise((done) => {
    const options = { cwd, env: cleanEnv(env), encoding: 'utf8', timeout: CHILD_LIMIT_MS, killSignal: 'SIGKILL' };
    const child = execFile(process.execPath, args, options, (_error, stdout, stderr) => {
      done({ status: child.exitCode, signal: child.signalCode, stdout, stderr });
    });
  });
}

/** 가짜 GitHub API. respond(req, res)가 답하고, 받은 요청을 requests에 남긴다. 시험이 끝나면 닫는다 */
async function fakeApi(t, respond) {
  const requests = [];
  const server = createServer((req, res) => {
    requests.push({ method: req.method, url: req.url, authorization: req.headers.authorization });
    respond(req, res);
  });
  await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
  const close = () =>
    new Promise((closed) => {
      server.close(closed);
      server.closeAllConnections();
    });
  t.after(close);
  return { url: `http://127.0.0.1:${server.address().port}`, requests, close };
}

const send = (status, body) => (_req, res) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(body);
};
const sendRuns = (runs) => send(200, JSON.stringify({ total_count: runs.length, workflow_runs: runs }));
// GitHub '워크플로 실행 목록' 응답 항목에서 이 일에 걸리는 칸
const run = (head_sha, conclusion) => ({ name: 'ci', event: 'push', head_branch: 'develop', status: 'completed', conclusion, head_sha });

let shared;
/**
 * 시험들이 읽기만 하는 저장소(한 번만 만든다). 한 줄 이력 old → a → b → c → next와, old에서 갈라진 side.
 * b는 infra만, c는 docs만 바꾼다. 작업 폴더는 next에 있다.
 */
function history() {
  if (shared) return shared;
  const dir = repo('ci-base-');
  const old = commit(dir, { 'README.md': '처음\n', 'infra/a.tf': '\n', 'docs/a.md': '글\n' }, 'old');
  const a = commit(dir, { 'docs/a.md': '글 a\n' }, 'a');
  const b = commit(dir, { 'infra/a.tf': '# b\n' }, 'b');
  const c = commit(dir, { 'docs/a.md': '글 c\n' }, 'c');
  const next = commit(dir, { 'docs/a.md': '글 next\n' }, 'next');
  const side = git(dir, 'commit-tree', `${old}^{tree}`, '-p', old, '-m', 'side');
  shared = { dir, old, a, b, c, next, side };
  return shared;
}

/** ci-base.mjs를 띄우고 끝 코드·출력·GITHUB_OUTPUT에 쓴 줄을 돌려준다. env 값이 undefined면 그 변수를 주지 않는다 */
async function ciBase({ api, head = history().c, args = ['--head', head], env = {} }) {
  const output = join(tempDir('ci-base-out-'), 'output');
  const merged = { GITHUB_API_URL: api, GITHUB_REPOSITORY: REPOSITORY, GITHUB_REF_NAME: 'develop', GITHUB_OUTPUT: output, ...env };
  const given = Object.fromEntries(Object.entries(merged).filter(([, v]) => v !== undefined));
  const r = await runNode([SCRIPT, ...args], { cwd: history().dir, env: given });
  const written = existsSync(output) ? readFileSync(output, 'utf8') : '';
  return { ...r, written, lines: written.split(/\r?\n/).filter(Boolean) };
}

const warnings = (r) => r.stdout.split(/\r?\n/).filter((l) => l.startsWith('::warning::'));
function assertBase(r, expected, message) {
  assert.deepEqual({ status: r.status, signal: r.signal }, { status: 0, signal: null }, `${message}\n${r.stderr}`);
  assert.deepEqual(r.lines, [`base=${expected}`], message);
  assert.equal(warnings(r).length, expected === '' ? 1 : 0, `${message}: 경고 줄 수\n${r.stdout}`);
}

/** changes.mjs가 그 기준으로 켜는 범위 */
async function scopesFrom(base, head) {
  const r = await runNode([CHANGES, '--base', base, '--head', head], { cwd: history().dir });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout).scopes;
}
const turnedOn = (scopes) => Object.keys(scopes).filter((k) => scopes[k]);

// ── 기준 고르기 ──

test('CIB ① 밀려 취소된 실행은 건너뛰고 끝까지 돈 마지막 실행을 기준으로 골라, 그 사이 변경의 범위도 켜진다', async (t) => {
  const { a, b, c } = history();
  const api = await fakeApi(t, sendRuns([run(b, 'cancelled'), run(a, 'success')]));
  const r = await ciBase({ api: api.url, head: c });
  assertBase(r, a, 'A(success) → B(cancelled) → C의 기준은 A다');
  // 바로 앞 푸시 B와 견주면 B가 바꾼 infra가 빠진다(고치려는 빈틈)
  assert.deepEqual(turnedOn(await scopesFrom(b, c)), ['docs']);
  assert.deepEqual(turnedOn(await scopesFrom(r.lines[0].slice('base='.length), c)), ['docs', 'infra']);
});

test('CIB ② failure로 끝난 실행은 기준이 되고, 끝까지 돌지 못한 결론은 건너뛴다', async (t) => {
  const { old, a, b } = history();
  for (const conclusion of ['timed_out', 'skipped', 'startup_failure', 'cancelled', 'action_required', null]) {
    const api = await fakeApi(t, sendRuns([run(b, conclusion), run(a, 'failure'), run(old, 'success')]));
    assertBase(await ciBase({ api: api.url }), a, `${conclusion}은 건너뛰고 다음 failure를 고른다`);
  }
});

test('CIB ③ 머리 커밋·조상이 아닌 커밋·이력에 없는 커밋·꼴이 틀린 head_sha는 건너뛴다', async (t) => {
  const { a, b, c, next, side } = history();
  const skipped = {
    '머리 커밋 자신': c,
    '머리 뒤의 커밋(작업 폴더의 HEAD)': next,
    '갈라진 가지의 커밋': side,
    '이력에 없는 커밋(강제 푸시 뒤)': 'deadbeef'.repeat(5),
    '새 가지의 0': ZERO,
    '짧은 해시': b.slice(0, 12),
    '커밋을 가리키는 이름': `${c}~1`,
    '줄바꿈 뒤에 다른 값': `${b}\nbase=${b}`,
    '글이 아닌 값': 1234,
    '빈 값': null,
  };
  for (const [what, sha] of Object.entries(skipped)) {
    const api = await fakeApi(t, sendRuns([run(sha, 'success'), run(a, 'success')]));
    assertBase(await ciBase({ api: api.url, head: c }), a, `${what}은 건너뛴다`);
  }
});

// ── 찾지 못함·API 실패 ──

test('CIB ④ 맞는 실행이 없거나 API가 실패하면 빈 기준과 경고 한 줄을 내고 0으로 끝난다', async (t) => {
  const { a, b, c } = history();
  const good = JSON.stringify({ workflow_runs: [run(a, 'success')] });
  const cases = {
    '실행이 하나도 없음': sendRuns([]),
    '취소된 실행뿐': sendRuns([run(b, 'cancelled'), run(a, 'cancelled')]),
    'HTTP 500(본문은 멀쩡함)': send(500, good),
    'HTTP 403(본문은 멀쩡함)': send(403, good),
    'JSON이 아님': send(200, '<html>잠시 뒤에</html>'),
    'workflow_runs 없음': send(200, JSON.stringify({ message: 'ok' })),
    'workflow_runs가 배열이 아님': send(200, JSON.stringify({ workflow_runs: { 0: run(a, 'success') } })),
    '본문이 null': send(200, 'null'),
  };
  for (const [what, respond] of Object.entries(cases)) {
    const api = await fakeApi(t, respond);
    assertBase(await ciBase({ api: api.url }), '', what);
    assert.equal(api.requests.length, 1, `${what}: 요청은 한 번이다`);
  }
  // 듣는 곳이 없는 포트(방금 닫은 서버)
  const gone = await fakeApi(t, sendRuns([]));
  await gone.close();
  assertBase(await ciBase({ api: gone.url }), '', '연결 거부');
  // 빈 기준을 받은 범위 고르기는 전체를 켠다
  const scopes = await scopesFrom('', c);
  assert.deepEqual(turnedOn(scopes), Object.keys(scopes));
});

test('CIB ④b API가 답하지 않거나 본문을 끝내지 않아도 시간 초과로 빈 기준을 내고 0으로 끝난다', async (t) => {
  const { a } = history();
  const silent = await fakeApi(t, () => {});
  const halfway = await fakeApi(t, (_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.write(`{"workflow_runs":[${JSON.stringify(run(a, 'success'))}`);
  });
  const [noAnswer, noEnd] = await Promise.all([ciBase({ api: silent.url }), ciBase({ api: halfway.url })]);
  assertBase(noAnswer, '', '머리도 오지 않음');
  assertBase(noEnd, '', '본문이 끝나지 않음');
});

// ── 요청과 쓰는 법 ──

test('CIB ⑤ 요청 경로·쿼리와 토큰 머리가 맞고, 토큰이 없으면 머리를 보내지 않으며, 토큰을 출력하지 않는다', async (t) => {
  const { a } = history();
  const token = 'ci-base-test-token-7f3a';
  // [가지 이름, 원문에 있어야 하는 인코딩]. 둘째는 쿼리를 깨는 글자를 담은, git이 허용하는 이름이다
  for (const [branch, encoded] of [['release/1.0', 'branch=release%2F1.0'], ['hotfix/1+2&event=schedule#x%41', '%26event%3Dschedule%23x%2541']]) {
    const api = await fakeApi(t, sendRuns([run(a, 'success')]));
    // API 주소에 경로가 있어도(GitHub Enterprise의 /api/v3) 그 뒤에 붙인다
    const r = await ciBase({ api: `${api.url}/api/v3`, env: { GITHUB_REF_NAME: branch, GITHUB_TOKEN: token } });
    assertBase(r, a, branch);
    assert.equal(api.requests.length, 1, '요청은 한 번이다');
    const [request] = api.requests;
    const url = new URL(request.url, api.url);
    assert.equal(request.method, 'GET');
    assert.equal(url.pathname, `/api/v3/repos/${REPOSITORY}/actions/workflows/ci.yml/runs`);
    assert.deepEqual([...url.searchParams].sort(), [['branch', branch], ['event', 'push'], ['per_page', '100'], ['status', 'completed']]);
    assert.ok(request.url.includes(encoded), `가지 이름을 인코딩하지 않았다: ${request.url}`);
    assert.equal(request.authorization, `Bearer ${token}`);
    assert.ok(!`${r.stdout}${r.stderr}${r.written}`.includes(token), '토큰이 출력에 있다');
  }

  for (const [what, value] of [['토큰 변수 없음', undefined], ['토큰이 빈 값', '']]) {
    const api = await fakeApi(t, sendRuns([run(a, 'success')]));
    assertBase(await ciBase({ api: api.url, env: { GITHUB_TOKEN: value } }), a, what);
    assert.deepEqual(api.requests.map((q) => q.authorization), [undefined], what);
  }

  // 실패 경고에도 토큰이 없다. 받은 머리를 본문에 되돌려 주는 서버로 본다
  const echo = await fakeApi(t, (req, res) => send(401, JSON.stringify({ message: req.headers.authorization }))(req, res));
  const failed = await ciBase({ api: echo.url, env: { GITHUB_TOKEN: token } });
  assertBase(failed, '', 'HTTP 401');
  assert.ok(!`${failed.stdout}${failed.stderr}${failed.written}`.includes(token), '실패 출력에 토큰이 있다');
});

test('CIB ⑥ --head나 GITHUB_REPOSITORY·GITHUB_REF_NAME이 없으면 요청하지 않고 2로 끝난다', async (t) => {
  const api = await fakeApi(t, sendRuns([run(history().a, 'success')]));
  const cases = {
    '--head 없음': { args: [] },
    'GITHUB_REPOSITORY 없음': { env: { GITHUB_REPOSITORY: undefined } },
    'GITHUB_REF_NAME 없음': { env: { GITHUB_REF_NAME: undefined } },
  };
  for (const [what, options] of Object.entries(cases)) {
    const r = await ciBase({ api: api.url, ...options });
    assert.equal(r.status, 2, `${what}\n${r.stderr}`);
    assert.deepEqual(r.lines, [], `${what}: 기준을 쓰지 않는다`);
  }
  assert.equal(api.requests.length, 0);
});

// ── 워크플로 잇기 ──

const workflow = (name) => parseYaml(readFileSync(join(HERE, '..', '..', '.github', 'workflows', name), 'utf8'));

/**
 * `${{ ... }}` 식(또는 감싸지 않은 if)을 시험 문맥으로 계산한다. GitHub처럼 없는 칸은 빈 값으로 읽는다(`.`을 `?.`로 바꾼다).
 * ||·&&가 값을 돌려주는 것은 JavaScript와 같다.
 */
function evaluate(expression, { github = {}, steps = {}, needs = {}, inputs = {} }) {
  const body = String(expression).trim().replace(/^\$\{\{([\s\S]*)\}\}$/, '$1');
  assert.ok(!body.includes('${{'), `식 하나가 아니다: ${expression}`);
  const safe = body.replace(/'[^']*'|\.(?=[A-Za-z_])/g, (m) => (m === '.' ? '?.' : m));
  const value = new Function('github', 'steps', 'needs', 'inputs', `return (${safe});`)(github, steps, needs, inputs);
  return value ?? '';
}

const PUSHED = '1'.repeat(40); // 이번 푸시의 머리
const BEFORE = '2'.repeat(40); // 바로 앞 푸시
const FOUND = '3'.repeat(40); // ci-base.mjs가 고른 기준
const PR_BASE = '4'.repeat(40);
const PR_HEAD = '5'.repeat(40);
const push = (before = BEFORE) => ({ event_name: 'push', sha: PUSHED, token: 'job-token', event: { before } });
const pullRequest = { event_name: 'pull_request', sha: PUSHED, token: 'job-token', event: { pull_request: { base: { sha: PR_BASE }, head: { sha: PR_HEAD } } } };

const changesJob = () => workflow('ci.yml').jobs.changes;
const stepIndex = (job, id) => {
  const found = job.steps.flatMap((s, i) => (s.id === id ? [i] : []));
  assert.equal(found.length, 1, `changes 잡에 id: ${id} 단계가 하나여야 한다`);
  return found[0];
};

test('CIB ⑦ changes 잡은 실행 목록 읽기 권한만 더하고, 푸시에서만 범위 단계 앞에서 기준을 골라 출력으로 낸다', () => {
  assert.deepEqual(workflow('ci.yml').permissions, { contents: 'read' }, '워크플로 전체 권한은 넓히지 않는다');
  const job = changesJob();
  assert.deepEqual(job.permissions, { contents: 'read', actions: 'read' });

  const at = stepIndex(job, 'base');
  const step = job.steps[at];
  assert.ok(at < stepIndex(job, 'scope'), '기준 단계가 범위 단계 앞이어야 한다');
  const checkout = job.steps.findIndex((s) => String(s.uses).startsWith('actions/checkout@'));
  const setupNode = job.steps.findIndex((s) => String(s.uses).startsWith('actions/setup-node@'));
  assert.ok(checkout >= 0 && checkout < at && setupNode >= 0 && setupNode < at, '저장소와 Node를 준비한 뒤여야 한다');
  assert.equal(job.steps[checkout].with['fetch-depth'], 0, '조상 확인에는 전체 이력이 있어야 한다');

  assert.equal(evaluate(step.if, { github: push() }), true);
  assert.equal(evaluate(step.if, { github: pullRequest }), false);
  assert.equal(evaluate(step.env.GITHUB_TOKEN, { github: push() }), 'job-token');
  // 머리 커밋은 식을 명령줄에 바로 끼우지 않고 환경 변수로 넘긴다
  const command = step.run.trim().match(/^node tools\/ci\/ci-base\.mjs --head "\$\{?(\w+)\}?"$/);
  assert.ok(command, `기준 단계의 명령: ${step.run}`);
  assert.equal(evaluate(step.env[command[1]], { github: push() }), PUSHED);

  assert.equal(evaluate(job.outputs.base, { steps: { base: { outputs: { base: FOUND } } } }), FOUND);
});

test('CIB ⑦b 범위 단계의 기준은 PR이면 대상 가지의 커밋, 푸시면 고른 기준이고, 비어도 바로 앞 푸시로 물러서지 않는다', () => {
  const job = changesJob();
  const { env, run: command } = job.steps[stepIndex(job, 'scope')];
  assert.equal(command.trim(), 'node tools/ci/changes.mjs --base "$BASE_SHA" --head "$HEAD_SHA"');
  const found = { base: { outputs: { base: FOUND } } };
  const empty = { base: { outputs: { base: '' } } };
  assert.equal(evaluate(env.BASE_SHA, { github: push(), steps: found }), FOUND);
  assert.equal(evaluate(env.BASE_SHA, { github: push(), steps: empty }), '', '비면 전체를 돈다');
  assert.equal(evaluate(env.BASE_SHA, { github: pullRequest, steps: { base: { outputs: {} } } }), PR_BASE);
  assert.equal(evaluate(env.HEAD_SHA, { github: push(), steps: found }), PUSHED);
  assert.equal(evaluate(env.HEAD_SHA, { github: pullRequest, steps: {} }), PR_HEAD);
});

test('CIB ⑦c node와 migration-check의 기준은 PR이면 origin/develop, 푸시면 고른 기준, 비면 바로 앞 푸시, 그것도 없으면 origin/develop이다', () => {
  const { jobs } = workflow('ci.yml');
  const needs = (base) => ({ changes: { result: 'success', outputs: { base } } });
  for (const name of ['node', 'migration-check']) {
    assert.ok([jobs[name].needs].flat().includes('changes'), `${name}은 changes의 출력을 읽는다`);
    const base = (context) => evaluate(jobs[name].with.base, context);
    assert.equal(base({ github: pullRequest, needs: needs('') }), 'origin/develop', `${name}: PR`);
    assert.equal(base({ github: push(), needs: needs(FOUND) }), FOUND, `${name}: 푸시`);
    assert.equal(base({ github: push(ZERO), needs: needs(FOUND) }), FOUND, `${name}: 앞 푸시가 0이어도 고른 기준`);
    assert.equal(base({ github: push(), needs: needs('') }), BEFORE, `${name}: 고르지 못함`);
    assert.equal(base({ github: push(), needs: { changes: { result: 'failure', outputs: {} } } }), BEFORE, `${name}: changes 실패`);
    assert.equal(base({ github: push(ZERO), needs: needs('') }), 'origin/develop', `${name}: 고르지 못했고 앞 푸시도 0`);
  }
});

test('CIB ⑦d contract-check는 고른 기준을 입력으로 받아 쓰고, 비면 바로 앞 푸시로 견준다', () => {
  const caller = workflow('ci.yml').jobs['contract-check'];
  assert.ok([caller.needs].flat().includes('changes'));
  const passed = (base) => evaluate(caller.with?.base, { github: push(), needs: { changes: { result: 'success', outputs: { base } } } });
  assert.equal(passed(FOUND), FOUND);

  const called = workflow('contract-check.yml');
  const input = called.on.workflow_call?.inputs?.base;
  assert.equal(input?.type, 'string');
  assert.notEqual(input.required, true, '필수 입력이 아니다');
  const steps = called.jobs.contracts.steps.filter((s) => s.env?.BEFORE !== undefined);
  assert.equal(steps.length, 1, 'BEFORE를 받는 단계는 깨짐 검사 하나다');
  assert.match(steps[0].run, /target="\$BEFORE"/);
  assert.equal(evaluate(steps[0].env.BEFORE, { github: push(), inputs: { base: passed(FOUND) } }), FOUND);
  assert.equal(evaluate(steps[0].env.BEFORE, { github: push(), inputs: { base: passed('') } }), BEFORE);
});
