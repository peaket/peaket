// F-04-21-close 리포트 어댑터(OPS-250-C ⑫ ClickHouse 원천, ⑬ 리포트 버킷 저장소).
// 정본: docs/features/analytics.md §8.2(리포트 버킷 reports/{eventId}/{stage}.md, '생성 작업' [가정]: .md 먼저·.json 나중, JSON이 있어야 판이 있다),
// §11(an_ops_reader, 조회 상한 10초), docs/security/asvs/analytics.md 5.3.2(서버가 만든 키만). 계획: docs/review/plans/F-04-21-close.md §3.3·§4.1.
//
// 약속(.claude/skills/peaket-test-antipatterns):
// - 가짜는 fetch(ClickHouse HTTP)와 S3 클라이언트의 전송(requestHandler)뿐이다. S3 SDK·어댑터·응용은 진짜다.
// - 원천 값의 튜플·64비트 글자 → 수 매핑은 칸 별칭을 시험이 정하지 않도록 실제 ClickHouse(OPS-250-C ⑩, test-int)에서 본다(계획과 다르게 한 것).
// - 어댑터 생성자 모양(시험이 정함): ClickHouseReportSource({ baseUrl, user?, password?, fetch? }) — clickhouse-partner-gold.ts와 같은 꼴,
//   S3ReportStore({ bucket, client: S3Client }).
// 구현 전 기준 트리에서는 두 어댑터가 없어 need()·member() 단언이 실패한다.
import 'reflect-metadata';
import { Readable } from 'node:stream';
import { S3Client } from '@aws-sdk/client-s3';
import { createService, fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryReportStore, storedReportOf, type ReportSource, type StoredReport } from '../src/modules/reports/index.js';
import { EVENT_A, load, member, need, payloadOf, T0 } from './decision-support.js';
import { FakeIdentity, quiet } from './support.js';

type Source = ReportSource & { recentStageRuns(sinceMs: number): Promise<readonly unknown[]> };
type Store = { get(eventId: string, stage: string): Promise<StoredReport | null>; put(report: StoredReport): Promise<void> };

async function reportsApi() {
  const ch = need(await load<Record<string, unknown>>('../src/modules/reports/adapters/clickhouse-report-source.js'), 'reports/adapters/clickhouse-report-source 모듈');
  const s3 = need(await load<Record<string, unknown>>('../src/modules/reports/adapters/s3-report-store.js'), 'reports/adapters/s3-report-store 모듈');
  return {
    ClickHouseReportSource: member<new (o: { baseUrl: string; user?: string; password?: string; fetch?: typeof fetch }) => Source>(ch, 'ClickHouseReportSource', 'clickhouse-report-source.ts'),
    S3ReportStore: member<new (o: { bucket: string; client: S3Client }) => Store>(s3, 'S3ReportStore', 's3-report-store.ts'),
  };
}

const json = (data: unknown[]) => new Response(JSON.stringify({ data }), { status: 200, headers: { 'content-type': 'application/json' } });

describe('OPS-250-C ⑫ ClickHouse 리포트 원천', () => {
  test('OPS-250-C ⑫ ClickHouse 원천은 고정 SQL과 회차 매개변수만 쓴다 [ASVS v5.0.0-1.2.4]', async () => {
    const { ClickHouseReportSource } = await reportsApi();
    const seen: { url: URL; init?: RequestInit; body: string }[] = [];
    const fakeFetch: typeof fetch = async (input, init) => {
      seen.push({ url: new URL(String(input)), ...(init ? { init } : {}), body: String(init?.body ?? '') });
      return json([]);
    };
    const src = chSource(ClickHouseReportSource, fakeFetch);
    expect(await src.stageRuns(EVENT_A)).toEqual([]);
    expect(await src.current(EVENT_A)).toBeNull();
    expect(await src.recentStageRuns(T0 - 7 * 86_400_000)).toEqual([]);
    expect(seen).toHaveLength(3);

    for (const call of seen) {
      expect(call.url.pathname).toBe('/');
      expect(call.url.searchParams.get('max_execution_time')).toBe('10');
      // 읽기 사용자는 an_ops_reader(analytics §11), 비밀번호 없이 주면 빈 글자
      const auth = new Headers(call.init?.headers).get('authorization') ?? '';
      expect(auth).toMatch(/^Basic /);
      expect(Buffer.from(auth.slice(6), 'base64').toString('utf8')).toBe('an_ops_reader:');
      // 회차 ID는 SQL 글에 섞지 않는다
      expect(call.body).not.toContain(EVENT_A);
      // 읽는 곳은 두 gold 표뿐
      const tables = [...call.body.matchAll(/\b(?:FROM|JOIN)\s+([a-z_]+\.[a-z_]+)/gi)].map((m) => m[1]!.toLowerCase());
      for (const t of tables) expect(['gold.close_run_log', 'gold.mtr_event_report']).toContain(t);
    }
    const [runs, current] = seen;
    expect(runs!.url.searchParams.get('param_event_id')).toBe(EVENT_A);
    expect(runs!.body).toContain('gold.close_run_log');
    expect(runs!.body).toMatch(/kind\s*=\s*'STAGE'/);
    expect(current!.url.searchParams.get('param_event_id')).toBe(EVENT_A);
    expect(current!.body).toContain('gold.mtr_event_report');
    expect(seen[2]!.body).toContain('gold.close_run_log');

    // 회차 ID가 SQL을 깨려 해도 매개변수로만 간다
    const evil = "x' OR 1=1 --";
    await src.stageRuns(evil);
    expect(seen.at(-1)!.url.searchParams.get('param_event_id')).toBe(evil);
    expect(seen.at(-1)!.body).not.toContain(evil);
  });

  test('SCR-029 리포트 원천은 dbt가 쓰는 보류 사유 이름과 경계·구간·기준을 읽고, 그 칸이 없는 옛 판도 읽는다', async () => {
    const { ClickHouseReportSource } = await reportsApi();
    // 칸 차례는 data/models/metrics/mtr_event_report.sql, 보류 사유 이름은 rules.yml의 hold_reason 목록이다
    const row = (metrics: unknown[], ruleChecks: unknown[]) => ({
      event_id: EVENT_A, stage: 'R1', generated_ms: String(T0), metrics, rule_checks: ruleChecks, quality_coverage_ok: 1, quality_coverage_detail: '',
    });
    const read = (data: unknown) => chSource(ClickHouseReportSource, async () => json([data])).current(EVENT_A);

    const now = await read(
      row(
        [['hold_expiry_rate', '', 0.31, 310, 1000, '1000', null, null, null, 1, '4', 0.2, 0.28]],
        [
          ['hold_expiry_rate', 'NOT_TRIGGERED', '', null, 1, 'hold_expiry_rate', '', 0.31, '> 0.3', 0.282, 0.339],
          ['admission_to_purchase_rate', 'DEFERRED', 'SAMPLE_SHORT', null, 0, 'admission_to_purchase_rate', '', null, '< 0.83', null, null],
          ['limit_exhaust_rate', 'DEFERRED', 'NO_BASELINE', null, 0, 'limit_exhaust_rate', '', null, '> 0 (같은 규모 3사분위)', null, null],
        ],
      ),
    );
    expect(now?.metrics).toEqual([
      { name: 'hold_expiry_rate', value: 0.31, numerator: 310, denominator: 1000, sampleSize: 1000, baselineCount: 4, baselineMin: 0.2, baselineMax: 0.28, final: true },
    ]);
    expect(now?.ruleChecks).toEqual([
      { rule: 'hold_expiry_rate', verdict: 'MISS', borderline: true, metric: 'hold_expiry_rate', threshold: '> 0.3', value: 0.31, ciLow: 0.282, ciHigh: 0.339 },
      { rule: 'admission_to_purchase_rate', verdict: 'HOLD', deferReason: 'SAMPLE_TOO_SMALL', metric: 'admission_to_purchase_rate', threshold: '< 0.83' },
      { rule: 'limit_exhaust_rate', verdict: 'HOLD', deferReason: 'NO_BASELINE', metric: 'limit_exhaust_rate', threshold: '> 0 (같은 규모 3사분위)' },
    ]);

    const old = await read(row([['sold_seats', '', 9, null, null, null, null, null, null, 1]], [['sold_out_minutes', 'TRIGGERED', '', 'dec-1']]));
    expect(old?.metrics).toEqual([{ name: 'sold_seats', value: 9, final: true }]);
    expect(old?.ruleChecks).toEqual([{ rule: 'sold_out_minutes', verdict: 'HIT', decisionId: 'dec-1' }]);
  });

  test('OPS-250-C ⑫ ClickHouse가 500이거나 시간 초과면 던지고 리포트 API는 503이다', async () => {
    const { ClickHouseReportSource } = await reportsApi();
    const failing: typeof fetch = async () => new Response('Code: 241. DB::Exception: Memory limit', { status: 500 });
    const timeout: typeof fetch = async () => {
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    };
    for (const f of [failing, timeout]) {
      const src = chSource(ClickHouseReportSource, f);
      await expect(src.stageRuns(EVENT_A)).rejects.toBeInstanceOf(Error);
      await expect(src.current(EVENT_A)).rejects.toBeInstanceOf(Error);
      await expect(src.recentStageRuns(T0)).rejects.toBeInstanceOf(Error);
    }

    const identity = new FakeIdentity();
    const svc = await createService({
      name: 'ops-svc-report-ch-down',
      module: AppModule.register({ memory: true, reports: { source: chSource(ClickHouseReportSource, failing), store: new MemoryReportStore() } }),
      env: { PEAKET_ENV: 'ci' },
      clock: fakeClock({ now: T0 }),
      logDestination: quiet(),
      adminAuthz: identity,
    });
    try {
      const r = await svc.http.inject({ method: 'GET', url: `/v1/ops/events/${EVENT_A}/reports`, headers: identity.ops('viewer') });
      expect(r.statusCode, r.payload).toBe(503);
      expect(r.headers['retry-after']).toBe('60');
      expect(String(JSON.parse(r.payload).type)).toMatch(/\/dependency-unavailable$/);
      // 원천 오류 글이 응답에 새지 않는다
      expect(r.payload).not.toContain('Memory limit');
    } finally {
      await svc.close();
    }
  });
});

/** 기본 사용자(an_ops_reader)로 원천을 만든다(사용자를 주지 않는다) */
const chSource = (Ctor: new (o: { baseUrl: string; fetch?: typeof fetch }) => Source, f: typeof fetch): Source => new Ctor({ baseUrl: 'http://clickhouse.test:8123', fetch: f });

// ── 흉내 S3 전송: SDK가 만든 HTTP 요청을 메모리 객체 표로 답한다(진짜 S3 SDK가 서명·직렬화·오류 해석을 한다) ──

interface SdkRequest {
  method: string;
  path: string;
  hostname?: string;
  query?: Record<string, unknown>;
  headers: Record<string, string>;
  body?: unknown;
}

async function bytesOf(body: unknown): Promise<Buffer> {
  if (body === undefined || body === null) return Buffer.alloc(0);
  if (typeof body === 'string') return Buffer.from(body, 'utf8');
  if (body instanceof Uint8Array) return Buffer.from(body);
  if (body instanceof Readable || (typeof body === 'object' && Symbol.asyncIterator in (body as object))) {
    const chunks: Buffer[] = [];
    for await (const c of body as AsyncIterable<Buffer | string>) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
    return Buffer.concat(chunks);
  }
  throw new Error(`모르는 본문 꼴 ${typeof body}`);
}

class MemoryS3Transport {
  readonly objects = new Map<string, Buffer>();
  readonly calls: { method: string; path: string }[] = [];
  down = false;
  readonly metadata = { handlerProtocol: 'http/1.1' };

  async handle(request: SdkRequest): Promise<{ response: { statusCode: number; headers: Record<string, string>; body: Readable } }> {
    const path = decodeURIComponent(request.path);
    this.calls.push({ method: request.method, path });
    if (this.down) return { response: { statusCode: 500, headers: { 'content-type': 'application/xml' }, body: Readable.from([Buffer.from('<Error><Code>InternalError</Code><Message>down</Message></Error>')]) } };
    if (request.method === 'PUT') {
      this.objects.set(path, await bytesOf(request.body));
      return { response: { statusCode: 200, headers: { etag: `"${this.objects.size}"` }, body: Readable.from([]) } };
    }
    const obj = this.objects.get(path);
    if (!obj) {
      const xml = '<?xml version="1.0" encoding="UTF-8"?><Error><Code>NoSuchKey</Code><Message>The specified key does not exist.</Message></Error>';
      return { response: { statusCode: 404, headers: { 'content-type': 'application/xml' }, body: Readable.from(request.method === 'HEAD' ? [] : [Buffer.from(xml)]) } };
    }
    return {
      response: {
        statusCode: 200,
        headers: { 'content-length': String(obj.length), etag: '"1"' },
        body: Readable.from(request.method === 'HEAD' ? [] : [obj]),
      },
    };
  }
  updateHttpClientConfig(): void {}
  httpHandlerConfigs(): Record<string, unknown> {
    return {};
  }
  destroy(): void {}
}

const BUCKET = 'peaket-analytics-reports-it';

function s3With(transport: MemoryS3Transport): S3Client {
  return new S3Client({
    region: 'ap-northeast-2',
    endpoint: 'http://s3.test',
    forcePathStyle: true,
    credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    maxAttempts: 1,
    requestHandler: transport,
  });
}

describe('OPS-250-C ⑬ 리포트 버킷 저장소', () => {
  test('OPS-250-C ⑬ 리포트 버킷 키는 서버 값만 쓴다', async () => {
    const { S3ReportStore } = await reportsApi();
    const transport = new MemoryS3Transport();
    const store = new S3ReportStore({ bucket: BUCKET, client: s3With(transport) });
    const report = storedReportOf(payloadOf(EVENT_A, 'R1'));

    await store.put(report);
    // .md 먼저, 같은 이름의 .json 나중(analytics §8.2 '생성 작업')
    expect(transport.calls.filter((c) => c.method === 'PUT').map((c) => c.path)).toEqual([
      `/${BUCKET}/reports/${EVENT_A}/R1.md`,
      `/${BUCKET}/reports/${EVENT_A}/R1.json`,
    ]);
    expect(transport.objects.get(`/${BUCKET}/reports/${EVENT_A}/R1.md`)!.toString('utf8')).toBe(report.markdown);
    expect(await store.get(EVENT_A, 'R1')).toEqual(report);
    // 없는 단계는 null
    expect(await store.get(EVENT_A, 'R2')).toBeNull();

    // JSON이 없으면 판이 없다
    transport.objects.delete(`/${BUCKET}/reports/${EVENT_A}/R1.json`);
    expect(await store.get(EVENT_A, 'R1')).toBeNull();
    // JSON만 있고 Markdown이 없어도 판이 없다
    await store.put(report);
    transport.objects.delete(`/${BUCKET}/reports/${EVENT_A}/R1.md`);
    expect(await store.get(EVENT_A, 'R1')).toBeNull();

    // 서버가 만든 값만: UUID 아닌 회차, R0~R3 밖 단계는 요청을 보내기 전에 거절한다
    const before = transport.calls.length;
    for (const bad of ['not-a-uuid', '../etc', `${EVENT_A}/../x`, '']) {
      await expect(store.put({ ...report, eventId: bad }), bad).rejects.toBeInstanceOf(Error);
      await expect(store.get(bad, 'R1'), bad).rejects.toBeInstanceOf(Error);
    }
    for (const stage of ['FROZEN', 'R4', 'r1', '../R1']) {
      await expect(store.put({ ...report, stage }), stage).rejects.toBeInstanceOf(Error);
      await expect(store.get(EVENT_A, stage), stage).rejects.toBeInstanceOf(Error);
    }
    expect(transport.calls.length).toBe(before);
  });

  test('OPS-250-C ⑬ 버킷을 읽지 못하면 없음(null)이 아니라 던진다', async () => {
    const { S3ReportStore } = await reportsApi();
    const transport = new MemoryS3Transport();
    const store = new S3ReportStore({ bucket: BUCKET, client: s3With(transport) });
    await store.put(storedReportOf(payloadOf(EVENT_A, 'R1')));
    transport.down = true;
    await expect(store.get(EVENT_A, 'R1')).rejects.toBeInstanceOf(Error);
    await expect(store.put(storedReportOf(payloadOf(EVENT_A, 'R2')))).rejects.toBeInstanceOf(Error);
  });
});
