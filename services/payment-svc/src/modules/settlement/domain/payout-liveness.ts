// 지급 건이 살아 있는지, 보냈는데 답을 모르는지를 정하는 순수 함수(ADR-0466 결정 2·4, settlement §5.3 '보내는 중인 정산건').
// 저장소 둘(메모리·Drizzle)과 응용 층이 같은 뜻을 쓴다.
import type { PayoutRecord, PayoutStatus } from './settlement.js';

/** 돈이 나갔거나 나갈 수 있는 지급 건의 상태. 하나라도 있으면 정산서를 빼거나 새 판을 만들지 않는다 */
export const LIVE_PAYOUT_STATUSES = ['REQUESTED', 'IN_PROGRESS', 'COMPLETED'] as const satisfies readonly PayoutStatus[];

export const isLivePayout = (p: Pick<PayoutRecord, 'status'>): boolean => (LIVE_PAYOUT_STATUSES as readonly PayoutStatus[]).includes(p.status);

/** 보내는 중: 적었지만 결제사 지급 ID를 아직 모른다. updated_at이 마지막으로 보내기를 잡은 시각이다 */
export const isUnansweredPayout = (p: Pick<PayoutRecord, 'status' | 'pgPayoutId'>): boolean => p.status === 'REQUESTED' && p.pgPayoutId === null;

/** 답을 이만큼 모르면 사람에게 알린다(1시간 [가정], 만든 때부터) */
export const UNANSWERED_ALERT_MS = 60 * 60_000;

/** 보류되거나 옛 판이 된 정산서인데 지급이 살아 있으면 안 되는 상태(대조가 찾는다) */
export const PULLED_STATEMENT_STATUSES = ['HELD', 'SUPERSEDED', 'CARRIED_OVER'] as const;
