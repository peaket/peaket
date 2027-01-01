// 이 모듈의 공개 파일. 다른 컨텍스트는 층 폴더가 아니라 이 파일로만 가져온다(층 규칙).
export { CatalogModule, SEARCH_DATABASE, type MediaWiring } from './catalog.module.js';
export { tenantOf } from './inbound/partner-production.controller.js';
export { DRAFT_RETENTION_MS } from './domain/partner-draft.js';
export { DrizzlePartnerDraftImageLeftovers } from './adapters/db/drizzle-partner-draft-store.js';
export { sweepDraftImages } from './application/sweep-draft-images.js';
export { MemoryIdempotency } from './adapters/memory-idempotency.js';
export { MemoryCatalogRepository } from './adapters/memory-catalog-repository.js';
export { DrizzleCatalogRepository } from './adapters/db/drizzle-catalog-repository.js';
export { WishLifecycle } from './application/wish-lifecycle.js';
export { Wishes, decodeWishCursor, encodeWishCursor, WISH_PAGE_DEFAULT, WISH_PAGE_MAX, WISH_PRODUCTION_IDS_MAX, type WishListQuery, type WishPage } from './application/wish.js';
export { CatalogAccountWithdrawnHandler, CATALOG_ACCOUNTS_WITHDRAWN_TOPIC, readCatalogWithdrawn, type CatalogWithdrawnEvent } from './inbound/account-withdrawn.handler.js';
export { CatalogAccountMergedHandler, CATALOG_ACCOUNTS_MERGED_TOPIC, readCatalogMerged, type CatalogMergedEvent } from './inbound/account-merged.handler.js';
export { accountMergeCheckHandlers, corePackage, type AccountMergeCheckUseCases, type AccountMergeCheckErrorLog, type CorePackage } from './inbound/account-merge-check.grpc.js';
export { GrpcAdminAuthz } from './adapters/identity-admin-authz.js';
export { GrpcMemberCodeDirectory } from './adapters/identity-member-codes.js';
export { SaleEligibilityMetrics } from './application/sale-eligibility-metrics.js';
export { MemorySaleEligibilityCopy, SaleEligibilityCopyUnwired, UnwiredSaleEligibilityCopy } from './adapters/sale-eligibility-copy.js';
export { loadSaleEligibilityFileMac, SALE_ELIGIBILITY_FILE_KEY_ENV } from './adapters/sale-eligibility-file-mac.js';
export { DrizzleSaleMaintenanceStore, DrizzleSaleStore } from './adapters/db/drizzle-sale-store.js';
export { DrizzlePromoterStore } from './adapters/db/drizzle-promoter-store.js';
export { MemoryPromoterStore } from './adapters/memory-promoter-store.js';
export { DrizzleCommissionRate } from './adapters/db/drizzle-commission-rate.js';
export { HttpOpsApprovals, MemoryOpsApprovals, UnavailableOpsApprovals } from './adapters/http-ops-approvals.js';
export { HttpOpsSaleSuspensions, OPS_SALE_SUSPENSION_TIMEOUT_MS } from './adapters/http-ops-sale-suspensions.js';
export { SALE_SUSPENSION_PENDING, type SaleSuspensionPendingLookup } from './domain/sale-suspension-port.js';
export { EVENT_PG_ASSIGNMENT_STORE, type EventPgAssignmentStore, type EventPgName } from './domain/event-pg-assignment.js';
export { DrizzleEventPgAssignmentStore } from './adapters/db/drizzle-event-pg-assignment-store.js';
export { MemoryEventPgAssignmentStore } from './adapters/memory-event-pg-assignment-store.js';
export type { AssignEventPgInput, AssignEventPgResult } from './application/assign-event-pg.js';
export { ApplyContractApproval, Promoters } from './application/promoters.js';
// 규모 올리기 간격 예외의 재인증 확인기(app.module이 identity 관리 키로 조립한다)
export { JwksScaleChangeReauth } from './adapters/jwks-scale-change-reauth.js';
export type { ScaleChangeReauth } from './domain/scale-change-reauth.js';
export { OPS_APPROVAL_CLIENT, PROMOTER_STORE, type OpsApprovalClient, type PromoterStore, SELLER_CHANGE_AUDIT_SINK, SellerChangeAuditRefused, type SellerChangeAuditSink } from './domain/promoter-ports.js';
// 판매자 정보 결정의 ops 감사 체인 편입(F-07-9-audit): API는 Nest 공급자로, relay는 재전송 고리로 쓴다
export { SellerChangeAudits } from './application/seller-change-audits.js';
export { ScaleChangeAudits } from './application/scale-change-audits.js';
export { OpenDelayAudits } from './application/open-delay-audits.js';
export { ExtraOpenAudits } from './application/extra-open-audits.js';
export { DrizzleExtraOpenAuditStore, DrizzleOpenDelayAuditStore, DrizzleScaleChangeAuditStore } from './adapters/db/drizzle-event-audit-store.js';
export { HttpSellerChangeAuditSink, sellerChangeAuditSinkFromEnv, UnconfiguredSellerChangeAuditSink } from './adapters/http-seller-change-audit.js';
export { SELLER_CHANGE_AUDIT_RETRY_EVERY_MS } from './domain/seller-change-audit.js';
export type { ContractTerms, ContractTermsChange, GuaranteeKind, PromoterContractPeriod, PromoterDetail, PromoterPage, PromoterSummary, SellerInfo } from './domain/promoter-contract.js';
export { ELIGIBILITY_COPY_EVERY_MS, saleEligibilityMaintenanceTasks } from './application/eligibility-maintenance.js';
export type { EligibilityCopyPut, MemberCodeDirectory, SaleEligibilityCopy, SaleEligibilityFileMac } from './domain/eligibility-ports.js';
export { MemberCodeLookupFailed } from './domain/eligibility-ports.js';
export { GrpcImageProcessing } from './adapters/image-processing-client.js';
export { offImageProcessing, offPublicFileStore, offSeatmapParser } from './adapters/off-media.js';
export { featureOff } from './application/problems.js';
export { unavailableImageProcessing } from './adapters/cdn-invalidation.js';
export { agreedFormat, sniffFormat } from './domain/production-image.js';
export type { ImageObjectStore, ImageProcessing, ProcessImageKind, ProcessOutcome } from './domain/media-ports.js';
export { ThreadCpuTasks } from './adapters/cpu-tasks.js';
export { GrpcSeatmapParser, hostPort } from './adapters/seatmap-worker-client.js';
export { LocalFolderImageStore, MemoryImageObjectStore } from './adapters/image-store.js';
export { S3ImageObjectStore } from './adapters/image-store-s3.js';
export { DrizzleImageJobStore } from './adapters/db/drizzle-image-jobs.js';
export { MemoryImageJobStore } from './adapters/memory-image-jobs.js';
export { ImageJobWorker } from './application/image-jobs.js';
export { DrizzleDisplayImageHolds } from './adapters/db/drizzle-display-image-holds.js';
export { PlaceProductionImages } from './application/place-production-images.js';
export { DrizzleProductionImagePlacement } from './adapters/db/drizzle-production-image-moderation.js';
export { retainDisplayImages } from './application/retain-display-images.js';
export { ImageJobProcessing } from './application/image-job-processing.js';
export { BannerUploads, BannerUploadInvalid, BannerUploadUnavailable, BANNER_PROCESSING_TIMEOUT_MS, BANNER_UPLOAD_PATH, BANNER_UPLOAD_TTL_MS, imageIdOfRequest, type BannerRejectReason, type BannerUploadCompletion, type BannerUploadCreateInput, type BannerUploadCreateView } from './application/banner-uploads.js';
export { bannerUploadHandlers, type BannerUploadGrpcOptions } from './inbound/banner-upload.grpc.js';
export { acceptedBannerKeys } from './adapters/db/drizzle-home-layout-publish.js';
export { BANNER_MIN_HEIGHT, BANNER_MIN_WIDTH, bannerPreviewName, bannerPreviewUrl, bannerPublicKey, bannerQuarantineKey, bannerSpecViolation } from './domain/production-image.js';
export { IMAGE_JOB_STORE, type ImageJobKind, type ImageJobRecord, type ImageJobStatus, type ImageJobStore } from './domain/image-job.js';
export { LocalFolderPublicFileStore, MemoryPublicFileStore } from './adapters/public-file-store.js';
export type { PublicFileStore, PublishLimits } from './domain/seatmap-ports.js';
export { LogCdnInvalidation, MemoryCdnInvalidation } from './adapters/cdn-invalidation.js';
export { StaticTemplateCatalog } from './adapters/static-template-catalog.js';
export { QueueSaleEligibilityCopy } from './adapters/queue-sale-eligibility-copy.js';
export { MemorySearchDictionarySource, MemorySearchIndex } from './adapters/memory-search-index.js';
export { DatabaseProductionSearchSync, NoopProductionSearchSync } from './adapters/production-search-sync.js';
export { DrizzleSearchIndex, registerSearchPoolWaiting, SEARCH_STATEMENT_TIMEOUT_MS } from './adapters/db/drizzle-search-index.js';
export { SearchCatalog } from './application/search.js';
export { ZERO_QUERY_BUFFER_MAX, ZERO_QUERY_FLUSH_MS, ZeroQueryRecorder, ZeroQueryReport, type ZeroQueryWeek } from './application/zero-queries.js';
export { countableZeroQuery, isWeekStart, kstWeekStartOf, previousWeekStartOf, rankZeroQueries, ZERO_QUERY_KEEP_DAYS, ZERO_QUERY_RARE_GRACE_MS, ZERO_QUERY_STORE, zeroQueryPurgeOf, type ZeroQueryCount, type ZeroQueryPurge, type ZeroQueryStore } from './domain/zero-queries.js';
export { MemoryZeroQueryStore } from './adapters/memory-zero-query-store.js';
export { DrizzleZeroQueryStore } from './adapters/db/drizzle-zero-query-store.js';
export { SEARCH_INDEX, type SearchDocument, type SearchIndex } from './domain/search.js';
export {
  HOME_BANNER_IMAGES,
  HOME_FEED_SOURCE,
  HOME_LAYOUT_APPROVALS,
  HOME_LAYOUT_STORE,
  type HomeBannerImages,
  type HomeBannerSeed,
  type HomeFeedSource,
  type HomeLayoutProductionApprovals,
  type HomeLayoutStore,
  type HomeMemoryWiring,
  type HomeThemeSeed,
} from './domain/home-ports.js';
export { HomeFeed } from './application/home-feed.js';
export { HOME_FEED_METRICS, HomeFeedMetrics } from './application/home-feed-metrics.js';
export { HomeCacheInvalidator } from './application/home-cache.js';
export { PublishHomeLayout } from './application/publish-home-layout.js';
export { publishHomeLayoutHandlers, type PublishHomeLayoutGrpcOptions } from './inbound/publish-home-layout.grpc.js';
export { MemoryHomeLayoutPublisher } from './adapters/memory-home-layout-publisher.js';
export { DrizzleSearchReadModel } from './adapters/db/drizzle-search-read-model.js';
export { SearchReadModelTimers, withSearchSync } from './application/search-maintenance.js';
export {
  maskSearchQuery,
  PRODUCTION_SEARCH_SYNC,
  SEARCH_DICTIONARY,
  SEARCH_DICTIONARY_SOURCE,
  SEARCH_READ_MODEL_SYNC,
  SearchUnavailable,
  SuggestionDictionary,
  zeroResultQueries,
  type DictionarySnapshot,
  type ProductionSearchSync,
  type SearchDictionarySource,
  type SearchReadModelSync,
  type SearchTermRow,
} from './domain/search.js';
export { cardSaleStatus, isPublic, opensAsScheduled, representativeEvent, sameVenue } from './domain/production.js';
export { buildEventSaleConfigs, eligibleListKeys, type EventSaleConfig, type EventSaleConfigFacts, type SaleEligibilityGate } from './domain/event-sale-config.js';
export { OPS_DATABASE, SALE_CONFIG_FACTS, SALE_CONFIG_MAINTENANCE_STORE, SALE_CONFIG_READER, SALE_CONFIG_STORE, type ApprovedProduction, type SaleConfigFactsSource, type SaleConfigMaintenanceStore, type SaleConfigReader, type SaleConfigStore } from './domain/sale-config-ports.js';
export { PublishSaleConfigs } from './application/publish-sale-configs.js';
export { saleConfigMaintenanceTasks } from './application/sale-config-maintenance.js';
export { MemorySaleConfigStore } from './adapters/memory-sale-config-store.js';
export { QueueSaleConfigStore, SALE_CONFIG_LUA, saleConfigKey, saleEpochKey } from './adapters/queue-sale-config-store.js';
export { CompositeSaleConfigStore } from './adapters/composite-sale-config-store.js';
export { HttpPurchaseSaleOpen, MemorySaleOpen, SALE_OPEN_TIMEOUT_MS, UnwiredSaleOpen } from './adapters/http-purchase-sale-open.js';
export { SALE_OPEN, type SaleOpen, type SaleOpenInput, type SaleOpenResult } from './domain/sale-open-port.js';
export { assemblePgAssignmentPublisher, HttpPgAssignmentPublisher, MemoryPgAssignmentPublisher, PG_ASSIGNMENT_PUBLISH_TIMEOUT_MS } from './adapters/http-pg-assignment-publisher.js';
export { assembleSaleReopen, HttpSaleReopen, SALE_REOPEN_TIMEOUT_MS } from './adapters/http-sale-reopen.js';
export { SALE_REOPEN, type SaleReopenInput, type SaleReopenPort } from './domain/sale-reopen.js';
export { PG_ASSIGNMENT_PUBLISHER, UNWIRED_PG_ASSIGNMENT_PUBLISHER, type PgAssignment, type PgAssignmentPublisher, type PgAssignmentWrite } from './domain/pg-assignment-publisher.js';
export { SALE_CONFIG_METRICS, SaleConfigMetrics, type SaleOpenMetricResult } from './application/sale-config-metrics.js';
export { OpsSaleReviews, RequestSaleReview } from './application/request-sale-review.js';
export { OpsCatalog } from './application/ops-catalog.js';
export { OPS_CATALOG_STORE, type OpsCatalogStore } from './domain/ops-catalog-ports.js';
export { DrizzleOpsCatalog } from './adapters/db/drizzle-ops-catalog.js';
export { assemblePayoutRegistration, HttpPayoutRegistration, PAYOUT_REGISTRATION_TIMEOUT_MS, UnavailablePayoutRegistration } from './adapters/http-payout-registration.js';
export {
  missingPayoutConditions,
  PAYOUT_REGISTRATION,
  PAYOUT_REGISTRATION_OFF,
  PAYOUT_REGISTRATION_UNWIRED,
  type PayoutRegistrationCompany,
  type PayoutRegistrationInput,
  type PayoutRegistrationMissing,
  type PayoutRegistrationPort,
  type PayoutRegistrationView,
  type PayoutTossSellerStatus,
} from './domain/payout-registration-port.js';
export { analyticsIntakeFromEnv } from './adapters/analytics-intake.js';
export { DrizzleEventReferenceSource } from './adapters/db/drizzle-event-reference-source.js';
export { EVENT_REFERENCE_EXPORT_EVERY_MS, ExportEventReferences } from './application/export-event-references.js';
export { NoopSaleConfigFacts } from './adapters/noop-sale-config-facts.js';
export { DrizzleSaleConfigFacts } from './adapters/db/drizzle-sale-config-facts.js';
export { DrizzleSaleConfigReader, DrizzleSaleConfigStore } from './adapters/db/drizzle-sale-config-store.js';
export { DrizzleSaleConfigMaintenanceStore } from './adapters/db/drizzle-sale-config-maintenance-store.js';
export type { CardSaleStatus, CatalogEvent, EventSaleState, Production, SaleReview } from './domain/production.js';
export { CATALOG_REPOSITORY, type CatalogRepository } from './domain/ports.js';
export { HttpSoldPercents } from './adapters/http-sold-percents.js';
export { HttpReservedSeatChanges } from './adapters/http-reserved-seat-changes.js';
export type { ReservedSeatHistory } from './domain/event-reference.js';
export type { SoldPercents } from './domain/sold-percents.js';
export { PARTNER_TODO_SOURCES, PARTNER_TODO_SOURCE_LIMIT_MS, type PartnerTodoSources } from './domain/partner-todo-sources.js';
export { GrpcPartnerTodoSources, partnerTodoSourcesFromEnv } from './adapters/grpc-partner-todo-sources.js';
export { GetDemandInputs, type DemandInputs } from './application/demand-inputs.js';
export { ChangeEventScale } from './application/change-event-scale.js';
export { scaleRank, type ShowScale } from './domain/show-scale.js';
export { applyApproval, PG_DEFAULTS, type PgDefaults, type PgName } from './domain/sale-approval.js';
export { checkScaleChange, SCALE_CHANGE_CLOSE_MS, LARGE_INTERVAL_MS } from './domain/scale-change.js';
export { DEMAND_SUBSCRIBER_SOURCE, type DemandSubscriberSource } from './domain/demand-ports.js';
export { assertDatabaseRole } from './adapters/db/database-role.js';
export { CoreEventSaleChangedHandler, SEATS_TOPIC, type EventSaleRecord } from './inbound/event-sale-changed.handler.js';
export {
  effectiveEventSaleStatus,
  isEventSaleState,
  publicSaleStatusOf,
  saleStatesByProduction,
  searchSaleStatusOf,
  SEARCH_SALE_STATUSES,
  shouldApplyEventSale,
  type EventSaleApplyResult,
  type EventSaleStateStore,
  type EventSaleStatusEvent,
  type SearchSaleStatus,
} from './domain/event-sale-state.js';
export { DrizzleEventSaleStateStore } from './adapters/db/drizzle-event-sale-state.js';
export { readUploadForm, requireXRequestedWith } from './inbound/multipart.js';
export { strictFields, type UploadedFile, type UploadForm } from './application/upload-form.js';
export { imageSpecInvalid, imageTooLarge } from './application/problems.js';
export { ProductionImages } from './application/production-images.js';
export { altValid, IMAGE_ENVELOPE_BYTES, IMAGE_MAX_BYTES, PARTNER_MULTIPART_BULKHEAD, UPLOAD_ROUTE_DEADLINE_MS } from './domain/production-image.js';
