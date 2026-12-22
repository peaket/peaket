// 파트너 알림함 읽기·읽음의 PostgreSQL 구현(0087 partner_inbox·partner_inbox_read, docs/data.md).
// core_partner 연결로 붙고 트랜잭션마다 app.tenant_id를 건다. 판매자 경계는 여기의 조건과 행 보안 둘 다로 지킨다(ADR-0241).
import { and, desc, eq, gt, sql } from 'drizzle-orm';
import type { Database } from '@peaket/platform';
import type { NotificationInboxCursor } from '../../domain/notification-inbox.js';
import type { PartnerInboxReaderId, PartnerInboxRow, PartnerInboxStore, PartnerInboxUnread } from '../../domain/partner-inbox.js';
import { partnerInbox, partnerInboxRead } from './schema.js';

const readBy = (accountId: string) => and(eq(partnerInboxRead.notificationId, partnerInbox.id), eq(partnerInboxRead.accountId, accountId));

export class DrizzlePartnerInboxStore implements PartnerInboxStore {
  constructor(private readonly db: Database) {}

  async list(who: PartnerInboxReaderId, q: { cursor: NotificationInboxCursor | null; limit: number }): Promise<PartnerInboxRow[]> {
    // 행 비교 한 번이라 (promoter_id, created_at, id) 인덱스를 커서 자리부터 거꾸로 읽는다
    const older = q.cursor ? sql`(${partnerInbox.createdAt}, ${partnerInbox.id}) < (${q.cursor.createdAt.toISOString()}::timestamptz, ${q.cursor.id}::uuid)` : undefined;
    return this.db.transaction(
      (tx) =>
        tx
          .select({ id: partnerInbox.id, kind: partnerInbox.kind, vars: partnerInbox.vars, targetId: partnerInbox.targetId, createdAt: partnerInbox.createdAt, readAt: partnerInboxRead.readAt })
          .from(partnerInbox)
          .leftJoin(partnerInboxRead, readBy(who.accountId))
          .where(and(eq(partnerInbox.promoterId, who.promoterId), older))
          .orderBy(desc(partnerInbox.createdAt), desc(partnerInbox.id))
          .limit(q.limit),
      { tenantId: who.promoterId, accessMode: 'read only' },
    );
  }

  async readUnread(who: PartnerInboxReaderId, q: { max: number; popupSince: Date }): Promise<PartnerInboxUnread> {
    return this.db.transaction(
      async (tx) => {
        const unread = await tx.execute<{ n: number }>(sql`
          select count(*)::int as n from (
            select 1 from partner_inbox i
            where i.promoter_id = ${who.promoterId}::uuid
              and not exists (select 1 from partner_inbox_read r where r.notification_id = i.id and r.account_id = ${who.accountId}::uuid)
            limit ${q.max}
          ) unread`);
        // 가장 최근 팝업 공지를 먼저 고르고, 그것을 읽었는지는 그다음에 본다. 함께 거르면 읽은 공지 앞의 옛 공지가 뜬다.
        // 한 판매자의 최근 하루치만 (promoter_id, created_at, id) 인덱스로 거꾸로 읽어 따로 인덱스를 두지 않는다
        const [urgent] = await tx
          .select({ id: partnerInbox.id, kind: partnerInbox.kind, vars: partnerInbox.vars, targetId: partnerInbox.targetId, createdAt: partnerInbox.createdAt, readAt: partnerInboxRead.readAt })
          .from(partnerInbox)
          .leftJoin(partnerInboxRead, readBy(who.accountId))
          .where(
            and(
              eq(partnerInbox.promoterId, who.promoterId),
              gt(partnerInbox.createdAt, q.popupSince),
              eq(partnerInbox.kind, 'URGENT_NOTICE'),
              sql`${partnerInbox.vars} ->> 'popup' = 'true'`,
            ),
          )
          .orderBy(desc(partnerInbox.createdAt), desc(partnerInbox.id))
          .limit(1);
        return { count: unread.rows[0]?.n ?? 0, urgent: urgent && urgent.readAt === null ? urgent : null };
      },
      { tenantId: who.promoterId, accessMode: 'read only' },
    );
  }

  async markRead(who: PartnerInboxReaderId, notificationId: string, now: Date): Promise<boolean> {
    return this.db.transaction(
      async (tx) => {
        // 찾기와 넣기를 한 문장으로 한다. 이미 읽은 알림이면 넣는 줄은 없고 찾은 줄만 있다
        const r = await tx.execute(sql`
          with mine as (
            select id, promoter_id from partner_inbox where id = ${notificationId}::uuid and promoter_id = ${who.promoterId}::uuid
          ), marked as (
            insert into partner_inbox_read (notification_id, account_id, promoter_id, read_at)
            select id, ${who.accountId}::uuid, promoter_id, ${now.toISOString()}::timestamptz from mine
            on conflict do nothing
          )
          select 1 from mine`);
        return r.rows.length > 0;
      },
      { tenantId: who.promoterId },
    );
  }

  async markAllRead(who: PartnerInboxReaderId, now: Date): Promise<void> {
    await this.db.transaction(
      async (tx) => {
        // 시각 경계가 있어야 이 문장이 잠금을 기다리는 사이 생긴 알림이 읽음이 되지 않는다
        await tx.execute(sql`
          insert into partner_inbox_read (notification_id, account_id, promoter_id, read_at)
          select i.id, ${who.accountId}::uuid, i.promoter_id, ${now.toISOString()}::timestamptz
          from partner_inbox i
          where i.promoter_id = ${who.promoterId}::uuid
            and i.created_at <= ${now.toISOString()}::timestamptz
            and not exists (select 1 from partner_inbox_read r where r.notification_id = i.id and r.account_id = ${who.accountId}::uuid)
          on conflict do nothing`);
      },
      { tenantId: who.promoterId },
    );
  }
}
