// 공연 쪽 항목 DB 어댑터(정비 역할 core_maintenance 연결, 계획 docs/review/plans/F-07-16.md §3.5, 마이그레이션 0076 kopis_event_facts).
// 판매자·출연진·가격 등급 표는 행 보안이 켜져 있고 정비 역할 정책이 없어, 필요한 칸만 돌려주는 정의자 권한 함수로 한 번에 읽는다(회차 수만큼 질의하지 않는다).
import type { Database } from '@peaket/platform';
import type { KopisEventFacts } from '../../domain/daily-report.js';
import type { KopisCatalogFacts } from '../../domain/ports.js';

const FACTS_SQL =
  'select event_id, title, genre, period_start, period_end, place_name, starts_at, age_rating, cast_names, producer, promoter_name, tiers, notice from kopis_event_facts($1::uuid[])';

interface Row {
  event_id: string;
  title: string;
  genre: string;
  period_start: string;
  period_end: string;
  place_name: string;
  starts_at: Date;
  age_rating: string | null;
  cast_names: string[];
  producer: string | null;
  promoter_name: string;
  tiers: { name: string; price: number }[];
  notice: string | null;
}

export class DrizzleKopisCatalogFacts implements KopisCatalogFacts {
  constructor(private readonly database: Database) {}

  async facts(eventIds: readonly string[]): Promise<Map<string, KopisEventFacts>> {
    if (eventIds.length === 0) return new Map();
    const { rows } = await this.database.pool.query<Row>(FACTS_SQL, [[...eventIds]]);
    return new Map(rows.map((r) => [r.event_id, factsOf(r)]));
  }
}

function factsOf(r: Row): KopisEventFacts {
  return {
    eventId: r.event_id,
    title: r.title,
    genre: r.genre,
    periodStart: r.period_start,
    periodEnd: r.period_end,
    placeName: r.place_name,
    startsAt: r.starts_at.toISOString(),
    ageRating: r.age_rating,
    cast: r.cast_names,
    producer: r.producer,
    promoterName: r.promoter_name,
    tiers: r.tiers.map((t) => ({ name: t.name, price: t.price })),
    notice: r.notice,
  };
}
