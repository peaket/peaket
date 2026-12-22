// 셸 명령 검사 규칙(ADR-0330 결정 2·3). 실행 파일은 guard-shell.mjs이고 Bash와 PowerShell 도구 둘 다 건다(.claude/settings.json).
// 실행 전(PreToolUse): CLAUDE.md 절대 규칙 가운데 명령으로 드러나는 것을 막거나 묻는다.
//   - 남의 미완 변경 섞기·날리기: git add -A·.·-u, 폴더 통째 스테이징(묻기), commit -a, reset --hard, clean -f, checkout/restore 전체(막기)와 경로(묻기), stash(묻기),
//     메인 작업 트리의 switch·checkout -b(묻기. 갈래 작업 폴더인 링크된 worktree 안에서는 묻지 않는다)
//   - 소유자에게 묻는 일(docs/architecture.md §8.6 '맡기기'): 강제 푸시(막기), develop·feature/* 밖 원격 가지·태그 푸시(묻기), update-ref(묻기).
//     feature/* 가지 올리기·자기 가지 --force-with-lease·합친 뒤 지우기는 소유자가 허락했다(2026-11-16, docs/PROGRESS.md 턴 규칙 '원격 올리기')
//   - develop 합치기와 원격 develop 올리기: 역할 확인(roles-gate.mjs)에 실패하거나 확인하지 못하면 묻고, 같은 줄에서 만든 커밋처럼
//     아직 볼 수 없는 것을 합치거나 올리면 막는다(ADR-0516)
//   - pnpm 전용(docs/devops.md §4.4): npm·yarn 설치 명령(막기)
//   - 커밋 제목은 Conventional Commits 1.0.0(tools/ci/conventional.mjs, docs/devops.md §2.2.5)
// 무인 모드(lib.mjs unattended, 소유자 결정 2026-11-21)가 켜져 있으면 '묻기'를 허용으로 바꾸고 기록한다. main 푸시와 역할 확인의 묻기는 그때 막는다
// 한 명령을 읽다 예외가 나면 그 명령만 통과시키고 같은 줄의 다른 명령은 그대로 판정한다
// 실행 뒤(PostToolUse): 커밋 제목 끝에 요구사항·시험 ID 괄호가 없으면 알린다(막지 않는다)
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { parseTitle, TYPES } from '../ci/conventional.mjs';
import { deny, ask, allow, note, repoRootOf, unattended, logAllowed } from './lib.mjs';
import { parseCommand, program, gitCall } from './shell.mjs';
import { rolesGate, timeBudget, resolveCommits, unsureReason, git, GitTimeout } from './roles-gate.mjs';

const STAGE_OTHERS =
  '다른 세션이 같은 저장소를 동시에 고친다(CLAUDE.md 절대 규칙). 내가 고친 파일만 이름으로 골라 스테이징한다: `git add <파일> <파일>`';
const DISCARD_OTHERS =
  '작업 트리를 버리면 다른 세션의 미완 변경까지 사라진다(CLAUDE.md 절대 규칙). 되돌릴 파일이 내가 고친 것인지 확인한다';
const OWNER_ASK = 'docs/architecture.md §8.6 \'맡기기\': develop 밖 원격 가지·태그 푸시와 강제 푸시는 소유자에게 묻는 일이다';

const shortFlags = (a) => (/^-[A-Za-z]+$/.test(a) ? a.slice(1) : '');
const hasFlag = (args, long, short) => args.some((a) => a === long || a.startsWith(`${long}=`) || (short && shortFlags(a).includes(short)));
// '--' 뒤이거나 '-'로 시작하지 않는 인자. 값을 받는 옵션의 값은 걸러 주지 않으므로 부르는 쪽이 고른다
const positional = (args) => {
  const dd = args.indexOf('--');
  const before = (dd < 0 ? args : args.slice(0, dd)).filter((a) => !a.startsWith('-'));
  return { before, after: dd < 0 ? [] : args.slice(dd + 1) };
};
const WHOLE_TREE = new Set(['.', './', ':/', ':', '*', ':/:']);

function currentBranch(dir) {
  try {
    return execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).trim();
  } catch {
    return null;
  }
}

function isDir(dir, p) {
  try {
    return fs.statSync(path.resolve(dir, p)).isDirectory();
  } catch {
    return false;
  }
}

// 링크된 worktree(뿌리의 .git이 파일)인지. 갈래 작업 폴더는 모두 git worktree add로 만든 이것이고 한 세션만 쓴다.
// 메인 작업 트리(.git이 폴더)는 여러 세션이 함께 쓰므로 가지를 바꾸면 남의 미완 변경이 섞인다
function isLinkedWorktree(dir) {
  try {
    const root = repoRootOf(dir);
    return root != null && fs.statSync(path.join(root, '.git')).isFile();
  } catch {
    return false;
  }
}

// Git Bash의 /d/foo 꼴 경로를 D:/foo로 바꾼다(Windows에서 path.resolve가 잘못 읽지 않게)
const nativePath = (p) => (process.platform === 'win32' ? p.replace(/^\/([A-Za-z])(?=\/|$)/, '$1:') : p);

// 소유자가 자리를 비웠을 때도 묻지 않고 막을 '묻기'(main 푸시, 역할 확인). 무인 모드에서 허용으로 바꾸지 않는다
const OWNER_ONLY = new WeakSet();
const askOwnerOnly = (reason) => {
  const out = ask(reason);
  OWNER_ONLY.add(out);
  return out;
};

function checkAdd(args, dir) {
  if (hasFlag(args, '--dry-run', 'n')) return null;
  const { before, after } = positional(args);
  const paths = [...before, ...after];
  const all = hasFlag(args, '--all', 'A') || hasFlag(args, '--update', 'u');
  if (paths.some((p) => WHOLE_TREE.has(p)) || (all && paths.length === 0)) {
    return deny(`작업 트리 전체를 스테이징하는 git add다. ${STAGE_OTHERS}`);
  }
  const dirs = paths.filter((p) => p.includes('*') || isDir(dir, p));
  if (dirs.length) {
    return ask(`폴더나 글롭(${dirs.join(', ')})을 통째로 스테이징한다. 그 안에 다른 세션의 미완 변경이 섞일 수 있다. ${STAGE_OTHERS}`);
  }
  return null;
}

function checkCommit(args, parsed, dir) {
  if (args.some((a) => a === '--all' || (shortFlags(a).includes('a') && !a.startsWith('--')))) {
    return deny(`git commit -a는 바뀐 추적 파일을 모두 담는다. ${STAGE_OTHERS}`);
  }
  const message = commitMessage(args, parsed, dir);
  if (message == null) return null;
  const title = message.split('\n').find((l) => l.trim()) ?? '';
  const c = parseTitle(title.trim(), message);
  if (!c) {
    return deny(
      `커밋 제목 '${title.trim()}'이 Conventional Commits 1.0.0 '<종류>[(범위)][!]: <설명>' 꼴이 아니다(docs/devops.md §2.2.5, CLAUDE.md). 예: fix(gateways): … (LCH-080)`,
    );
  }
  if (!TYPES.includes(c.type)) return deny(`커밋 종류 '${c.type}'는 허용 목록(${TYPES.join(', ')})에 없다(docs/devops.md §2.2.6)`);
  if (c.breaking && !c.bang) return deny('본문에 BREAKING CHANGE 꼬리말이 있으면 제목에도 !를 붙인다(예: feat(queue)!: …, docs/devops.md §2.2.6)');
  return null;
}

// 커밋 메시지 글. 알 수 없으면(편집기, --no-edit, -C 등) null
export function commitMessage(args, parsed, dir) {
  const fill = (v) =>
    v
      .replace(/@@HS(\d+)@@/g, (_, n) => parsed.herestrings[Number(n)] ?? '')
      .replace(/\$\(cat <<@@HD(\d+)@@[^)]*\)?/g, (_, n) => parsed.heredocs[Number(n)] ?? '')
      .replace(/<<@@HD(\d+)@@/g, (_, n) => parsed.heredocs[Number(n)] ?? '');
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '-m' || a === '--message') return args[i + 1] != null ? fill(args[i + 1]) : null;
    if (a.startsWith('--message=')) return fill(a.slice('--message='.length));
    if (/^-[A-Za-z]*m$/.test(a) && !a.startsWith('--')) return args[i + 1] != null ? fill(args[i + 1]) : null;
    if (a.startsWith('-m') && a.length > 2 && !a.startsWith('--')) return fill(a.slice(2));
    let file = null;
    if (a === '-F' || a === '--file') file = args[i + 1];
    else if (a.startsWith('--file=')) file = a.slice('--file='.length);
    if (file != null) {
      if (file === '-') return parsed.heredocs[0] ?? null;
      try {
        return fs.readFileSync(path.resolve(dir, file), 'utf8').replace(/\r\n/g, '\n');
      } catch {
        return null;
      }
    }
  }
  return null;
}

function checkPush(args, dir, currentBranch) {
  const { before } = positional(args);
  // 값을 받는 옵션(--repo, -o 등)의 값이 위치 인자로 잘못 읽히는 일은 드물어 그대로 둔다
  const [remote, ...refspecs] = before;
  const force = hasFlag(args, '--force', 'f') || refspecs.some((r) => r.startsWith('+'));
  const lease = hasFlag(args, '--force-with-lease') || hasFlag(args, '--force-if-includes');
  const dst = (r) => {
    const s = r.replace(/^\+/, '');
    const d = s.includes(':') ? s.slice(s.indexOf(':') + 1) : s;
    return d.replace(/^refs\/heads\//, '');
  };
  const targets = refspecs.map(dst).map((d) => (d === 'HEAD' ? currentBranch(dir) : d));
  // 갈래 작업 가지(feature/<갈래>-<묶음>): 초안 PR CI용으로 올리고, 자기 가지는 lease로 다시 올리고, 합친 뒤 지운다(소유자 허락 2026-11-16)
  const feature = (t) => typeof t === 'string' && t.startsWith('feature/');
  const pushed = refspecs.length ? targets : [currentBranch(dir)];
  if (force) return deny(`강제 푸시다. ${OWNER_ASK}. .claude/settings.json도 막는다`);
  if (lease) {
    if (!targets.length || targets.some((t) => t === 'develop' || t === 'main' || t == null)) {
      return deny(`develop·main(또는 가지를 알 수 없는) 강제 푸시다. ${OWNER_ASK}`);
    }
    if (targets.every(feature)) return null;
    return ask(`강제 푸시(--force-with-lease)다. ${OWNER_ASK}`);
  }
  if (remote === '.') return null; // 로컬 가지 옮기기(합치기 줄)
  if (hasFlag(args, '--all') || hasFlag(args, '--mirror') || hasFlag(args, '--tags') || hasFlag(args, '--follow-tags')) {
    return ask(`가지 여럿이나 태그를 원격에 올린다. ${OWNER_ASK}`);
  }
  if (hasFlag(args, '--delete', 'd') || refspecs.some((r) => r.startsWith(':'))) {
    if (targets.length && targets.every(feature)) return null;
    return ask(`원격 가지·태그를 지운다. ${OWNER_ASK}`);
  }
  const off = pushed.filter((t) => t !== 'develop' && !feature(t));
  if (off.includes('main')) return askOwnerOnly(`main으로 푸시한다(출시). ${OWNER_ASK}`);
  if (off.length) return ask(`develop·feature/* 밖(${off.map((t) => t ?? '알 수 없음').join(', ')})으로 푸시한다. ${OWNER_ASK}`);
  return null;
}

function checkGit(sub, args, dir, parsed, currentBranch) {
  switch (sub) {
    case 'add':
      return checkAdd(args, dir);
    case 'commit':
      return checkCommit(args, parsed, dir);
    case 'push':
      return checkPush(args, dir, currentBranch);
    case 'reset':
      return hasFlag(args, '--hard') ? deny(`git reset --hard다. ${DISCARD_OTHERS}`) : null;
    case 'clean':
      return hasFlag(args, '--dry-run', 'n') || !hasFlag(args, '--force', 'f') ? null : deny(`git clean -f는 추적하지 않는 파일(다른 세션이 새로 만든 파일)을 지운다. ${DISCARD_OTHERS}`);
    case 'checkout': {
      if (hasFlag(args, '-b') || args.includes('-B') || hasFlag(args, '--orphan')) {
        if (isLinkedWorktree(dir)) return null;
        return ask('공유 작업 트리에서 가지를 바꾼다. 다른 세션이 고치던 파일이 섞인다(docs/devops.md §2.2.5 문서 행). 갈래 작업이면 worktree를 쓴다');
      }
      const { before, after } = positional(args);
      if ([...before, ...after].some((p) => WHOLE_TREE.has(p))) return deny(`작업 트리 전체를 되돌리는 git checkout이다. ${DISCARD_OTHERS}`);
      if (after.length || hasFlag(args, '--force', 'f')) return ask(`git checkout으로 파일을 되돌린다(${after.join(', ') || '-f'}). ${DISCARD_OTHERS}`);
      return null;
    }
    case 'restore': {
      const staged = hasFlag(args, '--staged', 'S');
      const worktree = hasFlag(args, '--worktree', 'W');
      if (staged && !worktree) return null; // 스테이징만 내리기
      const { before, after } = positional(args);
      const paths = [...before, ...after];
      if (!paths.length || paths.some((p) => WHOLE_TREE.has(p))) return deny(`작업 트리 전체를 되돌리는 git restore다. ${DISCARD_OTHERS}`);
      return ask(`git restore로 파일을 되돌린다(${paths.join(', ')}). ${DISCARD_OTHERS}`);
    }
    case 'switch':
      if (isLinkedWorktree(dir)) return null;
      return ask('공유 작업 트리에서 가지를 바꾼다. 다른 세션이 고치던 파일이 섞인다(docs/devops.md §2.2.5 문서 행). 갈래 작업이면 worktree를 쓴다');
    case 'stash': {
      const op = args[0];
      if (op === 'list' || op === 'show') return null;
      return ask('git stash는 다른 세션의 미완 변경까지 치운다(CLAUDE.md 절대 규칙). 정말 필요한지 확인한다');
    }
    case 'update-ref':
      return ask('git update-ref로 가지를 직접 옮긴다. 합치기는 `git push origin HEAD:develop`(앞으로 감기만)이나 메인 폴더의 `merge --ff-only`로 하고 update-ref는 쓰지 않는다(ADR-0286)');
    default:
      return null;
  }
}

// ── develop 합치기·올리기(ADR-0516) ──

const LOCAL_DEVELOP = 'refs/heads/develop';
const REMOTE_DEVELOP = 'refs/remotes/origin/develop';
// 값을 따로 받는 옵션. 그 값(-m의 글 등)을 가지 이름으로 읽지 않으려고 둔다
const MERGE_VALUES = { short: 'mFsX', long: new Set(['--message', '--file', '--strategy', '--strategy-option', '--into-name', '--cleanup']) };
const FETCH_VALUES = { short: 'jo', long: new Set(['--jobs', '--depth', '--deepen', '--shallow-since', '--shallow-exclude', '--upload-pack', '--server-option', '--refmap', '--negotiation-tip']) };
const PULL_VALUES = { short: 'sXjo', long: new Set([...MERGE_VALUES.long, ...FETCH_VALUES.long]) };
const PUSH_VALUES = { short: 'o', long: new Set(['--push-option', '--repo', '--receive-pack', '--exec']) };
// 원격 이름이 아니라 주소(경로·URL)이거나 변수라서 견줄 참조를 알 수 없는 것
const NOT_A_NAME = /[\\/:$]|^\.\.$/;

// 옵션과 그 값을 뺀 인자
function operands(args, values) {
  const out = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--') return [...out, ...args.slice(i + 1)];
    if (a === '-' || !a.startsWith('-')) out.push(a);
    else if (values.long.has(a)) i++;
    else if (!a.startsWith('--')) {
      // 값을 받는 글자가 묶음의 끝이면 다음 인자가 값이고(-qm 글), 아니면 붙어 있다(-m글)
      const at = [...a].findIndex((c, k) => k > 0 && values.short.includes(c));
      if (at === a.length - 1) i++;
    }
  }
  return out;
}

// '2>&1', '> 파일' 같은 출력 돌리기는 셸의 것이라 git 인자에서 뺀다
function withoutRedirects(args) {
  const out = [];
  for (let i = 0; i < args.length; i++) {
    if (!/^[\d*]*[<>]/.test(args[i])) out.push(args[i]);
    else if (/[<>]$/.test(args[i])) i++;
  }
  return out;
}

// 새 가지를 만드는 옵션(-b 이름, --create=이름 등)의 이름. 없으면 null
function newBranch(args, short, long) {
  for (const [i, a] of args.entries()) {
    if (a === '--') return null;
    if (long.includes(a)) return args[i + 1] ?? null;
    const eq = long.find((l) => a.startsWith(`${l}=`));
    if (eq) return a.slice(eq.length + 1);
    const m = a.startsWith('--') ? null : a.match(new RegExp(`^-[A-Za-z]*?[${short}](.*)$`));
    if (m) return m[1] || (args[i + 1] ?? null);
  }
  return null;
}

// 끝나면 가지가 가리키는 커밋이 달라지는 명령(merge·pull·push·fetch·checkout은 따로 본다).
// 훅은 명령이 돌기 전에 보므로 그 결과를 아직 볼 수 없다
function movesBranch(sub, args) {
  switch (sub) {
    case 'commit':
      return !hasFlag(args, '--dry-run');
    case 'cherry-pick':
    case 'revert':
      return !hasFlag(args, '--abort') && !hasFlag(args, '--quit') && !hasFlag(args, '--no-commit', 'n');
    case 'rebase':
    case 'am':
      return !['--abort', '--quit', '--show-current-patch', '--edit-todo'].some((o) => hasFlag(args, o));
    case 'branch':
      return hasFlag(args, '--force', 'f') || hasFlag(args, '-M', 'M') || hasFlag(args, '-C', 'C');
    case 'reset':
      return ['--soft', '--mixed', '--keep', '--merge'].some((o) => hasFlag(args, o));
    default:
      return false;
  }
}

const splitFirst = (what) =>
  deny(
    `같은 명령줄에서 커밋을 만들거나 가지를 옮긴 뒤 ${what}다. 훅은 명령이 돌기 전에 보므로 그 커밋의 역할 확인을 할 수 없다(ADR-0516 결정 3). 두 명령으로 나눠 다시 실행한다: 먼저 앞의 것만, 끝나면 ${what}만`,
  );
const mergeShape = (why) =>
  askOwnerOnly(
    `로컬 develop 합치기: ${why}. 역할별 커밋이 사라지거나 역할 확인에 걸리는 합치기 커밋이 생긴다(ADR-0516 결정 3). 작업 가지를 develop 위로 다시 쌓은 뒤 \`git merge --ff-only <가지>\`로 합친다. 예외는 소유자가 정한다`,
  );

// 한 명령줄의 git 명령을 차례로 읽는다. 앞선 명령이 바꾼 가지와, 아직 볼 수 없는 커밋이 생겼는지를 기억한다
function developGate({ since, run }) {
  const budget = timeBudget();
  const actual = new Map(); // 작업 폴더 뿌리 → 지금 진짜 가지
  const switched = new Map(); // 작업 폴더 뿌리 → 이 명령줄에서 앞서 한 마지막 가지 바꾸기
  let unseen = false;

  const rootOf = (dir) => repoRootOf(dir) ?? dir;
  const branch = (dir) => {
    const root = rootOf(dir);
    if (!actual.has(root)) actual.set(root, currentBranch(dir));
    return actual.get(root);
  };

  // 가지 바꾸기는 적어만 두고, 뒤에 합치기나 올리기가 와서 물을 때 git으로 푼다
  const follow = (sub, args, dir) => {
    const root = rootOf(dir);
    const to = (step) => switched.set(root, { ...step, prev: switched.get(root) });
    const [short, long] = sub === 'switch' ? ['cC', ['--create', '--force-create', '--orphan']] : ['bB', ['--orphan']];
    const made = newBranch(args, short, long);
    if (made) {
      if (hasFlag(args, '--force-create', short[1])) unseen = true; // 있던 가지를 옮긴다
      return to({ at: { branch: made, rev: `refs/heads/${made}` } });
    }
    const { before, after } = positional(args);
    if (after.length || before.length > 1 || hasFlag(args, '--patch', 'p')) return; // 파일 되돌리기
    if (hasFlag(args, '--detach', 'd')) return to({ at: { branch: null, rev: before[0] ?? 'HEAD' } });
    if (args.includes('-')) return to({ back: true });
    if (before[0] && !/^(HEAD|@)$/.test(before[0])) to({ name: before[0] });
  };

  // 앞선 가지 바꾸기까지 따라간 지금 자리: 가지 이름(떨어져 있으면 null)과 HEAD를 풀 이름
  const settle = (step, dir) => {
    if (!step) return { branch: branch(dir), rev: 'HEAD' };
    step.at ??= settleStep(step, dir);
    return step.at;
  };
  const before = (step, dir) => {
    if (step) return settle(step.prev, dir);
    const name = git(dir, ['rev-parse', '--abbrev-ref', '@{-1}'], budget).out.trim();
    return { branch: name || null, rev: '@{-1}' };
  };
  const settleStep = (step, dir) => {
    if (step.back) return before(step.prev, dir);
    const { name } = step;
    if (name === 'develop') return { branch: name, rev: LOCAL_DEVELOP };
    const [local, commit, remote] = resolveCommits(dir, [`refs/heads/${name}`, name, `refs/remotes/origin/${name}`], budget);
    if (local) return { branch: name, rev: `refs/heads/${name}` };
    if (commit) return { branch: null, rev: name };
    if (remote) return { branch: name, rev: `refs/remotes/origin/${name}` }; // 원격 가지를 받아 새로 만든다
    return settle(step.prev, dir); // 가지가 아니라 파일 이름이다
  };
  const now = (dir) => settle(switched.get(rootOf(dir)), dir);
  // HEAD와 '-'(바로 앞 가지)를 앞선 가지 바꾸기에 맞춰 바꾼 이름
  const revOf = (name, dir) => {
    const step = switched.get(rootOf(dir));
    if (name === '-') return before(step, dir).rev;
    return step && /^(HEAD|@)(?=$|[~^])/.test(name) ? name.replace(/^(HEAD|@)/, () => now(dir).rev) : name;
  };

  const askRoles = (kind, dir, base, heads) => {
    const reasons = [];
    for (const head of heads) {
      const reason = rolesGate({ dir, kind, base, head, since, run, budget });
      if (reason) reasons.push(reason);
      if (budget.unsure) break;
    }
    return reasons.length ? askOwnerOnly(reasons.join('\n\n')) : null;
  };

  // 로컬 develop에 names를 합친다. flat은 --squash·--no-ff다
  const intoDevelop = (dir, names, { ffOnly, flat }) => {
    if (unseen && !names.every((n) => n === 'origin/develop' || n === REMOTE_DEVELOP)) return splitFirst('develop 합치기');
    const [develop, remote, ...found] = resolveCommits(dir, [LOCAL_DEVELOP, REMOTE_DEVELOP, ...names.map((n) => revOf(n, dir))], budget);
    if (!develop) return null;
    // 풀 수 없는 이름은 합칠 때 통과시키므로, 같은 줄에서 올리면 막히게 한다. 원격 develop도 갈라져 있으면 합치기 커밋이 생긴다
    if (found.includes(null) || (!ffOnly && remote && found.includes(remote))) unseen = true;
    const heads = [...new Set(found)].filter((h) => h && h !== remote);
    if (ffOnly) return askRoles('merge', dir, develop, heads);
    const sides = heads
      .map((head) => {
        const [behind, ahead] = git(dir, ['rev-list', '--left-right', '--count', `${develop}...${head}`], budget).out.split(/\s+/).map(Number);
        return { head, behind, ahead };
      })
      .filter((s) => s.ahead !== 0);
    if (flat && sides.length) return mergeShape(flat);
    if (sides.length > 1) return mergeShape('가지 여럿을 한 번에 합친다');
    if (sides.some((s) => s.behind > 0)) return mergeShape('develop이 갈라져 있다');
    return askRoles('merge', dir, develop, sides.map((s) => s.head));
  };

  const merge = (args, dir, names) => {
    if (hasFlag(args, '--abort') || hasFlag(args, '--quit')) return null;
    // 역할 확인을 거치지 않은 채 가지가 움직인다: develop 밖의 합치기, 멈춘 합치기 잇기, 가지 이름 없는 합치기
    if (hasFlag(args, '--continue') || !names.length || now(dir).branch !== 'develop') {
      unseen = true;
      return null;
    }
    const flat = hasFlag(args, '--squash') ? '--squash로 합친다' : hasFlag(args, '--no-ff') ? '--no-ff로 합친다' : null;
    return intoDevelop(dir, names, { ffOnly: hasFlag(args, '--ff-only') && !flat, flat });
  };

  // push와 fetch의 '<올릴 것>:<받을 가지>'
  const refspec = (dir) => (spec) => {
    const s = spec.replace(/^\+/, '');
    const at = s.indexOf(':');
    const src = at < 0 ? s : s.slice(0, at);
    const dst = at < 0 ? s : s.slice(at + 1);
    return { src, dst: at < 0 && /^(HEAD|@)$/.test(dst) ? now(dir).branch : dst.replace(/^refs\/heads\//, '') };
  };
  // git push . 과 git fetch . : 앞으로 감기만 되므로 --ff-only 합치기와 같다
  const moveLocal = (dir, specs) => {
    const refs = specs.map(refspec(dir)).filter((r) => r.src && r.dst);
    const names = refs.filter((r) => r.dst === 'develop').map((r) => r.src);
    const out = names.length ? intoDevelop(dir, names, { ffOnly: true }) : null;
    if (refs.length > names.length) unseen = true;
    return out;
  };

  const push = (args, dir) => {
    if (hasFlag(args, '--dry-run', 'n') || hasFlag(args, '--delete', 'd')) return null;
    // 원격을 적지 않으면 origin으로 본다(develop이 따라가는 원격이다)
    const [remote = 'origin', ...specs] = operands(args, PUSH_VALUES);
    if (remote === '.') return moveLocal(dir, specs);
    const every = ['--all', '--branches', '--mirror'].some((o) => hasFlag(args, o));
    let names;
    if (specs.length) names = specs.map(refspec(dir)).filter((r) => r.src && r.dst === 'develop').map((r) => r.src);
    else if (every) names = [LOCAL_DEVELOP];
    else names = !hasFlag(args, '--tags') && now(dir).branch === 'develop' ? ['HEAD'] : [];
    if (!names.length) return null;

    const [base, ...heads] = resolveCommits(dir, [`refs/remotes/${remote}/develop`, ...names.map((n) => revOf(n, dir))], budget);
    const known = base != null || git(dir, ['remote'], budget).out.split(/\r?\n/).includes(remote);
    if (!known && !NOT_A_NAME.test(remote)) return null; // 등록되지 않은 원격이라 올릴 곳이 없다
    if (unseen) return splitFirst('develop 올리기');
    if (!known) return askOwnerOnly(`${unsureReason('push', `원격 이름이 아니라 '${remote}'(으)로 올려 견줄 참조를 모른다`)} 등록된 원격 이름으로 올린다. 예외는 소유자가 정한다(ADR-0516)`);
    const lost = names.filter((_, i) => !heads[i]);
    if (lost.length && !every) {
      return deny(`develop 올리기: 올릴 커밋 이름 ${lost.join(', ')}을(를) 풀 수 없어 역할 확인을 할 수 없다(ADR-0516 결정 3). 변수 대신 가지 이름이나 커밋 해시를 글자 그대로 적어 다시 실행한다`);
    }
    if (!base) return askOwnerOnly(`${unsureReason('push', `refs/remotes/${remote}/develop이 없다`)} \`git fetch ${remote}\` 뒤 다시 올린다. 예외는 소유자가 정한다(ADR-0516)`);
    return askRoles('push', dir, base, heads.filter(Boolean));
  };

  const read = (sub, args, dir) => {
    switch (sub) {
      case 'checkout':
      case 'switch':
        follow(sub, args, dir);
        return null;
      case 'merge':
        return merge(args, dir, operands(args, MERGE_VALUES));
      case 'pull': {
        const [remote, ...specs] = operands(args, PULL_VALUES);
        // 원격에서 받은 커밋은 아직 볼 수 없다. '.'이면 이 저장소의 가지를 합치는 것이다
        if (remote === '.') return merge(args, dir, specs.map((s) => refspec(dir)(s).src));
        unseen = true;
        return null;
      }
      case 'fetch': {
        const [remote, ...specs] = operands(args, FETCH_VALUES);
        return remote === '.' && !hasFlag(args, '--dry-run') ? moveLocal(dir, specs.filter((s) => s.includes(':'))) : null;
      }
      case 'push':
        return push(args, dir);
      default:
        if (movesBranch(sub, args)) unseen = true;
        return null;
    }
  };
  const check = (sub, args, dir) => {
    try {
      return read(sub, withoutRedirects(args), dir);
    } catch (e) {
      if (!(e instanceof GitTimeout)) throw e;
      return askOwnerOnly(`${unsureReason(sub === 'push' ? 'push' : 'merge', 'git이 시간 안에 답하지 않았다')} 예외는 소유자가 정한다(ADR-0516)`);
    }
  };
  return { check, branch };
}

const NPM_INSTALL = new Set(['i', 'install', 'ci', 'add', 'remove', 'rm', 'uninstall', 'un', 'update', 'up', 'upgrade', 'link']);

// 한 명령을 읽다 난 예외가 같은 줄의 다른 명령 판정까지 없애지 않게 한다(훅 고장은 통과, ADR-0330 결정 6)
function guarded(fn) {
  try {
    return fn();
  } catch {
    return null;
  }
}

const isDeny = (out) => out?.hookSpecificOutput?.permissionDecision === 'deny';

// deps.since·deps.run은 시험이 역할 확인의 시작 커밋과 실행을 바꿀 때만 쓴다(roles-gate.mjs)
export function pre(input, deps = {}) {
  const command = String(input?.tool_input?.command ?? '');
  if (!command.trim()) return null;
  const cwd = input?.cwd || process.env.CLAUDE_PROJECT_DIR || process.cwd();
  const parsed = parseCommand(command);
  const asks = [];
  const gate = developGate(deps);
  // 같은 명령줄 안의 cd(cd X && git …)를 따라간다. 갈래 작업 폴더인지 가리는 데 쓴다
  let here = cwd;
  for (const words of parsed.segments) {
    const p = program(words);
    if (!p) continue;
    let out = null;
    const sub = p.args.find((a) => !a.startsWith('-')) ?? (p.name === 'yarn' ? 'install' : '');
    if (CD.has(p.name)) {
      const to = p.args.find((a) => !a.startsWith('-') && a.toLowerCase() !== '/d');
      if (to) here = path.resolve(here, nativePath(to));
      continue;
    }
    if ((p.name === 'npm' || p.name === 'yarn') && NPM_INSTALL.has(sub)) {
      out = deny(
        `${p.name} 설치 명령이다. 이 저장소는 pnpm 작업 공간 전용이고 잠금 파일은 pnpm-lock.yaml 하나다(docs/devops.md §4.4). 대신: corepack pnpm install --frozen-lockfile, pnpm --filter <패키지> add <의존성>`,
      );
    } else if (p.name === 'git') {
      const g = gitCall(p.args);
      if (g) {
        const dir = g.dir ? path.resolve(here, nativePath(g.dir)) : here;
        out = guarded(() => checkGit(g.sub, g.args, dir, parsed, gate.branch));
        if (isDeny(out)) return out;
        const roles = guarded(() => gate.check(g.sub, g.args, dir));
        if (isDeny(roles)) return roles;
        if (roles) asks.push(roles);
      }
    }
    if (isDeny(out)) return out;
    if (out) asks.push(out);
  }
  return settle(chooseAsk(asks), input, command, cwd);
}

// 소유자만 정할 묻기가 있으면 앞의 다른 묻기에 가리지 않게 앞세우고, 허락하면 함께 도는 나머지 까닭도 붙인다
function chooseAsk(asks) {
  const owner = asks.filter((a) => OWNER_ONLY.has(a));
  if (!owner.length) return asks[0] ?? null;
  const rest = asks.filter((a) => !OWNER_ONLY.has(a));
  return askOwnerOnly([...owner, ...rest].map((a) => a.hookSpecificOutput.permissionDecisionReason).join('\n\n'));
}

const CD = new Set(['cd', 'pushd', 'chdir', 'set-location', 'sl']);

// 무인 모드면 '묻기'를 허용으로 바꾸고 기록한다(소유자 결정 2026-11-21). main 푸시와 역할 확인은 그때 막는다
function settle(out, input, command, cwd) {
  if (out?.hookSpecificOutput?.permissionDecision !== 'ask') return out;
  const on = unattended();
  if (!on) return out;
  const reason = out.hookSpecificOutput.permissionDecisionReason;
  if (OWNER_ONLY.has(out)) return deny(`무인 모드라 소유자에게 물을 수 없어 막는다. 아침에 소유자가 정한다. ${reason}`);
  logAllowed({ at: new Date().toISOString(), session: input?.session_id ?? null, cwd, command: command.slice(0, 2000), reason });
  return allow(`무인 모드(소유자 결정 2026-11-21)라 묻지 않고 허용한다. 원래 물을 까닭: ${reason}`);
}

// 제목 끝 괄호에 ID(대문자-숫자 꼴, 예 LCH-080·R-726·QR-MA-2·ADR-0330)가 있는지
const TRAILING_ID = /\(([^()]*\b[A-Z][A-Z0-9]*-[A-Z0-9-]*\d[^()]*)\)\s*$/;

export function post(input) {
  const command = String(input?.tool_input?.command ?? '');
  const cwd = input?.cwd || process.env.CLAUDE_PROJECT_DIR || process.cwd();
  const parsed = parseCommand(command);
  for (const words of parsed.segments) {
    const p = program(words);
    const g = p?.name === 'git' ? gitCall(p.args) : null;
    if (g?.sub !== 'commit') continue;
    const message = commitMessage(g.args, parsed, g.dir ? path.resolve(cwd, g.dir) : cwd);
    const title = (message ?? '').split('\n').find((l) => l.trim())?.trim();
    if (title && !TRAILING_ID.test(title)) {
      return note(
        `커밋 제목 '${title}' 끝에 요구사항·시험 ID 괄호가 없다(CLAUDE.md: 예 fix(gateways): … (LCH-080)). 묶음·요구사항에 딸린 커밋이면 푸시 전에 git commit --amend로 붙인다. 딸린 ID가 없는 정리 커밋이면 그대로 둔다`,
      );
    }
  }
  return null;
}
