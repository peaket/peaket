// 파트너 리포트 모듈의 환경 조립. deploy/workloads/ops-svc/values.yaml의 analytics ClickHouse 값을 쓴다.
// PEAKET_ANALYTICS_CLICKHOUSE_URL이 없으면 닫힌 원천으로 시작하고 두 경로만 503 dependency-unavailable이 된다.
import { ClickHousePartnerGold, PARTNER_GOLD_CLICKHOUSE_READER, UnavailablePartnerSalesGold } from './adapters/clickhouse-partner-gold.js';
import type { PartnerSalesGoldSource } from './domain/ports.js';

const has = (v: string | undefined): v is string => typeof v === 'string' && v.trim() !== '';

export interface PartnerReportsSourceWiring {
  readonly source: PartnerSalesGoldSource;
  readonly warnings: readonly string[];
}

export function partnerReportsSourceFromEnv(env: Readonly<Record<string, string | undefined>>): PartnerReportsSourceWiring {
  const url = env.PEAKET_ANALYTICS_CLICKHOUSE_URL;
  if (!has(url)) {
    return {
      source: new UnavailablePartnerSalesGold(),
      warnings: ['PEAKET_ANALYTICS_CLICKHOUSE_URL이 없어 파트너 판매 요약·부정 예매 조치 집계를 읽지 못한다(503 dependency-unavailable)'],
    };
  }
  return {
    source: new ClickHousePartnerGold({
      baseUrl: url,
      user: has(env.PEAKET_ANALYTICS_CLICKHOUSE_USER) ? env.PEAKET_ANALYTICS_CLICKHOUSE_USER : PARTNER_GOLD_CLICKHOUSE_READER,
      ...(has(env.PEAKET_ANALYTICS_CLICKHOUSE_PASSWORD) ? { password: env.PEAKET_ANALYTICS_CLICKHOUSE_PASSWORD } : {}),
    }),
    warnings: [],
  };
}
