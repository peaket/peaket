// close-runner 단위 시험(F-04-6 빠른 길). 실제 ClickHouse·dbt를 쓰는 끝까지 시험은 data/tests_int/test_close_runner.py다.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { reconcile, reconcileRun } from '../src/accuracy.js';
import { ClickHouseError, type ClickHouse } from '../src/clickhouse.js';
import { checkVars, type DbtExec, factsArgs, metricsArgs, swapArgs } from '../src/dbt.js';
import { loadIntakeDir, REF_MAX_BYTES } from '../src/intake.js';
import { SALES_METRICS, TELEMETRY_METRICS } from '../src/coverage.js';
import { compareRealtime, realtimeRun } from '../src/realtime-diff.js';
import { runTask } from '../src/runner.js';
import { nextBusinessDay10Kst, parseHolidayCalendar, planTasks, stageTimes } from '../src/schedule.js';
import { statisticsFromEnv, type CloseStatistics } from '../src/statistics.js';

const E = '0b5e2f3c-1d2e-4f5a-8b6c-7d8e9f0a1b2c';
const R = '1c6f3a4d-2e3f-4a5b-9c7d-8e9f0a1b2c3d';
const kst = (s: string) => new Date(`${s}+09:00`);

describe('마감 단계 예정 시각(analytics §4.2)', () => {
  it('OPS-240 ① R0는 오픈 + 90분, R1은 오픈 다음 영업일 10시, R2는 오픈 + 7일, R3는 공연 다음 영업일 10시다', () => {
    // 금요일 11시 오픈, 공연은 120일 뒤(화요일)
    const t = stageTimes({ eventId: E, openAt: kst('2026-03-06T11:00:00'), startsAt: kst('2026-07-04T19:00:00') }, new Set());
    expect(t.R0.toISOString()).toBe(kst('2026-03-06T12:30:00').toISOString());
    expect(t.R1.toISOString()).toBe(kst('2026-03-09T10:00:00').toISOString());
    expect(t.R2.toISOString()).toBe(kst('2026-03-13T11:00:00').toISOString());
    // 7월 4일은 토요일 → 다음 영업일 월요일 7월 6일 10시
    expect(t.R3.toISOString()).toBe(kst('2026-07-06T10:00:00').toISOString());
  });

  it('OPS-240 ② 공휴일 파일의 날은 영업일에서 빠진다(payment·settlement와 같은 달력 꼴)', () => {
    const holidays = parseHolidayCalendar('{ "holidays": ["2026-03-09"] }');
    expect(nextBusinessDay10Kst(kst('2026-03-06T11:00:00'), holidays).toISOString()).toBe(kst('2026-03-10T10:00:00').toISOString());
    expect(() => parseHolidayCalendar('["2026-3-9"]')).toThrow();
  });

  it('OPS-240 ③ 할 일: 예정이 지난 가장 높은 단계가 완료보다 높으면 그 단계, R2 뒤 R3 전이면 하루 한 번 매일 쌓기, 오래된 예정부터 [ASVS v5.0.0-2.3.1]', () => {
    const a = { eventId: 'a', openAt: kst('2026-03-06T11:00:00'), startsAt: kst('2026-07-04T19:00:00') };
    const b = { eventId: 'b', openAt: kst('2026-03-02T11:00:00'), startsAt: kst('2026-03-05T19:00:00') };
    const now = kst('2026-03-20T09:00:00');
    const tasks = planTasks([a, b], new Map([['a', { completed: 'R1', lastDaily: null }]]), now, new Set());
    // b는 공연이 오픈 뒤 7일 안이라 R3가 R2보다 먼저 지나 R3, a는 R2
    expect(tasks.map((t) => [t.eventId, t.stage, t.kind])).toEqual([['b', 'R3', 'STAGE'], ['a', 'R2', 'STAGE']]);
    const daily = planTasks([a], new Map([['a', { completed: 'R2', lastDaily: '2026-03-19' }]]), now, new Set());
    expect(daily.map((t) => [t.stage, t.kind])).toEqual([['R2', 'DAILY']]);
    expect(planTasks([a], new Map([['a', { completed: 'R2', lastDaily: '2026-03-20' }]]), now, new Set())).toEqual([]);
    expect(planTasks([a], new Map([['a', { completed: 'R3', lastDaily: null }]]), kst('2026-07-07T09:00:00'), new Set())).toEqual([]);
  });
});

describe('dbt 부르기(ASVS 1.2.5)', () => {
  it('ASVS 1.2.5 ① 고정 인자 목록이고 회차·판 ID는 소문자 UUID, 단계는 R0~R3, 품질 지표 코드는 소문자·숫자·밑줄만 [ASVS v5.0.0-1.2.4]', () => {
    expect(factsArgs({ event_id: E, run_id: R, stage: 'R1' }).slice(0, 3)).toEqual(['build', '--exclude', 'path:models/metrics']);
    expect(metricsArgs({ event_id: E, run_id: R, stage: 'R3', quality_failed: ['sales_amount'] }).slice(0, 3)).toEqual(['build', '--select', 'path:models/metrics']);
    expect(swapArgs(E, R)[0]).toBe('run-operation');
    expect(() => checkVars({ event_id: `${E}'; DROP TABLE x`, run_id: R, stage: 'R1' })).toThrow();
    expect(() => checkVars({ event_id: E, run_id: R, stage: 'R9' as 'R1' })).toThrow();
    expect(() => checkVars({ event_id: E, run_id: R, stage: 'R3', quality_failed: ['a b'] })).toThrow();
    expect(() => checkVars({ event_id: E, run_id: R, stage: 'R3', carry_run: R })).toThrow();
    expect(() => checkVars({ event_id: E, run_id: R, stage: 'R3', holidays: ['2026-3-1'] })).toThrow();
    expect(factsArgs({ event_id: E, run_id: R, stage: 'R1', holidays: ['2026-03-10'] }).at(-1)).toContain('"holidays":["2026-03-10"]');
  });
});

describe('R3 정산 대조(analytics §7 정확성(돈))', () => {
  it('A-T9 ① 결제사별 판매 대금과 환급 합이 정산서와 같으면 실패 없음', () => {
    expect(reconcile(new Map([['TOSS', 300_000], ['PORTONE', 100_000]]), 50_000, [{ pg: 'TOSS', sales: 300_000, refund: 50_000 }, { pg: 'PORTONE', sales: 100_000, refund: 0 }])).toEqual({ failed: [], detail: '정산서와 0원 차이', settlementWon: 0 });
  });

  it('A-T9 ② 1원 차이면 판매 금액 판정을 보류하고, 환급이 다르면 환불도, 정산서가 없으면 둘 다', () => {
    const r = reconcile(new Map([['TOSS', 300_001]]), 0, [{ pg: 'TOSS', sales: 300_000, refund: 0 }]);
    expect(r.failed).toEqual(['sales_amount']);
    expect(r.settlementWon).toBe(1);
    expect(r.detail).toContain('300001');
    expect(reconcile(new Map([['TOSS', 1]]), 10, [{ pg: 'TOSS', sales: 1, refund: 0 }]).failed).toEqual(['refunds']);
    expect(reconcile(new Map(), 0, []).failed).toEqual(['sales_amount', 'refunds']);
  });
});

/** 질의를 기록하고 정해 둔 답을 주는 가짜 ClickHouse */
function fakeCh(answer: (sql: string) => unknown[] = () => []) {
  const inserts: { table: string; body: string; settings?: Record<string, string | number> }[] = [];
  const queries: string[] = [];
  const ch: ClickHouse = {
    async query<T>(sql: string) {
      queries.push(sql);
      return answer(sql) as T[];
    },
    async command(sql: string) {
      queries.push(sql);
    },
    async insertJsonEachRow(table, body, settings) {
      if (table === 'bronze.brz_ref_event' && body.includes('"bad"')) throw new ClickHouseError(500, 117, 'Code: 117. DB::Exception: Unknown field');
      inserts.push({ table, body, ...(settings ? { settings } : {}) });
      return body.trim().split('\n').length;
    },
  };
  return { ch, inserts, queries };
}

describe('한 회차 처리(analytics §4.1·§4.2)', () => {
  const task = { eventId: E, stage: 'R3' as const, kind: 'STAGE' as const, due: new Date() };
  it('A-T7 ① dbt가 실패하면 판을 바꾸지 않고(바꾸기 호출 없음) 실행 기록에 FAILED를 남긴다 [ASVS v5.0.0-2.3.3]', async () => {
    const { ch, inserts } = fakeCh();
    const calls: string[][] = [];
    const dbt: DbtExec = async (args) => {
      calls.push([...args]);
      return { code: 1, tail: 'Database Error in model fct_sales_daily', timedOut: false };
    };
    const out = await runTask({ ch, dbt, now: () => new Date('2026-07-06T01:05:00Z'), newRunId: () => R, holidays: new Set(), log: () => {} }, task, null, null);
    expect(out.result).toBe('FAILED');
    expect(calls).toHaveLength(1);
    expect(calls.some((c) => c[0] === 'run-operation')).toBe(false);
    expect(JSON.parse(inserts.find((i) => i.table === 'gold.close_run_log')!.body)).toMatchObject({ event_id: E, run_id: R, stage: 'R3', result: 'FAILED' });
  });

  it('A-T17 그 회차의 Kafka 위치에 빈 구간이 있으면 dbt를 부르지 않고 보류하며, 토픽·파티션·구간을 실행 기록에 남긴다. 압축 토픽(설정)은 보지 않는다', async () => {
    const asked: string[] = [];
    const { ch, inserts } = fakeCh((sql) => {
      asked.push(sql);
      if (sql.includes('GROUP BY topic, partition')) return [{ topic: 'trade.orders', partition: 3, first: '10', last: '40' }];
      if (sql.includes('leadInFrame')) return Array.from({ length: 7 }, (_, i) => ({ a: String(11 + i * 3), b: String(12 + i * 3), unfillable: 0 }));
      return [];
    });
    const calls: string[][] = [];
    const dbt: DbtExec = async (args) => {
      calls.push([...args]);
      return { code: 0, tail: '', timedOut: false };
    };
    const out = await runTask({ ch, dbt, now: () => new Date('2026-07-06T01:05:00Z'), newRunId: () => R, holidays: new Set(), log: () => {} }, task, null, null);
    expect(out).toMatchObject({ result: 'FAILED', detail: '마감 보류: 적재에 빈 구간 7개(trade.orders/3 11~12, trade.orders/3 14~15, trade.orders/3 17~18, trade.orders/3 20~21, trade.orders/3 23~24 …). 다시 적재하면 다음 실행이 이어 간다' });
    expect(calls).toEqual([]);
    expect(JSON.parse(inserts.find((i) => i.table === 'gold.close_run_log')!.body)).toMatchObject({ result: 'FAILED', detail: out.detail });
    expect(asked.join('\n')).not.toContain('brz_setting_changed');
  });

  it('A-T17 원본 보관 7일이 지나 채울 수 없는 구간만 남으면 마감하고, 빠진 구간과 판정을 보류할 판매 지표를 지표 빌드·실행 기록에 넘긴다. 채울 수 있는 구간이 하나라도 있으면 보류한다', async () => {
    const lost = { a: '11', b: '12', unfillable: 1 };
    const run = async (gaps: readonly Record<string, unknown>[], topic = 'trade.orders') => {
      const { ch, inserts } = fakeCh((sql) => {
        if (sql.includes('GROUP BY topic, partition')) return [{ topic, partition: 3, first: '10', last: '40', seen: '1' }];
        return sql.includes('leadInFrame') ? [...gaps] : [];
      });
      const calls: string[][] = [];
      const dbt: DbtExec = async (args) => {
        calls.push([...args]);
        return { code: 0, tail: '', timedOut: false };
      };
      const out = await runTask({ ch, dbt, now: () => new Date('2026-07-06T01:05:00Z'), newRunId: () => R, holidays: new Set(), log: () => {} }, { ...task, stage: 'R1' }, null, null);
      return { out, calls, log: JSON.parse(inserts.find((i) => i.table === 'gold.close_run_log')!.body) as { detail: string; quality_failed: string[] } };
    };
    const closed = await run([lost]);
    expect(closed.out.result).toBe('DONE');
    expect(closed.calls.map((c) => c[0])).toEqual(['build', 'build', 'run-operation']);
    const vars = JSON.parse(closed.calls[1]!.at(-1)!) as { coverage_failed: { affects: string[]; count: number; ranges: string }; quality_failed: string[] };
    expect(vars.coverage_failed).toEqual({ affects: [...SALES_METRICS], count: 1, ranges: 'trade.orders/3 11~12' });
    expect(closed.log.detail).toContain('채울 수 없는 빈 구간 1개(trade.orders/3 11~12)');
    expect(closed.log.quality_failed).toEqual(expect.arrayContaining(['sold_seats', 'sales_amount', 'sale_rate_60m']));

    const telemetry = await run([lost], 'telemetry.queue');
    const t = JSON.parse(telemetry.calls[1]!.at(-1)!) as { coverage_failed: { affects: string[] } };
    expect(t.coverage_failed.affects).toEqual([...TELEMETRY_METRICS]);

    const mixed = await run([{ a: '20', b: '20', unfillable: 0 }, lost]);
    expect(mixed.out).toMatchObject({ result: 'FAILED', detail: '마감 보류: 적재에 빈 구간 1개(trade.orders/3 20~20). 다시 적재하면 다음 실행이 이어 간다' });
    expect(mixed.calls).toEqual([]);
  });

  it('A-T17 [ASVS v5.0.0-1.2.5] 빠진 구간의 글과 지표 코드는 정해진 글자만 dbt에 넘긴다', () => {
    const v = { event_id: E, run_id: R, stage: 'R1' as const };
    const ok = { affects: ['sold_seats'], count: 1, ranges: 'trade.orders/3 11~12' };
    expect(checkVars({ ...v, coverage_failed: ok }).coverage_failed).toEqual(ok);
    for (const bad of [{ ...ok, ranges: "x' OR 1=1" }, { ...ok, ranges: '' }, { ...ok, affects: ["a'b"] }, { ...ok, count: 0 }]) expect(() => checkVars({ ...v, coverage_failed: bad })).toThrow();
  });

  it('A-T9 F-04-23 상점마다 따로 나온 정산서를 결제사로 더해 견준다(일반·에스크로·현장 단말기)', async () => {
    const stores = [{ pg: 'TOSS', sales: 300_000, refund: 0 }, { pg: 'TOSS', sales: 50_000, refund: 5_000 }, { pg: 'PORTONE', sales: 100_000, refund: 0 }];
    expect(reconcile(new Map([['TOSS', 350_000], ['PORTONE', 100_000]]), 5_000, stores)).toEqual({ failed: [], detail: '정산서와 0원 차이', settlementWon: 0 });
    // 매표소 매출이 골드에 빠지면 1원까지 드러난다
    expect(reconcile(new Map([['TOSS', 300_000], ['PORTONE', 100_000]]), 5_000, stores).failed).toEqual(['sales_amount']);
    // 마지막 판본은 상점마다 고른다. 결제사로만 묶으면 한 상점의 정산서가 통째로 빠진다
    const { ch, queries } = fakeCh(() => []);
    await reconcileRun(ch, E, R);
    expect(queries.find((q) => q.includes('stg_settlement_event'))).toMatch(/GROUP BY pg, pg_store$/);
  });

  it('A-T9 ③ R3는 사실 빌드 뒤 정산 대조를 하고 어긋난 지표 코드를 지표 빌드의 quality_failed로 넘긴 뒤 판을 바꾼다, R2 판이 있으면 온세일을 옮기고 앞 판에서 80일 앞의 날을 잇는다', async () => {
    const { ch } = fakeCh((sql) => {
      if (sql.includes('FROM gold.fct_sales_daily')) return [{ pg: 'TOSS', amount: '300001' }];
      if (sql.includes('FROM gold.fct_refund_daily')) return [{ amount: '0' }];
      if (sql.includes('stg_settlement_event')) return [{ pg: 'TOSS', sales: '300000', refund: '0' }];
      // 이 시험은 정산 대조(A-T9)를 본다. 실시간 대조(A-T8)가 끼지 않게 실시간 표와 골드가 같은 값을 돌려준다(빈 답은 fail-closed로 보류 코드를 더한다)
      if (sql.includes('rt.v_cumulative')) {
        return [
          { metric: 'sold_seats', dim: '', value: '2' },
          { metric: 'sales_amount', dim: '', value: '200000' },
          { metric: 'funnel_admitted', dim: '', value: '100000' },
          { metric: 'funnel_first_hold', dim: '', value: '90000' },
          { metric: 'funnel_payment_accepted', dim: '', value: '81000' },
          { metric: 'funnel_approved', dim: '', value: '80000' },
          { metric: 'funnel_issued', dim: '', value: '80000' },
        ];
      }
      // R2 판이 있는 마감은 구매 단계를 다시 견주지 않고 R2의 기록을 읽는다
      if (sql.includes('close_run_log')) return [{ quality_failed: [] }];
      if (/FROM\s+gold\.fct_event_summary/.test(sql)) return [{ sold_seats: '2', sales_amount: '200000' }];
      if (/FROM\s+gold\.fct_funnel_cohort/.test(sql)) return [{ admitted: '100000', first_hold: '90000', payment_accepted: '81000', approved: '80000', issued: '80000' }];
      return [];
    });
    const calls: string[][] = [];
    const dbt: DbtExec = async (args) => {
      calls.push([...args]);
      return { code: 0, tail: '', timedOut: false };
    };
    const carry = '2d7a4b5e-3f4a-4b6c-8d8e-9f0a1b2c3d4e';
    const r2 = '3e8b5c6f-4a5b-4c7d-9e9f-0a1b2c3d4e5f';
    const out = await runTask({ ch, dbt, now: () => new Date('2026-07-06T01:05:00Z'), newRunId: () => R, holidays: new Set(), log: () => {} }, task, carry, r2);
    expect(out).toMatchObject({ result: 'DONE', qualityFailed: ['sales_amount'] });
    expect(calls.map((c) => c[0])).toEqual(['build', 'build', 'run-operation']);
    const facts = JSON.parse(calls[0]!.at(-1)!);
    expect(facts).toMatchObject({ event_id: E, run_id: R, stage: 'R3', onsale_run: r2, carry_run: carry, carry_before: '2026-04-17' });
    expect(JSON.parse(calls[1]!.at(-1)!).quality_failed).toEqual(['sales_amount']);
  });
});

describe('OPS-210 가명정보 처리 기록', () => {
  const stageTask = { eventId: E, stage: 'R2' as const, kind: 'STAGE' as const, due: new Date() };

  it('statisticsFromEnv는 ops-svc 내부 경로·토큰·본문을 보내고, 설정이 없으면 만들지 않는다', async () => {
    const seen: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      seen.push({ url: String(url), init: init ?? {} });
      return new Response(JSON.stringify({ accepted: true, duplicate: false }), { status: 202, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
    expect(statisticsFromEnv({}, fetchImpl)).toBeUndefined();
    const s = statisticsFromEnv({ PEAKET_OPS_HTTP_URL: 'http://ops-svc:3000', PEAKET_INTERNAL_TOKEN: 'internal-test' }, fetchImpl)!;
    await s.record({ eventId: E, stage: 'R1', runId: R, processedAt: new Date('2026-07-06T01:05:00Z'), sourceLoadedAt: null });
    expect(seen).toHaveLength(1);
    expect(seen[0]!.url).toBe(`http://ops-svc:3000/internal/v1/ops/pseudonymization-log`);
    expect(seen[0]!.init.method).toBe('POST');
    const headers = new Headers(seen[0]!.init.headers);
    expect(headers.get('x-peaket-internal-token')).toBe('internal-test');
    expect(JSON.parse(String(seen[0]!.init.body))).toEqual({
      eventKey: `close-stat:${E}:R1:${R}`,
      eventId: E,
      stage: 'R1',
      runId: R,
      processedAt: '2026-07-06T01:05:00.000Z',
      sourceLoadedAt: null,
    });
  });

  it('OPS-210 ④ [ASVS v5.0.0-16.2.1] 사실·지표 빌드 뒤·판 바꾸기 전에 회차·단계·판·실버 적재 시각을 한 번 기록한다', async () => {
    const silverAt = Date.parse('2026-07-05T00:00:00Z');
    const { ch } = fakeCh((sql) => (sql.includes("merge('silver'") ? [{ at: String(silverAt) }] : []));
    const order: string[] = [];
    const dbt: DbtExec = async (args) => {
      order.push(args[0]!);
      return { code: 0, tail: '', timedOut: false };
    };
    const statistics: CloseStatistics = {
      async record(i) {
        order.push('statistics');
        expect(i).toMatchObject({ eventId: E, stage: 'R2', runId: R, sourceLoadedAt: new Date(silverAt) });
      },
    };
    const out = await runTask({ ch, dbt, now: () => new Date('2026-07-06T01:05:00Z'), newRunId: () => R, holidays: new Set(), log: () => {}, statistics }, stageTask, null, null);
    expect(out.result).toBe('DONE');
    expect(order).toEqual(['build', 'build', 'statistics', 'run-operation']);
  });

  it('기록이 실패하면 판을 바꾸지 않고 FAILED로 남겨 다음 실행이 다시 시도한다', async () => {
    const { ch, inserts } = fakeCh();
    const calls: string[][] = [];
    const dbt: DbtExec = async (args) => {
      calls.push([...args]);
      return { code: 0, tail: '', timedOut: false };
    };
    const statistics: CloseStatistics = {
      async record() {
        throw new Error('ops-svc 503');
      },
    };
    const out = await runTask({ ch, dbt, now: () => new Date('2026-07-06T01:05:00Z'), newRunId: () => R, holidays: new Set(), log: () => {}, statistics }, stageTask, null, null);
    expect(out.result).toBe('FAILED');
    expect(calls.map((c) => c[0])).toEqual(['build', 'build']);
    expect(JSON.parse(inserts.find((i) => i.table === 'gold.close_run_log')!.body)).toMatchObject({ result: 'FAILED', detail: expect.stringContaining('가명정보 처리 기록 실패') });
  });

  it('매일 쌓기(DAILY)는 같은 단계를 다시 만드는 일이라 기록을 더하지 않는다', async () => {
    const { ch } = fakeCh();
    const calls: string[][] = [];
    const dbt: DbtExec = async (args) => {
      calls.push([...args]);
      return { code: 0, tail: '', timedOut: false };
    };
    let recorded = 0;
    const statistics: CloseStatistics = {
      async record() {
        recorded += 1;
      },
    };
    const out = await runTask({ ch, dbt, now: () => new Date('2026-07-06T01:05:00Z'), newRunId: () => R, holidays: new Set(), log: () => {}, statistics }, { ...stageTask, kind: 'DAILY' }, null, null);
    expect(out.result).toBe('DONE');
    expect(recorded).toBe(0);
    expect(calls.map((c) => c[0])).toEqual(['build', 'build', 'run-operation']);
  });
});

describe('회차 기준 자료 파일 싣기(analytics §3.2)', () => {
  it('A-T34 ⑨ 유보석 기록 파일을 그 표에 싣는다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'intake-'));
    mkdirSync(join(dir, 'ref-reserved-seat'));
    const body = '{"event_id":"e1","revision":0,"tier_id":"","changed_at":"1970-01-01T00:00:00.000Z","change":0}\n';
    writeFileSync(join(dir, 'ref-reserved-seat', 'e1-r0.jsonl'), body);
    const { ch, inserts } = fakeCh(() => [{ n: '0' }]);
    expect((await loadIntakeDir(ch, dir)).map((o) => [o.path, o.result])).toEqual([['ref-reserved-seat/e1-r0.jsonl', 'LOADED']]);
    expect(inserts[0]).toMatchObject({ table: 'bronze.brz_ref_reserved_seat', body });
  });

  it('ASVS 5.2.1 ① 크기 상한·확장자를 넘기면 싣지 않고, 맞지 않는 줄이 있으면 파일 전체를 거절하며, 실은 파일은 다시 싣지 않는다 [ASVS v5.0.0-5.2.2]', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'intake-'));
    mkdirSync(join(dir, 'ref-event'));
    writeFileSync(join(dir, 'ref-event', 'a.json'), '{"event_id":"e1","open_at":"2026-03-06T02:00:00Z"}\n');
    writeFileSync(join(dir, 'ref-event', 'b.json'), '{"event_id":"e2","bad":1}\n');
    writeFileSync(join(dir, 'ref-event', 'c.csv'), 'x');
    const seen = new Set<string>();
    const { ch, inserts } = fakeCh((sql) => (sql.includes('brz_intake_log') && seen.size > 0 ? [{ n: '1' }] : [{ n: '0' }]));
    const first = await loadIntakeDir(ch, dir);
    expect(first.map((o) => [o.path, o.result, o.reason])).toEqual([
      ['ref-event/a.json', 'LOADED', ''],
      ['ref-event/b.json', 'REJECTED', 'CLICKHOUSE_117'],
      ['ref-event/c.csv', 'REJECTED', 'EXTENSION'],
    ]);
    expect(inserts.find((i) => i.table === 'bronze.brz_ref_event')!.settings).toMatchObject({ input_format_skip_unknown_fields: 0 });
    seen.add('a');
    const again = await loadIntakeDir(ch, dir);
    expect(again[0]).toMatchObject({ path: 'ref-event/a.json', result: 'SKIPPED' });
    expect(REF_MAX_BYTES).toBe(50 * 1024 * 1024);
  });

  it('C-T43 ⑫ ops-svc 수요 예측 파일(ops-forecast/)은 bronze.brz_ops_forecast에 모르는 칸 거절로 싣는다(ADR-0416)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'intake-'));
    mkdirSync(join(dir, 'ops-forecast'));
    const line = { event_id: 'e1', computed_at: '2026-03-06T01:30:00.000Z', basis: 'T_MINUS_30', subscriptions: 1000, ratio_median: 2, ratio_upper: 3, past_rounds: 0, expected_median: 2000, expected_upper: 3000, proposed_tier: 'SMALL' };
    writeFileSync(join(dir, 'ops-forecast', 'e1-1.jsonl'), `${JSON.stringify(line)}
`);
    const { ch, inserts } = fakeCh(() => [{ n: '0' }]);
    const out = await loadIntakeDir(ch, dir);
    expect(out.map((o) => [o.path, o.result])).toEqual([['ops-forecast/e1-1.jsonl', 'LOADED']]);
    const insert = inserts.find((i) => i.table === 'bronze.brz_ops_forecast')!;
    expect(JSON.parse(insert.body.trim())).toEqual(line);
    expect(insert.settings).toMatchObject({ input_format_skip_unknown_fields: 0, input_format_allow_errors_num: 0 });
  });

  it('LCH-330 ① ops-fraud-summary/의 fraudSummaryJsonLines camelCase JSON을 bronze.brz_ops_fraud_summary snake_case로 싣는다(ADR-0470)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'intake-'));
    mkdirSync(join(dir, 'ops-fraud-summary'));
    const lines = [
      { eventId: E, reasonCategory: 'MACRO_BOT', caseCount: 2, appealRequestedAccounts: 8, appealAcceptedAccounts: 3, objectionAcceptedAccounts: 1, actionedAccounts: 4, actionedTickets: 5 },
      { eventId: E, reasonCategory: 'OTHER', caseCount: 1, appealRequestedAccounts: 4, appealAcceptedAccounts: 1, objectionAcceptedAccounts: 0, actionedAccounts: 2, actionedTickets: 2 },
    ];
    writeFileSync(join(dir, 'ops-fraud-summary', 'a-empty.jsonl'), '\n\n');
    writeFileSync(join(dir, 'ops-fraud-summary', 'b-rows.jsonl'), `${lines.map((l) => JSON.stringify(l)).join('\n')}\n`);
    const { ch, inserts } = fakeCh(() => [{ n: '0' }]);
    const out = await loadIntakeDir(ch, dir);
    expect(out.map((o) => [o.path, o.result, o.rows])).toEqual([
      ['ops-fraud-summary/a-empty.jsonl', 'LOADED', 0],
      ['ops-fraud-summary/b-rows.jsonl', 'LOADED', 2],
    ]);
    const insert = inserts.find((i) => i.table === 'bronze.brz_ops_fraud_summary')!;
    expect(insert.body.trim().split('\n').map((l) => JSON.parse(l))).toEqual([
      { event_id: E, reason_category: 'MACRO_BOT', case_count: 2, appeal_requested_accounts: 8, appeal_accepted_accounts: 3, objection_accepted_accounts: 1, actioned_accounts: 4, actioned_tickets: 5 },
      { event_id: E, reason_category: 'OTHER', case_count: 1, appeal_requested_accounts: 4, appeal_accepted_accounts: 1, objection_accepted_accounts: 0, actioned_accounts: 2, actioned_tickets: 2 },
    ]);
    expect(insert.settings).toMatchObject({ input_format_skip_unknown_fields: 0, input_format_allow_errors_num: 0 });
  });

  it('LCH-330 ② ops-fraud-summary/에 모르는 칸·빠진 칸·모르는 사유 범주·잘못된 수·깨진 JSON 줄이 있으면 파일 전체를 거절한다(ADR-0470)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'intake-'));
    mkdirSync(join(dir, 'ops-fraud-summary'));
    const valid = { eventId: E, reasonCategory: 'MACRO_BOT', caseCount: 1, appealRequestedAccounts: 5, appealAcceptedAccounts: 1, objectionAcceptedAccounts: 0, actionedAccounts: 1, actionedTickets: 1 };
    const { actionedTickets: _drop, ...missing } = valid;
    const cases: [string, string][] = [
      ['a-extra.jsonl', `${JSON.stringify({ ...valid, accountId: 'acct-1' })}\n`],
      ['b-missing.jsonl', `${JSON.stringify(missing)}\n`],
      ['c-reason.jsonl', `${JSON.stringify({ ...valid, reasonCategory: 'UNKNOWN' })}\n`],
      ['d-negative.jsonl', `${JSON.stringify({ ...valid, caseCount: -1 })}\n`],
      ['e-fraction.jsonl', `${JSON.stringify({ ...valid, appealRequestedAccounts: 1.5 })}\n`],
      ['f-string-count.jsonl', `${JSON.stringify({ ...valid, actionedAccounts: '1' })}\n`],
      ['g-broken.jsonl', `${JSON.stringify(valid)}\n{not-json\n`],
    ];
    for (const [name, body] of cases) writeFileSync(join(dir, 'ops-fraud-summary', name), body);
    const { ch, inserts } = fakeCh(() => [{ n: '0' }]);
    const out = await loadIntakeDir(ch, dir);
    expect(out.map((o) => [o.path, o.result, o.reason])).toEqual(cases.map(([name]) => [`ops-fraud-summary/${name}`, 'REJECTED', 'INVALID_ROW']));
    expect(inserts.filter((i) => i.table === 'bronze.brz_ops_fraud_summary')).toEqual([]);
    expect(inserts.filter((i) => i.table === 'bronze.brz_intake_log').every((i) => i.body.includes('"INVALID_ROW"'))).toBe(true);
  });
});

// A-T8(F-04-5 OPS-230 남은 몫): 마감마다 실시간 표(rt.v_cumulative)와 골드를 견줘 어긋난 퍼널 지표를 판정 보류로 넘긴다(analytics §4.4).
// 계획이 정한 모양: compareRealtime(rt, gold, tolerance = 0.001) → { failed, detail }. rt·gold는 rt.v_cumulative의 지표 이름(sold_seats·sales_amount·funnel_admitted …)을 키로 한 Map이다.
const counts = (o: Record<string, number>) => new Map(Object.entries(o));

describe('실시간 대비 대조(analytics §4.4, A-T8)', () => {
  const same = { sold_seats: 2, sales_amount: 200_000, funnel_admitted: 100_000, funnel_first_hold: 90_000, funnel_payment_accepted: 81_000, funnel_approved: 80_000, funnel_issued: 80_000 };

  it('A-T8 A-T18 R2 판을 옮긴 마감은 얼린 구매 단계를 실시간 표와 견주지 않고 R2의 결과를 잇는다. 판매 좌석과 금액은 계속 견준다', async () => {
    const ask = async (logs: unknown[], rtSold = '9') => {
      const { ch, queries } = fakeCh((sql) => {
        if (sql.includes('rt.v_cumulative')) return [{ metric: 'sold_seats', dim: '', value: rtSold }, { metric: 'sales_amount', dim: '', value: '90' }, { metric: 'funnel_admitted', dim: '', value: '500' }];
        if (sql.includes('fct_event_summary')) return [{ sold_seats: '9', sales_amount: '90' }];
        return sql.includes('close_run_log') ? logs : [];
      });
      return { out: await realtimeRun(ch, E, R, 'r2-run'), queries };
    };
    const clean = await ask([{ quality_failed: ['refunds'] }]);
    expect(clean.out.failed).toEqual([]);
    expect(clean.queries.some((q) => q.includes('fct_funnel_cohort'))).toBe(false);
    expect((await ask([{ quality_failed: ['stage_conversion'] }])).out.failed).toEqual(['stage_conversion']);
    expect((await ask([{ quality_failed: [] }], '8')).out.failed).toEqual(['sold_seats']);
    // R2의 기록이 없으면 견준 적이 없는 것이다
    expect((await ask([])).out.failed).toEqual(['admission_to_purchase_rate', 'stage_conversion']);
  });

  it('A-T8 ① 실시간 표의 입장이 골드보다 0.2% 적으면 그 퍼널 지표가 판정 보류 목록에 오르고, 0.1% 이내면 비어 있다', async () => {
        const miss = compareRealtime(counts({ ...same, funnel_admitted: 99_800 }), counts(same));
    expect(miss.failed).toEqual(['admission_to_purchase_rate']);
    expect(miss.detail).toContain('99800');
    expect(miss.detail).toContain('100000');
    expect(compareRealtime(counts({ ...same, funnel_admitted: 99_950 }), counts(same)).failed).toEqual([]);
    // 리포트에 싣는 차이는 기준을 넘지 않아도 그대로 넘긴다(ADR-0703)
    expect(compareRealtime(counts({ ...same, funnel_admitted: 99_950, sold_seats: (same.sold_seats ?? 0) + 2 }), counts(same)).diffs).toEqual({ seats: 2, sales_won: 0, funnel_ratio: 50 / 99_950 });
    expect(compareRealtime(counts(same), counts(same))).toMatchObject({ failed: [] });
  });

  // RV-02: 경계. 정본은 '0.1% 이내'라 정확히 0.1%는 통과, 넘으면 실패. 나누는 쪽(실시간·골드)에 기대지 않게 두 방향 모두에서 같은 답이 나오는 값만 쓴다
  it.each([
    ['정확히 0.1% 적다(rt 100,000 · 골드 100,100)', 100_000, 100_100, []],
    ['정확히 0.1% 많다(rt 100,100 · 골드 100,000)', 100_100, 100_000, []],
    ['0.1%를 조금 넘게 적다(rt 100,000 · 골드 100,150)', 100_000, 100_150, ['admission_to_purchase_rate']],
    ['실시간이 골드보다 0.2% 많다(rt 100,200 · 골드 100,000)', 100_200, 100_000, ['admission_to_purchase_rate']],
    ['실시간 키가 없다(골드 100,000)', undefined, 100_000, ['admission_to_purchase_rate']],
    ['골드 키가 없다(실시간 100,000)', 100_000, undefined, ['admission_to_purchase_rate']],
    ['둘 다 0이다', 0, 0, []],
    ['실시간 0 · 골드 5', 0, 5, ['admission_to_purchase_rate']],
    ['실시간 5 · 골드 0', 5, 0, ['admission_to_purchase_rate']],
  ] as const)('A-T8 ① 퍼널 경계: %s', async (_name, rtValue, goldValue, expected) => {
        const withValue = (base: Record<string, number>, v: number | undefined) => {
      const { funnel_admitted: _drop, ...rest } = base;
      return counts(v === undefined ? rest : { ...rest, funnel_admitted: v });
    };
    expect(compareRealtime(withValue(same, rtValue), withValue(same, goldValue)).failed).toEqual(expected);
  });

  it('A-T8 ① 허용 오차 인자를 주면 그 값으로 가르고, 퍼널 칸 둘이 함께 어긋나도 같은 지표 코드는 한 번만 오른다', async () => {
        expect(compareRealtime(counts({ ...same, funnel_admitted: 99_500 }), counts(same)).failed).toEqual(['admission_to_purchase_rate']);
    expect(compareRealtime(counts({ ...same, funnel_admitted: 99_500 }), counts(same), 0.01).failed).toEqual([]);
    // 승인 칸과 입장 칸이 모두 0.2% 어긋나도 전환율 지표 코드는 하나
    expect(compareRealtime(counts({ ...same, funnel_admitted: 99_800, funnel_approved: 79_840 }), counts(same)).failed).toEqual(['admission_to_purchase_rate']);
  });

  it('A-T8 ② 판매 좌석·판매 금액은 차이 0일 때만 통과한다(퍼널 허용 오차가 적용되지 않는다)', async () => {
        expect(compareRealtime(counts(same), counts(same)).failed).toEqual([]);
    expect(compareRealtime(counts({ ...same, sold_seats: 1 }), counts(same)).failed).toEqual(['sold_seats']);
    // 0.0001% 차이도 판매 금액은 통과하지 못한다
    expect(compareRealtime(counts({ ...same, sales_amount: 100_000_000 }), counts({ ...same, sales_amount: 100_000_001 })).failed).toEqual(['sales_amount']);
    // 1원 차이(금액이 작아도 0.1%와 무관하게 실패)
    expect(compareRealtime(counts(same), counts({ ...same, sales_amount: 200_001 })).failed).toEqual(['sales_amount']);
    // 판매 좌석은 같고 입장만 0.2% 적으면 판매 좌석은 목록에 없다(A-T8: 판매 좌석 차이는 0)
    expect(compareRealtime(counts({ ...same, funnel_admitted: 99_800 }), counts(same)).failed).not.toContain('sold_seats');
  });

  // 정본 metrics.yml 4번 stage_conversion(dims first_hold·payment_accepted·approved·issued)은 단계별 전환이라 첫 홀드·결제 접수·발권 칸이 어긋나면 그 코드가 판정 보류에 오른다
  it.each(['funnel_first_hold', 'funnel_payment_accepted', 'funnel_issued'] as const)('A-T8 ① %s가 골드보다 0.2% 적으면 단계별 전환 지표(stage_conversion)가 판정 보류에 오른다', (key) => {
    const rt = counts({ ...same, [key]: same[key] * 0.998 });
    const out = compareRealtime(rt, counts(same));
    expect(out.failed).toEqual(['stage_conversion']);
    expect(out.detail).toContain(key);
  });

  describe('마감 단계마다 대조해 dbt에 넘긴다', () => {
    const task = (stage: 'R0' | 'R1' | 'R2' | 'R3') => ({ eventId: E, stage, kind: 'STAGE' as const, due: new Date() });
    const goldCounts = { sold_seats: '2', sales_amount: '200000', admitted: '100000', first_hold: '90000', payment_accepted: '81000', approved: '80000', issued: '80000' };
    type RtMode = Record<string, number> | 'throws' | 'empty';
    // RV-04: 질의에 든 표 이름으로 갈라 준다. rt.v_cumulative는 { metric, dim, value }(뷰의 열), gold.fct_event_summary는 판매 좌석·금액, gold.fct_funnel_cohort는 퍼널 칸 합계(열 이름은
    // data/tests_int/test_metrics_rules.py의 system.columns 짝 단언이 진짜 표와 맞춘다). R3 정산 대조 질의도 표 이름으로 받고, 모르는 질의는 던진다(새 질의가 조용히 한 줄을 받지 않게)
    const answer = (rt: RtMode, settle: { sales: string; statement: string } = { sales: '300000', statement: '300000' }) => (sql: string): unknown[] => {
      if (sql.includes('rt.v_cumulative')) {
        if (rt === 'throws') throw new ClickHouseError(500, 159, 'Code: 159. DB::Exception: Timeout exceeded');
        if (rt === 'empty') return [];
        return Object.entries(rt).map(([metric, value]) => ({ metric, dim: '', value: String(value) }));
      }
      if (/FROM\s+gold\.fct_event_summary/.test(sql)) return [{ sold_seats: goldCounts.sold_seats, sales_amount: goldCounts.sales_amount }];
      if (/FROM\s+gold\.fct_funnel_cohort/.test(sql)) return [{ admitted: goldCounts.admitted, first_hold: goldCounts.first_hold, payment_accepted: goldCounts.payment_accepted, approved: goldCounts.approved, issued: goldCounts.issued }];
      if (sql.includes('FROM gold.fct_sales_daily')) return [{ pg: 'TOSS', amount: settle.sales }];
      if (sql.includes('FROM gold.fct_refund_daily')) return [{ amount: '0' }];
      if (sql.includes('stg_settlement_event')) return [{ pg: 'TOSS', sales: settle.statement, refund: '0' }];
      // 커버리지 대조(A-T17): 이 회차의 사건이 없으면 견줄 파티션이 없다
      if (sql.includes('GROUP BY topic, partition')) return [];
      throw new Error(`가짜 ClickHouse가 모르는 질의: ${sql.slice(0, 80)}`);
    };
    const run = async (stage: 'R0' | 'R1' | 'R2' | 'R3', rt: RtMode, settle?: { sales: string; statement: string }) => {
      const { ch, inserts } = fakeCh(answer(rt, settle));
      const calls: string[][] = [];
      const dbt: DbtExec = async (args) => {
        calls.push([...args]);
        return { code: 0, tail: '', timedOut: false };
      };
      const out = await runTask({ ch, dbt, now: () => new Date('2026-07-06T01:05:00Z'), newRunId: () => R, holidays: new Set(), log: () => {} }, task(stage), null, null);
      return { out, calls, inserts };
    };
    const qualityFailedOf = (calls: string[][]) => JSON.parse(calls[1]!.at(-1)!).quality_failed ?? [];

    it('A-T8 ③ R0·R1·R2마다 퍼널이 0.2% 누락이면 그 지표 코드를 이어 붙여 지표 빌드의 quality_failed로 넘기고 차이를 detail·실행 기록에 남긴다', async () => {
      for (const stage of ['R0', 'R1', 'R2'] as const) {
        const { out, calls, inserts } = await run(stage, { ...same, funnel_admitted: 99_800 });
        expect(calls.map((c) => c[0]), stage).toEqual(['build', 'build', 'run-operation']);
        expect(JSON.parse(calls[1]!.at(-1)!).quality_failed, stage).toEqual(['admission_to_purchase_rate']);
        expect(out, stage).toMatchObject({ result: 'DONE', qualityFailed: ['admission_to_purchase_rate'] });
        expect(out.detail, stage).toContain('99800');
        expect(out.detail, stage).toContain('100000');
        expect(JSON.parse(inserts.find((i) => i.table === 'gold.close_run_log')!.body)).toMatchObject({ quality_failed: ['admission_to_purchase_rate'] });
      }
    });

    it('A-T8 ③ 실시간 표와 골드가 같으면 quality_failed는 비어 있고 판은 바뀐다', async () => {
      const { out, calls } = await run('R1', same);
      expect(JSON.parse(calls[1]!.at(-1)!).quality_failed ?? []).toEqual([]);
      expect(out).toMatchObject({ result: 'DONE', qualityFailed: [] });
      expect(calls.at(-1)![0]).toBe('run-operation');
    });

    // RV-03 정본 빈칸(감독이 정함, 계획 웨이브 2 절 '### 3'의 '시험 리뷰 반영으로 정한 것')
    it('A-T8 ③ R3에서는 정산 대조의 실패 코드와 실시간 대조의 실패 코드를 이어 붙여(중복 없이) quality_failed로 넘긴다', async () => {
      // 정산서 대조: 판매 대금 300,001 대 300,000 → sales_amount. 실시간 대조: 입장 0.2% 누락 → admission_to_purchase_rate
      const concat = await run('R3', { ...same, funnel_admitted: 99_800 }, { sales: '300001', statement: '300000' });
      expect(concat.calls.map((c) => c[0])).toEqual(['build', 'build', 'run-operation']);
      expect(qualityFailedOf(concat.calls)).toEqual(['sales_amount', 'admission_to_purchase_rate']);
      expect(concat.out).toMatchObject({ result: 'DONE', qualityFailed: ['sales_amount', 'admission_to_purchase_rate'] });
      // 같은 코드가 양쪽에서 나와도 한 번(정산 sales_amount + 실시간 판매 금액 1원 차이 + 입장 누락)
      const dup = await run('R3', { ...same, sales_amount: 200_001, funnel_admitted: 99_800 }, { sales: '300001', statement: '300000' });
      expect(qualityFailedOf(dup.calls)).toEqual(['sales_amount', 'admission_to_purchase_rate']);
      // 정산서는 맞고 실시간만 어긋나면 실시간 몫만(정산 대조가 실시간 결과를 덮어쓰지도, 실시간이 정산 결과를 덮어쓰지도 않는다)
      const onlyRt = await run('R3', { ...same, funnel_admitted: 99_800 });
      expect(qualityFailedOf(onlyRt.calls)).toEqual(['admission_to_purchase_rate']);
      const onlySettle = await run('R3', same, { sales: '300001', statement: '300000' });
      expect(qualityFailedOf(onlySettle.calls)).toEqual(['sales_amount']);
    });

    it.each([
      ['읽기 실패', 'throws' as const, '읽기 실패'],
      ['0줄', 'empty' as const, '0줄'],
    ])('A-T8 ③ rt.v_cumulative %s이면 마감 실행은 멈추지 않고 대조 대상 지표 코드 전부를 판정 보류로 보내며 detail에 까닭을 남긴다(fail-closed)', async (_name, rt, reason) => {
      for (const stage of ['R1', 'R3'] as const) {
        const { out, calls, inserts } = await run(stage, rt);
        expect(out.result, stage).toBe('DONE');
        expect(calls.map((c) => c[0]), stage).toEqual(['build', 'build', 'run-operation']);
        for (const code of ['sold_seats', 'sales_amount', 'admission_to_purchase_rate']) {
          expect(qualityFailedOf(calls), `${stage} ${code}`).toContain(code);
          expect(out.qualityFailed, `${stage} ${code}`).toContain(code);
        }
        expect(new Set(out.qualityFailed).size, stage).toBe(out.qualityFailed.length);
        expect(out.detail, stage).toContain(reason);
        expect(JSON.parse(inserts.find((i) => i.table === 'gold.close_run_log')!.body)).toMatchObject({ result: 'DONE', detail: expect.stringContaining(reason) });
      }
    });
  });
});
