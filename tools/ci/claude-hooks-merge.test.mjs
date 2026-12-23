// 역할 확인 훅: develop 합치기(CH-14, ADR-0516)와 새 절차 안내(RB-12, ADR-0523). 저장소와 도움 함수는 claude-hooks-fixture.mjs.
// 실행(저장소 뿌리): node --test "tools/ci/claude-hooks*.test.mjs"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { git, tempDir } from './git-fixture.mjs';
import { decision, slash, runHook, gateRepo, fakeRun, asksRange, passesRange, untouched, withoutActions, REMOTE, sha, FAILS, PASSES, preIn, reasonOf, MERGE } from './claude-hooks-fixture.mjs';

test('CH-14 ① develop에서 실패하는 가지를 합치면 옵션이 붙어도 묻는다', () => {
  const { dir, at } = gateRepo();
  const range = { base: at.develop, head: at.bad, where: MERGE };
  for (const c of ['git merge bad', 'git merge bad --ff-only', 'git merge -m "docs: 합친다 (A-1)" bad', 'git merge -X theirs bad', `git merge ${at.bad}`]) asksRange(c, dir, range);
  asksRange('git merge --ff-only bad', dir, range, 'PowerShell');
  // --no-ff는 까닭이 달라도 되므로 묻는지만 본다
  assert.equal(decision(preIn('git merge --no-ff bad', dir, { run: fakeRun(FAILS).run })), 'ask');
});

test('CH-14 ② 맞는 가지는 --ff-only이거나 옵션이 없으면 통과한다(역할 확인은 돌린다)', () => {
  const { dir, at } = gateRepo();
  // 마지막 것의 bad는 가지가 아니라 -m의 글이다
  for (const c of ['git merge good', 'git merge --ff-only good', 'git merge --ff-only -m bad good']) passesRange(c, dir, { base: at.develop, head: at.good });
});

test('CH-14 ③ 로컬 푸시와 fetch로 develop을 옮기는 것도 합치기로 본다', () => {
  const { dir, at, on } = gateRepo();
  on('bad');
  const range = { base: at.develop, head: at.bad, where: MERGE };
  for (const c of ['git push . bad:develop', 'git push . HEAD:refs/heads/develop', 'git fetch . bad:develop', 'git fetch . HEAD:refs/heads/develop', 'git fetch . +bad:develop']) asksRange(c, dir, range);
  for (const c of ['git push . good:develop', 'git fetch . good:develop']) passesRange(c, dir, { base: at.develop, head: at.good });
});

test('CH-14 ④ git -C와 같은 명령줄의 cd를 따라가 그 폴더의 가지로 본다', () => {
  const { dir, at } = gateRepo();
  const other = gateRepo();
  other.on('work');
  const range = { dir, base: at.develop, head: at.bad, where: MERGE };
  // 세션은 작업 가지 폴더에 있고 명령은 develop 폴더로 간다
  asksRange(`git -C ${slash(dir)} merge --ff-only bad`, other.dir, range);
  asksRange(`cd ${slash(dir)} && git merge --ff-only bad`, other.dir, range);
  asksRange(`Set-Location ${slash(dir)}; git merge --ff-only bad`, other.dir, range, 'PowerShell');
  // 거꾸로 develop 폴더에서 작업 가지 폴더로 가면 보지 않는다
  untouched(`git -C ${slash(other.dir)} merge bad`, dir);
  untouched(`cd ${slash(other.dir)} && git merge bad`, dir);
});

test('CH-14 ⑤ 같은 명령줄에서 앞서 한 가지 바꾸기를 따라간다', () => {
  const { dir, at, on } = gateRepo();
  on('work');
  const wt = slash(join(tempDir('claude-hooks-gate-wt-'), 'w'));
  git(dir, 'worktree', 'add', '-q', '--detach', '--no-checkout', wt, 'work');
  const range = { base: at.develop, head: at.bad, where: MERGE };
  asksRange('git checkout develop && git merge bad', dir, range);
  // 링크된 작업 폴더에서는 switch 자체를 묻지 않으므로(CH-12) 이 물음은 합치기의 것이다
  asksRange('git switch develop && git merge bad', wt, range);
  // 공유 작업 트리에서는 switch도 묻지만, 까닭에 합치기의 실패가 빠지면 소유자가 모르고 허락한다
  asksRange('git switch develop && git merge bad', dir, range);
  // 다른 폴더에서 바꾼 가지는 이 폴더와 상관없다
  untouched(`git -C ${wt} checkout develop && git merge bad`, dir);
  on('develop');
  untouched('git checkout work && git merge bad', dir);
  // 파일 되돌리기는 가지를 바꾸지 않는다
  asksRange('git checkout docs/a.md && git merge bad', dir, range);
});

test('CH-14 ⑥ --squash와 --no-ff는 맞는 가지여도 묻고 --ff-only를 권한다', () => {
  const { dir } = gateRepo();
  for (const c of ['git merge --squash good', 'git merge --no-ff -m "docs: 합친다 (A-1)" good']) {
    const out = preIn(c, dir, { run: fakeRun(PASSES).run });
    assert.equal(decision(out), 'ask', c);
    assert.match(reasonOf(out), /--ff-only/, c);
  }
  untouched('git merge --squash same', dir);
  untouched('git merge --no-ff same', dir);
});

test('CH-14 ⑦ develop이 아닌 가지에서의 합치기는 보지 않는다', () => {
  const { dir, at, ref, on } = gateRepo();
  // develop에 새 커밋을 두어, 가져올 것이 없어 통과하는 헛통과를 막는다
  ref('refs/heads/develop', at.bad);
  on('work');
  for (const c of ['git merge develop', 'git merge --no-ff develop', 'git merge good', 'git merge --squash bad2']) untouched(c, dir);
});

test('CH-14 ⑧ 멈춘 합치기 다루기·새 커밋 없음·원격 develop은 역할 확인 없이 통과한다', () => {
  const { dir, at, ref } = gateRepo();
  for (const c of ['git merge', 'git merge --abort', 'git merge --continue', 'git merge --quit', 'git merge --ff-only same', 'git push . same:develop']) untouched(c, dir);
  // 원격 develop이 앞서 있다
  ref(REMOTE, at.bad);
  untouched('git merge --ff-only origin/develop', dir);
});

test('CH-14 ⑨ 다른 가지로 가는 로컬 푸시와 원격에서 받기만 하는 fetch는 보지 않는다', () => {
  const { dir } = gateRepo();
  for (const c of ['git push . bad:work', 'git fetch . bad:work', 'git fetch origin', 'git fetch origin develop']) untouched(c, dir);
});

test('CH-14 ⑩ 진짜 역할 확인: 실행 파일이 실패하는 합치기는 묻고 맞는 합치기는 통과한다', () =>
  withoutActions(() => {
    const { dir, at } = gateRepo();
    const hook = (command) => runHook('guard-shell.mjs', { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: dir });
    const bad = hook('git merge --ff-only bad');
    assert.equal(bad.status, 0);
    const out = JSON.parse(bad.stdout || 'null');
    assert.equal(decision(out), 'ask');
    assert.match(reasonOf(out), MERGE);
    assert.ok(reasonOf(out).includes(at.bad.slice(0, 7)), '까닭에 실패한 커밋이 없다');
    assert.doesNotMatch(reasonOf(out), /확인하지 못/);
    const good = hook('git merge --ff-only good');
    assert.equal(good.status, 0);
    assert.equal(good.stdout, '');
  }));

test('CH-14 ⑪ develop이 갈라져 있으면 옵션이 없어도 합치기 커밋이 생기므로 묻는다', () => {
  const { dir, at, ref } = gateRepo();
  ref('refs/heads/develop', at.work);
  const out = preIn('git merge good', dir, { run: fakeRun(PASSES).run });
  assert.equal(decision(out), 'ask');
  assert.match(reasonOf(out), MERGE);
  assert.match(reasonOf(out), /--ff-only/);
  // --ff-only면 합치기 커밋을 만들지 않는다(갈라져 있으면 git이 거절한다)
  passesRange('git merge --ff-only good', dir, { base: at.work, head: at.good });
});

test('CH-14 ⑫ 가지를 여럿 합치면 모두 보고, 뒤의 것만 실패해도 묻는다', () => {
  const { dir, at } = gateRepo();
  asksRange('git merge same bad', dir, { base: at.develop, head: at.bad, where: MERGE });
  const run = (d, _base, head) => (sha(d, head) === at.bad ? FAILS : PASSES);
  assert.equal(decision(preIn('git merge good bad', dir, { run })), 'ask');
  assert.equal(decision(preIn('git merge --ff-only good bad', dir, { run })), 'ask');
});

test('CH-14 ⑬ 풀 수 없는 가지 이름의 합치기는 통과한다', () => {
  const { dir } = gateRepo();
  for (const c of ['git merge "$BRANCH"', 'git merge --ff-only $BRANCH', 'git merge --no-ff no-such-branch']) untouched(c, dir);
});

test('CH-14 ⑭ 파일 되돌리기는 가지 바꾸기로 읽지 않고, 새 가지 만들기는 따라간다', () => {
  const { dir, at, on } = gateRepo();
  // develop에 그대로 있다. 되돌리기도 묻는 명령이라, 까닭에 합치기의 실패가 드는지까지 본다
  asksRange('git checkout work -- docs/a.md && git merge bad', dir, { base: at.develop, head: at.bad, where: MERGE });
  on('work');
  const { run, calls } = fakeRun(FAILS);
  preIn('git checkout develop -- docs/a.md && git merge bad', dir, { run });
  assert.deepEqual(calls, [], '작업 가지에 그대로 있는데 역할 확인을 돌렸다');
  // 링크된 작업 폴더에서는 가지 만들기 자체를 묻지 않는다(CH-12)
  const wt = slash(join(tempDir('claude-hooks-gate-wt-'), 'w'));
  git(dir, 'worktree', 'add', '-q', '--no-checkout', wt, 'develop');
  for (const c of ['git checkout -b feature/y && git merge bad', 'git switch -c feature/y origin/develop && git merge bad']) untouched(c, wt);
  asksRange('git merge bad', wt, { base: at.develop, head: at.bad, where: MERGE });
});

test('CH-14 ⑮ develop에서 git pull . <가지>는 합치기와 같게 본다', () => {
  const { dir, at, on } = gateRepo();
  for (const c of ['git pull . bad', 'git pull --ff-only . bad']) asksRange(c, dir, { base: at.develop, head: at.bad, where: MERGE });
  passesRange('git pull --ff-only . good', dir, { base: at.develop, head: at.good });
  const out = preIn('git pull --no-ff . good', dir, { run: fakeRun(PASSES).run });
  assert.equal(decision(out), 'ask');
  assert.match(reasonOf(out), /--ff-only/);
  for (const c of ['git pull', 'git pull origin develop']) untouched(c, dir);
  on('work');
  untouched('git pull . bad', dir);
});

// ---- 새 절차(ADR-0523, 계획 docs/review/plans/CHORE-dev-process-qa-2026-12-23.md) ----

// develop 위에 커밋을 쌓은 가지를 만든다
function branchOn(dir, name, commits) {
  const data = (t) => `data ${Buffer.byteLength(t)}\n${t}\n`;
  const input = commits.map(({ role, session, path, text }, i) => {
    const message = `chore(d): ${role} (BAT-904)\n\nRole: ${role}\nAgent-Session: ${session}\nBatch: BAT-904\n`;
    return `commit refs/heads/${name}\ncommitter ci <ci@example.invalid> ${1798000100 + i} +0900\n${data(message)}${i ? '' : 'from refs/heads/develop^0\n'}M 100644 inline ${path}\n${data(text)}`;
  });
  const r = spawnSync('git', ['fast-import', '--quiet'], { cwd: dir, input: input.join(''), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
}
const BUILD = { role: 'build', session: 's-build', path: 'services/d/src/x.ts', text: 'export const x = 1;\n' };
const QA = { role: 'qa', session: 's-qa', path: 'docs/review/qa/BAT-904.md', text: '판정: 통과\n' };

test('RB-12 ① 역할 확인 실패로 물을 때 새 작업의 커밋 방법을 알리고 지난 안내도 남긴다', () => {
  const { dir } = gateRepo();
  const out = preIn('git merge --ff-only bad', dir, { run: fakeRun(FAILS).run });
  assert.equal(decision(out), 'ask');
  for (const text of ['Role: build', 'ADR-0523', 'docs/architecture.md §8.6', '예외는 소유자가 정한다']) assert.ok(reasonOf(out).includes(text), `까닭에 '${text}'가 없다:\n${reasonOf(out)}`);
});

test('RB-12 ② 진짜 역할 확인: 새 절차로 맞게 커밋한 가지의 --ff-only 합치기는 묻지 않고, 틀리면 묻는다', () =>
  withoutActions(() => {
    const { dir } = gateRepo();
    branchOn(dir, 'built', [BUILD]);
    branchOn(dir, 'checked', [BUILD, QA]);
    branchOn(dir, 'self', [BUILD, { ...QA, session: BUILD.session }]);
    const hook = (command) => runHook('guard-shell.mjs', { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: dir });
    for (const name of ['built', 'checked']) {
      const r = hook(`git merge --ff-only ${name}`);
      assert.equal(r.status, 0, r.stderr);
      assert.equal(r.stdout, '', name);
    }
    // 구현과 QA를 한 세션이 맡은 가지
    const out = JSON.parse(hook('git merge --ff-only self').stdout || 'null');
    assert.equal(decision(out), 'ask');
    assert.match(reasonOf(out), /실패: \[세션\] BAT-904 /);
    assert.match(reasonOf(out), /실패가 모두 1건/);
  }));
