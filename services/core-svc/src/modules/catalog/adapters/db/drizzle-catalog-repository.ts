// Drizzle 저장소: 회차 → 공연 → 판매자 읽기, 공연 등록·회차 더하기(한 번만 하는 쓰기), 찜(같은 core 논리 DB, docs/data.md ②).
// 값은 빌더로만 넘긴다(ASVS v5.0.0-1.2.4). 등록 쓰기는 멱등 기록 → 판정·쓰기를 한 트랜잭션에 한다(docs/api/guidelines.md §4, ADR-0198).
// 오픈 간격은 공개 중인 공연과만 견주고 새 등록은 DRAFT라, 동시에 온 두 등록이 서로를 놓쳐도 공개 전 판매 승인(LCH-080)이 다시 본다. 그래서 전역 잠금을 두지 않는다.
import { Inject, Injectable } from '@nestjs/common';
import { CLOCK, type Clock, DATABASE, type Database, type DbTransaction, IdempotencyStore, recordErasure, uuidv7 } from '@peaket/platform';
import type { SalePolicyRule } from '@peaket/validation/sale-policy';
import { and, asc, desc, eq, exists, gt, gte, inArray, isNotNull, isNull, lt, ne, or, sql, type SQL } from 'drizzle-orm';
import { type DescriptionDoc, descriptionText, type KopisFields } from '../../domain/description.js';
import type { CatalogRepository, EventSummaryRow, LayoutPreview, MemberList, NewProduction, ProductionForUpdate, ProductionUpdateRequest, ProductionUpdateResult, RegistrationTx, RequestOnce, NameEntry, PlaceNameEntry, SaleEligibilityEvent, SellerChangeWrite, SellerChangeWriteResult, WishQuery, WishRow } from '../../domain/ports.js';
import { type PartnerEventSource, type PartnerProductionSource, type PartnerProductionSummaryRow, type PartnerSellerSource, type PartnerTodoRow, pendingChangeOf } from '../../domain/partner-home.js';
import { PARTNER_TODO_EVENT_IDS_MAX, PARTNER_TODO_EVENT_WINDOW_MS } from '../../domain/partner-todo-sources.js';
import { isEventSaleState, saleStatesByProduction } from '../../domain/event-sale-state.js';
import { MAX_ARTISTS, MAX_PUBLIC_ROUNDS } from '../../domain/event-detail.js';
import { type EventSaleState, type EventStatus, type Genre, isPublic, SALE_END_BEFORE_START_MS, type SaleReview } from '../../domain/production.js';
import { patchedKopisFields } from '../../domain/production-edit.js';
import type { EventDraft, PendingEvent } from '../../domain/registration.js';
import { destroyTime, lockTime } from '../../domain/sale-eligibility.js';
import { insertFirstLayout, isPublishedTemplate, readLayoutFiles } from './layout-rows.js';
import { eventChangesOf, revisionOf } from './pending-revision.js';
import { artist, event, place, priceTier, production, productionArtist, productionImage, promoter, saleEligibilityList, saleEligibilityMember, searchAlias, sellerProfileChange, wish } from './schema.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 찜 잠금의 종류 번호(계정마다 따로 잠근다) */
const WISH_LOCK_CLASS = 7_301_171;

/** 변경분 JSON의 회차(날짜는 ISO 문자열로 둔다) */
type StoredPendingEvent = Omit<PendingEvent, 'openAt' | 'startsAt' | 'endsAt' | 'entryOpensAt' | 'addedAt' | 'virtualAccountAllowed'> & {
  openAt: string;
  startsAt: string;
  endsAt: string;
  entryOpensAt?: string;
  addedAt: string;
  virtualAccountAllowed?: boolean;
};

const toStored = ({ entryOpensAt, ...e }: PendingEvent): StoredPendingEvent => ({
  ...e,
  openAt: e.openAt.toISOString(),
  startsAt: e.startsAt.toISOString(),
  endsAt: e.endsAt.toISOString(),
  ...(entryOpensAt ? { entryOpensAt: entryOpensAt.toISOString() } : {}),
  addedAt: e.addedAt.toISOString(),
});
const fromStored = ({ entryOpensAt, ...e }: StoredPendingEvent): PendingEvent => ({
  // 가상계좌 칸이 생기기 전에 더한 회차의 변경분에는 없다
  ...e,
  virtualAccountAllowed: e.virtualAccountAllowed ?? true,
  openAt: new Date(e.openAt),
  startsAt: new Date(e.startsAt),
  endsAt: new Date(e.endsAt),
  ...(entryOpensAt ? { entryOpensAt: new Date(entryOpensAt) } : {}),
  addedAt: new Date(e.addedAt),
});

const eventRow = (productionId: string, promoterId: string, venueId: string | null, e: EventDraft & { id: string }) => ({
  id: e.id,
  productionId,
  promoterId,
  venueId,
  openAt: e.openAt,
  entryOpensAt: e.entryOpensAt ?? null,
  startsAt: e.startsAt,
  endsAt: e.endsAt,
  reentryAllowed: e.reentryAllowed,
  lobbyMinutes: e.lobbyMinutes,
  lobbyShuffle: e.lobbyShuffle,
  openBatch: e.openBatch,
  seatAssignment: e.seatAssignment,
  perPersonLimit: e.perPersonLimit,
  virtualAccountAllowed: e.virtualAccountAllowed,
});

/** 파트너 경로의 DB 연결(core_partner 사용자, ADR-0241) */
export const PARTNER_DATABASE = Symbol.for('peaket.core.partner-database');

/** 보낸 칸만 담은 공연 행 고치기 값. 공연장은 고른 것과 새로 적은 것 가운데 하나만 남고, 이름만 적은 아티스트는 요청으로 남긴다 */
const patchedColumnsOf = (patch: ProductionUpdateRequest['patch']) => ({
  ...(patch.title !== undefined ? { title: patch.title } : {}),
  ...(patch.genre !== undefined ? { genre: patch.genre } : {}),
  ...(patch.ageRating !== undefined ? { ageRating: patch.ageRating } : {}),
  ...(patch.runningMinutes !== undefined ? { runningMinutes: patch.runningMinutes } : {}),
  ...(patch.description !== undefined ? { descriptionDoc: patch.description, description: patch.description && descriptionText(patch.description) } : {}),
  ...(patch.placeId !== undefined ? { placeId: patch.placeId, requestedPlace: null } : {}),
  ...(patch.newPlace !== undefined ? { placeId: null, requestedPlace: patch.newPlace } : {}),
  ...(patch.artists !== undefined ? { requestedArtists: patch.artists.flatMap((a, i) => ('name' in a ? [{ name: a.name, sortOrder: i }] : [])) } : {}),
});

@Injectable()
export class DrizzleCatalogRepository implements CatalogRepository {
  private readonly idempotency: IdempotencyStore;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(PARTNER_DATABASE) private readonly partnerDb: Database,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {
    this.idempotency = new IdempotencyStore({ clock: this.clock });
  }

  async listArtistNames(): Promise<NameEntry[]> {
    const [rows, aliases] = await Promise.all([this.db.db.select({ id: artist.id, name: artist.name }).from(artist), this.#aliases('ARTIST')]);
    return rows.map((r) => ({ ...r, aliases: aliases.get(r.id) ?? [] }));
  }

  async listPlaceNames(): Promise<PlaceNameEntry[]> {
    const [rows, aliases] = await Promise.all([
      this.db.db.select({ id: place.id, name: place.name, address: place.address }).from(place).where(eq(place.status, 'ACTIVE')),
      this.#aliases('PLACE'),
    ]);
    return rows.map((r) => ({ ...r, aliases: aliases.get(r.id) ?? [] }));
  }

  async #aliases(kind: 'ARTIST' | 'PLACE'): Promise<Map<string, string[]>> {
    const rows = await this.db.db
      .select({ targetId: searchAlias.targetId, alias: searchAlias.alias })
      .from(searchAlias)
      .where(and(eq(searchAlias.targetKind, kind), isNull(searchAlias.removedAt)));
    const out = new Map<string, string[]>();
    for (const r of rows) out.set(r.targetId, [...(out.get(r.targetId) ?? []), r.alias]);
    return out;
  }

  async findEventSummary(eventId: string): Promise<EventSummaryRow | undefined> {
    // 회차 ID는 uuid 칸이다. 모양이 아닌 값은 DB 오류 대신 없음으로 답한다(없는 회차와 같은 404)
    if (!UUID.test(eventId)) return undefined;
    const rows = await this.db.db
      .select({ e: event, p: production, s: promoter, place, extraOpenAt: sql<string | Date | null>`(select max(x.opens_at) from event_extra_open x where x.event_id = "event"."id" and x.status = 'SCHEDULED')` })
      .from(event)
      .innerJoin(production, eq(production.id, event.productionId))
      .innerJoin(promoter, eq(promoter.id, production.promoterId))
      // 새 공연장 요청을 아직 잇지 않은 공연은 공연장이 없다
      .leftJoin(place, eq(place.id, production.placeId))
      .where(eq(event.id, eventId))
      .limit(1);
    const r = rows[0];
    if (!r) return undefined;
    const [artists, rounds, images, tiers] = await Promise.all([
      this.db.db
        .select({ artistId: artist.id, name: artist.name })
        .from(productionArtist)
        .innerJoin(artist, eq(artist.id, productionArtist.artistId))
        .where(eq(productionArtist.productionId, r.p.id))
        .orderBy(productionArtist.sortOrder, artist.id)
        .limit(MAX_ARTISTS),
      // 공개할 회차만 시작 순으로 읽는다(회차가 많은 공연도 상한만큼만). 이 회차는 아래에서 늘 넣는다
      this.db.db
        .select({ id: event.id, startsAt: event.startsAt, openAt: event.openAt, status: event.status })
        .from(event)
        .where(and(eq(event.productionId, r.p.id), ne(event.status, 'CANCELLED'), gte(event.startsAt, new Date(this.clock.now() + SALE_END_BEFORE_START_MS))))
        .orderBy(event.startsAt, event.id)
        .limit(MAX_PUBLIC_ROUNDS),
      // 포스터 하나와 상세 이미지 열 장까지(ADR-0257 결정 3)
      this.db.db
        .select({ id: productionImage.id, kind: productionImage.kind, alt: productionImage.alt, order: productionImage.displayOrder, width: productionImage.width })
        .from(productionImage)
        .where(and(eq(productionImage.productionId, r.p.id), isNull(productionImage.takenDownAt)))
        .orderBy(productionImage.kind, productionImage.displayOrder)
        .limit(11),
      // 회차 배치본의 가격 등급 행(마지막 승인 내용, 보이는 순서). 재승인 대기 가격(venue.pending_layout)은 읽지 않는다(ADR-0260 결정 12)
      r.e.venueId
        ? this.db.db
            .select({ tierId: priceTier.tierId, name: priceTier.name, price: priceTier.price })
            .from(priceTier)
            // 판매자 조건도 넣는다(묶음 외래키가 막지만 조회가 그 하나에 기대지 않게, 리뷰 S1)
            .where(and(eq(priceTier.venueId, r.e.venueId), eq(priceTier.promoterId, r.e.promoterId)))
            .orderBy(asc(priceTier.displayOrder))
        : Promise.resolve([]),
    ]);
    const self = { id: r.e.id, startsAt: r.e.startsAt, openAt: r.e.openAt, status: r.e.status };
    return {
      event: {
        id: r.e.id,
        productionId: r.e.productionId,
        venueId: r.e.venueId,
        openAt: r.e.openAt,
        openDelayedFrom: r.e.openDelayedFrom,
        extraOpenAt: r.extraOpenAt === null ? null : new Date(r.extraOpenAt),
        startsAt: r.e.startsAt,
        status: r.e.status as EventStatus,
        entryOpensAt: r.e.entryOpensAt,
        endsAt: r.e.endsAt,
        reentryAllowed: r.e.reentryAllowed,
        lobbyMinutes: r.e.lobbyMinutes,
        lobbyShuffle: r.e.lobbyShuffle,
        openBatch: r.e.openBatch,
        seatAssignment: r.e.seatAssignment as 'PICK' | 'AUTO',
        perPersonLimit: r.e.perPersonLimit,
      },
      production: {
        id: r.p.id,
        promoterId: r.p.promoterId,
        placeId: r.p.placeId,
        title: r.p.title,
        genre: r.p.genre as Genre,
        saleReview: r.p.saleReview as SaleReview,
        saleApprovedAt: r.p.saleApprovedAt,
        ageRating: r.p.ageRating,
        runningMinutes: r.p.runningMinutes,
        description: r.p.description,
        descriptionDoc: r.p.descriptionDoc as DescriptionDoc | null,
        // 공개본(마지막 승인 내용)의 규칙. 재승인 대기 변경분(pending_revision.salePolicy)은 읽지 않는다(ADR-0261 결정 5)
        salePolicy: Array.isArray(r.p.salePolicy) ? (r.p.salePolicy as SalePolicyRule[]) : [],
      },
      sellerName: r.s.legalName,
      seller: { legalName: r.s.legalName, representative: r.s.representative, address: r.s.address, phone: r.s.phone, email: r.s.email, businessRegNo: r.s.businessRegNo, mailOrderReportNo: r.s.mailOrderReportNo, exemptionBasis: r.s.exemptionBasis },
      place: r.place ? { id: r.place.id, name: r.place.name, address: r.place.address } : null,
      artists,
      rounds: (rounds.some((x) => x.id === self.id) ? rounds : [...rounds, self]).map((x) => ({ ...x, status: x.status as EventStatus })),
      images: images.map((i) => ({ ...i, kind: i.kind as 'POSTER' | 'DETAIL' })),
      priceTiers: tiers,
    };
  }

  registerOnce<T>(once: RequestOnce, tenantId: string, fn: (tx: RegistrationTx) => Promise<T>): Promise<T> {
    // 파트너 전용 DB 사용자로 접속하고 트랜잭션에 테넌트를 건다(SET LOCAL app.tenant_id). 조회 조건이 빠져도 행 보안이 거른다(authz-matrix §5.3, ADR-0241)
    return this.partnerDb.transaction(
      (tx) =>
      this.idempotency.run(tx, once, {
        execute: async () => {
          const value = await fn(this.#tx(tx));
          return { resultRef: JSON.stringify(value), value };
        },
        replay: async (ref) => JSON.parse(ref) as T,
      }),
      { tenantId },
    );
  }

  #tx(tx: DbTransaction): RegistrationTx {
    return {
      // 공개 중인 다른 공연의 회차만 본다(승인 전 공연은 남을 막지 않고 드러나지도 않는다, ADR-0198 결정 2)
      otherOpenTimes: async (from, to, exclude) => {
        // 다른 파트너의 회차는 행 보안으로 볼 수 없어 오픈 시각 한 칸만 주는 함수로 읽는다(ADR-0241 결정 5)
        const r = await tx.execute(sql`select open_at from public_open_times(${from.toISOString()}::timestamptz, ${to.toISOString()}::timestamptz, ${exclude}::uuid)`);
        return (r.rows as Array<{ open_at: Date | string }>).map((x) => new Date(x.open_at));
      },
      // 닫은 공연장(CLOSED)은 고를 수 없다 [가정]
      placeExists: async (id) => (await tx.select({ id: place.id }).from(place).where(and(eq(place.id, id), eq(place.status, 'ACTIVE'))).limit(1)).length > 0,
      existingArtists: async (ids) => (await tx.select({ id: artist.id }).from(artist).where(inArray(artist.id, ids))).map((r) => r.id),
      templateOk: (id) => isPublishedTemplate(tx, id),
      insertProduction: async (p: NewProduction) => {
        await tx.insert(production).values({
          id: p.id,
          promoterId: p.promoterId,
          placeId: p.placeId ?? null,
          requestedPlace: p.requestedPlace ?? null,
          requestedArtists: p.requestedArtists.length > 0 ? p.requestedArtists : null,
          title: p.title,
          genre: p.genre,
          ...(p.youthHarmlessDeclaredAt ? { youthHarmlessDeclaredAt: p.youthHarmlessDeclaredAt } : {}),
          ageRating: p.ageRating ?? null,
          runningMinutes: p.runningMinutes ?? null,
          description: p.description ?? null,
          descriptionDoc: p.descriptionDoc ?? null,
          kopisFields: p.kopisFields ?? null,
        });
        if (p.artists.length > 0) await tx.insert(productionArtist).values(p.artists.map((a) => ({ productionId: p.id, artistId: a.artistId, sortOrder: a.sortOrder })));
        if (p.aliases.length > 0) {
          await tx.insert(searchAlias).values(p.aliases.map((a) => ({ id: a.id, targetKind: 'PRODUCTION', targetId: p.id, alias: a.alias, source: 'PARTNER', createdBy: p.createdBy })));
        }
        const venueId = p.seatmap ? await insertFirstLayout(tx, p.id, p.promoterId, p.seatmap) : null;
        await tx.insert(event).values(p.events.map((e) => eventRow(p.id, p.promoterId, venueId, e)));
      },
      // 범위 인자(테넌트)로 찾고, 찜·회차 넣기의 외래키 잠금(KEY SHARE)과 부딪치지 않는 NO KEY UPDATE로 잠근다
      productionForUpdate: async (id, tenantId): Promise<ProductionForUpdate | undefined> => {
        if (!UUID.test(id)) return undefined;
        const [p] = await tx
          .select()
          .from(production)
          .where(and(eq(production.id, id), eq(production.promoterId, tenantId)))
          .for('no key update');
        if (!p) return undefined;
        // 한 공연의 회차는 모두 같은 배치본이다. 배치본을 잇는 중(첫 저장의 두 트랜잭션 사이)에 더한 회차가 비어 있을 수 있어 찬 값을 읽는다
        const [v] = await tx
          .select({ venueId: event.venueId })
          .from(event)
          .where(and(eq(event.productionId, id), isNotNull(event.venueId)))
          .limit(1);
        const rev = (p.pendingRevision ?? {}) as { addedEvents?: StoredPendingEvent[]; salePolicy?: unknown };
        const added = (rev.addedEvents ?? []).map(fromStored);
        // 지금 고치는 규칙(재승인 대기 변경분이 있으면 그것). 회차 더하기가 1인 한도를 규칙 한도와 견준다(리뷰 A5)
        const rules = (Array.isArray(rev.salePolicy) ? rev.salePolicy : Array.isArray(p.salePolicy) ? p.salePolicy : []) as SalePolicyRule[];
        return { id: p.id, promoterId: p.promoterId, saleReview: p.saleReview as SaleReview, saleApprovedAt: p.saleApprovedAt, runningMinutes: p.runningMinutes, venueId: v?.venueId ?? null, pendingEvents: added, rules };
      },
      insertEvent: async (productionId, promoterId, venueId, e) => {
        await tx.insert(event).values(eventRow(productionId, promoterId, venueId, e));
      },
      layoutFiles: (venueId, tenantId) => readLayoutFiles(tx, venueId, tenantId),
      savePending: async (productionId, events, saleReview) => {
        const added = JSON.stringify(events.map(toStored));
        await tx
          .update(production)
          .set({ saleReview, pendingRevision: sql`coalesce(${production.pendingRevision}, '{}'::jsonb) || jsonb_build_object('addedEvents', ${added}::jsonb)` })
          .where(eq(production.id, productionId));
      },
      // 회차 행과 공개본 규칙으로 잠금·파기 시각을 다시 계산하고 새 사본 판을 매긴다(사본의 회차·수명이 바뀐다, 리뷰 H1). 테넌트는 트랜잭션의 행 보안과 공연 조건이 함께 막는다
      refreshEligibility: async (productionId, now) => {
        const lists = await tx.select().from(saleEligibilityList).where(eq(saleEligibilityList.productionId, productionId));
        if (lists.length === 0) return;
        const rounds = (await tx.select({ eventId: event.id, startsAt: event.startsAt, openAt: event.openAt, status: event.status }).from(event).where(eq(event.productionId, productionId))).map((r) => ({ ...r, status: r.status as EventStatus }));
        const [p] = await tx.select({ salePolicy: production.salePolicy }).from(production).where(eq(production.id, productionId));
        const rules = (Array.isArray(p?.salePolicy) ? p.salePolicy : []) as SalePolicyRule[];
        const due = destroyTime(rounds);
        for (const l of lists) {
          await tx
            .update(saleEligibilityList)
            .set({ destroyDueAt: due, lockedAt: lockTime(rules, l.key, l.lockedAt, now, rounds), copySeq: sql`nextval('sale_eligibility_copy_seq')` })
            .where(and(eq(saleEligibilityList.id, l.id), eq(saleEligibilityList.productionId, productionId)));
        }
      },
    };
  }

  async findSaleEligibilityEvent(eventId: string): Promise<SaleEligibilityEvent | undefined> {
    if (!UUID.test(eventId)) return undefined;
    // 쿼리 하나: 회차·공연의 필요한 칸과 배치본 등급 ID(마지막 승인 내용, 보이는 순서). 공개 요약 전체 조회를 쓰지 않는다(리뷰 C3, docs/verification.md §4.1)
    const tiers = sql<string[]>`coalesce((select array_agg(${priceTier.tierId} order by ${priceTier.displayOrder}) from ${priceTier} where ${priceTier.venueId} = ${event.venueId} and ${priceTier.promoterId} = ${event.promoterId}), '{}')`;
    const [r] = await this.db.db
      .select({ eventId: event.id, productionId: event.productionId, openAt: event.openAt, startsAt: event.startsAt, perPersonLimit: event.perPersonLimit, saleReview: production.saleReview, saleApprovedAt: production.saleApprovedAt, salePolicy: production.salePolicy, grades: tiers })
      .from(event)
      .innerJoin(production, eq(production.id, event.productionId))
      .where(eq(event.id, eventId))
      .limit(1);
    if (!r) return undefined;
    return { ...r, saleReview: r.saleReview as SaleReview, salePolicy: Array.isArray(r.salePolicy) ? (r.salePolicy as SalePolicyRule[]) : [], grades: r.grades ?? [] };
  }

  async memberLists(productionId: string, accountId: string, now: Date): Promise<MemberList[]> {
    if (!UUID.test(productionId) || !UUID.test(accountId)) return [];
    // 공연의 명단(10개 [가정]까지)에서 그 계정의 구성원 행을 기본 키로 찾는다. 파기 시각이 지난 명단은 뺀다(정비가 아직 지우지 않았어도)
    return this.db.db
      .select({ key: saleEligibilityList.key, name: saleEligibilityList.name, destroyDueAt: saleEligibilityList.destroyDueAt })
      .from(saleEligibilityList)
      .innerJoin(saleEligibilityMember, and(eq(saleEligibilityMember.listId, saleEligibilityList.id), eq(saleEligibilityMember.accountId, accountId)))
      .where(and(eq(saleEligibilityList.productionId, productionId), gt(saleEligibilityList.destroyDueAt, now)))
      .orderBy(asc(saleEligibilityList.key));
  }

  async layoutFilesFor(productionId: string, tenantId: string): Promise<LayoutPreview | undefined> {
    if (!UUID.test(productionId)) return undefined;
    return this.partnerDb.transaction(
      async (tx) => {
        const [p] = await tx.select({ saleReview: production.saleReview, approvedAt: production.saleApprovedAt }).from(production).where(and(eq(production.id, productionId), eq(production.promoterId, tenantId)));
        if (!p) return undefined;
        const [v] = await tx
          .select({ venueId: event.venueId })
          .from(event)
          .where(and(eq(event.productionId, productionId), isNotNull(event.venueId)))
          .limit(1);
        const venueId = v?.venueId ?? null;
        return { venueId, approvedBefore: p.approvedAt !== null, suspended: p.saleReview === 'SUSPENDED', files: venueId ? await readLayoutFiles(tx, venueId, tenantId) : [] };
      },
      { tenantId, isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }

  async putWish(accountId: string, productionId: string, now: Date, limit: number): Promise<'ok' | 'not-found' | 'limit'> {
    if (!UUID.test(productionId)) return 'not-found';
    return this.db.transaction(async (tx) => {
      // 같은 계정의 찜만 줄 세운다(셈과 넣기 사이에 다른 찜이 끼어 상한을 넘지 않게)
      await tx.execute(sql`select pg_advisory_xact_lock(${WISH_LOCK_CLASS}, hashtext(${accountId}))`);
      const [p] = await tx.select({ saleReview: production.saleReview, saleApprovedAt: production.saleApprovedAt }).from(production).where(eq(production.id, productionId)).limit(1);
      if (!p || !isPublic({ saleReview: p.saleReview as SaleReview, saleApprovedAt: p.saleApprovedAt })) return 'not-found';
      const [had] = await tx.select({ n: sql<number>`1` }).from(wish).where(and(eq(wish.accountId, accountId), eq(wish.productionId, productionId))).limit(1);
      if (had) return 'ok';
      const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(wish).where(eq(wish.accountId, accountId));
      if (n >= limit) return 'limit';
      await tx.insert(wish).values({ accountId, productionId, createdAt: now });
      return 'ok';
    });
  }

  async deleteWish(accountId: string, productionId: string): Promise<void> {
    if (!UUID.test(productionId)) return;
    await this.db.db.delete(wish).where(and(eq(wish.accountId, accountId), eq(wish.productionId, productionId)));
  }

  /**
   * 내 찜 목록(openapi listWishes, F-05-8): 최근 찜한 순, 같은 시각이면 공연 ID 내림차순.
   * 공개 공연(판매 승인 뒤·판매 중지 아님)이고 취소되지 않은 회차가 있는 것만. 커서는 그 두 값을 함께 본다
   */
  async listWishRows(accountId: string, q: WishQuery): Promise<WishRow[]> {
    const parts = [
      eq(wish.accountId, accountId),
      isNotNull(production.saleApprovedAt),
      ne(production.saleReview, 'SUSPENDED'),
      exists(this.db.db.select({ one: sql`1` }).from(event).where(and(eq(event.productionId, wish.productionId), ne(event.status, 'CANCELLED')))),
    ];
    if (q.productionIds) parts.push(inArray(wish.productionId, q.productionIds.map((id) => id.toLowerCase())));
    if (q.after) {
      parts.push(
        or(
          lt(wish.createdAt, q.after.createdAt),
          and(eq(wish.createdAt, q.after.createdAt), lt(wish.productionId, q.after.productionId)),
        )!,
      );
    }
    const rows = await this.db.db
      .select({ productionId: wish.productionId, createdAt: wish.createdAt })
      .from(wish)
      .innerJoin(production, eq(production.id, wish.productionId))
      .where(and(...parts))
      .orderBy(desc(wish.createdAt), desc(wish.productionId))
      .limit(q.limit);
    return rows.map((r) => ({ productionId: r.productionId, createdAt: r.createdAt }));
  }

  async purgeWishes(accountId: string): Promise<number> {
    // 지울 찜이 없어도 적는다: 탈퇴 전에 스스로 지운 찜이 백업을 되살리면 다시 보인다(ADR-0555)
    return this.db.transaction(async (tx) => {
      const r = await tx.delete(wish).where(eq(wish.accountId, accountId));
      await recordErasure(tx, this.clock, { service: 'core-svc', target: 'wish', basis: 'WITHDRAWAL', refs: [accountId], erasedAt: this.clock.now() });
      return r.rowCount ?? 0;
    });
  }

  /**
   * 계정 병합 때 찜을 대표 계정으로 옮긴다(docs/data.md §4 경계 9, proto `absorbed_wishes`).
   * 같은 찜이 대표 계정에 이미 있으면 흡수 계정 행만 지운다(하나만 남는다). 두 번 불러도 같다.
   * 두 계정의 찜 잠금(putWish와 같은 종류)을 ID 차례로 잡아 동시 저장과 겹치지 않게 한다.
   */
  async moveWishes(primaryAccountId: string, absorbedAccountId: string): Promise<number> {
    if (primaryAccountId === absorbedAccountId) return 0;
    return this.db.transaction(async (tx) => {
      for (const id of [primaryAccountId, absorbedAccountId].sort()) {
        await tx.execute(sql`select pg_advisory_xact_lock(${WISH_LOCK_CLASS}, hashtext(${id}))`);
      }
      const [n] = await tx.select({ n: sql<number>`count(*)::int` }).from(wish).where(eq(wish.accountId, absorbedAccountId));
      if (!n || n.n === 0) return 0;
      await tx.execute(sql`
        insert into wish (account_id, production_id, created_at)
        select ${primaryAccountId}::uuid, production_id, created_at from wish where account_id = ${absorbedAccountId}::uuid
        on conflict (account_id, production_id) do nothing`);
      await tx.delete(wish).where(eq(wish.accountId, absorbedAccountId));
      return n.n;
    });
  }

  async countWishes(accountId: string): Promise<number> {
    const [r] = await this.db.db.select({ n: sql<number>`count(*)::int` }).from(wish).where(eq(wish.accountId, accountId));
    return r?.n ?? 0;
  }

  /**
   * F-07-12 목록: 테넌트 공연·회차는 파트너 연결(core_partner)의 행 보안 안에서 읽는다. 판매 상태는 회차 원값
   * (event_sale_state, F-07-12 RV-02)을 core_app으로 읽고, 사본이 없는 회차는 오픈·시작 시각으로 계산한다.
   * 그래서 `saleStatus=ALL_HELD` 필터가 DB 경로에서도 동작한다.
   */
  async partnerProductions(tenantId: string): Promise<PartnerProductionSummaryRow[]> {
    const rows = await this.partnerDb.transaction(
      async (tx) => {
        const productions = await tx.select().from(production).where(eq(production.promoterId, tenantId));
        if (productions.length === 0) return [];
        const events = await tx.select().from(event).where(eq(event.promoterId, tenantId));
        return productions.map((p): PartnerProductionSummaryRow => {
          const mine = events.filter((e) => e.productionId === p.id);
          const pending = pendingEventsOf(p.pendingRevision);
          const live = mine.filter((e) => e.status !== 'CANCELLED');
          const opens = [...live.map((e) => e.openAt), ...pending.map((e) => new Date(e.openAt))];
          const firstOpenAt = opens.length > 0 ? new Date(Math.min(...opens.map((d) => d.getTime()))) : null;
          return {
            productionId: p.id,
            title: p.title,
            eventCount: mine.length + pending.length,
            saleReview: p.saleReview as SaleReview,
            hasApprovalHistory: p.saleApprovedAt !== null,
            rejectionReason: p.rejectionReason,
            suspensionReasonCode: p.suspensionReasonCode as PartnerProductionSummaryRow['suspensionReasonCode'],
            firstOpenAt,
            saleStates: [],
          };
        });
      },
      { tenantId, isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
    if (rows.length === 0) return [];
    const states = await this.#eventSaleStates(sql`p.promoter_id = ${tenantId}::uuid`);
    const statesByProduction = saleStatesByProduction(states);
    return rows.map((r) => ({ ...r, saleStates: statesByProduction.get(r.productionId) ?? [] }));
  }

  /** 회차 판매 상태(취소된 회차 제외). 사본이 없는 회차는 오픈·시작 시각으로 계산한다 */
  async #eventSaleStates(where: SQL): Promise<{ eventId: string; productionId: string; status: EventSaleState }[]> {
    const { rows } = await this.db.db.execute(sql`
      select e.id, e.production_id,
             coalesce(s.status,
               case when e.open_at <= now() and e.starts_at - interval '24 hours' > now() then 'ON_SALE'
                    when e.open_at > now() then 'UPCOMING'
                    else 'ENDED' end) as status
        from event e
        join production p on p.id = e.production_id
        left join event_sale_state s on s.event_id = e.id
       where ${where} and e.status <> 'CANCELLED'`);
    return (rows as { id: string; production_id: string; status: string }[]).flatMap((r) => (isEventSaleState(r.status) ? [{ eventId: r.id, productionId: r.production_id, status: r.status }] : []));
  }

  /**
   * F-07-12 공연 개요: 공연·회차·이미지·공연장은 파트너 연결의 행 보안 안에서 읽고, 출연진·다른 이름은
   * core_partner에 SELECT 권한이 없어 core_app 연결로 읽는다(소유는 앞 트랜잭션이 확인했다).
   */
  async partnerProduction(productionId: string, tenantId: string): Promise<PartnerProductionSource | undefined> {
    if (!UUID.test(productionId)) return undefined;
    const base = await this.partnerDb.transaction(
      async (tx) => {
        const [p] = await tx.select().from(production).where(and(eq(production.id, productionId), eq(production.promoterId, tenantId))).limit(1);
        if (!p) return undefined;
        const [events, images, placeRow] = await Promise.all([
          tx.select().from(event).where(and(eq(event.productionId, productionId), eq(event.promoterId, tenantId))),
          tx.select().from(productionImage).where(eq(productionImage.productionId, productionId)),
          p.placeId === null ? Promise.resolve([]) : tx.select({ id: place.id, name: place.name }).from(place).where(eq(place.id, p.placeId)).limit(1),
        ]);
        return { p, events, images, placeRow: placeRow as { id: string; name: string }[] };
      },
      { tenantId, isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
    if (!base) return undefined;
    const [linked, aliases] = await Promise.all([
      this.db.db
        .select({ artistId: artist.id, name: artist.name, sortOrder: productionArtist.sortOrder })
        .from(productionArtist)
        .innerJoin(artist, eq(artist.id, productionArtist.artistId))
        .where(eq(productionArtist.productionId, productionId))
        .orderBy(productionArtist.sortOrder, artist.id),
      this.db.db
        .select({ alias: searchAlias.alias })
        .from(searchAlias)
        .where(and(eq(searchAlias.targetKind, 'PRODUCTION'), eq(searchAlias.targetId, productionId), isNull(searchAlias.removedAt)))
        .orderBy(asc(searchAlias.alias)),
    ]);
    const { p, events, images } = base;
    // 판매 승인 전과 판매 중지 중에는 회차 판매 상태가 없다(계약 PartnerEventDetail.saleStatus)
    const saleStatuses = p.saleApprovedAt !== null && p.saleReview !== 'SUSPENDED' ? new Map((await this.#eventSaleStates(sql`e.production_id = ${productionId}::uuid`)).map((s) => [s.eventId, s.status])) : new Map<string, EventSaleState>();
    // 등록된 아티스트와 새 이름 요청을 보이는 순서대로(새 이름은 artistId가 null이다, 계약 PartnerProductionDetail.artists)
    const requestedArtists = (Array.isArray(p.requestedArtists) ? (p.requestedArtists as { name: string; sortOrder: number }[]) : []).map((a) => ({ artistId: null, name: a.name, sortOrder: a.sortOrder }));
    const artists = [...linked.map((a) => ({ artistId: a.artistId as string | null, name: a.name, sortOrder: a.sortOrder })), ...requestedArtists]
      .sort((a, b) => a.sortOrder - b.sortOrder || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
      .map(({ artistId, name }) => ({ artistId, name }));
    const pending = pendingEventsOf(p.pendingRevision);
    const pendingRevisionFields = pendingRevisionFieldsOf(p.pendingRevision);
    const changes = eventChangesOf(revisionOf(p));
    const sourceEvents: PartnerEventSource[] = [
      ...events.map((e) => ({
        eventId: e.id,
        version: e.version,
        pending: false,
        openAt: e.openAt,
        lobbyMinutes: e.lobbyMinutes,
        entryOpensAt: e.entryOpensAt,
        startsAt: e.startsAt,
        endsAt: e.endsAt,
        reentryAllowed: e.reentryAllowed,
        lobbyShuffle: e.lobbyShuffle,
        openBatch: e.openBatch,
        seatAssignment: e.seatAssignment as 'PICK' | 'AUTO',
        perPersonLimit: e.perPersonLimit,
        virtualAccountAllowed: e.virtualAccountAllowed,
        pendingChange: pendingChangeOf({ ...e, seatAssignment: e.seatAssignment as 'PICK' | 'AUTO' }, changes[e.id]),
        status: e.status as EventStatus,
        saleStatus: saleStatuses.get(e.id) ?? null,
        entryClosedAt: e.entryClosedAt,
      })),
      ...pending.map((e) => ({
        eventId: e.eventId,
        version: 1,
        pending: true,
        openAt: new Date(e.openAt),
        lobbyMinutes: e.lobbyMinutes,
        entryOpensAt: e.entryOpensAt ? new Date(e.entryOpensAt) : null,
        startsAt: new Date(e.startsAt),
        endsAt: new Date(e.endsAt),
        reentryAllowed: e.reentryAllowed,
        lobbyShuffle: e.lobbyShuffle,
        openBatch: e.openBatch,
        seatAssignment: e.seatAssignment,
        perPersonLimit: e.perPersonLimit,
        virtualAccountAllowed: e.virtualAccountAllowed ?? true,
        pendingChange: null,
        status: 'SCHEDULED' as const,
        saleStatus: null,
        entryClosedAt: null,
      })),
    ].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime() || (a.eventId < b.eventId ? -1 : 1));
    return {
      production: {
        id: p.id,
        promoterId: p.promoterId,
        placeId: p.placeId,
        title: p.title,
        genre: p.genre as Genre,
        saleReview: p.saleReview as SaleReview,
        saleApprovedAt: p.saleApprovedAt,
        saleSubmittedAt: p.saleSubmittedAt,
        rejectionReason: p.rejectionReason,
        requestedPlace: p.requestedPlace,
        version: p.version,
        suspensionReasonCode: p.suspensionReasonCode as PartnerProductionSource['production']['suspensionReasonCode'],
        ageRating: p.ageRating,
        runningMinutes: p.runningMinutes,
        descriptionDoc: p.descriptionDoc as DescriptionDoc | null,
        kopisFields: p.kopisFields as KopisFields | null,
      },
      events: sourceEvents,
      images: images.map((i) => ({
        id: i.id,
        productionId: i.productionId,
        promoterId: i.promoterId,
        kind: i.kind as 'POSTER' | 'DETAIL',
        alt: i.alt,
        order: i.displayOrder,
        width: i.width,
        height: i.height,
        version: i.version,
        createdAt: i.createdAt,
        updatedAt: i.updatedAt,
        takenDownAt: i.takenDownAt,
        isPrivate: i.location === 'PRIVATE',
      })),
      place: base.placeRow[0] ?? null,
      artists,
      aliases: aliases.map((a) => a.alias),
      // 승인 뒤 바꾼 항목 이름(판매 정책만 바꾼 경우에도 true다). 회차 변경분은 events에 pending true로 함께 싣는다.
      hasPendingRevision: pendingRevisionFields.length > 0,
      pendingRevisionFields,
    };
  }

  /**
   * 공연 등록 정보 고치기(openapi updatePartnerProduction). 공연 행을 FOR NO KEY UPDATE로 잡고 판(If-Match)을 견준다.
   * 승인 이력과 상관없이 공개본(production 행)과 아티스트·다른 이름을 바로 고친다(재승인 대상 아님, planning/03 §2.14 T7).
   * 승인 이력이 있는 공연의 공연장 변경만 place-locked다(계약 409). 회차·이미지·좌석맵·판매 정책 행은 건드리지 않는다(ADR-0198 결정 1).
   */
  async updateProduction(q: ProductionUpdateRequest): Promise<ProductionUpdateResult> {
    if (!UUID.test(q.productionId)) return { status: 'not-found' };
    return this.partnerDb.transaction(
      async (tx): Promise<ProductionUpdateResult> => {
        const mine = and(eq(production.id, q.productionId), eq(production.promoterId, q.tenantId));
        const [p] = await tx.select().from(production).where(mine).for('no key update');
        if (!p) return { status: 'not-found' };
        if (p.saleReview === 'SUSPENDED') return { status: 'suspended' };
        const approvedBefore = p.saleApprovedAt !== null;
        if (q.version !== p.version) return { status: 'precondition-failed', version: p.version };
        // 승인 이력이 있는 공연은 공연장(배치본)을 바꾸지 않는다(계약 409 sale-setting-locked, ADR-0093)
        if (approvedBefore && (q.patch.placeId !== undefined || q.patch.newPlace !== undefined)) return { status: 'place-locked' };
        // 없는 공연장·아티스트는 없는 공연과 같이 404다(존재 비노출, 계약 404 설명)
        const wantedArtists = (q.patch.artists ?? []).flatMap((a) => ('artistId' in a ? [a.artistId] : []));
        const artistRows = wantedArtists.length > 0 ? await tx.select({ id: artist.id, name: artist.name }).from(artist).where(inArray(artist.id, wantedArtists)) : [];
        if (artistRows.length !== new Set(wantedArtists).size) return { status: 'not-found' };
        if (q.patch.placeId !== undefined) {
          const [newPlace] = await tx
            .select({ id: place.id })
            .from(place)
            .where(and(eq(place.id, q.patch.placeId), eq(place.status, 'ACTIVE')))
            .limit(1);
          if (!newPlace) return { status: 'not-found' };
        }
        const version = p.version + 1;
        await tx
          .update(production)
          .set({
            ...patchedColumnsOf(q.patch),
            ...(q.patch.kopisFields !== undefined ? { kopisFields: patchedKopisFields(p.kopisFields as KopisFields | null, q.patch.kopisFields) } : {}),
            version,
          })
          .where(mine);
        if (q.patch.artists !== undefined) await this.#replaceArtists(tx, q.productionId, q.patch.artists);
        if (q.patch.aliases !== undefined) await this.#replacePartnerAliases(tx, q, q.patch.aliases);
        return { status: 'ok', version, public: approvedBefore };
      },
      { tenantId: q.tenantId },
    );
  }

  async #replaceArtists(tx: DbTransaction, productionId: string, artists: NonNullable<ProductionUpdateRequest['patch']['artists']>): Promise<void> {
    await tx.delete(productionArtist).where(eq(productionArtist.productionId, productionId));
    const links = artists.flatMap((a, i) => ('artistId' in a ? [{ productionId, artistId: a.artistId, sortOrder: i }] : []));
    if (links.length > 0) await tx.insert(productionArtist).values(links);
  }

  /** 파트너가 적은 다른 이름만 갈아 끼운다(운영자가 고친 OPERATOR 행은 남긴다, ADR-0177). 지운 행은 removed_at으로 남겨 둔다 */
  async #replacePartnerAliases(tx: DbTransaction, q: Pick<ProductionUpdateRequest, 'productionId' | 'accountId'>, aliases: readonly string[]): Promise<void> {
    await tx.update(searchAlias).set({ removedAt: new Date(this.clock.now()) }).where(and(eq(searchAlias.targetKind, 'PRODUCTION'), eq(searchAlias.targetId, q.productionId), eq(searchAlias.source, 'PARTNER'), isNull(searchAlias.removedAt)));
    if (aliases.length === 0) return;
    await tx
      .insert(searchAlias)
      .values(aliases.map((alias) => ({ id: uuidv7(this.clock), targetKind: 'PRODUCTION', targetId: q.productionId, alias, source: 'PARTNER', createdBy: q.accountId })))
      .onConflictDoNothing();
  }

  async partnerTodo(tenantId: string): Promise<PartnerTodoRow> {
    const [{ n }] = await this.partnerDb.transaction(
      async (tx) =>
        tx
          .select({ n: sql<number>`count(*)::int` })
          .from(production)
          .where(and(eq(production.promoterId, tenantId), eq(production.saleReview, 'REJECTED'))),
      { tenantId, isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
    return {
      rejectedSaleReviewCount: n,
      settlementDisputeDueCount: null,
      settlementDisputeEarliestDueAt: null,
      openGateFlagCount: null,
      pendingStaffInvitationCount: null,
    };
  }

  /**
   * 할 일 카드 이상 표시의 대상 회차(F-07-12-todo). 파트너 연결(행 보안)로 그 테넌트 회차만 읽는다.
   * 공연의 파트너 색인(production_promoter_idx) → 회차의 공연 색인(event_production_idx)으로 찾고, 끝 시각으로 거른다. 상한 + 1개에서 멈춘다
   */
  async partnerTodoEventIds(tenantId: string, now: Date): Promise<string[]> {
    const cutoff = new Date(now.getTime() - PARTNER_TODO_EVENT_WINDOW_MS);
    const rows = await this.partnerDb.transaction(
      async (tx) =>
        tx
          .select({ id: event.id })
          .from(event)
          .where(
            and(
              inArray(event.productionId, tx.select({ id: production.id }).from(production).where(eq(production.promoterId, tenantId))),
              eq(event.promoterId, tenantId),
              gt(event.endsAt, cutoff),
            ),
          )
          .limit(PARTNER_TODO_EVENT_IDS_MAX + 1),
      { tenantId, isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
    return rows.map((r) => r.id);
  }

  /**
   * F-07-12 판매자 정보: 파트너 연결은 자기 행의 판매자 8칸만 읽는다(0040). verifiedAt은 그 권한 밖이라
   * core_app 연결로 테넌트 조건을 걸어 읽는다(계약 칸을 채우기 위해서다).
   * 판매자 값과 변경 요청은 한 트랜잭션(한 시점)에서 읽는다. 따로 읽으면 옛 상호와 승인 결과가 한 응답에 섞일 수 있다(ADR-0460).
   */
  async partnerSeller(tenantId: string): Promise<PartnerSellerSource | undefined> {
    const read = await this.partnerDb.transaction(
      async (tx) => {
        const [seller] = await tx
          .select({
            legalName: promoter.legalName,
            representative: promoter.representative,
            address: promoter.address,
            phone: promoter.phone,
            email: promoter.email,
            businessRegNo: promoter.businessRegNo,
            mailOrderReportNo: promoter.mailOrderReportNo,
            exemptionBasis: promoter.exemptionBasis,
          })
          .from(promoter)
          .where(eq(promoter.id, tenantId))
          .limit(1);
        if (!seller) return undefined;
        // 가장 최근 요청 하나. 검토 중이 결정된 것보다 먼저다(settlement §6 '어느 결과를 보이나').
        // core_partner는 여기 적은 칸과 promoter_id만 읽을 수 있다(0081). 칸을 더 고르면 조회 전체가 42501로 실패한다
        const [change] = await tx
          .select({
            id: sellerProfileChange.id,
            changes: sellerProfileChange.changes,
            status: sellerProfileChange.status,
            requestedAt: sellerProfileChange.requestedAt,
            decidedAt: sellerProfileChange.decidedAt,
            reasonCategory: sellerProfileChange.decisionReasonCategory,
          })
          .from(sellerProfileChange)
          .where(eq(sellerProfileChange.promoterId, tenantId))
          .orderBy(sql`(${sellerProfileChange.status} = 'IN_REVIEW') desc`, desc(sellerProfileChange.requestedAt), desc(sellerProfileChange.id))
          .limit(1);
        return { seller, change };
      },
      { tenantId, isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
    if (!read) return undefined;
    const { seller, change } = read;
    const [v] = await this.db.db.select({ verifiedAt: promoter.verifiedAt }).from(promoter).where(eq(promoter.id, tenantId)).limit(1);
    const inReview = change?.status === 'IN_REVIEW';
    return {
      seller,
      verifiedAt: v?.verifiedAt ?? null,
      pendingChange: change && inReview ? { id: change.id, changes: change.changes, status: change.status, requestedAt: change.requestedAt } : null,
      lastChange: change && !inReview ? change : null,
    };
  }

  /**
   * 판매자 정보 변경 요청(F-07-3). 파트너 연결(app.tenant_id)의 트랜잭션 안에서 검토 중 요청과 멱등 기록을 함께 다룬다.
   * 검토 중 요청이 있으면 새 행을 만들지 않고 'pending'을 돌려 409로 닫는다. 상호·대표자 변경의 재확인은 응답이 계산한다.
   */
  async requestSellerChange(q: SellerChangeWrite): Promise<SellerChangeWriteResult> {
    if (!UUID.test(q.tenantId)) return 'not-found';
    const write = async (tx: DbTransaction): Promise<{ status: 'ok'; pending: NonNullable<PartnerSellerSource['pendingChange']> }> => {
      const [p] = await tx.select({ id: promoter.id }).from(promoter).where(eq(promoter.id, q.tenantId)).limit(1);
      if (!p) throw new SellerChangeRejected('not-found');
      const [open] = await tx
        .select({ id: sellerProfileChange.id })
        .from(sellerProfileChange)
        .where(and(eq(sellerProfileChange.promoterId, q.tenantId), eq(sellerProfileChange.status, 'IN_REVIEW')))
        .limit(1);
      if (open) throw new SellerChangeRejected('pending');
      await tx.insert(sellerProfileChange).values({ id: q.requestId, promoterId: q.tenantId, changes: q.stored, status: 'IN_REVIEW', requestedAt: q.now });
      return { status: 'ok', pending: { id: q.requestId, changes: q.stored, status: 'IN_REVIEW', requestedAt: q.now } };
    };
    try {
      if (!q.once) {
        return await this.partnerDb.transaction(write, { tenantId: q.tenantId });
      }
      return await this.partnerDb.transaction(
        (tx) =>
          this.idempotency.run<SellerChangeWriteResult>(tx, q.once!, {
            execute: async () => {
              const out = await write(tx);
              return { resultRef: JSON.stringify(out.pending), value: out };
            },
            replay: async (resultRef) => {
              const pending = JSON.parse(resultRef) as NonNullable<PartnerSellerSource['pendingChange']>;
              return { status: 'ok', pending: { ...pending, requestedAt: new Date(pending.requestedAt) } };
            },
          }),
        { tenantId: q.tenantId },
      );
    } catch (e) {
      if (e instanceof SellerChangeRejected) return e.result;
      if (codeOf(e) === '23505') return 'pending';
      throw e;
    }
  }
}

class SellerChangeRejected extends Error {
  constructor(readonly result: 'not-found' | 'pending') {
    super(result);
    this.name = 'SellerChangeRejected';
  }
}

const codeOf = (e: unknown): string | undefined => {
  let cur: unknown = e;
  for (let depth = 0; depth < 4 && typeof cur === 'object' && cur !== null; depth += 1) {
    if ('code' in cur) return String((cur as { code: unknown }).code);
    cur = (cur as { cause?: unknown }).cause;
  }
  return undefined;
};

/** 변경분 JSON에서 값이 있는 항목 이름을 꺼낸다(salePolicy·eventChanges·addedEvents). 모양이 다르면 빈 목록 */
function pendingRevisionFieldsOf(v: unknown): string[] {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return [];
  return Object.entries(v as Record<string, unknown>)
    .filter(([, value]) => value !== null && value !== undefined)
    .map(([key]) => key);
}

/** 변경분 JSON의 회차(addedEvents)를 꺼낸다. 모양이 다르면 빈 목록 */
function pendingEventsOf(v: unknown): StoredPendingEvent[] {
  if (typeof v !== 'object' || v === null) return [];
  const added = (v as { addedEvents?: unknown }).addedEvents;
  if (!Array.isArray(added)) return [];
  return added.filter((x): x is StoredPendingEvent => typeof x === 'object' && x !== null && typeof (x as { eventId?: unknown }).eventId === 'string');
}
