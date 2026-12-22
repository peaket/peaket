// 역할 확인 훅: develop 올리기·까닭 글·무인 모드(CH-15~CH-17, ADR-0516). 저장소와 도움 함수는 claude-hooks-fixture.mjs.
// 실행(저장소 뿌리): node --test "tools/ci/claude-hooks*.test.mjs"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tempDir } from './git-fixture.mjs';
import { main as unattendedMain } from '../claude-hooks/unattended.mjs';
import { decision, slash, gateRepo, fakeRun, asksRange, passesRange, untouched, withoutActions, pushRepo, REMOTE, sha, real, FAILS, PASSES, preIn, reasonOf, MERGE, PUSH } from './claude-hooks-fixture.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

// 무인 모드 상태 파일(PEAKET_HOOKS_STATE_DIR)이 실제 저장소 밖 임시 폴더에 쓰이게 한다.
// 끝나면 원래 값을 되돌려 다른 시험과 실제 설정을 건드리지 않는다.
function withState(fn) {
  const state = tempDir('claude-hooks-state-');
  const old = process.env.PEAKET_HOOKS_STATE_DIR;
  process.env.PEAKET_HOOKS_STATE_DIR = state;
  try {
    return fn(state);
  } finally {
    if (old == null) delete process.env.PEAKET_HOOKS_STATE_DIR;
    else process.env.PEAKET_HOOKS_STATE_DIR = old;
  }
}

test('CH-15 ① 원격 develop으로 가는 푸시는 어느 꼴이든 올릴 커밋을 본다', () => {
  const { dir, at, on, remote, local } = pushRepo();
  const range = { dir, base: remote, head: local, where: PUSH };
  for (const c of ['git push origin develop', 'git push -u origin HEAD:refs/heads/develop', 'git push', 'git push origin', 'git push origin HEAD', 'git push origin refs/heads/develop']) asksRange(c, dir, range);
  asksRange('git push', dir, range, 'PowerShell');
  asksRange('git push origin feature/x good:develop', dir, { ...range, head: at.good });
  asksRange(`cd ${slash(dir)} && git push origin develop`, tmpdir(), range);
  // 지금 가지가 아니라 올릴 커밋을 본다
  on('work');
  asksRange('git push origin develop', dir, range);
  asksRange('git push origin HEAD:develop', dir, { ...range, head: at.work });
});

test('CH-15 ② 실패가 없거나 올릴 새 커밋이 없으면 통과한다', () => {
  const { dir, ref, remote, local } = pushRepo();
  passesRange('git push origin develop', dir, { base: remote, head: local });
  // 새 커밋이 없을 때는 진짜 역할 확인으로 본다: 빈 범위는 끝 코드 2라서 '확인하지 못했다'로 잘못 읽기 쉽다
  ref(REMOTE, local);
  for (const c of ['git push', 'git push origin same:develop']) assert.equal(decision(preIn(c, dir)), 'pass', c);
});

test('CH-15 ③ feature/* 푸시와 --dry-run은 보지 않는다', () => {
  const { dir, at, ref, on } = pushRepo();
  for (const c of ['git push origin develop:feature/x', 'git push --dry-run origin develop', 'git push -n origin develop', 'git push --dry-run']) untouched(c, dir);
  mkdirSync(join(dir, '.git/refs/heads/feature'), { recursive: true });
  ref('refs/heads/feature/x', at.bad2);
  on('feature/x');
  untouched('git push', dir);
});

test('CH-15 ④ 시작 커밋이 올릴 커밋의 조상이고 원격에 없으면 그 뒤만 본다', () => {
  const { dir, at, ref } = pushRepo();
  ref('refs/heads/develop', at.bad2);
  asksRange('git push origin develop', dir, { base: at.bad, head: at.bad2, where: PUSH, since: at.bad });
  // 시작 커밋까지만 올리면 볼 것이 없다(진짜 역할 확인이면 빈 범위다)
  assert.equal(decision(preIn('git push origin bad:develop', dir, { since: at.bad })), 'pass');
});

test('CH-15 ⑤ 시작 커밋이 원격에 있거나, 저장소에 없거나, 조상이 아니면 원격 develop부터 본다', () => {
  const { dir, at, ref, remote, local } = pushRepo();
  const range = { base: remote, head: local, where: PUSH };
  asksRange('git push origin develop', dir, { ...range, since: 'f'.repeat(40) });
  asksRange('git push origin develop', dir, { ...range, since: at.good });
  // 원격이 시작 커밋을 지나 앞서 있다: 시작 커밋을 바탕으로 쓰면 이미 올라간 커밋을 다시 따진다
  ref(REMOTE, at.bad2);
  ref('refs/heads/develop', at.bad3);
  asksRange('git push origin develop', dir, { base: at.bad2, head: at.bad3, where: PUSH, since: at.bad });
});

test('CH-15 ⑥ 원격은 있는데 원격 develop 참조가 없으면 묻는다', () => {
  const { dir, at, ref } = pushRepo();
  ref(REMOTE, null);
  // 시작 커밋을 찾을 수 있어도 원격에 있는지 알 수 없으므로 묻는다
  for (const since of [undefined, at.same]) {
    const out = preIn('git push origin develop', dir, { run: fakeRun(PASSES).run, since });
    assert.equal(decision(out), 'ask');
    assert.match(reasonOf(out), PUSH);
  }
});

test('CH-15 ⑦ 진짜 역할 확인: 실패하는 커밋이 든 푸시는 묻고, 시작 커밋 앞의 실패로는 묻지 않는다', () =>
  withoutActions(() => {
    const { dir, at, ref } = pushRepo();
    ref('refs/heads/develop', at.after);
    const out = preIn('git push origin develop', dir);
    assert.equal(decision(out), 'ask');
    assert.match(reasonOf(out), PUSH);
    assert.ok(reasonOf(out).includes(at.bad.slice(0, 7)), '까닭에 실패한 커밋이 없다');
    assert.equal(decision(preIn('git push origin develop', dir, { since: at.bad })), 'pass');
  }));

test('CH-15 ⑧ 시작 커밋은 76813027d이고, 합치기 범위에는 쓰지 않는다', async () => {
  const { ROLES_SINCE, rolesGate } = await import('../claude-hooks/roles-gate.mjs');
  assert.equal(ROLES_SINCE, '76813027dd41ad241b3b45f05737de841ec9fe8b');
  const { dir, at } = gateRepo();
  const { run, calls } = fakeRun(FAILS);
  assert.equal(typeof rolesGate({ dir, kind: 'merge', base: 'develop', head: 'after', since: at.bad, run }), 'string');
  assert.deepEqual(calls, [{ dir: real(dir), base: at.develop, head: at.after }]);
});

test('CH-15 ⑨ 같은 명령줄에서 앞서 바꾼 가지로 인자 없는 푸시를 본다', () => {
  const { dir, at, ref, on, remote, local } = pushRepo();
  const range = { base: remote, head: local, where: PUSH };
  mkdirSync(join(dir, '.git/refs/heads/feature'), { recursive: true });
  ref('refs/heads/feature/x', at.good);
  on('feature/x');
  // 올릴 커밋은 지금 HEAD(good)가 아니라 바꾼 뒤의 develop(bad)이다
  asksRange('git checkout develop && git push', dir, range);
  asksRange('git checkout develop; git push origin', dir, range, 'PowerShell');
  on('develop');
  untouched('git checkout feature/x && git push', dir);
});

test('CH-15 ⑩ 한 줄에서 커밋을 만들거나 가지를 옮기고 develop에 합치거나 올리면 막고 나눠 실행하라고 적는다', () => {
  const { dir, on } = pushRepo();
  const COMMIT = 'git commit -m "docs: 적는다 (A-1)"';
  // 역할 확인이 통과를 주어도 막는다: 훅이 보는 때에는 그 커밋이 아직 없다
  const denied = (c, tool) => {
    const out = preIn(c, dir, { run: fakeRun(PASSES).run }, tool);
    assert.equal(decision(out), 'deny', c);
    assert.match(reasonOf(out), /나눠/, c);
  };
  for (const make of [COMMIT, 'git cherry-pick bad2', 'git revert --no-edit HEAD', 'git rebase origin/develop', 'git am a.patch', 'git pull', 'git pull origin develop', 'git branch -f develop bad2', 'git branch --force develop bad2']) denied(`${make} && git push origin develop`);
  denied(`${COMMIT}; git push`, 'PowerShell');
  denied('git cherry-pick bad2 && git merge --ff-only bad3');
  on('work');
  denied(`${COMMIT} && git checkout develop && git merge --ff-only work`);
  denied(`${COMMIT} && git push . HEAD:develop`);
  denied(`${COMMIT} && git push origin HEAD:develop`);
  // develop 밖의 합치기는 역할 확인을 거치지 않았는데, 올릴 때 훅이 보는 HEAD는 합치기 전의 것이다
  denied('git merge --ff-only bad && git push origin HEAD:develop');
  denied('git merge bad && git push . HEAD:develop');
});

test('CH-15 ⑪ 커밋을 만들지 않거나 develop으로 가지 않는 한 줄은 막지 않고, 통과한 합치기 뒤의 올리기는 본다', () => {
  const { dir, at, on, remote, local } = pushRepo();
  const COMMIT = 'git commit -m "docs: 적는다 (A-1)"';
  for (const c of [COMMIT, `${COMMIT} && git push origin feature/x`, `${COMMIT} && git push --dry-run origin develop`]) untouched(c, dir);
  for (const c of ['git rebase --abort; git push origin develop', 'git cherry-pick --abort; git push origin develop', `git push origin develop && ${COMMIT}`, 'git branch feature/z && git push origin develop']) asksRange(c, dir, { base: remote, head: local, where: PUSH });
  const line = 'git merge --ff-only bad2 && git push origin develop';
  assert.equal(decision(preIn(line, dir, { run: fakeRun(PASSES).run })), 'pass');
  // 합치기 범위(바탕이 로컬 develop)는 통과, 올리기 범위(바탕이 원격 develop)는 실패
  const out = preIn(line, dir, { run: (d, base) => (sha(d, base) === remote ? FAILS : PASSES) });
  assert.equal(decision(out), 'ask');
  assert.match(reasonOf(out), PUSH);
  on('work');
  untouched('git merge --ff-only bad && git push origin HEAD:feature/x', dir);
  asksRange('git merge --abort; git push origin HEAD:develop', dir, { base: remote, head: at.work, where: PUSH });
});

test('CH-15 ⑫ 견줄 참조를 모르는 주소로 올리면 묻고, 올릴 커밋 이름을 풀 수 없으면 막고, 등록되지 않은 원격은 통과한다', () => {
  const { dir } = pushRepo();
  for (const c of ['git push https://example.invalid/x.git develop', 'git push git@example.invalid:x/y.git HEAD:develop', 'git push ../other develop', 'git push D:/other/x.git HEAD:refs/heads/develop']) {
    const out = preIn(c, dir, { run: fakeRun(PASSES).run });
    assert.equal(decision(out), 'ask', c);
    assert.match(reasonOf(out), PUSH, c);
    assert.match(reasonOf(out), /확인하지 못했다/, c);
  }
  for (const c of ['git push origin "$BRANCH":develop', 'git push origin no-such-branch:refs/heads/develop']) {
    const out = preIn(c, dir, { run: fakeRun(PASSES).run });
    assert.equal(decision(out), 'deny', c);
    assert.match(reasonOf(out), /글자 그대로/, c);
  }
  for (const c of ['git push https://example.invalid/x.git feature/x', 'git push origin "$BRANCH":feature/x', 'git push upstream develop', 'git push upstream "$BRANCH":develop']) untouched(c, dir);
});

// 까닭 글이 늘 담는 것: 자리, 다시 돌릴 명령(같은 범위), 규칙 위치, 예외는 소유자
function checkReason(reason, { dir, where, base, head }) {
  assert.equal(typeof reason, 'string');
  assert.match(reason, where);
  assert.match(reason, /tools\/ci\/roles-check\.mjs/);
  const arg = (name) => reason.match(new RegExp(`${name}[ =]([^\\s\`'")]+)`))?.[1].replace(/[.,]+$/, '') ?? assert.fail(`다시 돌릴 명령에 ${name}가 없다: ${reason}`);
  assert.equal(sha(dir, arg('--base')), base);
  assert.equal(sha(dir, arg('--head')), head);
  assert.match(reason, /architecture(\.md)?`? §8\.6/);
  assert.match(reason, /예외[\s\S]*소유자|소유자[\s\S]*예외/);
}

test('CH-16 ① 까닭 글: 자리·실패 수·앞의 다섯 줄·다시 돌릴 명령·규칙 위치·예외', async () => {
  const { rolesGate } = await import('../claude-hooks/roles-gate.mjs');
  const { dir, at, remote, local } = pushRepo();
  const lines = [1, 2, 3, 4, 5, 6, 7].map((n) => `실패: [구성] BAT-95${n} - 까닭글${n}`);
  const seven = { status: 1, stdout: ['묶음 BAT-951: 코드 커밋 8개(plan 1)', ...lines, ''].join('\n'), timedOut: false };
  for (const [ask, want] of [
    [{ kind: 'merge', base: 'develop', head: 'after' }, { where: MERGE, base: local, head: at.after }],
    [{ kind: 'push', base: REMOTE, head: 'develop' }, { where: PUSH, base: remote, head: local }],
  ]) {
    const reason = rolesGate({ dir, ...ask, run: fakeRun(seven).run });
    checkReason(reason, { dir, ...want });
    assert.match(reason, /(?<!\d)7건/, ask.kind);
    for (const n of [1, 2, 3, 4, 5]) assert.ok(reason.includes(`BAT-95${n} - 까닭글${n}`), `${ask.kind} ${n}번째 줄`);
    for (const n of [6, 7]) assert.ok(!reason.includes(`까닭글${n}`), `${ask.kind} ${n}번째 줄은 뺀다`);
    assert.doesNotMatch(reason, /확인하지 못/);
  }
  assert.match(rolesGate({ dir, kind: 'merge', base: 'develop', head: 'after', run: fakeRun(FAILS).run }), /(?<!\d)1건/);
  assert.equal(rolesGate({ dir, kind: 'merge', base: 'develop', head: 'after', run: fakeRun(PASSES).run }), null);
});

test('CH-16 ② 확인하지 못하면 통과로 보지 않고 확인하지 못했다고 적어 묻는다', async () => {
  const { rolesGate } = await import('../claude-hooks/roles-gate.mjs');
  const { dir, at, remote, local } = pushRepo();
  const merge = [{ kind: 'merge', base: 'develop', head: 'after' }, { where: MERGE, base: local, head: at.after }];
  const push = [{ kind: 'push', base: REMOTE, head: 'develop' }, { where: PUSH, base: remote, head: local }];
  for (const [name, answer, [ask, want]] of [
    ['시간 초과', { status: null, stdout: PASSES.stdout, timedOut: true }, merge],
    ['시간 초과', { status: null, stdout: PASSES.stdout, timedOut: true }, push],
    ['끝 코드 2', { status: 2, stdout: '오류: 리비전을 읽지 못했다\n', timedOut: false }, push],
    ['띄우지 못함', { status: null, stdout: '', timedOut: false }, merge],
  ]) {
    const reason = rolesGate({ dir, ...ask, run: fakeRun(answer).run });
    checkReason(reason, { dir, ...want });
    assert.match(reason, /확인하지 못했다/, `${name} ${ask.kind}`);
    assert.ok(!reason.includes('통과: 묶음'), `${name} ${ask.kind}: 통과했다고 적었다`);
  }
  // 역할 확인 스크립트가 도중에 죽으면 끝 코드 1에 실패 줄이 없다. 통과로 보면 안 된다
  assert.equal(typeof rolesGate({ dir, ...merge[0], run: fakeRun({ status: 1, stdout: '', timedOut: false }).run }), 'string');
});

test('CH-16 ③ -로 시작하는 가지 이름은 커밋 해시로 풀어 넘긴다', async () => {
  const { rolesGate } = await import('../claude-hooks/roles-gate.mjs');
  const { dir, at, ref } = gateRepo();
  ref('refs/heads/-evil', at.bad);
  const heads = [];
  const run = (_dir, _base, head) => {
    heads.push(head);
    return FAILS;
  };
  assert.equal(typeof rolesGate({ dir, kind: 'merge', base: 'develop', head: '-evil', run }), 'string');
  assert.deepEqual(heads, [at.bad]);
});

test('CH-16 ④ 한 번 확인하지 못하면 같은 명령줄에서 더 돌리지 않되, 뒤의 막기는 계속 찾는다', () => {
  const { dir } = pushRepo();
  const line = 'git merge --ff-only bad2 bad3 && git push origin develop';
  for (const answer of [{ status: null, stdout: '', timedOut: true }, { status: 2, stdout: '오류: 리비전을 읽지 못했다\n', timedOut: false }]) {
    const { run, calls } = fakeRun(answer);
    const out = preIn(line, dir, { run });
    assert.equal(decision(out), 'ask');
    assert.match(reasonOf(out), /확인하지 못했다/);
    assert.equal(calls.length, 1, '확인하지 못한 뒤에 또 돌렸다');
  }
  const out = preIn(`${line} && git reset --hard`, dir, { run: fakeRun({ status: null, stdout: '', timedOut: true }).run });
  assert.equal(decision(out), 'deny');
  assert.match(reasonOf(out), /reset --hard/);
});

test('CH-16 ⑤ 45초는 명령줄 전체의 한도라, 다음 역할 확인은 앞에서 쓴 시간을 뺀 만큼만 받는다', () => {
  const { dir } = pushRepo();
  const SPENT = 1500;
  const limits = [];
  const run = (_dir, _base, _head, timeoutMs) => {
    limits.push(timeoutMs);
    // 앞의 역할 확인이 오래 걸린 것을 흉내 낸다. 훅이 어느 시계를 쓰는지 정하지 않으려고 실제로 멈춘다
    if (limits.length === 1) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, SPENT);
    return PASSES;
  };
  assert.equal(decision(preIn('git merge --ff-only bad2 && git push origin develop', dir, { run })), 'pass');
  assert.equal(limits.length, 2);
  const [first, second] = limits;
  assert.ok(first > 0 && first <= 45_000, `첫 한도 ${first}`);
  // 시계 눈금 차이로 50밀리초까지는 봐준다
  assert.ok(second > 0 && second <= first - SPENT + 50, `첫 한도 ${first}, 다음 한도 ${second}`);
});

test('CH-16 ⑥ 한 명령을 읽다 예외가 나도 같은 줄의 다른 명령 판정은 그대로다', () => {
  const { dir } = pushRepo();
  const run = () => {
    throw new Error('시험이 낸 예외');
  };
  for (const c of ['git merge --ff-only bad2 && git reset --hard', 'git push origin develop; git reset --hard', 'git merge && git reset --hard']) {
    const out = preIn(c, dir, { run });
    assert.equal(decision(out), 'deny', c);
    assert.match(reasonOf(out), /reset --hard/, c);
  }
  assert.equal(decision(preIn('git stash && git merge --ff-only bad2', dir, { run })), 'ask');
});

test('CH-17 ① 무인 모드에서는 역할 확인의 묻기를 허용하지 않고 막는다', () =>
  withState((state) => {
    assert.equal(unattendedMain(['on', '1']).code, 0);
    const { dir, ref } = pushRepo();
    const TIMEOUT = { status: null, stdout: '', timedOut: true };
    for (const [c, answer] of [
      ['git merge --ff-only bad2', FAILS],
      ['git push . bad2:develop', FAILS],
      ['git push origin develop', FAILS],
      ['git merge --squash bad2', PASSES],
      ['git merge --ff-only bad2', TIMEOUT],
      ['git push https://example.invalid/x.git develop', PASSES],
      // 앞의 묻기가 허용으로 바뀌면서 뒤의 역할 확인까지 함께 허용되면 안 된다
      ['git stash && git merge --ff-only bad2', FAILS],
      ['git stash; git push origin develop', FAILS],
    ]) {
      assert.equal(decision(preIn(c, dir, { run: fakeRun(answer).run })), 'deny', `${c} ${JSON.stringify(answer)}`);
    }
    assert.ok(!existsSync(join(state, 'allowed.jsonl')), '막은 명령을 허용 기록에 남겼다');
    assert.equal(decision(preIn('git merge --ff-only bad2', dir, { run: fakeRun(PASSES).run })), 'pass');
    ref(REMOTE, null);
    assert.equal(decision(preIn('git push origin develop', dir, { run: fakeRun(PASSES).run })), 'deny');
  }));

test('CH-17 ② 다른 막기가 이기고, 이미 있던 판정은 역할 확인과 상관없이 그대로다', () => {
  const { dir } = pushRepo();
  const { run } = fakeRun(FAILS);
  assert.equal(decision(preIn('git merge bad2', dir, { run })), 'ask');
  for (const c of ['git merge bad2 && git reset --hard', 'git push origin develop && git reset --hard']) {
    const out = preIn(c, dir, { run });
    assert.equal(decision(out), 'deny', c);
    assert.match(reasonOf(out), /reset --hard/, c);
  }
  for (const c of ['git push --force origin develop', 'git push --force-with-lease origin develop']) {
    const out = preIn(c, dir, { run });
    assert.equal(decision(out), 'deny', c);
    assert.match(reasonOf(out), /강제 푸시/, c);
  }
  for (const c of ['git push origin main', 'git push origin bad2']) assert.equal(decision(preIn(c, dir, { run })), 'ask', c);
});

test('CH-17 ③ 실행 전 셸 훅의 시간 한도는 역할 확인 45초보다 넉넉한 60초다', () => {
  const settings = JSON.parse(readFileSync(join(ROOT, '.claude/settings.json'), 'utf8'));
  const hooks = settings.hooks.PreToolUse.flatMap((m) => m.hooks).filter((h) => h.command.includes('tools/claude-hooks/guard-shell.mjs'));
  assert.deepEqual(hooks.map((h) => h.timeout), [60]);
});
