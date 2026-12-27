// 월간 경보 위생 보고 작업(F-01-11-close 계획 §3.2, docs/observability.md §5 '경보 위생 보고', docs/features/control-tower.md §8).
// 플랫폼 네임스페이스 CronJob alert-hygiene-report(deploy/jobs/alert-hygiene-report.yaml)가 한 달에 한 번 부른다.
// 1) 지난달(KST)을 정해 ops-svc 읽기 전용 경로 GET /internal/v1/ops-alerts/hygiene를 전용 Bearer로 읽는다(없으면 503)
// 2) GitHub 앱 설치 토큰으로 peaket-alert 라벨 이슈를 state=all로 읽어 지문 줄('peaket-alert-fingerprint: …')과
//    created_at이 발생 뒤 24시간 안인 이슈가 있는 경보를 '조치 없이 닫힌' 목록에서 뺀다(반열린 [starts_at, starts_at+24h))
// 3) alert-hygiene 라벨(없으면 만든다)의 '[경보 위생] YYYY-MM' 이슈가 있으면 본문을 PATCH, 없으면 POST
// GitHub 호출은 createExternalHttpClient(ASVS 15.3.2)를 쓴다. 실패(설정 빠짐·ops 503·GitHub 5xx/4xx)는 끝 코드 1,
// 설정이 아예 없으면 2다(CronJob의 다른 일회 진입점과 같은 뜻). 본문 제목은 다시 maskPiiText하고 계정·이메일·전화번호를 싣지 않는다.
// 실행: node --import @peaket/platform/telemetry/register dist/jobs/alert-hygiene-report.js
import { createPrivateKey, sign, type KeyObject } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createExternalHttpClient, maskPiiText, systemClock, type ExternalHttpClient } from '@peaket/platform';
import {
  ALERT_HYGIENE_UNACTIONED_WINDOW_MS,
  previousKstMonth,
  type AlertHygieneReport,
  type AlertHygieneUnactioned,
} from '../modules/alerts/index.js';

const ACCEPT = 'application/vnd.github+json';
const API_VERSION = '2022-11-28';
const OPS_TIMEOUT_MS = 10_000;
const GITHUB_TIMEOUT_MS = 15_000;
const PER_PAGE = 100;
/** 운영 이슈 저장소의 위생 라벨. 이슈가 없으면 만든다 */
export const HYGIENE_LABEL = 'alert-hygiene';
/** 경보 티켓 중계(services/alert-issue-relay)가 쓰는 라벨과 같은 이름 */
export const ALERT_LABEL = 'peaket-alert';
/** 본문에 늘 넣는 대시보드(관측 파이프라인) */
const DASHBOARD = '/d/peaket-observability-pipeline';

type Env = Readonly<Record<string, string | undefined>>;
type Log = (o: Record<string, unknown>, msg?: string) => void;

export interface AlertHygieneReportOptions {
  /** 환경 값(기본 process.env) */
  env?: Env;
  /** 외부 호출 fetch(시험이 가짜를 넣는다) */
  fetch?: typeof fetch;
  /** 실행 시각(ms). 기본 Date.now. 지난달(KST)을 고른다 */
  now?: () => number;
  /** GitHub 앱 설치 토큰(시험). 주면 JWT·토큰 교환을 건너뛴다 */
  githubToken?: string;
  log?: Log;
}

interface GitHubIssue {
  number?: unknown;
  title?: unknown;
  body?: unknown;
  created_at?: unknown;
}

const has = (v: string | undefined): v is string => typeof v === 'string' && v.trim() !== '';
const text = (v: string | undefined): string | undefined => (has(v) ? v.trim() : undefined);

/** 본문의 지문 줄(peaket-alert-fingerprint: <지문>) */
export function fingerprintOf(body: unknown): string | undefined {
  if (typeof body !== 'string') return undefined;
  return /peaket-alert-fingerprint:\s*([^\s]+)/.exec(body)?.[1];
}

const issueTitle = (month: string): string => `[경보 위생] ${month}`;

const round1 = (n: number | null): string => (n === null ? '없음(온세일 0개)' : n.toFixed(1));

const unactionedLine = (u: AlertHygieneUnactioned): string => {
  const title = maskPiiText(u.title);
  const event = u.eventId === undefined ? '' : ` · 회차 ${u.eventId}`;
  return `- \`${u.alertId}\` ${u.severity} ${u.kind} · ${u.startsAt}${event} · ${title}`;
};

/** 보고 본문(네 항목 + 대시보드 링크). 제목은 다시 가린다 */
export function renderHygieneBody(report: AlertHygieneReport, unactioned: readonly AlertHygieneUnactioned[]): string {
  const kinds = Object.entries(report.kind);
  const lines = [
    `## 경보 위생 보고 ${report.month}(KST)`,
    '',
    `- 기간: ${report.from} ~ ${report.to}(반열린 구간, KST ${report.month})`,
    `- 경보 수: 전체 ${report.total}건(SEV1 ${report.severity.SEV1}·SEV2 ${report.severity.SEV2}·SEV3 ${report.severity.SEV3})`,
    `- 종류: ${kinds.length === 0 ? '없음' : kinds.map(([k, n]) => `${k} ${n}`).join(' · ')}`,
    `- 온세일당 경보 수: ${round1(report.alertsPerOnsale)}(온세일 ${report.onsales}개)`,
    `- 주당 호출(SEV1) 수: ${report.sev1PerWeek.toFixed(1)}`,
    '',
    `### 조치 없이 닫힌 경보 ${unactioned.length}건`,
    '발생 뒤 24시간 안에 같은 회차의 운영 명령·보안 사고 인지·같은 지문의 peaket-alert 이슈 가운데 하나도 없이 RESOLVED가 된 경보입니다(발생 시각·읽어 온 차례).',
    '',
    ...(unactioned.length === 0 ? ['없음'] : unactioned.map(unactionedLine)),
    '',
    `대시보드: ${DASHBOARD}`,
    '',
  ];
  return lines.join('\n');
}

function jwts(appId: string, key: KeyObject, nowMs: number): string {
  const now = Math.floor(nowMs / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ iat: now - 60, exp: now + 9 * 60, iss: appId })).toString('base64url');
  const data = `${header}.${payload}`;
  return `${data}.${sign('RSA-SHA256', Buffer.from(data), key).toString('base64url')}`;
}

/** GitHub REST 호출(설치 토큰). 401이면 토큰을 버리고 한 번 다시 받는다 */
class GitHub {
  #token: string | undefined;
  readonly #appId: string | undefined;
  readonly #installationId: string | undefined;
  readonly #key: KeyObject | undefined;
  readonly #client: ExternalHttpClient;
  readonly #now: () => number;

  constructor(o: { appId?: string; installationId?: string; privateKey?: string; token?: string; client: ExternalHttpClient; now: () => number }) {
    this.#appId = o.appId;
    this.#installationId = o.installationId;
    this.#key = o.privateKey === undefined ? undefined : createPrivateKey(o.privateKey);
    this.#token = o.token;
    this.#client = o.client;
    this.#now = o.now;
  }

  async request(method: 'GET' | 'POST' | 'PATCH', path: string, o: { params?: Record<string, string>; query?: Record<string, string | number>; body?: unknown; retried?: boolean } = {}): Promise<Response> {
    const token = await this.#installationToken();
    const headers: Record<string, string> = { accept: ACCEPT, 'x-github-api-version': API_VERSION, authorization: `Bearer ${token}` };
    if (o.body !== undefined) headers['content-type'] = 'application/json';
    const res = await this.#client.request({
      method,
      path,
      ...(o.params ? { params: o.params } : {}),
      ...(o.query ? { query: o.query } : {}),
      headers,
      ...(o.body === undefined ? {} : { body: JSON.stringify(o.body) }),
    });
    if (res.status === 401 && o.retried !== true) {
      this.#token = undefined;
      return this.request(method, path, { ...o, retried: true });
    }
    return res;
  }

  async #installationToken(): Promise<string> {
    if (this.#token !== undefined) return this.#token;
    if (this.#appId === undefined || this.#installationId === undefined || this.#key === undefined) throw new Error('GitHub 앱 설정이 없다');
    const res = await this.#client.request({
      method: 'POST',
      path: '/app/installations/{installationId}/access_tokens',
      params: { installationId: this.#installationId },
      headers: { accept: ACCEPT, 'x-github-api-version': API_VERSION, authorization: `Bearer ${jwts(this.#appId, this.#key, this.#now())}` },
    });
    if (!res.ok) throw new Error(`GitHub 설치 토큰 → ${res.status}`);
    const parsed = (await res.json()) as { token?: unknown };
    if (typeof parsed.token !== 'string') throw new Error('GitHub 설치 토큰 응답이 이상하다');
    this.#token = parsed.token;
    return parsed.token;
  }
}

const isIssue = (v: unknown): v is GitHubIssue => typeof v === 'object' && v !== null;

/** 그달 '조치 없이 닫힌' 경보 가운데 GitHub 이슈가 발생 뒤 24시간 안에 열린 것을 뺀 목록 */
function dropActionedByIssues(unactioned: readonly AlertHygieneUnactioned[], issues: readonly GitHubIssue[]): AlertHygieneUnactioned[] {
  const opened = new Map<string, number[]>();
  for (const i of issues) {
    const fp = fingerprintOf(i.body);
    if (fp === undefined || typeof i.created_at !== 'string') continue;
    const at = Date.parse(i.created_at);
    if (!Number.isFinite(at)) continue;
    const list = opened.get(fp) ?? [];
    list.push(at);
    opened.set(fp, list);
  }
  return unactioned.filter((u) => {
    const starts = Date.parse(u.startsAt);
    const times = opened.get(u.alertId);
    if (!Number.isFinite(starts) || times === undefined) return true;
    return !times.some((at) => at >= starts && at < starts + ALERT_HYGIENE_UNACTIONED_WINDOW_MS);
  });
}

interface ReportConfig {
  readonly opsBase: URL;
  readonly opsToken: string;
  readonly apiUrl: string;
  /** 운영 이슈 저장소(<소유자>/<저장소>) */
  readonly repo: { readonly owner: string; readonly name: string };
}

const failureText = (err: unknown): string => (err instanceof Error ? err.message : 'unknown');

/** 환경 값을 읽는다. 빠졌거나 틀리면 까닭을 적고 undefined(끝 코드 2) */
function configFromEnv(env: Env, log: Log): ReportConfig | undefined {
  const opsUrl = text(env.PEAKET_OPS_ALERT_HYGIENE_URL);
  const opsToken = text(env.PEAKET_ALERT_HYGIENE_TOKEN);
  const repo = text(env.PEAKET_GITHUB_REPOSITORY);
  const apiUrl = text(env.PEAKET_GITHUB_API_URL);
  if (opsUrl === undefined || opsToken === undefined || repo === undefined || apiUrl === undefined) {
    log({ missing: ['PEAKET_OPS_ALERT_HYGIENE_URL', 'PEAKET_ALERT_HYGIENE_TOKEN', 'PEAKET_GITHUB_REPOSITORY', 'PEAKET_GITHUB_API_URL'].filter((n) => !has(env[n])) }, '경보 위생 보고 설정이 빠졌다');
    return undefined;
  }
  const slash = repo.indexOf('/');
  const owner = slash > 0 ? repo.slice(0, slash) : '';
  const name = slash > 0 ? repo.slice(slash + 1) : '';
  if (owner === '' || name === '') {
    log({}, 'PEAKET_GITHUB_REPOSITORY는 <소유자>/<저장소>여야 한다');
    return undefined;
  }
  try {
    return { opsBase: new URL(opsUrl), opsToken, apiUrl, repo: { owner, name } };
  } catch {
    log({}, 'PEAKET_OPS_ALERT_HYGIENE_URL이 URL이 아니다');
    return undefined;
  }
}

/** ops-svc 읽기 전용 경로에서 그달 집계를 읽는다. 503·5xx·4xx·이상한 모양이면 까닭을 적고 undefined(끝 코드 1) */
async function readOpsReport(config: ReportConfig, month: string, fetchImpl: typeof fetch | undefined, log: Log): Promise<AlertHygieneReport | undefined> {
  const opsClient = createExternalHttpClient({ provider: 'ops-svc', baseUrl: config.opsBase.origin, timeoutCapMs: OPS_TIMEOUT_MS, ...(fetchImpl ? { fetch: fetchImpl } : {}), clock: systemClock });
  let report: AlertHygieneReport;
  try {
    const res = await opsClient.request({
      method: 'GET',
      path: config.opsBase.pathname,
      query: { month },
      headers: { authorization: `Bearer ${config.opsToken}` },
    });
    if (!res.ok) {
      log({ month, status: res.status }, '경보 위생 집계를 읽지 못했다(GitHub은 부르지 않는다)');
      return undefined;
    }
    report = (await res.json()) as AlertHygieneReport;
  } catch (err) {
    log({ month, err: err instanceof Error ? err.name : 'unknown' }, '경보 위생 집계 호출이 실패했다');
    return undefined;
  }
  if (typeof report?.month !== 'string' || !Array.isArray(report.unactioned)) {
    log({ month }, '경보 위생 집계 응답 모양이 이상하다');
    return undefined;
  }
  return report;
}

/** GitHub 앱(또는 시험 토큰) 클라이언트. 개인 키를 읽지 못하면 까닭을 적고 undefined(끝 코드 2) */
function githubOf(o: AlertHygieneReportOptions, env: Env, apiUrl: string, now: () => number, log: Log): GitHub | undefined {
  try {
    const privateKey = text(env.PEAKET_GITHUB_APP_PRIVATE_KEY);
    const client = createExternalHttpClient({ provider: 'github', baseUrl: apiUrl, timeoutCapMs: GITHUB_TIMEOUT_MS, ...(o.fetch ? { fetch: o.fetch } : {}), clock: systemClock });
    return new GitHub({
      client,
      now,
      ...(o.githubToken !== undefined ? { token: o.githubToken } : { appId: text(env.PEAKET_GITHUB_APP_ID), installationId: text(env.PEAKET_GITHUB_INSTALLATION_ID), ...(privateKey ? { privateKey } : {}) }),
    });
  } catch (err) {
    log({ err: failureText(err) }, 'GitHub 앱 개인 키를 읽지 못했다');
    return undefined;
  }
}

/** peaket-alert 라벨 이슈를 모든 쪽에서 읽는다. 실패하면 까닭을 적고 undefined(끝 코드 1) */
async function readAlertIssues(github: GitHub, repo: ReportConfig['repo'], log: Log): Promise<GitHubIssue[] | undefined> {
  const issues: GitHubIssue[] = [];
  try {
    for (let page = 1; ; page++) {
      const res = await github.request('GET', '/repos/{owner}/{name}/issues', { params: { ...repo }, query: { state: 'all', labels: ALERT_LABEL, per_page: PER_PAGE, page } });
      if (!res.ok) {
        log({ status: res.status }, 'peaket-alert 이슈 목록을 읽지 못했다');
        return undefined;
      }
      const list = (await res.json()) as unknown;
      if (!Array.isArray(list)) {
        log({}, 'peaket-alert 이슈 목록 응답이 배열이 아니다');
        return undefined;
      }
      issues.push(...list.filter(isIssue));
      if (list.length < PER_PAGE) return issues;
    }
  } catch (err) {
    log({ err: failureText(err) }, 'GitHub 이슈 목록 호출이 실패했다');
    return undefined;
  }
}

/** 위생 라벨이 없으면(404) 만든다. 실패하면 까닭을 적고 false */
async function ensureHygieneLabel(github: GitHub, repo: ReportConfig['repo'], log: Log): Promise<boolean> {
  const labelRes = await github.request('GET', '/repos/{owner}/{name}/labels/{label}', { params: { ...repo, label: HYGIENE_LABEL } });
  if (labelRes.ok) return true;
  if (labelRes.status !== 404) {
    log({ status: labelRes.status }, `${HYGIENE_LABEL} 라벨을 읽지 못했다`);
    return false;
  }
  const made = await github.request('POST', '/repos/{owner}/{name}/labels', { params: { ...repo }, body: { name: HYGIENE_LABEL, color: 'ededed', description: '월간 경보 위생 보고' } });
  if (!made.ok) {
    log({ status: made.status }, `${HYGIENE_LABEL} 라벨을 만들지 못했다`);
    return false;
  }
  return true;
}

interface HygieneIssue {
  readonly month: string;
  readonly title: string;
  readonly body: string;
  readonly unactionedCount: number;
}

/** 같은 달 이슈가 있으면 PATCH, 없으면 라벨을 준비하고 POST. 끝 코드를 돌려주고, 호출이 던지면 그대로 던진다 */
async function writeHygieneIssue(github: GitHub, repo: ReportConfig['repo'], issue: HygieneIssue, log: Log): Promise<0 | 1> {
  const { month, title, body, unactionedCount } = issue;
  const listRes = await github.request('GET', '/repos/{owner}/{name}/issues', { params: { ...repo }, query: { state: 'all', labels: HYGIENE_LABEL, per_page: PER_PAGE, page: 1 } });
  if (!listRes.ok) {
    log({ status: listRes.status }, '경보 위생 이슈 목록을 읽지 못했다');
    return 1;
  }
  const list = (await listRes.json()) as unknown;
  if (!Array.isArray(list)) {
    log({}, '경보 위생 이슈 목록 응답이 배열이 아니다');
    return 1;
  }
  const existing = list.filter(isIssue).find((i) => i.title === title && typeof i.number === 'number');
  if (existing !== undefined) {
    const res = await github.request('PATCH', '/repos/{owner}/{name}/issues/{number}', { params: { ...repo, number: String(existing.number) }, body: { body } });
    if (!res.ok) {
      log({ status: res.status, number: existing.number }, '경보 위생 이슈 본문을 고치지 못했다');
      return 1;
    }
    log({ month, number: existing.number, unactioned: unactionedCount }, '경보 위생 보고를 고쳤다');
    return 0;
  }

  if (!(await ensureHygieneLabel(github, repo, log))) return 1;
  const res = await github.request('POST', '/repos/{owner}/{name}/issues', { params: { ...repo }, body: { title, body, labels: [HYGIENE_LABEL] } });
  if (!res.ok) {
    log({ status: res.status }, '경보 위생 이슈를 열지 못했다');
    return 1;
  }
  log({ month, unactioned: unactionedCount }, '경보 위생 보고를 열었다');
  return 0;
}

/**
 * 보고를 한 번 만든다. 끝 코드: 0 성공, 1 ops·GitHub 실패, 2 설정 빠짐.
 * 시험은 env·fetch·now·githubToken을 넣어 네트워크 없이 돈다.
 */
export async function runAlertHygieneReport(o: AlertHygieneReportOptions = {}): Promise<number> {
  const env = o.env ?? process.env;
  const log: Log = o.log ?? (() => undefined);
  const now = o.now ?? Date.now;
  const config = configFromEnv(env, log);
  if (config === undefined) return 2;

  // 1) ops-svc 읽기 전용 경로. 실패하면 GitHub을 부르지 않는다
  const report = await readOpsReport(config, previousKstMonth(now()), o.fetch, log);
  if (report === undefined) return 1;

  // 2) GitHub: peaket-alert 지문 이슈로 '조치 없이 닫힌'을 다시 거른다
  const github = githubOf(o, env, config.apiUrl, now, log);
  if (github === undefined) return 2;
  const issues = await readAlertIssues(github, config.repo, log);
  if (issues === undefined) return 1;
  const unactioned = dropActionedByIssues(report.unactioned, issues);

  const issue: HygieneIssue = { month: report.month, title: issueTitle(report.month), body: renderHygieneBody(report, unactioned), unactionedCount: unactioned.length };

  // 3) 그달 보고 이슈를 고치거나 연다
  try {
    return await writeHygieneIssue(github, config.repo, issue, log);
  } catch (err) {
    log({ err: failureText(err) }, '경보 위생 이슈를 쓰는 호출이 실패했다');
    return 1;
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runAlertHygieneReport().then(
    (code) => process.exit(code),
    (err: unknown) => {
      console.error(JSON.stringify({ level: 'error', service: 'ops-svc', job: 'alert-hygiene-report', err: err instanceof Error ? err.name : 'unknown' }));
      process.exit(2);
    },
  );
}
