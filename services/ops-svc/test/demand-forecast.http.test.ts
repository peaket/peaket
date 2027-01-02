// 수요 예측 조회 HTTP 경계(openapi getOpsEventDemandForecast, viewer·operator·commander, ADR-0416 결정 1)와
// 원천 어댑터(core 내부 demand-inputs 응답 읽기, 골드 mtr_demand_ratio 질의 매개변수, 수집 파일 쓰기).
import 'reflect-metadata';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createService, fakeClock, type ExternalHttpClient } from '@peaket/platform';
import { afterAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import {
  ClickHouseDemandRatio,
  DemandSourceUnavailable,
  FileForecastIntake,
  HttpCoreDemandInputs,
  MemoryDemandForecastStore,
  forecastRecord,
  type DemandInputs,
  type DemandInputsSource,
} from '../src/modules/demand-forecast/index.js';
import { FakeIdentity, quiet } from './support.js';

const NOW = Date.parse('2026-12-03T05:00:00.000Z');
const E1 = '11111111-1111-4111-8111-111111111111';
const identity = new FakeIdentity();
const opened: Awaited<ReturnType<typeof createService>>[] = [];
afterAll(async () => {
  for (const s of opened.splice(0)) await s.close();
});

class FakeInputs implements DemandInputsSource {
  readonly data = new Map<string, DemandInputs>();
  async inputs(eventId: string): Promise<DemandInputs | undefined> {
    return this.data.get(eventId);
  }
}

async function harness(withInputs = true) {
  const inputs = new FakeInputs();
  const store = new MemoryDemandForecastStore();
  const svc = await createService({
    name: 'ops-svc',
    module: AppModule.register({ memory: true, demandForecast: { ...(withInputs ? { inputs } : {}), store } }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW }),
    logDestination: quiet(),
    adminAuthz: identity,
  });
  opened.push(svc);
  const get = (eventId: string, who: Record<string, string>) => svc.http.inject({ method: 'GET', url: `/v1/ops/events/${eventId}/demand-forecast`, headers: who });
  return { inputs, store, get };
}

describe('C-T43 ⑥ GET /v1/ops/events/{eventId}/demand-forecast (ops-svc)', () => {
  test('C-T43 ⑥ viewer는 기본 비율 예측을 읽고 SALE_REVIEW 줄이 남는다', async () => {
    const h = await harness();
    h.inputs.data.set(E1, { subscribers: 34_000, currentScale: 'SMALL' });
    const r = await h.get(E1, identity.ops('viewer'));
    expect(r.statusCode, r.payload).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(JSON.parse(r.payload)).toEqual({
      eventId: E1,
      computedAt: '2026-12-03T05:00:00.000Z',
      trigger: 'SALE_REVIEW',
      subscribers: 34_000,
      ratioMedian: 2,
      ratioUpper: 3,
      sampleCount: 0,
      defaultRatioUsed: true,
      expectedMedian: 68_000,
      expectedUpper: 102_000,
      suggestedScale: 'MEDIUM',
      currentScale: 'SMALL',
      raiseSuggested: true,
    });
    expect(h.store.rows.map((x) => [x.eventId, x.trigger])).toEqual([[E1, 'SALE_REVIEW']]);
  });

  test('C-T43 ⑥ 신원이 없으면 401, CS 담당은 403, 없는 회차는 404다', async () => {
    const h = await harness();
    expect((await h.get(E1, {})).statusCode).toBe(401);
    expect((await h.get(E1, identity.ops('cs_agent'))).statusCode).toBe(403);
    const missing = await h.get(E1, identity.ops('operator'));
    expect(missing.statusCode).toBe(404);
  });

  test('C-T43 ⑥ core 주소가 없는 조립이면 503 dependency-unavailable이다', async () => {
    const h = await harness(false);
    const r = await h.get(E1, identity.ops('commander'));
    expect(r.statusCode).toBe(503);
    const problem = JSON.parse(r.payload) as Record<string, unknown>;
    expect(problem).toMatchObject({ type: 'https://peaket.example/problems/dependency-unavailable', status: 503, instance: expect.stringMatching(/^urn:uuid:/) });
    // 5xx의 까닭은 응답에 싣지 않고 로그에만 남긴다(ADR-0723)
    expect(problem).not.toHaveProperty('detail');
  });
});

describe('C-T43 ⑦ 원천 어댑터', () => {
  /** 공용 HTTP 클라이언트 꼴의 대역: 요청을 모으고 정한 응답을 준다 */
  function fakeClient(res: () => Response) {
    const calls: Parameters<ExternalHttpClient['request']>[0][] = [];
    const client: Pick<ExternalHttpClient, 'request'> = {
      async request(q) {
        calls.push(q);
        return res();
      },
    };
    return { client, calls };
  }

  test('C-T43 ⑦ core 입력은 서비스 사이 토큰으로 회차 경로를 부르고, 404는 없음·모양 틀림과 5xx는 읽기 실패다', async () => {
    const ok = fakeClient(() => Response.json({ eventId: E1, subscribers: 12, currentScale: null }));
    expect(await new HttpCoreDemandInputs(ok.client, 'tok').inputs(E1)).toEqual({ subscribers: 12, currentScale: null });
    expect(ok.calls[0]).toMatchObject({ method: 'GET', path: '/internal/v1/events/{eventId}/demand-inputs', params: { eventId: E1 }, headers: { 'x-peaket-internal-token': 'tok' } });
    expect(await new HttpCoreDemandInputs(fakeClient(() => new Response('', { status: 404 })).client).inputs(E1)).toBeUndefined();
    await expect(new HttpCoreDemandInputs(fakeClient(() => Response.json({ subscribers: -1, currentScale: null })).client).inputs(E1)).rejects.toBeInstanceOf(DemandSourceUnavailable);
    await expect(new HttpCoreDemandInputs(fakeClient(() => new Response('', { status: 502 })).client).inputs(E1)).rejects.toBeInstanceOf(DemandSourceUnavailable);
  });

  test('C-T43 ⑦ 골드 비율은 an_ops_reader로 고정 SQL에 회차·범위만 매개변수로 넘기고 64비트 글자 수를 숫자로 읽는다', async () => {
    const seen: { url: string; body: string; auth: string }[] = [];
    const fetchFake: typeof fetch = async (input, init) => {
      seen.push({ url: String(input), body: String(init?.body), auth: new Headers(init?.headers).get('authorization') ?? '' });
      return Response.json({ data: [{ subscribers_30m: '100', entrants: '250' }] });
    };
    const ratio = new ClickHouseDemandRatio({ baseUrl: 'http://ch.test:8123', password: 'pw', fetch: fetchFake });
    expect(await ratio.similar({ eventId: E1, low: 50, high: 200 })).toEqual([{ subscribers30m: 100, entrants: 250 }]);
    const url = new URL(seen[0]!.url);
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ param_event_id: E1, param_low: '50', param_high: '200', max_execution_time: '5' });
    expect(seen[0]!.body).toContain('FROM gold.mtr_demand_ratio');
    expect(seen[0]!.body).not.toContain(E1);
    expect(seen[0]!.auth).toBe(`Basic ${Buffer.from('an_ops_reader:pw').toString('base64')}`);
    const bad = new ClickHouseDemandRatio({ baseUrl: 'http://ch.test:8123', fetch: async () => new Response('quota', { status: 429 }) });
    await expect(bad.similar({ eventId: E1, low: 1, high: 2 })).rejects.toBeInstanceOf(DemandSourceUnavailable);
  });

  test('C-T43 ⑦ 수집 파일은 ops-forecast/ 아래 회차-시각 이름의 JSONEachRow이고 반쯤 쓴 파일을 하위 폴더에 남기지 않는다', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ops-forecast-'));
    try {
      const row = forecastRecord({ id: 'r1', eventId: E1, nowMs: NOW, trigger: 'T_MINUS_30', subscribers: 1_000, history: [] });
      await new FileForecastIntake(root).write(E1, [row], NOW);
      expect(await readdir(join(root, 'ops-forecast'))).toEqual([`${E1}-${NOW}.jsonl`]);
      expect((await readdir(root)).sort()).toEqual(['ops-forecast']);
      const lines = (await readFile(join(root, 'ops-forecast', `${E1}-${NOW}.jsonl`), 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
      expect(lines).toEqual([
        { event_id: E1, computed_at: '2026-12-03T05:00:00.000Z', basis: 'T_MINUS_30', subscriptions: 1_000, ratio_median: 2, ratio_upper: 3, past_rounds: 0, expected_median: 2_000, expected_upper: 3_000, proposed_tier: 'SMALL' },
      ]);
      await expect(new FileForecastIntake(root).write('../x', [row], NOW)).rejects.toThrow(/UUID/);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
