// 회차 취소 미리보기가 세는 매표소 판매(ADR-0692, docs/features/box-office.md §6.4). 판매 표의 주인은 box-office 모듈이고 여기서는 읽기만 한다.
import type { Database } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import type { WalkupSalesInEvent } from '../../domain/event-refund-ports.js';

export class DrizzleWalkupSalesInEvent implements WalkupSalesInEvent {
  constructor(private readonly database: Database) {}

  async soldIn(eventId: string): Promise<readonly { tickets: number; amount: number }[]> {
    const r = await this.database.db.execute(sql`
      select s.amount, (select count(*)::int from walkup_sale_item i where i.sale_id = s.id) as tickets
        from walkup_sale s where s.event_id = ${eventId}::uuid and s.status = 'SOLD'`);
    return r.rows as unknown as { tickets: number; amount: number }[];
  }
}
