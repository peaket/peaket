// 알림함 메모리 저장소(local·ci·단위 시험). Drizzle 저장소와 같은 정렬·커서·읽음 규칙을 지킨다.
import type { NotificationInboxListQuery, NotificationInboxRecord, NotificationInboxStore } from '../domain/notification-inbox-ports.js';

const keyOf = (accountId: string, logicalKey: string): string => `${accountId}:${logicalKey}`;

export class MemoryNotificationInboxStore implements NotificationInboxStore {
  /** 논리 키별 행. 같은 알림이 여러 채널로 와도 하나다 */
  readonly rows = new Map<string, NotificationInboxRecord>();

  async list(accountId: string, q: NotificationInboxListQuery): Promise<NotificationInboxRecord[]> {
    const categories = new Set(q.categories);
    return [...this.rows.values()]
      .filter((r) => r.accountId === accountId)
      .filter((r) => !q.unreadOnly || r.readAt === null)
      .filter((r) => categories.size === 0 || categories.has(r.category))
      .filter((r) => q.cursor === null || r.createdAt.getTime() < q.cursor.createdAt.getTime() || (r.createdAt.getTime() === q.cursor.createdAt.getTime() && r.id > q.cursor.id))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || a.id.localeCompare(b.id))
      .slice(0, q.limit);
  }

  async countUnread(accountId: string): Promise<number> {
    return [...this.rows.values()].filter((r) => r.accountId === accountId && r.readAt === null).length;
  }

  async find(accountId: string, logicalKey: string): Promise<NotificationInboxRecord | undefined> {
    return this.rows.get(keyOf(accountId, logicalKey));
  }

  async markRead(accountId: string, notificationId: string, now: Date): Promise<boolean> {
    for (const [key, row] of this.rows) {
      if (row.id !== notificationId || row.accountId !== accountId) continue;
      if (row.readAt === null) this.rows.set(key, { ...row, readAt: now });
      return true;
    }
    return false;
  }

  async markAllRead(accountId: string, now: Date): Promise<number> {
    let changed = 0;
    for (const [key, row] of this.rows) {
      if (row.accountId !== accountId || row.readAt !== null) continue;
      this.rows.set(key, { ...row, readAt: now });
      changed += 1;
    }
    return changed;
  }

  async insert(record: NotificationInboxRecord): Promise<{ created: boolean }> {
    const key = keyOf(record.accountId, record.logicalKey);
    if (this.rows.has(key)) return { created: false };
    this.rows.set(key, { ...record, vars: { ...record.vars } });
    return { created: true };
  }
}
