// 파트너 홈 할 일 카드의 원천 포트(F-07-12-todo, ADR-0506). 정산 이의 기한은 payment-svc, 수락 안 한 스태프 초대는 identity-svc,
// 미처리 이상 표시는 ticket-svc가 주인이다. core-svc는 개수만 물어 PartnerTodoSummary의 세 칸을 채운다.
// 정본: openapi PartnerTodoSummary(정본 서비스가 답하지 않은 칸은 null), docs/api/proto/peaket/{payment,identity,ticket}/v1/partner_todo.proto.

/** 원천 셋. 실패(연결·시간 초과·거절)는 거부된 Promise이고, gRPC 실패는 code를 단다 */
export interface PartnerTodoSources {
  /** 그 파트너의 이의할 수 있는 정산서 개수와 가장 이른 기한(0건이면 null) */
  settlementDisputeSummary(promoterId: string): Promise<{ dueCount: number; earliestDueAt: Date | null }>;
  /** 그 파트너의 수락 안 한(만료 전) 스태프 초대 개수 */
  pendingStaffInvitationCount(promoterId: string): Promise<number>;
  /** 받은 회차들의 미처리(OPEN) 이상 표시 개수. 회차는 1~PARTNER_TODO_EVENT_IDS_MAX개 */
  openGateFlagCount(eventIds: readonly string[]): Promise<number>;
}

export const PARTNER_TODO_SOURCES = Symbol('catalog.PartnerTodoSources');

/** 원천 한 곳을 기다리는 상한(ADR-0506 결정 1, 데드라인 1초 [가정]). 넘으면 그 칸만 null이다 */
export const PARTNER_TODO_SOURCE_LIMIT_MS = 1_000;
/** 이상 표시 대상 회차: 끝난 지 30일 [가정] 안(ADR-0506 결정 2) */
export const PARTNER_TODO_EVENT_WINDOW_MS = 30 * 86_400_000;
/** 이상 표시 대상 회차 수 상한 500 [가정](ADR-0506 결정 2, ticket partner_todo.proto). 넘으면 원천을 부르지 않고 그 칸을 null로 둔다 */
export const PARTNER_TODO_EVENT_IDS_MAX = 500;

/** 원천 이름과 결과(지표 partner_todo_source_total{source,result}의 이름표 값, 계획 §3.2) */
export type PartnerTodoSource = 'payment' | 'identity' | 'ticket';
export type PartnerTodoSourceResult = 'ok' | 'error' | 'timeout' | 'too_many_events';

/** 개수 답이 쓸 만한가(0 이상의 정수). 음수·소수·숫자 아님은 '모르는 답'이다 */
export const isTodoCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
