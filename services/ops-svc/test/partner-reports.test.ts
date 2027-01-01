// SCR-027 파트너 판매 요약·부정 예매 조치 집계(FR-068·FR-074, POL-040·POL-046 ⑧, ADR-0171, FRN-070).
// 정본: docs/api/openapi.yaml getPartnerEventReport·getPartnerEventFraudReport와 PartnerSalesReport·PromoterFraudReport,
// docs/features/forensic-replay.md §6.7.7, data/models/metrics/partner_sales_gold.sql.
// 실제 createService(메모리 조립)로 HTTP 경계를 보고, gold·소속·사건 저장소는 짝 가짜로 바꾼다.
import 'reflect-metadata';
import { createService, fakeClock } from '@peaket/platform';
import { GetPartnerEventFraudReportResponse, GetPartnerEventReportResponse } from '@peaket/contracts/openapi/partner';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import type { FraudCaseRecord, FraudReasonCategory } from '../src/modules/investigations/index.js';
import {
  ClickHousePartnerGold,
  PartnerGoldFailure,
  lastFraudReportAsOfMs,
  promoterFraudReportOf,
  salesReportOf,
  type ClosedFraudCases,
  type PartnerEventOwner,
  type PartnerEventOwners,
  type PartnerSalesGoldRow,
  type PartnerSalesGoldSource,
} from '../src/modules/partner-reports/index.js';
import { FakeIdentity, quiet } from './support.js';

const NOW = Date.parse('2026-10-26T03:00:00.000Z'); // KST 10/26(월) 12:00
const TENANT = '0194f041-0000-7000-8000-00000000cc01';
const OTHER_TENANT = '0194f041-0000-7000-8000-00000000cc02';
const E = '0194f041-0000-7000-8000-0000000000c1';
const OTHER_E = '0194f041-0000-7000-8000-0000000000c2';
const MISSING_E = '0194f041-0000-7000-8000-0000000000c9';
const BROKEN_E = '0194f041-0000-7000-8000-0000000000cb';

class FakeOwners implements PartnerEventOwners {
  readonly owners = new Map<string, string>([
    [E, TENANT],
    [OTHER_E, OTHER_TENANT],
  ]);
  readonly opens = new Map<string, number>();
  async find(eventId: string): Promise<PartnerEventOwner | undefined> {
    if (eventId === BROKEN_E) throw new Error('core-svc sale config 503');
    const promoterId = this.owners.get(eventId);
    const opensAtMs = this.opens.get(eventId);
    return promoterId ? { promoterId, ...(opensAtMs !== undefined ? { opensAtMs } : {}) } : undefined;
  }
}

class FakeGold implements PartnerSalesGoldSource {
  readonly reports = new Map<string, PartnerSalesGoldRow>();
  reads = 0;
  failing = false;
  async salesReport(eventId: string): Promise<PartnerSalesGoldRow | null> {
    this.reads += 1;
    if (this.failing) throw new PartnerGoldFailure();
    return this.reports.get(eventId) ?? null;
  }
}

class FakeClosedCases implements ClosedFraudCases {
  cases: FraudCaseRecord[] = [];
  calls = 0;
  async listClosed(eventId: string): Promise<readonly FraudCaseRecord[]> {
    this.calls += 1;
    return this.cases.filter((c) => c.eventId === eventId);
  }
}

const REPORT: PartnerSalesGoldRow = {
  eventId: E,
  soldSeats: 2_400,
  soldOutAtMs: Date.parse('2026-10-24T12:09:00.000Z'),
  byTier: [
    { tier: 'R', tierName: 'R석', seatCount: 600, rank: 1, soldSeats: 600, refundedSeats: 24, salesAmount: 66_000_000, soldOutAtMs: Date.parse('2026-10-24T12:00:00.000Z'), soldOut: { minute: 12 } },
    { tier: 'S', tierName: 'S석', seatCount: 1_800, rank: 2, soldSeats: 900, refundedSeats: 41, salesAmount: 72_000_000, soldOutAtMs: null, soldOut: { isUnknown: true } },
  ],
  salesCurve: [
    { section: 'R1', minuteFrom: 0, minuteTo: 9, soldSeats: 35, merged: false },
    { section: 'S1', minuteFrom: 10, minuteTo: 19, soldSeats: 4, merged: true },
  ],
  refunds: { count: 112, amount: 2_684_000 },
  edition: 'FINAL',
  closedAtMs: Date.parse('2026-10-26T01:00:00.000Z'),
  isQualityOk: true,
  seatCount: 2_400,
  stages: [{ stage: 'WANTED', count: 11_482 }, { stage: 'ADMITTED', count: 8_960 }, { stage: 'FIRST_HOLD' }],
  tierPace: [
    { tier: 'S', points: [{ minuteTo: 20, soldSeats: 410 }] },
    { tier: 'R', points: [{ minuteTo: 10, soldSeats: 210 }, { minuteTo: 30, soldSeats: 600 }] },
  ],
};

function member(accountId: string, appealResult: 'ACCEPTED' | 'REJECTED' | 'NOT_REQUESTED'): FraudCaseRecord['members'][number] {
  return { accountId, ticketCount: 1, signals: [], addedBy: 'SYSTEM', removedAtMs: null, appealResult, appealDueAtMs: null, lockExpiresAtMs: null };
}

function actionEvent(ticketIds: readonly string[], action: 'CANCEL_TICKETS' | 'RESTRICT'): FraudCaseRecord['events'][number] {
  return {
    seq: 1,
    kind: 'ACTION_EXECUTED',
    actorId: null,
    note: null,
    detail: { action, results: ticketIds.map((ticketId) => ({ ticketId, outcome: 'ACCEPTED' })), targets: [] },
    occurredAtMs: NOW - 3_600_000,
  };
}

function fraudCase(i: number, reasonCategory: FraudReasonCategory, o: { events?: FraudCaseRecord['events']; members?: FraudCaseRecord['members'] } = {}): FraudCaseRecord {
  return {
    caseId: `case-${String(i).padStart(2, '0')}`,
    eventId: E,
    clusterId: `cluster-${i}`,
    status: 'ACTIONED',
    reasonCategory,
    assigneeId: 'admin-1',
    cancelDeadlineAtMs: NOW,
    appealDueAtMs: null,
    approvalId: null,
    investigatorOpinion: null,
    outcomeLabel: 'BOT',
    version: 1,
    createdAtMs: NOW - 7_200_000,
    closedAtMs: NOW - 3_600_000,
    members: o.members ?? [],
    events: o.events ?? [],
  };
}

/** 14건: 자동화 6 · 1인 한도 5 · 대기열·보안문자·명의대여 각 1(작은 칸 셋은 '그 밖' 3) */
function closedCases(): FraudCaseRecord[] {
  const out: FraudCaseRecord[] = [];
  for (let i = 0; i < 6; i += 1) out.push(fraudCase(i, 'MACRO_BOT', { events: [actionEvent([`t-${i}`], 'CANCEL_TICKETS')], members: [member(`acct-${i}`, i < 4 ? 'ACCEPTED' : 'REJECTED')] }));
  for (let i = 0; i < 5; i += 1)
    out.push(
      fraudCase(10 + i, 'LIMIT_EVASION', {
        events: [actionEvent([], 'RESTRICT')],
        members: i < 4 ? [member(`acct-${10 + i}`, 'REJECTED')] : [],
      }),
    );
  out.push(fraudCase(20, 'QUEUE_BYPASS'));
  out.push(fraudCase(21, 'CAPTCHA_BYPASS'));
  out.push(fraudCase(22, 'ACCOUNT_LENDING'));
  return out;
}

const identity = new FakeIdentity();
const gold = new FakeGold();
const cases = new FakeClosedCases();
const owners = new FakeOwners();
let svc: Awaited<ReturnType<typeof createService>>;
let noCases: Awaited<ReturnType<typeof createService>>;
let noOwners: Awaited<ReturnType<typeof createService>>;

beforeAll(async () => {
  svc = await createService({
    name: 'ops-svc-partner-reports',
    module: AppModule.register({ memory: true, partnerReports: { source: gold, owners, cases, now: () => NOW } }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW }),
    logDestination: quiet(),
    adminAuthz: identity,
  });
  noCases = await createService({
    name: 'ops-svc-partner-reports-no-cases',
    module: AppModule.register({ memory: true, partnerReports: { source: gold, owners, now: () => NOW } }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW }),
    logDestination: quiet(),
    adminAuthz: identity,
  });
  noOwners = await createService({
    name: 'ops-svc-partner-reports-no-owners',
    module: AppModule.register({ memory: true, partnerReports: { source: gold, cases, now: () => NOW } }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW }),
    logDestination: quiet(),
    adminAuthz: identity,
  });
});
afterAll(async () => {
  await svc?.close();
  await noCases?.close();
  await noOwners?.close();
});
beforeEach(() => {
  gold.reports.clear();
  gold.reads = 0;
  gold.failing = false;
  cases.cases = closedCases();
  cases.calls = 0;
  gold.reports.set(E, REPORT);
  owners.opens.set(E, NOW - 2 * 3_600_000);
  owners.opens.set(OTHER_E, NOW - 2 * 3_600_000);
});

const get = (path: string, who: Record<string, string>, on = svc) => on.http.inject({ method: 'GET', url: `/v1/partner/events/${path}`, headers: who });
const json = (r: { payload: string }) => JSON.parse(r.payload) as Record<string, any>;

describe('SCR-027 파트너 판매 요약(GET /v1/partner/events/{eventId}/report)', () => {
  test('FR-068 소속 파트너 두 역할은 200·no-store·계약 모양이고 gold의 등급·곡선·환불을 그대로 옮긴다 [ASVS v5.0.0-8.2.3] [ASVS v5.0.0-14.2.6] [ASVS v5.0.0-15.3.1]', async () => {
    for (const role of ['partner_admin', 'partner_member'] as const) {
      const r = await get(`${E}/report`, identity.partner(TENANT, role));
      expect(r.statusCode, `${role} ${r.payload}`).toBe(200);
      expect(r.headers['cache-control']).toBe('no-store');
      const body = json(r);
      expect(GetPartnerEventReportResponse.safeParse(body).success).toBe(true);
      expect(body).toEqual({
        eventId: E,
        soldSeats: 2_400,
        soldOutAt: '2026-10-24T12:09:00.000Z',
        byTier: [
          { tier: 'R', tierName: 'R석', seatCount: 600, soldSeats: 600, refundedSeats: 24, salesAmount: 66_000_000, soldOutAt: '2026-10-24T12:00:00.000Z' },
          { tier: 'S', tierName: 'S석', seatCount: 1_800, soldSeats: 900, refundedSeats: 41, salesAmount: 72_000_000 },
        ],
        salesCurve: [
          { section: 'R1', minuteFrom: 0, minuteTo: 9, soldSeats: 35, merged: false },
          { section: 'S1', minuteFrom: 10, minuteTo: 19, soldSeats: 4, merged: true },
        ],
        refunds: { count: 112, amount: 2_684_000 },
        recommendations: [],
        edition: 'FINAL',
        closedAt: '2026-10-26T01:00:00.000Z',
        seatCount: 2_400,
        wantedPeople: 11_482,
        stages: [{ stage: 'WANTED', count: 11_482 }, { stage: 'ADMITTED', count: 8_960 }, { stage: 'FIRST_HOLD' }],
        tierPace: [
          { tier: 'R', tierName: 'R석', seatCount: 600, soldOutMinute: 12, points: [{ minuteTo: 10, soldSeats: 210 }, { minuteTo: 30, soldSeats: 600 }] },
          { tier: 'S', tierName: 'S석', seatCount: 1_800, isSoldOutUnknown: true, points: [{ minuteTo: 20, soldSeats: 410 }] },
        ],
        partnerRecommendations: [],
      });
    }
    expect(gold.reads).toBe(2);
  });

  test('FR-068 A-T12 다른 파트너 회차는 403(이름 없는 Problem)이고 gold를 읽지 않으며, 없는 회차는 404다 [ASVS v5.0.0-8.2.2] [ASVS v5.0.0-8.4.1] [ASVS v5.0.0-8.3.3]', async () => {
    const forbidden = await get(`${OTHER_E}/report`, identity.partner(TENANT));
    expect(forbidden.statusCode).toBe(403);
    expect(json(forbidden).type).toBe('about:blank');
    const missing = await get(`${MISSING_E}/report`, identity.partner(TENANT));
    expect(missing.statusCode).toBe(404);
    expect(json(missing)).toMatchObject({ type: 'https://peaket.example/problems/not-found', title: '찾을 수 없습니다' });
    expect(gold.reads).toBe(0);
  });

  test('FR-068 A-T12 ③ 마감(R1) 전(파트너 골드에 행이 없음)은 404이고, gold를 읽지 못하면 503 dependency-unavailable·Retry-After 60이다', async () => {
    gold.reports.clear();
    const beforeClose = await get(`${E}/report`, identity.partner(TENANT));
    expect(beforeClose.statusCode).toBe(404);
    expect(json(beforeClose).type).toBe('https://peaket.example/problems/sales-report-not-ready');

    gold.failing = true;
    const down = await get(`${E}/report`, identity.partner(TENANT));
    expect(down.statusCode).toBe(503);
    expect(down.headers['retry-after']).toBe('60');
    expect(json(down)).toMatchObject({ type: 'https://peaket.example/problems/dependency-unavailable' });
  });

  test('FR-068 소속 확인 실패·테넌트 없는 세션·소속 확인 원천 없음은 503 authz-unavailable, 관제 세션은 401이다', async () => {
    const broken = await get(`${BROKEN_E}/report`, identity.partner(TENANT));
    expect(broken.statusCode).toBe(503);
    expect(json(broken).type).toMatch(/\/authz-unavailable$/);
    const noTenant = await get(`${E}/report`, identity.partner(undefined));
    expect(noTenant.statusCode).toBe(503);
    const unwired = await get(`${E}/report`, identity.partner(TENANT), noOwners);
    expect(unwired.statusCode).toBe(503);
    for (const role of ['viewer', 'commander'] as const) expect((await get(`${E}/report`, identity.ops(role))).statusCode, role).toBe(401);
  });
});

describe('SCR-027 부정 예매 조치 집계(GET /v1/partner/events/{eventId}/fraud-report)', () => {
  test('FR-074 끝난 사건을 5건 미만 칸 합치기·2차 가림으로 집계하고 사람 단위 값은 싣지 않는다', async () => {
    for (const role of ['partner_admin', 'partner_member'] as const) {
      const r = await get(`${E}/fraud-report`, identity.partner(TENANT, role));
      expect(r.statusCode, `${role} ${r.payload}`).toBe(200);
      expect(r.headers['cache-control']).toBe('no-store');
      const body = json(r);
      expect(GetPartnerEventFraudReportResponse.safeParse(body).success).toBe(true);
      expect(body.eventId).toBe(E);
      expect(body.asOf).toBe('2026-10-25T21:00:00.000Z');
      expect(body.closedCaseCount).toEqual({ value: 14, suppressed: false });
      expect(body.cancelActionCount).toEqual({ value: 6, suppressed: false });
      expect(body.restrictActionCount).toEqual({ value: 5, suppressed: false });
      expect(body.cancelledTicketCount).toEqual({ value: 6, suppressed: false });
      expect(body.resoldAtFaceValueCount).toEqual({ value: 6, suppressed: false });
      const by = Object.fromEntries(body.byReasonCategory.map((x: { category: string; count: unknown }) => [x.category, x.count]));
      expect(by.MACRO_BOT).toEqual({ value: 6, suppressed: false });
      expect(by.LIMIT_EVASION).toEqual({ value: null, suppressed: true });
      expect(by.OTHER).toEqual({ value: null, suppressed: true });
      // 1~4건인 대기열·보안문자·명의대여는 '그 밖'으로 합쳐 응답에 칸이 없다(0건 칸만 0으로 보인다)
      expect(by.QUEUE_BYPASS).toBeUndefined();
      expect(by.CAPTCHA_BYPASS).toBeUndefined();
      expect(by.ACCOUNT_LENDING).toBeUndefined();
      expect(body.appealAcceptedRatio).toBe(0.4);
      for (const leaked of ['case-', 'acct-', 't-0', 'cluster-']) expect(r.payload).not.toContain(leaked);
    }
    expect(cases.calls).toBe(2);
  });

  test('FR-074 온세일 윈도우 전(판매 시작 + 1시간 전)은 404 fraud-report-not-ready고, 딱 1시간이 되면 집계를 준다', async () => {
    owners.opens.set(E, NOW - 3_600_000 + 1);
    const early = await get(`${E}/fraud-report`, identity.partner(TENANT));
    expect(early.statusCode).toBe(404);
    expect(json(early)).toMatchObject({ type: 'https://peaket.example/problems/fraud-report-not-ready', title: '부정 예매 리포트가 아직 없습니다' });
    expect(cases.calls).toBe(0);

    owners.opens.set(E, NOW - 3_600_000);
    const ready = await get(`${E}/fraud-report`, identity.partner(TENANT));
    expect(ready.statusCode).toBe(200);
    expect(json(ready).closedCaseCount).toEqual({ value: 14, suppressed: false });
  });

  test('FR-074 다른 파트너 회차는 403이고 사건을 읽지 않으며, 사건 저장소나 판매 시작 시각이 없으면 503이다 [ASVS v5.0.0-8.4.1]', async () => {
    const forbidden = await get(`${OTHER_E}/fraud-report`, identity.partner(TENANT));
    expect(forbidden.statusCode).toBe(403);
    expect(json(forbidden).type).toBe('about:blank');
    expect(cases.calls).toBe(0);

    const unwired = await get(`${E}/fraud-report`, identity.partner(TENANT), noCases);
    expect(unwired.statusCode).toBe(503);
    expect(json(unwired).type).toMatch(/\/dependency-unavailable$/);

    owners.opens.delete(E);
    const unknownOpen = await get(`${E}/fraud-report`, identity.partner(TENANT));
    expect(unknownOpen.statusCode).toBe(503);
    expect(unknownOpen.headers['retry-after']).toBe('60');
  });

  test('FR-074 야간 집계(gold)를 읽지 못해도 부정 예매 조치는 200이다(판매 요약과 원천이 다르다)', async () => {
    gold.failing = true;
    const r = await get(`${E}/fraud-report`, identity.partner(TENANT));
    expect(r.statusCode).toBe(200);
    expect(json(r).closedCaseCount).toEqual({ value: 14, suppressed: false });
    expect(gold.reads).toBe(0);
  });
});

describe('SCR-027 계산·원천 단위', () => {
  test('FR-074 기획사 집계는 06:00 KST 경계를 asOf로 쓰고, 빈 회차는 타일·범주 모두 0이다', () => {
    expect(new Date(lastFraudReportAsOfMs(NOW)).toISOString()).toBe('2026-10-25T21:00:00.000Z');
    expect(new Date(lastFraudReportAsOfMs(Date.parse('2026-10-25T20:59:59.999Z'))).toISOString()).toBe('2026-10-24T21:00:00.000Z');
    const empty = promoterFraudReportOf({ eventId: E, asOfMs: NOW, cases: [] });
    expect(empty.byReasonCategory.map((r) => [r.category, r.count])).toEqual([
      ['MACRO_BOT', { value: 0, suppressed: false }],
      ['QUEUE_BYPASS', { value: 0, suppressed: false }],
      ['CAPTCHA_BYPASS', { value: 0, suppressed: false }],
      ['ACCOUNT_LENDING', { value: 0, suppressed: false }],
      ['LIMIT_EVASION', { value: 0, suppressed: false }],
      ['OTHER', { value: 0, suppressed: false }],
    ]);
    expect(empty.appealAcceptedRatio).toBeNull();
  });

  test('FR-068 gold 한 줄을 계약 모양으로 옮기고, 64비트 정수·배열 tuple·null 시각을 읽는다', async () => {
    const mapped = salesReportOf(REPORT);
    expect(mapped.soldOutAt).toBe('2026-10-24T12:09:00.000Z');
    expect(mapped.byTier[1]!.soldOutAt).toBeUndefined();

    const seen: { url: string; init?: RequestInit }[] = [];
    const fakeFetch: typeof fetch = async (input, init) => {
      seen.push({ url: String(input), ...(init ? { init } : {}) });
      // 저장소처럼 질의가 고른 칸만 그 차례로 준다. 뷰에 있어도 고르지 않은 칸은 오지 않는다
      const tierLambda = /arrayMap\(t -> \((.*)\), by_tier\)/.exec(`${String(input)} ${String(init?.body)}`)?.[1] ?? '';
      const chosen = [...new Set([...tierLambda.matchAll(/t\.(\d+)/g)].map((m) => Number(m[1])))];
      const tierOf = (...cells: (string | number | null)[]) => chosen.map((n) => cells[n - 1]);
      const data = [
        {
          event_id: E,
          sold_seats: '2400',
          sold_out_ms: '1793002140000',
          by_tier: [tierOf('R', '600', '24', '66000000', null, 'R석', '600', 1, 12, 1), tierOf('S', '900', '41', '72000000', null, 'S석', '1800', 2, null, 1), tierOf('A', '10', '0', '500000', null, 'A석', '900', 3, null, 0)],
          sales_curve: [['R1', '0', '9', '35', '0']],
          refund_count: '112',
          refund_amount: '2684000',
          edition: 'OPEN',
          closed_ms: '1793005740000',
          quality_ok: 1,
          seat_count: '2400',
          stages: [[1, 'WANTED', '11482'], [3, 'FIRST_HOLD', null]],
          tier_pace: [['R', [[10, '210'], [30, '600']]]],
        },
      ];
      return new Response(JSON.stringify({ data }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const ch = new ClickHousePartnerGold({ baseUrl: 'http://clickhouse.test:8123', user: 'an_partner_reader', fetch: fakeFetch });
    const row = await ch.salesReport(E);
    expect(row).toEqual({
      eventId: E,
      soldSeats: 2_400,
      soldOutAtMs: 1_793_002_140_000,
      byTier: [
        { tier: 'R', soldSeats: 600, refundedSeats: 24, salesAmount: 66_000_000, soldOutAtMs: null, tierName: 'R석', seatCount: 600, rank: 1, soldOut: { minute: 12 } },
        { tier: 'S', soldSeats: 900, refundedSeats: 41, salesAmount: 72_000_000, soldOutAtMs: null, tierName: 'S석', seatCount: 1_800, rank: 2, soldOut: { isUnknown: false } },
        { tier: 'A', soldSeats: 10, refundedSeats: 0, salesAmount: 500_000, soldOutAtMs: null, tierName: 'A석', seatCount: 900, rank: 3, soldOut: { isUnknown: true } },
      ],
      salesCurve: [{ section: 'R1', minuteFrom: 0, minuteTo: 9, soldSeats: 35, merged: false }],
      refunds: { count: 112, amount: 2_684_000 },
      edition: 'OPEN',
      closedAtMs: 1_793_005_740_000,
      isQualityOk: true,
      seatCount: 2_400,
      stages: [{ stage: 'WANTED', count: 11_482 }, { stage: 'FIRST_HOLD' }],
      tierPace: [{ tier: 'R', points: [{ minuteTo: 10, soldSeats: 210 }, { minuteTo: 30, soldSeats: 600 }] }],
    });
    expect(seen).toHaveLength(1);
    for (const call of seen) {
      const u = new URL(call.url);
      expect(u.searchParams.get('param_event_id')).toBe(E);
      expect(u.searchParams.get('max_execution_time')).toBe('10');
      expect(u.pathname).toBe('/');
      expect(new Headers(call.init?.headers).get('authorization')).toMatch(/^Basic /);
    }
    const noRows: typeof fetch = async () => new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
    const empty = new ClickHousePartnerGold({ baseUrl: 'http://clickhouse.test:8123', fetch: noRows });
    expect(await empty.salesReport(E)).toBeNull();

    const failing: typeof fetch = async () => new Response('nope', { status: 500 });
    const bad = new ClickHousePartnerGold({ baseUrl: 'http://clickhouse.test:8123', fetch: failing });
    await expect(bad.salesReport(E)).rejects.toBeInstanceOf(PartnerGoldFailure);
  });
});
