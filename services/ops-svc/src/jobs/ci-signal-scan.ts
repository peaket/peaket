// CI 가지 신호 수집기(F-01-11-pipeline, OPS-140). 소유자 결정 B-1(2026-12-11): 파이프라인 신호는 Pushgateway로 받고,
// GitHub는 원천이 아니라 읽는 곳이며 GitHub 장애는 마지막 밀기 시각의 stale 규칙으로 본다.
// 실행: node --import @peaket/platform/telemetry/register dist/jobs/ci-signal-scan.js
// 5분마다 GitHub Actions 실행 기록을 읽어 가지별 지표를 Pushgateway에 민다. 토큰·URL·IP는 지표 라벨과 로그에 남기지 않는다.
// 끝 코드: 0 성공, 1 GitHub·Pushgateway 실패, 2 설정 오류(다른 일회 진입점과 같은 뜻, deploy/jobs/README.md).
import { pathToFileURL } from 'node:url';
import { createExternalHttpClient, type ExternalHttpClient } from '@peaket/platform';

const GITHUB_BASE = 'https://api.github.com';
const GITHUB_TIMEOUT_MS = 15_000;
const PUSH_TIMEOUT_MS = 10_000;
const PER_PAGE = 20;
const FAILED = new Set(['failure', 'cancelled', 'timed_out', 'action_required', 'startup_failure', 'stale']);
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const BRANCH = /^[A-Za-z0-9._/-]+$/;

type Env = Readonly<Record<string, string | undefined>>;
type Log = (o: Record<string, unknown>, msg: string) => void;

const log: Log = (o, msg) => console.log(JSON.stringify({ level: 'info', service: 'ops-svc', job: 'ci-signal-scan', ...o, msg }));

/** 설정 오류는 끝 코드 2다. GitHub·Pushgateway 실패와 구분한다 */
export class ConfigError extends Error {}

export interface CiSignalConfig {
  readonly pushgateway: string;
  readonly token: string;
  readonly repos: readonly string[];
  readonly branches: readonly string[];
  readonly releasePrefixes: readonly string[];
}

export interface Run {
  readonly status: string;
  readonly conclusion: string | null;
  readonly updated_at: string;
  readonly run_started_at?: string | null;
}

export interface BranchSignal {
  readonly branch: string;
  readonly failingSeconds: number;
  readonly lastSuccessAt: number;
  readonly lastDurationSeconds: number | null;
  readonly conclusion: string | null;
}

export interface ScanOptions {
  readonly env?: Env;
  readonly fetch?: typeof fetch;
  readonly now?: () => number;
  /** 시험에서 GitHub·Pushgateway 클라이언트를 바꿔 끼운다 */
  readonly github?: ExternalHttpClient;
  readonly pushgateway?: ExternalHttpClient;
}

const has = (v: string | undefined): v is string => typeof v === 'string' && v.trim() !== '';
const list = (v: string | undefined): string[] => (has(v) ? v.split(',').map((x) => x.trim()).filter(Boolean) : []);

/** Pushgateway 주소는 호스트·포트까지만 받는다(경로·쿼리·인증 정보 금지, security-log-scan과 같은 규칙) */
function parsePushgateway(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ConfigError('PEAKET_PUSHGATEWAY_URL이 URL이 아니다');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new ConfigError('PEAKET_PUSHGATEWAY_URL은 http(s)여야 한다');
  if ((url.pathname !== '' && url.pathname !== '/') || url.search || url.hash || url.username || url.password) {
    throw new ConfigError('PEAKET_PUSHGATEWAY_URL에 경로·쿼리·인증 정보를 넣을 수 없다');
  }
  return value.replace(/\/+$/, '');
}

export function parseConfig(env: Env): CiSignalConfig {
  if (!has(env.PEAKET_PUSHGATEWAY_URL)) throw new ConfigError('PEAKET_PUSHGATEWAY_URL이 없다');
  const token = env.PEAKET_CI_SIGNAL_TOKEN;
  if (!has(token) || /\s/.test(token)) throw new ConfigError('PEAKET_CI_SIGNAL_TOKEN이 없거나 공백이 있다');
  const repos = list(env.PEAKET_GITHUB_REPOS ?? 'peaket/peaket');
  if (repos.length === 0 || repos.some((r) => !REPO.test(r))) throw new ConfigError('PEAKET_GITHUB_REPOS는 owner/repo 꼴이어야 한다');
  const branches = list(env.PEAKET_CI_BRANCHES ?? 'develop,main');
  if (branches.length === 0 || branches.some((b) => !BRANCH.test(b) || b.includes('..') || b.startsWith('/'))) {
    throw new ConfigError('PEAKET_CI_BRANCHES 값이 가지 이름 꼴이 아니다');
  }
  const releasePrefixes = list(env.PEAKET_CI_RELEASE_PREFIXES ?? 'release/');
  if (releasePrefixes.some((p) => !BRANCH.test(p) || p.includes('..') || p.startsWith('/'))) {
    throw new ConfigError('PEAKET_CI_RELEASE_PREFIXES 값이 가지 접두사 꼴이 아니다');
  }
  return { pushgateway: parsePushgateway(env.PEAKET_PUSHGATEWAY_URL), token: token.trim(), repos, branches, releasePrefixes };
}

const apiHeaders = (token: string): Record<string, string> => ({
  accept: 'application/vnd.github+json',
  'x-github-api-version': '2022-11-28',
  authorization: `Bearer ${token}`,
});

const text = (v: unknown): string | null => (typeof v === 'string' ? v : null);

function asRuns(body: unknown): Run[] {
  const raw = typeof body === 'object' && body !== null ? (body as { workflow_runs?: unknown }).workflow_runs : undefined;
  if (!Array.isArray(raw)) throw new Error('GitHub 실행 목록 응답이 이상하다');
  return raw.flatMap((r) => {
    if (typeof r !== 'object' || r === null) return [];
    const o = r as Record<string, unknown>;
    const status = text(o.status);
    const conclusion = text(o.conclusion);
    const updated = text(o.updated_at);
    if (status === null || conclusion === null || updated === null) return [];
    return [{ status, conclusion, updated_at: updated, run_started_at: text(o.run_started_at) }];
  });
}

/** 최근 완료 실행을 최신순으로 정렬한다 */
function completed(runs: readonly Run[]): Run[] {
  return runs
    .filter((r) => r.status === 'completed' && Number.isFinite(Date.parse(r.updated_at)))
    .sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at));
}

/** 가지 하나의 신호: 최근 완료 실행이 실패면 마지막 성공 뒤 첫 실패부터 지금까지를 센다 */
export function signalOf(branch: string, runs: readonly Run[], nowMs: number): BranchSignal {
  const list = completed(runs);
  if (list.length === 0) return { branch, failingSeconds: 0, lastSuccessAt: 0, lastDurationSeconds: null, conclusion: null };
  const latest = list[0]!;
  const lastSuccess = list.find((r) => r.conclusion === 'success');
  const lastSuccessAt = lastSuccess === undefined ? 0 : Math.floor(Date.parse(lastSuccess.updated_at) / 1000);
  const started = latest.run_started_at === null || latest.run_started_at === undefined ? null : Date.parse(latest.run_started_at);
  const upd = Date.parse(latest.updated_at);
  const lastDurationSeconds = started === null || !Number.isFinite(started) ? null : Math.max(0, Math.round((upd - started) / 1000));
  let failingSeconds = 0;
  if (latest.conclusion !== 'success') {
    const streak: Run[] = [];
    for (const r of list) {
      if (r.conclusion === 'success' || !FAILED.has(r.conclusion ?? '')) break;
      streak.push(r);
    }
    if (streak.length > 0) {
      const oldest = streak[streak.length - 1]!;
      failingSeconds = Math.max(0, Math.round((nowMs - Date.parse(oldest.updated_at)) / 1000));
    }
  }
  return { branch, failingSeconds, lastSuccessAt, lastDurationSeconds, conclusion: latest.conclusion };
}

const escapeLabel = (v: string): string => v.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');

/** Pushgateway에 넣을 OpenMetrics 본문. 토큰·URL은 들어가지 않는다 */
export function renderMetrics(repo: string, signals: readonly BranchSignal[], nowSec: number): string {
  const label = (branch: string): string => `repo="${escapeLabel(repo)}",branch="${escapeLabel(branch)}"`;
  const lines = ['# TYPE ci_branch_failing_seconds gauge'];
  for (const s of signals) lines.push(`ci_branch_failing_seconds{${label(s.branch)}} ${s.failingSeconds}`);
  lines.push('# TYPE ci_branch_last_success_timestamp_seconds gauge');
  for (const s of signals) lines.push(`ci_branch_last_success_timestamp_seconds{${label(s.branch)}} ${s.lastSuccessAt}`);
  const durations = signals.filter((s) => s.lastDurationSeconds !== null && s.conclusion !== null);
  lines.push('# TYPE ci_branch_last_run_duration_seconds gauge');
  for (const s of durations) {
    lines.push(`ci_branch_last_run_duration_seconds{${label(s.branch)},conclusion="${escapeLabel(s.conclusion ?? '')}"} ${s.lastDurationSeconds}`);
  }
  lines.push('# TYPE ci_signal_last_success_timestamp_seconds gauge');
  lines.push(`ci_signal_last_success_timestamp_seconds{repo="${escapeLabel(repo)}"} ${nowSec}`);
  return `${lines.join('\n')}\n`;
}

async function releaseBranches(client: ExternalHttpClient, owner: string, repo: string, prefixes: readonly string[], token: string): Promise<string[]> {
  const res = await client.request({
    method: 'GET',
    path: '/repos/{owner}/{repo}/branches',
    params: { owner, repo },
    query: { per_page: 100 },
    headers: apiHeaders(token),
  });
  if (!res.ok) throw new Error(`GitHub 가지 목록 ${res.status}`);
  const body = (await res.json()) as unknown;
  if (!Array.isArray(body)) throw new Error('GitHub 가지 목록 응답이 이상하다');
  return body.flatMap((b) => {
    const name = typeof b === 'object' && b !== null ? text((b as { name?: unknown }).name) : null;
    return name !== null && prefixes.some((p) => name.startsWith(p)) ? [name] : [];
  });
}

async function branchSignal(client: ExternalHttpClient, owner: string, repo: string, branch: string, token: string, nowMs: number): Promise<BranchSignal> {
  const res = await client.request({
    method: 'GET',
    path: '/repos/{owner}/{repo}/actions/runs',
    params: { owner, repo },
    query: { branch, per_page: PER_PAGE, exclude_pull_requests: true },
    headers: apiHeaders(token),
  });
  if (!res.ok) throw new Error(`GitHub 실행 목록 ${res.status}`);
  return signalOf(branch, asRuns(await res.json()), nowMs);
}

async function pushMetrics(client: ExternalHttpClient, repo: string, body: string): Promise<void> {
  const res = await client.request({
    method: 'PUT',
    path: '/metrics/job/ci-signal/repo/{repo}',
    params: { repo },
    headers: { 'content-type': 'text/plain; version=0.0.4; charset=utf-8' },
    body,
  });
  if (!res.ok) throw new Error(`Pushgateway ${res.status}`);
}

/** 설정을 읽어 저장소마다 가지 신호를 모아 민다. 실패는 그대로 올리고 main이 끝 코드로 옮긴다 */
export async function scan(options: ScanOptions = {}): Promise<void> {
  const env = options.env ?? process.env;
  const config = parseConfig(env);
  const nowMs = (options.now ?? Date.now)();
  const nowSec = Math.floor(nowMs / 1000);
  const doFetch = options.fetch ?? fetch;
  const github = options.github ?? createExternalHttpClient({ provider: 'github', baseUrl: GITHUB_BASE, timeoutCapMs: GITHUB_TIMEOUT_MS, fetch: doFetch });
  const push = options.pushgateway ?? createExternalHttpClient({ provider: 'pushgateway', baseUrl: config.pushgateway, timeoutCapMs: PUSH_TIMEOUT_MS, fetch: doFetch });
  for (const repo of config.repos) {
    const [, name = ''] = repo.split('/');
    const owner = repo.slice(0, repo.length - name.length - 1);
    const extra = config.releasePrefixes.length === 0 ? [] : await releaseBranches(github, owner, name, config.releasePrefixes, config.token);
    const branches = [...new Set([...config.branches, ...extra])];
    const signals: BranchSignal[] = [];
    for (const branch of branches) signals.push(await branchSignal(github, owner, name, branch, config.token, nowMs));
    await pushMetrics(push, repo, renderMetrics(repo, signals, nowSec));
    log({ repo, branches: branches.length, failing: signals.filter((s) => s.failingSeconds > 0).length }, 'CI 가지 신호를 밀었다');
  }
}

export const exitCodeOf = (error: unknown): 2 | 1 => (error instanceof ConfigError ? 2 : 1);

async function main(): Promise<number> {
  try {
    await scan();
    return 0;
  } catch (error) {
    const code = exitCodeOf(error);
    log(
      { err: code === 2 ? (error instanceof Error ? error.message : '설정 오류') : error instanceof Error ? error.name : 'unknown' },
      code === 2 ? 'CI 가지 신호 설정이 틀렸다' : 'CI 가지 신호 밀기가 실패했다',
    );
    return code;
  }
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) {
  main().then(
    (code) => process.exit(code),
    () => process.exit(2),
  );
}
