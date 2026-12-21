// SCR-002 회차 알림 신청 상태(listSubscriptions의 items, openapi SubscriptionState, ADR-0272 결정 2). 순수 함수다.
// 오픈 알림은 그 회차의 open이 true, 취소표 알림은 cancellationStatus가 ACTIVE일 때만 켜짐이다(끝난 신청은 cancellation이 true여도 꺼짐).
import { alertChannelsFromApi, DEFAULT_ALERT_CHANNELS, type AlertChannelChoice } from '../../../entities/subscription/index.ts';

export function subscriptionFlags(items: unknown, eventId: string): { open: boolean; cancel: boolean } {
  const off = { open: false, cancel: false };
  if (!Array.isArray(items)) return off;
  const mine = items.find((s): s is Record<string, unknown> => typeof s === 'object' && s !== null && (s as { eventId?: unknown }).eventId === eventId);
  if (!mine) return off;
  return { open: mine.open === true, cancel: mine.cancellationStatus === 'ACTIVE' };
}

/** 그 회차 신청의 알림 채널. 신청이 없거나 채널 칸이 없으면 기본값(브라우저·계정 알림함) */
export function subscriptionChannels(items: unknown, eventId: string): AlertChannelChoice {
  if (!Array.isArray(items)) return { ...DEFAULT_ALERT_CHANNELS };
  const mine = items.find((s): s is Record<string, unknown> => typeof s === 'object' && s !== null && (s as { eventId?: unknown }).eventId === eventId);
  return mine ? alertChannelsFromApi(mine.channels) : { ...DEFAULT_ALERT_CHANNELS };
}
