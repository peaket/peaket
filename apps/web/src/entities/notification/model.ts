// SCR-072 알림함의 실제 값(openapi listNotifications·createNotificationRead·createNotificationReadAll, d5 §5.36, FR-053).
// 서버가 만든 제목·본문을 그대로 쓰고, 화면은 분류·시각·읽음 여부·이동 주소만 덧붙인다(원문 개인정보를 새로 만들지 않는다).
// 목록·필터·커서·읽음·이동·실패 구분은 순수 함수라 node --test가 별칭 import 없이 바로 읽는다.
import { isUnauthorizedError } from '../../shared/api/refresh.ts';
import { kstDate, kstParts, parseTime } from '../../shared/lib/kst.ts';

export const NOTIFICATION_CATEGORIES = [
  'BOOKING',
  'PAYMENT',
  'CANCEL_REFUND',
  'TRANSFER',
  'ENTRY',
  'SUPPORT',
  'SECURITY',
  'EVENT_ALERT',
  'AD',
] as const;
/** 알림 읽음·모두 읽음으로 헤더 배지가 바뀌었을 때 같은 화면 안에 알린다 */
export const NOTIFICATIONS_CHANGED_EVENT = 'peaket:notifications-changed';
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

/** 계약의 분류 한글 이름(칩 묶음과 별개로 항목 배지에 쓴다) */
export const NOTIFICATION_CATEGORY_LABEL: Readonly<Record<NotificationCategory, string>> = {
  BOOKING: '예매',
  PAYMENT: '결제',
  CANCEL_REFUND: '취소·환불',
  TRANSFER: '양도',
  ENTRY: '입장',
  SUPPORT: '문의',
  SECURITY: '보안',
  EVENT_ALERT: '공연 알림',
  AD: '광고',
};

/** 항목 앞의 분류 아이콘(ds 아이콘 이름) */
export const NOTIFICATION_CATEGORY_ICON: Readonly<Record<NotificationCategory, string>> = {
  BOOKING: 'ticket',
  PAYMENT: 'won',
  CANCEL_REFUND: 'refresh',
  TRANSFER: 'transfer',
  ENTRY: 'scan',
  SUPPORT: 'help',
  SECURITY: 'shield',
  EVENT_ALERT: 'bell',
  AD: 'megaphone',
};

/** `url`이 없거나 열 수 없을 때 분류별로 보낼 기본 화면(d5 §5.36 '대상이 없어짐') */
export const NOTIFICATION_FALLBACK_HREF: Readonly<Record<NotificationCategory, string>> = {
  BOOKING: '/my/orders',
  PAYMENT: '/my/orders',
  CANCEL_REFUND: '/my/orders',
  TRANSFER: '/my/tickets',
  ENTRY: '/my/tickets',
  SUPPORT: '/help/inquiries',
  SECURITY: '/my/settings',
  EVENT_ALERT: '/my/likes',
  AD: '/',
};

/** 분류 칩 묶음(d5 §5.36). 예매·결제와 문의·보안은 한 칩으로 묶고 서버에는 쉼표로 함께 보낸다 */
export const NOTIFICATION_CATEGORY_FILTERS = [
  { key: 'booking', label: '예매·결제', categories: ['BOOKING', 'PAYMENT'] },
  { key: 'cancel', label: '취소·환불', categories: ['CANCEL_REFUND'] },
  { key: 'transfer', label: '양도', categories: ['TRANSFER'] },
  { key: 'entry', label: '입장', categories: ['ENTRY'] },
  { key: 'support', label: '문의·보안', categories: ['SUPPORT', 'SECURITY'] },
  { key: 'event', label: '공연 알림', categories: ['EVENT_ALERT'] },
  { key: 'ad', label: '광고', categories: ['AD'] },
] as const;
export type NotificationFilterKey = (typeof NOTIFICATION_CATEGORY_FILTERS)[number]['key'];

/** 화면 탭. 서버의 unreadOnly와 같은 뜻이다 */
export type NotificationTab = 'all' | 'unread';

/** 계약 listNotifications의 항목 가운데 화면이 읽는 칸 */
export interface NotificationRow {
  notificationId: string;
  category: string;
  kind?: string;
  title: string;
  body: string;
  url?: string | null;
  createdAt: string;
  readAt?: string | null;
}

/** 화면에 그리는 알림 하나. 서버 문구는 그대로 옮긴다 */
export interface NotificationItem {
  id: string;
  category: NotificationCategory;
  categoryLabel: string;
  /** ds 아이콘 이름('ticket' 등) */
  icon: string;
  title: string;
  body: string;
  createdAt: string;
  readAt: string | null;
  unread: boolean;
  /** '10분 전'·'어제'·'10/24' */
  timeText: string;
  /** 항목을 눌렀을 때 갈 같은 출처 내부 경로. 언제나 안전한 값이다 */
  href: string;
}

export function isNotificationCategory(raw: string): raw is NotificationCategory {
  return (NOTIFICATION_CATEGORIES as readonly string[]).includes(raw);
}

export function categoryOf(raw: string): NotificationCategory {
  return isNotificationCategory(raw) ? raw : 'EVENT_ALERT';
}

/** 분류 칩 → openapi `category`(쉼표로 여럿). 전체(null)면 파라미터를 보내지 않는다 */
export function categoryParamOf(key: NotificationFilterKey | null): string | undefined {
  const filter = NOTIFICATION_CATEGORY_FILTERS.find((f) => f.key === key);
  return filter ? filter.categories.join(',') : undefined;
}

/** 같은 출처의 허용한 앞부분만 연다(서버 safeNotificationInboxUrl과 같은 규칙을 화면에서도 한 번 더 지킨다) */
const URL_PREFIXES = ['/my/', '/events/', '/help/', '/queue/', '/productions/'] as const;

export function isSafeNotificationUrl(raw: string | null | undefined): raw is string {
  if (!raw || raw.length > 1_024) return false;
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) return false;
  if (/[\u0000-\u001f\u007f]/.test(raw)) return false;
  return raw === '/my' || URL_PREFIXES.some((prefix) => raw.startsWith(prefix));
}

/** 항목의 이동 주소. 서버 url을 쓰되 열 수 없으면 분류별 기본 화면으로 보낸다 */
export function notificationTarget(item: { url?: string | null; category: NotificationCategory }): { href: string; fallback: boolean } {
  if (isSafeNotificationUrl(item.url)) return { href: item.url, fallback: false };
  return { href: NOTIFICATION_FALLBACK_HREF[item.category] ?? '/', fallback: true };
}

/** 서버가 만든 시각을 화면 문구로. 오래된 것은 날짜, 어제는 '어제', 오늘은 분·시간 전이다 */
export function timeAgoText(iso: string, now: number): string {
  const at = parseTime(iso);
  if (at === undefined) return '';
  const diff = now - at;
  if (!Number.isFinite(diff) || diff < 0) return '방금';
  if (diff < 60_000) return '방금';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}분 전`;
  const day = kstDate(at);
  const today = kstDate(now);
  if (day === today) return `${Math.max(1, Math.floor(diff / 3_600_000))}시간 전`;
  if (day === kstDate(now - 86_400_000)) return '어제';
  const parts = kstParts(at);
  return day.slice(0, 4) === today.slice(0, 4) ? `${parts.m}/${parts.d}` : `${day.slice(0, 4)}.${parts.m}.${parts.d}`;
}

/** listNotifications의 items → 화면 항목. 최근 순은 서버가 정한 순서를 그대로 둔다 */
export function notificationItems(rows: readonly NotificationRow[], now: number): NotificationItem[] {
  const items: NotificationItem[] = [];
  for (const row of rows) {
    const id = typeof row.notificationId === 'string' ? row.notificationId.trim() : '';
    if (!id) continue;
    const category = categoryOf(row.category);
    const title = typeof row.title === 'string' ? row.title : '';
    const body = typeof row.body === 'string' ? row.body : '';
    const readAt = typeof row.readAt === 'string' && row.readAt !== '' ? row.readAt : null;
    const createdAt = typeof row.createdAt === 'string' ? row.createdAt : '';
    const target = notificationTarget({ url: row.url ?? null, category });
    items.push({
      id,
      category,
      categoryLabel: NOTIFICATION_CATEGORY_LABEL[category],
      icon: NOTIFICATION_CATEGORY_ICON[category],
      title,
      body,
      createdAt,
      readAt,
      unread: readAt === null,
      timeText: timeAgoText(createdAt, now),
      href: target.href,
    });
  }
  return items;
}

export function unreadCountOf(items: readonly NotificationItem[]): number {
  return items.filter((item) => item.unread).length;
}

/** 한 항목을 읽음으로 바꾼다. unreadOnly 목록에서는 항목을 뺀다(서버 unreadOnly와 같은 모양) */
export function withRead(items: readonly NotificationItem[], id: string, readAt: string, unreadOnly = false): NotificationItem[] {
  const next = items.map((item) => (item.id === id && item.unread ? { ...item, readAt, unread: false } : item));
  return unreadOnly ? next.filter((item) => item.id !== id) : next;
}

export function markAllRead(items: readonly NotificationItem[], readAt: string): NotificationItem[] {
  return items.map((item) => (item.unread ? { ...item, readAt, unread: false } : item));
}

/** 다음 쪽을 이어 붙인다. 같은 알림이 두 번 오면 처음 것만 남긴다(커서가 겹쳐도 화면이 늘지 않게) */
export function appendNotificationPage(current: readonly NotificationItem[], next: readonly NotificationItem[]): NotificationItem[] {
  const seen = new Set(current.map((item) => item.id));
  const out = [...current];
  for (const item of next) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

/** 탭·분류 칩으로 거른 목록(미리보기 보드와 순수 시험이 쓴다. 실서버는 같은 조건을 API에 보낸다) */
export function filterNotificationItems(
  items: readonly NotificationItem[],
  tab: NotificationTab,
  filter: NotificationFilterKey | null,
): NotificationItem[] {
  const categories = NOTIFICATION_CATEGORY_FILTERS.find((f) => f.key === filter)?.categories;
  return items.filter((item) => (tab === 'unread' ? item.unread : true) && (!categories || (categories as readonly string[]).includes(item.category)));
}

export type NotificationFailure = 'login' | 'error';

/** 401(갱신 뒤에도)이면 로그인 화면으로, 그 밖(5xx·연결 실패)은 다시 시도 안내다 */
export function notificationFailureScreen(e: unknown): NotificationFailure {
  return isUnauthorizedError(e) ? 'login' : 'error';
}

/** 5xx에만 서버가 실은 문의 번호(traceId)를 읽는다(4xx의 내부 값은 화면에 보이지 않는다) */
export function notificationTraceId(e: unknown): string | undefined {
  if (typeof e !== 'object' || e === null) return undefined;
  const status = (e as { status?: unknown }).status;
  if (typeof status !== 'number' || status < 500) return undefined;
  const traceId = (e as { traceId?: unknown }).traceId;
  return typeof traceId === 'string' && traceId !== '' ? traceId : undefined;
}
