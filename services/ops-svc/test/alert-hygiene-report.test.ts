// F011C ⑥ 월간 경보 위생 보고 작업 alert-hygiene-report의 시험(F-01-11-close 계획 §3.2·§4).
// 정본: docs/observability.md §5 454행(월 1회 보고, GitHub Issues, 항목 넷, 조치 없이 닫힌 경보는 발생 뒤 24시간 안의 인시던트·명령·이슈),
//       docs/security/secrets-and-keys.md(GitHub 앱 개인 키는 이 CronJob만 쓴다), docs/features/control-tower.md §8.
// 계획 §3.2: 작업은 지난달(KST)을 정하고 내부 경로를 Bearer로 읽고, GitHub 앱 설치 토큰으로 peaket-alert 라벨 이슈를 state=all로 읽어
//   지문 줄('peaket-alert-fingerprint: …')과 created_at을 맞춘다. alert-hygiene 라벨(없으면 만든다)의 '[경보 위생] YYYY-MM' 이슈가 있으면
//   본문을 PATCH, 없으면 POST. GitHub 호출은 createExternalHttpClient(ASVS 15.3.2), 실패는 끝 코드 1. 본문 제목은 다시 maskPiiText한다.
// 시험은 가짜 fetch 하나로 ops HTTP와 GitHub API를 가른다. GitHub 앱 JWT·설치 토큰 교환은 시험에서 githubToken으로 건너뛴다.
import { describe, expect, test } from 'vitest';
import { runAlertHygieneReport } from '../src/jobs/alert-hygiene-report.js';

const NOW = Date.parse('2026-12-01T00:00:00.000Z'); // KST 2026-12-01 09:00 → 지난달 2026-11
const OPS = 'http://ops-svc.core.svc.cluster.local:8080/internal/v1/ops-alerts/hygiene';
const GH = 'https://api.github.com';
const ENV = {
  PEAKET_OPS_ALERT_HYGIENE_URL: OPS,
  PEAKET_ALERT_HYGIENE_TOKEN: 'hygiene-ops-token',
  PEAKET_GITHUB_REPOSITORY: 'peaket/peaket',
  PEAKET_GITHUB_API_URL: GH,
  PEAKET_GITHUB_APP_ID: '123',
  PEAKET_GITHUB_INSTALLATION_ID: '456',
  PEAKET_GITHUB_APP_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\nnot-a-real-key\n-----END PRIVATE KEY-----',
};
const REPORT = {
  month: '2026-11',
  from: '2026-10-31T15:00:00.000Z',
  to: '2026-11-30T15:00:00.000Z',
  severity: { SEV1: 1, SEV2: 1, SEV3: 0 },
  kind: { flow: 2 },
  total: 2,
  onsales: 1,
  alertsPerOnsale: 2,
  sev1PerWeek: 0.2,
  unactioned: [
    {
      alertId: 'fp-actioned',
      severity: 'SEV1',
      kind: 'flow',
      title: '결제 실패 user@example.com',
      startsAt: '2026-11-05T00:00:00.000Z',
    },
    {
      alertId: 'fp-open',
      severity: 'SEV2',
      kind: 'flow',
      title: '전화 010-1234-5678',
      startsAt: '2026-11-06T00:00:00.000Z',
    },
  ],
} as const;

interface Call {
  readonly method: string;
  readonly url: URL;
  readonly headers: Headers;
  readonly body: string;
}
interface Reply {
  readonly status: number;
  readonly body?: unknown;
}

/** 가짜 fetch. 경로마다 응답을 고르고 부른 차례를 남긴다 */
function fakeFetch(route: (c: Call) => Reply | undefined): { fetch: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const f: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const body = typeof init?.body === 'string' ? init.body : init?.body instanceof Uint8Array ? new TextDecoder().decode(init.body) : '';
    const call = { method: String(init?.method ?? 'GET').toUpperCase(), url, headers: new Headers(init?.headers), body };
    calls.push(call);
    const reply = route(call);
    if (!reply) return new Response('not found', { status: 404, headers: { 'content-type': 'text/plain' } });
    return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), {
      status: reply.status,
      headers: { 'content-type': 'application/json' },
    });
  };
  return { fetch: f, calls };
}
const isOps = (c: Call) => c.url.origin + c.url.pathname === OPS;
const isGh = (c: Call) => c.url.origin === GH;
const ghCalls = (calls: readonly Call[]) => calls.filter(isGh);

/** 기본 GitHub 응답: peaket-alert 이슈 하나(지문 fp-actioned, 발생 1시간 뒤), 위생 이슈 없음, 라벨 있음 */
function githubBase(c: Call): Reply | undefined {
  if (!isGh(c)) return undefined;
  const path = c.url.pathname;
  if (c.method === 'GET' && path === '/repos/peaket/peaket/issues' && c.url.searchParams.get('labels') === 'peaket-alert') {
    return {
      status: 200,
      body: [
        { number: 1, title: '경보 fp-actioned', body: 'peaket-alert-fingerprint: fp-actioned', created_at: '2026-11-05T01:00:00Z', labels: [{ name: 'peaket-alert' }] },
        // 발생 뒤 정확히 24시간에 연 이슈는 조치로 보지 않는다(반열린 창)
        { number: 2, title: '경보 fp-open', body: 'peaket-alert-fingerprint: fp-open', created_at: '2026-11-07T00:00:00Z', labels: [{ name: 'peaket-alert' }] },
      ],
    };
  }
  if (c.method === 'GET' && path === '/repos/peaket/peaket/issues' && c.url.searchParams.get('labels') === 'alert-hygiene') {
    return { status: 200, body: [{ number: 7, title: '[경보 위생] 2026-11', body: '옛 본문', labels: [{ name: 'alert-hygiene' }] }] };
  }
  if (c.method === 'GET' && path === '/repos/peaket/peaket/labels/alert-hygiene') return { status: 200, body: { name: 'alert-hygiene' } };
  return undefined;
}

const run = (route: (c: Call) => Reply | undefined, now = NOW) => {
  const fake = fakeFetch(route);
  return runAlertHygieneReport({ env: ENV, fetch: fake.fetch, now: () => now, githubToken: 'ghs-test-token', log: () => undefined }).then((code) => ({ code, calls: fake.calls }));
};

describe('F011C ⑥ 월간 경보 위생 보고 작업', () => {
  test('F011C ⑥-1 2026-12-01T00:00Z에 2026-11을 Bearer로 읽고, 지문 이슈가 24시간 안이면 조치로 빼며 같은 달 이슈는 PATCH만 한다', async () => {
    let patched: { url: string; body: Record<string, unknown> } | undefined;
    const { code, calls } = await run((c) => {
      const base = githubBase(c);
      if (base) return base;
      if (isGh(c) && c.method === 'PATCH' && c.url.pathname === '/repos/peaket/peaket/issues/7') {
        patched = { url: c.url.pathname, body: JSON.parse(c.body) as Record<string, unknown> };
        return { status: 200, body: { number: 7, title: '[경보 위생] 2026-11' } };
      }
      if (isOps(c)) return { status: 200, body: REPORT };
      return undefined;
    });

    expect(code, JSON.stringify(calls.map((x) => [x.method, x.url.href]))).toBe(0);
    const opsCall = calls.find(isOps)!;
    expect(opsCall.method).toBe('GET');
    expect(opsCall.url.searchParams.get('month')).toBe('2026-11');
    expect(opsCall.headers.get('authorization')).toBe('Bearer hygiene-ops-token');
    // 같은 달 이슈가 있으니 PATCH만 하고 새 이슈를 만들지 않는다
    expect(patched).toBeDefined();
    expect(calls.filter((x) => isGh(x) && x.method === 'POST' && x.url.pathname === '/repos/peaket/peaket/issues')).toEqual([]);
    const body = String(patched!.body.body ?? '');
    // 네 항목: 등급·종류, 온세일당, 주당 SEV1, 조치 없이 닫힌 목록 + 대시보드 링크
    for (const piece of ['SEV1', 'SEV2', 'SEV3', 'flow', '온세일', '2.0', '주당', '0.2', 'fp-open', '/d/peaket-observability-pipeline']) {
      expect(body, `본문에 '${piece}'가 없다`).toContain(piece);
    }
    // 24시간 안 이슈가 있는 fp-actioned는 목록에서 빠지고, 정확히 24시간 이슈의 fp-open은 남는다
    expect(body).not.toContain('fp-actioned');
    // 제목·본문은 다시 가린다. 계정·이메일·전화번호를 싣지 않는다
    expect(body).toContain('[REDACTED]');
    expect(body).not.toContain('user@example.com');
    expect(body).not.toContain('010-1234-5678');
  });

  test('F011C ⑥-2 같은 달 이슈가 없으면 alert-hygiene 라벨을 만들고 POST로 새 보고를 연다', async () => {
    let createdLabel: Record<string, unknown> | undefined;
    let createdIssue: { body: Record<string, unknown> } | undefined;
    const { code, calls } = await run((c) => {
      if (isOps(c)) return { status: 200, body: { ...REPORT, unactioned: [REPORT.unactioned[1]] } };
      if (!isGh(c)) return undefined;
      const path = c.url.pathname;
      if (c.method === 'GET' && path === '/repos/peaket/peaket/issues' && c.url.searchParams.get('labels') === 'peaket-alert') {
        return { status: 200, body: [] };
      }
      if (c.method === 'GET' && path === '/repos/peaket/peaket/issues' && c.url.searchParams.get('labels') === 'alert-hygiene') {
        return { status: 200, body: [] };
      }
      if (c.method === 'GET' && path === '/repos/peaket/peaket/labels/alert-hygiene') return { status: 404, body: { message: 'Not Found' } };
      if (c.method === 'POST' && path === '/repos/peaket/peaket/labels') {
        createdLabel = JSON.parse(c.body) as Record<string, unknown>;
        return { status: 201, body: { name: 'alert-hygiene' } };
      }
      if (c.method === 'POST' && path === '/repos/peaket/peaket/issues') {
        createdIssue = { body: JSON.parse(c.body) as Record<string, unknown> };
        return { status: 201, body: { number: 8, title: createdIssue.body.title } };
      }
      return undefined;
    });

    expect(code, JSON.stringify(calls.map((x) => [x.method, x.url.href]))).toBe(0);
    expect(createdLabel).toMatchObject({ name: 'alert-hygiene' });
    expect(createdIssue).toBeDefined();
    expect(createdIssue!.body.title).toBe('[경보 위생] 2026-11');
    expect(createdIssue!.body.labels).toContain('alert-hygiene');
    expect(calls.filter((x) => isGh(x) && x.method === 'PATCH')).toEqual([]);
  });

  test('F011C ⑥-3 내부 경로가 503이면 GitHub을 한 번도 부르지 않고 끝 코드 1이다', async () => {
    const { code, calls } = await run((c) => (isOps(c) ? { status: 503, body: { type: 'about:blank', title: 'Service Unavailable', status: 503 } } : undefined));
    expect(code).toBe(1);
    expect(ghCalls(calls)).toEqual([]);
  });

  test('F011C ⑥-4 GitHub이 5xx면 끝 코드 1이다', async () => {
    const { code, calls } = await run((c) => {
      if (isOps(c)) return { status: 200, body: REPORT };
      if (isGh(c)) return { status: 500, body: { message: 'Internal Server Error' } };
      return undefined;
    });
    expect(code).toBe(1);
    expect(ghCalls(calls).length).toBeGreaterThan(0);
  });
});
