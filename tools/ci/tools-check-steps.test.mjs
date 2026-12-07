// tools-check 잡의 단계 조건 정적 시험(CIFIX-mq-2026-12-07 CIFIXMQ ⑤, 계획 docs/review/plans/CIFIX-mq-2026-12-07.md 3절 N).
// GitHub Actions는 단계가 실패하면 조건 없는 뒤 단계를 건너뛴다. tools-check의 tools 잡은 설치 뒤 검사 단계가 줄지어 있어
// 첫 실패(2026-12-07 run 47737896830의 node --test "tools/ci/*.test.mjs") 뒤의 게이트웨이·메시 시험 실패가 로그에 나오지 않았다.
// 규칙: 잡마다 의존성 설치 단계(pnpm install --frozen-lockfile)가 id를 갖고, 그 뒤 run 단계는 모두
// if: !cancelled() && steps.<설치 id>.outcome == 'success'를 갖는다(ci-node.yml node 잡과 같은 꼴). 앞 빌드가 필요한 단계는 그 빌드의 결과도 본다.
// 잡 결과는 그대로 실패이고 실패한 단계만 더 많이 보인다. 뒤 단계가 0개인 잡은 통과가 아니라 실패다.
// 실행(저장소 뿌리): node --test tools/ci/tools-check-steps.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const WORKFLOW = join(REPO, '.github', 'workflows', 'tools-check.yml');
/** 이 워크플로의 잡(둘 다 설치 뒤 검사 단계가 줄지어 있다) */
const JOBS = ['tools', 'slo-rules'];
/** 앞 빌드 단계의 결과가 필요한 단계(run 글의 일부) → 그 빌드 단계(run 글의 일부). tools/local 시험은 identity-svc dist를 읽는다(tools-check.yml 주석) */
const NEEDS_BUILD = [['node --test "tools/local/*.test.mjs"', 'turbo run build --filter=@peaket/identity-svc']];

const isInstall = (run) => /^\s*pnpm install --frozen-lockfile\s*$/.test(String(run ?? ''));
const runText = (s) => String(s.run ?? '').trim();
const short = (s) => runText(s).split('\n')[0].slice(0, 80);

/** 조건 글이 !cancelled()와 그 단계 id의 성공 결과를 보는가(글자 사이 빈칸은 가린다) */
function guards(cond, id) {
  const c = String(cond ?? '').replace(/\s+/g, '');
  return c.includes('!cancelled()') && c.includes(`steps.${id}.outcome=='success'`);
}

/** 잡 하나의 문제 목록과 본 뒤 단계 수 */
export function checkJob(name, job) {
  const steps = job?.steps ?? [];
  const problems = [];
  const at = steps.findIndex((s) => isInstall(s.run));
  if (at < 0) return { problems: [`${name}: 의존성 설치 단계(pnpm install --frozen-lockfile)가 없다`], checked: 0 };
  const installId = steps[at].id;
  if (!installId) problems.push(`${name}: 설치 단계에 id가 없다`);
  const after = steps.slice(at + 1).filter((s) => s.run !== undefined);
  if (after.length === 0) problems.push(`${name}: 설치 뒤 run 단계가 없다(빈 결과)`);
  for (const s of after) {
    if (!installId || !guards(s.if, installId)) problems.push(`${name}: '${short(s)}'가 앞 실패 뒤에 돌지 않는다(if: ${s.if ?? '없음'})`);
    for (const [needle, buildNeedle] of NEEDS_BUILD) {
      if (!runText(s).includes(needle)) continue;
      const build = steps.find((x) => runText(x).includes(buildNeedle));
      if (!build) problems.push(`${name}: '${short(s)}'의 앞 빌드 단계가 없다`);
      else if (!build.id) problems.push(`${name}: 빌드 단계 '${short(build)}'에 id가 없다`);
      else if (!guards(s.if, build.id)) problems.push(`${name}: '${short(s)}'가 빌드 단계(${build.id}) 결과를 보지 않는다`);
    }
  }
  return { problems, checked: after.length };
}

test('CIFIXMQ ⑤ 대조기 자체 시험 — 조건 없는 단계·id 없는 설치·빌드 결과를 안 보는 단계·빈 잡을 잡고, 맞는 꼴은 통과시킨다', () => {
  const g = "${{ !cancelled() && steps.install.outcome == 'success' }}";
  const good = {
    steps: [
      { uses: 'actions/checkout@x' },
      { run: 'npm install --global pnpm' },
      { id: 'install', run: 'pnpm install --frozen-lockfile' },
      { run: 'node --test "tools/ci/*.test.mjs"', if: g },
      { id: 'build', run: 'pnpm exec turbo run build --filter=@peaket/identity-svc...', if: g },
      { run: 'node --test "tools/local/*.test.mjs"', if: "${{ !cancelled() && steps.install.outcome == 'success' && steps.build.outcome == 'success' }}" },
    ],
  };
  assert.deepEqual(checkJob('good', good), { problems: [], checked: 3 });
  const bad = structuredClone(good);
  delete bad.steps[2].id;
  delete bad.steps[3].if;
  assert.deepEqual(checkJob('bad', bad).problems.slice(0, 2), ['bad: 설치 단계에 id가 없다', `bad: 'node --test "tools/ci/*.test.mjs"'가 앞 실패 뒤에 돌지 않는다(if: 없음)`]);
  const noBuildGuard = structuredClone(good);
  noBuildGuard.steps[5].if = g;
  assert.deepEqual(checkJob('nb', noBuildGuard).problems, [`nb: 'node --test "tools/local/*.test.mjs"'가 빌드 단계(build) 결과를 보지 않는다`]);
  // success()만 보는 꼴(앞 실패 뒤 건너뜀)은 통과가 아니다
  const onlySuccess = structuredClone(good);
  onlySuccess.steps[3].if = "${{ success() && steps.install.outcome == 'success' }}";
  assert.equal(checkJob('os', onlySuccess).problems.length, 1);
  assert.deepEqual(checkJob('empty', { steps: [{ id: 'install', run: 'pnpm install --frozen-lockfile' }] }).problems, ['empty: 설치 뒤 run 단계가 없다(빈 결과)']);
  assert.deepEqual(checkJob('none', { steps: [{ run: 'echo hi' }] }).problems, ['none: 의존성 설치 단계(pnpm install --frozen-lockfile)가 없다']);
});

test('CIFIXMQ ⑤ tools-check 잡의 설치 뒤 run 단계는 모두 앞 실패와 상관없이 돈다(!cancelled()와 설치 결과 조건)', () => {
  const wf = parse(readFileSync(WORKFLOW, 'utf8'));
  assert.deepEqual(Object.keys(wf?.jobs ?? {}).sort(), [...JOBS].sort(), 'tools-check.yml의 잡');
  const problems = [];
  const checked = {};
  for (const name of JOBS) {
    const r = checkJob(name, wf.jobs[name]);
    problems.push(...r.problems);
    checked[name] = r.checked;
  }
  // 빈 통과를 막는다: tools 잡은 검사 단계가 서른 개 넘게, slo-rules는 둘 이상 있다(2026-12-07 기준 tools 33·slo-rules 2)
  assert.ok(checked.tools >= 30 && checked['slo-rules'] >= 2, `본 단계 수 ${JSON.stringify(checked)}`);
  assert.deepEqual(problems, [], 'tools-check 단계가 앞 실패 뒤 건너뛰어 뒤 실패를 가린다(설치 단계에 id, 뒤 단계에 if: ${{ !cancelled() && steps.<id>.outcome == \'success\' }})');
});
