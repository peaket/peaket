// 모듈 조립 파일: 포트에 어댑터를 묶는다(층 규칙의 밖. 모든 층을 가져온다).
import { type DynamicModule, type MiddlewareConsumer, Module, type NestModule, type Provider, RequestMethod } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { type Clock, type Database, DATABASE, INTERNAL_TOKEN, LogPseudonymizer, PLATFORM_LOGGER, CLOCK, type PlatformLogger } from '@peaket/platform';
import { openSubscriberCounter } from './adapters/db/drizzle-open-subscribers.js';
import { ChangeEventScale } from './application/change-event-scale.js';
import { GetDemandInputs } from './application/demand-inputs.js';
import { DEMAND_SUBSCRIBER_SOURCE, type DemandSubscriberSource } from './domain/demand-ports.js';
import { InternalDemandInputsController } from './inbound/internal-demand-inputs.controller.js';
import { OpsEventController } from './inbound/ops-event.controller.js';
import { OpsArtistController, OpsPlaceController, OpsProductionAliasController } from './inbound/ops-catalog.controller.js';
import { OpsCatalog } from './application/ops-catalog.js';
import { OPS_CATALOG_STORE } from './domain/ops-catalog-ports.js';
import { DrizzleOpsCatalog } from './adapters/db/drizzle-ops-catalog.js';
import { DrizzleOpsEventList } from './adapters/db/drizzle-ops-event-list.js';
import { MemoryOpsEventList } from './adapters/memory-ops-event-list.js';
import { ListOpsEvents } from './application/list-ops-events.js';
import { OPS_EVENT_LIST_STORE } from './domain/ops-event-list.js';
import { inlineCpuTasks } from './adapters/cpu-tasks.js';
import { CPU_TASKS, type CpuTasks } from './domain/cpu-tasks.js';
import { LogCdnInvalidation, MemoryCdnInvalidation, unavailableImageProcessing, unavailableSeatmapParser } from './adapters/cdn-invalidation.js';
import { DrizzleCatalogRepository, PARTNER_DATABASE } from './adapters/db/drizzle-catalog-repository.js';
import { DrizzleDisplayImageHolds } from './adapters/db/drizzle-display-image-holds.js';
import { DrizzleProductionImageModeration, DrizzleProductionImagePlacement } from './adapters/db/drizzle-production-image-moderation.js';
import { DrizzleProductionMedia } from './adapters/db/drizzle-production-media.js';
import { DrizzleSaleStore } from './adapters/db/drizzle-sale-store.js';
import { DrizzleSeatmapLayoutStore } from './adapters/db/drizzle-seatmap-layout.js';
import { DrizzleSearchIndex } from './adapters/db/drizzle-search-index.js';
import { MemoryImageObjectStore } from './adapters/image-store.js';
import { DrizzleImageJobStore } from './adapters/db/drizzle-image-jobs.js';
import { MemoryImageJobStore } from './adapters/memory-image-jobs.js';
import { BannerUploads } from './application/banner-uploads.js';
import { BannerUploadController } from './inbound/banner-upload.controller.js';
import { IMAGE_JOB_STORE, type ImageJobStore } from './domain/image-job.js';
import { MemoryCatalogRepository, MemoryDisplayImageHolds, MemoryProductionMedia } from './adapters/memory-catalog-repository.js';
import { MemorySaleStore } from './adapters/memory-sale-store.js';
import { MemorySeatmapLayoutStore } from './adapters/memory-seatmap-layout.js';
import { MemorySearchDictionarySource, MemorySearchIndex } from './adapters/memory-search-index.js';
import { DrizzleSearchReadModel } from './adapters/db/drizzle-search-read-model.js';
import { EmptyTemplateCatalog } from './adapters/static-template-catalog.js';
import { MemoryPublicFileStore } from './adapters/public-file-store.js';
import { DatabaseProductionSearchSync, NoopProductionSearchSync } from './adapters/production-search-sync.js';
import { MemorySaleEligibilityCopy, unavailableMemberCodes } from './adapters/sale-eligibility-copy.js';
import { HmacSaleEligibilityFileMac } from './adapters/sale-eligibility-file-mac.js';
import { AddProductionEvent } from './application/add-production-event.js';
import { CreateProduction } from './application/create-production.js';
import { DeleteProduction } from './application/delete-production.js';
import { FirstSeatmap } from './application/first-seatmap.js';
import { FanSaleEligibility } from './application/fan-sale-eligibility.js';
import { FanFilePublisher } from './application/fan-file-publisher.js';
import { GetEventSummary } from './application/get-event-summary.js';
import { ImportSeatmap } from './application/import-seatmap.js';
import { PartnerDirectory } from './application/partner-directory.js';
import { PartnerHomeRead } from './application/partner-home.js';
import { PartnerHomeController } from './inbound/partner-home.controller.js';
import { ProductionImages } from './application/production-images.js';
import { SaleEligibilityLists } from './application/sale-eligibility-lists.js';
import { SalePolicies } from './application/sale-policy.js';
import { SearchCatalog } from './application/search.js';
import { ApproveSaleReview } from './application/approve-sale-review.js';
import { PublishApprovedLayout } from './application/publish-approved-layout.js';
import { ChangeSaleSuspension } from './application/change-sale-suspension.js';
import { PublishSaleConfigs } from './application/publish-sale-configs.js';
import { RejectSaleReview } from './application/reject-sale-review.js';
import { OpsSaleReviewController } from './inbound/ops-sale-review.controller.js';
import { OPS_DATABASE, SALE_CONFIG_FACTS, SALE_CONFIG_READER, SALE_CONFIG_STORE, ENTRY_CLOSED_STORE, type SaleConfigStore } from './domain/sale-config-ports.js';
import { SALE_OPEN, type SaleOpen } from './domain/sale-open-port.js';
import { PG_ASSIGNMENT_PUBLISHER, UNWIRED_PG_ASSIGNMENT_PUBLISHER, type PgAssignmentPublisher } from './domain/pg-assignment-publisher.js';
import { SALE_REOPEN, type SaleReopenPort } from './domain/sale-reopen.js';
import { PAYOUT_REGISTRATION, type PayoutRegistrationPort } from './domain/payout-registration-port.js';
import { UnavailablePayoutRegistration } from './adapters/http-payout-registration.js';
import { MemorySaleOpen } from './adapters/http-purchase-sale-open.js';
import { SCALE_CHANGE_REAUTH, type ScaleChangeReauth } from './domain/scale-change-reauth.js';
import { UnwiredScaleChangeReauth } from './adapters/jwks-scale-change-reauth.js';
import { SALE_CONFIG_METRICS, SaleConfigMetrics } from './application/sale-config-metrics.js';
import { OpsSaleReviews, RequestSaleReview } from './application/request-sale-review.js';
import { PartnerSaleReviewController } from './inbound/partner-sale-review.controller.js';
import { DrizzleSaleConfigReader, DrizzleSaleConfigStore } from './adapters/db/drizzle-sale-config-store.js';
import { DrizzleEntryClosedStore } from './adapters/db/drizzle-entry-closed-store.js';
import { MemoryEntryClosedStore } from './adapters/memory-entry-closed-store.js';
import { MemorySaleConfigStore } from './adapters/memory-sale-config-store.js';
import { DrizzleSeatLayoutReader } from './adapters/db/drizzle-seat-layout-reader.js';
import { NoopSaleConfigFacts } from './adapters/noop-sale-config-facts.js';
import { NoopSeatLayoutReader } from './adapters/noop-seat-layout-reader.js';
import { SEAT_LAYOUT_READER } from './domain/purchase-seat-layout.js';
import { DrizzleSaleConfigFacts } from './adapters/db/drizzle-sale-config-facts.js';
import { SeatmapLayoutFileController } from './inbound/seatmap-layout-file.controller.js';
import { SeatmapLayouts } from './application/seatmap-layouts.js';
import { SEATMAP_TEMPLATES, SeatmapTemplates } from './application/seatmap-templates.js';
import { UpdateProduction } from './application/update-production.js';
import { UpdateProductionEvent } from './application/update-production-event.js';
import { ChangeEntryPolicy } from './application/change-entry-policy.js';
import { Wishes } from './application/wish.js';
import { WishLifecycle } from './application/wish-lifecycle.js';
import {
  CDN_INVALIDATION,
  type CdnInvalidation,
  IMAGE_OBJECT_STORE,
  IMAGE_ORIGIN,
  IMAGE_PROCESSING,
  type ImageObjectStore,
  type ImageProcessing,
  PARTNER_PRODUCTION_MEDIA,
  SEATMAP_PARSER,
  type SeatmapParser,
} from './domain/media-ports.js';
import { DISPLAY_IMAGE_HOLDS } from './domain/display-image-hold.js';
import { PRODUCTION_IMAGE_MODERATION_STORE, PRODUCTION_IMAGE_PLACEMENT } from './domain/production-image-moderation.js';
import { ModerateProductionImage } from './application/moderate-production-image.js';
import { PlaceProductionImages } from './application/place-production-images.js';
import { OpsProductionImageController, OpsProductionImageModerationController } from './inbound/ops-production-image.controller.js';
import { LOG_PSEUDONYM, type LogPseudonym, MEMBER_CODE_DIRECTORY, type MemberCodeDirectory, SALE_ELIGIBILITY_COPY, SALE_ELIGIBILITY_FILE_MAC, SALE_ELIGIBILITY_METRICS, type SaleEligibilityCopy, type SaleEligibilityFileMac } from './domain/eligibility-ports.js';
import { SaleEligibilityMetrics } from './application/sale-eligibility-metrics.js';
import { AssignEventPg } from './application/assign-event-pg.js';
import { CATALOG_REPOSITORY } from './domain/ports.js';
import { SEARCH_DICTIONARY, SEARCH_DICTIONARY_SOURCE, SEARCH_INDEX, SEARCH_READ_MODEL_SYNC, PRODUCTION_SEARCH_SYNC, type SearchDictionarySource, SuggestionDictionary } from './domain/search.js';
import type { TemplateCatalog } from './domain/seatmap-templates.js';
import { OPS_SALE_STORE, SALE_STORE } from './domain/sale-ports.js';
import { PG_DEFAULTS, type PgDefaults } from './domain/sale-approval.js';
import { SALE_SUSPENSION_STORE } from './domain/sale-suspension.js';
import { SALE_SUSPENSION_PENDING, type SaleSuspensionPendingLookup } from './domain/sale-suspension-port.js';
import { DrizzleSaleSuspensionStore } from './adapters/db/drizzle-sale-suspension-store.js';
import { InternalSaleSuspensionController } from './inbound/internal-sale-suspension.controller.js';
import { DrizzlePromoterStore } from './adapters/db/drizzle-promoter-store.js';
import { MemoryPromoterStore } from './adapters/memory-promoter-store.js';
import { MemoryOpsApprovals, UnavailableOpsApprovals } from './adapters/http-ops-approvals.js';
import { OPS_APPROVAL_CLIENT, PROMOTER_STORE, SELLER_CHANGE_AUDIT_SINK, type OpsApprovalClient, type SellerChangeAuditSink } from './domain/promoter-ports.js';
import { ApplyContractApproval, Promoters } from './application/promoters.js';
import { SellerChangeAudits } from './application/seller-change-audits.js';
import { ScaleChangeAudits } from './application/scale-change-audits.js';
import { DrizzleExtraOpenAuditStore, DrizzleOpenDelayAuditStore, DrizzleScaleChangeAuditStore } from './adapters/db/drizzle-event-audit-store.js';
import { MemoryExtraOpenAuditStore, MemoryOpenDelayAuditStore, MemoryScaleChangeAuditStore } from './adapters/memory-event-audit-store.js';
import { DelayEventOpen } from './application/delay-event-open.js';
import { OpenDelayAudits } from './application/open-delay-audits.js';
import { OPEN_DELAY_AUDIT_STORE } from './domain/open-delay.js';
import { ApplyExtraOpen } from './application/apply-extra-open.js';
import { CancelExtraOpenByOps } from './application/cancel-extra-open.js';
import { ExtraOpenAudits } from './application/extra-open-audits.js';
import { ExtraOpens } from './application/extra-opens.js';
import { EXTRA_OPEN_AUDIT_STORE } from './domain/extra-open.js';
import { PartnerExtraOpenController } from './inbound/partner-extra-open.controller.js';
import { SCALE_CHANGE_AUDIT_STORE } from './domain/scale-change-audit.js';
import { UnconfiguredSellerChangeAuditSink } from './adapters/http-seller-change-audit.js';
import { OpsPromoterController } from './inbound/ops-promoter.controller.js';
import { InternalPromoterController } from './inbound/internal-promoter.controller.js';
import { PUBLIC_FILE_STORE, type PublicFileStore, PUBLISH_LIMITS, type PublishLimits, SEATMAP_LAYOUT_STORE } from './domain/seatmap-ports.js';
import { EventSummaryController } from './inbound/event-summary.controller.js';
import { InternalSaleConfigController } from './inbound/internal-sale-config.controller.js';
import { InternalSeatLayoutController } from './inbound/internal-seat-layout.controller.js';
import { InternalEntryClosedController } from './inbound/internal-entry-closed.controller.js';
import { InternalEventStatusController } from './inbound/internal-event-status.controller.js';
import { InternalEventPgAssignmentController } from './inbound/internal-event-pg-assignment.controller.js';
import { EVENT_PG_ASSIGNMENT_STORE, type EventPgAssignmentStore } from './domain/event-pg-assignment.js';
import { DrizzleEventPgAssignmentStore } from './adapters/db/drizzle-event-pg-assignment-store.js';
import { MemoryEventPgAssignmentStore } from './adapters/memory-event-pg-assignment-store.js';
import { ApplyEventCancellationStatus } from './application/apply-event-cancellation-status.js';
import { DrizzleEventStatusStore } from './adapters/db/drizzle-event-status-store.js';
import { EVENT_STATUS_STORE } from './domain/event-cancellation-status.js';
import { PartnerDirectoryController } from './inbound/partner-directory.controller.js';
import { PartnerEventController } from './inbound/partner-event.controller.js';
import { PartnerDraftController, PartnerProductionDraftImageController } from './inbound/partner-draft.controller.js';
import { PartnerDrafts } from './application/partner-drafts.js';
import { PARTNER_DRAFT_STORE } from './domain/partner-draft.js';
import { DrizzlePartnerDraftStore } from './adapters/db/drizzle-partner-draft-store.js';
import { MemoryPartnerDraftStore } from './adapters/memory-partner-draft-store.js';
import { PartnerDraftSeatmapImportController, PartnerMediaController } from './inbound/partner-media.controller.js';
import { PartnerProductionController } from './inbound/partner-production.controller.js';
import { PartnerSaleEligibilityController } from './inbound/partner-sale-eligibility.controller.js';
import { PartnerSalePolicyController } from './inbound/partner-sale-policy.controller.js';
import { PartnerSeatmapController } from './inbound/partner-seatmap.controller.js';
import { PartnerSeatmapTemplatesController } from './inbound/partner-seatmap-templates.controller.js';
import { SearchController } from './inbound/search.controller.js';
import { OpsSearchQualityController } from './inbound/ops-search-quality.controller.js';
import { ZeroQueryRecorder, ZeroQueryReport } from './application/zero-queries.js';
import { ZERO_QUERY_STORE } from './domain/zero-queries.js';
import { MemoryZeroQueryStore } from './adapters/memory-zero-query-store.js';
import { DrizzleZeroQueryStore } from './adapters/db/drizzle-zero-query-store.js';
import { WishController } from './inbound/wish.controller.js';
import { HomeController } from './inbound/home.controller.js';
import { InternalHomeCacheController } from './inbound/internal-home-cache.controller.js';
import { HomeFeed } from './application/home-feed.js';
import { HomeCacheInvalidator } from './application/home-cache.js';
import { HomeFeedMetrics, HOME_FEED_METRICS } from './application/home-feed-metrics.js';
import { SOLD_PERCENTS, type SoldPercents } from './domain/sold-percents.js';
import { PARTNER_TODO_SOURCES, type PartnerTodoSources } from './domain/partner-todo-sources.js';
import { PublishHomeLayout } from './application/publish-home-layout.js';
import { HOME_BANNER_IMAGES, HOME_FEED_SOURCE, HOME_LAYOUT_APPROVALS, HOME_LAYOUT_STORE, type HomeBannerImages, type HomeLayoutProductionApprovals, type HomeLayoutStore, type HomeMemoryWiring } from './domain/home-ports.js';
import { NEXT_CACHE_INVALIDATOR } from './domain/next-cache-ports.js';
import { MemoryHomeFeedSource } from './adapters/memory-home-feed-source.js';
import { MemoryHomeLayoutPublisher } from './adapters/memory-home-layout-publisher.js';
import { MemoryPartnerInboxStore, type PartnerInboxSignals } from '../notify/index.js';
import { DrizzleHomeFeedSource } from './adapters/db/drizzle-home-feed-source.js';
import { DrizzleHomeBannerImages, DrizzleHomeLayoutApprovals, DrizzleHomeLayoutStore } from './adapters/db/drizzle-home-layout-publish.js';
import { HttpNextCacheInvalidator } from './adapters/http-next-cache.js';

/** 이미지·좌석맵 가져오기의 바깥 잇기(ADR-0257). 운영은 모두 정한다(없으면 시작하지 않는다, main.ts) */
export interface MediaWiring {
  /** 이미지 출처(PEAKET_IMAGE_BASE_URL) */
  imageOrigin: string;
  processing: ImageProcessing;
  store: ImageObjectStore;
  /** 이미지 작업 원장(메모리 시험이 홈 배너 두 단계 올리기를 같은 표로 볼 때). DB 조립은 DB 표를 쓴다 */
  imageJobs?: ImageJobStore;
  seatmap: SeatmapParser;
  /** 이벤트 루프를 오래 막는 계산(ADR-0622). 없으면 그 자리에서 계산한다 */
  cpuTasks?: CpuTasks;
  /** 없으면 기록만 하는 어댑터(실제 CDN 어댑터는 배포 단계) */
  cdn?: CdnInvalidation;
  /** 팬 좌석맵 파일을 두는 곳(ADR-0260 결정 6, 개발은 PEAKET_PUBLIC_FILE_DIR 로컬 폴더, S3는 HOT-200) */
  publicFiles: PublicFileStore;
  /** 게시의 동시 쓰기 수·전체 시한. 없으면 8개·20초 [가정] */
  publishLimits?: PublishLimits;
  /** 판매 자격 명단의 회원 코드 변환(identity MemberCodeService, ADR-0261 결정 6). 메모리 시험에서 없으면 늘 503 */
  memberCodes: MemberCodeDirectory;
  /** 판매 자격 명단 사본 넘기기(ADR-0261 결정 9). 운영은 쓰는 쪽이 정해질 때까지 늘 실패하는 어댑터. 메모리 시험에서 없으면 기록하는 어댑터 */
  eligibilityCopy: SaleEligibilityCopy;
  /** 좌석맵 템플릿 정적 카탈로그(ADR-0066). 없으면 빈 목록이다 */
  templates?: TemplateCatalog;
  /** 감사 줄의 로그 가명(서비스와 같은 PEAKET_LOG_PSEUDONYM_KEY로 만든 것, main.ts). 없으면 프로세스마다 무작위 키 */
  pseudonym?: LogPseudonym;
  /** 명단 파일의 확인 값(PEAKET_SALE_ELIGIBILITY_FILE_KEY, main.ts, ADR-0471). 없으면 프로세스마다 무작위 키 */
  eligibilityFileMac?: SaleEligibilityFileMac;
  /** 판매 자격 명단 운영 지표(서비스 등록부에 다는 것은 main.ts). 없으면 등록하지 않은 묶음 */
  eligibilityMetrics?: SaleEligibilityMetrics;
  /** 수요 예측 입력의 구독 수 원천(ADR-0416 결정 2). DB 조립은 오픈 알림 신청을 세고, 메모리는 없으면 0이다 */
  demandSource?: DemandSubscriberSource;
}

/** 시험 기본값: 처리·해석 작업을 잇지 않았으면 늘 503(조용히 통과시키지 않는다) */
const MEMORY_IMAGE_ORIGIN = 'https://img.peaket.test';

function mediaProviders(m: Partial<MediaWiring>, memory: boolean): Provider[] {
  return [
    { provide: IMAGE_ORIGIN, useValue: m.imageOrigin ?? MEMORY_IMAGE_ORIGIN },
    { provide: IMAGE_PROCESSING, useValue: m.processing ?? unavailableImageProcessing },
    { provide: IMAGE_OBJECT_STORE, useValue: m.store ?? new MemoryImageObjectStore() },
    { provide: SEATMAP_PARSER, useValue: m.seatmap ?? unavailableSeatmapParser },
    { provide: CPU_TASKS, useValue: m.cpuTasks ?? inlineCpuTasks },
    m.cdn ? { provide: CDN_INVALIDATION, useValue: m.cdn } : memory ? { provide: CDN_INVALIDATION, useValue: new MemoryCdnInvalidation() } : { provide: CDN_INVALIDATION, useClass: LogCdnInvalidation },
    { provide: PUBLIC_FILE_STORE, useValue: m.publicFiles ?? new MemoryPublicFileStore() },
    { provide: MEMBER_CODE_DIRECTORY, useValue: m.memberCodes ?? unavailableMemberCodes },
    { provide: SALE_ELIGIBILITY_COPY, useValue: m.eligibilityCopy ?? new MemorySaleEligibilityCopy() },
    { provide: LOG_PSEUDONYM, useValue: m.pseudonym ?? new LogPseudonymizer(randomBytes(32)) },
    { provide: SALE_ELIGIBILITY_FILE_MAC, useValue: m.eligibilityFileMac ?? new HmacSaleEligibilityFileMac(randomBytes(32)) },
    { provide: SALE_ELIGIBILITY_METRICS, useValue: m.eligibilityMetrics ?? new SaleEligibilityMetrics() },
    { provide: SEATMAP_TEMPLATES, useValue: m.templates ?? new EmptyTemplateCatalog() },
    ...(m.publishLimits ? [{ provide: PUBLISH_LIMITS, useValue: m.publishLimits }] : []),
  ];
}

/**
 * 좌석맵 불러오기·저장 응답은 성공·오류 모두 Cache-Control: no-store다(ADR-0260 결정 5, seat-hold ASVS 14.2.2). 처리기 앞의 인증 가드·본문 검사·본문 상한이
 * 내는 거절(401·400·413·429)도 포함해 요청이 처리기에 닿기 전에 머리를 단다. 판매 정책 규칙·판매 자격 명단·회차 고치기·팬별 판매 자격도 같다(ADR-0261 결정 2·5·6)
 */
const noStore = (_req: unknown, res: { setHeader(name: string, value: string): unknown }, next: () => void): void => {
  res.setHeader('cache-control', 'no-store');
  next();
};

/**
 * 검색 경로(`/v1/search`로 시작하는 모든 주소)는 먼저 no-store를 단다. 처리기가 200 JSON을 낼 때만 공개 캐시 머리로 바꾼다.
 * 그래서 정의 밖 경로(`/v1/search/x.css` 등)의 404와 400·503에는 공개 캐시 머리가 없다(캐시 기만 방지, ADR-0271 결정 10, catalog-review 14.2.5).
 * 홈 피드·홈 캐시·홈 배너 내부 올리기 경로도 같은 이유로 no-store다.
 */
const searchNoStore = (req: { url?: string; originalUrl?: string }, res: { setHeader(name: string, value: string): unknown }, next: () => void): void => {
  const url = req.originalUrl ?? req.url ?? '';
  if (url.startsWith('/v1/search') || url.startsWith('/v1/home') || url.startsWith('/internal/v1/home-cache') || url.startsWith('/internal/v1/banner-uploads')) res.setHeader('cache-control', 'no-store');
  next();
};

/** 검색 전용 연결 묶음(ADR-0271 결정 5). 없으면 앱 연결(DATABASE)을 쓴다(로컬·시험) */
export const SEARCH_DATABASE = Symbol('SEARCH_DATABASE');

/**
 * 웹 홈 캐시 무효화 어댑터. 생성자 기본값을 살리려고 factory로 만든다(값은 부를 때 환경에서 읽는다).
 * 값이 없으면 닫힌 대역이다(IR-03).
 */
const nextCacheProvider = {
  provide: NEXT_CACHE_INVALIDATOR,
  useFactory: (logger: PlatformLogger, metrics: HomeFeedMetrics) => new HttpNextCacheInvalidator(undefined, undefined, logger, metrics),
  inject: [PLATFORM_LOGGER, HOME_FEED_METRICS],
};

@Module({})
export class CatalogModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    const path = 'v1/partner/productions/:productionId/seatmap';
    const policy = 'v1/partner/productions/:productionId/sale-policy';
    const lists = 'v1/partner/productions/:productionId/sale-eligibility-lists';
    const templates = 'v1/partner/seatmap-templates';
    consumer
      .apply(noStore)
      .forRoutes(
        { path, method: RequestMethod.GET },
        { path, method: RequestMethod.PUT },
        { path, method: RequestMethod.POST },
        { path: 'v1/partner/drafts', method: RequestMethod.ALL },
        { path: 'v1/partner/drafts/:draftId', method: RequestMethod.ALL },
        { path: 'v1/partner/drafts/:draftId/images/:imageKey', method: RequestMethod.ALL },
        { path: templates, method: RequestMethod.GET },
        { path: templates + '/:templateId', method: RequestMethod.GET },
        { path: policy, method: RequestMethod.GET },
        { path: policy, method: RequestMethod.PUT },
        { path: lists, method: RequestMethod.GET },
        { path: lists, method: RequestMethod.POST },
        { path: lists + '/:listKey', method: RequestMethod.DELETE },
        { path: 'v1/partner/events/:eventId', method: RequestMethod.PATCH },
        { path: 'v1/partner/productions', method: RequestMethod.GET },
        { path: 'v1/partner/productions/:productionId', method: RequestMethod.GET },
        { path: 'v1/partner/productions/:productionId', method: RequestMethod.PATCH },
        { path: 'v1/partner/todo-summary', method: RequestMethod.GET },
        { path: 'v1/partner/seller-profile', method: RequestMethod.GET },
        { path: 'v1/events/:eventId/sale-eligibility', method: RequestMethod.GET },
        { path: 'internal/v1/events/:eventId/sale-config', method: RequestMethod.GET },
      );
    consumer.apply(searchNoStore).forRoutes({ path: '{*path}', method: RequestMethod.ALL });
  }

  /**
   * 저장소를 고른다. database면 DATABASE(databaseModule)가 함께 있어야 하고, 파트너 경로는 partnerDatabase로 접속한다(ADR-0241). memory는 시험이 채울 저장소를 넘길 수 있다.
   * media는 database면 꼭 넘기고, memory면 시험이 필요한 것만 넘긴다
   */
  static register(
    o:
      | {
          storage: 'database';
          partnerDatabase: Database;
          /** 파트너 알림함에 새로 생긴 알림을 세는 곳(ADR-0509). 없으면 세지 않는다 */
          partnerInboxSignals?: PartnerInboxSignals;
          opsDatabase?: Database;
          searchDatabase?: Database;
          media: MediaWiring;
          opsApprovals?: OpsApprovalClient;
          /** 판매 승인 사본을 DB와 대기열에 함께 쓰는 합성 저장소(BAT-616). 없으면 DB만 쓴다 */
          saleConfigStore?: SaleConfigStore;
          /** 판매 열기 클라이언트(BAT-616). 없으면 열기가 끝난 것으로 보는 메모리 어댑터(시험·직접 조립) */
          saleOpen?: SaleOpen;
          /** 판매 승인 부수 효과 지표(BAT-616). main.ts가 등록한다 */
          saleConfigMetrics?: SaleConfigMetrics;
          /** payment-svc 지급대행 등록(F-07-7). 없으면 둘 다 꺼짐(main.ts는 assemblePayoutRegistration으로 넘긴다) */
          payoutRegistration?: PayoutRegistrationPort;
          /** 판매 승인 때 회차에 고정할 플랫폼 기본 결제사(R-T19). 없으면 결제사 칸을 쓰지 않는다(시험 조립) */
          pgDefaults?: PgDefaults;
          /** 회차 결제사 지정을 payment에 보내는 포트(F-07-4). 없으면 건너뛴다(직접 조립한 시험) */
          pgAssignmentPublisher?: PgAssignmentPublisher;
          /** 재승인 뒤 오픈 전 회차의 판매 중지 표시를 푸는 포트(F-07-4). 없으면 건너뛴다(직접 조립한 시험) */
          saleReopen?: SaleReopenPort;
          /** 판매 중지·재개 승인 대기 조회(ops-svc 내부, F-07-4). 없으면 늘 false다(시험·로컬) */
          saleSuspensions?: SaleSuspensionPendingLookup;
          /** 판매자 정보 결정의 ops 감사 받기(F-07-9-audit). 없으면 늘 일시 실패(행은 미전송으로 남는다) */
          sellerChangeAuditSink?: SellerChangeAuditSink;
          /** 규모 올리기 간격 예외의 commander 재인증 확인기(ADR-0078 결정 1). 없으면 간격 예외는 늘 403이다 */
          scaleChangeReauth?: ScaleChangeReauth;
          /** 파트너 홈 할 일 카드의 원천 셋(F-07-12-todo, ADR-0506). 없으면 세 칸이 늘 null이다 */
          partnerTodoSources?: PartnerTodoSources;
          /** 공연 개요의 판매율(ADR-0713). 없으면 늘 null이다 */
          soldPercents?: SoldPercents;
        }
      | {
          storage: 'memory';
          repository?: MemoryCatalogRepository;
          /** notify와 함께 쓰는 파트너 알림함(ADR-0509). 없으면 이 모듈만 쓰는 새것 */
          partnerInbox?: MemoryPartnerInboxStore;
          media?: Partial<MediaWiring>;
          saleConfigs?: SaleConfigStore;
          opsApprovals?: OpsApprovalClient;
          saleOpen?: SaleOpen;
          saleConfigMetrics?: SaleConfigMetrics;
          payoutRegistration?: PayoutRegistrationPort;
          pgDefaults?: PgDefaults;
          pgAssignmentPublisher?: PgAssignmentPublisher;
          saleSuspensions?: SaleSuspensionPendingLookup;
          eventPgAssignments?: EventPgAssignmentStore;
          saleReopen?: SaleReopenPort;
          home?: HomeMemoryWiring;
          /** 시험이 넘기는 ops 감사 받기 대역(F-07-9-audit). 없으면 늘 일시 실패 */
          sellerChangeAuditSink?: SellerChangeAuditSink;
          /** 규모 올리기 간격 예외의 commander 재인증 확인기(ADR-0078 결정 1). 없으면 간격 예외는 늘 403이다 */
          scaleChangeReauth?: ScaleChangeReauth;
          /** 파트너 홈 할 일 카드의 원천 셋(F-07-12-todo, ADR-0506). 없으면 세 칸이 늘 null이다 */
          partnerTodoSources?: PartnerTodoSources;
          /** 공연 개요의 판매율(ADR-0713). 없으면 늘 null이다 */
          soldPercents?: SoldPercents;
        },
  ): DynamicModule {
    const shared = [ListOpsEvents, ScaleChangeAudits, OpenDelayAudits, DelayEventOpen, ExtraOpenAudits, ApplyExtraOpen, ExtraOpens, CancelExtraOpenByOps, GetEventSummary, CreateProduction, FirstSeatmap, AddProductionEvent, UpdateProduction, Wishes, WishLifecycle, PartnerDirectory, ProductionImages, ImportSeatmap, PartnerDrafts, FanFilePublisher, SeatmapLayouts, SeatmapTemplates, SalePolicies, UpdateProductionEvent, DeleteProduction, ChangeEntryPolicy, SaleEligibilityLists, FanSaleEligibility, SearchCatalog, PublishSaleConfigs, PublishApprovedLayout, ApproveSaleReview, AssignEventPg, RejectSaleReview, GetDemandInputs, ChangeEventScale, Promoters, ApplyContractApproval, SellerChangeAudits, RequestSaleReview, OpsSaleReviews, OpsCatalog, PartnerHomeRead, HomeFeed, HomeCacheInvalidator, HomeFeedMetrics, { provide: HOME_FEED_METRICS, useExisting: HomeFeedMetrics }, ZeroQueryRecorder, ZeroQueryReport];
    const controllers = [EventSummaryController, SeatmapLayoutFileController, PartnerProductionController, PartnerSaleReviewController, PartnerExtraOpenController, PartnerDirectoryController, WishController, PartnerDraftController, PartnerProductionDraftImageController, PartnerDraftSeatmapImportController, PartnerMediaController, PartnerSeatmapController, PartnerSeatmapTemplatesController, PartnerSalePolicyController, PartnerSaleEligibilityController, PartnerEventController, SearchController, OpsSaleReviewController, OpsArtistController, OpsPlaceController, OpsProductionAliasController, InternalSaleConfigController, InternalSeatLayoutController, InternalDemandInputsController, InternalEntryClosedController, InternalEventPgAssignmentController, OpsEventController, OpsPromoterController, PartnerHomeController, InternalPromoterController, HomeController, InternalHomeCacheController, BannerUploadController, OpsSearchQualityController];
    if (o.storage === 'database') {
      return {
        module: CatalogModule,
        // 상품 사진(shop)이 공연 이미지와 같은 처리를 쓴다(ADR-0674)
        global: true,
        exports: [ProductionImages],
        // core 회차 상태 반영(BUILD_ORDER GAT-110)은 core_ops 쓰기와 검색 동기화가 있어야 하므로 DB 조립에서만 연다
        controllers: [...controllers, InternalEventStatusController, InternalSaleSuspensionController, OpsProductionImageController, OpsProductionImageModerationController],
        providers: [
          ...shared,
          ApplyEventCancellationStatus,
          ChangeSaleSuspension,
          // 그림 내리기는 검색 동기화와 core_ops 쓰기가 있어야 하므로 DB 조립에서만 연다
          ModerateProductionImage,
          PlaceProductionImages,
          { provide: PRODUCTION_IMAGE_MODERATION_STORE, useFactory: (db: Database) => new DrizzleProductionImageModeration(db, o.partnerInboxSignals), inject: [OPS_DATABASE] },
          { provide: PRODUCTION_IMAGE_PLACEMENT, useFactory: (db: Database) => new DrizzleProductionImagePlacement(db), inject: [OPS_DATABASE] },
          { provide: EVENT_STATUS_STORE, useFactory: (db: Database) => new DrizzleEventStatusStore(db), inject: [OPS_DATABASE] },
          { provide: SALE_SUSPENSION_STORE, useFactory: (db: Database) => new DrizzleSaleSuspensionStore(db), inject: [OPS_DATABASE] },
          { provide: EVENT_PG_ASSIGNMENT_STORE, useFactory: (db: Database) => new DrizzleEventPgAssignmentStore(db), inject: [OPS_DATABASE] },
          { provide: INTERNAL_TOKEN, useValue: process.env.PEAKET_INTERNAL_TOKEN },
          { provide: PARTNER_DATABASE, useValue: o.partnerDatabase },
          { provide: CATALOG_REPOSITORY, useClass: DrizzleCatalogRepository },
          { provide: OPS_CATALOG_STORE, useFactory: (db: Database) => new DrizzleOpsCatalog(db), inject: [OPS_DATABASE] },
          { provide: OPS_EVENT_LIST_STORE, useFactory: (db: Database) => new DrizzleOpsEventList(db), inject: [OPS_DATABASE] },
          { provide: PARTNER_PRODUCTION_MEDIA, useClass: DrizzleProductionMedia },
          { provide: DISPLAY_IMAGE_HOLDS, useFactory: (db: Database) => new DrizzleDisplayImageHolds(db), inject: [DATABASE] },
          { provide: SEATMAP_LAYOUT_STORE, useClass: DrizzleSeatmapLayoutStore },
          { provide: PARTNER_DRAFT_STORE, useClass: DrizzlePartnerDraftStore },
          { provide: SALE_STORE, useClass: DrizzleSaleStore },
          { provide: OPS_DATABASE, useFactory: (db: Database) => o.opsDatabase ?? db, inject: [DATABASE] },
          { provide: OPS_SALE_STORE, useFactory: (db: Database, sync: DrizzleSearchReadModel) => new DrizzleSaleStore(db, sync, o.partnerInboxSignals), inject: [OPS_DATABASE, SEARCH_READ_MODEL_SYNC] },
          { provide: PROMOTER_STORE, useFactory: (db: Database, clock: Clock) => new DrizzlePromoterStore(db, clock, o.partnerInboxSignals), inject: [OPS_DATABASE, CLOCK] },
          { provide: OPS_APPROVAL_CLIENT, useValue: o.opsApprovals ?? new UnavailableOpsApprovals() },
          { provide: SCALE_CHANGE_REAUTH, useValue: o.scaleChangeReauth ?? new UnwiredScaleChangeReauth() },
          { provide: SELLER_CHANGE_AUDIT_SINK, useValue: o.sellerChangeAuditSink ?? new UnconfiguredSellerChangeAuditSink() },
          { provide: SCALE_CHANGE_AUDIT_STORE, useFactory: (db: Database) => new DrizzleScaleChangeAuditStore(db), inject: [OPS_DATABASE] },
          { provide: OPEN_DELAY_AUDIT_STORE, useFactory: (db: Database) => new DrizzleOpenDelayAuditStore(db), inject: [OPS_DATABASE] },
          { provide: EXTRA_OPEN_AUDIT_STORE, useFactory: (db: Database) => new DrizzleExtraOpenAuditStore(db), inject: [OPS_DATABASE] },
          ...(o.partnerTodoSources ? [{ provide: PARTNER_TODO_SOURCES, useValue: o.partnerTodoSources }] : []),
          ...(o.soldPercents ? [{ provide: SOLD_PERCENTS, useValue: o.soldPercents }] : []),
          ...(o.saleConfigStore ? [{ provide: SALE_CONFIG_STORE, useValue: o.saleConfigStore }] : [{ provide: SALE_CONFIG_STORE, useClass: DrizzleSaleConfigStore }]),
          { provide: SALE_CONFIG_READER, useClass: DrizzleSaleConfigReader },
          { provide: ENTRY_CLOSED_STORE, useClass: DrizzleEntryClosedStore },
          { provide: SALE_CONFIG_FACTS, useClass: DrizzleSaleConfigFacts },
          { provide: SEAT_LAYOUT_READER, useClass: DrizzleSeatLayoutReader },
          { provide: SALE_OPEN, useValue: o.saleOpen ?? new MemorySaleOpen() },
          { provide: SALE_CONFIG_METRICS, useValue: o.saleConfigMetrics ?? new SaleConfigMetrics() },
          { provide: PAYOUT_REGISTRATION, useValue: o.payoutRegistration ?? new UnavailablePayoutRegistration() },
          ...(o.pgDefaults ? [{ provide: PG_DEFAULTS, useValue: o.pgDefaults }] : []),
          { provide: PG_ASSIGNMENT_PUBLISHER, useValue: o.pgAssignmentPublisher ?? UNWIRED_PG_ASSIGNMENT_PUBLISHER },
          ...(o.saleReopen ? [{ provide: SALE_REOPEN, useValue: o.saleReopen }] : []),
          ...(o.saleSuspensions ? [{ provide: SALE_SUSPENSION_PENDING, useValue: o.saleSuspensions }] : []),
          { provide: SEARCH_DATABASE, useFactory: (db: Database) => o.searchDatabase ?? db, inject: [DATABASE] },
          // 0건 제안은 메모리 사전이 답한다(ADR-0271 결정 13). 사전이 아직 준비되지 않았으면 search_term으로 대신한다.
          // 한 글자 입력의 단계별 후보 읽기(결정 25)는 사전이 첫 통째로 읽기를 마친 뒤에만 쓴다(그 전에는 지금 질의)
          { provide: SEARCH_INDEX, useFactory: (db: Database, origin: string, d: SuggestionDictionary) => new DrizzleSearchIndex(db, origin, { correct: (q) => (d.ready ? d.correct(q) : undefined), keysOf: (name) => d.keysOf(name), ready: () => d.ready }), inject: [SEARCH_DATABASE, IMAGE_ORIGIN, SEARCH_DICTIONARY] },
          // 동기화는 부르는 트랜잭션(판매 승인·포스터)의 연결로 쓴다. 이 인스턴스의 연결은 사전 원천(읽기)이다
          { provide: SEARCH_READ_MODEL_SYNC, useFactory: (db: Database, origin: string) => new DrizzleSearchReadModel(db, origin), inject: [SEARCH_DATABASE, IMAGE_ORIGIN] },
          // 파트너 연결은 검색 표를 쓰지 못한다(ADR-0271 결정 17). 공연 등록 정보 변경의 동기화는 쓰기 권한이 있는 core_ops 연결로 부른다
          { provide: PRODUCTION_SEARCH_SYNC, useFactory: (db: Database, origin: string) => new DatabaseProductionSearchSync(db, new DrizzleSearchReadModel(db, origin)), inject: [OPS_DATABASE, IMAGE_ORIGIN] },
          { provide: SEARCH_DICTIONARY_SOURCE, useExisting: SEARCH_READ_MODEL_SYNC },
          { provide: SEARCH_DICTIONARY, useFactory: (source: SearchDictionarySource, clock: Clock) => new SuggestionDictionary(source, clock), inject: [SEARCH_DICTIONARY_SOURCE, CLOCK] },
          // 0건 검색어 주간 목록(ADR-0414): 검색 연결(core_search, 읽기만)이 아니라 core_ops 쓰기 연결로 더하고 읽는다
          { provide: ZERO_QUERY_STORE, useFactory: (db: Database) => new DrizzleZeroQueryStore(db), inject: [OPS_DATABASE] },
          // 구독 수는 core 오픈 알림 신청을 센다(ADR-0401 결정 3). 비율·예측 계산은 ops-svc가 한다(ADR-0416)
          { provide: DEMAND_SUBSCRIBER_SOURCE, useFactory: (db: Database): DemandSubscriberSource => o.media.demandSource ?? { subscribers: openSubscriberCounter(db) }, inject: [OPS_DATABASE] },
          { provide: HOME_FEED_SOURCE, useFactory: (db: Database, search: Database, origin: string) => new DrizzleHomeFeedSource(db, search, origin), inject: [DATABASE, SEARCH_DATABASE, IMAGE_ORIGIN] },
          { provide: HOME_LAYOUT_STORE, useFactory: (db: Database) => new DrizzleHomeLayoutStore(db), inject: [OPS_DATABASE] },
          { provide: HOME_LAYOUT_APPROVALS, useFactory: (db: Database) => new DrizzleHomeLayoutApprovals(db), inject: [OPS_DATABASE] },
          { provide: HOME_BANNER_IMAGES, useFactory: (db: Database) => new DrizzleHomeBannerImages(db), inject: [DATABASE] },
          {
            provide: PublishHomeLayout,
            useFactory: (store: HomeLayoutStore, approvals: HomeLayoutProductionApprovals, images: HomeBannerImages, cache: HomeCacheInvalidator) =>
              new PublishHomeLayout({ store, approvals, images, cache }),
            inject: [HOME_LAYOUT_STORE, HOME_LAYOUT_APPROVALS, HOME_BANNER_IMAGES, HomeCacheInvalidator],
          },
          nextCacheProvider,
          { provide: IMAGE_JOB_STORE, useFactory: (db: Database) => new DrizzleImageJobStore(db), inject: [DATABASE] },
          {
            provide: BannerUploads,
            useFactory: (jobs: ImageJobStore, processing: ImageProcessing, objects: ImageObjectStore, origin: string, clock: Clock) =>
              new BannerUploads({ jobs, processing, objects, origin, clock, log: (line) => console.log(JSON.stringify({ level: 'info', ...line })) }),
            inject: [IMAGE_JOB_STORE, IMAGE_PROCESSING, IMAGE_OBJECT_STORE, IMAGE_ORIGIN, CLOCK],
          },
          ...mediaProviders(o.media, false),
        ],
      };
    }
    const repo = o.repository ?? new MemoryCatalogRepository();
    const partnerInbox = o.partnerInbox ?? new MemoryPartnerInboxStore();
    return {
      module: CatalogModule,
      global: true,
      exports: [ProductionImages],
      controllers,
      providers: [
        ...shared,
        { provide: INTERNAL_TOKEN, useValue: process.env.PEAKET_INTERNAL_TOKEN },
        { provide: CATALOG_REPOSITORY, useValue: repo },
        { provide: OPS_CATALOG_STORE, useExisting: CATALOG_REPOSITORY },
        { provide: OPS_EVENT_LIST_STORE, useValue: new MemoryOpsEventList(repo) },
        { provide: PARTNER_PRODUCTION_MEDIA, useValue: new MemoryProductionMedia(repo) },
        { provide: DISPLAY_IMAGE_HOLDS, useValue: new MemoryDisplayImageHolds(repo) },
        { provide: SEATMAP_LAYOUT_STORE, useValue: new MemorySeatmapLayoutStore(repo) },
        { provide: PARTNER_DRAFT_STORE, useValue: new MemoryPartnerDraftStore() },
        { provide: SALE_STORE, useValue: new MemorySaleStore(repo, partnerInbox) },
        { provide: OPS_SALE_STORE, useExisting: SALE_STORE },
        { provide: PROMOTER_STORE, useFactory: () => new MemoryPromoterStore(repo, partnerInbox) },
        { provide: OPS_APPROVAL_CLIENT, useValue: o.opsApprovals ?? new MemoryOpsApprovals() },
        { provide: SCALE_CHANGE_REAUTH, useValue: o.scaleChangeReauth ?? new UnwiredScaleChangeReauth() },
        { provide: SELLER_CHANGE_AUDIT_SINK, useValue: o.sellerChangeAuditSink ?? new UnconfiguredSellerChangeAuditSink() },
        { provide: SCALE_CHANGE_AUDIT_STORE, useValue: new MemoryScaleChangeAuditStore(repo) },
        { provide: OPEN_DELAY_AUDIT_STORE, useValue: new MemoryOpenDelayAuditStore(repo) },
        { provide: EXTRA_OPEN_AUDIT_STORE, useValue: new MemoryExtraOpenAuditStore(repo) },
        ...(o.partnerTodoSources ? [{ provide: PARTNER_TODO_SOURCES, useValue: o.partnerTodoSources }] : []),
        ...(o.soldPercents ? [{ provide: SOLD_PERCENTS, useValue: o.soldPercents }] : []),
        { provide: SALE_CONFIG_STORE, useValue: o.saleConfigs ?? new MemorySaleConfigStore() },
        { provide: EVENT_PG_ASSIGNMENT_STORE, useValue: o.eventPgAssignments ?? new MemoryEventPgAssignmentStore(repo) },
        { provide: SALE_CONFIG_READER, useExisting: SALE_CONFIG_STORE },
        {
          provide: ENTRY_CLOSED_STORE,
          useFactory: (repo: MemoryCatalogRepository, configs: SaleConfigStore) => new MemoryEntryClosedStore(repo, configs),
          inject: [CATALOG_REPOSITORY, SALE_CONFIG_STORE],
        },
        { provide: SALE_CONFIG_FACTS, useValue: new NoopSaleConfigFacts() },
        { provide: SEAT_LAYOUT_READER, useValue: new NoopSeatLayoutReader() },
        { provide: SALE_OPEN, useValue: o.saleOpen ?? new MemorySaleOpen() },
        { provide: SALE_CONFIG_METRICS, useValue: o.saleConfigMetrics ?? new SaleConfigMetrics() },
        { provide: PAYOUT_REGISTRATION, useValue: o.payoutRegistration ?? new UnavailablePayoutRegistration() },
        ...(o.pgDefaults ? [{ provide: PG_DEFAULTS, useValue: o.pgDefaults }] : []),
        { provide: PG_ASSIGNMENT_PUBLISHER, useValue: o.pgAssignmentPublisher ?? UNWIRED_PG_ASSIGNMENT_PUBLISHER },
        ...(o.saleReopen ? [{ provide: SALE_REOPEN, useValue: o.saleReopen }] : []),
        ...(o.saleSuspensions ? [{ provide: SALE_SUSPENSION_PENDING, useValue: o.saleSuspensions }] : []),
        { provide: SEARCH_INDEX, useFactory: (catalog: MemoryCatalogRepository, origin: string, clock: Clock) => new MemorySearchIndex(catalog, origin, clock), inject: [CATALOG_REPOSITORY, IMAGE_ORIGIN, CLOCK] },
        // 메모리 검색은 저장소를 그때그때 읽으므로 따로 동기화하지 않는다
        { provide: PRODUCTION_SEARCH_SYNC, useValue: new NoopProductionSearchSync() },
        { provide: SEARCH_DICTIONARY_SOURCE, useFactory: (index: MemorySearchIndex) => new MemorySearchDictionarySource(index), inject: [SEARCH_INDEX] },
        { provide: SEARCH_DICTIONARY, useFactory: (source: SearchDictionarySource, clock: Clock) => new SuggestionDictionary(source, clock), inject: [SEARCH_DICTIONARY_SOURCE, CLOCK] },
        { provide: ZERO_QUERY_STORE, useValue: new MemoryZeroQueryStore() },
        { provide: DEMAND_SUBSCRIBER_SOURCE, useValue: o.media?.demandSource ?? ({ subscribers: async () => 0 } satisfies DemandSubscriberSource) },
        { provide: HOME_FEED_SOURCE, useFactory: (index: MemorySearchIndex) => o.home?.source ?? new MemoryHomeFeedSource(index, o.home ?? {}), inject: [SEARCH_INDEX] },
        { provide: MemoryHomeLayoutPublisher, useClass: MemoryHomeLayoutPublisher },
        { provide: HOME_LAYOUT_STORE, useExisting: MemoryHomeLayoutPublisher },
        { provide: HOME_LAYOUT_APPROVALS, useExisting: MemoryHomeLayoutPublisher },
        { provide: HOME_BANNER_IMAGES, useExisting: MemoryHomeLayoutPublisher },
        {
          provide: PublishHomeLayout,
          useFactory: (publisher: MemoryHomeLayoutPublisher, cache: HomeCacheInvalidator) => new PublishHomeLayout({ store: publisher, approvals: publisher, images: publisher, cache }),
          inject: [MemoryHomeLayoutPublisher, HomeCacheInvalidator],
        },
        nextCacheProvider,
        { provide: IMAGE_JOB_STORE, useValue: o.media?.imageJobs ?? new MemoryImageJobStore() },
        {
          provide: BannerUploads,
          useFactory: (jobs: ImageJobStore, processing: ImageProcessing, objects: ImageObjectStore, origin: string, clock: Clock) => new BannerUploads({ jobs, processing, objects, origin, clock }),
          inject: [IMAGE_JOB_STORE, IMAGE_PROCESSING, IMAGE_OBJECT_STORE, IMAGE_ORIGIN, CLOCK],
        },
        ...mediaProviders(o.media ?? {}, true),
      ],
    };
  }
}
