// develop에 합치거나 올릴 커밋의 역할 확인(ADR-0516, 계획 docs/review/plans/CHORE-roles-gate-2026-12-22.md).
// 어떤 명령이 어느 범위를 옮기는지는 shell-rules.mjs가 읽고, 여기서는 그 범위로 tools/ci/roles-check.mjs를 돌려 물을 까닭 글을 만든다.
// 가지 이름은 git에 표준 입력으로만 넘겨 커밋 해시로 풀고, 그 뒤로는 해시만 인자로 쓴다('-'로 시작하는 이름이 옵션으로 읽히지 않게)
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { repoRootOf } from './lib.mjs';

// 이 커밋까지 쌓인 실패는 올릴 때 따지지 않는다(ADR-0516 결정 4)
export const ROLES_SINCE = '76813027dd41ad241b3b45f05737de841ec9fe8b';

// 한 명령줄의 역할 확인이 모두 합해 쓸 수 있는 시간. 훅 한도 60초(.claude/settings.json)보다 짧아야 잘리기 전에 묻는다
const LIMIT_MS = 45_000;
const GIT_MS = 5_000;
const SHOWN = 5;
const ROLES_CHECK = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'ci', 'roles-check.mjs');
const PLACE = { merge: '로컬 develop 합치기', push: '원격 develop 올리기' };
const HASH = /^[0-9a-f]{40}$/;

// git이 시간 안에 답하지 않았다. 부르는 쪽은 통과가 아니라 '확인하지 못했다'로 묻는다
export class GitTimeout extends Error {}

// 명령줄 하나의 시간 몫. unsure는 한 번이라도 확인하지 못했는지다(그 뒤로는 역할 확인을 더 돌리지 않는다)
export function timeBudget() {
  const until = performance.now() + LIMIT_MS;
  return { left: () => Math.floor(until - performance.now()), unsure: false };
}

export function git(dir, args, budget, input = '') {
  const left = budget.left();
  if (left <= 0) throw new GitTimeout(); // spawnSync의 timeout: 0은 한도 없음이다
  const r = spawnSync('git', args, { cwd: dir, input, encoding: 'utf8', timeout: Math.min(GIT_MS, left), windowsHide: true });
  if (r.error?.code === 'ETIMEDOUT') throw new GitTimeout();
  return { status: r.status, out: r.stdout ?? '' };
}

// 이름들을 git 한 번으로 커밋 해시로 푼다. 풀 수 없으면 그 자리가 null이다
export function resolveCommits(dir, names, budget) {
  if (names.every((n) => HASH.test(n))) return names;
  const input = names.map((n) => `${/[\r\n]/.test(n) ? '' : n}^{commit}\n`).join('');
  const lines = git(dir, ['cat-file', '--batch-check=%(objectname)'], budget, input).out.split('\n');
  return names.map((_, i) => (HASH.test(lines[i] ?? '') ? lines[i] : null));
}

export const unsureReason = (kind, why) => `${PLACE[kind]}: 역할이 나뉘었는지 확인하지 못했다(${why}).`;

function runRolesCheck(dir, base, head, timeoutMs) {
  const env = { ...process.env };
  delete env.GITHUB_ACTIONS; // 켜져 있으면 실패 줄의 앞머리가 바뀐다
  const r = spawnSync(process.execPath, [ROLES_CHECK, '--root', dir, '--base', base, '--head', head], {
    env, encoding: 'utf8', timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, windowsHide: true,
  });
  return { status: r.status, stdout: r.stdout ?? '', timedOut: r.error?.code === 'ETIMEDOUT' };
}

// 시작 커밋이 올릴 커밋의 조상이고 원격에 아직 없으면 그것이 바탕이다. 저장소에 없는 커밋이면 git이 0·1 밖의 끝 코드를 낸다
function pushBase(dir, remote, head, since, budget) {
  const ancestor = (a, b) => git(dir, ['merge-base', '--is-ancestor', a, b], budget).status;
  return ancestor(since, remote) === 1 && ancestor(since, head) === 0 ? since : remote;
}

// base..head에 역할 확인을 돌려 물을 까닭 글을 돌려준다. 통과하거나 새 커밋이 없으면 null
export function rolesGate({ dir, kind, base, head, since = ROLES_SINCE, run = runRolesCheck, budget = timeBudget() }) {
  const root = repoRootOf(dir) ?? dir;
  const [from, to] = resolveCommits(root, [base, head], budget);
  if (!from || !to) return unsureReason(kind, `${from ? head : base}을(를) 커밋으로 풀 수 없다`);
  const low = kind === 'push' ? pushBase(root, from, to, since, budget) : from;
  const fresh = git(root, ['rev-list', '-n', '1', to, `^${low}`], budget);
  if (fresh.status === 0 && !fresh.out.trim()) return null; // 빈 범위는 roles-check가 끝 코드 2를 내므로 먼저 거른다

  const advice = [
    `다시 돌리기(저장소 뿌리에서): node tools/ci/roles-check.mjs --root "${root.split(path.sep).join('/')}" --base ${low} --head ${to}`,
    "새 작업은 Role: build로 커밋하고, QA는 구현하지 않은 세션이 Role: qa로 커밋한다(docs/architecture.md §8.6 '새 절차', ADR-0523).",
    "지난 절차로 시작한 작업의 커밋은 역할별로 나눈다(docs/architecture.md §8.6 '역할 나누기'). 예외는 소유자가 정한다(ADR-0516).",
  ];
  const unsure = (why) => {
    budget.unsure = true;
    return [unsureReason(kind, why), ...advice].join('\n');
  };
  if (budget.unsure) return unsure('같은 명령줄의 앞선 확인이 끝나지 않아 돌리지 않았다');
  const left = budget.left();
  if (left <= 0) return unsure(`한 명령줄의 한도 ${LIMIT_MS / 1000}초를 다 썼다`);

  const r = run(root, low, to, left);
  if (r.timedOut) return unsure(`한 명령줄의 한도 ${LIMIT_MS / 1000}초 안에 끝나지 않았다`);
  if (r.status === 0) return null;
  const lines = r.stdout.split(/\r?\n/);
  const fails = r.status === 1 ? lines.filter((l) => l.startsWith('실패:')) : [];
  // 끝 코드 1인데 실패 줄이 없으면 스크립트가 도중에 죽은 것이다
  if (!fails.length) return unsure([`끝 코드 ${r.status ?? '없음'}`, ...lines.filter((l) => l.startsWith('오류:')).slice(0, 1)].join(', '));
  return [
    `${PLACE[kind]}: 역할 확인 실패가 모두 ${fails.length}건이다${fails.length > SHOWN ? `(앞의 ${SHOWN}줄만 적는다)` : ''}.`,
    ...fails.slice(0, SHOWN),
    ...advice,
  ].join('\n');
}
