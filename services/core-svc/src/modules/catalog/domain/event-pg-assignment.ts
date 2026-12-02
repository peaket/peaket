// 도메인 포트: 운영 명령 12(PG_ASSIGN)가 회차 결제사 지정의 정본(event.pg_primary·pg_fallback)을 고친다(F-07-4, ADR-0349 결정 5, payment §2.2).
// 판매 승인은 같은 칸을 승인 트랜잭션에서 채우고, 이 포트는 승인 뒤 운영자가 명령 12로 바꾸는 길이다.
// ops-svc만 부르는 내부 HTTP 경로라 감사 로그를 남기고, 모르는 회차는 404·모르는 결제사 값은 422로 닫는다.
export const EVENT_PG_ASSIGNMENT_STORE = Symbol('EVENT_PG_ASSIGNMENT_STORE');

/** 회차 결제사 이름(payment §2.2). 시뮬레이터는 운영 지정 대상이 아니다(명령 12 허용 목록과 같다) */
export const EVENT_PG_NAMES = ['TOSS', 'PORTONE'] as const;
export type EventPgName = (typeof EVENT_PG_NAMES)[number];

/** 한 번의 쓰기. commandId는 감사 로그의 추적 값이라 없어도 된다 */
export interface EventPgAssignmentWrite {
  readonly eventId: string;
  readonly primary: EventPgName;
  readonly fallback?: EventPgName;
  readonly commandId?: string;
}

/** 쓴 뒤의 값(응답·감사 로그). fallback은 없으면 null이다 */
export interface EventPgAssignmentApplied {
  readonly productionId: string;
  readonly primary: EventPgName;
  readonly fallback: EventPgName | null;
}

export interface EventPgAssignmentStore {
  /** 회차가 없으면 undefined(404). 같은 값을 다시 써도 결과는 같다(멱등) */
  assign(write: EventPgAssignmentWrite, now: Date): Promise<EventPgAssignmentApplied | undefined>;
}

/** 모르는 결제사 이름이면 undefined */
export function eventPgNameOf(v: unknown): EventPgName | undefined {
  return v === 'TOSS' || v === 'PORTONE' ? v : undefined;
}
