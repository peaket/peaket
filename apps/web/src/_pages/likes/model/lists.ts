// SCR-054 카드 목록을 목업에서 만든다. 찜은 me 목업의 likedProductionIds(공연 단위, ADR-0093) + 판매 목록에서 내려간 지난 공연,
// 알림 신청은 like 목업이다. 공연 이름·포스터·기간·회차 시각은 production·performance·venue 목업에서 읽는다.
import { dateTimeText } from '@/shared/lib/kst';
import {
  ALERT_SUBSCRIPTIONS,
  ENDED_ALERT_SUBSCRIPTIONS,
  LIKED_PAST_PRODUCTION_IDS,
  PAST_PRODUCTIONS,
  PENDING_LIKE_PRODUCTION_IDS,
  canResubscribe,
  type AlertSubscription,
} from '@/entities/like';
import { ME } from '@/entities/me';
import { getPerformance } from '@/entities/performance';
import { getProduction, productionHref, type PosterArt } from '@/entities/production';
import {
  SUBSCRIPTION_CHANNEL_TEXT,
  SUBSCRIPTION_END_TEXT,
  SUBSCRIPTION_KIND_ICON,
  SUBSCRIPTION_KIND_LABEL,
} from '@/entities/subscription';
import { getVenue } from '@/entities/venue';
import type { AlertCard } from './alerts';

/** 화면 카드(목업·실서버 공통). LikeCardList가 그린다 */
export interface LiveCard {
  id: string;
  title: string;
  href?: string;
  posterUrl?: string;
  posterAlt?: string;
  art?: PosterArt;
  posterShort?: string;
  sub: string;
  badgeText: string;
  badgeCls: string;
  pending?: boolean;
}

/** openapi listWishes의 ProductionCard 가운데 화면이 쓰는 칸 */
export interface ServerWishCard {
  productionId?: string;
  eventId?: string;
  title?: string;
  posterUrl?: string;
  posterAlt?: string;
  placeName?: string;
  periodStart?: string;
  periodEnd?: string;
  nextOpenAt?: string | null;
  saleStatus?: 'UPCOMING' | 'ON_SALE' | 'SOLD_OUT' | 'ENDED';
}

const SALE_BADGE: Record<NonNullable<ServerWishCard['saleStatus']>, { text: string; cls: string }> = {
  UPCOMING: { text: '오픈 예정', cls: 'badge badge-primary' },
  ON_SALE: { text: '판매 중', cls: 'badge badge-success' },
  SOLD_OUT: { text: '매진', cls: 'badge badge-danger' },
  ENDED: { text: '지난 공연', cls: 'badge' },
};

/** 날짜 글 '2026-12-24' → '2026.12.24'(화면 표기) */
const dotDate = (s: string): string => s.replaceAll('-', '.');

/**
 * 실서버 찜 목록(openapi listWishes) → 화면 카드. productionId가 없는 줄은 버린다.
 * pendingIds는 `peaket.wishQueue`에 남은 공연이다('저장 대기' 배지).
 */
export function serverLikeCards(items: readonly ServerWishCard[], pendingIds: readonly string[] = []): LiveCard[] {
  return items.flatMap((c) => {
    const id = c.productionId;
    if (!id) return [];
    const badge = SALE_BADGE[c.saleStatus ?? 'ON_SALE'];
    const period = c.periodStart && c.periodEnd ? `${dotDate(c.periodStart)}~${dotDate(c.periodEnd)}` : undefined;
    const sub = c.saleStatus === 'UPCOMING' && c.nextOpenAt ? `${dateTimeText(Date.parse(c.nextOpenAt))} 오픈` : [period, c.placeName].filter(Boolean).join(' · ');
    return [
      {
        id,
        title: c.title ?? '',
        ...(c.eventId ? { href: `/events/${c.eventId}` } : {}),
        ...(c.posterUrl ? { posterUrl: c.posterUrl } : {}),
        ...(c.posterAlt ? { posterAlt: c.posterAlt } : {}),
        posterShort: c.title ?? '',
        sub,
        badgeText: badge.text,
        badgeCls: badge.cls,
        pending: pendingIds.includes(id),
      },
    ];
  });
}


export interface LikeCard {
  id: string;
  title: string;
  /** 공연 상세(첫 회차). 지난 공연은 상세가 없어 링크 없음 */
  href?: string;
  art: PosterArt;
  posterShort: string;
  /** 둘째 줄(오픈 일시·회차·공연장) */
  sub: string;
  badge: { text: string; cls: string };
  /** 오프라인에서 눌러 저장을 기다리는 찜 */
  pending: boolean;
}

function likeCard(id: string, pendingIds: readonly string[]): LikeCard | null {
  const p = getProduction(id);
  if (p) {
    const venue = getVenue(p.venueId)?.name ?? '';
    const rounds = p.performanceIds.length;
    const pending = pendingIds.includes(p.id);
    switch (p.status) {
      case 'upcoming':
        return { id: p.id, title: p.title, href: productionHref(p), art: p.poster.art, posterShort: p.poster.short, sub: `${p.openText} 오픈`, badge: { text: '오픈 예정', cls: 'badge badge-primary' }, pending };
      case 'sold_out':
        return { id: p.id, title: p.title, href: productionHref(p), art: p.poster.art, posterShort: p.poster.short, sub: `회차 ${rounds}개 · ${venue}`, badge: { text: '매진', cls: 'badge badge-danger' }, pending };
      case 'ended':
        return { id: p.id, title: p.title, href: productionHref(p), art: p.poster.art, posterShort: p.poster.short, sub: `${p.periodText} · ${venue}`, badge: { text: '지난 공연', cls: 'badge' }, pending };
      default:
        return { id: p.id, title: p.title, href: productionHref(p), art: p.poster.art, posterShort: p.poster.short, sub: `${p.periodText} · ${rounds}회차`, badge: { text: '판매 중', cls: 'badge badge-success' }, pending };
    }
  }
  const past = PAST_PRODUCTIONS.find((x) => x.id === id);
  if (!past) return null;
  return {
    id: past.id,
    title: past.title,
    art: past.posterArt,
    posterShort: past.posterShort,
    sub: `${past.lastShowText} · ${past.venueName}`,
    badge: { text: '지난 공연', cls: 'badge' },
    pending: pendingIds.includes(past.id),
  };
}

/** 관심 공연 카드(보드 순서: 찜한 공연 → 지난 공연) */
export function likeCards(offline: boolean): LikeCard[] {
  const pendingIds = offline ? PENDING_LIKE_PRODUCTION_IDS : [];
  return [...ME.likedProductionIds, ...LIKED_PAST_PRODUCTION_IDS].map((id) => likeCard(id, pendingIds)).filter((c): c is LikeCard => c !== null);
}

function alertItem(s: AlertSubscription): AlertCard {
  const p = getProduction(s.productionId);
  const past = p ? undefined : PAST_PRODUCTIONS.find((x) => x.id === s.productionId);
  const title = p?.title ?? past?.title ?? '';
  const perf = s.performanceId ? getPerformance(s.performanceId) : undefined;
  // 회차 단위 신청은 회차 시각, 공연 단위 오픈 알림은 오픈 일시, 지난 공연은 마지막 회차
  const when = perf?.label ?? (p ? `${p.openText} 오픈` : (past?.lastShowText ?? ''));
  const kindLabel = SUBSCRIPTION_KIND_LABEL[s.kind];
  return {
    id: s.id,
    // 목업은 공연 단위 신청도 있어 회차 ID가 없을 수 있다. 보드 동작에는 쓰지 않는다
    eventId: s.performanceId ?? s.id,
    kind: s.kind,
    title,
    when,
    kindLabel,
    kindIcon: SUBSCRIPTION_KIND_ICON[s.kind],
    channel: SUBSCRIPTION_CHANNEL_TEXT,
    nightPush: s.nightPush,
    endedText: s.ended ? SUBSCRIPTION_END_TEXT[s.ended] : undefined,
    resubscribe: canResubscribe(s),
    srLabel: `${title} ${when} ${kindLabel}`,
  };
}

/** 알림 신청 카드(끝난 신청도 함께, 끝나지 않은 것이 먼저인 보드 순서 그대로) */
export function alertItems(endedSample: boolean): AlertCard[] {
  return (endedSample ? ENDED_ALERT_SUBSCRIPTIONS : ALERT_SUBSCRIPTIONS).map(alertItem);
}
