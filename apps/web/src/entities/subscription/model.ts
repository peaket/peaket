// 알림 신청(openapi SubscriptionState)을 화면에 그릴 때 쓰는 이름표(SCR-054, FR-004·018).
// 관심 공연 화면의 실제 목록과 미리보기 보드가 같은 이름을 쓰도록 한곳에 둔다.

/** 화면의 알림 종류(계약 kind OPEN·CANCELLATION) */
export type SubscriptionKind = 'open' | 'cancel';

/** 신청이 끝난 까닭(계약 endReason) */
export type SubscriptionEndReason = 'SENT_MAX' | 'BOOKED' | 'SALE_ENDED';

export const SUBSCRIPTION_KIND_LABEL: Record<SubscriptionKind, string> = { open: '오픈 알림', cancel: '취소표 알림' };
/** 배지 아이콘(키트 ic-이름) */
export const SUBSCRIPTION_KIND_ICON: Record<SubscriptionKind, 'bell' | 'ticket'> = { open: 'bell', cancel: 'ticket' };
/** 보내는 길(채널) 글. 웹 푸시를 켜지 않은 밤에는 이메일만 간다 */
export const SUBSCRIPTION_CHANNEL_TEXT = '웹 푸시·이메일';

/** 끝난 까닭 글(d5 §5.28). 판매 종료로 끝난 신청에는 [다시 신청]을 두지 않는다 */
export const SUBSCRIPTION_END_TEXT: Record<SubscriptionEndReason, string> = {
  SENT_MAX: '취소표 알림을 5번 보내 신청을 마쳤습니다',
  BOOKED: '이 회차를 예매하셔서 신청을 마쳤습니다',
  SALE_ENDED: '판매가 끝나 신청을 마쳤습니다',
};
