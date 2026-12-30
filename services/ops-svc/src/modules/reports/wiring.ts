// 관제 공연 리포트 원천·저장소 환경 조립(docs/features/analytics.md §8.2 '생성 작업' [가정], 계획 F-04-21-close §3.3·§7 6).
// - 분석 ClickHouse 주소와 리포트 버킷이 둘 다 있으면 ClickHouse 원천·S3 저장소로 열고 생성 작업을 켠다.
//   흉내 S3 주소(PEAKET_ANALYTICS_REPORT_S3_ENDPOINT)와 폴더 저장소(PEAKET_ANALYTICS_REPORT_DIR)는 local·ci에서만 쓴다.
// - 하나라도 없으면 local·ci는 메모리 원천·저장소로 뜨고, 그 밖(demo·staging·prod·환경 없음)은 503으로 닫고 작업을 끈다.
//   시작 실패로 막지 않는 것은 배포 값 주입이 T4라 데모 오버레이가 떠야 해서다. 경고에 빠진 환경 값 이름을 싣는다.
import { S3Client } from '@aws-sdk/client-s3';
import { ClickHouseReportSource } from './adapters/clickhouse-report-source.js';
import { FolderReportStore } from './adapters/folder-report-store.js';
import { MemoryReportSource } from './adapters/memory-report-source.js';
import { MemoryReportStore } from './adapters/memory-report-store.js';
import { S3ReportStore } from './adapters/s3-report-store.js';
import { UnavailableReportSource, UnavailableReportStore } from './adapters/unavailable-report.js';
import type { GeneratingReportSource, ReportStore } from './domain/ports.js';

export interface ReportsWiring {
  readonly source: GeneratingReportSource;
  readonly store: ReportStore;
  /** 생성 작업을 켤지 */
  readonly generate: boolean;
  readonly warnings: readonly string[];
}

const CLICKHOUSE_URL = 'PEAKET_ANALYTICS_CLICKHOUSE_URL';
const BUCKET = 'PEAKET_ANALYTICS_REPORT_BUCKET';
/** 로컬 폴더 저장소(local·ci만). 버킷 대신 쓴다 */
const DIR = 'PEAKET_ANALYTICS_REPORT_DIR';

const value = (raw: string | undefined): string | undefined => {
  const v = raw?.trim();
  return v ? v : undefined;
};

export function reportsFromEnv(env: Readonly<Record<string, string | undefined>>): ReportsWiring {
  const local = ['local', 'ci'].includes(env.PEAKET_ENV?.trim() ?? '');
  const clickhouseUrl = value(env[CLICKHOUSE_URL]);
  const bucket = value(env[BUCKET]);
  const dir = local ? value(env[DIR]) : undefined;
  const user = value(env.PEAKET_ANALYTICS_CLICKHOUSE_USER);
  const password = env.PEAKET_ANALYTICS_CLICKHOUSE_PASSWORD;
  const clickhouse = (baseUrl: string) => new ClickHouseReportSource({ baseUrl, ...(user ? { user } : {}), ...(password ? { password } : {}) });

  if (clickhouseUrl && dir) return { source: clickhouse(clickhouseUrl), store: new FolderReportStore(dir), generate: true, warnings: [] };
  if (clickhouseUrl && bucket) {
    const endpoint = local ? value(env.PEAKET_ANALYTICS_REPORT_S3_ENDPOINT) : undefined;
    const client = new S3Client({
      region: value(env.AWS_REGION) ?? 'ap-northeast-2',
      retryMode: 'standard',
      maxAttempts: 3,
      requestChecksumCalculation: 'WHEN_REQUIRED',
      ...(endpoint ? { endpoint, forcePathStyle: true } : { ignoreConfiguredEndpointUrls: true }),
    });
    return {
      source: clickhouse(clickhouseUrl),
      store: new S3ReportStore({ bucket, client }),
      generate: true,
      warnings: [],
    };
  }

  const missing = [...(clickhouseUrl ? [] : [CLICKHOUSE_URL]), ...(bucket ? [] : [BUCKET])];
  if (local) {
    const partial = missing.length < 2 ? [`${missing.join('·')}이 없어 공연 리포트를 메모리 원천·저장소로 둔다(local·ci만)`] : [];
    return { source: new MemoryReportSource(), store: new MemoryReportStore(), generate: true, warnings: partial };
  }
  return {
    source: new UnavailableReportSource(missing),
    store: new UnavailableReportStore(missing),
    generate: false,
    warnings: [`${missing.join('·')}이 없어 공연 리포트 경로를 503으로 닫고 생성 작업을 켜지 않는다`],
  };
}
