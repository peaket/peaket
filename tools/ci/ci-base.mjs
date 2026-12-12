#!/usr/bin/env node
// 푸시 CI의 비교 기준 고르기(docs/devops.md §3.1 1번, 시험 CIB ①~⑦).
// 같은 가지에서 success나 failure로 끝난 마지막 ci.yml 푸시 실행의 커밋을 고른다. 줄을 서다 밀려 취소된 실행의 변경도
// 다음 실행의 범위에 들게 하려는 것이다. GitHub API는 한 번 읽기만 한다(워크플로 토큰 actions: read).
// 쓰는 법: GITHUB_REPOSITORY=<o/r> GITHUB_REF_NAME=<가지> [GITHUB_TOKEN=<토큰>] node tools/ci/ci-base.mjs --head <머리 커밋 40자리>
//   작업 폴더의 git 이력으로 조상을 확인하므로 이력을 모두 받아 둔다. API 주소는 GITHUB_API_URL(없으면 https://api.github.com)이다.
//   GITHUB_OUTPUT이 있으면 그 파일에, 없으면 표준 출력에 'base=<40자리>' 한 줄을 쓴다.
// 실패 때: 맞는 실행이 없거나 API를 읽지 못하면 'base='(빈 값)과 ::warning:: 한 줄을 내고 0으로 끝난다(받는 changes.mjs가 전체를 켠다).
//   쓰는 법 오류(--head·GITHUB_REPOSITORY·GITHUB_REF_NAME 없음)는 2다.
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { runIfMain } from './entry.mjs';

/** API 응답(본문 끝까지)을 기다리는 시간. changes 잡의 상한 5분 안에서 넉넉히 둔다 */
const API_TIMEOUT_MS = 20_000;
/** 검사를 끝낸 것으로 보는 결론. 취소·시간 초과·시작 실패는 변경을 다 보지 못했다 */
const FINISHED = new Set(['success', 'failure']);

/** 가지의 끝난 푸시 실행 목록(새것 먼저). 읽지 못하면 던진다 */
async function completedPushRuns({ apiUrl, repository, branch, token }) {
  const query = new URLSearchParams({ branch, event: 'push', status: 'completed', per_page: '100' });
  const headers = { accept: 'application/vnd.github+json', 'user-agent': 'ci-base' };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(`${apiUrl}/repos/${repository}/actions/workflows/ci.yml/runs?${query}`, {
    headers,
    signal: AbortSignal.timeout(API_TIMEOUT_MS),
  });
  if (!res.ok) {
    await res.body?.cancel();
    throw Object.assign(new Error('HTTP 오류'), { code: `HTTP ${res.status}` });
  }
  const { workflow_runs: runs } = await res.json();
  if (!Array.isArray(runs)) throw Object.assign(new Error('목록이 아니다'), { code: 'workflow_runs가 목록이 아님' });
  return runs;
}

/** sha가 head의 조상인가. 이력에 없는 커밋(강제 푸시 뒤)이면 git이 실패하고 false다 */
function isAncestor(sha, head) {
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', sha, head], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function pickBase(runs, head) {
  const found = runs.find(
    ({ conclusion, head_sha: sha }) =>
      FINISHED.has(conclusion) && typeof sha === 'string' && /^[0-9a-f]{40}$/.test(sha) && sha !== head && isAncestor(sha, head),
  );
  return found?.head_sha ?? '';
}

function usage(message) {
  console.error(`ci-base: ${message}\n쓰는 법: GITHUB_REPOSITORY=<o/r> GITHUB_REF_NAME=<가지> node tools/ci/ci-base.mjs --head <머리 커밋>`);
  return 2;
}

async function main(argv) {
  let head;
  try {
    ({ head } = parseArgs({ args: argv, options: { head: { type: 'string' } } }).values);
  } catch (e) {
    return usage(e.message);
  }
  const { GITHUB_API_URL, GITHUB_REPOSITORY: repository, GITHUB_REF_NAME: branch, GITHUB_TOKEN: token, GITHUB_OUTPUT } = process.env;
  if (!head) return usage('--head가 없다');
  if (!repository || !branch) return usage('GITHUB_REPOSITORY나 GITHUB_REF_NAME이 없다');

  let base = '';
  let problem = '같은 가지에서 끝까지 돈 앞 실행을 찾지 못했다';
  try {
    base = pickBase(await completedPushRuns({ apiUrl: GITHUB_API_URL || 'https://api.github.com', repository, branch, token }), head);
  } catch (e) {
    // 오류 글에는 요청 머리(토큰)가 섞일 수 있어 이름과 코드만 남긴다
    problem = `실행 목록을 읽지 못했다(${e.cause?.code ?? e.code ?? e.name})`;
  }
  if (base === '') console.log(`::warning::비교 기준을 고르지 못해 전체 범위를 돈다: ${problem}`);
  else console.log(`비교 기준: ${base}`);

  const line = `base=${base}\n`;
  if (GITHUB_OUTPUT) appendFileSync(GITHUB_OUTPUT, line);
  else process.stdout.write(line);
  return 0;
}

runIfMain(import.meta.url, () => main(process.argv.slice(2)));
