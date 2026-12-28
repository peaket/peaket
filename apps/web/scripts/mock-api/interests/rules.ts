// 찜·알림 신청·예매 제한의 답 모양
import { CARDS, withOrigin } from '../fixtures/cards.ts';

/** 처음 찜한 공연(가짜 API를 띄울 때) */
export const INITIAL_WISHES = ['musical', 'lumen', 'orchestra'].map((k) => CARDS[k]!.productionId);

/** 찜 목록(openapi listWishes 200). productionIds를 주면 그 가운데 찜한 것만(최대 50개, HOT-311) */
export function wishPage(origin: string, wished = new Set(INITIAL_WISHES), productionIds: string[] | undefined = undefined) {
  const all = Object.values(CARDS).filter((c) => wished.has(c.productionId));
  const items = productionIds ? all.filter((c) => productionIds.includes(c.productionId)) : all;
  return withOrigin({ items, nextCursor: null }, origin);
}

/** 알림 신청 상태(openapi listSubscriptions 200) */
export function subscriptionPage(eventIds: string[], alerts: Set<string>, cancels = new Set<string>()) {
  return { items: eventIds.map((eventId) => subscriptionState(eventId, alerts, cancels)), nextCursor: null };
}

export function subscriptionState(eventId: string, alerts: Set<string>, cancels: Set<string>) {
  const c = cancels.has(eventId);
  return { eventId, open: alerts.has(eventId), cancellation: c, nightPush: false, cancellationStatus: c ? 'ACTIVE' : null, endReason: null, sentCount: 0 };
}

/** 내 예매 제한(openapi getMyBookingRestriction 200, ADR-0213). 시각은 지금 기준 */
export function bookingRestriction(kind: string, nowMs: number) {
  if (kind === 'none' || !kind) return { status: 'NONE' };
  const at = (days: number) => new Date(nowMs + days * 86_400_000).toISOString();
  return {
    status: 'ACTIVE',
    restrictionId: kind === 'fraud' ? 'rst-mock-fraud' : 'rst-mock-0001',
    reasonCode: kind === 'fraud' ? 'FRAUD' : 'LIMIT_EVASION',
    startsAt: at(-1),
    endsAt: kind === 'overdue' ? at(30) : null,
    appealDueAt: kind === 'overdue' ? at(-0.5) : at(2),
  };
}
