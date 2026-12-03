// 수요 예측 원천 어댑터. 구독 수는 넘겨받은 함수로 센다(DB 조립은 core 오픈 알림 신청 수, drizzle-open-subscribers.ts).
// 지난 회차 이력은 정본이 ops-svc의 골드 뷰 mtr_demand_ratio로 정했고 그 뷰가 아직 없어 늘 빈 이력이다(ADR-0078 결정 1, ADR-0401 결정 3).
import type { DemandForecastSource } from '../domain/demand-ports.js';
import type { ForecastHistoryRow } from '../domain/demand-forecast.js';

export class EmptyDemandForecastSource implements DemandForecastSource {
  constructor(private readonly subscribersOf: (eventId: string) => Promise<number> = async () => 0) {}

  subscribers(eventId: string): Promise<number> {
    return this.subscribersOf(eventId);
  }

  async history(): Promise<readonly ForecastHistoryRow[]> {
    return [];
  }
}
