// core DB에서 판매 설정 사본에 곁들이는 값을 읽는다(판매 승인 LCH-080, ADR-0260·ADR-0327).
// 좌석맵 판은 공개 위치에 게시한 행 판만 싣고(published_version = layout_version, 1 이상), 직접 선택(PICK) 회차만 싣는다.
// 자동 배정(AUTO) 회차는 좌석맵 파일을 받지 않는다(docs/features/queue-admission.md §3 '좌석맵 경로').
import { Inject, Injectable } from '@nestjs/common';
import type { Database } from '@peaket/platform';
import { and, eq, inArray } from 'drizzle-orm';
import type { EventSaleConfigFacts } from '../../domain/event-sale-config.js';
import { OPS_DATABASE, type SaleConfigFactsSource } from '../../domain/sale-config-ports.js';
import { event, venue } from './schema.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

@Injectable()
export class DrizzleSaleConfigFacts implements SaleConfigFactsSource {
  constructor(@Inject(OPS_DATABASE) private readonly database: Database) {}

  async of(eventIds: readonly string[]): Promise<Map<string, EventSaleConfigFacts>> {
    const ids = [...new Set(eventIds.filter((id) => UUID.test(id)))];
    if (ids.length === 0) return new Map();
    const rows = await this.database.db
      .select({
        eventId: event.id,
        seatAssignment: event.seatAssignment,
        layoutVersion: venue.layoutVersion,
        publishedVersion: venue.publishedVersion,
      })
      .from(event)
      .leftJoin(venue, and(eq(venue.id, event.venueId), eq(venue.promoterId, event.promoterId)))
      .where(inArray(event.id, ids));
    const out = new Map<string, EventSaleConfigFacts>();
    for (const r of rows) {
      if (r.seatAssignment !== 'PICK' || r.layoutVersion === null || r.layoutVersion < 1 || r.publishedVersion === null || r.publishedVersion !== r.layoutVersion) continue;
      out.set(r.eventId, { layoutVersion: r.layoutVersion });
    }
    return out;
  }
}
