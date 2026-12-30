// F-04-21-close 리포트 원천·저장소 환경 조립(OPS-250-C ⑦).
// 정본: docs/features/analytics.md §8.2 '생성 작업' [가정] — 버킷 PEAKET_ANALYTICS_REPORT_BUCKET, 흉내 S3 주소 PEAKET_ANALYTICS_REPORT_S3_ENDPOINT(local·ci만),
// 버킷이나 분석 ClickHouse 주소가 없으면 staging·prod·demo는 리포트 경로를 503으로 닫고 생성 작업을 켜지 않으며 local·ci는 메모리 저장소로 뜬다.
// 계획: docs/review/plans/F-04-21-close.md §3.3 reportsFromEnv·§4.1 ⑦, §7 열린 질문 6(시작 실패 대신 503·작업 끔).
//
// 약속(.claude/skills/peaket-test-antipatterns): 가짜 없음. 진짜 reportsFromEnv와 AppModule을 쓰고, 닫힘은 원천·저장소 호출이 던지는지·API 503으로 본다.
// 반환 모양(시험이 정함): reportsFromEnv(env) → { source, store, generate: boolean, warnings: string[] }.
// 구현 전 기준 트리에서는 reportsFromEnv가 없어 member() 단언이 실패한다.
import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createService, fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryReportSource, MemoryReportStore, type ReportSource, type ReportStore } from '../src/modules/reports/index.js';
import { EVENT_A, load, member, need, T0 } from './decision-support.js';
import { FakeIdentity, quiet } from './support.js';

type Wiring = { source: ReportSource; store: ReportStore; generate: boolean; warnings: readonly string[] };

async function api() {
  const mod = need(await load<Record<string, unknown>>('../src/modules/reports/index.js'), 'reports 모듈');
  const ch = need(await load<Record<string, unknown>>('../src/modules/reports/adapters/clickhouse-report-source.js'), 'clickhouse-report-source 모듈');
  const s3 = need(await load<Record<string, unknown>>('../src/modules/reports/adapters/s3-report-store.js'), 's3-report-store 모듈');
  return {
    reportsFromEnv: member<(env: Readonly<Record<string, string | undefined>>) => Wiring>(mod, 'reportsFromEnv', 'reports/index.ts'),
    ClickHouseReportSource: member<abstract new (...a: never[]) => unknown>(ch, 'ClickHouseReportSource', 'clickhouse-report-source.ts'),
    S3ReportStore: member<abstract new (...a: never[]) => unknown>(s3, 'S3ReportStore', 's3-report-store.ts'),
  };
}

const CH = { PEAKET_ANALYTICS_CLICKHOUSE_URL: 'http://clickhouse.analytics.test:8123', PEAKET_ANALYTICS_CLICKHOUSE_PASSWORD: 'it-pass' };
const BUCKET = { PEAKET_ANALYTICS_REPORT_BUCKET: 'peaket-analytics-reports' };

async function closed(w: Wiring, label: string): Promise<void> {
  expect(w.generate, `${label} 생성 작업`).toBe(false);
  expect(w.source, label).not.toBeInstanceOf(MemoryReportSource);
  expect(w.store, label).not.toBeInstanceOf(MemoryReportStore);
  await expect(w.source.stageRuns(EVENT_A), label).rejects.toBeInstanceOf(Error);
  await expect(w.source.current(EVENT_A), label).rejects.toBeInstanceOf(Error);
  await expect(w.store.get(EVENT_A, 'R1'), label).rejects.toBeInstanceOf(Error);
  expect(w.warnings.length, `${label} 경고`).toBeGreaterThanOrEqual(1);
}

describe('OPS-250-C ⑦ 리포트 원천·저장소 조립', () => {
  test('OPS-250-C ⑦ local·ci는 주소가 없으면 메모리로 뜨고 생성 작업을 켠다', async () => {
    const { reportsFromEnv } = await api();
    for (const env of ['local', 'ci']) {
      const w = reportsFromEnv({ PEAKET_ENV: env });
      expect(w.source, env).toBeInstanceOf(MemoryReportSource);
      expect(w.store, env).toBeInstanceOf(MemoryReportStore);
      expect(w.generate, env).toBe(true);
      expect(await w.source.stageRuns(EVENT_A)).toEqual([]);
    }
  });

  test('OPS-250-C ⑦ local은 폴더 저장소로 판을 다시 띄워도 읽고, 운영은 폴더 값을 무시한다(ADR-0664)', async () => {
    const { reportsFromEnv } = await api();
    const dir = await mkdtemp(join(tmpdir(), 'reports-'));
    try {
      const local = { PEAKET_ENV: 'local', ...CH, PEAKET_ANALYTICS_REPORT_DIR: dir };
      const stored = { eventId: EVENT_A, stage: 'R1', generatedAtMs: T0, report: { generatedAt: new Date(T0).toISOString() }, markdown: '# 리포트' } as Parameters<ReportStore['put']>[0];
      expect(await reportsFromEnv(local).store.get(EVENT_A, 'R1')).toBeNull();
      await reportsFromEnv(local).store.put(stored);
      expect(await reportsFromEnv(local).store.get(EVENT_A, 'R1')).toEqual(stored);
      await expect(reportsFromEnv(local).store.get('../../etc', 'R1')).rejects.toThrow(RangeError);
      expect(reportsFromEnv({ ...local, PEAKET_ENV: 'prod' }).generate).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test('OPS-250-C ⑦ demo·staging·prod·환경 없음은 버킷이나 ClickHouse가 없으면 503으로 닫고 작업을 끈다', async () => {
    const { reportsFromEnv } = await api();
    for (const env of ['demo', 'staging', 'prod', undefined]) {
      const label = env ?? '환경 없음';
      const base = env === undefined ? {} : { PEAKET_ENV: env };
      const none = reportsFromEnv(base);
      await closed(none, `${label} 둘 다 없음`);
      expect(none.warnings.join('\n')).toContain('PEAKET_ANALYTICS_REPORT_BUCKET');
      const onlyCh = reportsFromEnv({ ...base, ...CH });
      await closed(onlyCh, `${label} 버킷 없음`);
      expect(onlyCh.warnings.join('\n')).toContain('PEAKET_ANALYTICS_REPORT_BUCKET');
      const onlyBucket = reportsFromEnv({ ...base, ...BUCKET });
      await closed(onlyBucket, `${label} ClickHouse 없음`);
      expect(onlyBucket.warnings.join('\n')).toContain('PEAKET_ANALYTICS_CLICKHOUSE_URL');
    }
    // 빈 글자는 없는 것과 같다
    await closed(reportsFromEnv({ PEAKET_ENV: 'prod', PEAKET_ANALYTICS_CLICKHOUSE_URL: '  ', PEAKET_ANALYTICS_REPORT_BUCKET: '' }), 'prod 빈 글자');
  });

  test('OPS-250-C ⑦ 둘 다 있으면 ClickHouse 원천·S3 저장소로 열고 작업을 켠다', async () => {
    const { reportsFromEnv, ClickHouseReportSource, S3ReportStore } = await api();
    for (const env of ['prod', 'staging', 'demo', 'local', 'ci']) {
      const w = reportsFromEnv({ PEAKET_ENV: env, ...CH, ...BUCKET, ...(env === 'local' || env === 'ci' ? { PEAKET_ANALYTICS_REPORT_S3_ENDPOINT: 'http://127.0.0.1:5000' } : {}) });
      expect(w.source, env).toBeInstanceOf(ClickHouseReportSource);
      expect(w.store, env).toBeInstanceOf(S3ReportStore);
      expect(w.generate, env).toBe(true);
      expect(w.warnings, env).toEqual([]);
    }
  });

  test('OPS-250-C ⑦ 닫힌 조립으로 뜬 서비스는 리포트 경로를 503으로 답하고, main.ts가 같은 조립과 작업 시작을 쓴다', async () => {
    const { reportsFromEnv } = await api();
    const w = reportsFromEnv({ PEAKET_ENV: 'staging' });
    const identity = new FakeIdentity();
    const svc = await createService({
      name: 'ops-svc-reports-closed',
      module: AppModule.register({ memory: true, reports: { source: w.source, store: w.store } }),
      env: { PEAKET_ENV: 'ci' },
      clock: fakeClock({ now: T0 }),
      logDestination: quiet(),
      adminAuthz: identity,
    });
    try {
      for (const path of ['', '/R1']) {
        const r = await svc.http.inject({ method: 'GET', url: `/v1/ops/events/${EVENT_A}/reports${path}`, headers: identity.ops('viewer') });
        expect(r.statusCode, `${path} ${r.payload}`).toBe(503);
        expect(String(JSON.parse(r.payload).type)).toMatch(/\/dependency-unavailable$/);
      }
    } finally {
      await svc.close();
    }

    // 시작 파일의 조립(정본 §8.6 '자주 놓친 결함': main.ts 조립은 따로 본다)
    const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
    expect(main).toMatch(/reportsFromEnv\(\s*process\.env\s*\)/);
    expect(main).toContain('EventReportGenerateJob');
    // 작업은 조립이 켜라고 할 때만 시작한다
    expect(main).toMatch(/\.generate\b[\s\S]{0,400}\.start\(\)/);
  });
});
