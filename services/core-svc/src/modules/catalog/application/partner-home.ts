// F-07-12 파트너 홈·공연 목록 읽기 유스케이스(SCR-062·063, HOT-260).
// 정본: openapi partner 네 GET, docs/design/d5 §6.2·§6.3, docs/api/guidelines.md §3.
// 저장소가 준 행을 계약 칸으로 줄이고, 목록의 정렬·필터·커서와 진행 단계를 여기서 닫는다.
import { Inject, Injectable, Optional } from '@nestjs/common';
import { CLOCK, type Clock, type IdempotencyRequest, METRICS_REGISTRY, ProblemError, type Registry, RequestValidationError, uuidv7 } from '@peaket/platform';
import { IMAGE_ORIGIN } from '../domain/media-ports.js';
import {
  afterPartnerCursor,
  comparePartnerRows,
  decodePartnerCursor,
  encodePartnerCursor,
  matchesPartnerQuery,
  type PartnerProductionQuery,
  type PartnerProductionSummary,
  type PartnerProductionSummaryRow,
  progressStageOf,
  summarySaleStatus,
} from '../domain/partner-home.js';
import { CATALOG_REPOSITORY, type CatalogRepository } from '../domain/ports.js';
import { SOLD_PERCENTS, type SoldPercents } from '../domain/sold-percents.js';
import { PARTNER_TODO_SOURCES, type PartnerTodoSources } from '../domain/partner-todo-sources.js';
import { derivativeUrls, imageBaseUrl } from '../domain/production-image.js';
import type { DescriptionDoc } from '../domain/description.js';
import type { EventSaleState, Genre, SaleReview } from '../domain/production.js';
import type { EventEditable } from '../domain/sale-ports.js';
import { sellerChangeOutcome, sellerChangeState, sellerChangeSummary, type SellerChangeOutcome, type SellerChangeState, type SellerChangeSummaryState, SellerProfileProblem, validateSellerChange, type SellerChangeRequestInput } from '../domain/seller-profile.js';
import { notFound } from './problems.js';
import { collectPartnerTodo, PartnerTodoMetrics } from './partner-todo.js';

export interface PartnerProductionPage {
  items: PartnerProductionSummary[];
  nextCursor: string | null;
}

export interface PartnerEventView {
  eventId: string;
  version: number;
  pending: boolean;
  openAt: string;
  lobbyMinutes: number;
  entryOpensAt: string | null;
  startsAt: string;
  endsAt: string;
  reentryAllowed: boolean;
  lobbyShuffle: boolean;
  openBatch: boolean;
  seatAssignment: 'PICK' | 'AUTO';
  perPersonLimit: number;
  virtualAccountAllowed: boolean;
  /** 승인을 기다리는 고침(공개된 값과 다른 칸만) */
  pendingChange: PendingChangeView | null;
  status: string;
  saleStatus: EventSaleState | null;
  soldPercent: number | null;
  entryClosedAt: string | null;
}

type PendingTimeField = 'openAt' | 'entryOpensAt' | 'startsAt' | 'endsAt';
type PendingChangeView = Partial<Omit<EventEditable, PendingTimeField>> & Partial<Record<Exclude<PendingTimeField, 'entryOpensAt'>, string>> & { entryOpensAt?: string | null };

export interface PartnerImage {
  imageId: string;
  kind: 'POSTER' | 'DETAIL';
  alt: string;
  order: number;
  width: number;
  height: number;
  version: number;
  url: string;
  derivatives: Record<string, string>;
  takenDownAt: string | null;
}

export interface PartnerProductionDetail {
  productionId: string;
  version: number;
  title: string;
  genre: string;
  ageRating: string | null;
  runningMinutes: number | null;
  place: { placeId: string; name: string } | null;
  requestedPlace: { name: string; address: string } | null;
  artists: { artistId: string | null; name: string }[];
  aliases: string[];
  description: DescriptionDoc | null;
  kopisFields: { producer: string | null; notice: string | null };
  saleReview: SaleReview;
  hasApprovalHistory: boolean;
  saleApprovedAt: string | null;
  rejectionReason: string | null;
  suspensionReasonCode: string | null;
  hasPendingRevision: boolean;
  pendingRevisionFields: string[];
  progressStage: string;
  images: PartnerImage[];
  events: PartnerEventView[];
}

export interface PartnerTodoSummary {
  asOf: string;
  rejectedSaleReviewCount: number | null;
  settlementDisputeDueCount: number | null;
  settlementDisputeEarliestDueAt: string | null;
  openGateFlagCount: number | null;
  pendingStaffInvitationCount: number | null;
}

export interface PartnerSellerProfile {
  seller: {
    legalName: string;
    representative: string | null;
    address: string | null;
    phone: string | null;
    email: string | null;
    businessRegNo: string | null;
    mailOrderReportNo: string | null;
    /** 정본 SellerInfo.exemptionBasis는 optional string(nullable 아님). 없으면 칸을 뺀다(RV-03). */
    exemptionBasis?: string;
  };
  verifiedAt: string | null;
  pendingChange: SellerChangeState | null;
  /** 검토 중 요청의 바꿀 값·근거 서류 참조(F-07-9). 없으면 null */
  pendingSellerChange: SellerChangeSummaryState | null;
  /** 가장 최근 요청의 결과. 검토 중이거나 결정된 요청이 없으면 null(ADR-0460) */
  lastDecision: SellerChangeOutcome | null;
}

/** 시각 칸을 ISO 글로 바꾼다 */
const pendingChangeView = (change: Partial<EventEditable>): PendingChangeView =>
  Object.fromEntries(Object.entries(change).map(([field, value]) => [field, value instanceof Date ? value.toISOString() : value]));

@Injectable()
export class PartnerHomeRead {
  readonly #todoMetrics = new PartnerTodoMetrics();

  constructor(
    @Inject(CATALOG_REPOSITORY) private readonly repo: CatalogRepository,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(IMAGE_ORIGIN) private readonly imageOrigin: string,
    /** 할 일 카드 원천 셋(F-07-12-todo). 없는 조립은 세 칸이 늘 null이다(PH-08) */
    @Optional() @Inject(PARTNER_TODO_SOURCES) private readonly todoSources?: PartnerTodoSources,
    @Optional() @Inject(METRICS_REGISTRY) registry?: Registry,
    /** 없는 조립은 판매율이 늘 null이다 */
    @Optional() @Inject(SOLD_PERCENTS) private readonly soldPercents?: SoldPercents,
  ) {
    if (registry) this.#todoMetrics.register(registry);
  }

  async list(tenantId: string, q: PartnerProductionQuery): Promise<PartnerProductionPage> {
    if (q.from !== undefined && q.to !== undefined && q.from > q.to) throw new RequestValidationError('from이 to보다 늦다');
    const rows = (await this.repo.partnerProductions(tenantId)).filter((r) => matchesPartnerQuery(r, q)).sort(comparePartnerRows);
    let start = 0;
    if (q.cursor !== undefined) {
      const cursor = decodePartnerCursor(q.cursor);
      if (!cursor) throw new RequestValidationError('모양이 틀린 커서');
      const first = rows.findIndex((r) => afterPartnerCursor(r, cursor));
      start = first < 0 ? rows.length : first;
    }
    const page = rows.slice(start, start + q.limit);
    const last = page[page.length - 1];
    return {
      items: page.map((r) => this.#summary(r)),
      nextCursor: rows.length > start + page.length && last ? encodePartnerCursor(last) : null,
    };
  }

  /** 할 일 카드. 반려 공연 수는 저장소가, 나머지 세 칸은 원천 서비스가 답한다(원천이 답하지 않은 칸은 null, ADR-0506 결정 3) */
  async todo(tenantId: string): Promise<PartnerTodoSummary> {
    const now = this.clock.now();
    const sources = this.todoSources;
    const [own, fromSources] = await Promise.all([
      this.repo.partnerTodo(tenantId),
      sources ? collectPartnerTodo(sources, tenantId, this.repo.partnerTodoEventIds(tenantId, new Date(now)), this.#todoMetrics) : undefined,
    ]);
    const t = fromSources ? { ...own, ...fromSources } : own;
    return {
      asOf: new Date(now).toISOString(),
      rejectedSaleReviewCount: t.rejectedSaleReviewCount,
      settlementDisputeDueCount: t.settlementDisputeDueCount,
      settlementDisputeEarliestDueAt: t.settlementDisputeEarliestDueAt?.toISOString() ?? null,
      openGateFlagCount: t.openGateFlagCount,
      pendingStaffInvitationCount: t.pendingStaffInvitationCount,
    };
  }

  async detail(productionId: string, tenantId: string): Promise<PartnerProductionDetail | undefined> {
    const s = await this.repo.partnerProduction(productionId, tenantId);
    if (!s) return undefined;
    const p = s.production;
    const nowMs = this.clock.now();
    const onceOnSale = p.saleApprovedAt === null ? [] : s.events.filter((e) => !e.pending && e.status !== 'CANCELLED' && e.openAt.getTime() <= nowMs).map((e) => e.eventId);
    const soldPercents = onceOnSale.length > 0 ? await this.soldPercents?.of(onceOnSale) : undefined;
    const requestedPlace = (() => {
      const r = p.requestedPlace as { name?: unknown; address?: unknown } | null | undefined;
      return r && typeof r.name === 'string' && typeof r.address === 'string' ? { name: r.name, address: r.address } : null;
    })();
    return {
      productionId: p.id,
      version: p.version ?? 1,
      title: p.title,
      genre: p.genre,
      ageRating: s.production.ageRating ?? null,
      runningMinutes: s.production.runningMinutes ?? null,
      place: s.place ? { placeId: s.place.id, name: s.place.name } : null,
      requestedPlace,
      artists: s.artists,
      aliases: s.aliases,
      description: p.descriptionDoc,
      kopisFields: { producer: p.kopisFields?.producer ?? null, notice: p.kopisFields?.notice ?? null },
      saleReview: p.saleReview,
      hasApprovalHistory: p.saleApprovedAt !== null,
      saleApprovedAt: p.saleApprovedAt?.toISOString() ?? null,
      rejectionReason: p.rejectionReason ?? null,
      suspensionReasonCode: p.suspensionReasonCode ?? null,
      hasPendingRevision: s.hasPendingRevision,
      pendingRevisionFields: s.pendingRevisionFields,
      progressStage: progressStageOf({ saleReview: p.saleReview, saleApprovedAt: p.saleApprovedAt, events: s.events }, new Date(nowMs)),
      images: s.images.map((i) => ({
        imageId: i.id,
        kind: i.kind,
        alt: i.alt,
        order: i.order,
        width: i.width,
        height: i.height,
        version: i.version,
        url: imageBaseUrl(this.imageOrigin, i.id),
        derivatives: i.isPrivate ? {} : derivativeUrls(this.imageOrigin, i.id, i.width),
        takenDownAt: i.takenDownAt?.toISOString() ?? null,
      })),
      events: s.events.map((e) => ({
        eventId: e.eventId,
        version: e.version,
        pending: e.pending,
        openAt: e.openAt.toISOString(),
        lobbyMinutes: e.lobbyMinutes,
        entryOpensAt: e.entryOpensAt?.toISOString() ?? null,
        startsAt: e.startsAt.toISOString(),
        endsAt: e.endsAt.toISOString(),
        reentryAllowed: e.reentryAllowed,
        lobbyShuffle: e.lobbyShuffle,
        openBatch: e.openBatch,
        seatAssignment: e.seatAssignment,
        perPersonLimit: e.perPersonLimit,
        virtualAccountAllowed: e.virtualAccountAllowed,
        pendingChange: e.pendingChange && pendingChangeView(e.pendingChange),
        status: e.status,
        saleStatus: e.saleStatus,
        soldPercent: soldPercents?.get(e.eventId) ?? null,
        entryClosedAt: e.entryClosedAt?.toISOString() ?? null,
      })),
    };
  }

  async seller(tenantId: string): Promise<PartnerSellerProfile | undefined> {
    const s = await this.repo.partnerSeller(tenantId);
    if (!s) return undefined;
    // null·빈 문자열은 '면제 근거 미기재'로 보고 칸을 뺀다. ''를 실으면 '면제 근거 없음'과 섞인다(RV-03).
    const exemptionBasis = s.seller.exemptionBasis?.trim();
    return {
      seller: {
        legalName: s.seller.legalName,
        representative: s.seller.representative,
        address: s.seller.address,
        phone: s.seller.phone,
        email: s.seller.email,
        businessRegNo: s.seller.businessRegNo,
        mailOrderReportNo: s.seller.mailOrderReportNo,
        ...(exemptionBasis ? { exemptionBasis } : {}),
      },
      verifiedAt: s.verifiedAt?.toISOString() ?? null,
      pendingChange: s.pendingChange ? sellerChangeState(s.pendingChange.id, s.pendingChange.changes, s.pendingChange.status, s.pendingChange.requestedAt) : null,
      pendingSellerChange: s.pendingChange ? sellerChangeSummary(s.pendingChange.id, s.pendingChange.changes, s.pendingChange.status, s.pendingChange.requestedAt) : null,
      lastDecision: s.lastChange ? sellerChangeOutcome(s.lastChange) : null,
    };
  }

  /**
   * 판매자 정보 변경 요청. 소속 파트너 행이 없으면 404, 검토 중 요청이 있으면 409다.
   * 형식·같은 값 검사는 지금 행을 읽어 여기서 하고, 저장은 저장소가 검토 중 요청과 한 트랜잭션에 쓴다.
   */
  async requestSellerChange(tenantId: string, accountId: string, input: SellerChangeRequestInput, once?: IdempotencyRequest | undefined): Promise<SellerChangeState> {
    const current = await this.repo.partnerSeller(tenantId);
    if (!current) throw notFound();
    let checked: ReturnType<typeof validateSellerChange>;
    try {
      checked = validateSellerChange(input, current.seller);
    } catch (e) {
      if (e instanceof SellerProfileProblem) throw new ProblemError({ type: e.type, status: e.status, title: e.title, ...(e.detail !== undefined ? { detail: e.detail } : {}) });
      throw e;
    }
    const requestId = uuidv7(this.clock);
    const now = new Date(this.clock.now());
    const out = await this.repo.requestSellerChange({ tenantId, requestId, stored: checked.stored, now, ...(once ? { once } : {}) });
    if (out === 'not-found') throw notFound();
    if (out === 'pending') throw new ProblemError({ type: 'seller-change-pending', status: 409, title: '이미 검토 중인 변경 요청이 있습니다' });
    return sellerChangeState(out.pending.id, out.pending.changes, out.pending.status, out.pending.requestedAt);
  }

  #summary(r: PartnerProductionSummaryRow): PartnerProductionSummary {
    const saleStatus = summarySaleStatus(
      { saleReview: r.saleReview, saleApprovedAt: r.hasApprovalHistory ? new Date(0) : null },
      r.saleStates,
    );
    return {
      productionId: r.productionId,
      title: r.title,
      eventCount: r.eventCount,
      saleReview: r.saleReview,
      hasApprovalHistory: r.hasApprovalHistory,
      rejectionReason: r.rejectionReason,
      suspensionReasonCode: r.suspensionReasonCode,
      ...(r.firstOpenAt !== null ? { firstOpenAt: r.firstOpenAt.toISOString() } : {}),
      saleStatus,
      pgPrimary: null,
      payoutHoldReason: null,
    };
  }
}
