#!/usr/bin/env node
// 따로 잠근 작업 공간의 취약점 검사(docs/devops.md §4.4 '따로 잠근 작업 공간', §3.1 security-scan.yml 행, ASVS 15.1.1·15.2.1·16.5.3, BAS-010).
// security-scan.yml의 dependencies 잡이 뿌리 판정 뒤에 부른다.
// - 찾기: git이 추적하는 잠금 파일을 모두 고른다. 목록을 손으로 적지 않으므로 새 작업 공간은 저절로 검사 대상이 된다.
//   볼 수 없는 잠금 파일, 공급망 설정이 없는 작업 공간, 낡은 '보지 않는 것' 표는 막는다.
// - 검사: 뿌리를 뺀 작업 공간마다 그 폴더에서 `pnpm audit --json`을 돌린다(뿌리는 앞 단계가 본다).
// - 판정: vuln-deadline.mjs가 같은 예외 파일로 폴더마다 한다. 하나가 막혀도 나머지를 끝까지 보고, 하나라도 막히면 종료 1이다.
// 설치하지 않는 잡에서 돌므로 Node 내장 모듈만 쓴다.
// 쓰는 법: node tools/ci/audit-locks.mjs --out <결과 폴더> [--exceptions tools/ci/vuln-exceptions.json]
//          [--registry https://registry.npmjs.org] [--now <ISO 시각>] [--root <저장소 뿌리>]
import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { posix, join } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { runIfMain } from './entry.mjs';
import { main as judge } from './vuln-deadline.mjs';

/** 보지 않기로 한 잠금 파일(정본은 devops §4.4 '따로 잠근 작업 공간'). path는 정확한 경로라 저장소에 없으면 표가 낡은 것이다 */
const NOT_AUDITED = [
  { path: 'data/uv.lock', reason: 'Python 의존성이다. 검사 도구를 아직 받지 않았다' },
  { pattern: /^infra\/(?:.+\/)?\.terraform\.lock\.hcl$/, reason: 'Terraform 제공자의 해시 목록이다. pnpm 검사 대상이 아니다' },
];
/** 작업 공간 폴더에 잠금 파일과 함께 git에 있어야 하는 것(공급망 설정과 pnpm 판) */
const COMPANIONS = ['package.json', 'pnpm-workspace.yaml'];

/** 이름이 잠금 파일 꼴인가. `fraud-lock.ts` 같은 코드 파일은 확장자로 걸러진다 */
const isLockName = (name) => /\.(lock|lockb|lockfile)$/i.test(name) || /[-.]lock\.(.+\.)?(json|ya?ml|hcl|toml)$/i.test(name) || /^(npm-shrinkwrap\.json|go\.sum)$/i.test(name);

/** git이 추적하는 파일. -z라 한글 경로도 그대로 온다 */
function trackedFiles(root) {
  const r = spawnSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`git ls-files가 실패했다(종료 ${r.status}): ${r.stderr.trim()}`);
  return new Set(r.stdout.split('\0').filter(Boolean));
}

/**
 * 저장소의 잠금 파일을 나눈다
 * @param {string} root 저장소 뿌리
 * @returns {{ workspaces: string[], notAudited: { path: string, reason: string }[], errors: string[] }}
 *   workspaces: pnpm 작업 공간 폴더(뿌리는 '.'), errors: 막을 까닭(하나라도 있으면 통과가 아니다)
 */
export function findLocks(root) {
  const files = trackedFiles(root);
  const workspaces = [];
  const notAudited = [];
  const errors = [];
  for (const path of [...files].filter((p) => isLockName(posix.basename(p))).sort()) {
    const skip = NOT_AUDITED.find((n) => (n.pattern ? n.pattern.test(path) : n.path === path));
    if (skip) {
      notAudited.push({ path, reason: skip.reason });
    } else if (posix.basename(path) === 'pnpm-lock.yaml') {
      const folder = posix.dirname(path);
      const missing = COMPANIONS.filter((name) => !files.has(posix.join(folder, name)));
      if (missing.length === 0) workspaces.push(folder);
      else errors.push(`${path} 옆에 ${missing.join('·')}이 git에 없다. 공급망 설정이 걸리지 않는 작업 공간은 두지 않는다`);
    } else {
      errors.push(`볼 수 없는 잠금 파일이다: ${path}. 자바스크립트는 pnpm-lock.yaml만 쓴다(docs/devops.md §4.4 '따로 잠근 작업 공간')`);
    }
  }
  for (const { path } of NOT_AUDITED) if (path && !files.has(path)) errors.push(`'보지 않는 것' 표의 ${path}가 저장소에 없다. 표에서 지운다`);
  return { workspaces, notAudited, errors };
}

/**
 * 그 폴더에서 pnpm audit --json을 돌린다. 띄우지 못하거나 시간을 넘기면 던진다
 * @param {string} dir 작업 공간의 절대 경로
 * @returns {{ stdout: string, code: number | null }}
 */
function pnpmAudit(dir) {
  const options = { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 256 * 1024 * 1024, timeout: 180_000 };
  // Windows의 corepack은 .cmd라 셸로만 뜬다. 명령은 고정된 글이다
  const r = process.platform === 'win32' ? spawnSync('corepack pnpm audit --json', { ...options, shell: true }) : spawnSync('pnpm', ['audit', '--json'], options);
  if (r.error) throw r.error;
  return { stdout: r.stdout, code: r.status };
}

/** 작업 공간 하나를 검사하고 판정한다. 통과면 참, 검사를 돌리지 못하면 던진다 */
async function checkWorkspace({ dir, results, workspace, judgeArgs }, { env, log, auditImpl, fetchImpl }) {
  const audit = join(results, 'audit.json');
  const report = join(results, 'vuln-report.json');
  mkdirSync(results, { recursive: true });
  // 앞선 실행의 결과를 이번 결과로 읽지 않게 먼저 비운다
  for (const stale of [audit, report]) rmSync(stale, { force: true });
  const { stdout, code } = await auditImpl(dir);
  log(`${workspace}: pnpm audit 종료 코드 ${code}`);
  // 취약점이 있으면 pnpm이 0이 아닌 코드로 끝난다. 통과 여부는 판정 도구가 결과 글로만 정한다(비었거나 오류면 막는다)
  writeFileSync(audit, stdout ?? '');
  return (await judge(['--audit', audit, '--root', dir, '--report', report, '--workspace', workspace, ...judgeArgs], { env, log, fetchImpl })) === 0;
}

/** 명령줄. 종료 코드: 0 모두 통과, 1 하나라도 막음(잠금 파일 오류, 판정 실패, 입력을 못 읽음) */
export async function main(argv = process.argv.slice(2), { env = process.env, log = console.log, auditImpl = pnpmAudit, fetchImpl = fetch } = {}) {
  const block = (msg) => log(env.GITHUB_ACTIONS === 'true' ? `::error::${msg.replace(/\r?\n/g, ' ')}` : `막음: ${msg}`);
  try {
    const { values } = parseArgs({
      args: argv,
      strict: true,
      options: {
        root: { type: 'string', default: fileURLToPath(new URL('../../', import.meta.url)) },
        exceptions: { type: 'string', default: fileURLToPath(new URL('./vuln-exceptions.json', import.meta.url)) },
        registry: { type: 'string' },
        out: { type: 'string' },
        now: { type: 'string' },
      },
    });
    if (!values.out) throw new Error('--out(결과를 둘 폴더)가 없다');
    const { workspaces, notAudited, errors } = findLocks(values.root);
    for (const e of errors) block(e);
    for (const n of notAudited) log(`보지 않음: ${n.path}(${n.reason})`);

    const judgeArgs = ['--exceptions', values.exceptions];
    if (values.registry) judgeArgs.push('--registry', values.registry);
    if (values.now) judgeArgs.push('--now', values.now);

    const separate = workspaces.filter((w) => w !== '.');
    const blocked = [];
    for (const workspace of separate) {
      try {
        // 저장소와 같은 폴더 구조로 둔다: 이름이 비슷한 폴더끼리 결과가 겹치지 않는다
        const passed = await checkWorkspace({ dir: join(values.root, workspace), results: join(values.out, workspace), workspace, judgeArgs }, { env, log, auditImpl, fetchImpl });
        if (!passed) blocked.push(workspace);
      } catch (e) {
        block(`[${workspace}] 취약점 검사를 하지 못해 막는다: ${e?.message ?? e}`);
        blocked.push(workspace);
      }
    }
    const ok = errors.length === 0 && blocked.length === 0;
    log(`${ok ? '통과' : '막음'}: 따로 잠근 작업 공간 ${separate.length}곳 가운데 막힌 곳 ${blocked.length}${blocked.length > 0 ? `(${blocked.join(', ')})` : ''}, 잠금 파일 오류 ${errors.length}건`);
    return ok ? 0 : 1;
  } catch (e) {
    // 닫힘 실패(ASVS 16.5.3): 잠금 파일을 찾지 못하면 통과로 보지 않는다
    block(`따로 잠근 작업 공간을 검사하지 못해 막는다: ${e?.message ?? e}`);
    return 1;
  }
}

await runIfMain(import.meta.url, () => main());
