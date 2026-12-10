// 알림함 유스케이스: 내 목록(최근 순·커서·분류·안 읽음), 안 읽은 수, 하나 읽음·모두 읽음(멱등).
// 정본: docs/features/notify.md §4.11, docs/api/openapi.yaml listNotifications·getNotificationUnreadCount·createNotificationRead·createNotificationReadAll, ADR-0390.
import { type Clock, ProblemError } from '@peaket/platform';
import {
  decodeNotificationInboxCursor,
  encodeNotificationInboxCursor,
  isNotificationInboxLimit,
  NOTIFICATION_INBOX_LIMIT_DEFAULT,
  notificationInboxItemView,
  parseNotificationInboxCategories,
  type NotificationInboxCursor,
  type NotificationInboxPageView,
  type NotificationInboxQueryProblem,
} from '../domain/notification-inbox.js';
import type { NotificationInboxReader } from '../domain/notification-inbox-ports.js';

const problem = (type: NotificationInboxQueryProblem | 'notification-not-found', status: number, title: string) => new ProblemError({ type, status, title });

export interface NotificationInboxDeps {
  readonly store: NotificationInboxReader;
  readonly clock: Clock;
}

export interface NotificationInboxQuery {
  readonly category?: string;
  readonly unreadOnly?: boolean;
  readonly cursor?: string;
  readonly limit?: number;
}

export class NotificationInbox {
  constructor(private readonly d: NotificationInboxDeps) {}

  /** 본인 것만 최근 순으로 준다. unreadCount는 거르기와 상관없이 그 계정의 안 읽은 항목 수다 */
  async list(accountId: string, q: NotificationInboxQuery): Promise<NotificationInboxPageView> {
    const limit = q.limit ?? NOTIFICATION_INBOX_LIMIT_DEFAULT;
    if (!isNotificationInboxLimit(limit)) throw problem('invalid-limit', 400, '목록 조건이 올바르지 않습니다');
    const parsed = parseNotificationInboxCategories(q.category);
    if ('problem' in parsed) throw problem('invalid-category', 400, '알 수 없는 알림 분류입니다');

    let cursor: NotificationInboxCursor | null = null;
    if (q.cursor !== undefined) {
      cursor = decodeNotificationInboxCursor(q.cursor);
      if (!cursor) throw problem('invalid-cursor', 400, '커서가 올바르지 않습니다');
    }

    const [rows, unreadCount] = await Promise.all([
      this.d.store.list(accountId, { categories: parsed.categories, unreadOnly: q.unreadOnly === true, cursor, limit: limit + 1 }),
      this.d.store.countUnread(accountId),
    ]);
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      items: page.map(notificationInboxItemView),
      nextCursor: rows.length > limit && last ? encodeNotificationInboxCursor(last) : null,
      unreadCount,
    };
  }

  /** 남의 항목·없는 항목은 404다. 이미 읽었어도 204이고 읽은 시각은 그대로 둔다 */
  async markRead(accountId: string, notificationId: string): Promise<void> {
    const found = await this.d.store.markRead(accountId, notificationId, new Date(this.d.clock.now()));
    if (!found) throw problem('notification-not-found', 404, '알림을 찾을 수 없습니다');
  }

  /** 머리 배지용 안 읽은 수. 본인 것만 센다 */
  async unreadCount(accountId: string): Promise<{ count: number }> {
    return { count: await this.d.store.countUnread(accountId) };
  }

  /** 본인 것의 안 읽은 행만 읽음으로 바꾼다. 이미 읽은 행의 첫 읽은 시각은 그대로 둔다(멱등) */
  async markAllRead(accountId: string): Promise<void> {
    await this.d.store.markAllRead(accountId, new Date(this.d.clock.now()));
  }
}
