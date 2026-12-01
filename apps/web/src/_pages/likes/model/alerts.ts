// SCR-054 알림 신청 탭의 실제 값(openapi listSubscriptions·createEventSubscription·deleteEventSubscriptions).
// 계약의 SubscriptionState는 회차 ID만 주므로, 화면에 보일 공연명·회차 시각은 GET /v1/events/{eventId}의 공개 요약에서 읽는다.
// 목업(alertItems)과 같은 카드 모양을 쓰되, 이 파일은 목업 상수를 읽지 않는다(실제 경로에 목업이 새지 않게 한다).
// 순수 함수만 두어 node --test가 별칭 없이 바로 읽는다.
import {
  SUBSCRIPTION_CHANNEL_TEXT,
  SUBSCRIPTION_END_TEXT,
  SUBSCRIPTION_KIND_ICON,
  SUBSCRIPTION_KIND_LABEL,
  type SubscriptionEndReason,
  type SubscriptionKind,
} from '../../../entities/subscription/index.ts';
import { isUnauthorizedError } from '../../../shared/api/refresh.ts';
import { dateTimeText, parseTime } from '../../../shared/lib/kst.ts';

/** 화면에 그리는 알림 카드. 목업과 실서버가 같은 모양을 쓴다 */
export interface AlertCard {
  id: string;
  /** 회차 ID(끄기·다시 신청 경로) */
  eventId: string;
  kind: SubscriptionKind;
  title: string;
  /** 회차 시각 또는 '회차 정보를 확인할 수 없습니다' */
  when: string;
  kindLabel: string;
  kindIcon: 'bell' | 'ticket';
  channel: string;
  nightPush: boolean;
  /** 끝났으면 까닭 글 */
  endedText?: string;
  /** [다시 신청]을 보인다(판매 종료로 끝난 신청은 아니다) */
  resubscribe: boolean;
  /** 버튼의 화면 낭독용 덧붙임(공연·회차·알림 종류) */
  srLabel: string;
}

/** openapi SubscriptionState 가운데 화면이 읽는 칸. 생성 타입과 모양이 같다 */
export interface AlertStateRow {
  eventId?: string;
  open?: boolean;
  cancellation?: boolean;
  nightPush?: boolean;
  cancellationStatus?: 'ACTIVE' | 'ENDED' | null;
  endReason?: SubscriptionEndReason | null;
}

/** GET /v1/events/{eventId}에서 화면이 읽는 칸 */
export interface AlertEventInfo {
  title?: string;
  startsAt?: string;
}

const NO_TITLE = '공연 정보를 확인할 수 없습니다';
const NO_WHEN = '회차 정보를 확인할 수 없습니다';

/** 카드 하나의 안정된 키. 같은 회차의 오픈 알림·취소표 알림은 서로 다른 카드다 */
export function alertId(eventId: string, kind: SubscriptionKind): string {
  return `${eventId}:${kind}`;
}

/** GET /v1/events/{eventId} 본문 → 화면이 쓰는 공연명·회차 시각. 모양이 틀리면 null */
export function eventInfoOf(body: unknown): AlertEventInfo | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as { title?: unknown; startsAt?: unknown };
  const title = typeof b.title === 'string' && b.title.trim() !== '' ? b.title.trim() : undefined;
  const startsAt = typeof b.startsAt === 'string' && parseTime(b.startsAt) !== undefined ? b.startsAt : undefined;
  return title || startsAt ? { ...(title ? { title } : {}), ...(startsAt ? { startsAt } : {}) } : null;
}

/**
 * listSubscriptions의 items → 화면 카드. 한 회차에 오픈 알림과 취소표 알림이 함께 있으면 카드도 둘이다.
 * events는 회차 ID(소문자) → 공개 요약이다. 요약을 못 읽은 회차도 신청 자체는 보여 주고, 공연명·시각만 안내 문구로 대신한다.
 */
export function alertCards(rows: readonly AlertStateRow[], events: ReadonlyMap<string, AlertEventInfo> = new Map()): AlertCard[] {
  const cards: AlertCard[] = [];
  for (const row of rows) {
    const eventId = typeof row.eventId === 'string' ? row.eventId.trim() : '';
    if (!eventId) continue;
    const info = events.get(eventId) ?? events.get(eventId.toLowerCase());
    if (row.open === true) cards.push(alertCard(eventId, 'open', row, info));
    if (row.cancellation === true) cards.push(alertCard(eventId, 'cancel', row, info));
  }
  return cards;
}

function alertCard(eventId: string, kind: SubscriptionKind, row: AlertStateRow, info: AlertEventInfo | undefined): AlertCard {
  const title = info?.title?.trim() || NO_TITLE;
  const starts = info?.startsAt ? parseTime(info.startsAt) : undefined;
  const when = starts === undefined ? NO_WHEN : dateTimeText(starts);
  const kindLabel = SUBSCRIPTION_KIND_LABEL[kind];
  const ended = kind === 'cancel' && row.cancellationStatus === 'ENDED';
  const reason = ended ? row.endReason ?? undefined : undefined;
  return {
    id: alertId(eventId, kind),
    eventId,
    kind,
    title,
    when,
    kindLabel,
    kindIcon: SUBSCRIPTION_KIND_ICON[kind],
    channel: SUBSCRIPTION_CHANNEL_TEXT,
    nightPush: row.nightPush === true,
    ...(ended ? { endedText: reason ? SUBSCRIPTION_END_TEXT[reason] : '신청이 끝났습니다' } : {}),
    resubscribe: ended && reason !== 'SALE_ENDED',
    srLabel: `${title} ${when} ${kindLabel}`,
  };
}

/** 탭 배지 숫자: 끝나지 않은 신청만 센다 */
export function activeAlertCount(items: readonly AlertCard[]): number {
  return items.filter((a) => a.endedText === undefined).length;
}

/** 낙관적 갱신 한 번. before는 실패했을 때 되돌릴 값이다 */
export type AlertChange =
  | { type: 'off'; id: string }
  | { type: 'resubscribe'; id: string }
  | { type: 'night'; id: string; nightPush: boolean };

export interface AlertUpdate {
  before: readonly AlertCard[];
  after: AlertCard[];
}

/**
 * 화면 카드에 낙관적 갱신을 적용한다.
 * - off: 카드를 바로 뺀다.
 * - resubscribe: 끝난 신청을 다시 살린다.
 * - night: 같은 회차의 두 카드를 함께 바꾼다(서버도 한 회차의 밤 설정을 하나로 본다).
 */
export function alertUpdate(cards: readonly AlertCard[], change: AlertChange): AlertUpdate {
  const before = cards;
  switch (change.type) {
    case 'off':
      return { before, after: cards.filter((c) => c.id !== change.id) };
    case 'resubscribe':
      return {
        before,
        after: cards.map((c) => (c.id === change.id && c.endedText !== undefined ? { ...c, endedText: undefined, resubscribe: false } : c)),
      };
    case 'night': {
      const target = cards.find((c) => c.id === change.id);
      if (!target) return { before, after: [...cards] };
      return { before, after: cards.map((c) => (c.eventId === target.eventId ? { ...c, nightPush: change.nightPush } : c)) };
    }
  }
}

/** 실패 원복. 저장해 둔 before를 그대로 돌려준다 */
export function alertRollback(update: AlertUpdate): AlertCard[] {
  return [...update.before];
}

/** 401이면 로그인 안내, 그 밖의 실패는 문의 번호·다시 시도 화면이다 */
export function alertFailureScreen(e: unknown): 'guest' | 'error' {
  return isUnauthorizedError(e) ? 'guest' : 'error';
}

/** 5xx·4xx 안내 문구. 서버 title·detail 원문은 쓰지 않는다 */
export function alertFailureText(e: unknown, action: AlertChange['type']): string {
  const o = typeof e === 'object' && e !== null ? (e as { status?: unknown; type?: unknown }) : {};
  if (action === 'resubscribe' && (o.status === 410 || o.type === 'sale-ended')) return '판매가 끝나 다시 신청할 수 없습니다';
  if (o.type === 'subscription-limit') return '알림 신청을 더 할 수 없습니다. 다른 신청을 끄고 다시 시도해 주세요';
  const what = action === 'off' ? '알림을 끄지 못했습니다' : action === 'resubscribe' ? '알림을 다시 신청하지 못했습니다' : '밤 웹 푸시 설정을 바꾸지 못했습니다';
  return `${what}. 잠시 뒤 다시 시도해 주세요`;
}

/** 오류 응답의 문의 번호(traceId). 없으면 undefined */
export function traceIdOf(e: unknown): string | undefined {
  const t = typeof e === 'object' && e !== null ? (e as { traceId?: unknown }).traceId : undefined;
  return typeof t === 'string' && t !== '' ? t : undefined;
}
