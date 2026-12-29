// 스캐너가 QR 하나를 판정하는 데 걸린 시간(스캐너 앱이 보낸 지표, telemetry-ingest scanner_judge_seconds). 회차 이름표가 없어 모든 회차를 합친 값이다.
import type { ScanJudgeTime } from '../domain/ports.js';
import type { PrometheusQuery } from './prometheus-judgement-sources.js';

export const SCAN_JUDGE_P95_QUERY = 'histogram_quantile(0.95, sum by (le) (rate(scanner_judge_seconds_bucket[15m])))';

export class PrometheusScanJudgeTime implements ScanJudgeTime {
  constructor(private readonly prom: Pick<PrometheusQuery, 'scalar'>) {}

  p95Seconds(): Promise<number | null> {
    return this.prom.scalar(SCAN_JUDGE_P95_QUERY, Date.now());
  }
}
