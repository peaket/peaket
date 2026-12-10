// 도메인 포트: 판매 승인·정비 일이 회차 결제사 지정을 payment-svc에 알린다(F-07-4 남은 T2, payment §2.2 '회차별 지정').
// core event.pg_primary·pg_fallback이 정본이고, payment의 event_pg_config 사본을 같은 값으로 맞춘다.
// 실패는 승인 응답을 깨지 않는다: 경고 로그만 남기고 정비 일 sale-config-publish가 같은 함수로 다시 보낸다.
export type PgAssignment = 'TOSS' | 'PORTONE';

/** 보내는 회차 하나. updatedAtMs는 core-svc가 지정을 저장한 시각(payment는 더 늦은 값만 쓴다) */
export interface PgAssignmentWrite {
  eventId: string;
  primary: PgAssignment;
  fallback?: PgAssignment;
  updatedAtMs: number;
}

export interface PgAssignmentPublisher {
  /** 한 번에 보낸다. 하나라도 실패하면 던진다(부르는 쪽이 경고 로그만 남긴다) */
  publish(items: readonly PgAssignmentWrite[]): Promise<void>;
}

export const PG_ASSIGNMENT_PUBLISHER = Symbol('PG_ASSIGNMENT_PUBLISHER');

/** 주소가 없거나 직접 조립한 시험: 로그도 없이 아무것도 하지 않는다 */
export const UNWIRED_PG_ASSIGNMENT_PUBLISHER: PgAssignmentPublisher = Object.freeze({ publish: async () => {} });
