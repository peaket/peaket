// 구매 팀 '결제사' 위젯의 결제 확정 소요 p99(OPS-140-W1, docs/observability.md:157·:260·:476, docs/features/control-tower.md §2).
// 정본: payment_confirm_seconds(승인 호출)와 payment_confirm_resolution_seconds(승인 요청 시작→결과 확정)의 히스토그램.
// 전환 검토(RB-07, 5초)는 재시도 큐에 안 들어간 path="direct"만 보고, NFR-006 Degraded(60초)는 direct+retry_queue 전체를 본다.
// 가짜는 경계 둘뿐이다: 시계(fakeClock)와 Prometheus HTTP 응답(fetch 주입, 실제 /api/v1/query vector 모양).
// 값이 없는 결제사·경로는 null이고, 원천 실패는 기존처럼 WidgetSourceUnavailable로 끝나 부분 값을 돌려주지 않는다.
import { createExternalHttpClient, fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { PrometheusWidgetSource, PurchasePgStatusSummary, WidgetSourceUnavailable } from '../src/modules/live/index.js';

const T0 = Date.parse('2026-12-05T01:00:00.000Z');
const PG = 'purchase-pg-status.summary' as const;

/** 응답에서 이 시험이 보는 칸만. 구현 전에는 없으므로 선택 칸으로 두어 타입 검사가 아니라 값 단언에서 실패하게 한다 */
interface PgNumbers {
  pg: string;
  callP99Seconds?: number | null;
  confirmP99DirectSeconds?: number | null;
  confirmP99AllSeconds?: number | null;
}

interface FakeOptions {
  /** 기존 게이지 질의가 돌려줄 결제사 이름. 한 질의가 같은 값을 모든 결제사에 준다 */
  pgs?: string[];
  /** payment_confirm_seconds_bucket의 pg별 p99 */
  call?: Record<string, string>;
  /** payment_confirm_resolution_seconds_bucket{path="direct"}의 pg별 p99 */
  direct?: Record<string, string>;
  /** path 라벨 없는 payment_confirm_resolution_seconds_bucket의 pg별 p99 */
  all?: Record<string, string>;
  fail?: 'status-error' | 'broken-json' | 'timeout';
}

const body = (payload: unknown): Response =>
  new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } });

/** /api/v1/query의 vector 응답(히스토그램 p99도 vector로 온다) */
const vector = (values: Record<string, string> = {}): Response =>
  body({
    status: 'success',
    data: {
      resultType: 'vector',
      result: Object.entries(values).map(([pg, value]) => ({ metric: { pg }, value: [T0 / 1000, value] })),
    },
  });

function fakePrometheus(o: FakeOptions) {
  const queries: string[] = [];
  const fetchProm: typeof fetch = async (input) => {
    const url = input instanceof Request ? new URL(input.url) : new URL(String(input));
    const q = url.searchParams.get('query') ?? '';
    queries.push(q);
    const isP99 = /payment_confirm_(resolution_)?seconds_bucket/.test(q);
    if (isP99) {
      if (o.fail === 'status-error') return body({ status: 'error', errorType: 'bad_data', error: 'invalid parameter' });
      if (o.fail === 'broken-json') return new Response('{"status":"success",', { status: 200, headers: { 'content-type': 'application/json' } });
      if (o.fail === 'timeout') throw Object.assign(new Error('The operation was aborted'), { name: 'AbortError' });
      if (q.includes('payment_confirm_resolution_seconds_bucket') && q.includes('path="direct"')) return vector(o.direct);
      if (q.includes('payment_confirm_resolution_seconds_bucket')) return vector(o.all);
      return vector(o.call);
    }
    // 기존 게이지 질의(payment_pg_limit_ratio·circuit_open·inflight·saturated_total)는 실패 주입과 무관하게 답한다
    return vector(Object.fromEntries((o.pgs ?? []).map((pg) => [pg, '1'])));
  };
  const source = new PrometheusWidgetSource(
    createExternalHttpClient({ provider: 'prometheus', baseUrl: 'http://prometheus.test', timeoutCapMs: 2_000, fetch: fetchProm, clock: fakeClock({ now: T0 }) }),
  );
  return { source, queries };
}

async function readPg(source: PrometheusWidgetSource): Promise<unknown> {
  return source.read(PG, { eventId: null, nowMs: T0 });
}

const byPg = (rows: readonly PgNumbers[]) => new Map(rows.map((r) => [r.pg, r]));
const rowsOf = (value: unknown) => byPg((value as { pgs: PgNumbers[] }).pgs);
/** 계약 스키마도 새 칸을 버리지 않는지: parse가 칸을 지우면 아래 값 단언이 실패한다 */
const parsedRowsOf = (value: unknown) => rowsOf(PurchasePgStatusSummary.parse(value));

describe('OPS-140-W1 결제사 위젯의 승인·결제 확정 소요 p99', () => {
  test('OPS-140-W1-1 가짜 Prometheus가 준 승인 호출·direct·전체 경로 p99를 pg별 칸으로 읽고 direct 질의에만 path="direct"가 있다', async () => {
    const { source, queries } = fakePrometheus({
      pgs: ['toss', 'portone'],
      call: { toss: '1.2', portone: '0.9' },
      direct: { toss: '2.3', portone: '1.1' },
      all: { toss: '7.2', portone: '3.4' },
    });
    const raw = await readPg(source);
    const rows = rowsOf(raw);
    expect(rows.get('toss')).toMatchObject({ callP99Seconds: 1.2, confirmP99DirectSeconds: 2.3, confirmP99AllSeconds: 7.2 });
    expect(rows.get('portone')).toMatchObject({ callP99Seconds: 0.9, confirmP99DirectSeconds: 1.1, confirmP99AllSeconds: 3.4 });
    // PurchasePgStatusSummary가 세 칸을 계약 모양으로 받아들인다(스키마가 모르는 칸을 지우지 않는다)
    const parsed = parsedRowsOf(raw);
    expect(parsed.get('toss')).toMatchObject({ callP99Seconds: 1.2, confirmP99DirectSeconds: 2.3, confirmP99AllSeconds: 7.2 });
    expect(parsed.get('portone')).toMatchObject({ callP99Seconds: 0.9, confirmP99DirectSeconds: 1.1, confirmP99AllSeconds: 3.4 });

    // 세 히스토그램 질의가 각각 하나씩이고, direct와 전체 경로가 뒤섞이지 않는다
    const p99 = queries.filter((q) => /payment_confirm_(resolution_)?seconds_bucket/.test(q));
    expect(p99).toHaveLength(3);
    for (const q of p99) expect(q, q).toContain('histogram_quantile(0.99');
    const call = p99.filter((q) => q.includes('payment_confirm_seconds_bucket'));
    const direct = p99.filter((q) => q.includes('path="direct"'));
    const all = p99.filter((q) => q.includes('payment_confirm_resolution_seconds_bucket') && !q.includes('path='));
    expect(call, p99.join('\n')).toHaveLength(1);
    expect(direct, p99.join('\n')).toHaveLength(1);
    expect(all, p99.join('\n')).toHaveLength(1);
    expect(direct[0]).toContain('payment_confirm_resolution_seconds_bucket');
    expect(direct[0]).not.toContain('payment_confirm_seconds_bucket');
    expect(all[0]).not.toContain('path=');
  });

  test('SCR-029 결제사 한도 사용률의 분모(동시 승인 호출 상한)를 결제사마다 읽는다', async () => {
    const { source, queries } = fakePrometheus({ pgs: ['toss'] });
    const rows = parsedRowsOf(await readPg(source)) as Map<string, PgNumbers & { concurrencyLimit?: number | null }>;
    expect(rows.get('toss')?.concurrencyLimit).toBe(1);
    // 상한 이름표에는 초당 호출 수(rps)도 있다. 동시 호출과 견줄 수 있는 것은 concurrency뿐이다
    expect(queries.filter((q) => q.includes('payment_pg_limit{'))).toEqual(['sum by (pg) (payment_pg_limit{kind="concurrency"})']);
  });

  test('OPS-140-W1-2 한 결제사의 p99 시계열만 없으면 그 결제사의 세 칸은 null이고 있는 쪽만 값이 있다', async () => {
    const { source } = fakePrometheus({
      pgs: ['toss', 'portone'],
      call: { toss: '1.2' },
      direct: { toss: '2.3' },
      all: { toss: '7.2' },
    });
    const raw = await readPg(source);
    const rows = rowsOf(raw);
    expect(rows.get('toss')).toMatchObject({ callP99Seconds: 1.2, confirmP99DirectSeconds: 2.3, confirmP99AllSeconds: 7.2 });
    expect(rows.get('portone')).toMatchObject({ callP99Seconds: null, confirmP99DirectSeconds: null, confirmP99AllSeconds: null });
    const parsed = parsedRowsOf(raw);
    expect(parsed.get('portone')).toMatchObject({ callP99Seconds: null, confirmP99DirectSeconds: null, confirmP99AllSeconds: null });
  });

  test('OPS-140-W1-3 ① Prometheus가 status:error를 주면 기존 source-unavailable로 끝나고 값이 부분만 채워지지 않는다', async () => {
    const { source } = fakePrometheus({ pgs: ['toss'], fail: 'status-error' });
    await expect(readPg(source)).rejects.toBeInstanceOf(WidgetSourceUnavailable);
  });

  test('OPS-140-W1-3 ② Prometheus가 깨진 JSON을 주면 기존 source-unavailable로 끝나고 값이 부분만 채워지지 않는다', async () => {
    const { source } = fakePrometheus({ pgs: ['toss'], fail: 'broken-json' });
    await expect(readPg(source)).rejects.toBeInstanceOf(WidgetSourceUnavailable);
  });

  test('OPS-140-W1-3 ③ Prometheus 응답이 시간 초과(AbortError)면 기존 source-unavailable로 끝나고 값이 부분만 채워지지 않는다', async () => {
    const { source } = fakePrometheus({ pgs: ['toss'], fail: 'timeout' });
    await expect(readPg(source)).rejects.toBeInstanceOf(WidgetSourceUnavailable);
  });
});
