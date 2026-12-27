// F-04-21 관제 공연 리포트 HTTP(A-T20 ②, docs/api/openapi.yaml getOpsEventReports·getOpsEventReport,
// docs/features/analytics.md §8.2, docs/review/plans/F-04-21.md §4.1·§5.2).
// 실제 createService(메모리 조립)로 권한·404·no-store·JSON·Markdown 첨부 머리를 본다.
// 구현 전 기준 트리에서는 경로가 없어 200 단언이 404로 실패한다.
import 'reflect-metadata';
import { createService, fakeClock } from '@peaket/platform';
import { GetOpsEventReportResponse, GetOpsEventReportsResponse } from '@peaket/contracts/openapi/ops';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { ReadinessSourceUnavailable, type SaleScheduleSource } from '../src/modules/readiness/index.js';
import { FakeIdentity, quiet } from './support.js';

const NOW = Date.parse('2026-10-26T03:00:00.000Z');
const E = '0194f041-0000-7000-8000-0000000000e1';
const UNKNOWN = '0194f041-0000-7000-8000-0000000000e9';
/** core를 읽지 못하는 회차 */
const UNREADABLE_EVENT = '0194f041-0000-7000-8000-0000000000e8';
const iso = (ms: number) => new Date(ms).toISOString();

type StageRun = {
  stage: string;
  runId: string;
  result: 'DONE' | 'FAILED' | 'TIMEOUT';
  finishedAtMs: number;
  qualityFailed: readonly string[];
};

class MemorySource {
  readonly runs = new Map<string, StageRun[]>();
  failing = false;
  async stageRuns(eventId: string): Promise<readonly StageRun[]> {
    if (this.failing) throw new Error('clickhouse down');
    return this.runs.get(eventId) ?? [];
  }
  async current(): Promise<null> {
    return null;
  }
}

type Stored = { eventId: string; stage: string; generatedAtMs: number; report: Record<string, any>; markdown: string };

class MemoryStore {
  readonly items = new Map<string, Stored>();
  failing = false;
  async get(eventId: string, stage: string): Promise<Stored | null> {
    if (this.failing) throw new Error('report bucket down');
    return this.items.get(`${eventId}/${stage}`) ?? null;
  }
  async put(report: Stored): Promise<void> {
    this.items.set(`${report.eventId}/${report.stage}`, report);
  }
  seed(report: Stored): void {
    this.items.set(`${report.eventId}/${report.stage}`, report);
  }
}

function reportOf(stage: string, over: Record<string, any> = {}): Record<string, any> {
  return {
    eventId: E,
    stage,
    generatedAt: iso(NOW),
    metrics: [{ name: '판매 좌석', value: 2_400, numerator: 2_400, denominator: 3_000, sampleSize: 2_400, final: stage !== 'R0' }],
    ruleChecks: [
      { rule: 'RULE_HIT', verdict: 'TRIGGERED', decisionId: 'dec-1' },
      { rule: 'RULE_HOLD', verdict: 'DEFERRED', deferReason: 'QUALITY_FAILED' },
    ],
    quality: { coverageOk: stage !== 'R1' },
    ...over,
  };
}

function storedOf(stage: string): Stored {
  return {
    eventId: E,
    stage,
    generatedAtMs: NOW,
    report: reportOf(stage),
    markdown: `# ${E} ${stage} 리포트\n\n## 지표\n\n| 지표 | 값 |\n| --- | --- |\n| 판매 좌석 | 2400 |\n`,
  };
}

function runsOf(): StageRun[] {
  return [
    { stage: 'R0', runId: 'r0', result: 'DONE', finishedAtMs: NOW - 3 * 3_600_000, qualityFailed: [] },
    { stage: 'R1', runId: 'r1', result: 'DONE', finishedAtMs: NOW - 2 * 3_600_000, qualityFailed: ['coverage'] },
    { stage: 'R2', runId: 'r2-done', result: 'DONE', finishedAtMs: NOW - 5 * 3_600_000, qualityFailed: [] },
    { stage: 'R2', runId: 'r2-timeout', result: 'TIMEOUT', finishedAtMs: NOW - 3_600_000, qualityFailed: [] },
  ];
}

const identity = new FakeIdentity();
const source = new MemorySource();
const store = new MemoryStore();

/** core-svc 판매 설정 대역: 없는 회차는 undefined, 읽지 못하는 회차는 던진다(HttpCoreSaleSchedule과 같은 약속) */
const saleSchedules: SaleScheduleSource = {
  get: async (eventId) => {
    if (eventId === UNREADABLE_EVENT) throw new ReadinessSourceUnavailable('core 없음');
    return eventId === UNKNOWN ? undefined : { opensAtMs: NOW, saleEndsAtMs: NOW, entryOpensAtMs: null, entryClosedAtMs: null };
  },
};
let svc: Awaited<ReturnType<typeof createService>>;
let defaultSvc: Awaited<ReturnType<typeof createService>>;

beforeAll(async () => {
  svc = await createService({
    name: 'ops-svc-event-reports',
    module: AppModule.register({ memory: true, reports: { source, store, events: saleSchedules } }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW }),
    logDestination: quiet(),
    adminAuthz: identity,
  });
  defaultSvc = await createService({
    name: 'ops-svc-event-reports-default',
    module: AppModule.register({ memory: true }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW }),
    logDestination: quiet(),
    adminAuthz: identity,
  });
});

afterAll(async () => {
  await svc?.close();
  await defaultSvc?.close();
});

beforeEach(() => {
  source.runs.clear();
  source.failing = false;
  store.items.clear();
  store.failing = false;
  source.runs.set(E, runsOf());
  for (const stage of ['R0', 'R1', 'R2']) store.seed(storedOf(stage));
});

const get = (path: string, who: Record<string, string>, on = svc, headers: Record<string, string> = {}) =>
  on.http.inject({ method: 'GET', url: `/v1/ops/events/${E}/reports${path}`, headers: { ...who, ...headers } });
const getEvent = (eventId: string, path: string, who: Record<string, string>, on = svc) =>
  on.http.inject({ method: 'GET', url: `/v1/ops/events/${eventId}/reports${path}`, headers: who });
const json = (r: { payload: string }): any => JSON.parse(r.payload);

describe('F-04-21 A-T20 ② 관제 리포트 HTTP', () => {
  test('A-T20 ② view·operator·commander가 목록·한 판을 읽고 Cache-Control: no-store를 지킨다', async () => {
    for (const role of ['viewer', 'operator', 'commander'] as const) {
      const list = await get('', identity.ops(role));
      expect(list.statusCode, `${role} ${list.payload}`).toBe(200);
      expect(list.headers['cache-control']).toBe('no-store');
      const rows = json(list);
      expect(GetOpsEventReportsResponse.safeParse(rows).success).toBe(true);
      expect(rows.map((r: { stage: string }) => r.stage)).toEqual(['R0', 'R1', 'R2', 'R3']);
      expect(rows.map((r: { status: string }) => r.status)).toEqual(['DONE', 'DONE', 'DELAYED', 'PENDING']);
      expect(rows[0]).toMatchObject({ eventId: E, closedAt: iso(NOW - 3 * 3_600_000), qualityPassed: true, rulesTriggered: 1, rulesDeferred: 1 });
      expect(rows[1]).toMatchObject({ qualityPassed: false, rulesTriggered: 1, rulesDeferred: 1 });
      expect(rows[2]).toMatchObject({ closedAt: iso(NOW - 5 * 3_600_000), status: 'DELAYED' });
      expect(rows[3]).toEqual({ eventId: E, stage: 'R3', status: 'PENDING' });

      const one = await get('/R0', identity.ops(role));
      expect(one.statusCode, `${role} ${one.payload}`).toBe(200);
      expect(one.headers['cache-control']).toBe('no-store');
      expect(one.headers['content-disposition']).toBeUndefined();
      const body = json(one);
      expect(GetOpsEventReportResponse.safeParse(body).success).toBe(true);
      expect(body).toEqual(reportOf('R0'));
    }
  });

  test('A-T20 ② 낮은 역할(CS)은 403이고, 모르는 회차 목록은 200 빈 배열·한 판은 404다', async () => {
    for (const role of ['cs_agent', 'cs_lead'] as const) {
      const r = await get('', identity.ops(role));
      expect(r.statusCode, role).toBe(403);
    }
    const empty = await getEvent(UNKNOWN, '', identity.ops('viewer'));
    expect(empty.statusCode).toBe(200);
    expect(json(empty)).toEqual([]);
    const missing = await getEvent(UNKNOWN, '/R0', identity.ops('viewer'));
    expect(missing.statusCode).toBe(404);
    expect(json(missing)).toMatchObject({ type: 'https://peaket.example/problems/not-found', title: '찾을 수 없습니다' });
  });

  test('A-T20 ② 아직 완료가 아닌 단계(최신 실행 실패·실행 없음)는 404이고, 모르는 단계는 400이다', async () => {
    const failed = await get('/R2', identity.ops('viewer'));
    expect(failed.statusCode).toBe(404);
    expect(json(failed).type).toBe('https://peaket.example/problems/event-report-not-ready');
    const pending = await get('/R3', identity.ops('viewer'));
    expect([pending.statusCode, json(pending).type]).toEqual([404, 'https://peaket.example/problems/event-report-not-ready']);
    // 회차를 확인하지 못하면 '아직 없음'인지 '없는 회차'인지 몰라 503이다(ADR-0617)
    const unsure = await getEvent(UNREADABLE_EVENT, '/R0', identity.ops('viewer'));
    expect([unsure.statusCode, json(unsure).type]).toEqual([503, 'https://peaket.example/problems/dependency-unavailable']);
    const badStage = await get('/R9', identity.ops('viewer'));
    expect(badStage.statusCode).toBe(400);
  });

  test('A-T20 ② Accept: text/markdown은 서버가 정한 이름의 첨부로 준다 [ASVS v5.0.0-3.2.1] [ASVS v5.0.0-4.1.1] [ASVS v5.0.0-5.4.1] [ASVS v5.0.0-5.4.2]', async () => {
    const r = await get('/R0', identity.ops('viewer'), svc, { accept: 'text/markdown' });
    expect(r.statusCode).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.headers['content-type']).toMatch(/^text\/markdown; charset=utf-8/);
    expect(r.headers['content-disposition']).toBe(`attachment; filename="event-report-${E}-R0.md"`);
    expect(r.payload.startsWith(`# ${E} R0 리포트`)).toBe(true);
    expect(r.payload).not.toMatch(/<script|<img|onerror=/i);
    const jsonSame = await get('/R0', identity.ops('viewer'), svc, { accept: 'application/json' });
    expect(jsonSame.headers['content-type']).toMatch(/^application\/json/);
    expect(jsonSame.headers['content-disposition']).toBeUndefined();
  });

  test('A-T20 ② 원천·저장소를 읽지 못하면 503 dependency-unavailable·Retry-After 60이다', async () => {
    source.failing = true;
    const listDown = await get('', identity.ops('viewer'));
    expect(listDown.statusCode).toBe(503);
    expect(listDown.headers['retry-after']).toBe('60');
    expect(json(listDown).type).toMatch(/\/dependency-unavailable$/);
    const oneDown = await get('/R0', identity.ops('viewer'));
    expect(oneDown.statusCode).toBe(503);

    source.failing = false;
    store.failing = true;
    const storeDown = await get('', identity.ops('viewer'));
    expect(storeDown.statusCode).toBe(503);
    expect(json(storeDown).type).toMatch(/\/dependency-unavailable$/);
  });

  test('A-T20 ② 메모리 기본 조립은 빈 목록을 내고, 응답에는 금지 칸이 없다', async () => {
    const empty = await defaultSvc.http.inject({ method: 'GET', url: `/v1/ops/events/${E}/reports`, headers: identity.ops('viewer') });
    expect(empty.statusCode).toBe(200);
    expect(json(empty)).toEqual([]);

    const r = await get('/R0', identity.ops('viewer'));
    expect(r.payload).not.toMatch(/accountId|"pid"|deviceId|journeyId|seatId|ticketId|rowId|orderId/);
    const md = await get('/R0', identity.ops('viewer'), svc, { accept: 'text/markdown' });
    expect(md.payload).not.toMatch(/accountId|"pid"|deviceId|journeyId|seatId|ticketId|rowId|orderId/);
  });
});
