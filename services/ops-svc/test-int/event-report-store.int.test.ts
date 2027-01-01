// Docker 통합: 실제 ClickHouse 24.12·흉내 S3(moto 5.2.5)에서 마감 단계 판을 만들고 리포트 API가 그 판을 준다(F-04-21-close, OPS-250-C ⑩).
// 정본: docs/features/analytics.md §8.2('생성 작업' [가정]: 최근 7일 DONE·판 없음·지금 판이 그 단계, .md 먼저·.json 나중, JSON이 있어야 판),
// §11(an_ops_reader, an_readonly_profile), data/models/metrics/mtr_event_report.sql(칸), services/close-runner/src/runner.ts CLOSE_RUN_LOG_DDL.
// 계획: docs/review/plans/F-04-21-close.md §3.3·§3.4·§4.3.
// 필요한 것: Docker 엔진, clickhouse/clickhouse-server:24.12, motoserver/moto:5.2.5. 실행: pnpm exec turbo run build --filter=@peaket/ops-svc^... 뒤
//   pnpm --filter @peaket/ops-svc test:integration test-int/event-report-store.int.test.ts
// 한계: gold.mtr_event_report는 dbt 뷰 대신 같은 칸의 표로 만든다(dbt 전체를 돌리지 않는다. 뷰의 칸은 data/tests_int/test_report_views.py가 본다).
// 가짜는 관리자 인가뿐이다. 원천·저장소·생성기는 reportsFromEnv가 조립한 진짜 어댑터다.
import 'reflect-metadata';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CreateBucketCommand, DeleteObjectCommand, HeadObjectCommand, ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import { createService, fakeClock } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import type { ReportSource, ReportStore } from '../src/modules/reports/index.js';
import { load, member, need } from '../test/decision-support.js';
import { FakeIdentity, quiet } from '../test/support.js';
import { startClickHouse, type ClickHouseContainer } from './clickhouse.js';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const MOTO_IMAGE = 'motoserver/moto:5.2.5';
const REGION = 'ap-northeast-2';
const BUCKET = 'peaket-analytics-reports-it';
const READER_PASSWORD = 'It-Ops-Reader-1';
const E = '0194f041-0000-7000-8000-0000000010e1';
const OTHER = '0194f041-0000-7000-8000-0000000010e2';
/** 같은 단계에 DONE(이른)·FAILED(늦은) 두 줄이 있는 회차(시험 리뷰 FR-2) */
const FLIP = '0194f041-0000-7000-8000-0000000010e3';
const HOUR = 3_600_000;

const docker = (args: string[]) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 300_000 }).trim();

let ch: ClickHouseContainer | undefined;
let moto = '';
let s3: S3Client | undefined;
let svc: Awaited<ReturnType<typeof createService>> | undefined;
let gen: { runOnce(nowMs: number): Promise<unknown> } | undefined;
const identity = new FakeIdentity();
/** 실행 기록의 기준 시각(실제 시계와 가까워야 7일 창 안에 든다) */
const NOW = Math.floor(Date.now() / 1000) * 1000;
const at = (ms: number) => new Date(ms).toISOString().replace('T', ' ').replace('Z', '');

const statements = (sql: string) =>
  sql
    .split('\n')
    .filter((l) => !l.trimStart().startsWith('--'))
    .join('\n')
    .split(/;\s*(?:\n|$)/)
    .map((s) => s.trim())
    .filter(Boolean);

/** close-runner가 만드는 실행 기록 표 DDL(원본 글을 그대로 쓴다) */
function closeRunLogDdl(): string {
  const src = readFileSync(join(ROOT, 'services/close-runner/src/runner.ts'), 'utf8');
  const m = /CLOSE_RUN_LOG_DDL\s*=\s*'([^']+)'/.exec(src);
  expect(m, 'close-runner CLOSE_RUN_LOG_DDL').not.toBeNull();
  return m![1]!;
}

/** 분석 저장소 사용자 SQL에서 an_ops_reader와 그 프로필만 골라 시험 비밀번호로 적용한다 */
async function applyOpsReader(): Promise<void> {
  const sql = readFileSync(join(ROOT, 'data/clickhouse/analytics/0001_users.sql'), 'utf8');
  const picked = statements(sql).filter((s) => /^CREATE DATABASE IF NOT EXISTS gold$/.test(s) || /an_readonly_profile/.test(s) && /^CREATE SETTINGS PROFILE/.test(s) || /\ban_ops_reader\b/.test(s));
  expect(picked.some((s) => s.startsWith('CREATE USER IF NOT EXISTS an_ops_reader'))).toBe(true);
  expect(picked.some((s) => s === 'GRANT SELECT ON gold.* TO an_ops_reader')).toBe(true);
  for (const s of picked) await ch!.exec(s.replace('${PEAKET_ANALYTICS_AN_OPS_READER_PASSWORD}', READER_PASSWORD).replace(/GRANT SELECT ON archive\.\* TO an_ops_reader/, 'SELECT 1'));
}

const MTR_EVENT_REPORT_DDL = `CREATE TABLE gold.mtr_event_report (
  event_id String, stage String, generated_at DateTime64(3),
  metrics Array(Tuple(String, String, Nullable(Float64), Nullable(Float64), Nullable(Float64), Nullable(UInt64), Nullable(Float64), Nullable(Float64), Nullable(Float64), UInt8)),
  rule_checks Array(Tuple(String, String, String, Nullable(String))),
  quality_coverage_ok UInt8, quality_failed_metrics Array(String), quality_checks UInt64, quality_coverage_detail String DEFAULT '',
  stage_flow Array(Tuple(String, String, UInt8, Nullable(UInt64), UInt8, Float64, UInt64)) DEFAULT [('STAGE', 'ENTERED', 1, 200, 1, 0, 0), ('STAGE', 'ADMITTED', 2, NULL, 0, 0, 0)],
  minute_flow Array(Tuple(Int32, UInt64, UInt64, UInt64, Nullable(UInt64), UInt8)) DEFAULT [(0, 200, 90, 40, NULL, 1)],
  sales_curve Array(Tuple(String, String, UInt8, UInt32, Nullable(Int32), Array(Tuple(Int32, UInt64)))) DEFAULT [('R', 'R석', 1, 40, NULL, [(1, 10), (3, 30)])],
  contention Array(Tuple(String, String, UInt8, Int32, UInt64, UInt64)) DEFAULT [('R', 'R석', 1, 0, 20, 5)],
  fraud Tuple(Nullable(UInt32), Nullable(UInt32), Nullable(UInt32), Nullable(UInt32), Nullable(UInt32), Nullable(UInt32)) DEFAULT tuple(NULL, NULL, NULL, NULL, NULL, NULL),
  diffs Tuple(Nullable(Int64), Nullable(Int64), Nullable(Float64), Nullable(Int64)) DEFAULT tuple(0, -1500, 0.02, NULL),
  bot Array(Tuple(String, UInt64, UInt8)) DEFAULT [('SESSION', 100, 1), ('POST_LABEL_BOT', 3, 1)],
  quality_warnings Array(Tuple(String, String)) DEFAULT [('bot_link', '이어지지 않은 구매 세션 3 / 100')]
) ENGINE = MergeTree ORDER BY event_id`;

async function runLog(eventId: string, stage: string, kind: string, result: string, finishedMs: number): Promise<void> {
  await ch!.exec(
    `INSERT INTO gold.close_run_log VALUES ('${eventId}', 'run-${stage}-${result}-${finishedMs}', '${stage}', '${kind}', '${at(finishedMs - 60_000)}', '${at(finishedMs)}', '${result}', '', [])`,
  );
}

async function setCurrent(eventId: string, stage: string, generatedMs: number): Promise<void> {
  await ch!.exec(`DELETE FROM gold.mtr_event_report WHERE event_id = '${eventId}'`).catch(() => ch!.exec(`ALTER TABLE gold.mtr_event_report DELETE WHERE event_id = '${eventId}' SETTINGS mutations_sync = 2`));
  const final = stage === 'R0' ? 0 : 1;
  await ch!.exec(
    `INSERT INTO gold.mtr_event_report (event_id, stage, generated_at, metrics, rule_checks, quality_coverage_ok, quality_failed_metrics, quality_checks) VALUES ('${eventId}', '${stage}', '${at(generatedMs)}',
      [('sold_seats', '', 2400, 2400, 3000, 2400, 2300, 2100, 2500, ${final}), ('first_hold_success_rate', '', 0.95, 950, 1000, 1000, NULL, NULL, NULL, ${final}),
       ('first_hold_success_rate', 'grade=VIP', 0.5, 50, 100, 100, NULL, NULL, NULL, ${final})],
      [('sold_out_minutes', 'TRIGGERED', '', NULL), ('admission_to_purchase_rate', 'DEFERRED', 'QUALITY_FAILED', NULL), ('first_hold_success_rate', 'NOT_TRIGGERED', '', NULL)],
      1, [], 2)`,
  );
}

beforeAll(async () => {
  ch = await startClickHouse();
  await ch.exec('CREATE DATABASE IF NOT EXISTS gold');
  await ch.exec(closeRunLogDdl());
  await ch.exec(MTR_EVENT_REPORT_DDL);
  await applyOpsReader();

  moto = docker(['run', '-d', '--rm', '-p', '127.0.0.1::5000', MOTO_IMAGE]);
  const mapped = docker(['port', moto, '5000/tcp']).split('\n')[0]!;
  const endpoint = `http://127.0.0.1:${mapped.slice(mapped.lastIndexOf(':') + 1)}`;
  const deadline = Date.now() + 60_000;
  for (;;) {
    try {
      await fetch(endpoint);
      break;
    } catch (e) {
      if (Date.now() > deadline) throw e;
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  vi.stubEnv('AWS_ACCESS_KEY_ID', 'test');
  vi.stubEnv('AWS_SECRET_ACCESS_KEY', 'test');
  vi.stubEnv('AWS_REGION', REGION);
  s3 = new S3Client({ endpoint, region: REGION, forcePathStyle: true, credentials: { accessKeyId: 'test', secretAccessKey: 'test' } });
  await s3.send(new CreateBucketCommand({ Bucket: BUCKET, CreateBucketConfiguration: { LocationConstraint: REGION } }));

  const mod = need(await load<Record<string, unknown>>('../src/modules/reports/index.js'), 'reports 모듈');
  const reportsFromEnv = member<(env: Record<string, string>) => { source: ReportSource; store: ReportStore; generate: boolean }>(mod, 'reportsFromEnv', 'reports/index.ts');
  const Generate = member<abstract new (...a: never[]) => { runOnce(nowMs: number): Promise<unknown> }>(mod, 'GenerateEventReports', 'reports/index.ts');
  const wiring = reportsFromEnv({
    PEAKET_ENV: 'ci',
    PEAKET_ANALYTICS_CLICKHOUSE_URL: ch.url,
    PEAKET_ANALYTICS_CLICKHOUSE_USER: 'an_ops_reader',
    PEAKET_ANALYTICS_CLICKHOUSE_PASSWORD: READER_PASSWORD,
    PEAKET_ANALYTICS_REPORT_BUCKET: BUCKET,
    PEAKET_ANALYTICS_REPORT_S3_ENDPOINT: endpoint,
  });
  expect(wiring.generate).toBe(true);
  svc = await createService({
    name: 'ops-svc',
    module: AppModule.register({ memory: true, reports: { source: wiring.source, store: wiring.store } }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW }),
    logDestination: quiet(),
    adminAuthz: identity,
  });
  gen = need(svc.app.get<{ runOnce(nowMs: number): Promise<unknown> }>(Generate, { strict: false }), 'GenerateEventReports');
}, 240_000);

afterAll(async () => {
  await svc?.close();
  ch?.stop();
  if (moto) {
    try {
      docker(['rm', '-f', '-v', moto]);
    } catch {
      // 이미 멈췄다
    }
  }
  vi.unstubAllEnvs();
});

const api = async (path: string, headers: Record<string, string> = {}) =>
  svc!.http.inject({ method: 'GET', url: `/v1/ops/events/${E}/reports${path}`, headers: { ...identity.ops('viewer'), ...headers } });
const keys = async () => ((await s3!.send(new ListObjectsV2Command({ Bucket: BUCKET }))).Contents ?? []).map((o) => o.Key!).sort();
const etagOf = async (key: string) => (await s3!.send(new HeadObjectCommand({ Bucket: BUCKET, Key: key }))).ETag;

describe('OPS-250-C ⑩ 실제 ClickHouse·흉내 S3 리포트', () => {
  test('OPS-250-C ⑩ 실제 ClickHouse·흉내 S3에서 마감 단계 판을 만들고 리포트 API가 그 판을 준다', async () => {
    // R0 마감: 지금 판 R0
    await runLog(E, 'R0', 'STAGE', 'DONE', NOW - 3 * HOUR);
    await runLog(E, '', 'DAILY', 'DONE', NOW - 3 * HOUR + 1_000); // 일일 실행은 단계 실행이 아니다
    await setCurrent(E, 'R0', NOW - 3 * HOUR - 120_000);
    // 다른 회차: 8일 전에 끝난 단계는 창 밖이라 만들지 않는다
    await runLog(OTHER, 'R1', 'STAGE', 'DONE', NOW - 8 * 24 * HOUR);
    await setCurrent(OTHER, 'R1', NOW - 8 * 24 * HOUR - 60_000);
    await gen!.runOnce(NOW - 3 * HOUR + 60_000);
    expect(await keys()).toEqual([`reports/${E}/R0.json`, `reports/${E}/R0.md`]);

    // R1 마감: 지금 판이 R1로 넘어간다
    await runLog(E, 'R1', 'STAGE', 'DONE', NOW - HOUR);
    await setCurrent(E, 'R1', NOW - HOUR - 120_000);
    // FR-2: 가장 최근 줄이 FAILED면 앞선 DONE이 있어도 만들지 않는다(analytics §8.2 '그 줄이 DONE이며', 실제 원천의 (회차, 단계)별 가장 최근 한 줄)
    await runLog(FLIP, 'R1', 'STAGE', 'DONE', NOW - 2 * HOUR);
    await runLog(FLIP, 'R1', 'STAGE', 'FAILED', NOW - HOUR + 30_000);
    await setCurrent(FLIP, 'R1', NOW - 2 * HOUR - 60_000);
    await gen!.runOnce(NOW);
    expect((await keys()).filter((k) => k.startsWith(`reports/${FLIP}/`))).toEqual([]);
    expect(await keys()).toEqual([`reports/${E}/R0.json`, `reports/${E}/R0.md`, `reports/${E}/R1.json`, `reports/${E}/R1.md`]);

    const list = await api('');
    expect(list.statusCode, list.payload).toBe(200);
    const rows = JSON.parse(list.payload) as { stage: string; status: string; closedAt?: string }[];
    expect(rows.map((r) => [r.stage, r.status])).toEqual([
      ['R0', 'DONE'],
      ['R1', 'DONE'],
      ['R2', 'PENDING'],
      ['R3', 'PENDING'],
    ]);
    expect(rows[1]!.closedAt).toBe(new Date(NOW - HOUR).toISOString());

    const one = await api('/R1');
    expect(one.statusCode, one.payload).toBe(200);
    const { decisionChecks, ...body } = JSON.parse(one.payload);
    // 결정 기록이 없으니 확인 줄은 없다(빈 배열이든 빠짐이든)
    expect(decisionChecks ?? []).toEqual([]);
    expect(body).toMatchObject({
      eventId: E,
      stage: 'R1',
      generatedAt: new Date(NOW - HOUR - 120_000).toISOString(),
      metrics: [
        { name: 'sold_seats', value: 2400, numerator: 2400, denominator: 3000, sampleSize: 2400, baselineMedian: 2300, baselineQ1: 2100, baselineQ3: 2500, final: true },
        { name: 'first_hold_success_rate', value: 0.95, numerator: 950, denominator: 1000, sampleSize: 1000, final: true },
      ],
      ruleChecks: [
        { rule: 'sold_out_minutes', verdict: 'TRIGGERED' },
        { rule: 'admission_to_purchase_rate', verdict: 'DEFERRED', deferReason: 'QUALITY_FAILED' },
        { rule: 'first_hold_success_rate', verdict: 'NOT_TRIGGERED' },
      ],
      quality: { coverageOk: true, realtimeDiffSeats: 0, realtimeDiffSalesWon: -1500, realtimeDiffFunnelRatio: 0.02, notes: ['이어지지 않은 구매 세션 3 / 100'] },
    });
    // F-04-25: 실제 ClickHouse가 준 튜플과 NULL에서 절을 읽는다. 셀 수 없는 단계에는 수가 없고, 정산서와 견주지 않았으면 그 칸이 없다
    expect(body.quality).not.toHaveProperty('settlementDiffWon');
    expect(body.stageFlow).toEqual([{ kind: 'STAGE', line: 'ENTERED', count: 200, isCounted: true }, { kind: 'STAGE', line: 'ADMITTED', isCounted: false }]);
    expect(body.minuteFlow).toEqual([{ minute: 0, entries: 200, admissions: 90, approvals: 40, isChallengeHidden: true }]);
    expect(body.salesCurve).toEqual([{ tier: 'R', tierName: 'R석', seats: 40, isSoldOutUnknown: true, points: [{ minute: 1, soldSeats: 10 }, { minute: 3, soldSeats: 30 }] }]);
    expect(body.seatContention).toEqual([{ tier: 'R', tierName: 'R석', minuteFrom: 0, attempts: 20, conflicts: 5 }]);
    expect(body).not.toHaveProperty('fraudActions');
    // FR-1: 차원이 있는 줄(grade=VIP)은 옮기지 않는다(analytics §10.3 'observed는 차원이 빈 같은 이름 지표의 값', F-04-21 계획 §4.2). 위 R1 toEqual도 dim 빈 두 줄만 본다
    const r0 = JSON.parse((await api('/R0')).payload);
    expect(r0.metrics).toHaveLength(2);
    expect(r0.metrics.every((m: { final: boolean }) => m.final === false)).toBe(true);
    const md = await api('/R1', { accept: 'text/markdown' });
    expect(md.statusCode).toBe(200);
    expect(md.payload.startsWith(`# ${E} R1 리포트`)).toBe(true);

    // 두 번째 바퀴는 객체를 다시 쓰지 않는다
    const before = { json: await etagOf(`reports/${E}/R1.json`), md: await etagOf(`reports/${E}/R1.md`) };
    await gen!.runOnce(NOW + 60_000);
    expect({ json: await etagOf(`reports/${E}/R1.json`), md: await etagOf(`reports/${E}/R1.md`) }).toEqual(before);
    expect(await keys()).toHaveLength(4);

    // JSON을 잃으면 그 판은 없다: 목록 DELAYED·한 판 404
    await s3!.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: `reports/${E}/R0.json` }));
    const afterLoss = JSON.parse((await api('')).payload) as { stage: string; status: string }[];
    expect(afterLoss[0]).toMatchObject({ stage: 'R0', status: 'DELAYED' });
    expect((await api('/R0')).statusCode).toBe(404);
  });

  test('OPS-250-C ⑩ 읽기 사용자는 gold를 쓰지 못하고, ClickHouse가 멈추면 리포트 API는 503이다', async () => {
    const basic = `Basic ${Buffer.from(`an_ops_reader:${READER_PASSWORD}`).toString('base64')}`;
    const write = await fetch(`${ch!.url}/`, { method: 'POST', headers: { authorization: basic }, body: `INSERT INTO gold.close_run_log VALUES ('${E}', 'x', 'R2', 'STAGE', now64(3), now64(3), 'DONE', '', [])` });
    expect(write.ok).toBe(false);
    expect(await write.text()).toMatch(/readonly|ACCESS_DENIED|Not enough privileges/i);

    ch!.stop();
    const down = await api('');
    expect(down.statusCode, down.payload).toBe(503);
    expect(down.headers['retry-after']).toBe('60');
    expect(String(JSON.parse(down.payload).type)).toMatch(/\/dependency-unavailable$/);
  });
});
