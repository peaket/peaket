// 알림함 Drizzle 저장소(0062). 팬 경로(core_app)는 목록·안 읽은 수·읽음 표시만 한다.
// 넣기는 발송기(core_notify) 연결로 만든 이 저장소가 맡는다(정본 docs/data.md §2 ⑥, ADR-0390).
import { and, asc, desc, eq, gt, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import type { Database } from '@peaket/platform';
import type { NotificationInboxRecord } from '../../domain/notification-inbox.js';
import type { NotificationInboxListQuery, NotificationInboxStore } from '../../domain/notification-inbox-ports.js';
import { notificationInbox } from './schema.js';

const rowOf = (r: typeof notificationInbox.$inferSelect): NotificationInboxRecord => ({
  id: r.id,
  accountId: r.accountId,
  logicalKey: r.logicalKey,
  kind: r.kind,
  category: r.category as NotificationInboxRecord['category'],
  targetRef: r.targetRef,
  vars: r.vars,
  templateVersion: r.templateVersion,
  createdAt: r.createdAt,
  readAt: r.readAt,
});

export class DrizzleNotificationInboxStore implements NotificationInboxStore {
  constructor(private readonly db: Database) {}

  async list(accountId: string, q: NotificationInboxListQuery): Promise<NotificationInboxRecord[]> {
    const where = [eq(notificationInbox.accountId, accountId)];
    if (q.unreadOnly) where.push(isNull(notificationInbox.readAt));
    if (q.categories.length > 0) where.push(inArray(notificationInbox.category, [...q.categories]));
    if (q.cursor) {
      where.push(
        or(
          lt(notificationInbox.createdAt, q.cursor.createdAt),
          and(eq(notificationInbox.createdAt, q.cursor.createdAt), gt(notificationInbox.id, q.cursor.id)),
        )!,
      );
    }
    const rows = await this.db.db
      .select()
      .from(notificationInbox)
      .where(and(...where))
      .orderBy(desc(notificationInbox.createdAt), asc(notificationInbox.id))
      .limit(q.limit);
    return rows.map(rowOf);
  }

  async countUnread(accountId: string): Promise<number> {
    const rows = await this.db.db
      .select({ n: sql<number>`count(*)::int` })
      .from(notificationInbox)
      .where(and(eq(notificationInbox.accountId, accountId), isNull(notificationInbox.readAt)));
    return rows[0]?.n ?? 0;
  }

  async find(accountId: string, logicalKey: string): Promise<NotificationInboxRecord | undefined> {
    const rows = await this.db.db
      .select()
      .from(notificationInbox)
      .where(and(eq(notificationInbox.accountId, accountId), eq(notificationInbox.logicalKey, logicalKey)))
      .limit(1);
    return rows[0] ? rowOf(rows[0]) : undefined;
  }

  async markRead(accountId: string, notificationId: string, now: Date): Promise<boolean> {
    // 이미 읽은 행은 첫 읽은 시각을 지킨다. 한 번의 UPDATE라 같은 요청이 겹쳐도 안전하다
    const rows = await this.db.db
      .update(notificationInbox)
      .set({ readAt: sql`coalesce(${notificationInbox.readAt}, ${now.toISOString()}::timestamptz)` })
      .where(and(eq(notificationInbox.accountId, accountId), eq(notificationInbox.id, notificationId)))
      .returning({ id: notificationInbox.id });
    return rows.length > 0;
  }

  async markAllRead(accountId: string, now: Date): Promise<number> {
    // 안 읽은 행만 고른다. 이미 읽은 행의 첫 읽은 시각은 건드리지 않는다(멱등)
    const rows = await this.db.db
      .update(notificationInbox)
      .set({ readAt: sql`coalesce(${notificationInbox.readAt}, ${now.toISOString()}::timestamptz)` })
      .where(and(eq(notificationInbox.accountId, accountId), isNull(notificationInbox.readAt)))
      .returning({ id: notificationInbox.id });
    return rows.length;
  }

  async insert(record: NotificationInboxRecord): Promise<{ created: boolean }> {
    // ON CONFLICT의 충돌 대상을 적으면 그 칸을 읽을 SELECT 권한이 필요하다. 대상 없이 두면
    // (account_id, logical_key) 유일 제약이 알아서 걸러 내고, core_notify는 INSERT만 가지면 된다.
    const result = (await this.db.db
      .insert(notificationInbox)
      .values({ ...record })
      .onConflictDoNothing()) as unknown as { rowCount?: number | null };
    return { created: (result.rowCount ?? 0) > 0 };
  }
}
