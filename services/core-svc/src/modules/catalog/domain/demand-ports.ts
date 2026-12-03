// 수요 예측 원천(오픈 알림 구독 수·지난 회차 진입 비율, ADR-0078). 운영 조립은 구독 수를 core 오픈 알림 신청으로 세고,
// 지난 회차 비율 원천이 생기기 전까지 빈 이력을 돌려줘 기본 비율로 계산한다(ADR-0401 결정 3).
import type { ForecastHistoryRow } from './demand-forecast.js';

export interface DemandForecastSource {
  subscribers(eventId: string): Promise<number>;
  history(eventId: string): Promise<readonly ForecastHistoryRow[]>;
}

export const DEMAND_FORECAST_SOURCE = Symbol('DEMAND_FORECAST_SOURCE');
