// 긴급 공지 넣기의 PostgreSQL 구현(ADR-0518 결정 2). 발송기(core_notify)로 붙어 판매자 고르기와 두 표의 넣기를 한 문장으로 한다.
// 판매자가 많아도 왕복이 한 번이고, 두 표가 같은 순간의 판매자 목록을 쓴다.
import { sql } from 'drizzle-orm';
import type { Database } from '@peaket/platform';
import type { PartnerInboxSignals } from '../../domain/partner-inbox.js';
import type { PartnerUrgentNoticeStore, UrgentNoticeAudience, UrgentNoticeDelivery } from '../../domain/partner-urgent-notice.js';

export class DrizzlePartnerUrgentNoticeStore implements PartnerUrgentNoticeStore {
  constructor(
    /** core_notify 연결 */
    private readonly db: Database,
    private readonly signals?: PartnerInboxSignals,
  ) {}

  async deliver(audience: UrgentNoticeAudience, { inbox, mail }: UrgentNoticeDelivery, now: Date): Promise<number> {
    const only = audience.kind === 'ALL' ? sql`` : sql`where id = ${audience.promoterId}::uuid`;
    const at = sql`${now.toISOString()}::timestamptz`;
    // 겹친 요청끼리 서로를 기다리며 멈추지 않게 늘 판매자 ID 차례로 넣는다.
    // partner_inbox는 이 역할이 읽지 못한다. 그래서 충돌 대상과 돌려받는 칸을 적지 않는다(0087, partner-inbox-insert.ts와 같은 까닭)
    const mailed = mail
      ? sql`, mailed as (
          insert into partner_notification (dedup_key, kind, promoter_id, vars, status, attempts, next_attempt_at, expires_at, created_at)
          select ${mail.dedupKeyPrefix}::text || id::text, ${inbox.kind}, id, ${JSON.stringify(mail.vars)}::jsonb, 'PENDING', 0, ${at}, ${mail.expiresAt.toISOString()}::timestamptz, ${at}
          from seller order by id
          on conflict do nothing
        )`
      : sql``;
    const { recipients, created } = await this.db.transaction(async (tx) => {
      const r = await tx.execute<{ recipients: number; created: number }>(sql`
        with seller as materialized (
          select id from promoter ${only}
        ), noticed as (
          insert into partner_inbox (id, promoter_id, logical_key, kind, vars, target_id, created_at)
          select gen_random_uuid(), id, ${inbox.logicalKey}, ${inbox.kind}, ${JSON.stringify(inbox.vars)}::jsonb, ${inbox.targetId}::uuid, ${inbox.createdAt.toISOString()}::timestamptz
          from seller order by id
          on conflict do nothing
          returning 1
        )${mailed}
        select (select count(*) from seller)::int as recipients, (select count(*) from noticed)::int as created`);
      return r.rows[0]!;
    });
    if (this.signals) for (let i = 0; i < created; i += 1) this.signals.created(inbox.kind);
    return recipients;
  }
}
