// 파이프라인 지표 시험(D-T56, 기능 F-01-11, OPS-140). 정본: docs/devops.md §13 '파이프라인 지표', ADR-0530.
// GitHub는 부르지 않는다. ①은 저장해 둔 실제 응답(fixtures/pipeline-github.json)을, 나머지는 손으로 만든 응답·기록을 쓴다.
// 기대값은 응답을 보고 손으로 센 수다.
// 실행(저장소 뿌리): node --test tools/ci/pipeline-metrics.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { tempDir } from './git-fixture.mjs';
import { computePipeline, fetchPipelineRecords, NO_SOURCE, percentile, readVulnReports, renderPipeline } from './pipeline-metrics.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SAVED = JSON.parse(readFileSync(new URL('./fixtures/pipeline-github.json', import.meta.url), 'utf8'));
const kst = (s) => Date.parse(`${s}+09:00`);
const iso = (s) => new Date(kst(s)).toISOString();
const NO_VULNS = { reason: '없음' };

const json = (body, { status = 200, headers = {} } = {}) => new Response(JSON.stringify(body), { status, headers });
const OPTIONS = { repo: 'peaket/peaket', apiUrl: 'https://api.github.com', environment: 'demo' };

// 2026-12-14(월) 주. 손으로 만든 기록이 쓴다
const WEEK = { start: kst('2026-12-14T00:00:00'), end: kst('2026-12-21T00:00:00') };
const NOW = kst('2026-12-21T09:00:00');
const EMPTY = { prChecks: { runs: [] }, branches: [], created: [], deleted: [], backmerges: [], promotions: [], vulns: NO_VULNS };

/** 경로 → 응답 함수. 없는 경로는 빈 목록이다 */
function fakeFetch(routes, seen = []) {
  return async (url) => {
    const path = url.pathname.replace('/repos/peaket/peaket', '');
    seen.push({ path, query: Object.fromEntries(url.searchParams) });
    if (routes[path]) return routes[path](url.searchParams);
    return json(path.endsWith('/runs') ? { total_count: 0, workflow_runs: [] } : []);
  };
}

test('D-T56 ① 저장한 실제 응답(2026-11-02 주)에서 손으로 센 값이 나온다', async () => {
  const week = { start: kst('2026-11-02T00:00:00'), end: kst('2026-11-09T00:00:00') };
  const now = Date.parse(SAVED.now);
  const replay = async (url) => {
    const saved = SAVED.responses[`${url.pathname.replace('/repos/peaket/peaket', '')}?${url.searchParams}`];
    assert.ok(saved, `저장하지 않은 요청: ${url}`);
    return json(saved.body, { headers: saved.link ? { link: saved.link } : {} });
  };
  const records = await fetchPipelineRecords({ ...OPTIONS, week, fetch: replay });
  const m = computePipeline({ ...records, vulns: NO_VULNS }, { week, now });
  // 역병합 PR 3·7·8. PR 8에는 PR을 열기 전에 생긴 병합 커밋이 둘 있지만 충돌을 푼 것이 아니다
  assert.deepEqual(m.backmerges, { merged: 3, resolvedConflicts: 0, open: 0, openConflicts: 0, unknown: 0 });
  // release/0.1.0(두 번)과 release/0.2.0을 지웠다. release/1.0.0은 2026-12-10T20:36:06Z에 다시 만들어 열려 있다
  assert.equal(m.releaseBranches.ended, 3);
  assert.equal(m.releaseBranches.unknownStart, 0);
  assert.equal(m.releaseBranches.open, 1);
  assert.equal(m.releaseBranches.oldestOpenDays, Math.round(((now - Date.parse('2026-12-10T20:36:06Z')) / 86_400_000) * 10) / 10);
  assert.deepEqual([m.workBranches.open, m.workBranches.overLimit, m.workBranches.unknownStart], [88, 88, 0]);
  assert.deepEqual(m.prChecks, { runs: 10, p50Minutes: 23.3, p90Minutes: 88 });
  assert.deepEqual([m.promotions.merged, m.promotions.medianHours, m.promotions.waiting], [0, null, 0]);
});

test('D-T56 ② PR 검사는 첫 시도의 시간을 보고 취소·진행 중 실행을 빼며, 백분위는 최근접 순위다', async () => {
  const run = (id, minutes, over = {}) => ({ id, run_attempt: 1, status: 'completed', conclusion: 'success', run_started_at: '2026-12-15T00:00:00Z', updated_at: new Date(Date.parse('2026-12-15T00:00:00Z') + minutes * 60_000).toISOString(), ...over });
  const seen = [];
  const fetch = fakeFetch({
    '/actions/workflows/ci.yml/runs': () => json({ total_count: 5, workflow_runs: [run(1, 10), run(2, 20, { conclusion: 'failure' }), run(3, 1, { conclusion: 'cancelled' }), run(4, 0, { status: 'in_progress', conclusion: null }), run(5, 2, { run_attempt: 2 })] }),
    '/actions/runs/5/attempts/1': () => json(run(5, 40, { conclusion: 'failure' })),
  }, seen);
  const records = await fetchPipelineRecords({ ...OPTIONS, week: WEEK, fetch });
  assert.deepEqual(computePipeline({ ...records, vulns: NO_VULNS }, { week: WEEK, now: NOW }).prChecks, { runs: 3, p50Minutes: 20, p90Minutes: 40 });
  // 주의 시작과 끝을 GitHub에 KST 경계대로 묻는다
  assert.equal(seen[0].query.created, '2026-12-13T15:00:00Z..2026-12-20T14:59:59Z');
  assert.equal(seen[0].query.event, 'pull_request');
  assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.9), 9);
  assert.equal(percentile([], 0.5), null);
});

test('D-T56 ③ 역병합은 PR을 연 뒤의 병합 커밋과 지금 mergeable=false만 충돌로 세고, 모르면 모른다고 적는다', async () => {
  const pr = (number, over) => ({ number, title: 'chore(release): 역병합', head: { ref: `merge/release-${number}-to-develop` }, created_at: '2026-12-15T00:00:00Z', merged_at: null, updated_at: '2026-12-16T00:00:00Z', ...over });
  const commit = (date, parents) => ({ parents: Array.from({ length: parents }, () => ({})), commit: { committer: { date } } });
  const merged_at = '2026-12-16T00:00:00Z';
  const fetch = fakeFetch({
    '/pulls': (q) => json(q.get('state') === 'open' ? [pr(1), pr(2), pr(3)] : [pr(4, { merged_at }), pr(5, { merged_at }), pr(6, { merged_at: '2026-12-01T00:00:00Z' }), pr(7)]),
    '/pulls/1': () => json({ mergeable: false }),
    '/pulls/2': () => json({ mergeable: true }),
    '/pulls/3': () => json({ mergeable: null }),
    '/pulls/4/commits': () => json([commit('2026-12-14T00:00:00Z', 2), commit('2026-12-15T05:00:00Z', 2)]),
    '/pulls/5/commits': () => json([commit('2026-12-14T00:00:00Z', 2), commit('2026-12-15T05:00:00Z', 1)]),
  });
  const records = await fetchPipelineRecords({ ...OPTIONS, week: WEEK, fetch });
  assert.deepEqual(computePipeline({ ...records, vulns: NO_VULNS }, { week: WEEK, now: NOW }).backmerges, { merged: 2, resolvedConflicts: 1, open: 3, openConflicts: 1, unknown: 1 });
});

test('D-T56 ④ 가지 나이는 마지막으로 만든 때부터 세고 정확히 3일은 넘은 것이 아니며, 기록이 없으면 따로 센다', () => {
  const m = computePipeline(
    {
      ...EMPTY,
      branches: ['develop', 'main', 'feature/exact', 'bugfix/over', 'feature/again', 'feature/lost', 'release/1.2.0'],
      created: [
        { ref: 'feature/exact', at: iso('2026-12-18T09:00:00') },
        { ref: 'bugfix/over', at: iso('2026-12-18T08:59:59') },
        { ref: 'feature/again', at: iso('2026-12-01T09:00:00') },
        { ref: 'feature/again', at: iso('2026-12-20T09:00:00') },
        { ref: 'release/1.2.0', at: iso('2026-12-19T09:00:00') },
        { ref: 'release/1.1.0', at: iso('2026-12-12T00:00:00') },
        { ref: 'release/1.0.0', at: iso('2026-12-01T00:00:00') },
      ],
      deleted: [
        { ref: 'release/1.1.0', at: iso('2026-12-14T00:00:00') },
        { ref: 'release/1.0.0', at: iso('2026-12-21T00:00:00') },
        { ref: 'release/0.9.0', at: iso('2026-12-15T00:00:00') },
        { ref: 'feature/x', at: iso('2026-12-15T00:00:00') },
      ],
    },
    { week: WEEK, now: NOW },
  );
  assert.deepEqual(m.workBranches, { open: 4, overLimit: 1, unknownStart: 1, oldestDays: 3 });
  // 1.1.0은 주 시작 바로 그때라 세고, 1.0.0은 주 끝 바로 그때라 다음 주다. 0.9.0은 만든 기록이 없다
  assert.deepEqual(m.releaseBranches, { ended: 2, medianDays: 2, longestDays: 2, unknownStart: 1, open: 1, oldestOpenDays: 2 });
});

test('D-T56 ⑤ 승격 대기는 그 환경의 승격 PR만 만든 때부터 병합까지 세고, 기다리는 것은 따로 적는다', async () => {
  const pr = (number, title, created_at, merged_at) => ({ number, title, head: { ref: 'promote/x' }, created_at, merged_at, updated_at: merged_at ?? created_at });
  const fetch = fakeFetch({
    '/pulls': (q) =>
      json(
        q.get('state') === 'open'
          ? [pr(1, 'chore(promote): demo v1.3.0', iso('2026-12-20T09:00:00'), null), pr(2, 'chore(promote): prod v1.3.0', iso('2026-12-01T09:00:00'), null)]
          : [
              pr(3, 'chore(promote): demo v1.2.0', iso('2026-12-15T09:00:00'), iso('2026-12-15T10:30:00')),
              pr(4, 'chore(promote): demo v1.1.0', iso('2026-12-13T21:00:00'), iso('2026-12-14T00:00:00')),
              pr(5, 'chore(promote): prod v1.1.0', iso('2026-12-14T09:00:00'), iso('2026-12-18T09:00:00')),
            ],
      ),
  });
  const records = await fetchPipelineRecords({ ...OPTIONS, week: WEEK, fetch });
  assert.deepEqual(computePipeline({ ...records, vulns: NO_VULNS }, { week: WEEK, now: NOW }).promotions, { merged: 2, medianHours: 1.5, longestHours: 3, waiting: 1, longestWaitingHours: 24 });
});

test('D-T56 ⑥ 기한 넘긴 취약점은 유효한 예외를 빼고 겹친 것은 한 번 세며, 못 읽은 작업 공간이 있으면 수를 내지 않는다', () => {
  const f = (name, over) => ({ package: `${name}@1.0.0`, advisory: 'GHSA-aaaa-bbbb-cccc', severity: 'high', overdue: true, exceptionState: 'none', deadlineUnknown: false, ...over });
  const dir = tempDir('pipeline-vuln-');
  const put = (w, findings) => {
    mkdirSync(join(dir, w), { recursive: true });
    writeFileSync(join(dir, w, 'vuln-report.json'), JSON.stringify({ findings }));
  };
  put('.', [f('a'), f('b', { exceptionState: 'valid' }), f('c', { exceptionState: 'expired', severity: 'critical' }), f('d', { overdue: false }), f('e', { overdue: false, deadlineUnknown: true })]);
  put('tools/x', [f('a'), f('g', { severity: 'moderate' })]);
  const metric = (vulns) => computePipeline({ ...EMPTY, vulns }, { week: WEEK, now: NOW }).overdueVulnerabilities;
  assert.deepEqual(metric(readVulnReports(dir, ['.', 'tools/x'])), { overdue: 3, critical: 1, high: 1, moderate: 1, excepted: 1, deadlineUnknown: 1 });
  assert.match(metric(readVulnReports(dir, ['.', 'tools/x', 'tools/missing'])).reason, /tools\/missing/);
  writeFileSync(join(dir, 'vuln-report.json'), '{"findings": [');
  assert.match(metric(readVulnReports(dir, ['.', 'tools/x'])).reason, /뿌리/);
  assert.ok(metric(readVulnReports(undefined, [])).reason);
});

test('D-T56 ⑦ 실행 기록 권한이 없으면 그 값만 자료 없음이고, 호출 한도·서버 오류는 던진다', async () => {
  const runs = '/actions/workflows/ci.yml/runs';
  const fetchWith = (res) => fetchPipelineRecords({ ...OPTIONS, week: WEEK, fetch: fakeFetch({ [runs]: res }) });
  const denied = await fetchWith(() => json({}, { status: 403, headers: { 'x-ratelimit-remaining': '900' } }));
  assert.match(denied.prChecks.reason, /권한/);
  await assert.rejects(fetchWith(() => json({}, { status: 403, headers: { 'x-ratelimit-remaining': '0' } })), /403/);
  await assert.rejects(fetchWith(() => json({}, { status: 502 })), /502/);
  await assert.rejects(fetchPipelineRecords({ ...OPTIONS, week: WEEK, fetch: fakeFetch({ '/branches': () => json({}, { status: 403 }) }) }), /403/);
});

test('D-T56 ⑧ 보고는 원천이 없는 셋과 값이 없는 칸을 자료 없음과 까닭으로 적는다', () => {
  const m = computePipeline(EMPTY, { week: WEEK, now: NOW });
  assert.deepEqual(Object.keys(NO_SOURCE), ['flakyTests', 'freezeDeferredPromotions', 'prodImageAge']);
  const text = renderPipeline(m);
  for (const reason of Object.values(NO_SOURCE)) assert.ok(text.includes(`자료 없음: ${reason}`), reason);
  assert.match(text, /PR 검사 시간 \| p50 자료 없음, p90 자료 없음 \(끝난 실행 0\)/);
  assert.doesNotMatch(text, /null|NaN|undefined|Infinity/);
});

test('D-T56 ⑨ 주간 워크플로는 취약점 판정 결과를 보고에 넘기고, 그 단계에 토큰을 주지 않으며 권한이 그대로다', () => {
  const job = parse(readFileSync(join(REPO_ROOT, '.github', 'workflows', 'dora-weekly.yml'), 'utf8')).jobs.weekly;
  assert.deepEqual(job.permissions, { contents: 'read', deployments: 'read', 'pull-requests': 'read' });
  const scan = job.steps.findIndex((s) => /vuln-deadline\.mjs/.test(s.run ?? ''));
  const report = job.steps.findIndex((s) => /dora\.mjs/.test(s.run ?? ''));
  assert.ok(scan >= 0 && scan < report, '판정이 보고보다 먼저다');
  assert.match(job.steps[scan].run, /audit-locks\.mjs/);
  assert.equal(job.steps[scan]['continue-on-error'], true);
  assert.equal(job.steps[scan].env?.GITHUB_TOKEN, undefined);
  assert.match(job.steps[report].run, /--vuln-dir "\$RUNNER_TEMP\/vuln"/);
});
