// 회차 기준 자료의 원천: 판매 승인된 회차와 그 공연장 배치본의 구역·등급별 판매 대상 좌석 수(판매 제외석은 뺀다, docs/features/analytics.md §3.2).
import type { Database } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import type { EventReference, EventReferenceSource, SeatReference } from '../../domain/event-reference.js';
import { saleEndsAt } from '../../domain/production.js';

type EventRow = Omit<EventReference, 'starts_at' | 'open_at' | 'sale_end_at' | 'seat_count' | 'sale_policy'> & {
  starts_at: string | Date;
  open_at: string | Date;
  per_person_limit: number | null;
  seat_assignment: string;
  lobby_shuffle: boolean;
};

const iso = (value: string | Date): string => new Date(value).toISOString();

export class DrizzleEventReferenceSource implements EventReferenceSource {
  constructor(private readonly database: Database) {}

  async list({ openBefore, startsAfter }: Parameters<EventReferenceSource['list']>[0]): ReturnType<EventReferenceSource['list']> {
    // 회차 범위를 먼저 좁힌 뒤 그 공연장의 좌석만 센다
    const rounds = sql`
      select e.id, e.production_id, e.venue_id, e.promoter_id, e.starts_at, e.open_at, e.scale, e.per_person_limit, e.seat_assignment, e.lobby_shuffle
        from event e join production p on p.id = e.production_id
       where p.sale_review in ('APPROVED', 'SUSPENDED') and e.open_at <= ${openBefore}::timestamptz and e.starts_at >= ${startsAfter}::timestamptz`;
    const events = await this.database.db.execute<EventRow>(sql`
      with r as (${rounds})
      select r.id::text as event_id, r.production_id::text as production_id, p.title as production_name, p.genre, r.venue_id::text as venue_id, coalesce(v.name, pl.name, '') as venue_name,
             r.starts_at, r.open_at, pr.legal_name as promoter_name, r.scale as size_grade, r.per_person_limit, r.seat_assignment, r.lobby_shuffle
        from r join production p on p.id = r.production_id join venue v on v.id = r.venue_id join promoter pr on pr.id = r.promoter_id left join place pl on pl.id = p.place_id
       order by r.id`);
    const seats = await this.database.db.execute<SeatReference & Record<string, unknown>>(sql`
      with r as (${rounds})
      select r.id::text as event_id, v.layout_version, s.section_key as section_id, x.name as section_name, s.tier_id, t.name as tier_name, t.price,
             count(*)::int as seat_count, x.seat_index_from, x.seat_index_to
        from r join venue v on v.id = r.venue_id
        join seat s on s.venue_id = v.id and not s.unavailable
        join section x on x.venue_id = v.id and x.section_key = s.section_key
        join price_tier t on t.venue_id = v.id and t.tier_id = s.tier_id
       group by r.id, v.layout_version, s.section_key, x.name, s.tier_id, t.name, t.price, x.seat_index_from, x.seat_index_to
       order by r.id, s.section_key, s.tier_id`);
    const seatsByEvent = new Map<string, SeatReference[]>(events.rows.map((row) => [row.event_id, []]));
    for (const seat of seats.rows) seatsByEvent.get(seat.event_id)?.push(seat);
    return events.rows.map(({ starts_at, open_at, per_person_limit, seat_assignment, lobby_shuffle, ...row }) => {
      const own = seatsByEvent.get(row.event_id) ?? [];
      return {
        event: {
          ...row,
          starts_at: iso(starts_at),
          open_at: iso(open_at),
          sale_end_at: saleEndsAt({ startsAt: new Date(starts_at) }).toISOString(),
          seat_count: own.reduce((sum, seat) => sum + seat.seat_count, 0),
          sale_policy: JSON.stringify({ perPersonLimit: per_person_limit, seatAssignment: seat_assignment, lobbyShuffle: lobby_shuffle }),
        },
        seats: own,
      };
    });
  }
}
