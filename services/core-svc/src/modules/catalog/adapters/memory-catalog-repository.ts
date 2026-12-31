// 메모리 저장소(시험·로컬). 운영은 Drizzle 저장소다. 등록 쓰기는 fn이 끝난 뒤에만 반영해(던지면 버린다) DB 트랜잭션과 같게 답한다.
import type { ExtraOpenChangeRow, ExtraOpenRow } from '../domain/extra-open.js';
import type { OpenDelayRow } from '../domain/open-delay.js';
import type { ScaleChangeRow } from '../domain/scale-change-audit.js';
import type { WithAudit } from './memory-event-audit-store.js';
import { timingSafeEqual } from 'node:crypto';
import { idempotencyKeyReused } from '@peaket/platform';
import type { SalePolicyRule } from '@peaket/validation/sale-policy';
import type { CatalogRepository, NameEntry, PlaceNameEntry, EventPublicFields, EventSummaryRow, LayoutFile, LayoutPreview, MemberList, NewProduction, ProductionForUpdate, ProductionPublicFields, ProductionUpdateRequest, ProductionUpdateResult, RegistrationTx, RequestOnce, SaleEligibilityEvent, SellerChangeWrite, SellerChangeWriteResult, WishQuery, WishRow } from '../domain/ports.js';
import { type PartnerEventSource, type PartnerProductionSource, type PartnerProductionSummaryRow, type PartnerSellerSource, type PartnerTodoRow, pendingChangeOf } from '../domain/partner-home.js';
import { PARTNER_TODO_EVENT_IDS_MAX, PARTNER_TODO_EVENT_WINDOW_MS } from '../domain/partner-todo-sources.js';
import { type CatalogEvent, type EventSaleState, isPublic, type Production } from '../domain/production.js';
import type { DescriptionDoc, KopisFields } from '../domain/description.js';
import { patchedKopisFields, type ProductionPatch } from '../domain/production-edit.js';
import { MemoryIdempotency } from './memory-idempotency.js';
import type { DisplayImageHolds } from '../domain/display-image-hold.js';
import type { PartnerProductionMedia, ProductionImageTx } from '../domain/media-ports.js';
import type { ProductionImageRow } from '../domain/production-image.js';
import type { EventDraft, PendingEvent } from '../domain/registration.js';
import { destroyTime, lockTime } from '../domain/sale-eligibility.js';
import type { EventEditable, StoredList } from '../domain/sale-ports.js';
import type { PromoterContractPeriod } from '../domain/promoter-contract.js';
import { type LayoutDoc, layoutVenueId } from '../domain/seatmap-layout.js';
import type { OpsArtistView, OpsPlaceView } from '../domain/ops-catalog.js';
import type { OpsWriteResult } from '../domain/ops-catalog-ports.js';

/** 공연 하나의 배치본(메모리, ADR-0260): 판 차례·행 판·대기 판·복제한 틀 */
export interface MemoryLayout {
  venueId: string;
  versionSeq: number;
  rows: { version: number; doc: LayoutDoc } | null;
  /** 행 판을 공개 위치에 게시했으면 그 판 */
  publishedVersion: number | null;
  pending: { version: number; doc: LayoutDoc; staged: boolean } | null;
  templateVenueId: string | null;
}

/** 공연 하나의 판매 정책 규칙(메모리, ADR-0261 결정 1·2) */
export interface MemorySalePolicy {
  /** production.sale_policy(공개본) */
  rules: SalePolicyRule[];
  version: number;
  /** pending_revision.salePolicy */
  pending?: SalePolicyRule[];
}

/** 판매 자격 명단 하나(메모리). 구성원은 계정 ID 집합이다 */
export interface MemorySaleList extends StoredList {
  productionId: string;
  promoterId: string;
  fileSha256: Uint8Array;
  uploadedBy: string;
  members: Set<string>;
}

/** 파트너사 행 하나(메모리, promoter + 지금 계약 값의 사본) */
export interface MemoryPromoter {
  promoterId: string;
  legalName: string;
  representative: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  businessRegNo: string | null;
  mailOrderReportNo: string | null;
  exemptionBasis: string | null;
  verifiedAt: Date | null;
  /** 확인한 관리 계정(ADR-0665). 비어 있으면 남기기 전의 확인이다 */
  verifiedBy?: string | null;
  commissionRateBp: number;
  pendingContractApprovalId: string | null;
}

/** 계약 기간 하나(메모리, promoter_contract) */
export interface MemoryPromoterContract extends PromoterContractPeriod {
  id: string;
  createdBy: string;
}

export class MemoryCatalogRepository implements CatalogRepository {
  readonly productions = new Map<string, Production>();
  readonly events = new Map<string, CatalogEvent>();
  /** 회차 ID → 판매 상태(시험이 넣는다. 없으면 시각으로 UPCOMING·ON_SALE·ENDED를 계산한다) */
  readonly saleStates = new Map<string, EventSaleState>();
  /** 판매자(promoter) ID → 상호. 판매자 행이 있다는 뜻이기도 하다 */
  readonly sellerNames = new Map<string, string>();
  /** 파트너사 행(계약 조건·승인 대기, BAT-615). sellerNames와 같은 공간을 채운다 */
  readonly promoters = new Map<string, MemoryPromoter>();
  /** 파트너사 ID → 계약 기간(오래된 차례) */
  readonly promoterContracts = new Map<string, MemoryPromoterContract[]>();
  /**
   * 판매자 정보 변경 요청(검토 중 포함, 파트너별 최근 차례). F-07-3.
   * 감사 칸 셋(F-07-9-audit, data.md seller_profile_change의 audit_*)은 비어 있으면 기본값(보낸 시각·영구 실패 시각 null, 거절 0)이다
   */
  readonly sellerChanges = new Map<
    string,
    {
      id: string;
      promoterId: string;
      changes: unknown;
      status: 'IN_REVIEW' | 'APPLIED' | 'REJECTED';
      requestedAt: Date;
      decidedAt: Date | null;
      decidedBy?: string;
      decisionReason?: string;
      decisionReasonCategory?: string | null;
      auditSentAt?: Date | null;
      auditRefusedCount?: number;
      auditFailedAt?: Date | null;
    }[]
  >();
  /** 판매자 정보 변경 요청 멱등 기록. 플랫폼 지문과 처음 응답을 함께 둔다 */
  #sellerOnce = new Map<string, { hash: Buffer; result: string }>();
  #sellerQueue: Promise<unknown> = Promise.resolve();
  /** 회차 ID → 공연 상세의 나머지 칸(시험이 넣는다. 없으면 기본값) */
  readonly details = new Map<string, Partial<Pick<EventSummaryRow, 'place' | 'artists'>> & { event?: Partial<EventPublicFields & Pick<EventEditable, 'virtualAccountAllowed'>>; production?: Partial<ProductionPublicFields>; seller?: Partial<EventSummaryRow['seller']> }>();
  /** 찾기 목록(시험이 넣는다) */
  artistNames: NameEntry[] = [];
  placeNames: PlaceNameEntry[] = [];
  readonly places = new Set<string>();
  /** 공연장 지역(메모리). placeNames에는 지역 칸이 없어 따로 둔다 */
  readonly placeRegions = new Map<string, string>();
  readonly artists = new Set<string>();
  /** 관제 다른 이름·공연장 고치기의 판(If-Match). 없으면 1이다(F-07-3) */
  readonly artistVersions = new Map<string, number>();
  readonly placeVersions = new Map<string, number>();
  /** 공연 ID → 등록된 아티스트(보이는 순서). 승인 전 등록과 승인 때 연결을 함께 담는다(LCH-080 잔여) */
  readonly productionArtists = new Map<string, { artistId: string; sortOrder: number }[]>();
  /** 닫힌 공연장(시험이 넣는다). 목록에는 보이되 승인 연결에는 쓸 수 없다 */
  readonly closedPlaces = new Set<string>();
  /** 등록으로 넣은 공연의 나머지 칸(시험이 들여다본다) */
  readonly registrations = new Map<string, NewProduction>();
  /** 회차 ID → 등록 입력(정렬 설정·1인 한도 등) */
  readonly eventDrafts = new Map<string, EventDraft>();
  readonly pending = new Map<string, PendingEvent[]>();
  /** 계정 → (공연 → 처음 찜한 시각) */
  readonly wishes = new Map<string, Map<string, Date>>();
  /** 공연 이미지 행(이미지 ID → 행) */
  readonly images = new Map<string, ProductionImageRow>();
  /** 팬에게 보인 뒤 지운 그림의 ID */
  readonly heldImages = new Set<string>();
  /** 공연 ID → 배치본(메모리 배치본 저장소가 쓴다) */
  readonly layouts = new Map<string, MemoryLayout>();
  /** 공연장 틀(TEMPLATE) ID → 판 0 초안과 공개 표시(시험이 넣는다) */
  readonly templates = new Map<string, { doc: LayoutDoc; published: boolean }>();
  /** 공연 ID → 판매 정책 규칙(없으면 규칙 없음·판 1) */
  readonly salePolicies = new Map<string, MemorySalePolicy>();
  /** 회차 ID → 회차 고치기 판(없으면 1) */
  readonly eventVersions = new Map<string, number>();
  /** 회차 ID → 판매 승인 때 정한 규모(ADR-0078 규모 올리기) */
  readonly eventScales = new Map<string, 'LARGE' | 'MEDIUM' | 'SMALL'>();
  /** 회차 ID → 판매 승인 때 고정한 계약 수수료율(만분율, BAT-615) */
  readonly eventCommissionRates = new Map<string, number>();
  /** 공연 ID → pending_revision.eventChanges */
  readonly eventChanges = new Map<string, Record<string, Partial<EventEditable>>>();
  /** 공연 ID → 등록 정보 고치기로 바꾼 다른 이름(공개본) */
  readonly productionAliases = new Map<string, string[]>();
  /** 공연 ID → 등록 정보 고치기로 바꾼 관람 연령·러닝타임(공개본). 등록 값·공연 상세 대역(details)보다 먼저 본다(publicFieldsOf) */
  readonly productionPublic = new Map<string, { ageRating: string | null; runningMinutes: number | null }>();
  /** 공연 ID → 등록 정보 고치기로 바꾼 공연 설명·전산망 칸(공개본) */
  readonly productionTexts = new Map<string, { descriptionDoc: DescriptionDoc | null; kopisFields: KopisFields | null }>();
  /** 굿즈·부가 상품이 이어진 회차 ID(시험이 넣는다. 운영은 shop의 product 표를 본다) */
  readonly linkedProductEvents = new Set<string>();
  /** 명단 ID → 판매 자격 명단 */
  readonly saleLists = new Map<string, MemorySaleList>();
  /** 지운 명단의 사본 지우기 기록(리뷰 S1) */
  /** 회차 규모 올리기 기록(event_scale_change) */
  readonly scaleChanges: WithAudit<ScaleChangeRow>[] = [];
  readonly openDelays: WithAudit<OpenDelayRow>[] = [];
  /** 추가 오픈의 예정과 등록·취소 기록(event_extra_open, event_extra_open_change) */
  readonly extraOpens: ExtraOpenRow[] = [];
  readonly extraOpenChanges: WithAudit<ExtraOpenChangeRow>[] = [];
  readonly saleDrops: { productionId: string; promoterId: string; listKey: string; copySeq: number; createdAt: Date }[] = [];
  /** 공연 ID → 올리기 시각(시간당 횟수 한도, 리뷰 S5) */
  readonly saleUploads = new Map<string, Date[]>();
  #copySeq = 0;

  /** 취소되지 않은 가장 늦은 추가 오픈. 없으면 null */
  latestExtraOpen(eventId: string): Date | null {
    const times = this.extraOpens.filter((x) => x.eventId === eventId && x.cancelled === null).map((x) => x.opensAt.getTime());
    return times.length === 0 ? null : new Date(Math.max(...times));
  }

  /** 공개 중인 다른 공연의 처음 오픈과 예정된 추가 오픈(DB의 public_open_times) */
  publicOpenTimes(from: Date, to: Date, excludeProductionId: string): Date[] {
    return [...this.events.values()]
      .filter((e) => {
        const p = this.productions.get(e.productionId);
        return e.productionId !== excludeProductionId && p !== undefined && isPublic(p) && e.status !== 'CANCELLED';
      })
      .flatMap((e) => [e.openAt, ...this.extraOpens.filter((x) => x.eventId === e.id && x.cancelled === null).map((x) => x.opensAt)])
      .filter((t) => t >= from && t <= to);
  }

  /** 사본 판(DB 순번 sale_eligibility_copy_seq와 같은 뜻) */
  nextCopySeq(): number {
    return ++this.#copySeq;
  }
  readonly #once = new Map<string, { hash: Buffer; result: string }>();
  /** 등록 쓰기를 한 줄로 세운다(시험이 늘 같은 결과를 보게) */
  #queue: Promise<unknown> = Promise.resolve();

  async listArtistNames(): Promise<NameEntry[]> {
    return this.artistNames.map((a) => ({ ...a }));
  }

  async listPlaceNames(): Promise<PlaceNameEntry[]> {
    return this.placeNames.map((a) => ({ ...a }));
  }

  /** 관제 아티스트 찾기(LCH-080 잔여). 이름·다른 이름·판을 그대로 준다 */
  async allArtists(): Promise<OpsArtistView[]> {
    return this.artistNames.map((a) => ({ artistId: a.id, name: a.name, version: this.artistVersions.get(a.id) ?? 1, aliases: [...a.aliases] }));
  }

  /** 관제 공연장 찾기. 메모리에는 지역 칸이 없어 따로 둔 값을 준다(시험은 이름·주소·상태를 본다) */
  async allPlaces(): Promise<OpsPlaceView[]> {
    return this.placeNames.map((p) => ({
      placeId: p.id,
      name: p.name,
      address: p.address,
      region: this.placeRegions.get(p.id) ?? '',
      status: this.closedPlaces.has(p.id) ? 'CLOSED' : 'ACTIVE',
      version: this.placeVersions.get(p.id) ?? 1,
      aliases: [...p.aliases],
    }));
  }

  async createArtist(input: { id: string; name: string; actorId: string }): Promise<void> {
    this.artists.add(input.id);
    this.artistNames.push({ id: input.id, name: input.name, aliases: [] });
    this.artistVersions.set(input.id, 1);
  }

  async createPlace(input: { id: string; name: string; address: string; region: string; actorId: string }): Promise<void> {
    this.places.add(input.id);
    this.placeNames.push({ id: input.id, name: input.name, address: input.address, aliases: [] });
    this.placeRegions.set(input.id, input.region);
    this.placeVersions.set(input.id, 1);
  }

  async existingArtistIds(ids: readonly string[]): Promise<string[]> {
    return ids.filter((id) => this.artists.has(id));
  }

  async placeUsable(placeId: string): Promise<boolean> {
    return this.places.has(placeId) && !this.closedPlaces.has(placeId);
  }

  async updateArtistAliases(input: { artistId: string; aliases: readonly string[]; actorId: string; reason: string; expectedVersion: number; now: Date }): Promise<OpsWriteResult> {
    const row = this.artistNames.find((a) => a.id === input.artistId);
    if (!row) return 'not-found';
    const version = this.artistVersions.get(input.artistId) ?? 1;
    if (version !== input.expectedVersion) return { status: 'precondition-failed', version };
    row.aliases = [...input.aliases];
    this.artistVersions.set(input.artistId, version + 1);
    return { status: 'ok', version: version + 1 };
  }

  async updatePlaceAliases(input: { placeId: string; aliases: readonly string[]; actorId: string; reason: string; expectedVersion: number; now: Date }): Promise<OpsWriteResult> {
    const row = this.placeNames.find((p) => p.id === input.placeId);
    if (!row) return 'not-found';
    const version = this.placeVersions.get(input.placeId) ?? 1;
    if (version !== input.expectedVersion) return { status: 'precondition-failed', version };
    row.aliases = [...input.aliases];
    this.placeVersions.set(input.placeId, version + 1);
    return { status: 'ok', version: version + 1 };
  }

  async updatePlace(input: {
    placeId: string;
    name?: string;
    address?: string;
    region?: string;
    status?: 'ACTIVE' | 'CLOSED';
    keepOldNameAsAlias: boolean;
    aliases: readonly string[];
    actorId: string;
    reason: string;
    expectedVersion: number;
    now: Date;
  }): Promise<OpsWriteResult> {
    const row = this.placeNames.find((p) => p.id === input.placeId);
    if (!row) return 'not-found';
    const version = this.placeVersions.get(input.placeId) ?? 1;
    if (version !== input.expectedVersion) return { status: 'precondition-failed', version };
    const oldName = row.name;
    const nameChanged = input.name !== undefined && input.name !== oldName;
    const changed = input.name !== undefined || input.address !== undefined || input.region !== undefined || input.status !== undefined;
    if (!changed) return { status: 'ok', version };
    if (input.name !== undefined) row.name = input.name;
    if (input.address !== undefined) row.address = input.address;
    if (input.region !== undefined) this.placeRegions.set(input.placeId, input.region);
    if (input.status !== undefined) {
      if (input.status === 'CLOSED') this.closedPlaces.add(input.placeId);
      else this.closedPlaces.delete(input.placeId);
    }
    if (nameChanged) {
      const wanted = new Set(input.aliases);
      if (input.keepOldNameAsAlias) wanted.add(oldName);
      else wanted.delete(oldName);
      row.aliases = [...wanted];
    }
    this.placeVersions.set(input.placeId, version + 1);
    return { status: 'ok', version: version + 1 };
  }

  async updateProductionAliases(input: { productionId: string; aliases: readonly string[]; actorId: string; reason: string; expectedVersion: number; now: Date }): Promise<OpsWriteResult> {
    const p = this.productions.get(input.productionId);
    if (!p) return 'not-found';
    const version = p.version ?? 1;
    if (version !== input.expectedVersion) return { status: 'precondition-failed', version };
    this.productionAliases.set(input.productionId, [...input.aliases]);
    this.productions.set(input.productionId, { ...p, version: version + 1 });
    return { status: 'ok', version: version + 1 };
  }

  async findEventSummary(eventId: string): Promise<EventSummaryRow | undefined> {
    const event = this.events.get(eventId);
    const production = event && this.productions.get(event.productionId);
    const sellerName = production && this.sellerNames.get(production.promoterId);
    if (!event || !production || sellerName === undefined) return undefined;
    const d = this.details.get(eventId);
    return {
      event: { entryOpensAt: null, endsAt: new Date(event.startsAt.getTime() + 2 * 3_600_000), reentryAllowed: false, lobbyMinutes: 10, lobbyShuffle: true, openBatch: true, seatAssignment: 'PICK', perPersonLimit: 4, ...event, extraOpenAt: this.latestExtraOpen(eventId), ...d?.event },
      production: { ageRating: null, runningMinutes: null, description: null, descriptionDoc: null, salePolicy: this.salePolicies.get(production.id)?.rules ?? [], ...production, ...d?.production },
      sellerName,
      seller: { legalName: sellerName, representative: null, address: null, phone: null, email: null, businessRegNo: null, mailOrderReportNo: null, exemptionBasis: null, ...d?.seller },
      place: d?.place ?? null,
      artists: d?.artists ?? [],
      rounds: [...this.events.values()].filter((e) => e.productionId === event.productionId).map((e) => ({ id: e.id, startsAt: e.startsAt, openAt: e.openAt, status: e.status })),
      images: [...this.images.values()].filter((i) => i.productionId === event.productionId).map((i) => ({ id: i.id, kind: i.kind, alt: i.alt, order: i.order })),
      priceTiers: event.venueId ? ([...this.layouts.values()].find((l) => l.venueId === event.venueId)?.rows?.doc.priceTiers.map((t) => ({ ...t })) ?? []) : [],
    };
  }

  registerOnce<T>(once: RequestOnce, _tenantId: string, fn: (tx: RegistrationTx) => Promise<T>): Promise<T> {
    const run = this.#queue.then(() => this.#registerOnce(once, fn));
    this.#queue = run.catch(() => undefined);
    return run;
  }

  async #registerOnce<T>(once: RequestOnce, fn: (tx: RegistrationTx) => Promise<T>): Promise<T> {
    const scope = `${once.accountRef}\n${once.operation}\n${once.key}`;
    const hash = Buffer.from(once.requestHash);
    const seen = this.#once.get(scope);
    if (seen) {
      if (seen.hash.length !== hash.length || !timingSafeEqual(seen.hash, hash)) throw idempotencyKeyReused();
      return JSON.parse(seen.result) as T;
    }
    const writes: (() => void)[] = [];
    const tx: RegistrationTx = {
      otherOpenTimes: async (from, to, exclude) => this.publicOpenTimes(from, to, exclude),
      placeExists: async (id) => this.places.has(id),
      existingArtists: async (ids) => ids.filter((id) => this.artists.has(id)),
      templateOk: async (id) => this.templates.get(id)?.published === true,
      insertProduction: async (p) => {
        if (!this.sellerNames.has(p.promoterId)) throw new Error(`판매자 행이 없다(외래키): ${p.promoterId}`);
        writes.push(() => {
          this.productions.set(p.id, { id: p.id, promoterId: p.promoterId, placeId: p.placeId ?? null, title: p.title, genre: p.genre, saleReview: 'DRAFT', saleApprovedAt: null, createdAt: new Date(), requestedPlace: p.requestedPlace ?? null, requestedArtists: p.requestedArtists.length > 0 ? p.requestedArtists : null });
          this.registrations.set(p.id, p);
          if (p.artists.length > 0) this.productionArtists.set(p.id, p.artists.map((a) => ({ artistId: a.artistId, sortOrder: a.sortOrder })));
          const venueId = p.seatmap ? layoutVenueId(p.id) : null;
          if (p.seatmap && venueId) {
            const { doc, version, published } = p.seatmap;
            this.layouts.set(p.id, { venueId, versionSeq: version, rows: { version, doc: structuredClone(doc) }, publishedVersion: published ? version : null, pending: null, templateVenueId: doc.templateVenueId ?? null });
          }
          for (const e of p.events) this.#putEvent(p.id, venueId, e);
        });
      },
      productionForUpdate: async (id, tenantId) => {
        const p = this.#forUpdate(id);
        return p && p.promoterId === tenantId ? p : undefined;
      },
      insertEvent: async (productionId, _promoterId, venueId, e) => {
        writes.push(() => this.#putEvent(productionId, venueId, e));
      },
      layoutFiles: async (venueId) => this.#layoutFiles(venueId),
      savePending: async (productionId, events, saleReview) => {
        writes.push(() => {
          this.pending.set(productionId, events);
          const p = this.productions.get(productionId);
          if (p) this.productions.set(productionId, { ...p, saleReview });
        });
      },
      refreshEligibility: async (productionId, now) => {
        writes.push(() => this.refreshEligibility(productionId, now));
      },
    };
    const value = await fn(tx);
    for (const w of writes) w();
    this.#once.set(scope, { hash, result: JSON.stringify(value) });
    return JSON.parse(JSON.stringify(value)) as T;
  }

  async layoutFilesFor(productionId: string, tenantId: string): Promise<LayoutPreview | undefined> {
    const p = this.productions.get(productionId);
    if (!p || p.promoterId !== tenantId) return undefined;
    const venueId = this.#forUpdate(productionId)?.venueId ?? null;
    return { venueId, approvedBefore: p.saleApprovedAt !== null, suspended: p.saleReview === 'SUSPENDED', files: venueId ? this.#layoutFiles(venueId) : [] };
  }

  #layoutFiles(venueId: string): LayoutFile[] {
    const l = [...this.layouts.values()].find((x) => x.venueId === venueId);
    if (!l) return [];
    return [
      ...(l.rows && l.publishedVersion === l.rows.version ? [{ version: l.rows.version, where: 'public' as const, doc: structuredClone(l.rows.doc) }] : []),
      ...(l.pending?.staged ? [{ version: l.pending.version, where: 'staging' as const, doc: structuredClone(l.pending.doc) }] : []),
    ];
  }

  #putEvent(productionId: string, venueId: string | null, e: EventDraft & { id: string }): void {
    this.events.set(e.id, { id: e.id, productionId, venueId, openAt: e.openAt, startsAt: e.startsAt, status: 'SCHEDULED' });
    this.eventDrafts.set(e.id, e);
  }

  /**
   * 그 공연의 관람 연령·러닝타임. 등록 정보에서 고친 값이 있으면 그 값(지웠으면 null), 없으면 등록할 때 적은 값,
   * 그것도 없으면 시험이 넣은 공연 상세 대역(details)의 값이다. DB에서는 모두 production 행의 칸 하나다
   */
  publicFieldsOf(productionId: string): { ageRating: string | null; runningMinutes: number | null } {
    const edited = this.productionPublic.get(productionId);
    if (edited) return edited;
    const registered = this.registrations.get(productionId);
    const seeded = this.#eventsOf(productionId).map((e) => this.details.get(e.id)).find((d) => d !== undefined)?.production;
    return {
      ageRating: registered?.ageRating ?? seeded?.ageRating ?? null,
      runningMinutes: registered?.runningMinutes ?? seeded?.runningMinutes ?? null,
    };
  }

  /** 공연과 거기 딸린 회차·배치본·이미지를 지운다 */
  deleteProduction(productionId: string): void {
    for (const e of this.#eventsOf(productionId)) this.events.delete(e.id);
    for (const i of [...this.images.values()]) if (i.productionId === productionId) this.images.delete(i.id);
    this.layouts.delete(productionId);
    this.registrations.delete(productionId);
    this.productions.delete(productionId);
  }

  /** 그 공연의 설명 문서와 전산망 칸. 고친 값이 있으면 그 값, 없으면 등록할 때 적은 값이다 */
  textFieldsOf(productionId: string): { descriptionDoc: DescriptionDoc | null; kopisFields: KopisFields | null } {
    const registered = this.registrations.get(productionId);
    return this.productionTexts.get(productionId) ?? { descriptionDoc: registered?.descriptionDoc ?? null, kopisFields: registered?.kopisFields ?? null };
  }

  /** 그 공연의 회차를 시작 차례로(시작이 같으면 ID 차례) */
  #eventsOf(productionId: string): CatalogEvent[] {
    return [...this.events.values()].filter((e) => e.productionId === productionId).sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime() || (a.id < b.id ? -1 : 1));
  }

  #forUpdate(id: string): ProductionForUpdate | undefined {
    const p = this.productions.get(id);
    if (!p) return undefined;
    const venue = [...this.events.values()].find((e) => e.productionId === id && e.venueId !== null)?.venueId ?? null;
    const policy = this.salePolicies.get(id);
    return { id: p.id, promoterId: p.promoterId, saleReview: p.saleReview, saleApprovedAt: p.saleApprovedAt, runningMinutes: this.publicFieldsOf(id).runningMinutes, venueId: venue, pendingEvents: this.pending.get(id) ?? [], rules: policy?.pending ?? policy?.rules ?? [] };
  }

  /** 그 공연 명단의 잠금·파기 시각을 회차와 공개본 규칙으로 다시 계산하고 새 사본 판을 매긴다 */
  refreshEligibility(productionId: string, now: Date): void {
    const rounds = [...this.events.values()].filter((e) => e.productionId === productionId).map((e) => ({ eventId: e.id, startsAt: e.startsAt, openAt: e.openAt, status: e.status }));
    if (rounds.length === 0) return;
    const due = destroyTime(rounds);
    const rules = this.salePolicies.get(productionId)?.rules ?? [];
    for (const l of this.saleLists.values()) {
      if (l.productionId !== productionId) continue;
      Object.assign(l, { destroyDueAt: due, lockedAt: lockTime(rules, l.key, l.lockedAt, now, rounds), copySeq: this.nextCopySeq() });
    }
  }

  async findSaleEligibilityEvent(eventId: string): Promise<SaleEligibilityEvent | undefined> {
    const e = this.events.get(eventId);
    const p = e && this.productions.get(e.productionId);
    if (!e || !p) return undefined;
    const d = this.details.get(eventId)?.event;
    const layout = e.venueId ? [...this.layouts.values()].find((l) => l.venueId === e.venueId) : undefined;
    return {
      eventId: e.id,
      productionId: p.id,
      openAt: e.openAt,
      startsAt: e.startsAt,
      perPersonLimit: d?.perPersonLimit ?? this.eventDrafts.get(eventId)?.perPersonLimit ?? 4,
      saleReview: p.saleReview,
      saleApprovedAt: p.saleApprovedAt,
      salePolicy: this.salePolicies.get(p.id)?.rules ?? [],
      grades: layout?.rows?.doc.priceTiers.map((t) => t.tierId) ?? [],
    };
  }

  async memberLists(productionId: string, accountId: string, now: Date): Promise<MemberList[]> {
    return [...this.saleLists.values()]
      .filter((l) => l.productionId === productionId && l.members.has(accountId) && l.destroyDueAt.getTime() > now.getTime())
      .sort((a, b) => (a.key < b.key ? -1 : 1))
      .map((l) => ({ key: l.key, name: l.name, destroyDueAt: l.destroyDueAt }));
  }

  async putWish(accountId: string, productionId: string, now: Date, limit: number): Promise<'ok' | 'not-found' | 'limit'> {
    const p = this.productions.get(productionId);
    if (!p || !isPublic(p)) return 'not-found';
    const mine = this.wishes.get(accountId) ?? new Map<string, Date>();
    if (mine.has(productionId)) return 'ok';
    if (mine.size >= limit) return 'limit';
    mine.set(productionId, now);
    this.wishes.set(accountId, mine);
    return 'ok';
  }

  async deleteWish(accountId: string, productionId: string): Promise<void> {
    this.wishes.get(accountId)?.delete(productionId);
  }

  /** 내 찜 목록(최근 찜한 순). 공개 공연이고 취소되지 않은 회차가 있는 것만 */
  async listWishRows(accountId: string, q: WishQuery): Promise<WishRow[]> {
    const mine = this.wishes.get(accountId);
    if (!mine) return [];
    const visible = new Set(
      [...this.events.values()]
        .filter((e) => e.status !== 'CANCELLED')
        .map((e) => e.productionId)
        .filter((id) => {
          const p = this.productions.get(id);
          return p !== undefined && isPublic(p);
        }),
    );
    const wanted = q.productionIds ? new Set(q.productionIds.map((id) => id.toLowerCase())) : undefined;
    const after = q.after;
    return [...mine.entries()]
      .filter(([productionId]) => visible.has(productionId) && (wanted === undefined || wanted.has(productionId)))
      .filter(([productionId, createdAt]) => {
        if (!after) return true;
        const t = createdAt.getTime();
        return t < after.createdAt.getTime() || (t === after.createdAt.getTime() && productionId < after.productionId);
      })
      .sort(([aId, aAt], [bId, bAt]) => bAt.getTime() - aAt.getTime() || (aId < bId ? 1 : aId > bId ? -1 : 0))
      .slice(0, q.limit)
      .map(([productionId, createdAt]) => ({ productionId, createdAt }));
  }

  async purgeWishes(accountId: string): Promise<number> {
    const mine = this.wishes.get(accountId);
    if (!mine) return 0;
    const n = mine.size;
    this.wishes.delete(accountId);
    return n;
  }

  async moveWishes(primaryAccountId: string, absorbedAccountId: string): Promise<number> {
    if (primaryAccountId === absorbedAccountId) return 0;
    const absorbed = this.wishes.get(absorbedAccountId);
    if (!absorbed || absorbed.size === 0) return 0;
    const primary = this.wishes.get(primaryAccountId) ?? new Map<string, Date>();
    for (const [productionId, createdAt] of absorbed) if (!primary.has(productionId)) primary.set(productionId, createdAt);
    this.wishes.set(primaryAccountId, primary);
    this.wishes.delete(absorbedAccountId);
    return absorbed.size;
  }

  async countWishes(accountId: string): Promise<number> {
    return this.wishes.get(accountId)?.size ?? 0;
  }

  /** F-07-12 목록: 테넌트 공연마다 회차·변경분·판매 상태를 모아 한 줄로 만든다. 정렬·필터는 유스케이스가 한다. */
  async partnerProductions(tenantId: string): Promise<PartnerProductionSummaryRow[]> {
    return [...this.productions.values()]
      .filter((p) => p.promoterId === tenantId)
      .map((p) => {
        const events = [...this.events.values()].filter((e) => e.productionId === p.id);
        const pending = this.pending.get(p.id) ?? [];
        const live = events.filter((e) => e.status !== 'CANCELLED');
        const opens = [...live.map((e) => e.openAt), ...pending.map((e) => e.openAt)];
        const firstOpenAt = opens.length > 0 ? new Date(Math.min(...opens.map((d) => d.getTime()))) : null;
        const saleStates = live.flatMap((e) => {
          const s = this.saleStates.get(e.id);
          return s === undefined ? [] : [s];
        });
        return {
          productionId: p.id,
          title: p.title,
          eventCount: events.length + pending.length,
          saleReview: p.saleReview,
          hasApprovalHistory: p.saleApprovedAt !== null,
          rejectionReason: p.rejectionReason ?? null,
          suspensionReasonCode: p.suspensionReasonCode ?? null,
          firstOpenAt,
          saleStates,
        };
      });
  }

  async partnerProduction(productionId: string, tenantId: string): Promise<PartnerProductionSource | undefined> {
    const p = this.productions.get(productionId);
    if (!p || p.promoterId !== tenantId) return undefined;
    const existing = this.#eventsOf(productionId);
    const pending = this.pending.get(productionId) ?? [];
    const events: PartnerEventSource[] = [
      ...existing.map((e) => this.#partnerEvent(e, false)),
      ...pending.map((e) => this.#pendingPartnerEvent(e)),
    ].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime() || (a.eventId < b.eventId ? -1 : 1));
    const withDetails = existing.find((e) => this.details.has(e.id));
    const details = withDetails ? this.details.get(withDetails.id) : undefined;
    // 등록 공연장은 production.place_id가 정본이다. 시험이 넣은 상세 값은 공연장 행이 없을 때만 쓴다
    const registeredPlace = p.placeId === null ? undefined : this.placeNames.find((x) => x.id === p.placeId);
    const place = registeredPlace ?? details?.place ?? null;
    const images = [...this.images.values()].filter((i) => i.productionId === productionId).sort((a, b) => (a.kind === b.kind ? a.order - b.order : a.kind === 'POSTER' ? -1 : 1));
    const publicFields = this.publicFieldsOf(productionId);
    const pendingRevisionFields = [...(pending.length > 0 ? ['addedEvents'] : []), ...(this.eventChanges.has(productionId) ? ['eventChanges'] : []), ...(this.salePolicies.get(productionId)?.pending ? ['salePolicy'] : [])];
    const registered = this.productionArtists.get(productionId) ?? [];
    // 등록된 아티스트와 새 이름 요청을 보이는 순서대로(새 이름은 artistId가 null이다, 계약 PartnerProductionDetail.artists)
    const requestedArtists = (Array.isArray(p.requestedArtists) ? (p.requestedArtists as { name: string; sortOrder: number }[]) : []).map((a) => ({ artistId: null, name: a.name, sortOrder: a.sortOrder }));
    const merged = [...registered.map((a) => ({ artistId: a.artistId as string | null, name: this.artistNames.find((x) => x.id === a.artistId)?.name ?? '', sortOrder: a.sortOrder })), ...requestedArtists].sort(
      (a, b) => a.sortOrder - b.sortOrder,
    );
    const artists = merged.length > 0 ? merged.map(({ artistId, name }) => ({ artistId, name })) : (details?.artists ?? []);
    return {
      production: {
        ...p,
        version: p.version ?? 1,
        suspensionReasonCode: p.suspensionReasonCode ?? null,
        ...publicFields,
        ...this.textFieldsOf(productionId),
      },
      events,
      images,
      place: place ? { id: place.id, name: place.name } : null,
      artists,
      aliases: this.productionAliases.get(productionId) ?? [],
      hasPendingRevision: pendingRevisionFields.length > 0,
      pendingRevisionFields,
    };
  }

  /**
   * 공연 등록 정보 고치기(openapi updatePartnerProduction). 승인 이력과 상관없이 공개본(production 행)을 바로 고친다
   * (재승인 대상 아님, planning/03 §2.14 T7). 판매 중지 중이면 suspended, 승인 이력이 있는 공연의 공연장 변경은
   * place-locked다(계약 409). 판은 +1하고 응답 ETag가 된다.
   */
  async updateProduction(q: ProductionUpdateRequest): Promise<ProductionUpdateResult> {
    const p = this.productions.get(q.productionId);
    if (!p || p.promoterId !== q.tenantId) return { status: 'not-found' };
    if (p.saleReview === 'SUSPENDED') return { status: 'suspended' };
    const approvedBefore = p.saleApprovedAt !== null;
    const version = p.version ?? 1;
    if (q.version !== version) return { status: 'precondition-failed', version };
    if (approvedBefore && (q.patch.placeId !== undefined || q.patch.newPlace !== undefined)) return { status: 'place-locked' };
    if (q.patch.placeId !== undefined && !this.places.has(q.patch.placeId)) return { status: 'not-found' };
    const artistIds = (q.patch.artists ?? []).flatMap((a) => ('artistId' in a ? [a.artistId] : []));
    if (artistIds.some((id) => !this.artists.has(id))) return { status: 'not-found' };
    const next = version + 1;
    // 공개본을 바로 고친다. 관람 연령·러닝타임은 고친 값을 productionPublic에 둔다(읽기는 publicFieldsOf)
    this.productions.set(q.productionId, { ...p, ...this.#patchedProduction(q.patch), version: next });
    if (q.patch.ageRating !== undefined || q.patch.runningMinutes !== undefined) {
      // 보내지 않은 칸은 지금 값을 그대로 둔다(관람 연령만 고쳐도 러닝타임이 지워지지 않는다)
      const before = this.publicFieldsOf(q.productionId);
      this.productionPublic.set(q.productionId, {
        ageRating: q.patch.ageRating !== undefined ? q.patch.ageRating : before.ageRating,
        runningMinutes: q.patch.runningMinutes !== undefined ? q.patch.runningMinutes : before.runningMinutes,
      });
    }
    if (q.patch.description !== undefined || q.patch.kopisFields !== undefined) {
      const before = this.textFieldsOf(q.productionId);
      this.productionTexts.set(q.productionId, {
        descriptionDoc: q.patch.description !== undefined ? q.patch.description : before.descriptionDoc,
        kopisFields: q.patch.kopisFields !== undefined ? patchedKopisFields(before.kopisFields, q.patch.kopisFields) : before.kopisFields,
      });
    }
    if (q.patch.artists !== undefined) {
      this.productionArtists.set(
        q.productionId,
        q.patch.artists.flatMap((a, i) => ('artistId' in a ? [{ artistId: a.artistId, sortOrder: i }] : [])),
      );
    }
    if (q.patch.aliases !== undefined) this.productionAliases.set(q.productionId, [...q.patch.aliases]);
    return { status: 'ok', version: next, public: approvedBefore };
  }

  /** 공개본(production 행)에 쓸 칸. 새 공연장 요청과 등록 공연장은 짝이라 하나를 쓰면 다른 하나는 지운다 */
  #patchedProduction(patch: ProductionPatch): Partial<Production> {
    return {
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(patch.genre !== undefined ? { genre: patch.genre } : {}),
      ...(patch.placeId !== undefined ? { placeId: patch.placeId, requestedPlace: null } : {}),
      ...(patch.newPlace !== undefined ? { placeId: null, requestedPlace: patch.newPlace } : {}),
      ...(patch.artists !== undefined ? { requestedArtists: patch.artists.flatMap((a, i) => ('name' in a ? [{ name: a.name, sortOrder: i }] : [])) } : {}),
    };
  }

  async partnerTodo(tenantId: string): Promise<PartnerTodoRow> {
    const rejectedSaleReviewCount = [...this.productions.values()].filter((p) => p.promoterId === tenantId && p.saleReview === 'REJECTED').length;
    return {
      rejectedSaleReviewCount,
      settlementDisputeDueCount: null,
      settlementDisputeEarliestDueAt: null,
      openGateFlagCount: null,
      pendingStaffInvitationCount: null,
    };
  }

  async partnerTodoEventIds(tenantId: string, now: Date): Promise<string[]> {
    const cutoff = now.getTime() - PARTNER_TODO_EVENT_WINDOW_MS;
    const ids: string[] = [];
    for (const e of this.events.values()) {
      if (this.productions.get(e.productionId)?.promoterId !== tenantId) continue;
      // 끝 시각은 상세 칸에 있다. 없으면 회차 개요와 같은 기본값(시작 + 2시간)을 쓴다
      const endsAt = this.details.get(e.id)?.event?.endsAt ?? new Date(e.startsAt.getTime() + 2 * 3_600_000);
      if (endsAt.getTime() <= cutoff) continue;
      ids.push(e.id);
      if (ids.length > PARTNER_TODO_EVENT_IDS_MAX) break;
    }
    return ids;
  }

  async partnerSeller(tenantId: string): Promise<PartnerSellerSource | undefined> {
    const p = this.promoters.get(tenantId);
    if (!p) return undefined;
    const changes = this.sellerChanges.get(tenantId) ?? [];
    const pending = changes.find((c) => c.status === 'IN_REVIEW');
    // 요청 시각이 같으면 ID가 큰 쪽(Drizzle 저장소의 정렬과 같다)
    const last = pending
      ? undefined
      : [...changes].sort((a, b) => b.requestedAt.getTime() - a.requestedAt.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))[0];
    return {
      seller: {
        legalName: p.legalName,
        representative: p.representative,
        address: p.address,
        phone: p.phone,
        email: p.email,
        businessRegNo: p.businessRegNo,
        mailOrderReportNo: p.mailOrderReportNo,
        exemptionBasis: p.exemptionBasis,
      },
      verifiedAt: p.verifiedAt,
      pendingChange: pending ? { id: pending.id, changes: pending.changes, status: pending.status, requestedAt: pending.requestedAt } : null,
      lastChange: last
        ? { id: last.id, changes: last.changes, status: last.status, requestedAt: last.requestedAt, decidedAt: last.decidedAt, reasonCategory: last.decisionReasonCategory ?? null }
        : null,
    };
  }

  requestSellerChange(q: SellerChangeWrite): Promise<SellerChangeWriteResult> {
    const run = this.#sellerQueue.then(() => this.#requestSellerChange(q));
    this.#sellerQueue = run.catch(() => undefined);
    return run;
  }

  async #requestSellerChange(q: SellerChangeWrite): Promise<SellerChangeWriteResult> {
    const p = this.promoters.get(q.tenantId);
    if (!p) return 'not-found';
    if (q.once) {
      const scope = `${q.once.accountRef}\n${q.once.operation}\n${q.once.key}`;
      const hash = Buffer.from(q.once.requestHash);
      const seen = this.#sellerOnce.get(scope);
      if (seen) {
        if (seen.hash.length !== hash.length || !timingSafeEqual(seen.hash, hash)) throw idempotencyKeyReused();
        const replayed = JSON.parse(seen.result) as { id: string; changes: unknown; status: 'IN_REVIEW'; requestedAt: string };
        return { status: 'ok', pending: { ...replayed, requestedAt: new Date(replayed.requestedAt) } };
      }
    }
    const open = (this.sellerChanges.get(q.tenantId) ?? []).find((c) => c.status === 'IN_REVIEW');
    if (open) return 'pending';
    const pending = { id: q.requestId, promoterId: q.tenantId, changes: q.stored, status: 'IN_REVIEW' as const, requestedAt: q.now, decidedAt: null };
    if (q.once) {
      const scope = `${q.once.accountRef}\n${q.once.operation}\n${q.once.key}`;
      const hash = Buffer.from(q.once.requestHash);
      this.sellerChanges.set(q.tenantId, [...(this.sellerChanges.get(q.tenantId) ?? []), pending]);
      this.#sellerOnce.set(scope, { hash, result: JSON.stringify({ id: pending.id, changes: pending.changes, status: pending.status, requestedAt: pending.requestedAt.toISOString() }) });
      return { status: 'ok', pending: { id: pending.id, changes: pending.changes, status: pending.status, requestedAt: pending.requestedAt } };
    }
    this.sellerChanges.set(q.tenantId, [...(this.sellerChanges.get(q.tenantId) ?? []), pending]);
    return { status: 'ok', pending: { id: pending.id, changes: pending.changes, status: pending.status, requestedAt: pending.requestedAt } };
  }

  #partnerEvent(e: CatalogEvent, pending: boolean): PartnerEventSource {
    const d = this.details.get(e.id);
    const extra = e as CatalogEvent & { entryClosedAt?: Date | null };
    const event = d?.event;
    const soldPercent = (event as { soldPercent?: number } | undefined)?.soldPercent;
    const draft = this.eventDrafts.get(e.id);
    const published: EventEditable = {
      openAt: e.openAt,
      lobbyMinutes: event?.lobbyMinutes ?? draft?.lobbyMinutes ?? 10,
      entryOpensAt: event?.entryOpensAt ?? draft?.entryOpensAt ?? null,
      startsAt: e.startsAt,
      endsAt: event?.endsAt ?? draft?.endsAt ?? new Date(e.startsAt.getTime() + 2 * 3_600_000),
      lobbyShuffle: event?.lobbyShuffle ?? draft?.lobbyShuffle ?? true,
      openBatch: event?.openBatch ?? draft?.openBatch ?? true,
      seatAssignment: event?.seatAssignment ?? draft?.seatAssignment ?? 'PICK',
      perPersonLimit: event?.perPersonLimit ?? draft?.perPersonLimit ?? 4,
      virtualAccountAllowed: event?.virtualAccountAllowed ?? draft?.virtualAccountAllowed ?? true,
    };
    return {
      eventId: e.id,
      version: this.eventVersions.get(e.id) ?? 1,
      pending,
      ...published,
      reentryAllowed: event?.reentryAllowed ?? draft?.reentryAllowed ?? false,
      pendingChange: pendingChangeOf(published, this.eventChanges.get(e.productionId)?.[e.id]),
      status: e.status,
      saleStatus: this.saleStates.get(e.id) ?? null,
      soldPercent: soldPercent ?? null,
      entryClosedAt: extra.entryClosedAt ?? (event as { entryClosedAt?: Date | null } | undefined)?.entryClosedAt ?? null,
    };
  }

  #pendingPartnerEvent(e: PendingEvent): PartnerEventSource {
    return {
      eventId: e.eventId,
      version: 1,
      pending: true,
      openAt: e.openAt,
      lobbyMinutes: e.lobbyMinutes,
      entryOpensAt: e.entryOpensAt ?? null,
      startsAt: e.startsAt,
      endsAt: e.endsAt,
      reentryAllowed: e.reentryAllowed,
      lobbyShuffle: e.lobbyShuffle,
      openBatch: e.openBatch,
      seatAssignment: e.seatAssignment,
      perPersonLimit: e.perPersonLimit,
      virtualAccountAllowed: e.virtualAccountAllowed,
      pendingChange: null,
      status: 'SCHEDULED',
      saleStatus: null,
      soldPercent: null,
      entryClosedAt: null,
    };
  }
}

/** 메모리 짝: 팬에게 보인 뒤 지운 그림(ADR-0581 결정 5) */
export class MemoryDisplayImageHolds implements DisplayImageHolds {
  constructor(private readonly repo: Pick<MemoryCatalogRepository, 'heldImages' | 'images'>) {}
  async held(imageId: string): Promise<boolean> {
    return this.repo.heldImages.has(imageId);
  }
  async belongsToProduction(imageId: string): Promise<boolean> {
    return this.repo.images.has(imageId);
  }
}

/** 메모리 공연 이미지 저장소: 메모리 카탈로그의 공연·이미지 지도를 함께 쓴다. 공연마다 한 줄로 세워 잠금을 흉내 낸다 */
export class MemoryProductionMedia implements PartnerProductionMedia {
  readonly #locks = new Map<string, Promise<unknown>>();
  readonly #idempotency = new MemoryIdempotency();

  constructor(private readonly repo: MemoryCatalogRepository) {}

  async findOnce(once: RequestOnce): Promise<string | undefined> {
    return this.#idempotency.find(once);
  }

  async owns(productionId: string, tenantId: string): Promise<boolean> {
    return this.repo.productions.get(productionId)?.promoterId === tenantId;
  }

  async detailCount(productionId: string, tenantId: string): Promise<number> {
    return [...this.repo.images.values()].filter((i) => i.productionId === productionId && i.promoterId === tenantId && i.kind === 'DETAIL').length;
  }

  withLockedProduction<T>(productionId: string, tenantId: string, fn: (tx: ProductionImageTx) => Promise<T>): Promise<T | 'not-found'> {
    const prev = this.#locks.get(productionId) ?? Promise.resolve();
    const run = prev.then(async () => {
      if (!(await this.owns(productionId, tenantId))) return 'not-found' as const;
      const writes: (() => void)[] = [];
      const mine = () => [...this.repo.images.values()].filter((i) => i.productionId === productionId);
      const tx: ProductionImageTx = {
        once: (once, steps) => this.#idempotency.run(once, steps, (write) => void writes.push(write)),
        images: async () => mine().map((i) => ({ ...i })),
        insert: async (r) => void writes.push(() => this.repo.images.set(r.id, { ...r })),
        remove: async (id) =>
          void writes.push(() => {
            this.repo.images.delete(id);
            // DB는 판본을 보고 적는다(0132). 메모리에는 판본이 없어 판매 승인한 적이 있는 공연의 그림을 보인 것으로 친다
            if (this.repo.productions.get(productionId)?.saleApprovedAt) this.repo.heldImages.add(id);
          }),
        update: async (id, patch) =>
          void writes.push(() => {
            const cur = this.repo.images.get(id);
            if (cur) this.repo.images.set(id, { ...cur, ...(patch.alt !== undefined ? { alt: patch.alt } : {}), ...(patch.order !== undefined ? { order: patch.order } : {}), version: patch.version, updatedAt: patch.updatedAt });
          }),
      };
      const value = await fn(tx);
      for (const w of writes) w();
      return value;
    });
    this.#locks.set(productionId, run.catch(() => undefined));
    return run;
  }
}
