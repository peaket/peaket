// 팬을 찾고, 가린 값을 열고, 승인 업무를 만드는 일. 팬 조회와 CS 처리함이 함께 쓴다(SCR-066, SCR-045)
export { canReclaimTicket, canReclaimTransfer, canRefundOrder, orderTarget, requestKindsFor, ticketTarget, type RequestTarget } from './model/approval-request';
export { caseStatusLabel, directionLabel, dueStateLabel, kstClock, kstDateTime, problemOf, problemText, statusBadge, statusLabel, tabsFor, wonText, type FanCase, type FanDetail, type FanOrder, type FanQueueEntry, type FanRestriction, type FanTab, type FanTicket, type FanTransfer, type OpsRole } from './model/fans';
export { fanCasesQuery, fanOrdersQuery, fanQuery, fanQueueQuery, fanTicketsQuery, fanTransfersQuery, searchFan, type FanMatches } from './model/fans-api';
export { useFanReveal, type Revealed } from './model/use-fan-reveal';
export { ApprovalRequestDialog } from './ui/ApprovalRequestDialog';
export { OrderPayer } from './ui/OrderPayer';
export { RevealDialog } from './ui/RevealDialog';
