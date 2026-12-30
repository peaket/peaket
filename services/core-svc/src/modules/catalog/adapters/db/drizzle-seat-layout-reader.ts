// 구매 서버가 읽는 승인된 좌석맵(ADR-0610 결정 1·2·10). 관제 연결(core_ops)로 모든 판매자의 배치본을 읽는다.
// 승인 이력이 있는 공연의 행은 늘 마지막 승인 내용이라(ADR-0260 결정 9) 대기 판(pending_layout)은 읽지 않는다.
import { Inject, Injectable } from '@nestjs/common';
import { CLOCK, type Clock, type Database, type DbTransaction } from '@peaket/platform';
import { and, eq, isNotNull } from 'drizzle-orm';
import { layoutFields, type PurchaseLayoutEvent, type SeatLayoutReader, type SeatLayoutVersion, seatLayoutDocument } from '../../domain/purchase-seat-layout.js';
import { OPS_DATABASE } from '../../domain/sale-config-ports.js';
import { readRowLayout } from './layout-rows.js';
import { event, production, venue } from './schema.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** 기억하는 판의 수와 시간 [가정](5만 석 하나에 약 9MB) */
const CACHE_MAX = 4;
const CACHE_TTL_MS = 60_000;

interface Head extends PurchaseLayoutEvent {
  venueId: string;
  layoutVersion: number;
}

@Injectable()
export class DrizzleSeatLayoutReader implements SeatLayoutReader {
  /** `배치본:판` → 만든 글. 판 번호는 다시 쓰지 않아 같은 열쇠의 내용은 바뀌지 않는다(ADR-0260 결정 5) */
  readonly #fields = new Map<string, { until: number; value: Promise<string | undefined> }>();

  constructor(
    @Inject(OPS_DATABASE) private readonly database: Database,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async version(eventId: string): Promise<SeatLayoutVersion | undefined> {
    const h = await this.#head(this.database.db, eventId);
    return h && { layoutVersion: h.layoutVersion, rev: h.rev };
  }

  async document(eventId: string): Promise<string | undefined> {
    const h = await this.#head(this.database.db, eventId);
    if (!h) return undefined;
    const fields = await this.#fieldsOf(h.venueId, h.layoutVersion);
    // 읽는 사이 재승인으로 판이 바뀌었다. 없는 것으로 답하고, 부르는 쪽이 다시 읽는다
    return fields === undefined ? undefined : seatLayoutDocument(h, fields);
  }

  async #head(db: DbTransaction | Database['db'], eventId: string): Promise<Head | undefined> {
    if (!UUID.test(eventId)) return undefined;
    const [r] = await db
      .select({
        venueId: venue.id,
        layoutVersion: venue.layoutVersion,
        rev: event.version,
        title: production.title,
        perPersonLimit: event.perPersonLimit,
        openAt: event.openAt,
        startsAt: event.startsAt,
        entryOpensAt: event.entryOpensAt,
        virtualAccountAllowed: event.virtualAccountAllowed,
        scale: event.scale,
      })
      .from(event)
      .innerJoin(production, eq(production.id, event.productionId))
      .innerJoin(venue, and(eq(venue.id, event.venueId), eq(venue.promoterId, event.promoterId)))
      .where(and(eq(event.id, eventId), isNotNull(production.saleApprovedAt), eq(venue.publishedVersion, venue.layoutVersion)));
    return r;
  }

  #fieldsOf(venueId: string, version: number): Promise<string | undefined> {
    const key = `${venueId}:${version}`;
    const now = this.clock.now();
    const hit = this.#fields.get(key);
    if (hit && now < hit.until) return hit.value;
    const value = this.#read(venueId, version);
    this.#fields.delete(key);
    this.#fields.set(key, { until: now + CACHE_TTL_MS, value });
    // 실패나 판이 바뀐 결과는 기억하지 않는다
    const forget = () => void (this.#fields.get(key)?.value === value && this.#fields.delete(key));
    value.then((v) => v === undefined && forget(), forget);
    while (this.#fields.size > CACHE_MAX) this.#fields.delete(this.#fields.keys().next().value!);
    return value;
  }

  async #read(venueId: string, version: number): Promise<string | undefined> {
    const rows = await this.database.transaction((tx) => readRowLayout(tx, venueId), { isolationLevel: 'repeatable read', accessMode: 'read only' });
    return rows?.version === version ? layoutFields(rows.doc, version) : undefined;
  }
}
