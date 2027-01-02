// 공연 리포트의 절(F-04-25, ADR-0703): 지표 뷰 한 줄 → 계약 EventReport → 내려받는 Markdown.
// 정본: docs/features/analytics.md §8.2, data/models/metrics/mtr_event_report.sql(튜플의 칸 차례), openapi EventReport.
// 가짜는 ClickHouse HTTP의 답뿐이다. 뷰의 숫자 자체는 data/tests_int/test_stage_flow.py가 실제 ClickHouse에서 본다.
import { readFileSync } from 'node:fs';
import { GetOpsEventReportResponse } from '@peaket/contracts/openapi/ops';
import { describe, expect, test } from 'vitest';
import { commandLabel, ClickHouseReportSource, GenerateEventReports, MemoryReportSource, MemoryReportStore, NO_DECISIONS, storedReportOf, TIMELINE_LIMIT, type ReportExtras, type TimelineLine, type TimelineQuery } from '../src/modules/reports/index.js';
import { csCaseLabel, journeyLabel } from '../src/modules/reports/domain/report-section-markdown.js';
import { EVENT_A, payloadOf, T0 } from './decision-support.js';

const HOUR = 3_600_000;

/** 뷰 한 줄. 64비트 수는 글자로 온다 */
const ROW = {
  event_id: EVENT_A, stage: 'R3', generated_ms: String(T0), metrics: [], rule_checks: [], quality_coverage_ok: 1, quality_coverage_detail: '',
  breakdowns: [
    ['payment_failure_share', 'CARD_DECLINED', 0.75, 3, 4, '4', null, null, null, 1],
    ['payment_failure_share', 'NEW_REASON', 0.25, 1, 4, '4', null, null, null, 1],
    ['pg_approval_rate', 'TOSS', 0.9, 90, 100, '100', null, null, null, 1],
    ['pg_latency_p99_ms', 'TOSS', 2000, null, null, '100', null, null, null, 1],
    ['refunds', 'SELF', 135000, 2, null, '2', null, null, null, 1],
    ['auto_assignment_share', 'FIRST', 1, 5, 5, '5', null, null, null, 1],
    ['error_budget_used', 'payment_confirm', 3, 3, 1, '1000', null, null, null, 1],
    ['error_budget_used', 'queue_entry', 0.4, 2, 5, '10000', null, null, null, 1],
    ['cs_count', 'INQUIRY', 2, null, null, '2', null, null, null, 1],
    ['cs_count', 'TICKET_NOT_ISSUED', 5, null, null, '5', null, null, null, 1],
  ],
  stage_flow: [
    ['STAGE', 'ENTERED', 1, '200', 1, '0', '0'], ['STAGE', 'ADMITTED', 2, '100', 1, '0', '0'], ['STAGE', 'FIRST_HOLD', 3, null, 0, '0', '0'], ['STAGE', 'APPROVED', 5, '40', 1, '1200', '40'],
    ['FILTERED', 'SEAT_CONFLICT', 3, null, 0, '0', '0'], ['FILTERED', 'BOT_ORDER', 6, '2', 1, '0', '0'],
  ],
  minute_flow: [[0, '50', '10', '3', null, 1], [61, '150', '90', '37', '12', 0]],
  // 매진된 등급, 매진되지 않은 등급, 유보석 기록이 없어 셀 수 없는 등급, 이 칸이 생기기 전의 판
  sales_curve: [['R', 'R석', 1, '40', 12, [[0, '10'], [12, '40']], 1], ['S', '', 2, '60', null, [], 1], ['A', '', 3, '80', null, [], 0], ['B', '', 4, '80', null, []]],
  contention: [['R', 'R석', 1, 0, '20', '5']],
  fraud: ['1', '3', '1', '0', '2', '4'],
  diffs: ['0', '-1500', 0.0005, '0'],
  bot: [['SESSION', '100', 1], ['SESSION_UNLINKED', '3', 1], ['POST_LABEL_BOT', '1', 1], ['SHADOW_COMPARED', '0', 0], ['SHADOW_DISAGREED', '0', 0], ['APPEAL_OPENED', '3', 1], ['APPEAL_DECIDED', '2', 1], ['APPEAL_UPHELD', '1', 1]],
  quality_notes: ['봇 판정과 이어지지 않은 구매 세션 3 / 100'],
};

const EXTRAS: ReportExtras = {
  missedBots: { reviewedCount: 200, targetCount: 200, missedBotRate: 0.02, ci95Low: 0.008, ci95High: 0.05 },
  timeline: {
    lines: [
      { kind: 'ALERT', at: '2026-12-01T11:03:00.000Z', severity: 'SEV1', title: '결제 | <b>지연</b>', endedAt: '2026-12-01T11:20:00.000Z' },
      { kind: 'COMMAND', at: '2026-12-01T11:04:00.000Z', commandId: '0194f041-0000-7000-8000-0000000000d1', commandType: 'KILL_SWITCH', stage: 'ACKED', actorRole: 'SYSTEM' },
    ],
    isTruncated: false,
  },
};

async function reportOf(row: object, extras: ReportExtras = EXTRAS) {
  const source = new ClickHouseReportSource({ baseUrl: 'http://clickhouse.test:8123', fetch: async () => new Response(JSON.stringify({ data: [row] }), { headers: { 'content-type': 'application/json' } }) });
  const payload = await source.current(EVENT_A);
  return storedReportOf(payload!, [], extras);
}

describe('공연 리포트의 절(analytics §8.2)', () => {
  test('A-T28 ④ F-04-25 뷰의 절이 계약의 칸이 되고, 원천이 없는 단계는 0이 아니라 수가 없다', async () => {
    const { report } = await reportOf(ROW);
    expect(GetOpsEventReportResponse.safeParse(report).success).toBe(true);
    expect(report.stageFlow).toEqual([
      { kind: 'STAGE', line: 'ENTERED', count: 200, isCounted: true },
      { kind: 'STAGE', line: 'ADMITTED', count: 100, isCounted: true },
      { kind: 'STAGE', line: 'FIRST_HOLD', isCounted: false },
      { kind: 'STAGE', line: 'APPROVED', count: 40, isCounted: true, averageSeconds: 30 },
      { kind: 'FILTERED', line: 'SEAT_CONFLICT', isCounted: false },
      { kind: 'FILTERED', line: 'BOT_ORDER', count: 2, isCounted: true },
    ]);
    expect(report.minuteFlow?.[0]).toEqual({ minute: 0, entries: 50, admissions: 10, approvals: 3, isChallengeHidden: true });
    expect(report.salesCurve?.[0]).not.toHaveProperty('isSoldOutUnknown');
    expect(report.salesCurve?.slice(1)).toEqual([
      { tier: 'S', seats: 60, isSoldOutUnknown: false, points: [] },
      { tier: 'A', seats: 80, isSoldOutUnknown: true, points: [] },
      { tier: 'B', seats: 80, isSoldOutUnknown: true, points: [] },
    ]);
    expect(report.paymentProviders).toEqual([{ pg: 'TOSS', approvalRate: 0.9, approvedCount: 90, attemptCount: 100, p99Ms: 2000 }]);
    expect(report.refunds).toEqual([{ route: 'SELF', count: 2, amount: 135_000 }]);
    expect(report.appeals).toEqual({ openedCount: 3, decidedCount: 2, upheldCount: 1 });
  });

  test('A-T28 ④ 운영 기록이 실리지 않은 회차의 이의는 0건이라고 적지 않고 아직 셀 수 없다고 적는다(ADR-0703 결정 2)', async () => {
    const bot = (ROW.bot as [string, number | string, number][]).map(([line, n, ok]) => [line, n, line.startsWith('APPEAL_') ? 0 : ok]);
    const { report, markdown } = await reportOf({ ...ROW, bot });
    expect(report).not.toHaveProperty('appeals');
    expect(report).not.toHaveProperty('csCases');
    expect(markdown).toContain('추가 검증 이의: 아직 셀 수 없습니다');
    expect(markdown).toContain('### 고객센터에 열린 일\n\n아직 셀 수 없습니다.');
  });

  test('A-T28 ⑨ 단계별 목표는 팬이 겪는 차례로, 고객센터의 일은 많은 차례로 싣고, 목표를 놓친 단계를 글로 말한다(ADR-0726)', async () => {
    const { report, markdown } = await reportOf(ROW);
    expect(report.stageTargets).toEqual([
      { journey: 'queue_entry', requestCount: 10_000, failedCount: 2, target: 0.9995, budgetUsed: 0.4 },
      { journey: 'payment_confirm', requestCount: 1_000, failedCount: 3, target: 0.999, budgetUsed: 3 },
    ]);
    expect(report.csCases).toEqual([{ kind: 'TICKET_NOT_ISSUED', count: 5 }, { kind: 'INQUIRY', count: 2 }]);
    for (const text of ['| 대기열 진입 | 10,000 | 2 | 99.95% | 40% |', '| 결제 확정 | 1,000 | 3 | 99.9% | 300% (목표를 놓침) |', '| 결제 뒤 미발권 | 5 |', '| 문의 | 2 |']) expect(markdown, text).toContain(text);

    const empty = await reportOf({ ...ROW, breakdowns: [] });
    expect([empty.report.stageTargets, empty.report.csCases]).toEqual([[], []]);
    expect(empty.markdown).toContain('이 회차의 기록이 없습니다.');
    expect(empty.markdown).toContain('이 회차로 열린 일이 없습니다.');
  });

  test('ADR-0726 고객센터 일과 단계의 이름은 관제 콘솔의 이름표와 같다', () => {
    const namesIn = (file: string) => [...readFileSync(new URL(`../../../apps/console-host/src/${file}`, import.meta.url), 'utf8').matchAll(/^ {2}([A-Za-z_]+): '([^']+)',$/gm)].map(([, key, name]) => [key!, name!] as const);
    const [cases, journeys] = [namesIn('entities/cs-case/kind-label.ts'), namesIn('shared/config/journeys.ts')];
    expect([cases.length > 25, journeys.length]).toEqual([true, 7]);
    expect(cases.map(([kind]) => csCaseLabel(kind))).toEqual(cases.map(([, name]) => name));
    expect(journeys.map(([journey]) => journeyLabel(journey))).toEqual(journeys.map(([, name]) => name));
  });

  test('C-11 ADR-0703 실시간 숫자·정산서와의 차이 네 칸을 싣고, 견주지 못한 칸은 비운다', async () => {
    expect((await reportOf(ROW)).report.quality).toEqual({ coverageOk: true, realtimeDiffSeats: 0, realtimeDiffSalesWon: -1500, realtimeDiffFunnelRatio: 0.0005, settlementDiffWon: 0, notes: ['봇 판정과 이어지지 않은 구매 세션 3 / 100'] });
    const early = await reportOf({ ...ROW, stage: 'R1', diffs: ['0', '0', 0, null] });
    expect(early.report.quality).not.toHaveProperty('settlementDiffWon');
    expect(early.markdown).toContain('정산서와의 차이: 견주지 않음');
  });

  test('FR-049 F-04-25 봇 회고는 표본 추정과 사후 라벨을 함께 싣고, 돌리지 않은 그림자 판은 칸이 없다', async () => {
    const { report } = await reportOf(ROW);
    expect(report.botReview).toEqual({ reviewedCount: 200, targetCount: 200, missedBotRate: 0.02, ci95Low: 0.008, ci95High: 0.05, postLabelBotSessions: 1, unlinkedSessions: 3, totalSessions: 100 });
  });

  test('F-04-25 Markdown에는 절이 사람의 말로 들어가고 코드 이름과 원시 HTML이 없다 [ASVS v5.0.0-1.3.5]', async () => {
    const { markdown } = await reportOf({ ...ROW, metrics: [], rule_checks: [] });
    for (const text of ['## 어디서 얼마나 걸렀나', '| 첫 좌석 잡기 | 셀 수 없음 | — | — | — |', '| 입장 | 100 | 50% | 100 | — |', '| 0분 | 50 | 10 | 3 | 5 미만 |', '| R석 | 40 | 25% | 25% | 100% | 100% | 12분 |', '| 카드사 거절 | 3 | 75% |', '| 그 밖 | 1 | 25% |', '명령 · 판매 일시정지 · 적용됨', '놓친 봇 비율(추정): 2%, 95% 구간 0.8%~5%', '비용은 클라우드 청구 자료를 아직 받지 않아']) {
      expect(markdown, text).toContain(text);
    }
    expect(markdown).not.toMatch(/CARD_DECLINED|NEW_REASON|KILL_SWITCH|FIRST_HOLD|<b>/);
  });

  test('F-04-25 명령 이름은 관제 콘솔의 이름표와 같다', () => {
    const labels = readFileSync(new URL('../../../apps/console-host/src/entities/command/model/labels.ts', import.meta.url), 'utf8');
    const names = [...labels.slice(labels.indexOf('const TYPE_LABELS'), labels.indexOf('} as const')).matchAll(/^ {2}([A-Z_]+): '([^']+)',$/gm)];
    expect(names.length).toBeGreaterThan(15);
    for (const [, type, name] of names) expect(commandLabel(type)).toBe(name);
  });

  test('F-04-25 절이 없던 때의 판은 옛 모양 그대로다', () => {
    const old = storedReportOf(payloadOf(EVENT_A, 'R1'));
    expect(old.report).not.toHaveProperty('stageFlow');
    expect(old.markdown).not.toContain('어디서 얼마나 걸렀나');
  });
});

describe('판을 만들 때 더하는 기록(C-10)', () => {
  const opensAtMs = T0 - 10 * HOUR;
  const world = (o: { lines?: number; timelineDown?: boolean } = {}) => {
    const asked: TimelineQuery[] = [];
    const store = new MemoryReportStore();
    const source = new MemoryReportSource({ runs: { [EVENT_A]: [{ stage: 'R0', runId: 'r', result: 'DONE', finishedAtMs: T0, qualityFailed: [] }] }, current: { [EVENT_A]: { ...payloadOf(EVENT_A, 'R0'), sections: { stageFlow: [], minuteFlow: [], salesCurve: [], seatContention: [], breakdowns: [], counts: [], qualityNotes: [] } } } });
    const line: TimelineLine = { kind: 'ALERT', at: new Date(opensAtMs).toISOString(), severity: 'SEV2', title: '느린 결제' };
    const generate = new GenerateEventReports({
      source, store, decisions: NO_DECISIONS, log: { warn: () => undefined },
      events: { get: async () => ({ opensAtMs, saleEndsAtMs: T0, entryOpensAtMs: null, entryClosedAtMs: null }) },
      missedBots: { missedBots: async () => undefined },
      timeline: {
        between: async (q) => {
          asked.push(q);
          if (o.timelineDown) throw new Error('db down');
          return Array.from({ length: o.lines ?? 1 }, () => line);
        },
      },
    });
    return { asked, store, generate };
  };

  test('C-10 F-04-25 시간순 기록은 오픈 1시간 앞부터 판을 만든 때까지이고, 줄이 넘치면 잘랐다고 남긴다', async () => {
    const w = world({ lines: TIMELINE_LIMIT + 1 });
    expect(await w.generate.runOnce(T0)).toEqual({ made: 1, failed: 0 });
    expect(w.asked).toEqual([{ eventId: EVENT_A, fromMs: opensAtMs - HOUR, toMs: T0, limit: TIMELINE_LIMIT + 1 }]);
    const { report } = (await w.store.get(EVENT_A, 'R0'))!;
    expect(report.timeline).toHaveLength(TIMELINE_LIMIT);
    expect(report.timelineTruncated).toBe(true);
  });

  test('C-10 F-04-25 기록을 읽지 못하면 빈 채로 굳히지 않고 다음 바퀴로 미룬다', async () => {
    const w = world({ timelineDown: true });
    expect(await w.generate.runOnce(T0)).toEqual({ made: 0, failed: 1 });
    expect(await w.store.get(EVENT_A, 'R0')).toBeNull();
  });
});
