// CS '다시 발권' 포트(F-06-3 T3). ops-svc가 purchase-svc 내부 경로를 부른다.
// 발권 큐 행의 다음 시도 시각을 지금으로 당기고, 주문 상태가 APPROVED가 아니면 not-approved다.
export type TicketIssueRequeueResult = 'ok' | 'not-found' | 'not-approved';

export interface TicketIssueRequeue {
  requeue(orderId: string): Promise<TicketIssueRequeueResult>;
}

export const TICKET_ISSUE_REQUEUE = Symbol('ops.ticket-issue-requeue');
