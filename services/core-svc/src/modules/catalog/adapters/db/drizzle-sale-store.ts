// Drizzle 판매 정책·회차 고치기·판매 자격 명단 저장소(ADR-0241·ADR-0261 결정 1·2·4·6~9·13, docs/data.md production·event·sale_eligibility_*·§5).
// 파트너 경로(DrizzleSaleStore): core_partner 사용자로 접속하고 트랜잭션마다 테넌트(app.tenant_id)를 건다. 조회에도 테넌트 조건을 넣는다(범위 인자, 행 보안은 2차 방어).
// 쓰기는 공연 행을 FOR NO KEY UPDATE로 잡은 트랜잭션 안에서 한다(등록·이미지·좌석맵과 같은 잠금). 한 트랜잭션의 연결은 질의를 하나씩 차례대로 보낸다.
// 정비 경로(DrizzleSaleMaintenanceStore): relay 프로세스의 정비 역할 연결(core_maintenance, 모든 테넌트)이다. 파기는 명단 행을 FOR UPDATE로 잡고 파기 시각을 다시 본다.
// 큰 명단 문장은 core 역할 문장 시간 상한(5초) 안에 들게 기본 키 차례로 5,000행 [가정]씩 나눈다(앞서 지운 행을 다시 훑지 않는다, 리뷰 C4).
// 값은 빌더나 매개변수로만 넘긴다(ASVS v5.0.0-1.2.4). 구성원 계정 ID는 기록에 넣지 않는다.
import { GATE_ZONE_SAMPLE_SEATS, type GateZoneGap, gateZoneGapsOf } from '@peaket/validation/seatmap-checks';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { CLOCK, type Clock, type Database, type DbTransaction, IdempotencyStore, systemClock } from '@peaket/platform';
import type { SalePolicyRule } from '@peaket/validation/sale-policy';
import { and, asc, count, desc, eq, getTableColumns, gt, gte, isNull, lt, lte, ne, or, sql } from 'drizzle-orm';
import { insertPartnerInbox, type PartnerInboxKind, type PartnerInboxSignals } from '../../../notify/index.js';
import { accessibleSeatingOf, type EventStatus, type SaleReview, type SuspensionReasonCode } from '../../domain/production.js';
import type { RequestOnce } from '../../domain/ports.js';
import type { KopisFields } from '../../domain/description.js';
import { EXTRA_OPEN_LIST_MAX, type ExtraOpenRow, type ExtraOpenSide } from '../../domain/extra-open.js';
import type { ImageKind } from '../../domain/production-image.js';
import type { PendingEvent } from '../../domain/registration.js';
import { destroyTime, listEventIds, MEMBER_CHUNK } from '../../domain/sale-eligibility.js';
import type { ApprovalLayout, EventEditable, ListWrite, MaintenanceList, PendingDrop, SaleEventRow, SaleMaintenanceStore, SaleOwnerView, SaleState, SaleStore, SaleTx, StoredList } from '../../domain/sale-ports.js';
import type { SaleReviewSeller } from '../../domain/sale-review-seller.js';
import { storedItems } from '../../domain/seller-profile.js';
import { applyApproval, type SaleApprovalInput } from '../../domain/sale-approval.js';
import type { ShowScale } from '../../domain/show-scale.js';
import { layoutVenueId } from '../../domain/seatmap-layout.js';
import { SEARCH_READ_MODEL_SYNC, type SearchReadModelSync } from '../../domain/search.js';
import { PARTNER_DATABASE } from './drizzle-catalog-repository.js';
import { pendingOf, readRowLayout, writeRowLayout } from './layout-rows.js';
import { eventChangesOf, type Revision, revisionOf, toStoredChange } from './pending-revision.js';
import { artist, event, eventContractState, eventExtraOpen, eventExtraOpenChange, eventOpenDelay, eventSaleConfig, eventScaleChange, priceTier, production, productionArtist, productionImage, promoter, promoterContract, saleEligibilityDrop, saleEligibilityList, saleEligibilityMember, saleEligibilityUpload, searchAlias, seat, section, venue, sellerProfileChange } from './schema.js';
import { sellerInfoOf } from '../../domain/promoter-contract.js';
import { decodeSaleReviewCursor, encodeSaleReviewCursor, opsReviewEventsOf, type OpsSaleReviewDetail, type OpsSaleReviewPage, type OpsSaleReviewQuery, type PartnerSaleReviewView } from '../../domain/sale-review.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** 규모 올리기·판매 승인의 오픈 간격 검사를 직렬화하는 잠금 종류(하나의 문) */
const SCALE_CHANGE_LOCK_CLASS = 7_301_172;
type Tx = DbTransaction | Database['db'];
type ProductionRow = typeof production.$inferSelect;
const nextSeq = sql<number>`nextval('sale_eligibility_copy_seq')`;

const fromStoredAdded = (e: Record<string, unknown>): PendingEvent =>
  ({
    // 이 칸이 생기기 전에 더한 회차의 변경분에는 없다
    virtualAccountAllowed: true,
    ...e,
    openAt: new Date(e.openAt as string),
    startsAt: new Date(e.startsAt as string),
    endsAt: new Date(e.endsAt as string),
    ...(typeof e.entryOpensAt === 'string' ? { entryOpensAt: new Date(e.entryOpensAt) } : {}),
    addedAt: new Date(e.addedAt as string),
  }) as PendingEvent;

export const rulesOf = (v: unknown): SalePolicyRule[] => (Array.isArray(v) ? (v as SalePolicyRule[]) : []);
const addedEventsOf = (rev: Revision): PendingEvent[] => (rev.addedEvents ?? []).map(fromStoredAdded);

const listRow = (l: typeof saleEligibilityList.$inferSelect): StoredList => ({
  id: l.id,
  key: l.key,
  name: l.name,
  memberCount: l.memberCount,
  version: l.version,
  copySeq: Number(l.copySeq),
  copiedSeq: l.copiedSeq === null ? null : Number(l.copiedSeq),
  uploadedAt: l.uploadedAt,
  lockedAt: l.lockedAt,
  destroyDueAt: l.destroyDueAt,
});

const eventRow = (e: typeof event.$inferSelect & { commissionRateBp: number | null; extraOpenAt: string | Date | null }): SaleEventRow => ({
  eventId: e.id,
  status: e.status as EventStatus,
  version: e.version,
  venueId: e.venueId,
  openAt: e.openAt,
  lobbyMinutes: e.lobbyMinutes,
  entryOpensAt: e.entryOpensAt,
  startsAt: e.startsAt,
  endsAt: e.endsAt,
  lobbyShuffle: e.lobbyShuffle,
  openBatch: e.openBatch,
  seatAssignment: e.seatAssignment as 'PICK' | 'AUTO',
  perPersonLimit: e.perPersonLimit,
  virtualAccountAllowed: e.virtualAccountAllowed,
  reentryAllowed: e.reentryAllowed,
  entryClosedAt: e.entryClosedAt,
  ...(e.scale !== null ? { scale: e.scale as 'LARGE' | 'MEDIUM' | 'SMALL' } : {}),
  ...(e.commissionRateBp !== null ? { commissionRateBp: e.commissionRateBp } : {}),
  ...(e.pgPrimary !== null ? { pgPrimary: e.pgPrimary as 'TOSS' | 'PORTONE' } : {}),
  ...(e.pgFallback !== null ? { pgFallback: e.pgFallback as 'TOSS' | 'PORTONE' } : {}),
  extraOpenAt: e.extraOpenAt === null ? null : new Date(e.extraOpenAt),
});

/**
 * 그 명단의 구성원을 기본 키(list_id, account_id) 차례로 chunk행씩 지운다(core 역할 문장 시간 상한 5초 안, 리뷰 C4). 묶음마다 기본 키 색인으로 그 묶음의 끝 계정을 찾고
 * (앞 묶음의 끝 뒤부터 chunk번째) 그 범위만 지우므로 앞서 지운 행(아직 정리되지 않은 죽은 행)을 다시 훑지 않는다.
 * promoterId를 주면 테넌트 조건도 넣는다(파트너 경로). signal이 끊기면 던진다(트랜잭션을 되돌린다)
 */
async function deleteMembers(tx: Tx, listId: string, chunk: number, promoterId?: string, signal?: AbortSignal): Promise<number> {
  const tenant = promoterId === undefined ? sql`` : sql` and promoter_id = ${promoterId}::uuid`;
  let after: string | undefined;
  let total = 0;
  for (;;) {
    if (signal?.aborted) throw new Error('정비를 멈췄다');
    const from = after === undefined ? sql`` : sql` and account_id > ${after}::uuid`;
    const edge = await tx.execute(sql`select account_id from sale_eligibility_member where list_id = ${listId}::uuid${tenant}${from} order by account_id offset ${chunk - 1} limit 1`);
    const last = (edge.rows as { account_id: string }[])[0]?.account_id;
    const upTo = last === undefined ? sql`` : sql` and account_id <= ${last}::uuid`;
    const r = await tx.execute(sql`delete from sale_eligibility_member where list_id = ${listId}::uuid${tenant}${from}${upTo}`);
    total += r.rowCount ?? 0;
    if (last === undefined) return total;
    after = last;
  }
}

/** 그 공연에 올라간 이미지의 종류. 관제가 내린 그림은 없는 것으로 친다(ADR-0582 결정 6) */
async function readImageKinds(tx: Tx, productionId: string, tenantId: string): Promise<ReadonlySet<ImageKind>> {
  const rows = await tx
    .selectDistinct({ kind: productionImage.kind })
    .from(productionImage)
    .where(and(eq(productionImage.productionId, productionId), eq(productionImage.promoterId, tenantId), isNull(productionImage.takenDownAt)));
  return new Set(rows.map((r) => r.kind as ImageKind));
}

/** 올라간 그림이 모두 내려가 보이는 것이 없는 종류 */
async function readTakenDownImageKinds(tx: Tx, productionId: string, tenantId: string): Promise<ReadonlySet<ImageKind>> {
  const rows = await tx
    .select({ kind: productionImage.kind })
    .from(productionImage)
    .where(and(eq(productionImage.productionId, productionId), eq(productionImage.promoterId, tenantId)))
    .groupBy(productionImage.kind)
    .having(sql`bool_and(${productionImage.takenDownAt} is not null)`);
  return new Set(rows.map((r) => r.kind as ImageKind));
}

/** 비었거나 빈칸뿐인 게이트 구역. s는 section, x는 seat의 별칭이다(@peaket/validation gateZoneGapsOf와 같은 뜻) */
const sectionGateBlank = sql`btrim(coalesce(s.gate_zone, '')) = ''`;
const seatGateBlank = sql`btrim(coalesce(x.gate_zone, '')) = ''`;

/**
 * 승인하면 쓰일 좌석맵에서 입장 게이트 구역이 빠진 구역(ADR-0554). 재승인 대기 판이 있으면 그 JSON을, 없으면 구역·좌석 행을 센다.
 * 5만 석을 앱으로 가져오지 않게 행은 DB에서 센다. 관제(core_ops)는 이 문장이 쓰는 칸만 읽을 수 있다(마이그레이션 0098)
 */
/** 그 파트너의 지금 계약 수수료율(만분율). 계약이 없으면 undefined다 */
async function readCommissionRateBp(tx: Tx, promoterId: string): Promise<number | undefined> {
  const rows = await tx
    .select({ commissionRateBp: promoterContract.commissionRateBp })
    .from(promoterContract)
    .where(and(eq(promoterContract.promoterId, promoterId), sql`upper_inf(${promoterContract.validDuring})`))
    .limit(1);
  return rows[0]?.commissionRateBp;
}

async function readGateZoneGaps(tx: Tx, productionId: string, tenantId: string): Promise<GateZoneGap[]> {
  const vid = layoutVenueId(productionId);
  const [v] = await tx.select({ pendingLayout: venue.pendingLayout }).from(venue).where(and(eq(venue.id, vid), eq(venue.promoterId, tenantId)));
  if (!v) return [];
  const pending = pendingOf(v);
  if (pending) return gateZoneGapsOf(pending.doc.sections);
  const r = await tx.execute(sql`
    select s.section_key as id, s.name,
           count(*) filter (where ${seatGateBlank})::int as missing,
           count(*)::int as total,
           (array_agg(x.row_label || '-' || x.number::text order by x.seat_index) filter (where ${seatGateBlank}))[1:${GATE_ZONE_SAMPLE_SEATS}::int] as seats
      from section s
      join seat x on x.venue_id = s.venue_id and x.section_key = s.section_key and not x.unavailable
     where s.venue_id = ${vid}::uuid and ${sectionGateBlank}
     group by s.section_key, s.name, s.sort_order
    having count(*) filter (where ${seatGateBlank}) > 0
     order by s.sort_order`);
  return (r.rows as { id: string; name: string; missing: number; total: number; seats: string[] }[]).map((x) => ({ sectionId: x.id, name: x.name, missingSeats: x.missing, totalSeats: x.total, seats: x.seats }));
}

async function readApprovalLayout(tx: Tx, productionId: string, tenantId: string): Promise<ApprovalLayout | undefined> {
  const [v] = await tx
    .select({ publishedVersion: venue.publishedVersion, pendingLayout: venue.pendingLayout })
    .from(venue)
    .where(and(eq(venue.id, layoutVenueId(productionId)), eq(venue.promoterId, tenantId)));
  return v && { publishedVersion: v.publishedVersion, pending: pendingOf(v) };
}

/**
 * 판매자 정보와 검토 중인 변경 요청. isLocked면 판매자 행을 잠가 관제의 결정(decideSellerChange)과 겹치지 않는다.
 * 변경 요청 넣기의 외래키 검사도 기다리게 하려고 no key update가 아니라 update로 잠근다. 동시에 넣던 요청이 끝난 뒤에 본다.
 */
async function readReviewSeller(tx: Tx, tenantId: string, { isLocked }: { isLocked: boolean }): Promise<SaleReviewSeller | undefined> {
  const query = tx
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
    .where(eq(promoter.id, tenantId));
  const [seller] = isLocked ? await query.for('update') : await query;
  if (!seller) return undefined;
  // core_partner는 이 칸들만 읽을 수 있다(0081)
  const [open] = await tx
    .select({ changes: sellerProfileChange.changes })
    .from(sellerProfileChange)
    .where(and(eq(sellerProfileChange.promoterId, tenantId), eq(sellerProfileChange.status, 'IN_REVIEW')))
    .limit(1);
  return { seller, openChange: open?.changes ?? null };
}

/**
 * 취소되지 않은 가장 늦은 추가 오픈(ADR-0707). 글자로 와서 Date로 바꾼다.
 * 바깥 회차는 표 이름까지 적는다: 한 표만 읽는 조회에서 drizzle은 표 이름을 떼어, 안쪽 표의 id로 읽힌다
 */
const LATEST_EXTRA_OPEN = sql<string | Date | null>`(select max(x.opens_at) from event_extra_open x where x.event_id = "event"."id" and x.status = 'SCHEDULED')`;

const extraOpenRow = (r: typeof eventExtraOpen.$inferSelect): ExtraOpenRow => ({
  id: r.id,
  eventId: r.eventId,
  promoterId: r.promoterId,
  opensAt: r.opensAt,
  createdBy: r.createdBy,
  createdAt: r.createdAt,
  cancelled: r.status === 'CANCELLED' ? { at: r.cancelledAt!, by: r.cancelledBy!, side: r.cancelledSide as ExtraOpenSide, reason: r.cancelReason } : null,
});

async function readExtraOpens(tx: Tx, eventId: string, tenantId: string): Promise<ExtraOpenRow[]> {
  const rows = await tx
    .select()
    .from(eventExtraOpen)
    .where(and(eq(eventExtraOpen.eventId, eventId), eq(eventExtraOpen.promoterId, tenantId)))
    .orderBy(desc(eventExtraOpen.createdAt), desc(eventExtraOpen.id))
    .limit(EXTRA_OPEN_LIST_MAX);
  return rows.map(extraOpenRow);
}

/** 승인하면 쓰일 좌석맵의 등급. 재승인 대기 판이 있으면 그 판의 것이다 */
async function readGrades(tx: Tx, productionId: string, tenantId: string): Promise<{ tierId: string; name: string }[]> {
  const vid = layoutVenueId(productionId);
  const [v] = await tx.select({ pendingLayout: venue.pendingLayout }).from(venue).where(and(eq(venue.id, vid), eq(venue.promoterId, tenantId)));
  const pending = pendingOf(v);
  if (pending) return pending.doc.priceTiers.map(({ tierId, name }) => ({ tierId, name }));
  return tx
    .select({ tierId: priceTier.tierId, name: priceTier.name })
    .from(priceTier)
    .where(and(eq(priceTier.venueId, vid), eq(priceTier.promoterId, tenantId)))
    .orderBy(asc(priceTier.displayOrder));
}

/** 잠근(또는 읽기 전용 트랜잭션의) 공연에서 판매 상태를 읽는다. 그림은 imageKinds·takenDownImageKinds로 따로 읽는다 */
async function readState(tx: Tx, p: ProductionRow, tenantId: string): Promise<SaleState> {
  const events = await tx
    .select({ ...getTableColumns(event), commissionRateBp: sql<number | null>`${eventContractState.commissionRateBp}`, extraOpenAt: LATEST_EXTRA_OPEN })
    .from(event)
    .where(and(eq(event.productionId, p.id), eq(event.promoterId, tenantId)))
    .orderBy(asc(event.startsAt), asc(event.id));
  const grades = await readGrades(tx, p.id, tenantId);
  const lists = await tx
    .select()
    .from(saleEligibilityList)
    .where(and(eq(saleEligibilityList.productionId, p.id), eq(saleEligibilityList.promoterId, tenantId)))
    .orderBy(asc(saleEligibilityList.key));
  const artistRows = await tx
    .select({ artistId: artist.id, name: artist.name, sortOrder: productionArtist.sortOrder })
    .from(productionArtist)
    .innerJoin(artist, eq(artist.id, productionArtist.artistId))
    .where(eq(productionArtist.productionId, p.id))
    .orderBy(asc(productionArtist.sortOrder), asc(artist.id));
  const rev = revisionOf(p);
  return {
    production: {
      id: p.id,
      promoterId: p.promoterId,
      title: p.title,
      saleReview: p.saleReview as SaleReview,
      saleApprovedAt: p.saleApprovedAt,
      saleSubmittedAt: p.saleSubmittedAt,
      rejectionReason: p.rejectionReason,
      runningMinutes: p.runningMinutes,
      producer: (p.kopisFields as KopisFields | null)?.producer,
      hasPlace: p.placeId !== null || p.requestedPlace !== null,
      requestedPlace: (p.requestedPlace as { name: string; address: string } | null | undefined) ?? null,
      requestedArtists: Array.isArray(p.requestedArtists) ? (p.requestedArtists as { name: string; sortOrder: number }[]) : [],
      artists: artistRows,
      rules: rulesOf(p.salePolicy),
      pendingRules: Array.isArray(rev.salePolicy) ? rev.salePolicy : undefined,
      salePolicyVersion: p.salePolicyVersion,
      suspensionLeftoverEventIds: Array.isArray(p.suspensionLeftoverEventIds) ? (p.suspensionLeftoverEventIds as unknown[]).filter((x): x is string => typeof x === 'string') : [],
    },
    events: events.map(eventRow),
    eventChanges: eventChangesOf(rev),
    addedEvents: addedEventsOf(rev),
    grades: grades.map((g) => g.tierId),
    lists: lists.map(listRow),
  };
}

/** 파트너 알림함에 새로 생긴 알림을 세는 곳(ADR-0509). 판매 승인 경로(core_ops)만 쓴다 */
export const SALE_INBOX_SIGNALS = Symbol.for('peaket.catalog.sale-inbox-signals');

const ownedEvent = (eventId: string, productionId: string, tenantId: string) => and(eq(event.id, eventId), eq(event.productionId, productionId), eq(event.promoterId, tenantId));

/** 승인된 공개본의 회차 하나를 쓴다. 있던 회차는 고치고 새 회차는 넣은 뒤, 수수료율이 정해졌으면 계약 상태에 적는다 */
async function writeApprovedEvent(tx: DbTransaction, productionId: string, tenantId: string, e: SaleState['events'][number], exists: boolean): Promise<void> {
  if (exists) {
    await tx
      .update(event)
      .set({
        openAt: e.openAt,
        // 파트너가 오픈 시각을 새로 정했으면 '처음 알린 시각'은 더 보일 것이 아니다(ADR-0706)
        openDelayedFrom: sql`case when ${event.openAt} = ${e.openAt.toISOString()}::timestamptz then ${event.openDelayedFrom} end`,
        entryOpensAt: e.entryOpensAt,
        startsAt: e.startsAt,
        endsAt: e.endsAt,
        lobbyMinutes: e.lobbyMinutes,
        lobbyShuffle: e.lobbyShuffle,
        openBatch: e.openBatch,
        seatAssignment: e.seatAssignment,
        perPersonLimit: e.perPersonLimit,
        virtualAccountAllowed: e.virtualAccountAllowed,
        version: e.version,
        ...(e.scale !== undefined ? { scale: e.scale } : {}),
        ...(e.pgPrimary !== undefined ? { pgPrimary: e.pgPrimary } : {}),
        ...(e.pgFallback !== undefined ? { pgFallback: e.pgFallback } : {}),
      })
      .where(ownedEvent(e.eventId, productionId, tenantId));
  } else {
    await tx.insert(event).values({
      id: e.eventId,
      productionId,
      promoterId: tenantId,
      venueId: e.venueId ?? null,
      openAt: e.openAt,
      entryOpensAt: e.entryOpensAt ?? null,
      startsAt: e.startsAt,
      endsAt: e.endsAt,
      status: 'SCHEDULED',
      lobbyMinutes: e.lobbyMinutes,
      lobbyShuffle: e.lobbyShuffle,
      openBatch: e.openBatch,
      seatAssignment: e.seatAssignment,
      perPersonLimit: e.perPersonLimit,
      reentryAllowed: e.reentryAllowed ?? false,
      virtualAccountAllowed: e.virtualAccountAllowed,
      version: e.version,
      ...(e.scale !== undefined ? { scale: e.scale } : {}),
      ...(e.pgPrimary !== undefined ? { pgPrimary: e.pgPrimary } : {}),
      ...(e.pgFallback !== undefined ? { pgFallback: e.pgFallback } : {}),
    });
  }
  if (e.commissionRateBp !== undefined) {
    await tx.update(eventContractState).set({ commissionRateBp: e.commissionRateBp }).where(and(eq(eventContractState.id, e.eventId), eq(eventContractState.productionId, productionId), eq(eventContractState.promoterId, tenantId)));
  }
}

@Injectable()
export class DrizzleSaleStore implements SaleStore {
  readonly #idempotency: IdempotencyStore;
  readonly #clock: Clock;

  /** search: 판매 승인 트랜잭션에서 검색 읽기 모델을 같이 고친다(ADR-0271 결정 2). 없으면(파트너 경로) 부르지 않는다 */
  constructor(
    @Inject(PARTNER_DATABASE) private readonly db: Database,
    @Optional() @Inject(SEARCH_READ_MODEL_SYNC) private readonly search?: SearchReadModelSync,
    @Optional() @Inject(SALE_INBOX_SIGNALS) private readonly inboxSignals?: PartnerInboxSignals,
    @Optional() @Inject(CLOCK) clock?: Clock,
  ) {
    this.#clock = clock ?? systemClock;
    this.#idempotency = new IdempotencyStore({ clock: this.#clock });
  }

  async wasSent(once: RequestOnce, tenantId: string): Promise<boolean> {
    return (await this.db.transaction((tx) => this.#idempotency.find(tx, once), { tenantId, accessMode: 'read only' })) !== undefined;
  }

  async reviewSeller(tenantId: string): Promise<SaleReviewSeller | undefined> {
    return this.db.transaction((tx) => readReviewSeller(tx, tenantId, { isLocked: false }), { tenantId, accessMode: 'read only' });
  }

  async promoterOf(productionId: string): Promise<string | undefined> {
    if (!UUID.test(productionId)) return undefined;
    const [p] = await this.db.db.select({ promoterId: production.promoterId }).from(production).where(eq(production.id, productionId));
    return p?.promoterId;
  }

  async owner(productionId: string, tenantId: string): Promise<SaleOwnerView | undefined> {
    if (!UUID.test(productionId)) return undefined;
    return this.db.transaction(async (tx) => {
      const [p] = await tx.select({ approvedAt: production.saleApprovedAt, review: production.saleReview }).from(production).where(and(eq(production.id, productionId), eq(production.promoterId, tenantId)));
      return p ? { approvedBefore: p.approvedAt !== null, suspended: p.review === 'SUSPENDED' } : undefined;
    }, { tenantId });
  }

  async eventOwner(eventId: string): Promise<{ productionId: string; tenantId: string } | undefined> {
    if (!UUID.test(eventId)) return undefined;
    const [r] = await this.db.db
      .select({ productionId: event.productionId, tenantId: production.promoterId })
      .from(event)
      .innerJoin(production, eq(event.productionId, production.id))
      .where(eq(event.id, eventId))
      .limit(1);
    return r;
  }

  async read(productionId: string, tenantId: string): Promise<SaleState | undefined> {
    if (!UUID.test(productionId)) return undefined;
    return this.db.transaction(
      async (tx) => {
        const [p] = await tx.select().from(production).where(and(eq(production.id, productionId), eq(production.promoterId, tenantId)));
        return p ? readState(tx, p, tenantId) : undefined;
      },
      { tenantId, isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }

  async imageKinds(productionId: string, tenantId: string): Promise<ReadonlySet<ImageKind>> {
    if (!UUID.test(productionId)) return new Set();
    return this.db.transaction((tx) => readImageKinds(tx, productionId, tenantId), { tenantId, accessMode: 'read only' });
  }

  async approvalLayout(productionId: string, tenantId: string): Promise<ApprovalLayout | undefined> {
    if (!UUID.test(productionId)) return undefined;
    return this.db.transaction((tx) => readApprovalLayout(tx, productionId, tenantId), { tenantId, accessMode: 'read only' });
  }

  async gateZoneGaps(productionId: string, tenantId: string): Promise<GateZoneGap[]> {
    if (!UUID.test(productionId)) return [];
    return this.db.transaction((tx) => readGateZoneGaps(tx, productionId, tenantId), { tenantId, accessMode: 'read only' });
  }

  async eventProduction(eventId: string, tenantId: string): Promise<string | undefined> {
    if (!UUID.test(eventId)) return undefined;
    return this.db.transaction(async (tx) => (await tx.select({ p: event.productionId }).from(event).where(and(eq(event.id, eventId), eq(event.promoterId, tenantId))))[0]?.p, { tenantId });
  }

  async extraOpensOf(eventId: string, tenantId: string): Promise<ExtraOpenRow[]> {
    return this.db.transaction((tx) => readExtraOpens(tx, eventId, tenantId), { tenantId });
  }

  async productionOfRound(eventId: string, tenantId: string): Promise<string | undefined> {
    const registered = await this.eventProduction(eventId, tenantId);
    if (registered !== undefined || !UUID.test(eventId)) return registered;
    return this.db.transaction(async (tx) => {
      const added = JSON.stringify([{ eventId }]);
      const [p] = await tx.select({ id: production.id }).from(production).where(and(eq(production.promoterId, tenantId), sql`${production.pendingRevision} -> 'addedEvents' @> ${added}::jsonb`));
      return p?.id;
    }, { tenantId, accessMode: 'read only' });
  }

  async withLockedProduction<T>(productionId: string, tenantId: string, fn: (tx: SaleTx) => Promise<T>): Promise<T | 'not-found'> {
    if (!UUID.test(productionId)) return 'not-found';
    const noticed: PartnerInboxKind[] = [];
    const out = await this.db.transaction(async (tx) => {
      const [p] = await tx.select().from(production).where(and(eq(production.id, productionId), eq(production.promoterId, tenantId))).for('no key update');
      if (!p) return 'not-found' as const;
      return fn(this.#tx(tx, p, tenantId, noticed));
    }, { tenantId });
    // 커밋된 뒤에만 센다. 되돌려진 알림은 세지 않는다
    for (const kind of noticed) this.inboxSignals?.created(kind);
    return out;
  }

  async withScaleChangeLock<T>(tenantId: string, fn: () => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(${SCALE_CHANGE_LOCK_CLASS})`);
      return fn();
    }, { tenantId });
  }

  /**
   * 사본으로 넘긴 판을 적는다. 앞으로만 간다: 지금 사본 판 이하이고 이미 적힌 값보다 클 때만 쓴다.
   * 늦게 도착한 옛 작업이 더 새 판을 덮지 않게 하는 조건이다.
   */
  async markCopied(listId: string, tenantId: string, copySeq: number): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx
        .update(saleEligibilityList)
        .set({ copiedSeq: copySeq })
        .where(and(eq(saleEligibilityList.id, listId), eq(saleEligibilityList.promoterId, tenantId), gte(saleEligibilityList.copySeq, copySeq), or(isNull(saleEligibilityList.copiedSeq), lt(saleEligibilityList.copiedSeq, copySeq))));
    }, { tenantId });
  }

  async takeUploadSlot(productionId: string, tenantId: string, now: Date, limit: number, windowMs: number): Promise<{ ok: true } | { ok: false; retryAfterMs: number } | 'not-found'> {
    if (!UUID.test(productionId)) return 'not-found';
    return this.db.transaction(async (tx) => {
      // 같은 공연의 올리기를 공연 행 잠금으로 줄 세워 센다(동시에 온 둘이 함께 한도를 넘지 않게)
      const [p] = await tx.select({ id: production.id }).from(production).where(and(eq(production.id, productionId), eq(production.promoterId, tenantId))).for('no key update');
      if (!p) return 'not-found' as const;
      const since = new Date(now.getTime() - windowMs);
      const recent = await tx
        .select({ at: saleEligibilityUpload.at })
        .from(saleEligibilityUpload)
        .where(and(eq(saleEligibilityUpload.productionId, productionId), eq(saleEligibilityUpload.promoterId, tenantId), gt(saleEligibilityUpload.at, since)))
        .orderBy(asc(saleEligibilityUpload.at))
        .limit(limit);
      if (recent.length >= limit) return { ok: false as const, retryAfterMs: recent[0]!.at.getTime() + windowMs - now.getTime() };
      await tx.insert(saleEligibilityUpload).values({ id: randomUUID(), productionId, promoterId: tenantId, at: now });
      return { ok: true as const };
    }, { tenantId });
  }

  /** 사본 지우기가 끝난 지운 기록을 지운다(같은 공연·명단 키·판 하나만) */
  async dropDone(productionId: string, tenantId: string, listKey: string, copySeq: number): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx
        .delete(saleEligibilityDrop)
        .where(and(eq(saleEligibilityDrop.productionId, productionId), eq(saleEligibilityDrop.promoterId, tenantId), eq(saleEligibilityDrop.listKey, listKey), eq(saleEligibilityDrop.copySeq, copySeq)));
    }, { tenantId });
  }

  /** 파트너 판매 승인 현황(얇은 읽기, BAT-616). 행 보안에 더해 테넌트 조건을 넣는다 */
  async partnerReview(productionId: string, tenantId: string): Promise<PartnerSaleReviewView | undefined> {
    if (!UUID.test(productionId)) return undefined;
    return this.db.transaction(
      async (tx) => {
        const r = await tx.execute(sql`
          select p.title, p.sale_review, p.sale_approved_at, p.sale_submitted_at, p.rejection_reason,
                 pr.legal_name, pr.representative, pr.address, pr.phone, pr.email, pr.business_reg_no, pr.mail_order_report_no, pr.exemption_basis
            from production p
            join promoter pr on pr.id = p.promoter_id
           where p.id = ${productionId}::uuid and p.promoter_id = ${tenantId}::uuid`);
        const p = r.rows[0] as
          | {
              title: string;
              sale_review: SaleReview;
              sale_approved_at: Date | string | null;
              sale_submitted_at: Date | string | null;
              rejection_reason: string | null;
              legal_name: string;
              representative: string | null;
              address: string | null;
              phone: string | null;
              email: string | null;
              business_reg_no: string | null;
              mail_order_report_no: string | null;
              exemption_basis: string | null;
            }
          | undefined;
        if (!p) return undefined;
        const ev = await tx.execute(sql`
          select id, open_at, starts_at, scale
            from event
           where production_id = ${productionId}::uuid and promoter_id = ${tenantId}::uuid and status <> 'CANCELLED'
           order by starts_at asc, id asc`);
        const seller = sellerInfoOf({
          legalName: p.legal_name,
          representative: p.representative,
          address: p.address,
          phone: p.phone,
          email: p.email,
          businessRegNo: p.business_reg_no,
          mailOrderReportNo: p.mail_order_report_no,
          exemptionBasis: p.exemption_basis,
        });
        return {
          title: p.title,
          saleReview: p.sale_review,
          rejectionReason: p.rejection_reason,
          hasApprovalHistory: p.sale_approved_at !== null,
          submittedAt: p.sale_submitted_at === null ? null : new Date(p.sale_submitted_at),
          seller,
          events: (ev.rows as { id: string; open_at: Date | string; starts_at: Date | string; scale: 'LARGE' | 'MEDIUM' | 'SMALL' | null }[]).map((e) => ({
            eventId: e.id,
            openAt: new Date(e.open_at),
            startsAt: new Date(e.starts_at),
            ...(e.scale !== null ? { scale: e.scale } : {}),
          })),
          commissionRateBp: (await readCommissionRateBp(tx, tenantId)) ?? null,
          gateZoneGaps: await readGateZoneGaps(tx, productionId, tenantId),
        };
      },
      { tenantId, isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }

  /** 관제 판매 승인 목록(모든 테넌트, core_ops). 제출·승인·등록 시각 오래된 순이고 커서는 그 시각과 공연 ID다 */
  async opsReviews(q: OpsSaleReviewQuery): Promise<OpsSaleReviewPage> {
    const statuses = q.statuses.length > 0 ? q.statuses : (['SUBMITTED'] as const);
    const inList = sql.join(
      statuses.map((s) => sql`${s}`),
      sql`, `,
    );
    const cursor = q.cursor ? decodeSaleReviewCursor(q.cursor) : undefined;
    const ofPromoter = q.promoterId !== undefined ? sql`and p.promoter_id = ${q.promoterId}::uuid` : sql``;
    const after = cursor ? sql`and (coalesce(p.sale_submitted_at, p.sale_approved_at, p.created_at), p.id) > (${cursor.at.toISOString()}::timestamptz, ${cursor.productionId}::uuid)` : sql``;
    const r = await this.db.db.execute(sql`
      select p.id, p.title, p.promoter_id, pr.legal_name as promoter_name, p.sale_review, p.sale_approved_at, p.sale_submitted_at,
             coalesce(p.sale_submitted_at, p.sale_approved_at, p.created_at) as sort_at,
             (select min(e.open_at) from event e where e.production_id = p.id and e.status <> 'CANCELLED') as first_open_at,
             (select count(*)::int from event e where e.production_id = p.id and e.status <> 'CANCELLED') as event_count,
             jsonb_array_length(coalesce(p.pending_revision -> 'addedEvents', '[]'::jsonb)) as added_event_count,
             (select coalesce(array_agg(e.id::text order by e.id), '{}'::text[]) from event e where e.production_id = p.id and e.status <> 'CANCELLED') as event_ids,
             exists (select 1 from event e
                       join section s on s.venue_id = e.venue_id and ${sectionGateBlank}
                       join seat x on x.venue_id = s.venue_id and x.section_key = s.section_key and not x.unavailable and ${seatGateBlank}
                      where e.production_id = p.id and e.status <> 'CANCELLED') as gate_zone_missing
        from production p
        join promoter pr on pr.id = p.promoter_id
       where p.sale_review in (${inList}) ${ofPromoter} ${after}
       order by sort_at asc, p.id asc
       limit ${q.limit + 1}`);
    const rows = r.rows as {
      id: string;
      title: string;
      promoter_id: string;
      promoter_name: string;
      sale_review: Exclude<SaleReview, 'DRAFT'>;
      sale_approved_at: Date | string | null;
      sale_submitted_at: Date | string | null;
      sort_at: Date | string;
      first_open_at: Date | string | null;
      event_count: number;
      added_event_count: number;
      event_ids: string[] | null;
      gate_zone_missing: boolean;
    }[];
    const page = rows.slice(0, q.limit);
    const items = page.map((x) => ({
      productionId: x.id,
      title: x.title,
      promoterId: x.promoter_id,
      promoterName: x.promoter_name,
      status: x.sale_review,
      reapproval: x.sale_approved_at !== null,
      submittedAt: x.sale_submitted_at === null ? null : new Date(x.sale_submitted_at),
      firstOpenAt: x.first_open_at === null ? null : new Date(x.first_open_at),
      eventCount: x.event_count,
      addedEventCount: x.added_event_count,
      suspensionApprovalPending: false,
      eventIds: x.event_ids ?? [],
      gateZoneMissing: x.gate_zone_missing,
    }));
    const last = items[items.length - 1];
    return { items, nextCursor: rows.length > q.limit && last ? encodeSaleReviewCursor(new Date(page[page.length - 1]!.sort_at), last.productionId) : null };
  }

  /** 관제 판매 승인 상세(모든 테넌트, core_ops). 판매 정책은 재승인 대기 변경분이 있으면 그 규칙을 준다 */
  async opsReviewDetail(productionId: string): Promise<OpsSaleReviewDetail | undefined> {
    if (!UUID.test(productionId)) return undefined;
    const r = await this.db.db.execute(sql`
      select p.id, p.title, p.promoter_id, pr.legal_name as promoter_name, p.sale_review, p.sale_approved_at, p.sale_submitted_at, p.rejection_reason,
             p.sale_policy, p.pending_revision, p.place_id, p.requested_place, p.requested_artists, p.accessible_seating_check, p.youth_harmless_declared_at, p.version,
             p.suspended_at, p.suspension_reason_code, p.suspension_reason, pl.name as place_name,
             pr.legal_name, pr.representative, pr.address, pr.phone, pr.email, pr.business_reg_no, pr.mail_order_report_no, pr.exemption_basis, pr.verified_at,
             (select c.changes from seller_profile_change c where c.promoter_id = p.promoter_id and c.status = 'IN_REVIEW') as seller_changes
        from production p
        join promoter pr on pr.id = p.promoter_id
        left join place pl on pl.id = p.place_id
       where p.id = ${productionId}::uuid and p.sale_review <> 'DRAFT'`);
    const p = r.rows[0] as
      | {
          id: string;
          title: string;
          promoter_id: string;
          promoter_name: string;
          sale_review: Exclude<SaleReview, 'DRAFT'>;
          sale_approved_at: Date | string | null;
          sale_submitted_at: Date | string | null;
          rejection_reason: string | null;
          sale_policy: unknown;
          pending_revision: unknown;
          place_id: string | null;
          requested_place: { name?: string; address?: string } | null;
          requested_artists: { name?: string; sortOrder?: number }[] | null;
          accessible_seating_check: unknown;
          youth_harmless_declared_at: Date | string | null;
          version: number;
          suspended_at: Date | string | null;
          suspension_reason_code: SuspensionReasonCode | null;
          suspension_reason: string | null;
          place_name: string | null;
          legal_name: string;
          representative: string | null;
          address: string | null;
          phone: string | null;
          email: string | null;
          business_reg_no: string | null;
          mail_order_report_no: string | null;
          exemption_basis: string | null;
          verified_at: Date | string | null;
          seller_changes: unknown;
        }
      | undefined;
    if (!p) return undefined;
    const ev = await this.db.db.execute(sql`
      select id, open_at, starts_at, status, scale, pg_primary, pg_fallback, ${LATEST_EXTRA_OPEN} as extra_open_at
        from event
       where production_id = ${productionId}::uuid
       order by starts_at asc, id asc`);
    const linked = await this.db.db
      .select({ artistId: artist.id, name: artist.name, sortOrder: productionArtist.sortOrder })
      .from(productionArtist)
      .innerJoin(artist, eq(artist.id, productionArtist.artistId))
      .where(eq(productionArtist.productionId, productionId))
      .orderBy(asc(productionArtist.sortOrder), asc(artist.id));
    const requested = (p.requested_artists ?? [])
      .filter((a): a is { name: string; sortOrder?: number } => typeof a.name === 'string')
      .map((a) => ({ artistId: null, name: a.name, sortOrder: typeof a.sortOrder === 'number' ? a.sortOrder : 0 }))
      .sort((a, b) => a.sortOrder - b.sortOrder || (a.name < b.name ? -1 : 1))
      .map(({ artistId, name }) => ({ artistId, name }));
    const pending = revisionOf({ pendingRevision: p.pending_revision });
    const lists = await this.db.db
      .select({ key: saleEligibilityList.key, name: saleEligibilityList.name })
      .from(saleEligibilityList)
      .where(and(eq(saleEligibilityList.productionId, productionId), eq(saleEligibilityList.promoterId, p.promoter_id)))
      .orderBy(asc(saleEligibilityList.key));
    const aliases = await this.db.db
      .select({ alias: searchAlias.alias })
      .from(searchAlias)
      .where(and(eq(searchAlias.targetKind, 'PRODUCTION'), eq(searchAlias.targetId, productionId), isNull(searchAlias.removedAt)))
      .orderBy(asc(searchAlias.alias));
    return {
      productionId: p.id,
      title: p.title,
      promoterId: p.promoter_id,
      promoterName: p.promoter_name,
      status: p.sale_review,
      reapproval: p.sale_approved_at !== null,
      submittedAt: p.sale_submitted_at === null ? null : new Date(p.sale_submitted_at),
      rejectionReason: p.rejection_reason,
      seller: sellerInfoOf({
        legalName: p.legal_name,
        representative: p.representative,
        address: p.address,
        phone: p.phone,
        email: p.email,
        businessRegNo: p.business_reg_no,
        mailOrderReportNo: p.mail_order_report_no,
        exemptionBasis: p.exemption_basis,
      }),
      sellerChangeFields: storedItems(p.seller_changes).map((item) => item.field),
      verifiedAt: p.verified_at === null ? null : new Date(p.verified_at),
      salePolicy: Array.isArray(pending.salePolicy) ? pending.salePolicy : rulesOf(p.sale_policy),
      salePolicyNames: { grades: await readGrades(this.db.db, productionId, p.promoter_id), lists },
      placeId: p.place_id,
      placeName: p.place_name ?? (typeof p.requested_place?.name === 'string' ? p.requested_place.name : null),
      requestedPlace: p.place_id === null && p.requested_place !== null,
      requestedPlaceAddress: p.place_id === null ? (p.requested_place?.address ?? null) : null,
      artists: [...linked.map((a) => ({ artistId: a.artistId, name: a.name })), ...requested],
      accessibleSeatingCheck: accessibleSeatingOf(p.accessible_seating_check)?.confirmed ?? null,
      accessibleSeating: accessibleSeatingOf(p.accessible_seating_check),
      gateZoneGaps: await readGateZoneGaps(this.db.db, productionId, p.promoter_id),
      youthHarmlessDeclaredAt: p.youth_harmless_declared_at === null ? null : new Date(p.youth_harmless_declared_at),
      events: opsReviewEventsOf(
        (ev.rows as { id: string; open_at: Date | string; starts_at: Date | string; status: EventStatus; scale: 'LARGE' | 'MEDIUM' | 'SMALL' | null; pg_primary: 'TOSS' | 'PORTONE' | null; pg_fallback: 'TOSS' | 'PORTONE' | null; extra_open_at: Date | string | null }[]).map((e) => ({
          eventId: e.id,
          openAt: new Date(e.open_at),
          startsAt: new Date(e.starts_at),
          status: e.status,
          ...(e.scale !== null ? { scale: e.scale } : {}),
          pgPrimary: e.pg_primary,
          pgFallback: e.pg_fallback,
          ...(e.extra_open_at !== null ? { extraOpenAt: new Date(e.extra_open_at) } : {}),
        })),
        eventChangesOf(pending),
        addedEventsOf(pending),
      ),
      suspensionApprovalPending: false,
      suspension:
        p.suspended_at !== null && p.suspension_reason_code !== null && p.suspension_reason !== null
          ? { reasonCode: p.suspension_reason_code, reason: p.suspension_reason, suspendedAt: new Date(p.suspended_at) }
          : null,
      aliases: aliases.map((a) => a.alias),
      version: p.version,
    };
  }

  /** noticed: 이 트랜잭션에서 새로 넣은 파트너 알림의 종류를 모은다 */
  #tx(tx: DbTransaction, p: ProductionRow, tenantId: string, noticed: PartnerInboxKind[]): SaleTx {
    const mineProduction = and(eq(production.id, p.id), eq(production.promoterId, tenantId));
    const mineEvent = (eventId: string) => ownedEvent(eventId, p.id, tenantId);
    const mineList = (id: string) => and(eq(saleEligibilityList.id, id), eq(saleEligibilityList.promoterId, tenantId));
    // 대기열 사본의 판은 회차 판과 판매 정책 판 가운데 큰 값이다(event-sale-config.ts). 둘보다 크게 올려야 대기열이 새 값을 받는다
    const raiseCopyVersion = async (eventId: string): Promise<void> => {
      const policyVersion = sql`(select p.sale_policy_version from production p where p.id = ${event.productionId})`;
      await tx.update(event).set({ version: sql`greatest(${event.version}, ${policyVersion}) + 1` }).where(mineEvent(eventId));
    };
    const revision = async () => revisionOf((await tx.select({ pendingRevision: production.pendingRevision }).from(production).where(mineProduction))[0] ?? { pendingRevision: null });
    return {
      state: () => readState(tx, p, tenantId),
      once: (once, steps) => this.#idempotency.run(tx, once, steps),
      imageKinds: () => readImageKinds(tx, p.id, tenantId),
      takenDownImageKinds: () => readTakenDownImageKinds(tx, p.id, tenantId),
      gateZoneGaps: () => readGateZoneGaps(tx, p.id, tenantId),
      approvalLayout: () => readApprovalLayout(tx, p.id, tenantId),
      approvedLayout: async () => (await readRowLayout(tx, layoutVenueId(p.id), tenantId))?.doc,
      publishPendingLayout: (doc, version) => writeRowLayout(tx, layoutVenueId(p.id), tenantId, doc, version, true),
      // 다른 파트너의 회차는 행 보안으로 볼 수 없어 오픈 시각 한 칸만 주는 함수로 읽는다(ADR-0241 결정 5)
      otherOpenTimes: async (from, to, exclude) => {
        const r = await tx.execute(sql`select open_at from public_open_times(${from.toISOString()}::timestamptz, ${to.toISOString()}::timestamptz, ${exclude}::uuid)`);
        return (r.rows as Array<{ open_at: Date | string }>).map((x) => new Date(x.open_at));
      },
      saveRules: async (rules, version, where, saleReview) => {
        if (where === 'rows') {
          await tx.update(production).set({ salePolicy: rules, salePolicyVersion: version }).where(mineProduction);
          return;
        }
        const rev = await revision();
        await tx.update(production).set({ pendingRevision: { ...rev, salePolicy: rules }, salePolicyVersion: version, saleReview }).where(mineProduction);
      },
      updateEvent: async (eventId, patch, version) => {
        await tx
          .update(event)
          .set({ ...patch, version })
          .where(mineEvent(eventId));
      },
      setReentryAllowed: async (eventId, reentryAllowed, version) => {
        await tx
          .update(event)
          .set({ reentryAllowed, version })
          .where(mineEvent(eventId));
      },
      savePendingEventChange: async (eventId, changes, version, saleReview) => {
        await tx
          .update(event)
          .set({ version })
          .where(mineEvent(eventId));
        const rev = await revision();
        const all = rev.eventChanges ?? {};
        await tx
          .update(production)
          .set({ pendingRevision: { ...rev, eventChanges: { ...all, [eventId]: { ...all[eventId], ...toStoredChange(changes) } } }, saleReview })
          .where(mineProduction);
      },
      setListTimes: async (listId, lockedAt, destroyDueAt) => {
        await tx.update(saleEligibilityList).set({ lockedAt, destroyDueAt }).where(mineList(listId));
      },
      touchCopies: async () => {
        await tx.update(saleEligibilityList).set({ copySeq: nextSeq }).where(and(eq(saleEligibilityList.productionId, p.id), eq(saleEligibilityList.promoterId, tenantId)));
      },
      putList: async (row: ListWrite, accountIds) => {
        const values = {
          name: row.name,
          memberCount: row.memberCount,
          fileSha256: Buffer.from(row.fileSha256),
          version: row.version,
          uploadedAt: row.uploadedAt,
          uploadedBy: row.uploadedBy,
          lockedAt: row.lockedAt,
          destroyDueAt: row.destroyDueAt,
          copySeq: nextSeq,
        };
        let [saved] = await tx.update(saleEligibilityList).set(values).where(mineList(row.id)).returning({ seq: saleEligibilityList.copySeq });
        if (!saved) [saved] = await tx.insert(saleEligibilityList).values({ id: row.id, productionId: p.id, promoterId: tenantId, key: row.key, ...values }).returning({ seq: saleEligibilityList.copySeq });
        await deleteMembers(tx, row.id, MEMBER_CHUNK, tenantId);
        // 5,000행 [가정]씩 넣는다. 계정 ID 묶음을 배열 매개변수 하나로 넘긴다(행마다 매개변수 셋을 만드는 빌더는 50만 행에서 이벤트 루프를 수십 초 막았다)
        for (let i = 0; i < accountIds.length; i += MEMBER_CHUNK) {
          const ids = `{${accountIds.slice(i, i + MEMBER_CHUNK).join(',')}}`;
          await tx.execute(sql`insert into sale_eligibility_member (list_id, promoter_id, account_id) select ${row.id}::uuid, ${tenantId}::uuid, unnest(${ids}::uuid[])`);
        }
        return Number(saved!.seq);
      },
      deleteList: async (listId, listKey, now) => {
        await deleteMembers(tx, listId, MEMBER_CHUNK, tenantId);
        await tx.delete(saleEligibilityList).where(mineList(listId));
        const [d] = await tx.insert(saleEligibilityDrop).values({ productionId: p.id, promoterId: tenantId, listKey, copySeq: nextSeq, createdAt: now }).returning({ seq: saleEligibilityDrop.copySeq });
        return Number(d!.seq);
      },
      approve: async (input: SaleApprovalInput) => {
        const before = await readState(tx, p, tenantId);
        const after = applyApproval(before, input);
        const existing = new Set(before.events.map((e) => e.eventId));
        // applyApproval이 만든 공개본을 그대로 쓴다(변경분을 저장소에서 다시 적용하지 않는다). 그래야 pending 규칙·회차 고침·규모가 한 곳에서만 정해진다
        for (const e of after.events) await writeApprovedEvent(tx, p.id, tenantId, e, existing.has(e.eventId));
        if (input.artistLinks !== undefined && input.artistLinks.length > 0) {
          await tx.insert(productionArtist).values(input.artistLinks.map((a) => ({ productionId: p.id, artistId: a.artistId, sortOrder: a.sortOrder }))).onConflictDoNothing();
        }
        await tx
          .update(production)
          .set({
            saleReview: 'APPROVED',
            saleApprovedAt: input.now,
            saleSubmittedAt: null,
            rejectionReason: null,
            salePolicy: after.production.rules,
            pendingRevision: null,
            placeId: input.placeId ?? p.placeId,
            requestedPlace: null,
            requestedArtists: null,
            // 운영자 확인은 jsonb에 합친다. 파트너 확인·서버가 다시 센 수는 덮지 않는다(0051 객체 CHECK, ADR-0401 결정 1)
            ...(input.accessibleSeatingCheck !== undefined
              ? { accessibleSeatingCheck: sql`${production.accessibleSeatingCheck} || jsonb_build_object('opsChecked', ${input.accessibleSeatingCheck}::boolean)` }
              : {}),
          })
          .where(mineProduction);
        // 같은 트랜잭션에서 검색 읽기 모델에 넣는다(첫 승인·재승인 반영, ADR-0271 결정 2)
        await this.search?.sync(tx, [p.id], input.now);
        return after;
      },
      reject: async (reason, _now) => {
        await tx.update(production).set({ saleReview: 'REJECTED', rejectionReason: reason }).where(mineProduction);
      },
      notifyPartner: async (entry) => {
        if (await insertPartnerInbox(tx, entry)) noticed.push(entry.kind);
      },
      reviewSeller: () => readReviewSeller(tx, tenantId, { isLocked: true }),
      requestReview: async ({ fill, sellerChange, accessible, now }) => {
        // 확인한 세 값은 여기서 바뀌지 않는다. 비어 있던 칸만 채우고 다른 값은 관제 검토로 보낸다(ADR-0665 결정 4)
        if (Object.keys(fill).length > 0) await tx.update(promoter).set(fill).where(eq(promoter.id, tenantId));
        if (sellerChange) await tx.insert(sellerProfileChange).values({ id: sellerChange.requestId, promoterId: tenantId, changes: sellerChange.stored, status: 'IN_REVIEW', requestedAt: now });
        await tx.update(production).set({ saleReview: 'SUBMITTED', saleSubmittedAt: now, rejectionReason: null, accessibleSeatingCheck: accessible }).where(mineProduction);
      },
      hasLinkedProducts: async (eventIds) => {
        if (eventIds.length === 0) return false;
        // 상품은 shop 모듈의 표다. 공연 행 잠금 안에서 함께 봐야 해서 같은 DB의 표를 바로 읽는다
        const r = await tx.execute(sql`select 1 from product where promoter_id = ${tenantId}::uuid and linked_event_id in (${sql.join(eventIds.map((id) => sql`${id}::uuid`), sql`, `)}) limit 1`);
        return r.rows.length > 0;
      },
      hasListDrops: async () => (await tx.select({ key: saleEligibilityDrop.listKey }).from(saleEligibilityDrop).where(and(eq(saleEligibilityDrop.productionId, p.id), eq(saleEligibilityDrop.promoterId, tenantId))).limit(1)).length > 0,
      deleteProduction: async () => {
        const vid = layoutVenueId(p.id);
        const images = await tx.delete(productionImage).where(and(eq(productionImage.productionId, p.id), eq(productionImage.promoterId, tenantId))).returning({ id: productionImage.id });
        await tx.delete(saleEligibilityUpload).where(and(eq(saleEligibilityUpload.productionId, p.id), eq(saleEligibilityUpload.promoterId, tenantId)));
        await tx.update(searchAlias).set({ removedAt: new Date(this.#clock.now()) }).where(and(eq(searchAlias.targetKind, 'PRODUCTION'), eq(searchAlias.targetId, p.id), isNull(searchAlias.removedAt)));
        // 회차가 배치본을, 배치본이 좌석·구역·가격 등급을 가리킨다. 가리키는 쪽부터 지운다
        await tx.delete(event).where(and(eq(event.productionId, p.id), eq(event.promoterId, tenantId)));
        await tx.delete(seat).where(and(eq(seat.venueId, vid), eq(seat.promoterId, tenantId)));
        await tx.delete(section).where(and(eq(section.venueId, vid), eq(section.promoterId, tenantId)));
        await tx.delete(priceTier).where(and(eq(priceTier.venueId, vid), eq(priceTier.promoterId, tenantId)));
        await tx.delete(venue).where(and(eq(venue.id, vid), eq(venue.promoterId, tenantId)));
        await tx.delete(production).where(mineProduction);
        return images.map((i) => i.id);
      },
      deleteEvent: async (eventId) => {
        await tx.delete(event).where(mineEvent(eventId));
      },
      dropAddedEvent: async (eventId) => {
        const { addedEvents = [], ...others } = await revision();
        const left = addedEvents.filter((e) => e.eventId !== eventId);
        // 빈 목록을 남기면 기다리는 고침이 있는 것으로 보인다
        await tx.update(production).set({ pendingRevision: left.length > 0 ? { ...others, addedEvents: left } : others }).where(mineProduction);
      },
      releaseSuspensionLeftovers: async (eventIds) => {
        if (eventIds.length === 0) return;
        // 남은 목록에서 뺀다. 비면 null로 둔다(0071, ADR-0401 결정 2). 공연 행 잠금 안이라 재개·중지와 겹치지 않는다
        const drop = sql`array[${sql.join(eventIds.map((id) => sql`${id}`), sql`, `)}]::text[]`;
        await tx
          .update(production)
          .set({ suspensionLeftoverEventIds: sql`nullif(coalesce(${production.suspensionLeftoverEventIds}, '[]'::jsonb) - ${drop}, '[]'::jsonb)` })
          .where(mineProduction);
      },
      cancelReview: async () => {
        await tx.update(production).set({ pendingRevision: null, saleReview: 'APPROVED', saleSubmittedAt: null, rejectionReason: null }).where(mineProduction);
        await tx.update(venue).set({ pendingLayout: null }).where(and(eq(venue.id, layoutVenueId(p.id)), eq(venue.promoterId, tenantId)));
      },
      recordScaleChange: async (row) => void (await tx.insert(eventScaleChange).values(row)),
      delayOpen: async (row) => {
        const copyRev = sql`coalesce((select c.rev from ${eventSaleConfig} c where c.event_id = ${event.id}), 0)`;
        const [moved] = await tx
          .update(event)
          .set({ openAt: row.toOpenAt, openDelayedFrom: sql`coalesce(${event.openDelayedFrom}, ${event.openAt})`, version: sql`greatest(${event.version}, ${copyRev}) + 1` })
          .where(mineEvent(row.eventId))
          .returning({ version: event.version });
        const copy = JSON.stringify({ rev: moved!.version, opensAtMs: row.toOpenAt.getTime() });
        await tx.update(eventSaleConfig).set({ rev: moved!.version, payload: sql`${eventSaleConfig.payload} || ${copy}::jsonb`, updatedAt: row.changedAt }).where(eq(eventSaleConfig.eventId, row.eventId));
        await tx.insert(eventOpenDelay).values(row);
        await this.search?.sync(tx, [p.id], row.changedAt);
      },
      extraOpens: (eventId) => readExtraOpens(tx, eventId, tenantId),
      scheduleExtraOpen: async (row, change) => {
        await tx.insert(eventExtraOpen).values({ id: row.id, eventId: row.eventId, promoterId: row.promoterId, opensAt: row.opensAt, createdBy: row.createdBy, createdAt: row.createdAt });
        await tx.insert(eventExtraOpenChange).values(change);
        await raiseCopyVersion(row.eventId);
      },
      cancelExtraOpen: async (row, change) => {
        const { at: cancelledAt, by: cancelledBy, side: cancelledSide, reason: cancelReason } = row.cancelled!;
        await tx
          .update(eventExtraOpen)
          .set({ status: 'CANCELLED', cancelledAt, cancelledBy, cancelledSide, cancelReason })
          .where(and(eq(eventExtraOpen.id, row.id), eq(eventExtraOpen.promoterId, tenantId)));
        await tx.insert(eventExtraOpenChange).values(change);
        await raiseCopyVersion(row.eventId);
      },
      setEventScale: async (eventId, scale, version) => {
        await tx.update(event).set({ scale, version }).where(mineEvent(eventId));
      },
      currentCommissionRateBp: async (promoterId) => {
        // 승인 잠금 안에서 지금 계약을 읽는다(계약 변경과 겹치지 않게). core_ops 연결이라 모든 테넌트를 본다
        // 계약 기간이 없으면 undefined다. promoter.commission_rate_bp(0033의 기본 1000)로 물러나지 않는다(ADR-0320 결정 4, RV-01).
        return readCommissionRateBp(tx, promoterId);
      },
      largeOpenTimes: async (from, to, exclude) => {
        const rows = await tx
          .select({ openAt: event.openAt })
          .from(event)
          .innerJoin(production, eq(event.productionId, production.id))
          .where(and(ne(event.productionId, exclude), ne(event.status, 'CANCELLED'), eq(event.scale, 'LARGE'), eq(production.saleReview, 'APPROVED'), gte(event.openAt, from), lte(event.openAt, to)));
        return rows.map((r) => r.openAt);
      },
    };
  }
}

const maintenanceList = { id: saleEligibilityList.id, productionId: saleEligibilityList.productionId, key: saleEligibilityList.key, copySeq: saleEligibilityList.copySeq, destroyDueAt: saleEligibilityList.destroyDueAt };
const asMaintenance = (r: { id: string; productionId: string; key: string; copySeq: number; destroyDueAt: Date }): MaintenanceList => ({ ...r, copySeq: Number(r.copySeq) });

/** 정비 일의 저장소(relay 프로세스의 정비 역할 연결 core_maintenance, 모든 테넌트) */
export class DrizzleSaleMaintenanceStore implements SaleMaintenanceStore {
  constructor(private readonly db: Database) {}

  async dueForPurge(now: Date, limit: number): Promise<MaintenanceList[]> {
    const rows = await this.db.db.select(maintenanceList).from(saleEligibilityList).where(lte(saleEligibilityList.destroyDueAt, now)).orderBy(asc(saleEligibilityList.destroyDueAt), asc(saleEligibilityList.id)).limit(limit);
    return rows.map(asMaintenance);
  }

  /**
   * 파기한다. 이 트랜잭션은 명단 행만 잠그고(공연 행과 겹치지 않는다), 구성원을 chunk행씩 지운 뒤 명단 행을 지운다.
   * 남기는 지운 기록(새 사본 판)은 판매 자격 사본에서 그 명단을 지우는 정비 작업이 쓴다.
   */
  async purge(list: MaintenanceList, now: Date, chunk: number, signal?: AbortSignal): Promise<{ eventIds: string[]; copySeq: number } | undefined> {
    return this.db.transaction(async (tx) => {
      // 명단 행을 잡고 파기 시각을 다시 본다. 올리기·회차 더하기·고치기는 이 행을 고치므로 그 사이 늦춰졌으면 지우지 않는다(data.md §5)
      const [l] = await tx.select({ id: saleEligibilityList.id, promoterId: saleEligibilityList.promoterId, destroyDueAt: saleEligibilityList.destroyDueAt }).from(saleEligibilityList).where(eq(saleEligibilityList.id, list.id)).for('update');
      if (!l || l.destroyDueAt.getTime() > now.getTime()) return undefined;
      await deleteMembers(tx, list.id, chunk, undefined, signal);
      await tx.delete(saleEligibilityList).where(eq(saleEligibilityList.id, list.id));
      const [d] = await tx.insert(saleEligibilityDrop).values({ productionId: list.productionId, promoterId: l.promoterId, listKey: list.key, copySeq: nextSeq, createdAt: now }).returning({ seq: saleEligibilityDrop.copySeq });
      return { eventIds: await this.#allEvents(tx, list.productionId), copySeq: Number(d!.seq) };
    });
  }

  async pendingCopies(now: Date, limit: number): Promise<MaintenanceList[]> {
    const rows = await this.db.db.select(maintenanceList).from(saleEligibilityList).where(this.#pending(now)).orderBy(asc(saleEligibilityList.copySeq), asc(saleEligibilityList.id)).limit(limit);
    return rows.map(asMaintenance);
  }

  async countPendingCopies(now: Date): Promise<number> {
    const [r] = await this.db.db.select({ n: count() }).from(saleEligibilityList).where(this.#pending(now));
    return Number(r?.n ?? 0);
  }

  #pending(now: Date) {
    return and(gt(saleEligibilityList.destroyDueAt, now), or(isNull(saleEligibilityList.copiedSeq), lt(saleEligibilityList.copiedSeq, saleEligibilityList.copySeq)));
  }

  async copiedLists(now: Date, limit: number, afterId?: string): Promise<MaintenanceList[]> {
    const rows = await this.db.db
      .select(maintenanceList)
      .from(saleEligibilityList)
      .where(and(gt(saleEligibilityList.destroyDueAt, now), gte(saleEligibilityList.copiedSeq, saleEligibilityList.copySeq), afterId === undefined ? undefined : gt(saleEligibilityList.id, afterId)))
      .orderBy(asc(saleEligibilityList.id))
      .limit(limit);
    return rows.map(asMaintenance);
  }

  async copyEventIds(list: MaintenanceList): Promise<string[]> {
    const [p] = await this.db.db.select({ salePolicy: production.salePolicy }).from(production).where(eq(production.id, list.productionId));
    return listEventIds(rulesOf(p?.salePolicy), list.key, await this.#events(this.db.db, list.productionId));
  }

  async copyData(list: MaintenanceList): Promise<{ eventIds: string[]; accountIds: string[]; expiresAt: Date } | undefined> {
    // 한 스냅숏에서 명단 판·구성원·규칙·회차를 읽는다. 회차·수명은 넘기는 지금의 규칙·회차로 계산한다(올리기 때 고정하지 않는다, 리뷰 H1)
    return this.db.transaction(
      async (tx) => {
        const [l] = await tx.select({ copySeq: saleEligibilityList.copySeq, destroyDueAt: saleEligibilityList.destroyDueAt }).from(saleEligibilityList).where(eq(saleEligibilityList.id, list.id));
        if (!l || Number(l.copySeq) !== list.copySeq) return undefined;
        const [p] = await tx.select({ salePolicy: production.salePolicy }).from(production).where(eq(production.id, list.productionId));
        const events = await this.#events(tx, list.productionId);
        const members = await tx.select({ a: saleEligibilityMember.accountId }).from(saleEligibilityMember).where(eq(saleEligibilityMember.listId, list.id));
        return { eventIds: listEventIds(rulesOf(p?.salePolicy), list.key, events), accountIds: members.map((m) => m.a), expiresAt: events.length > 0 ? destroyTime(events) : l.destroyDueAt };
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }

  async markCopied(listId: string, copySeq: number): Promise<void> {
    await this.db.db
      .update(saleEligibilityList)
      .set({ copiedSeq: copySeq })
      .where(and(eq(saleEligibilityList.id, listId), gte(saleEligibilityList.copySeq, copySeq), or(isNull(saleEligibilityList.copiedSeq), lt(saleEligibilityList.copiedSeq, copySeq))));
  }

  async pendingDrops(limit: number): Promise<PendingDrop[]> {
    const rows = await this.db.db
      .select({ productionId: saleEligibilityDrop.productionId, listKey: saleEligibilityDrop.listKey, copySeq: saleEligibilityDrop.copySeq })
      .from(saleEligibilityDrop)
      .orderBy(asc(saleEligibilityDrop.createdAt), asc(saleEligibilityDrop.copySeq))
      .limit(limit);
    return rows.map((r) => ({ ...r, copySeq: Number(r.copySeq) }));
  }

  async countPendingDrops(): Promise<number> {
    const [r] = await this.db.db.select({ n: count() }).from(saleEligibilityDrop);
    return Number(r?.n ?? 0);
  }

  dropEventIds(productionId: string): Promise<string[]> {
    return this.#allEvents(this.db.db, productionId);
  }

  async dropDone(d: PendingDrop): Promise<void> {
    await this.db.db.delete(saleEligibilityDrop).where(and(eq(saleEligibilityDrop.productionId, d.productionId), eq(saleEligibilityDrop.listKey, d.listKey), eq(saleEligibilityDrop.copySeq, d.copySeq)));
  }

  async deleteUploadsBefore(cutoff: Date): Promise<number> {
    const gone = await this.db.db.delete(saleEligibilityUpload).where(lt(saleEligibilityUpload.at, cutoff)).returning({ id: saleEligibilityUpload.id });
    return gone.length;
  }

  #events(tx: Tx, productionId: string) {
    return tx
      .select({ eventId: event.id, startsAt: event.startsAt, openAt: event.openAt, status: event.status })
      .from(event)
      .where(eq(event.productionId, productionId))
      .orderBy(asc(event.startsAt), asc(event.id))
      .then((rows) => rows.map((e) => ({ ...e, status: e.status as EventStatus })));
  }

  /** 사본 지우기는 그 공연의 회차 모두(취소된 회차 포함)에 넉넉히 넘긴다 */
  async #allEvents(tx: Tx, productionId: string): Promise<string[]> {
    return (await this.#events(tx, productionId)).map((e) => e.eventId);
  }
}
