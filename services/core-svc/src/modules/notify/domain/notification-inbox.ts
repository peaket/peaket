// 알림함(인앱 알림 이력) 도메인(FR-053, SCR-072, docs/features/notify.md §4.11, ADR-0390).
// 저장하는 것은 논리 알림 하나와 문구 변수뿐이다. 제목·본문은 읽을 때 코드 문안으로 그리고,
// 응답에는 주소·전화번호·본문 원문을 싣지 않는다.
import { FAN_NOTICE_KINDS, messageOf, type FanNoticeKind, type Vars } from './fan-notify.js';

export const NOTIFICATION_INBOX_CATEGORIES = [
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
export type NotificationInboxCategory = (typeof NOTIFICATION_INBOX_CATEGORIES)[number];

/** 한 번에 받는 건수. 계약 Limit은 100까지 열려 있지만 정본 §4.11의 상한은 50이다 */
export const NOTIFICATION_INBOX_LIMIT_DEFAULT = 20;
export const NOTIFICATION_INBOX_LIMIT_MAX = 50;

/** 화면이 열 수 있는 같은 출처 상대 경로의 앞부분(notify §4.11). 이 밖의 링크는 대상 화면 기본 경로로 대신한다 */
const URL_PREFIXES = ['/my/', '/events/', '/help/', '/queue/', '/productions/'] as const;
const UUID_TEXT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_LIKE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const PHONE_LIKE = /(?:\+?82[-\s]?)?0?1[016789][-\s]?\d{3,4}[-\s]?\d{4}/;

export interface NotificationInboxRecord {
  readonly id: string;
  readonly accountId: string;
  /** 채널을 뺀 논리 알림 키. (account_id, logical_key)가 유일이다 */
  readonly logicalKey: string;
  readonly kind: string;
  readonly category: NotificationInboxCategory;
  readonly targetRef: string | null;
  readonly vars: Vars;
  readonly templateVersion: string;
  readonly createdAt: Date;
  readonly readAt: Date | null;
}

/** 키셋 커서. 최근 순(created_at DESC, id ASC)의 마지막 행을 가리킨다 */
export interface NotificationInboxCursor {
  readonly createdAt: Date;
  readonly id: string;
}

export interface NotificationInboxListQuery {
  readonly categories: readonly NotificationInboxCategory[];
  readonly unreadOnly: boolean;
  readonly cursor: NotificationInboxCursor | null;
  readonly limit: number;
}

export interface NotificationInboxItemView {
  readonly notificationId: string;
  readonly category: NotificationInboxCategory;
  readonly kind: string;
  readonly title: string;
  readonly body: string;
  readonly url: string | null;
  readonly createdAt: string;
  readonly readAt: string | null;
}

export interface NotificationInboxPageView {
  readonly items: NotificationInboxItemView[];
  readonly nextCursor: string | null;
  readonly unreadCount: number;
}

export type NotificationInboxQueryProblem = 'invalid-category' | 'invalid-cursor' | 'invalid-limit';

const CATEGORY_SET: ReadonlySet<string> = new Set(NOTIFICATION_INBOX_CATEGORIES);
const KNOWN_KINDS: ReadonlySet<string> = new Set(FAN_NOTICE_KINDS);

export const isNotificationInboxCategory = (v: string): v is NotificationInboxCategory => CATEGORY_SET.has(v);

/**
 * 쉼표로 이은 분류를 읽는다. 모르는 값·빈 값은 400이다(openapi listNotifications).
 * 같은 분류가 여러 번 와도 한 번만 쓴다.
 */
export function parseNotificationInboxCategories(raw: string | undefined): { categories: NotificationInboxCategory[] } | { problem: 'invalid-category' } {
  if (raw === undefined) return { categories: [] };
  const out: NotificationInboxCategory[] = [];
  for (const part of raw.split(',')) {
    const value = part.trim();
    if (!isNotificationInboxCategory(value)) return { problem: 'invalid-category' };
    if (!out.includes(value)) out.push(value);
  }
  return { categories: out };
}

export function isNotificationInboxLimit(v: number | undefined): v is number | undefined {
  return v === undefined || (Number.isInteger(v) && v >= 1 && v <= NOTIFICATION_INBOX_LIMIT_MAX);
}

export function encodeNotificationInboxCursor(r: { createdAt: Date; id: string }): string {
  return Buffer.from(`v1:${r.createdAt.getTime()}:${r.id}`, 'utf8').toString('base64url');
}

/** 잘못된 커서는 null이다(호출자가 400으로 바꾼다). 모양이 맞지 않는 값을 조용히 처음부터 다시 읽지 않는다 */
export function decodeNotificationInboxCursor(raw: string): NotificationInboxCursor | null {
  let text: string;
  try {
    text = Buffer.from(raw, 'base64url').toString('utf8');
  } catch {
    return null;
  }
  const m = /^v1:(\d+):([0-9a-f-]{36})$/i.exec(text);
  if (!m || !UUID_TEXT.test(m[2]!)) return null;
  const at = Number(m[1]);
  if (!Number.isSafeInteger(at) || at < 0) return null;
  return { createdAt: new Date(at), id: m[2]!.toLowerCase() };
}

/** 같은 출처의 허용한 앞부분만 연다. `//`·역슬래시·제어 문자·너무 긴 주소는 버린다 */
export function safeNotificationInboxUrl(raw: string | undefined): string | null {
  if (!raw || raw.length > 1_024) return null;
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) return null;
  if (/[\u0000-\u001f\u007f]/.test(raw)) return null;
  if (raw === '/my' || URL_PREFIXES.some((prefix) => raw.startsWith(prefix))) return raw;
  return null;
}

/** 문구 변수에서 이메일·전화번호 꼴 값과 문자열이 아닌 값을 걸러 낸다. 원문 개인정보가 응답으로 새지 않게 하는 마지막 그물이다 */
function renderableVars(vars: Vars): Vars {
  const out: Vars = {};
  for (const [key, value] of Object.entries(vars)) {
    if (value === null) {
      out[key] = null;
      continue;
    }
    if (typeof value === 'number' || typeof value === 'boolean') {
      out[key] = value;
      continue;
    }
    if (typeof value !== 'string') continue;
    // UUID·내부 경로의 숫자 열이 전화번호 꼴로 걸리지 않게 기존 변수 검사(VARS_ALLOWED)와 같은 예외를 둔다
    const uuidLike = (key === 'ticketId' || key === 'offerId' || key === 'orderId') && UUID_TEXT.test(value);
    const internalPath = key === 'url' && value.startsWith('/');
    if (!uuidLike && !internalPath && (EMAIL_LIKE.test(value) || PHONE_LIKE.test(value))) continue;
    out[key] = value;
  }
  return out;
}

const FALLBACK: Readonly<Record<NotificationInboxCategory, { title: string; body: string; url: string | null }>> = {
  BOOKING: { title: '예매 안내가 도착했습니다', body: '마이 주문에서 예매 내역을 확인해 주세요.', url: '/my/orders' },
  PAYMENT: { title: '결제 안내가 도착했습니다', body: '마이 주문에서 결제 내역을 확인해 주세요.', url: '/my/orders' },
  CANCEL_REFUND: { title: '취소·환급 안내가 도착했습니다', body: '마이 주문에서 취소·환급 내역을 확인해 주세요.', url: '/my/orders' },
  TRANSFER: { title: '양도 안내가 도착했습니다', body: '마이 티켓에서 양도 내역을 확인해 주세요.', url: '/my/tickets' },
  ENTRY: { title: '입장 안내가 도착했습니다', body: '마이 티켓에서 입장 안내를 확인해 주세요.', url: '/my/tickets' },
  SUPPORT: { title: '문의 안내가 도착했습니다', body: '고객센터 문의 내역에서 확인해 주세요.', url: '/help/inquiries' },
  SECURITY: { title: '보안 안내가 도착했습니다', body: '계정 설정에서 최근 활동을 확인해 주세요.', url: '/my/settings' },
  EVENT_ALERT: { title: '공연 알림이 도착했습니다', body: '공연 상세에서 안내를 확인해 주세요.', url: null },
  AD: { title: '피켓 소식이 도착했습니다', body: '새로운 소식을 확인해 주세요.', url: null },
};

/**
 * 저장한 종류·변수로 읽을 때 문구를 만든다. 모르는 종류나 문안이 없는 판은 분류별 기본 문구로 대체한다.
 * `vars` 자체를 응답에 싣지 않고, 제목·본문·허용한 내부 링크만 돌려준다.
 */
export function notificationInboxItemView(r: NotificationInboxRecord): NotificationInboxItemView {
  let title: string;
  let body: string;
  let url: string | null;
  if (KNOWN_KINDS.has(r.kind)) {
    const msg = messageOf(r.kind as FanNoticeKind, renderableVars(r.vars));
    title = msg.title;
    body = msg.body;
    url = safeNotificationInboxUrl(msg.url);
  } else {
    const fallback = FALLBACK[r.category];
    title = fallback.title;
    body = fallback.body;
    url = fallback.url;
  }
  return {
    notificationId: r.id,
    category: r.category,
    kind: r.kind,
    title,
    body,
    url,
    createdAt: r.createdAt.toISOString(),
    readAt: r.readAt === null ? null : r.readAt.toISOString(),
  };
}

/** 같은 알림이 여러 채널로 나가도 논리 키는 채널을 뺀 하나다(ADR-0390) */
export function notificationInboxLogicalKey(o: { kind: string; targetId: string; discriminator?: string; accountId: string }): string {
  return [o.kind, o.targetId, ...(o.discriminator ? [o.discriminator] : []), o.accountId].join(':');
}
