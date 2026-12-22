// 다른 서비스에서 온 알림의 PostgreSQL 구현(ADR-0517). 회차·판매자는 core_app이 읽고, 알림함에는 core_notify만 넣는다(0087).
import { sql } from 'drizzle-orm';
import type { Database } from '@peaket/platform';
import type { PartnerInboxEntry, PartnerInboxRound, PartnerInboxSignals, PartnerInboxSubjects, PartnerInboxWriter } from '../../domain/partner-inbox.js';
import { insertPartnerInbox } from './partner-inbox-insert.js';

type RoundRow = { event_id: string; production_id: string; promoter_id: string; title: string; starts_at: Date | string };

/** 다른 컨텍스트의 어댑터를 가져오지 않고 정본 표 이름으로 직접 읽는다(drizzle-event-directory.ts와 같은 방식) */
export class DrizzlePartnerInboxSubjects implements PartnerInboxSubjects {
  constructor(
    /** core_app 연결 */
    private readonly db: Database,
  ) {}

  async findRound(eventId: string): Promise<PartnerInboxRound | undefined> {
    const res = await this.db.db.execute(sql`
      select e.id as event_id, e.production_id, p.promoter_id, p.title, e.starts_at
      from event e join production p on p.id = e.production_id
      where e.id = ${eventId}`);
    const r = (res.rows as RoundRow[])[0];
    return r && { eventId: r.event_id, productionId: r.production_id, promoterId: r.promoter_id, productionTitle: r.title, startsAt: new Date(r.starts_at) };
  }

  async hasSeller(promoterId: string): Promise<boolean> {
    const res = await this.db.db.execute(sql`select 1 from promoter where id = ${promoterId}`);
    return res.rows.length > 0;
  }
}

export class DrizzlePartnerInboxWriter implements PartnerInboxWriter {
  constructor(
    /** core_notify 연결 */
    private readonly db: Database,
    private readonly signals?: PartnerInboxSignals,
  ) {}

  async insert(entry: PartnerInboxEntry): Promise<boolean> {
    const created = await this.db.transaction((tx) => insertPartnerInbox(tx, entry));
    if (created) this.signals?.created(entry.kind);
    return created;
  }
}
