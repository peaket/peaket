// 관제 회차 고르기 저장소(core_ops, ADR-0650). 규모는 판매 승인 때만 정해지므로, 규모가 있는 회차가 승인된 적이 있는 회차다.
import type { Database } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import type { OpsEventFilter, OpsEventListStore, OpsEventRow } from '../../domain/ops-event-list.js';

type Row = {
  event_id: string;
  production_id: string;
  title: string;
  promoter_name: string;
  place_name: string | null;
  open_at: Date | string;
  extra_open_at: Date | string | null;
  starts_at: Date | string;
  status: OpsEventRow['status'];
  scale: OpsEventRow['scale'];
};

function matchOf(filter: OpsEventFilter) {
  if (filter.by === 'id') return sql`and (e.id = ${filter.id}::uuid or e.production_id = ${filter.id}::uuid)`;
  if (filter.by === 'title') return sql`and replace(p.title, ' ', '') ilike ${`%${filter.text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`}`;
  return sql``;
}

export class DrizzleOpsEventList implements OpsEventListStore {
  constructor(private readonly db: Database) {}

  async nearestEvents(input: { filter: OpsEventFilter; now: Date; limit: number }): Promise<OpsEventRow[]> {
    const now = sql`${input.now.toISOString()}::timestamptz`;
    const r = await this.db.db.execute<Row>(sql`
      select e.id as event_id, e.production_id, p.title, s.legal_name as promoter_name, l.name as place_name, e.open_at, x.extra_open_at, e.starts_at, e.status, e.scale
        from event e
        join production p on p.id = e.production_id
        join promoter s on s.id = p.promoter_id
        left join place l on l.id = p.place_id
        left join lateral (select min(o.opens_at) as extra_open_at from event_extra_open o where o.event_id = e.id and o.status = 'SCHEDULED' and o.opens_at > ${now}) x on true
       where e.scale is not null ${matchOf(input.filter)}
       order by least(abs(extract(epoch from e.open_at - ${now})), extract(epoch from x.extra_open_at - ${now}), abs(extract(epoch from e.starts_at - ${now}))), e.id
       limit ${input.limit}`);
    return r.rows.map((x) => ({
      eventId: x.event_id,
      productionId: x.production_id,
      title: x.title,
      promoterName: x.promoter_name,
      placeName: x.place_name,
      openAt: new Date(x.open_at),
      extraOpenAt: x.extra_open_at === null ? null : new Date(x.extra_open_at),
      startsAt: new Date(x.starts_at),
      status: x.status,
      scale: x.scale,
    }));
  }
}
