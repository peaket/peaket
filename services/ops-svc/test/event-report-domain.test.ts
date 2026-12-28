// F-04-21 관제 공연 리포트 도메인(A-T20 ①, docs/features/analytics.md §8.1~§8.3·§16,
// docs/review/plans/F-04-21.md §0·§4.2·§5.1). 마감 실행 결과와 저장된 리포트 스냅샷을 계약 모양으로 옮기고,
// Markdown을 서버가 만든 값만으로 그리며 원시 HTML·개인 단위 값을 싣지 않는지 본다.
// 구현 전 기준 트리에서는 reports 모듈이 없으므로 동적 import가 undefined가 되고 단언이 실패한다.
import 'reflect-metadata';
import { beforeAll, describe, expect, test } from 'vitest';

type ReportsModule = {
  readonly REPORT_STAGES: readonly string[];
  summaryOf(i: {
    eventId: string;
    stage: string;
    runs: readonly Record<string, unknown>[];
    stored: Record<string, unknown> | null;
  }): Record<string, any>;
  eventReportOf(payload: Record<string, any>): Record<string, any>;
  storedReportOf(payload: Record<string, any>): Record<string, any>;
  markdownOf(report: Record<string, any>): string;
};

let reports: ReportsModule | undefined;

beforeAll(async () => {
  const spec = '../src/modules/reports/index.js';
  try {
    reports = (await import(/* @vite-ignore */ spec)) as ReportsModule;
  } catch {
    reports = undefined;
  }
});

const api = (): ReportsModule => {
  expect(reports, 'reports 모듈이 아직 없다').toBeDefined();
  return reports!;
};

const E = '0194f041-0000-7000-8000-0000000000e1';
const T = Date.parse('2026-10-26T03:00:00.000Z');
const iso = (ms: number) => new Date(ms).toISOString();

function run(stage: string, result: 'DONE' | 'FAILED' | 'TIMEOUT', atMs: number, qualityFailed: readonly string[] = []): Record<string, unknown> {
  return { stage, runId: `${stage}-${result}-${atMs}`, result, finishedAtMs: atMs, qualityFailed };
}

function payload(over: Record<string, any> = {}): Record<string, any> {
  return {
    eventId: E,
    stage: 'R1',
    generatedAtMs: T,
    metrics: [
      {
        name: '판매 좌석',
        value: 2_400,
        numerator: 2_400,
        denominator: 3_000,
        sampleSize: 2_400,
        baselineMedian: 2_300,
        baselineQ1: 2_100,
        baselineQ3: 2_500,
        final: true,
        accountId: 'acct-leak',
        pid: 'pid-leak',
        deviceId: 'device-leak',
        rowId: 'row-leak',
        seatId: 'seat-leak',
        ticketId: 'ticket-leak',
        journeyId: 'journey-leak',
      },
      { name: '봇 점유율', value: 0.04, final: true },
    ],
    ruleChecks: [
      { rule: 'RULE_HIT', verdict: 'HIT', decisionId: 'dec-1', accountId: 'acct-leak' },
      { rule: 'RULE_HOLD', verdict: 'HOLD', deferReason: 'QUALITY_FAILED' },
      { rule: 'RULE_MISS', verdict: 'MISS' },
      { rule: 'RULE_NO_BASELINE', verdict: 'HOLD', deferReason: 'NO_BASELINE' },
      { rule: 'RULE_SAMPLE', verdict: 'HOLD', deferReason: 'SAMPLE_TOO_SMALL' },
    ],
    quality: { coverageOk: true, accountId: 'acct-leak' },
    ...over,
  };
}

function stored(report: Record<string, any>, stage = report.stage): Record<string, any> {
  return { eventId: E, stage, generatedAtMs: T, report, markdown: `# ${E} ${stage} 리포트` };
}

const FORBIDDEN_KEYS = new Set(['accountId', 'pid', 'deviceId', 'journeyId', 'seatId', 'ticketId', 'rowId', 'orderId']);
const FORBIDDEN_VALUES = ['acct-leak', 'pid-leak', 'device-leak', 'journey-leak', 'seat-leak', 'ticket-leak', 'row-leak'];

function objectKeys(value: unknown, out: string[] = []): string[] {
  if (Array.isArray(value)) {
    for (const v of value) objectKeys(v, out);
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      out.push(k);
      objectKeys(v, out);
    }
  }
  return out;
}

describe('F-04-21 A-T20 ① 리포트 도메인', () => {
  test('A-T20 ① 마감 실행은 R0~R3 네 단계이고 리포트의 단계 이름을 계약 값으로 옮긴다', () => {
    const r = api();
    expect(r.REPORT_STAGES).toEqual(['R0', 'R1', 'R2', 'R3']);
    for (const stage of r.REPORT_STAGES) {
      const report = r.eventReportOf(payload({ stage }));
      expect(report.stage, stage).toBe(stage);
      expect(report.eventId).toBe(E);
      expect(report.generatedAt).toBe(iso(T));
    }
  });

  test('A-T20 ① R0 잠정 리포트의 지표는 모두 final=false이고 R1 이상은 원천의 final을 지킨다', () => {
    const r = api();
    const r0 = r.eventReportOf(payload({ stage: 'R0' }));
    expect(r0.metrics.every((m: { final?: boolean }) => m.final === false)).toBe(true);
    const r1 = r.eventReportOf(payload({ stage: 'R1' }));
    expect(r1.metrics.map((m: { final?: boolean }) => m.final)).toEqual([true, true]);
  });

  test('A-T20 ① 지표·규칙 판정·데이터 품질을 계약 칸으로 옮기고 원천에 없는 칸은 싣지 않는다', () => {
    const r = api();
    expect(r.eventReportOf(payload())).toEqual({
      eventId: E,
      stage: 'R1',
      generatedAt: iso(T),
      metrics: [
        {
          name: '판매 좌석',
          value: 2_400,
          numerator: 2_400,
          denominator: 3_000,
          sampleSize: 2_400,
          baselineMedian: 2_300,
          baselineQ1: 2_100,
          baselineQ3: 2_500,
          final: true,
        },
        { name: '봇 점유율', value: 0.04, final: true },
      ],
      ruleChecks: [
        { rule: 'RULE_HIT', verdict: 'TRIGGERED', decisionId: 'dec-1' },
        { rule: 'RULE_HOLD', verdict: 'DEFERRED', deferReason: 'QUALITY_FAILED' },
        { rule: 'RULE_MISS', verdict: 'NOT_TRIGGERED' },
        { rule: 'RULE_NO_BASELINE', verdict: 'DEFERRED' },
        { rule: 'RULE_SAMPLE', verdict: 'DEFERRED', deferReason: 'SAMPLE_TOO_SMALL' },
      ],
      quality: { coverageOk: true },
    });
  });

  test('SCR-029 지표의 목표는 회차 전체를 재는 규칙의 기준을 뒤집은 값이고, 경계는 안 걸림과 구간을 함께 준다', () => {
    const r = api();
    const view = r.eventReportOf(
      payload({
        metrics: ['admission_to_purchase_rate', 'tier_sold_out_gap', 'hold_conflict_rate', 'cost_per_1000'].map((name) => ({ name, value: 1, final: true })),
        ruleChecks: [
          { rule: 'admission_to_purchase_rate', verdict: 'MISS', borderline: true, metric: 'admission_to_purchase_rate', threshold: '< 0.83', value: 0.82, ciLow: 0.8, ciHigh: 0.84 },
          { rule: 'tier_sold_out_gap', verdict: 'MISS', metric: 'tier_sold_out_gap', threshold: '>= 0.3' },
          { rule: 'hold_conflict_rate', verdict: 'MISS', metric: 'hold_conflict_rate', dimension: 'PICK', threshold: '> 0.5' },
          { rule: 'cost_per_1000', verdict: 'MISS', metric: 'cost_per_1000', threshold: '> 1.3 × 같은 규모 중앙값' },
        ],
      }),
    );
    expect(view.metrics.map((m: { target?: string }) => m.target)).toEqual(['>= 0.83', '< 0.3', undefined, undefined]);
    expect(view.ruleChecks[0]).toEqual({
      rule: 'admission_to_purchase_rate', verdict: 'NOT_TRIGGERED', borderline: true, metric: 'admission_to_purchase_rate', threshold: '< 0.83', value: 0.82, ciLow: 0.8, ciHigh: 0.84,
    });
    expect(r.markdownOf(view)).toMatch(/\| admission_to_purchase_rate \| 경계 \|/);
  });

  test('A-T17 채울 수 없어 빠진 채 마감한 구간은 리포트 JSON과 Markdown에 커버리지 실패로 적힌다', () => {
    const r = api();
    const coverageDetail = '채울 수 없는 빈 구간 1개: trade.orders/3 11~12';
    const view = r.eventReportOf(payload({ quality: { coverageOk: false, coverageDetail } }));
    expect(view.quality).toEqual({ coverageOk: false, coverageDetail });
    expect(r.markdownOf(view)).toContain(`- 커버리지: 실패 (${coverageDetail})`);
  });

  test('A-T20 ① 마감 실행의 최신 결과와 스냅샷 유무로 DONE·DELAYED·PENDING을 가른다', () => {
    const r = api();
    const done = r.eventReportOf(payload({ stage: 'R0' }));
    const storedR0 = stored(done, 'R0');
    const runs = [
      run('R0', 'DONE', T, []),
      run('R1', 'DONE', T + 1_000, []),
      run('R1', 'FAILED', T + 2_000, ['coverage']),
      run('R2', 'DONE', T + 3_000, []),
      run('R2', 'TIMEOUT', T + 4_000, []),
    ];

    expect(r.summaryOf({ eventId: E, stage: 'R0', runs, stored: storedR0 })).toMatchObject({
      eventId: E,
      stage: 'R0',
      status: 'DONE',
      closedAt: iso(T),
      qualityPassed: true,
      rulesTriggered: 1,
      rulesDeferred: 3,
    });
    expect(r.summaryOf({ eventId: E, stage: 'R1', runs, stored: storedR0 })).toMatchObject({
      status: 'DELAYED',
      closedAt: iso(T + 1_000),
      qualityPassed: false,
      rulesTriggered: 1,
      rulesDeferred: 3,
    });
    expect(r.summaryOf({ eventId: E, stage: 'R2', runs, stored: storedR0 })).toMatchObject({
      status: 'DELAYED',
      closedAt: iso(T + 3_000),
      qualityPassed: true,
      rulesTriggered: 1,
      rulesDeferred: 3,
    });
    expect(r.summaryOf({ eventId: E, stage: 'R3', runs, stored: null })).toEqual({ eventId: E, stage: 'R3', status: 'PENDING' });
    expect(r.summaryOf({ eventId: E, stage: 'R0', runs, stored: null })).toMatchObject({
      status: 'DELAYED',
      closedAt: iso(T),
      qualityPassed: true,
    });
    expect(r.summaryOf({ eventId: E, stage: 'R0', runs, stored: null }).rulesTriggered).toBeUndefined();
  });

  test('A-T20 ① 저장 리포트는 같은 JSON과 Markdown을 함께 두어 API가 다시 계산하지 않게 한다', () => {
    const r = api();
    const out = r.storedReportOf(payload());
    expect(out.report).toEqual(r.eventReportOf(payload()));
    expect(out.markdown).toBe(r.markdownOf(out.report));
    expect(out.generatedAtMs).toBe(T);
    expect(out.eventId).toBe(E);
    expect(out.stage).toBe('R1');
  });

  test('Markdown은 회차·단계·지표·규칙 판정·데이터 품질을 담고 원시 HTML을 그리지 않는다 [ASVS v5.0.0-1.3.5] [ASVS v5.0.0-1.1.2]', () => {
    const r = api();
    const report = r.eventReportOf(
      payload({
        metrics: [
          { name: '<script>alert(1)</script>', value: 1, final: true },
          { name: '<img src=x onerror=alert(1)>', value: 2, final: true },
        ],
        ruleChecks: [{ rule: '<b>RULE_HIT</b>', verdict: 'HIT' }],
      }),
    );
    const md = r.markdownOf(report);
    expect(md).toContain(`# ${E} R1 리포트`);
    expect(md).toContain('지표');
    expect(md).toContain('규칙 판정');
    expect(md).toContain('데이터 품질');
    expect(md).not.toMatch(/<script|<img|onerror=/i);
  });

  test('리포트·요약·Markdown에는 계정·pid·기기 가명·행 단위 값이 없다', () => {
    const r = api();
    const report = r.eventReportOf(payload());
    const out = r.storedReportOf(payload());
    const summary = r.summaryOf({ eventId: E, stage: 'R0', runs: [run('R0', 'DONE', T)], stored: stored(report, 'R0') });
    for (const value of [report, out, summary]) {
      for (const key of objectKeys(value)) expect(FORBIDDEN_KEYS.has(key), key).toBe(false);
      const text = JSON.stringify(value);
      for (const marker of FORBIDDEN_VALUES) expect(text, marker).not.toContain(marker);
    }
    const md = r.markdownOf(report);
    for (const marker of FORBIDDEN_VALUES) expect(md, marker).not.toContain(marker);
  });
});
