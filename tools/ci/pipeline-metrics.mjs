// 파이프라인 지표(docs/devops.md §13 '파이프라인 지표', ADR-0530, D-T56, 기능 F-01-11, OPS-140).
// dora.mjs가 불러 주간 보고에 붙인다. 명령줄은 dora.mjs에만 둔다.
// - GitHub REST는 읽기만 한다. 공개 저장소에서는 contents·pull-requests 읽기 권한만으로 모두 읽힌다(권한을 늘리지 않는다).
// - '그 주' 값은 [월요일 00:00 KST, 다음 월요일)에 끝난 일만 센다. '지금' 값은 보고를 만든 때(measuredAt)의 상태다.
// - 원천이 없거나 읽을 권한이 없는 값은 0으로 적지 않고 { reason }으로 남긴다. 그 밖의 GitHub 실패는 던진다(보고를 쓰지 않는다).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** 작업 가지 수명 경고 기준(일) [가정](docs/devops.md §2.2.1) */
export const WORK_BRANCH_MAX_DAYS = 3;
const WORK_BRANCH = /^(feature|bugfix)\//;
const RELEASE_BRANCH = /^release\//;
const BACKMERGE_BRANCH = /^merge\//;
/** GitHub가 PR 하나의 커밋을 주는 상한. 닿으면 끝의 커밋을 못 봤을 수 있다 */
const PR_COMMITS_MAX = 250;
/** GitHub가 실행 목록 검색 하나에 주는 상한 */
const RUNS_MAX = 1000;

/** 원천이 없는 지표와 까닭(docs/devops.md §13 표와 같은 뜻). 원천이 생기면 여기서 빼고 계산을 더한다 */
export const NO_SOURCE = Object.freeze({
  flakyTests: '불안정 시험 격리 목록이 아직 없다. 다시 돌린 실행 수는 시험 수가 아니어서 대신 쓰지 않는다',
  freezeDeferredPromotions: '동결 게이트가 막은 까닭이 검사 로그에만 남는다. 실패한 검사만 세면 다른 까닭과 섞인다',
  prodImageAge: '운영 배포가 아직 없다',
});

const round = (v, digits) => Math.round(v * 10 ** digits) / 10 ** digits;

/** 최근접 순위 백분위수: 값을 작은 것부터 세워 ⌈p × 개수⌉번째. 값이 없으면 null */
export function percentile(values, p) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)];
}

function at(iso, what) {
  const t = Date.parse(iso ?? '');
  if (!Number.isFinite(t)) throw new Error(`${what} 시각이 ISO 8601이 아니다: ${iso}`);
  return t;
}

/** 권한이 없어 읽지 못했다는 뜻의 응답(호출 한도 초과는 아니다) */
class NoAccessError extends Error {}

function client(o) {
  const base = o.apiUrl.replace(/\/+$/, '');
  const headers = { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'peaket-dora' };
  if (o.token) headers.authorization = `Bearer ${o.token}`;
  const doFetch = o.fetch ?? fetch;
  const get = async (path, query = {}) => {
    const url = new URL(`${base}/repos/${o.repo}${path}`);
    for (const [k, v] of Object.entries(query)) if (v !== undefined) url.searchParams.set(k, String(v));
    // 리다이렉트를 따라가면 토큰이 다른 호스트로 갈 수 있다
    const res = await doFetch(url, { method: 'GET', headers, redirect: 'manual', signal: AbortSignal.timeout(20_000) });
    if (res.status === 403 && res.headers.get('x-ratelimit-remaining') !== '0' && !res.headers.get('retry-after')) throw new NoAccessError(`GitHub ${path} → 403`);
    if (!res.ok) throw new Error(`GitHub ${path} → ${res.status}`);
    return { body: await res.json(), link: res.headers.get('link') ?? '' };
  };
  /** 쪽 번호 목록. pick은 응답에서 배열을 고르고, until이 참이면 그 쪽에서 멈춘다 */
  const list = async (path, query, { pick = (b) => b, until = () => false } = {}) => {
    const out = [];
    for (let page = 1; ; page++) {
      const items = pick((await get(path, { ...query, per_page: 100, page })).body);
      if (!Array.isArray(items)) throw new Error(`GitHub ${path} 응답이 목록이 아니다`);
      out.push(...items);
      if (items.length < 100 || until(items)) return out;
    }
  };
  /** 활동 기록은 쪽 번호가 아니라 커서로 넘긴다. Link의 주소로 가지 않고 after 값만 꺼내 쓴다 */
  const activity = async (type) => {
    const out = [];
    let after;
    for (;;) {
      const { body, link } = await get('/activity', { activity_type: type, time_period: 'year', per_page: 100, after });
      if (!Array.isArray(body)) throw new Error('GitHub 활동 기록 응답이 목록이 아니다');
      out.push(...body);
      const next = link.split(',').find((l) => /rel="next"/.test(l));
      const cursor = next ? new URL(/<([^>]+)>/.exec(next)?.[1] ?? '', base).searchParams.get('after') : null;
      if (!cursor || cursor === after) return out;
      after = cursor;
    }
  };
  return { get, list, activity };
}

/** PR 검사(ci.yml)의 첫 시도 실행 시간. 다시 돌린 실행은 실패한 잡만 돌아 짧으므로 첫 시도를 읽는다 */
async function readPrChecks(gh, week) {
  // created는 양 끝을 모두 넣는다. 주 끝은 들지 않으므로 1초 뺀다
  const created = `${new Date(week.start).toISOString().slice(0, 19)}Z..${new Date(week.end - 1000).toISOString().slice(0, 19)}Z`;
  let runs;
  try {
    runs = await gh.list('/actions/workflows/ci.yml/runs', { event: 'pull_request', created }, {
      pick: (b) => {
        if (b?.total_count > RUNS_MAX) throw new Error(`한 주의 PR 검사가 ${RUNS_MAX}개를 넘어 모두 읽을 수 없다`);
        return b?.workflow_runs;
      },
    });
    const out = [];
    for (const r of runs) {
      const first = r.run_attempt > 1 ? (await gh.get(`/actions/runs/${r.id}/attempts/1`)).body : r;
      if (first.status !== 'completed') continue;
      out.push({ conclusion: first.conclusion, startedAt: first.run_started_at, endedAt: first.updated_at });
    }
    return { runs: out };
  } catch (e) {
    if (e instanceof NoAccessError) return { reason: 'Actions 실행 기록을 읽을 권한이 없다' };
    throw e;
  }
}

const isBackmerge = (p) => BACKMERGE_BRANCH.test(p.head?.ref ?? '');

/** 역병합 PR 하나의 충돌 상태: 병합됐으면 손으로 푼 병합 커밋이 있는지, 열려 있으면 지금 충돌인지. 모르면 null */
async function readBackmerge(gh, p) {
  if (!p.merged_at) {
    const { mergeable } = (await gh.get(`/pulls/${p.number}`)).body;
    return { number: p.number, mergedAt: null, conflict: typeof mergeable === 'boolean' ? !mergeable : null };
  }
  const commits = await gh.list(`/pulls/${p.number}/commits`, {});
  const opened = at(p.created_at, `PR ${p.number} 만든`);
  // 릴리스 가지가 원래 갖고 있던 병합 커밋은 PR보다 먼저 생겼다. PR을 연 뒤의 병합 커밋만 충돌을 푼 것으로 본다
  const resolved = commits.some((c) => (c.parents ?? []).length > 1 && at(c.commit?.committer?.date, `PR ${p.number} 커밋`) > opened);
  return { number: p.number, mergedAt: p.merged_at, conflict: resolved ? true : commits.length >= PR_COMMITS_MAX ? null : false };
}

/** GitHub에서 파이프라인 기록을 읽는다. week는 { start, end }(밀리초) */
export async function fetchPipelineRecords(o) {
  const gh = client(o);
  const { week } = o;
  const inWeek = (iso) => Boolean(iso) && Date.parse(iso) >= week.start && Date.parse(iso) < week.end;

  const prChecks = await readPrChecks(gh, week);
  const branches = (await gh.list('/branches', {})).map((b) => b.name);
  const pick = (a) => ({ ref: String(a.ref ?? '').replace(/^refs\/heads\//, ''), at: a.timestamp });
  const created = (await gh.activity('branch_creation')).map(pick);
  const deleted = (await gh.activity('branch_deletion')).map(pick);

  const open = await gh.list('/pulls', { state: 'open' });
  // 병합하면 updated_at도 바뀐다. 주 시작보다 먼저 고친 PR이 나오면 그 뒤로는 이 주에 병합한 것이 없다
  const closed = await gh.list('/pulls', { state: 'closed', sort: 'updated', direction: 'desc' }, { until: (items) => Date.parse(items.at(-1).updated_at) < week.start });
  const pulls = [...open, ...closed.filter((p) => inWeek(p.merged_at))];

  const backmerges = [];
  for (const p of pulls.filter(isBackmerge)) backmerges.push(await readBackmerge(gh, p));
  const promotions = pulls
    .filter((p) => (p.title ?? '').startsWith(`chore(promote): ${o.environment} `))
    .map((p) => ({ number: p.number, createdAt: p.created_at, mergedAt: p.merged_at ?? null }));
  return { prChecks, branches, created, deleted, backmerges, promotions };
}

/**
 * 취약점 판정 보고서(vuln-deadline.mjs·audit-locks.mjs의 vuln-report.json)를 읽는다. 뿌리는 <dir>/vuln-report.json,
 * 따로 잠근 작업 공간은 <dir>/<폴더>/vuln-report.json이다. 하나라도 없으면 적게 센 값을 내지 않고 까닭을 돌려준다
 */
export function readVulnReports(dir, workspaces) {
  if (!dir) return { reason: '취약점 검사 결과를 받지 않았다' };
  const reports = [];
  const missing = [];
  for (const w of workspaces) {
    const file = join(dir, w, 'vuln-report.json');
    let report = null;
    if (existsSync(file)) {
      try {
        report = JSON.parse(readFileSync(file, 'utf8'));
      } catch {
        // 쓰다 만 파일은 읽지 못한 것으로 센다
      }
    }
    if (Array.isArray(report?.findings)) reports.push(report);
    else missing.push(w === '.' ? '뿌리' : w);
  }
  return missing.length > 0 ? { reason: `취약점 검사 결과를 읽지 못한 작업 공간이 있다: ${missing.join(', ')}` } : { reports };
}

function vulnMetrics(vulns) {
  if (vulns.reason) return { reason: vulns.reason };
  // 같은 패키지·취약점이 여러 작업 공간에 있으면 한 번 센다
  const findings = new Map();
  for (const r of vulns.reports) for (const f of r.findings) findings.set(`${f.package} ${f.advisory}`, f);
  const all = [...findings.values()];
  const late = all.filter((f) => f.overdue === true);
  const open = late.filter((f) => f.exceptionState !== 'valid');
  const count = (severity) => open.filter((f) => f.severity === severity).length;
  return {
    overdue: open.length,
    critical: count('critical'),
    high: count('high'),
    moderate: count('moderate'),
    excepted: late.length - open.length,
    deadlineUnknown: all.filter((f) => f.deadlineUnknown === true && f.exceptionState !== 'valid').length,
  };
}

/** 기록 → 지표. now는 '지금' 값을 재는 시각(밀리초) */
export function computePipeline(records, { week, now }) {
  const inWeek = (t) => t >= week.start && t < week.end;
  const createdOf = (ref, before) => {
    const times = records.created.filter((c) => c.ref === ref).map((c) => at(c.at, `${ref} 가지 만든`)).filter((t) => t <= before);
    return times.length === 0 ? null : Math.max(...times);
  };

  // 통과·실패로 끝난 실행만 본다. 새 커밋이 와서 취소된 실행은 결과를 준 시간이 아니다
  const minutes = (records.prChecks.runs ?? [])
    .filter((r) => r.conclusion === 'success' || r.conclusion === 'failure')
    .map((r) => (at(r.endedAt, 'PR 검사 끝') - at(r.startedAt, 'PR 검사 시작')) / 60_000);
  const minute = (p) => (minutes.length === 0 ? null : round(percentile(minutes, p), 1));
  const prChecks = records.prChecks.reason ? { reason: records.prChecks.reason } : { runs: minutes.length, p50Minutes: minute(0.5), p90Minutes: minute(0.9) };

  const ages = (refs) => refs.map((ref) => createdOf(ref, now)).map((t) => (t === null ? null : (now - t) / DAY));
  const oldest = (days) => {
    const known = days.filter((d) => d !== null);
    return known.length === 0 ? null : round(Math.max(...known), 1);
  };
  const ended = records.deleted
    .map((d) => ({ ref: d.ref, end: at(d.at, `${d.ref} 가지 지운`) }))
    .filter((d) => RELEASE_BRANCH.test(d.ref) && inWeek(d.end))
    .map((d) => ({ ...d, start: createdOf(d.ref, d.end) }));
  const lifetimes = ended.filter((d) => d.start !== null).map((d) => (d.end - d.start) / DAY);
  const openReleases = ages(records.branches.filter((b) => RELEASE_BRANCH.test(b)));

  const work = ages(records.branches.filter((b) => WORK_BRANCH.test(b)));
  const merged = records.backmerges.filter((b) => b.mergedAt !== null && inWeek(at(b.mergedAt, '역병합 병합')));
  const openBackmerges = records.backmerges.filter((b) => b.mergedAt === null);
  const waits = records.promotions.filter((p) => p.mergedAt !== null && inWeek(at(p.mergedAt, '승격 병합'))).map((p) => (at(p.mergedAt, '승격 병합') - at(p.createdAt, '승격 PR 만든')) / HOUR);
  const waiting = records.promotions.filter((p) => p.mergedAt === null).map((p) => (now - at(p.createdAt, '승격 PR 만든')) / HOUR);
  const hour = (v) => (v === null ? null : round(v, 2));

  return {
    measuredAt: new Date(now).toISOString(),
    prChecks,
    releaseBranches: {
      ended: ended.length,
      medianDays: lifetimes.length === 0 ? null : round(percentile(lifetimes, 0.5), 1),
      longestDays: lifetimes.length === 0 ? null : round(Math.max(...lifetimes), 1),
      unknownStart: ended.length - lifetimes.length,
      open: openReleases.length,
      oldestOpenDays: oldest(openReleases),
    },
    backmerges: {
      merged: merged.length,
      resolvedConflicts: merged.filter((b) => b.conflict === true).length,
      open: openBackmerges.length,
      openConflicts: openBackmerges.filter((b) => b.conflict === true).length,
      unknown: [...merged, ...openBackmerges].filter((b) => b.conflict === null).length,
    },
    workBranches: {
      open: work.length,
      overLimit: work.filter((d) => d !== null && d > WORK_BRANCH_MAX_DAYS).length,
      unknownStart: work.filter((d) => d === null).length,
      oldestDays: oldest(work),
    },
    promotions: {
      merged: waits.length,
      medianHours: hour(percentile(waits, 0.5)),
      longestHours: hour(waits.length === 0 ? null : Math.max(...waits)),
      waiting: waiting.length,
      longestWaitingHours: hour(waiting.length === 0 ? null : Math.max(...waiting)),
    },
    overdueVulnerabilities: vulnMetrics(records.vulns),
    ...Object.fromEntries(Object.entries(NO_SOURCE).map(([k, reason]) => [k, { reason }])),
  };
}

const NO_DATA = '자료 없음';
const show = (v, unit) => (v === null ? NO_DATA : `${v}${unit}`);
/** reason은 표 칸에 들어간다. 폴더 이름의 |가 칸을 나누지 않게 한다 */
const orReason = (m, text) => (m.reason ? `${NO_DATA}: ${m.reason.replaceAll('|', '\\|')}` : text(m));

/** 주간 보고에 붙일 Markdown. 모르는 수는 있을 때만 따로 적는다 */
export function renderPipeline(m) {
  const extra = (n, text) => (n > 0 ? `, ${text} ${n}` : '');
  const rows = [
    ['PR 검사 시간', orReason(m.prChecks, (x) => `p50 ${show(x.p50Minutes, '분')}, p90 ${show(x.p90Minutes, '분')} (끝난 실행 ${x.runs})`)],
    [
      '릴리스 가지 수명',
      `이 주에 지운 가지 ${m.releaseBranches.ended}, 중앙값 ${show(m.releaseBranches.medianDays, '일')}, 최대 ${show(m.releaseBranches.longestDays, '일')}${extra(m.releaseBranches.unknownStart, '만든 때를 모르는 가지')}. ` +
        `지금 열린 가지 ${m.releaseBranches.open}, 가장 오래된 것 ${show(m.releaseBranches.oldestOpenDays, '일')}`,
    ],
    [
      '역병합 충돌',
      `이 주에 병합한 역병합 ${m.backmerges.merged} 가운데 충돌을 푼 것 ${m.backmerges.resolvedConflicts}. 지금 열린 역병합 ${m.backmerges.open} 가운데 충돌 ${m.backmerges.openConflicts}${extra(m.backmerges.unknown, '충돌 여부를 모르는 것')}`,
    ],
    [
      `${WORK_BRANCH_MAX_DAYS}일 넘은 작업 가지`,
      `지금 ${m.workBranches.overLimit} (열린 작업 가지 ${m.workBranches.open}, 가장 오래된 것 ${show(m.workBranches.oldestDays, '일')}${extra(m.workBranches.unknownStart, '만든 때를 모르는 가지')})`,
    ],
    [
      '승격 대기 시간',
      `이 주에 병합한 승격 ${m.promotions.merged}, 중앙값 ${show(m.promotions.medianHours, '시간')}, 최대 ${show(m.promotions.longestHours, '시간')}. 지금 기다리는 승격 ${m.promotions.waiting}, 가장 긴 것 ${show(m.promotions.longestWaitingHours, '시간')}`,
    ],
    [
      '기한 넘긴 취약점',
      orReason(m.overdueVulnerabilities, (x) => `지금 ${x.overdue} (치명 ${x.critical}, 높음 ${x.high}, 중간 ${x.moderate}). 유효한 예외가 있는 것 ${x.excepted}${extra(x.deadlineUnknown, '기한을 모르는 것')}`),
    ],
    ['불안정 시험', orReason(m.flakyTests, () => NO_DATA)],
    ['동결로 미뤄진 승격', orReason(m.freezeDeferredPromotions, () => NO_DATA)],
    ['운영 이미지 나이', orReason(m.prodImageAge, () => NO_DATA)],
  ];
  return [
    '## 파이프라인 지표',
    '',
    `'지금' 값을 잰 시각: ${m.measuredAt}. 뜻과 세는 법은 docs/devops.md §13에 있다.`,
    '',
    '| 지표 | 값 |',
    '| --- | --- |',
    ...rows.map(([k, v]) => `| ${k} | ${v} |`),
    '',
  ].join('\n');
}
