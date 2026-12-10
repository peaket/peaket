// 수요 예측 입력 원천(ADR-0078 결정 1 '구독 수는 core-svc가 회차별 수만 넘긴다', ADR-0401 결정 3, ADR-0416 결정 2).
// 운영 조립은 core 오픈 알림 신청(kind OPEN·status ACTIVE)을 core_ops 연결로 센다(drizzle-open-subscribers.ts). 계정은 넘기지 않는다.
export interface DemandSubscriberSource {
  subscribers(eventId: string): Promise<number>;
}

export const DEMAND_SUBSCRIBER_SOURCE = Symbol('DEMAND_SUBSCRIBER_SOURCE');
