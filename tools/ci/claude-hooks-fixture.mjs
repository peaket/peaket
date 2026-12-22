// 역할 확인 훅 시험(ADR-0516, 계획 docs/review/plans/CHORE-roles-gate-2026-12-22.md)이 함께 쓰는 저장소와 도움 함수(시험이 아니다).
// 시험이 claude-hooks-merge.test.mjs(합치기)와 claude-hooks-push.test.mjs(올리기·까닭·무인 모드) 두 파일인 것은 시간 때문이다:
// 훅이 git을 동기로 부르므로 한 파일 안에서는 함께 돌 수 없고, node --test는 파일끼리만 나란히 돌린다.
// 가짜로 바꾸는 것은 계획 §3이 정한 `run`(역할 확인을 돌리는 자식 프로세스) 하나다. 저장소와 git은 진짜다.
// 진짜 roles-check.mjs와의 짝은 CH-14 ⑩, CH-15 ②·④·⑦이 본다(run을 바꾸지 않는다).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { repo, commit, git, tempDir } from './git-fixture.mjs';
import { pre } from '../claude-hooks/shell-rules.mjs';

const HOOKS = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'claude-hooks');

// 훅의 답을 낱말로: 막기(deny)·묻기(ask)·허용(allow)·통과(pass)
export const decision = (out) => out?.hookSpecificOutput?.permissionDecision ?? 'pass';
// 명령줄에 넣는 경로는 / 로 쓴다(\ 는 셸 낱말 가르기에서 이스케이프로 읽힌다)
export const slash = (p) => p.split('\\').join('/');
export const runHook = (script, payload) => spawnSync(process.execPath, [join(HOOKS, script)], { input: JSON.stringify(payload), encoding: 'utf8', timeout: 60000 });

// 바탕 저장소는 한 번만 만들고 시험마다 베껴 쓴다. git 실행 하나가 이 PC에서 0.1초를 넘기도 해서, 커밋은 fast-import 한 번으로
// 모두 만들고 가지·HEAD는 .git 안의 참조 파일로 옮긴다. 훅은 커밋과 참조만 읽으므로 작업 트리는 맞추지 않는다.
//   develop = origin/develop = same(새 커밋 없음)
//   ├ good: 역할이 나뉜 묶음(역할 확인 통과)       ├ work: 작업 가지, 새 커밋 하나
//   └ bad: 꼬리말 없는 코드 커밋(역할 확인 실패)
//       ├ bad2 → bad3: 그 위에 커밋 하나씩 더
//       └ after: 그 위에 역할이 나뉜 묶음(실패는 bad에만 있다)
function batch(id, area) {
  const planFile = `docs/review/plans/${id}.md`;
  const plan = (review) =>
    [
      `# 작업 계획: ${id}`, '', '## 실패 확인', '', '시험 1개가 실패했다.', '', '## 리뷰', '', review, '', '## 담당 표', '',
      '| 역할 | 세션 ID | 모델 | 시작 | 끝 |', '| --- | --- | --- | --- | --- |',
      ...['plan', 'test', 'review', 'impl'].map((r) => `| ${r} | s-${r} | fixture-model | 2026-12-22T18:00+09:00 | 2026-12-22T18:10+09:00 |`), '',
    ].join('\n');
  const step = (role, path, text) => ({ path, text, message: `chore(${area}): ${role} (${id})\n\nBatch: ${id}\nRole: ${role}\nAgent-Session: s-${role}\nAgent-Model: fixture-model\n` });
  return [
    step('plan', planFile, plan('아직 없음')),
    step('test', `services/${area}/test/x.test.ts`, '시험\n'),
    step('review', planFile, plan('높음 0')),
    step('impl', `services/${area}/src/x.ts`, 'export const x = 1;\n'),
  ];
}
const one = (path, message) => [{ path, text: `${message}\n`, message: `${message}\n` }];

let gateTemplate = null; // { dir, at: 가지 이름 → 커밋 해시 }
function buildTemplate() {
  const dir = repo('claude-hooks-');
  commit(dir, { 'docs/a.md': '# a\n' }, 'docs: 처음');
  git(dir, 'branch', '-M', 'develop');
  git(dir, 'remote', 'add', 'origin', 'https://example.invalid/x.git');
  const data = (t) => `data ${Buffer.byteLength(t)}\n${t}\n`;
  const branch = (name, from, commits) =>
    [`reset refs/heads/${name}\nfrom ${from}\n\n`, ...commits.map((c) => `commit refs/heads/${name}\ncommitter ci <ci@example.invalid> 1798000000 +0900\n${data(c.message)}M 100644 inline ${c.path}\n${data(c.text)}`)].join('');
  const input = [
    `reset refs/remotes/origin/develop\nfrom refs/heads/develop^0\n\n`,
    branch('same', 'refs/heads/develop^0', []),
    branch('good', 'refs/heads/develop^0', batch('BAT-901', 'a')),
    branch('work', 'refs/heads/develop^0', one('docs/w.md', 'docs: 작업 (W-1)')),
    branch('bad', 'refs/heads/develop^0', one('services/b/src/x.ts', 'feat(b): 한 커밋으로 뭉친다 (BAT-902)')),
    branch('bad2', 'refs/heads/bad', one('docs/b.md', 'docs: 더 (B-1)')),
    branch('bad3', 'refs/heads/bad2', one('docs/c.md', 'docs: 또 (C-1)')),
    branch('after', 'refs/heads/bad', batch('BAT-903', 'c')),
  ].join('');
  const r = spawnSync('git', ['fast-import', '--quiet'], { cwd: dir, input, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const at = Object.fromEntries(git(dir, 'for-each-ref', '--format=%(refname:short) %(objectname)', 'refs/heads').split('\n').map((l) => l.split(' ')));
  return { dir, at };
}

// 베낀 저장소. ref는 참조를 옮기거나(sha) 지우고(null), on은 지금 가지를 바꾼다
export function gateRepo() {
  gateTemplate ??= buildTemplate();
  const dir = join(tempDir('claude-hooks-gate-'), 'r');
  cpSync(gateTemplate.dir, dir, { recursive: true });
  const ref = (name, to) => (to === null ? rmSync(join(dir, '.git', name)) : writeFileSync(join(dir, '.git', name), `${to}\n`));
  const on = (name) => writeFileSync(join(dir, '.git/HEAD'), `ref: refs/heads/${name}\n`);
  return { dir, at: gateTemplate.at, ref, on };
}
export const REMOTE = 'refs/remotes/origin/develop';

// 부르는 쪽이 이름을 넘기든 해시를 넘기든 같게 본다
export const sha = (dir, rev) => (/^[0-9a-f]{40}$/.test(rev) ? rev : git(dir, 'rev-parse', '--verify', '--end-of-options', `${rev}^{commit}`));
export const real = (p) => realpathSync.native(p);
const FAIL_LINE = '실패: [꼬리말] - abc1234 Batch 꼬리말이 없다';
export const FAILS = { status: 1, stdout: `${FAIL_LINE}\n`, timedOut: false };
export const PASSES = { status: 0, stdout: '통과: 묶음 1개, 커밋 4개\n', timedOut: false };

// 역할 확인의 답을 정해 두고, 어느 저장소의 어느 범위로 불렸는지 적어 둔다
export function fakeRun(answer) {
  const calls = [];
  const run = (dir, base, head) => {
    calls.push({ dir: real(dir), base: sha(dir, base), head: sha(dir, head) });
    return answer;
  };
  return { run, calls };
}
export const preIn = (command, cwd, deps, tool = 'Bash') => pre({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: { command }, cwd, session_id: 's-gate' }, deps);
export const reasonOf = (out) => out?.hookSpecificOutput?.permissionDecisionReason ?? '';

// 실패를 준 역할 확인으로 돌려 '묻기'와 까닭의 자리·실패 줄, 물어본 범위를 본다. dir은 명령이 닿는 저장소다(없으면 cwd)
export function asksRange(command, cwd, { dir = cwd, base, head, where, since }, tool) {
  const { run, calls } = fakeRun(FAILS);
  const out = preIn(command, cwd, { run, since }, tool);
  assert.equal(decision(out), 'ask', command);
  assert.match(reasonOf(out), where, command);
  assert.ok(reasonOf(out).includes('Batch 꼬리말이 없다'), `${command}: 까닭에 실패 줄이 없다`);
  assert.deepEqual(calls, [{ dir: real(dir), base, head }], command);
}
// 통과하되 역할 확인은 그 범위로 돌렸다
export function passesRange(command, dir, { base, head }) {
  const { run, calls } = fakeRun(PASSES);
  assert.equal(decision(preIn(command, dir, { run })), 'pass', command);
  assert.deepEqual(calls, [{ dir: real(dir), base, head }], command);
}
// 역할 확인을 돌리지 않고 통과한다. 돌렸다면 실패를 받아 물었을 것이다
export function untouched(command, cwd, tool) {
  const { run, calls } = fakeRun(FAILS);
  assert.equal(decision(preIn(command, cwd, { run }, tool)), 'pass', command);
  assert.deepEqual(calls, [], `${command}: 역할 확인을 돌렸다`);
}
export const MERGE = /합치기/;
export const PUSH = /올리기/;

// 진짜 역할 확인을 돌린다. GITHUB_ACTIONS=true면 roles-check가 줄 앞머리를 바꾸므로 에이전트 훅이 도는 환경처럼 뺀다
export function withoutActions(fn) {
  const old = process.env.GITHUB_ACTIONS;
  delete process.env.GITHUB_ACTIONS;
  try {
    return fn();
  } finally {
    if (old != null) process.env.GITHUB_ACTIONS = old;
  }
}

// develop에 실패하는 커밋이 하나 쌓여 있고 원격 develop은 처음 커밋이다
export function pushRepo() {
  const r = gateRepo();
  r.ref('refs/heads/develop', r.at.bad);
  return { ...r, remote: r.at.same, local: r.at.bad };
}
