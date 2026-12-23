// 부정 예매 요약 내보내기(ADR-0171 결정 6, ADR-0526). 사건이 있는 회차마다 요약 파일 하나를 분석 수집에 쓴다.
// 바뀌지 않은 회차도 날마다 다시 쓴다: 브론즈 보존이 90일이라, 판매가 긴 회차의 요약이 R3 마감 전에 지워지지 않게 한다.
// 한 회차가 실패해도 나머지는 계속하고, 실패 수를 돌려줘 부르는 쪽이 끝 코드로 알린다.
import { fraudSummaryRows } from '../domain/fraud-summary.js';
import type { FraudSummaryIntake, FraudSummarySource } from '../domain/ports.js';

/** 요약을 계속 쓰는 기간: 사건을 만든 뒤 365일 [가정]. 가장 먼 공연의 R3 마감까지 덮는다 */
export const FRAUD_SUMMARY_LOOKBACK_MS = 365 * 86_400_000;

export interface FraudSummaryExportResult {
  readonly written: number;
  readonly failed: number;
}

export async function exportFraudSummaries(d: {
  source: FraudSummarySource;
  intake: FraudSummaryIntake;
  nowMs: number;
  onError?: (eventId: string, e: unknown) => void;
}): Promise<FraudSummaryExportResult> {
  let written = 0;
  let failed = 0;
  for (const eventId of await d.source.eventsWithCases(d.nowMs - FRAUD_SUMMARY_LOOKBACK_MS)) {
    try {
      await d.intake.write(eventId, fraudSummaryRows(await d.source.casesOf(eventId)), d.nowMs);
      written += 1;
    } catch (e) {
      failed += 1;
      d.onError?.(eventId, e);
    }
  }
  return { written, failed };
}
