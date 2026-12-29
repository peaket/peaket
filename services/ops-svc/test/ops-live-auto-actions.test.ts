// '걸린 자동 조치'와 '새로 생긴 오류'의 원천(SCR-029, ADR-0653). 가짜는 바깥 경계(Prometheus 즉시 쿼리, 대기열 Redis 읽기, 오류 도구 HTTP)뿐이다.
// 식이 실제 Prometheus에서 도는지는 deploy/platform/observability/test/auto-actions.test.yaml이 promtool로 본다.
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { AUTO_ACTION_GAUGES, AUTO_ACTION_QUERY, AUTO_ACTION_REFRESH_MS, AutoActionSource, ERRORS_REFRESH_MS, SentryErrorsSource, WidgetSourceUnavailable, WidgetValue } from '../src/modules/live/index.js';

const EVENT = '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e01';
const NOW = Date.parse('2026-12-29T01:00:00.000Z');
const q = { eventId: EVENT, nowMs: NOW };
const iso = (ms: number) => new Date(ms).toISOString();

const sample = (action: string, part: string, value: number, target?: string) => ({ metric: { action, part, ...(target ? { target } : {}) }, value: [NOW / 1000, String(value)] as [number, string] });

test('SCR-029 게이지가 0보다 크면 걸린 것이고 마지막으로 쉬던 때부터 센다. 지금 0이어도 창 안에 걸려 있었으면 풀린 것이다', async () => {
  const samples = [
    sample('payment-entry-pause', 'now', 2, 'TOSS'),
    sample('payment-entry-pause', 'last_idle', NOW / 1000 - 90, 'TOSS'),
    sample('payment-entry-pause', 'now', 0, 'PORTONE'),
    sample('payment-entry-pause', 'last_idle', NOW / 1000, 'PORTONE'),
    sample('rt-fallback', 'now', 0),
    sample('rt-fallback', 'last_active', NOW / 1000 - 60),
    // 되돌아보는 창 내내 걸려 있어 쉬던 때가 없다
    sample('held-events', 'now', 3, 'trade.orders'),
  ];
  const value = await new AutoActionSource({ instant: async () => samples }).read('ops-auto-actions.list', q);
  expect(WidgetValue.parse(value)).toEqual(value);
  expect(value).toMatchObject({
    actions: [
      { action: 'payment-entry-pause', target: 'TOSS', state: 'active', since: iso(NOW - 90_000), clearedAt: null, level: 2 },
      { action: 'rt-fallback', target: null, state: 'cleared', since: null, clearedAt: iso(NOW - 60_000), level: null },
      { action: 'held-events', target: 'trade.orders', state: 'active', since: null, clearedAt: null, level: 3 },
    ],
  });
});

test('SCR-029 자동 증액 멈춤은 그 회차의 제어 상태에서 읽고, 제어 상태를 읽지 못하면 걸린 것이 없다고 하지 않는다', async () => {
  const prom = { instant: async () => [] };
  const held = await new AutoActionSource(prom, { hash: async (key) => (key === `q:{event:${EVENT}}:ctl` ? { budgetHoldAt: String(NOW - 5_000) } : undefined) }).read('ops-auto-actions.list', q);
  expect(held).toMatchObject({ actions: [{ action: 'budget-hold', state: 'active', since: iso(NOW - 5_000) }] });
  const free = await new AutoActionSource(prom, { hash: async () => ({ targetNow: '100' }) }).read('ops-auto-actions.list', q);
  expect(free).toMatchObject({ actions: [] });
  const broken = new AutoActionSource(prom, {
    hash: async () => {
      throw new Error('redis');
    },
  });
  await expect(broken.read('ops-auto-actions.list', q)).rejects.toBeInstanceOf(WidgetSourceUnavailable);
});

test('SCR-029 여러 화면이 함께 봐도 지표 창고에는 15초에 한 번만 묻는다', async () => {
  let asked = 0;
  const source = new AutoActionSource({
    instant: async () => {
      asked += 1;
      return [];
    },
  });
  await Promise.all([source.read('ops-auto-actions.list', q), source.read('ops-auto-actions.list', { eventId: null, nowMs: NOW + AUTO_ACTION_REFRESH_MS - 1 })]);
  expect(asked).toBe(1);
  await source.read('ops-auto-actions.list', { ...q, nowMs: NOW + AUTO_ACTION_REFRESH_MS });
  expect(asked).toBe(2);
});

test('SCR-029 조치의 상태 게이지는 그 지표를 내는 코드에 있고, promtool 시험의 식은 서버가 묻는 식과 같다', () => {
  const source = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');
  const emitters = [
    'packages/platform/src/circuit-breaker.ts',
    'packages/platform/src/keyed-consumer.ts',
    'services/payment-svc/src/modules/payment/adapters/prom-entry-pause-signals.ts',
    'services/payment-svc/src/modules/payment/adapters/pg-circuit.ts',
    'services/payment-svc/src/modules/payment/adapters/prom-pg-call-guard-signals.ts',
    'services/ops-svc/src/modules/realtime-table/adapters/prom-rt-signals.ts',
  ].map(source).join('\n');
  for (const { expr } of Object.values(AUTO_ACTION_GAUGES)) {
    const name = expr.match(/\b[a-z]+_[a-z_]+\b(?=\))/)?.[0];
    expect(emitters, expr).toContain(`name: '${name}'`);
  }
  expect(source('deploy/platform/observability/test/auto-actions.test.yaml')).toContain(AUTO_ACTION_QUERY);
});

/** 오류 도구의 목록 API. 받은 요청을 적고 정한 답을 준다 */
function sentryOf(answer: (query: Record<string, unknown>) => Response) {
  const seen: { path: string; params: unknown; query: Record<string, unknown>; authorization: string | undefined }[] = [];
  const http = {
    request: async (r: { path: string; params?: unknown; query?: Record<string, unknown>; headers?: Record<string, string> }) => {
      seen.push({ path: r.path, params: r.params, query: r.query ?? {}, authorization: r.headers?.authorization });
      return answer(r.query ?? {});
    },
  };
  return { seen, source: new SentryErrorsSource({ http: http as never, token: 'read-token', org: 'peaket', environment: 'staging' }) };
}
const issue = (n: number, over = {}) => ({ id: String(n), shortId: `WEB-${n}`, title: `오류 ${n}`, count: String(n * 10), permalink: 'https://sentry.example/1', ...over });

test('SCR-029 새 오류는 마지막 배포 판에서 처음 난 것만 세고, 많이 난 오류는 글자로 온 건수를 수로 옮기며 긴 제목을 자른다', async () => {
  const { seen, source } = sentryOf((query) => Response.json(query.sort === 'freq' ? [issue(1, { title: '가'.repeat(500) })] : Array.from({ length: 100 }, (_, i) => issue(i))));
  const value = await source.read('errors.summary', q);
  expect(WidgetValue.parse(value)).toEqual(value);
  expect(value).toMatchObject({ source: 'sentry', newCount: 100, hasMore: true, top: [{ id: 'WEB-1', title: '가'.repeat(120), count: 10 }] });
  expect(JSON.stringify(value)).not.toContain('permalink');
  expect(seen.map((s) => s.query.query)).toEqual(['is:unresolved first-release:latest', 'is:unresolved']);
  for (const s of seen) expect(s).toMatchObject({ path: '/api/0/organizations/{org}/issues/', params: { org: 'peaket' }, query: { environment: 'staging' }, authorization: 'Bearer read-token' });
});

test('SCR-029 오류 도구가 거절하거나 모양이 다르면 0종이 아니라 원천 실패이고, 1분 안에는 다시 묻지 않는다', async () => {
  const denied = sentryOf(() => new Response('no', { status: 401 }));
  await expect(denied.source.read('errors.summary', q)).rejects.toBeInstanceOf(WidgetSourceUnavailable);
  await expect(denied.source.read('errors.summary', { ...q, nowMs: NOW + ERRORS_REFRESH_MS - 1 })).rejects.toBeInstanceOf(WidgetSourceUnavailable);
  expect(denied.seen).toHaveLength(2);
  const odd = sentryOf(() => Response.json({ detail: 'x' }));
  await expect(odd.source.read('errors.summary', q)).rejects.toBeInstanceOf(WidgetSourceUnavailable);
});

test('SCR-029 오류 도구의 주소·토큰·조직 이름 가운데 하나라도 없으면 원천을 만들지 않는다', () => {
  const env = { PEAKET_SENTRY_API_URL: 'https://sentry.example', PEAKET_SENTRY_API_TOKEN: 't', PEAKET_SENTRY_ORG: 'peaket' };
  expect(SentryErrorsSource.fromEnv(env, 'ci')).toBeInstanceOf(SentryErrorsSource);
  for (const name of Object.keys(env)) expect(SentryErrorsSource.fromEnv({ ...env, [name]: '' }, 'ci'), name).toBeUndefined();
});
