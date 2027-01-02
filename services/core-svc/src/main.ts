// 서비스 시작. 실행 명령: node --import @peaket/platform/telemetry/register dist/main.js
// (OTel SDK가 node:http보다 먼저 서야 한다, docs/devops.md §4.4)
// 듣기 시작한 뒤 Kafka 소비자(탈퇴 사건의 후기 파기와 16분 뒤 다시 정리, W7-audit COV2-06·ADR-0278, docs/streaming.md §2.6 'core-svc 소비자')를 켠다. 브로커 주소(PEAKET_KAFKA_BROKERS)가 없으면
// local·ci만 경고 한 줄로 소비자 없이 뜨고 그 밖의 환경은 시작하지 않는다. 소비자를 켜지 못하면 오류 한 줄 뒤 SIGTERM과 같은 차례로 끝내고 종료 코드 1을 둔다.
import { fileURLToPath } from 'node:url';
import { DrizzleRecordHolds, RETENTION_TARGET_KINDS } from './retention-holds.js';
import { WithdrawalRetention } from './withdrawal-retention.js';
import { isBackgroundWorkPaused, assertInternalGrpcToken, createDatabase, createExternalHttpClient, createHotRedis, createService, errorSummary, loadLogPseudonymizer, loadPlatformConfig, reauthJtiStoreFromEnv, type StartedGrpcServer, type SettingsStore, retentionHoldHandlers, startPoolWarming, systemClock } from '@peaket/platform';
import { AppModule } from './app.module.js';
import { type GrpcServiceBinding, startGrpcServer } from './grpc-server.js';
import { assertCoreGrpcServices, CORE_INTERNAL_TOKEN_GRPC_SERVICES, grpcServiceNameOf } from './grpc-services.js';
import { CoreAccountEventHandler, CoreEventsHandler, kafkaConsumersFromEnv } from './consumers/index.js';
import type { CoreConsumers } from './consumers/start.js';
import { TicketEventsHandler } from './consumers/ticket-events.js';
import {
  CompositeSaleConfigStore,
  CoreEventSaleChangedHandler,
  DrizzleEventSaleStateStore,
  DrizzleSaleConfigStore,
  HttpPurchaseSaleOpen,
  HttpSoldPercents,
  QueueSaleConfigStore,
  SaleConfigMetrics,
  UnwiredSaleOpen,
  assertDatabaseRole,
  accountMergeCheckHandlers,
  corePackage,
  DrizzleCommissionRate,
  DrizzleCatalogRepository,
  DrizzleSearchReadModel,
  WishLifecycle,
  CatalogAccountWithdrawnHandler,
  CatalogAccountMergedHandler,
  BannerUploads,
  DrizzleImageJobStore,
  GrpcAdminAuthz,
  GrpcImageProcessing,
  GrpcMemberCodeDirectory,
  GrpcSeatmapParser,
  HomeFeedMetrics,
  ImageJobProcessing,
  DrizzleDisplayImageHolds,
  ImageJobWorker,
  LogCdnInvalidation,
  bannerUploadHandlers,
  S3ImageObjectStore,
  HttpOpsApprovals,
  sellerChangeAuditSinkFromEnv,
  HttpOpsSaleSuspensions,
  assemblePgAssignmentPublisher,
  assemblePayoutRegistration,
  assembleSaleReopen,
  LocalFolderImageStore,
  LocalFolderPublicFileStore,
  offImageProcessing,
  offPublicFileStore,
  offSeatmapParser,
  PublishHomeLayout,
  publishHomeLayoutHandlers,
  QueueSaleEligibilityCopy,
  registerSearchPoolWaiting,
  SaleEligibilityMetrics,
  SearchCatalog,
  SearchReadModelTimers,
  ZeroQueryRecorder,
  StaticTemplateCatalog,
  ThreadCpuTasks,
  UnwiredSaleEligibilityCopy,
  type PgDefaults,
  loadSaleEligibilityFileMac,
  partnerTodoSourcesFromEnv,
} from './modules/catalog/index.js';
import {
  DrizzleReviewStore,
  FAN_PROFILE,
  GrpcReviewEligibility,
  HttpReviewCaseSink,
  IntakeReviewNotifier,
  REVIEW_CASE_SINK,
  REVIEW_ELIGIBILITY,
  REVIEW_EVENT_DIRECTORY,
  REVIEW_NOTIFIER,
  ReviewAccountWithdrawnHandler,
  Reviews,
  UnavailableReviewEligibility,
  GrpcFanProfile,
} from './modules/review/index.js';
import {
  CatalogBookingNoticeView,
  DrizzleFanNotifyStore,
  DrizzleNotificationIntakeWriter,
  DrizzleNotifyHeldEvents,
  DrizzleNotifyUsageLedger,
  DrizzlePartnerNoticeStore,
  PartnerNotices,
  DrizzleWebhookStore,
  DrizzlePartnerInboxSubjects,
  DrizzlePartnerInboxWriter,
  PartnerInboxSources,
  PromPartnerInboxSignals,
  SettlementNoticeHandler,
  FAN_NOTIFY_OPTOUT_KEY,
  FanNotificationWorker,
  GrpcOrderTransfers,
  HttpBookingNoticeReader,
  HttpsWebhookTransport,
  localWebhookReceiverFromEnv,
  mergeNoticeHandlers,
  mergeNoticeServiceDefinition,
  turnAlertHandlers,
  turnAlertServiceDefinition,
  withdrawalNoticeHandlers,
  withdrawalNoticeServiceDefinition,
  FraudAppealNotices,
  AppealNotices,
  NotificationIntake,
  NotificationTemplateSubmissions,
  NotifyBudgetGuard,
  NotifyEventHandler,
  PaperExchangeNoticeHandler,
  NotifyUsagePoller,
  PartnerNotificationWorker,
  PromNotifySignals,
  PromPartnerNoticeSignals,
  notifyCsCaseSinkFromEnv,
  ProviderEventsMetrics,
  WALLET_REMINDER_EVERY_MS,
  WalletOpenReminderProducer,
  BroadcastLoop,
  BroadcastPlanner,
  DrizzleBroadcastEvents,
  WebhookDispatcher,
  WebhookSources,
  HttpOrderCancellations,
  WebhookWorker,
  notificationTemplateHandlers,
  notificationTemplateServiceDefinition,
  providerAccountConfigFromEnv,
} from './modules/notify/index.js';
import { AuthorityDataReads, authorityDataHandlers, coreAuthorityPackage, DrizzleAuthorityPosts } from './modules/authority-data/index.js';
import { DrizzleShopOrderStore, GrpcAccountPhones, GrpcHeldTickets, GrpcMerchPayments, MerchLinkedCancel, MerchOrderNotices, MerchReturns, SystemRefunds, TicketEndedHandler, merchReturnService, RedisMerchStock, type ShopLogger, ShopSignals, closedShopReauthGate, shopReauthGateFromEnv, unavailableHeldTickets, unavailableMerchPayments, unavailableMerchStock } from './modules/shop/index.js';
import {
  HttpAppealTargets,
  HttpCaseRequests,
  HttpFraudCaseAppeals,
  HttpInquiryOrders,
  InquiryAutoClose,
  IntakeInquiryReplyNotifier,
  MemoryBookingRestrictionViews,
  MemoryFraudAppealViews,
  PromSupportInquirySignals,
  RedisBookingRestrictionViews,
  RedisFraudAppealViews,
  SupportAppeals,
  SupportReclaims,
  RedisReclaimAppealViews,
  reclaimAppealService,
  AppealRecords,
  appealRecordService,
  SupportCases,
  startSupportGrpc,
  retentionHoldServiceDefinition,
  supportViewServices,
  supportCaseServiceDefinition,
  supportCaseServiceHandlers,
} from './modules/support/index.js';

import { optionalFeaturesFromEnv } from './optional-features.js';

const SERVICE = 'core-svc';
assertInternalGrpcToken(process.env);
// Kafka 소비자 설정은 서비스를 만들기 전에 읽는다(운영에서 브로커 주소가 없거나 틀리면 여기서 시작에 실패한다. 탈퇴 사건을 조용히 놓치지 않는다)
const kafka = kafkaConsumersFromEnv(process.env);
// trade.orders Avro 읽개(F-06-8 §15.4, docs/streaming.md §2.6): Kafka를 켤 때만 만들어 core 그룹 알림 처리기와 예매 확정 알림 그룹이 함께 쓴다.
// 레지스트리 주소(PEAKET_SCHEMA_REGISTRY_URL) 없이 PEAKET_ENV가 local·ci가 아니면 서비스를 만들기 전에 여기서 시작에 실패한다(고정 스키마 번호로 조용히 읽지 않는다)
const orderReader = kafka.enabled ? (await import('./consumers/order-event-reader.js')).orderEventReaderFromEnv(process.env) : undefined;
/** 회차 판매 상태(trade.seats) 읽개. 만드는 때와 시작 실패 규칙은 주문 읽개와 같다(ADR-0645) */
// 표가 취소되면 그 표의 부가 상품을 환급하고(ADR-0674), 종이로 바꾸면 예매자에게 알린다(ADR-0722)
const ticketsReader = kafka.enabled ? (await import('./consumers/tickets-event-reader.js')).ticketsEventReaderFromEnv(process.env) : undefined;
const seatsReader = kafka.enabled ? (await import('./consumers/seats-event-reader.js')).seatsEventReaderFromEnv(process.env) : undefined;
/** 파트너 경로의 풀 크기 [가정](핫패스가 아니다, ADR-0241) */
const PARTNER_POOL_MAX = 4;
const url = process.env.PEAKET_DATABASE_URL;
if (!url) throw new Error('PEAKET_DATABASE_URL이 없다(비밀 관리에서 넣는다)');
// 파트너 경로의 DB 사용자(core_partner, 행 보안의 대상, ADR-0241). 없으면 시작하지 않는다
const partnerUrl = process.env.PEAKET_PARTNER_DATABASE_URL;
if (!partnerUrl) throw new Error('PEAKET_PARTNER_DATABASE_URL이 없다(비밀 관리에서 넣는다)');
// 관제 판매 승인 경로의 DB 사용자(core_ops, 판매 승인 LCH-080). 없으면 승인·설정 사본을 쓸 수 없어 시작하지 않는다
const opsUrl = process.env.PEAKET_OPS_DATABASE_URL;
if (!opsUrl) throw new Error('PEAKET_OPS_DATABASE_URL이 없다(비밀 관리에서 넣는다)');
// 검색 전용 연결의 DB 사용자(core_search, 검색 표 넷 읽기만, ADR-0271 결정 18). 운영은 읽기 전용 복제본 주소다. 앱 주소로 대신하지 않는다
const searchUrl = process.env.PEAKET_SEARCH_DATABASE_URL;
if (!searchUrl) throw new Error('PEAKET_SEARCH_DATABASE_URL이 없다(검색 전용 core_search 사용자, 비밀 관리에서 넣는다)');
// 웹훅 발송기 전용 연결의 DB 사용자(core_notify, ADR-0351). 팬 경로 주소로 조용히 되돌아가지 않는다
const notifyUrl = process.env.PEAKET_NOTIFY_DATABASE_URL;
if (!notifyUrl) throw new Error('PEAKET_NOTIFY_DATABASE_URL이 없다(웹훅 발송기 전용 core_notify 사용자, 비밀 관리에서 넣는다)');

// 파트너 경로의 역할·테넌트는 요청마다 identity에 묻는다(ADR-0172). 주소가 없으면 시작하지 않는다(대역으로 통과시키지 않는다, ADR-0198 결정 6)
const identityGrpc = process.env.PEAKET_IDENTITY_GRPC_URL;
if (!identityGrpc) throw new Error('PEAKET_IDENTITY_GRPC_URL이 없다(identity AdminAuthzService host:port)');
// 부하 분산 프로필은 다른 서비스와 같은 설정(PEAKET_GRPC_LB_PROFILE)을 따른다
const platformConfig = loadPlatformConfig(process.env);
const lbProfile = platformConfig.grpcLbProfile;
const adminAuthz = new GrpcAdminAuthz(identityGrpc, lbProfile);
// 판매 자격 명단의 회원 코드 변환(identity MemberCodeService)도 같은 주소다(ADR-0261 결정 6). 서버(GAT-050) 전에는 UNIMPLEMENTED라 올리기가 503이다
const memberCodes = new GrpcMemberCodeDirectory(identityGrpc, lbProfile);
// 명단 사본을 대기열 Redis에 쓰는 어댑터(ADR-0261 결정 9, OPEN[33] (가)). 주소가 없으면 늘 실패하는 어댑터로 시작한다
const queueRedis = process.env.PEAKET_QUEUE_REDIS_URL ? await createHotRedis({ url: process.env.PEAKET_QUEUE_REDIS_URL }) : undefined;
const eligibilityCopy = queueRedis ? new QueueSaleEligibilityCopy(queueRedis) : new UnwiredSaleEligibilityCopy();
// 명단 감사 줄의 올린 계정은 로그 가명이다. 서비스 뼈대와 같은 키(PEAKET_LOG_PSEUDONYM_KEY)로 만들어 정규 로그 줄의 accountRef와 같은 값이 된다(ADR-0053 결정 1)
const { pseudonymizer: pseudonym } = loadLogPseudonymizer(process.env);
// 명단 파일의 확인 값을 만드는 키(PEAKET_SALE_ELIGIBILITY_FILE_KEY). local·ci 밖에서 없거나 어디서든 틀리면 여기서 멈춘다(ADR-0471 결정 4)
const eligibilityFileMac = loadSaleEligibilityFileMac(process.env);
// 명단 운영 지표(올리기 결과·사본 넘기기 결과, docs/features/queue-admission.md §3 운영 확인 표)
const eligibilityMetrics = new SaleEligibilityMetrics();

// 공연 이미지·좌석맵 가져오기·팬 좌석맵 파일의 바깥 잇기(ADR-0257·0260). 주소나 폴더가 없으면 그 기능만 끄고 뜬다(409 feature-off, D25-6).
// 꺼진 기능은 시작 로그·/ready·지표로 드러낸다(대역으로 통과시키지 않는다). 값이 있는데 꼴이 틀리면 시작하지 않는다.
// 개발 실행: image-worker(HOT-200)가 생기기 전에는 ImageService 대역 gRPC 서버를, 좌석맵은 node dist/seatmap-worker/main.js를 띄워 주소를 넣는다.
// 이미지는 PEAKET_IMAGE_STORE_DIR 폴더의 quarantine/·staging/·public/에 둔다(S3 어댑터는 HOT-200). 대역은 같은 폴더를 읽고 쓴다
const need = (name: string, what: string): string => {
  const v = process.env[name];
  if (!v) throw new Error(`${name}이 없다(${what})`);
  return v;
};
const optional = optionalFeaturesFromEnv(process.env);
const imageOrigin = need('PEAKET_IMAGE_BASE_URL', '이미지 출처, 운영 https://img.peaket.example');
if (!/^https?:\/\/[^/?#]+$/.test(imageOrigin)) throw new Error(`PEAKET_IMAGE_BASE_URL은 경로 없는 출처여야 한다: ${imageOrigin}`);
const imageBucket = process.env.PEAKET_IMAGE_BUCKET;
const imageStoreDir = imageBucket ? process.env.PEAKET_IMAGE_STORE_DIR : need('PEAKET_IMAGE_STORE_DIR', '개발용 이미지 폴더. S3를 쓰면 PEAKET_IMAGE_BUCKET');
// 팬 좌석맵 파일(v1/events/{회차}/seatmap-layouts/{판}.json)을 두는 폴더(ADR-0260 결정 6). 공개 위치는 public/, 재승인 대기 판의 준비 위치는 staging/ 아래이고
// 개발 서버는 public/만 정적 파일로 내준다. S3 어댑터는 HOT-200
const publicFiles = optional.publicFileDir ? new LocalFolderPublicFileStore(optional.publicFileDir) : offPublicFileStore;
const imageWorkerProc = optional.imageGrpc ? new GrpcImageProcessing(optional.imageGrpc, lbProfile) : undefined;
const seatmapParser = optional.seatmapGrpc ? new GrpcSeatmapParser(optional.seatmapGrpc, lbProfile) : offSeatmapParser;
// 좌석맵 템플릿 10종은 배포 때 넣는 정적 JSON 파일이다(ADR-0066). 폴더가 없거나 파일이 틀리면 시작하지 않는다
const templateDir = process.env.PEAKET_SEATMAP_TEMPLATE_DIR ?? fileURLToPath(new URL('../seed/seatmap-templates/', import.meta.url));
const templates = StaticTemplateCatalog.load(templateDir);
// 후기 자격은 ticket-svc CheckReviewEligibility에 묻는다(BAT-585). 주소가 없으면 후기 기능만 503이고 나머지는 뜬다
const ticketGrpc = process.env.PEAKET_TICKET_GRPC_URL;
const reviewEligibility = ticketGrpc ? new GrpcReviewEligibility(ticketGrpc, lbProfile) : new UnavailableReviewEligibility();
if (!ticketGrpc) console.warn(JSON.stringify({ level: 'warn', kind: 'review-eligibility', msg: 'PEAKET_TICKET_GRPC_URL이 없어 후기 자격 확인이 503이다' }));
// 후기 작성자 닉네임은 identity RecipientQueryService.BatchGetNicknames로 쓸 때 한 번 읽는다(ADR-0402). 주소는 위 AdminAuthz와 같다.
// 실패·시간 초과면 작성자 표시가 '***'로 떨어진다(쓰기는 막지 않는다)
const fanProfile = new GrpcFanProfile(identityGrpc, lbProfile);

// 굿즈 주문의 바깥 잇기(BAT-600, ADR-0299~0301). 하나라도 없으면 그 경로만 503이고 나머지는 뜬다(후기 자격과 같은 꼴):
// 재고 Redis(세션·캐시 클러스터 PEAKET_SHOP_REDIS_URL) → 한정 상품 주문 503, payment-svc(PEAKET_PAYMENT_GRPC_ADDR) → 결제 시도 503 pg-unavailable,
// ticket-svc(PEAKET_TICKET_GRPC_URL, 후기 자격과 같은 주소) → 부가 상품·티켓 소지자 전용 시간대 503, 동의 문안 판(PEAKET_MERCH_CONSENT_VERSION) → 택배 주문 503
const shopRedis = process.env.PEAKET_SHOP_REDIS_URL ? await createHotRedis({ url: process.env.PEAKET_SHOP_REDIS_URL }) : undefined;
const merchStock = shopRedis ? new RedisMerchStock(shopRedis) : unavailableMerchStock;
const paymentAddr = process.env.PEAKET_PAYMENT_GRPC_ADDR;
const grpcPayments = paymentAddr ? new GrpcMerchPayments(paymentAddr, lbProfile) : undefined;
const heldTickets = ticketGrpc ? new GrpcHeldTickets(ticketGrpc, lbProfile) : undefined;
// 택배 받는 분 연락처는 주문한 계정의 등록 번호다(ADR-0503). identity 주소는 위에서 필수다
const accountPhones = new GrpcAccountPhones(identityGrpc, lbProfile, process.env.PEAKET_INTERNAL_TOKEN ? { internalToken: process.env.PEAKET_INTERNAL_TOKEN } : {});
const merchConsentVersion = process.env.PEAKET_MERCH_CONSENT_VERSION;
for (const [name, ok] of [
  ['PEAKET_SHOP_REDIS_URL', shopRedis !== undefined],
  ['PEAKET_PAYMENT_GRPC_ADDR', grpcPayments !== undefined],
  ['PEAKET_TICKET_GRPC_URL', heldTickets !== undefined],
  ['PEAKET_MERCH_CONSENT_VERSION', merchConsentVersion !== undefined],
] as const) {
  if (!ok) console.warn(JSON.stringify({ level: 'warn', kind: 'shop-wiring', msg: `${name}이 없어 굿즈 주문의 그 경로가 503이다` }));
}
// 파트너 홈 할 일 카드의 원천 셋(F-07-12-todo, ADR-0506): payment·identity·ticket PartnerTodoQueryService. 주소가 없는
// 원천은 그 칸만 '확인할 수 없음'(null)으로 남는다(나머지 칸과 경로는 뜬다)
const partnerTodo = partnerTodoSourcesFromEnv(process.env, lbProfile);
if (partnerTodo.missing.length > 0) console.warn(JSON.stringify({ level: 'warn', kind: 'partner-todo-sources', msg: `${partnerTodo.missing.join('·')}이 없어 파트너 할 일 카드에서 그 원천의 칸이 null이다` }));
const shopSignals = new ShopSignals();
// shop 로그는 서비스 로거로 보낸다(서비스를 만든 뒤에만 불린다)
let serviceLogger: ShopLogger | undefined;
const shopLogger: ShopLogger = {
  info: (o, m) => serviceLogger?.info(o, m),
  warn: (o, m) => serviceLogger?.warn(o, m),
  error: (o, m) => serviceLogger?.error(o, m),
};

// 굿즈 취소의 재인증 확인기(ADR-0315, ADR-0293). 팬 공개키 묶음 주소가 없으면 local·ci는 닫힌 대역(늘 403), 그 밖 환경은 시작 실패.
// jti 한 번 쓰기는 샵 Redis(PEAKET_SHOP_REDIS_URL)를 쓰고, 없으면 local·ci는 메모리·그 밖은 닫힌 저장소다.
const shopReauth =
  shopReauthGateFromEnv({
    env: process.env,
    jti: reauthJtiStoreFromEnv(process.env, shopRedis),
    clock: systemClock,
    warn: (m) => console.warn(JSON.stringify({ level: 'warn', kind: 'shop-reauth', msg: m })),
    onResult: (r) => (r.outcome === 'unavailable' ? shopLogger.warn({ kind: 'shop-reauth-unavailable', reason: r.reason }, '굿즈 취소 재인증 토큰을 확인하지 못했다') : shopLogger.info({ kind: 'shop-reauth-rejected', reason: r.reason }, '굿즈 취소 재인증 토큰을 거절했다')),
  }) ?? closedShopReauthGate;

// 계약 변경 요청(BAT-615): ops-svc 내부 승인 업무 생성. 주소가 없으면 그 경로만 503이고 시작은 막지 않는다(ADR-0320)
const opsHttpUrl = process.env.PEAKET_OPS_HTTP_URL;
const opsApprovals = opsHttpUrl
  ? new HttpOpsApprovals(createExternalHttpClient({ provider: 'ops-svc', baseUrl: opsHttpUrl, timeoutCapMs: 3_000 }), process.env.PEAKET_INTERNAL_TOKEN)
  : undefined;
if (!opsApprovals) console.warn(JSON.stringify({ level: 'warn', kind: 'promoter-contract-wiring', msg: 'PEAKET_OPS_HTTP_URL이 없어 계약 변경 요청이 503 dependency-unavailable이다' }));
// 판매자 정보 결정의 ops 감사 받기(F-07-9-audit). 주소·내부 토큰이 없으면 늘 일시 실패라 행이 미전송으로 남고 relay가 다시 보낸다
const sellerChangeAuditSink = sellerChangeAuditSinkFromEnv(process.env);
if (!opsHttpUrl || !process.env.PEAKET_INTERNAL_TOKEN) console.warn(JSON.stringify({ level: 'warn', kind: 'seller-change-audit-wiring', msg: 'PEAKET_OPS_HTTP_URL·PEAKET_INTERNAL_TOKEN이 없어 판매자 정보 결정 감사 기록이 미전송으로 남는다' }));
// 판매 중지·재개 승인 대기 표시(F-07-4): ops 명령 기록을 묶어 읽는다. 주소가 없으면 늘 false이고, 읽기 실패도 false로 닫는다
const saleSuspensions = opsHttpUrl
  ? new HttpOpsSaleSuspensions(createExternalHttpClient({ provider: 'ops-svc', baseUrl: opsHttpUrl, timeoutCapMs: 300 }), process.env.PEAKET_INTERNAL_TOKEN)
  : undefined;
if (!saleSuspensions) console.warn(JSON.stringify({ level: 'warn', kind: 'sale-suspension-wiring', msg: 'PEAKET_OPS_HTTP_URL이 없어 판매 중지·재개 승인 대기 표시가 늘 false다' }));
// F-04-15 support. 화면용 사본은 PEAKET_REDIS_URL이 있으면 세션·캐시 Redis, 없으면 local·ci 메모리다. FRAUD_CASE는 ops 내부 경로로 잇는다.
const supportRedis = process.env.PEAKET_REDIS_URL ? await createHotRedis({ url: process.env.PEAKET_REDIS_URL }) : undefined;
const supportViews = supportRedis ? new RedisFraudAppealViews(supportRedis) : new MemoryFraudAppealViews();
const supportReclaimViews = supportRedis ? new RedisReclaimAppealViews(supportRedis) : undefined;
const supportRestrictions = supportRedis ? new RedisBookingRestrictionViews(supportRedis) : new MemoryBookingRestrictionViews();
// 같은 ops 주소·같은 내부 토큰으로 소명 세 길을 잇는다: 사건 ID 소명(FRAUD_CASE), 제한 ID 소명(RESTRICTION), CS 처리함 APPEAL 건(조사관 assignee 포함).
const supportOpsHttp = opsHttpUrl ? createExternalHttpClient({ provider: 'ops-svc', baseUrl: opsHttpUrl, timeoutCapMs: 3_000 }) : undefined;
const supportCases = supportOpsHttp ? new HttpFraudCaseAppeals(supportOpsHttp, process.env.PEAKET_INTERNAL_TOKEN) : undefined;
const supportTargets = supportOpsHttp ? new HttpAppealTargets(supportOpsHttp, process.env.PEAKET_INTERNAL_TOKEN) : undefined;
const supportCaseRequests = supportOpsHttp ? new HttpCaseRequests(supportOpsHttp, process.env.PEAKET_INTERNAL_TOKEN) : undefined;
// 답변 뒤 14일 자동 닫기 지표(지금 도는 파드가 닫은 수). 문의·답변 알림은 notify NotificationIntake를 조립 뒤에 붙인다
const supportInquirySignals = new PromSupportInquirySignals();

// 판매 승인 뒤 purchase-svc 내부 판매 열기(BAT-616, ADR-0327). 주소가 없으면 승인은 되고 열기·사본은 'unwired' 경고만 남긴다(대기열은 닫힌 채로 남는다)
const purchaseHttpUrl = process.env.PEAKET_PURCHASE_HTTP_URL;
const saleOpen = purchaseHttpUrl
  ? new HttpPurchaseSaleOpen(createExternalHttpClient({ provider: 'purchase-svc', baseUrl: purchaseHttpUrl, timeoutCapMs: 3_000 }), process.env.PEAKET_INTERNAL_TOKEN)
  : new UnwiredSaleOpen();
if (!purchaseHttpUrl) console.warn(JSON.stringify({ level: 'warn', kind: 'sale-open-wiring', msg: 'PEAKET_PURCHASE_HTTP_URL이 없어 판매 승인 뒤 판매 열기·사본 쓰기가 unwired다(대기열은 닫힌 채로 남는다)' }));
// F-04-15 고객 문의의 관련 주문 확인. 주소가 없으면 주문을 붙인 접수가 503 order-lookup-unavailable이다(닫힌 대역)
const inquiryOrders = purchaseHttpUrl
  ? new HttpInquiryOrders(createExternalHttpClient({ provider: 'purchase-svc', baseUrl: purchaseHttpUrl, timeoutCapMs: 300 }), process.env.PEAKET_INTERNAL_TOKEN)
  : undefined;
if (!inquiryOrders) console.warn(JSON.stringify({ level: 'warn', kind: 'inquiry-order-wiring', msg: 'PEAKET_PURCHASE_HTTP_URL이 없어 문의의 관련 주문 확인이 503이다' }));
// 판매 승인의 payment-svc 지급대행 등록·등록 읽기·판매자 확인(F-07-7, ADR-0370 결정 3·4). 주소가 없으면 local·ci·test만 둘 다 꺼짐으로 뜨고 그 밖은 시작하지 않는다
const payoutRegistration = assemblePayoutRegistration(process.env, { warn: (m) => console.warn(JSON.stringify({ level: 'warn', kind: 'payout-registration-wiring', msg: m })) });
// 판매 승인·정비 일이 회차 결제사 지정을 payment에 알린다(F-07-4). 주소가 없으면 경고만 남기고 승인은 그대로 돈다
const pgAssignmentPublisher = assemblePgAssignmentPublisher(process.env, { warn: (m) => console.warn(JSON.stringify({ level: 'warn', kind: 'pg-assignment-publisher-wiring', msg: m })) });
// 재승인 뒤 오픈 전 회차의 판매 중지 표시를 ops에 풀게 한다(F-07-4, ADR-0123 결정 5). 주소가 없으면 경고만 남기고 승인은 그대로 돈다
const saleReopen = assembleSaleReopen(process.env, { warn: (m) => console.warn(JSON.stringify({ level: 'warn', kind: 'sale-reopen-wiring', msg: m })) });
// 판매 승인 때 회차에 고정할 플랫폼 기본 결제사(R-T19, payment §2.2). payment-svc와 같은 이름을 읽고, 모르는 값(시뮬레이터)은 기본값으로 물러난다
const pgOf = (name: 'PEAKET_PG_DEFAULT' | 'PEAKET_PG_FALLBACK'): 'TOSS' | 'PORTONE' | undefined => {
  const v = process.env[name]?.trim().toUpperCase();
  if (v === 'NONE') return undefined;
  return v === 'TOSS' || v === 'PORTONE' ? v : undefined;
};
const pgPrimary = pgOf('PEAKET_PG_DEFAULT') ?? 'TOSS';
const pgFallbackRaw = process.env.PEAKET_PG_FALLBACK?.trim().toUpperCase();
const pgFallback = pgFallbackRaw === 'NONE' ? undefined : (pgOf('PEAKET_PG_FALLBACK') ?? (pgPrimary === 'PORTONE' ? 'TOSS' : 'PORTONE'));
if (pgFallback === pgPrimary) throw new Error('PEAKET_PG_FALLBACK이 PEAKET_PG_DEFAULT와 같다');
const pgDefaults: PgDefaults = { primary: pgPrimary, ...(pgFallback !== undefined ? { fallback: pgFallback } : {}) };
// 판매 승인 부수 효과 지표(sale_open_total·sale_config_publish_total). 서비스를 만든 뒤 등록부에 단다
const saleConfigMetrics = new SaleConfigMetrics();
const database = createDatabase({ url, applicationName: SERVICE });
const partnerDatabase = createDatabase({ url: partnerUrl, applicationName: `${SERVICE}-partner`, max: PARTNER_POOL_MAX });
const opsDatabase = createDatabase({ url: opsUrl, applicationName: `${SERVICE}-ops`, max: PARTNER_POOL_MAX });
// 판매 승인 사본을 core DB와 대기열 Redis에 함께 쓴다(BAT-616). 대기열 주소가 없으면 DB 사본만 쓴다
const saleConfigStore = queueRedis ? new CompositeSaleConfigStore(new DrizzleSaleConfigStore(opsDatabase), new QueueSaleConfigStore(queueRedis)) : undefined;
// Kafka 소비자(탈퇴 파기·다시 정리 예약·보류 표) 전용 core_app 풀. 사건이 몰려도 팬·관제 HTTP 경로의 연결을 빼앗지 않게 따로 작게 둔다(최대 2개 [가정], docs/streaming.md §2.6, 리뷰 K2)
const consumerDatabase = createDatabase({ url, applicationName: `${SERVICE}-consumer`, max: 2 });
// 검색 전용 연결 묶음(ADR-0271 결정 5·18, docs/features/search.md §7.2: 연결 10개·대기 100ms [가정]). 운영은 읽기 전용 복제본 주소(PEAKET_SEARCH_DATABASE_URL).
// 다 차면 검색만 503이고 다른 경로의 연결을 빼앗지 않는다
const SEARCH_POOL_MAX = 10;
const SEARCH_POOL_WAIT_MS = 100;
/** 쉬어도 남겨 두는 검색 연결 2개 [가정](ADR-0725). 한가할 때의 첫 검색이 100ms 안에 새 연결을 맺지 못해 503을 받지 않게 한다 */
const SEARCH_POOL_MIN = 2;
const searchDatabase = createDatabase({ url: searchUrl, applicationName: `${SERVICE}-search`, max: SEARCH_POOL_MAX, min: SEARCH_POOL_MIN, connectionTimeoutMillis: SEARCH_POOL_WAIT_MS });
// 웹훅 발송기 전용 풀(core_notify, ADR-0351 결정 2). 발송 주기 5초·한 번에 100행과 내부 입구가 함께 쓴다
const NOTIFY_POOL_MAX = 4;
const notifyDatabase = createDatabase({ url: notifyUrl, applicationName: `${SERVICE}-notify`, max: NOTIFY_POOL_MAX });
// F-06-8 예매 확정 알림: notice-view·catalog·held_event·지표 5종을 실제 조립한다(ADR-0388).
// F-06-9는 다시 보내기·문자 대체·제공자 이벤트와 월 예산 지표를 같은 조립에 더한다(ADR-0389).
// purchase 주소가 없으면 notice-view만 unwired이고, 그때는 이 알림 작업이 재시도·보류된다.
const notifyBudgetKrw = Number(process.env.PEAKET_NOTIFY_MONTHLY_BUDGET_KRW ?? 0);
if (!Number.isFinite(notifyBudgetKrw) || notifyBudgetKrw < 0) throw new Error('PEAKET_NOTIFY_MONTHLY_BUDGET_KRW는 0 이상 숫자여야 합니다');
const notifyKrwPerUsd = Number(process.env.PEAKET_NOTIFY_KRW_PER_USD ?? 1_400);
if (!Number.isFinite(notifyKrwPerUsd) || notifyKrwPerUsd <= 0) throw new Error('PEAKET_NOTIFY_KRW_PER_USD는 0보다 큰 숫자여야 합니다');
// 제공자 계정 상태 확인값(T4 전까지 운영자 입력). 값이 틀리면 listen 전에 던진다(fail-closed). 없으면 그 게이지는 만들지 않는다
const notifyProviderAccount = providerAccountConfigFromEnv(process.env, systemClock.now());
// 예산 가드는 알림 원장(core_notify)을 30초마다 다시 읽고, 발송 성공 때 10초에 한 번까지 앞당긴다.
// 워커는 같은 PromNotifySignals의 budgetExhausted()로 판단하므로 조립에서 가드 하나를 붙인다(호출 모양은 그대로)
const notifyBudgetHolder: { guard?: NotifyBudgetGuard } = {};
// 파트너 콘솔 알림함(ADR-0509). 앱 모듈과 아래에서 따로 만드는 웹훅 발송기가 같은 지표를 쓴다
const partnerInboxSignals = new PromPartnerInboxSignals();
const notifySignals = new PromNotifySignals({
  krwPerUsd: notifyKrwPerUsd,
  budget: { budgetExhausted: () => notifyBudgetHolder.guard?.budgetExhausted() ?? false },
  onSend: () => notifyBudgetHolder.guard?.noteSend(),
});
const notifyUsageLedger = new DrizzleNotifyUsageLedger(notifyDatabase);
const notifyBudgetGuard = new NotifyBudgetGuard({
  ledger: notifyUsageLedger,
  monthlyBudgetKrw: notifyBudgetKrw,
  krwPerUsd: notifyKrwPerUsd,
  clock: () => systemClock.now(),
  signals: notifySignals,
  log: (line) => console.log(JSON.stringify(line)),
});
notifyBudgetHolder.guard = notifyBudgetGuard;
// SES·Solapi 제공자 지표 일곱을 30초마다 낸다. 예산이 0이어도 지표는 계속 낸다.
// 같은 주기에 CS 건 열기 대기열 게이지 둘도 낸다(F-06-9-queue). 대기열 표는 core_notify만 읽으므로 알림 연결로 만든다(0078)
const notifyCsCaseQueue = new DrizzleFanNotifyStore(notifyDatabase);
const notifyUsagePoller = new NotifyUsagePoller({
  ledger: notifyUsageLedger,
  account: notifyProviderAccount,
  signals: notifySignals,
  csCaseQueue: notifyCsCaseQueue,
  clock: () => systemClock.now(),
  log: (line) => console.log(JSON.stringify(line)),
});
const bookingNotice = purchaseHttpUrl
  ? new HttpBookingNoticeReader(createExternalHttpClient({ provider: 'purchase-svc', baseUrl: purchaseHttpUrl, timeoutCapMs: 300 }), process.env.PEAKET_INTERNAL_TOKEN)
  : undefined;
if (!bookingNotice) console.warn(JSON.stringify({ level: 'warn', kind: 'booking-notice-wiring', msg: 'PEAKET_PURCHASE_HTTP_URL이 없어 예매 확정 notice-view가 unwired다' }));
const bookingCatalog = new CatalogBookingNoticeView(new DrizzleCatalogRepository(database, partnerDatabase, systemClock));
// 소유자 주소를 넣거나 역할을 겸하면 행 보안이 조용히 꺼지므로 시작하지 않는다(ADR-0241)
await assertDatabaseRole(database, 'core_app');
await assertDatabaseRole(partnerDatabase, 'core_partner');
await assertDatabaseRole(opsDatabase, 'core_ops');
await assertDatabaseRole(consumerDatabase, 'core_app');
await assertDatabaseRole(searchDatabase, 'core_search');
await assertDatabaseRole(notifyDatabase, 'core_notify');
// 이미지 작업 원장(HOT-200): 요청은 작업을 적고 기다리며, 워커가 image-worker에 맡긴다. 저장소는 S3 또는 개발 폴더다.
const imageJobStore = new DrizzleImageJobStore(database);
const imageJobs = new ImageJobProcessing({ store: imageJobStore, clock: systemClock, waitMs: 50 });
// 꺼졌으면 새 이미지를 받지 않는다. 옛 파생본 지우기 작업은 그대로 돈다
const imageProcessing = imageWorkerProc ? imageJobs : offImageProcessing((q) => imageJobs.enqueueCleanup(q));
const imageObjectStore = imageBucket
  ? new S3ImageObjectStore({
      bucket: imageBucket,
      region: process.env.PEAKET_IMAGE_S3_REGION ?? 'ap-northeast-2',
      ...(process.env.PEAKET_IMAGE_S3_ENDPOINT ? { endpoint: process.env.PEAKET_IMAGE_S3_ENDPOINT } : {}),
      ...(process.env.PEAKET_IMAGE_S3_KMS_KEY_ID ? { kmsKeyId: process.env.PEAKET_IMAGE_S3_KMS_KEY_ID } : {}),
      ...(process.env.PEAKET_ENV ? { env: process.env.PEAKET_ENV } : {}),
    })
  : new LocalFolderImageStore(imageStoreDir!);
// 실제 CDN 지우기는 배포 단계에서 잇는다(ADR-0257 결정 3). 지금은 기록만 남는다
const imageCdn = new LogCdnInvalidation({ info: (line: object, msg?: string) => console.log(JSON.stringify({ level: 'info', ...line, msg })) } as never);
const imageJobWorker = new ImageJobWorker({ store: imageJobStore, processing: imageWorkerProc ?? imageProcessing, objects: imageObjectStore, holds: new DrizzleDisplayImageHolds(database), cdn: imageCdn, clock: systemClock, log: (line) => console.log(JSON.stringify({ level: 'info', ...line })) });
imageJobWorker.start(500);
/** 요청 하나(머리·본문)를 다 받는 시한 [가정]: 천천히 보내는 연결이 올리기 버퍼와 칸막이 자리를 오래 쥐지 않게(ADR-0257 결정 2) */
const REQUEST_TIMEOUT_MS = 100_000;
let grpc: Awaited<ReturnType<typeof startGrpcServer>> | undefined;
// 명령 9 플래그(F-02-5): createService 뒤에 켜는 제어 소비의 저장소를 지연 접근으로 넘긴다(계획 8.4)
// 후기 조치 알림(POL-044 ④). 알림 접수는 앱이 만들어진 뒤 붙인다
const reviewNotifier = new IntakeReviewNotifier();
const reviewSettings: Pick<SettingsStore, 'get'> = { get: (key) => controlSync?.sync.settings.get(key) };
const service = await createService({
  name: SERVICE,
  disabledFeatures: optional.disabled,
  adminAuthz,
  // 파트너 테넌트당 600회/분 공용 가드(BAT-173, D-T50 ⑦). 세션·캐시 클러스터(샵 Redis)의 rl:tenant:{tenantId}를 센다.
  // local·ci 밖에서 이 값이 없으면 파트너 경로가 조용히 한도를 빠져나가므로 createService가 시작을 막는다
  ...(shopRedis ? { tenantRateLimit: { redis: shopRedis } } : {}),
  requestTimeoutMs: REQUEST_TIMEOUT_MS,
  module: AppModule.register({
    database,
    notifyDatabase,
    partnerDatabase,
    partnerInboxSignals,
    opsDatabase,
    searchDatabase,
    ...(partnerTodo.sources ? { partnerTodoSources: partnerTodo.sources } : {}),
    ...(purchaseHttpUrl ? { soldPercents: new HttpSoldPercents(createExternalHttpClient({ provider: 'purchase-svc', baseUrl: purchaseHttpUrl, timeoutCapMs: 1_000 }), systemClock, process.env.PEAKET_INTERNAL_TOKEN) } : {}),
    media: { imageOrigin, processing: imageProcessing, store: imageObjectStore, seatmap: seatmapParser, cpuTasks: new ThreadCpuTasks(), publicFiles, memberCodes, eligibilityCopy, pseudonym, eligibilityFileMac, eligibilityMetrics, templates },
    review: {
      notifier: reviewNotifier,
      eligibility: reviewEligibility,
      fanProfile,
      settings: reviewSettings,
      // 신고 → ops CS 처리함 건(F-07-11). ops 주소가 없으면 ReviewModule의 LogReviewCaseSink(로그만)를 쓴다
      ...(supportOpsHttp ? { cases: new HttpReviewCaseSink(supportOpsHttp, process.env.PEAKET_INTERNAL_TOKEN) } : {}),
    },
    shop: {
      stock: merchStock,
      payments: grpcPayments ?? unavailableMerchPayments,
      held: heldTickets ?? unavailableHeldTickets,
      accountPhones,
      reauth: shopReauth,
      commission: new DrizzleCommissionRate(partnerDatabase),
      ...(merchConsentVersion !== undefined ? { consentVersion: merchConsentVersion } : {}),
      signals: shopSignals,
      logger: shopLogger,
    },
    ...(opsApprovals ? { opsApprovals } : {}),
    sellerChangeAuditSink,
    ...(saleSuspensions ? { saleSuspensions } : {}),
    ...(saleConfigStore ? { saleConfigStore } : {}),
    saleOpen,
    saleConfigMetrics,
    payoutRegistration,
    pgDefaults,
    ...(pgAssignmentPublisher ? { pgAssignmentPublisher } : {}),
    ...(saleReopen ? { saleReopen } : {}),
    ...(process.env.PEAKET_IDENTITY_JWKS_URL ? { exportJwks: { url: process.env.PEAKET_IDENTITY_JWKS_URL, issuer: process.env.PEAKET_IDENTITY_ISSUER ?? 'https://identity.peaket.example' } } : {}),
    ...(process.env.PEAKET_PURCHASE_HTTP_URL
      ? { purchaseHttp: { url: process.env.PEAKET_PURCHASE_HTTP_URL, ...(process.env.PEAKET_INTERNAL_TOKEN ? { token: process.env.PEAKET_INTERNAL_TOKEN } : {}) } }
      : {}),
    notify: {
      env: process.env,
      fanNotify: {
        ...(bookingNotice ? { bookingNotice } : {}),
        bookingCatalog,
        notifySignals,
        // 반송·스팸 신고·최종 실패의 CS 건은 ops-svc 내부 POST /internal/v1/cs-cases로 연다(notify §4.10.1).
        // PEAKET_OPS_HTTP_URL·PEAKET_INTERNAL_TOKEN이 없으면 예전처럼 경보 로그만 남긴다
        csCases: notifyCsCaseSinkFromEnv(process.env),
      },
    },
    identityGrpc,
    reauthJti: reauthJtiStoreFromEnv(process.env, queueRedis),
    support: {
      views: supportViews,
      restrictions: supportRestrictions,
      ...(supportReclaimViews ? { reclaims: supportReclaimViews } : {}),
      ...(supportCases ? { fraudCases: supportCases } : {}),
      ...(supportTargets ? { targets: supportTargets } : {}),
      ...(supportCaseRequests ? { caseRequests: supportCaseRequests } : {}),
      ...(inquiryOrders ? { orders: inquiryOrders } : {}),
      inquirySignals: supportInquirySignals,
    },
  }),
});
serviceLogger = service.logger;
// support의 답변·진행 경과 알림을 notify 모듈의 같은 서비스 입구에 잇는다(모듈 사이는 main 조립에서만 잇는다).
// gRPC SupportCaseService가 뜨기 전에 붙여야 첫 답변부터 알림이 나간다.
reviewNotifier.attach(service.app.get(NotificationIntake));
service.app.get(SupportCases).attachNotifier(new IntakeInquiryReplyNotifier(service.app.get(NotificationIntake)));
// 부정 예매 소명·조치 알림(notify §4.5, ADR-0558): 사본을 받을 때 적고, 소명 화면을 연 것을 전달로 남긴다
const fraudAppealNotices = service.app.get(FraudAppealNotices);
service.app.get(SupportAppeals).attachFraudNotices(fraudAppealNotices);
const supportReclaims = service.app.get(SupportReclaims);
const appealNotices = service.app.get(AppealNotices);
supportReclaims.attachNotices(appealNotices);
const appealRecords = service.app.get(AppealRecords);
appealRecords.attachNotices(appealNotices);
// 굿즈 반품 소식(거절·환급·계좌 요청)을 1분 [가정]마다 보고 알린다. 릴레이에는 알림을 넣는 DB 역할이 없어 여기서 돈다
const merchReturns = service.app.get(MerchReturns);
const merchReturnNotices = setInterval(() => void merchReturns.notify(appealNotices).catch((err: unknown) => service.logger.warn({ err: errorSummary(err) }, '반품 소식을 읽지 못했다(다음 바퀴에 다시 한다)')), 60_000);
merchReturnNotices.unref();
// 굿즈 주문의 확인·입금 안내·발송 소식도 같은 까닭으로 여기서 1분 [가정]마다 본다(ADR-0681)
const merchOrderNotices = service.app.get(MerchOrderNotices);
const merchOrderNoticeTimer = setInterval(() => void merchOrderNotices.run(service.app.get(NotificationIntake), service.app.get(PartnerNotices)).catch((err: unknown) => service.logger.warn({ err: errorSummary(err) }, '굿즈 주문 소식을 읽지 못했다(다음 바퀴에 다시 한다)')), 60_000);
merchOrderNoticeTimer.unref();
const supportGrpcPort = process.env.PEAKET_SUPPORT_GRPC_PORT ? Number(process.env.PEAKET_SUPPORT_GRPC_PORT) : undefined;
const supportViewOptions = { ...(process.env.PEAKET_INTERNAL_TOKEN ? { token: process.env.PEAKET_INTERNAL_TOKEN } : {}), views: supportViews, restrictions: supportRestrictions, notices: fraudAppealNotices, restrictionNotices: appealNotices };
const supportGrpc = supportGrpcPort && Number.isInteger(supportGrpcPort) ? startSupportGrpc({ port: supportGrpcPort, ...supportViewOptions }) : undefined;
shopSignals.register(service.metrics.registry);
saleConfigMetrics.register(service.metrics.registry);
service.app.get(HomeFeedMetrics).register(service.metrics.registry);
// notify_suppressed_total은 PromNotifySignals가 한 번만 등록한다(중복 등록은 prom-client가 던진다)
notifySignals.register(service.metrics.registry);
partnerInboxSignals.register(service.metrics.registry);
// F-06-3-notice 파트너 알림 게이지 둘(워커 스위치와 상관없이 등록한다)
new PromPartnerNoticeSignals(new DrizzlePartnerNoticeStore(notifyDatabase), { onError: (err) => service.logger.warn({ err }, '파트너 알림 지표를 읽지 못했다') }).register(service.metrics.registry);
supportInquirySignals.register(service.metrics.registry);
service.app.get(ProviderEventsMetrics).register(service.metrics.registry);
if (eligibilityCopy instanceof UnwiredSaleEligibilityCopy) eligibilityCopy.register(service.metrics.registry);
eligibilityMetrics.register(service.metrics.registry);
// 검색 전용 연결 묶음의 대기 수(게이지 search_pool_waiting, SR-T13 ①). 기본 core_app 묶음이 아니라 검색 묶음을 넘긴다
registerSearchPoolWaiting(service.metrics.registry, searchDatabase.pool);
// 검색이 안 돼도 다른 일은 하므로 준비 상태를 막지 않는다
const searchPoolWarming = startPoolWarming({ database: searchDatabase, count: SEARCH_POOL_MIN, onError: (err) => service.logger.warn({ dep: 'postgres', err: errorSummary(err) }, '검색 DB 연결을 미리 맺지 못했다(1초마다 다시 한다)') });
// 검색 읽기 모델 주기 일(ADR-0271 결정 3·6): 1분 정리·1시간 관심도는 판매 승인과 같은 쓰기 역할(core_ops)로, 자동완성 사전은 검색 연결로 10초마다 갱신한다
const searchSource = new DrizzleSearchReadModel(searchDatabase, imageOrigin);
const searchTimers = new SearchReadModelTimers({
  sync: new DrizzleSearchReadModel(opsDatabase, imageOrigin),
  dictionary: service.app.get(SearchCatalog).dictionary,
  termCount: () => searchSource.termCount(),
  clock: systemClock,
  logger: service.logger,
}).register(service.metrics.registry);
// 결과 0건 검색어 주간 목록(ADR-0414): 검색이 모은 수를 60초 [가정]마다 core_ops 연결로 더하고 보존이 지난 줄을 지운다
const zeroQueries = service.app.get(ZeroQueryRecorder).register(service.metrics.registry);
// 종료 세션 목록(ADR-0333 결정 2): 듣기 전에 두 제어 토픽(설정·종료 세션)을 읽기 시작한다(다 읽어야 /ready 200). 브로커가 없으면 local·ci만 경고로 끄고
// 그 밖은 여기서 시작에 실패한다. 이 도우미가 Kafka 클라이언트(네이티브 모듈)를 싣는다. 서비스를 닫은 뒤 끈다
const { startServiceControlSync } = await import('@peaket/platform/stream-worker');
const controlSync = startServiceControlSync(service, process.env);
// 업무 gRPC 포트(PEAKET_GRPC_PORT, 기본 50051)에 싣는 서비스. identity는 같은 주소(PEAKET_CORE_GRPC_URL)로 병합 확인과 흡수 계정 통지를 부른다(ADR-0421 결정 4)
const businessGrpcServices: GrpcServiceBinding[] = [
  {
    definition: corePackage().AccountMergeCheckService.service,
    handlers: accountMergeCheckHandlers({ wishes: service.app.get(WishLifecycle) }, (method, err) => {
      service.logger.error({ method, err }, 'AccountMergeCheckService 처리 실패');
    }),
  },
  {
    // ops-svc 홈 구성 게시(F-03-5). ops-svc만 부른다(내부 토큰·호출자 머리 확인은 처리기가 한다)
    definition: corePackage().CatalogAdminService.service,
    handlers: {
      ...publishHomeLayoutHandlers({
        publisher: service.app.get(PublishHomeLayout),
        ...(process.env.PEAKET_INTERNAL_TOKEN ? { token: process.env.PEAKET_INTERNAL_TOKEN } : {}),
        onError: (method, err) => {
          service.logger.error({ method, err }, 'CatalogAdminService 처리 실패');
        },
      }),
      // 홈 배너 이미지 두 단계 올리기(SCR-068, ADR-0148 결정 7). ops-svc만 부른다
      ...bannerUploadHandlers({
        uploads: service.app.get(BannerUploads),
        ...(process.env.PEAKET_INTERNAL_TOKEN ? { token: process.env.PEAKET_INTERNAL_TOKEN } : {}),
        onError: (method, err) => {
          service.logger.error({ method, err }, 'CatalogAdminService 배너 올리기 실패');
        },
      }),
    },
  },
  {
    // ops-svc CS 처리함의 문의 답변·진행 경과·닫기(F-06-5). ops-svc만 부른다.
    definition: supportCaseServiceDefinition(),
    handlers: supportCaseServiceHandlers({
      cases: service.app.get(SupportCases),
      ...(process.env.PEAKET_INTERNAL_TOKEN ? { token: process.env.PEAKET_INTERNAL_TOKEN } : {}),
      onError: (method, err) => {
        service.logger.error({ method, err }, 'SupportCaseService 처리 실패');
      },
    }),
  },
  {
    // ops-svc 알림 템플릿 제공자 제출·상태 확인(F-06-11, ADR-0391 결정 5). ops-svc만 부른다(내부 토큰은 서버 가로채기가 본다).
    definition: notificationTemplateServiceDefinition(),
    handlers: notificationTemplateHandlers({
      submissions: service.app.get(NotificationTemplateSubmissions),
      onError: (method, err) => {
        service.logger.error({ method, err }, 'NotificationTemplateService 처리 실패');
      },
    }),
  },
  {
    // F-06-1 POL-034: identity가 병합 트랜잭션 안에서 흡수 계정 주소를 한 번 넘기는 병합 통지(내부 토큰은 서버 가로채기가 본다)
    definition: mergeNoticeServiceDefinition(),
    handlers: mergeNoticeHandlers(service.app.get(NotificationIntake), (method, err) => service.logger.error({ err, method }, 'MergeNoticeService 처리 실패')),
  },
  {
    // 탈퇴 완료 통지(ADR-0681). identity가 이메일을 지우기 전에 읽어 넘긴다(내부 토큰은 서버 가로채기가 본다)
    definition: withdrawalNoticeServiceDefinition(),
    handlers: withdrawalNoticeHandlers(service.app.get(NotificationIntake), (method, err) => service.logger.error({ err, method }, 'WithdrawalNoticeService 처리 실패')),
  },
  {
    // 차례 임박 웹 푸시(ADR-0533). queue-svc만 부른다(내부 토큰은 서버 가로채기가 본다)
    definition: turnAlertServiceDefinition(),
    handlers: turnAlertHandlers(service.app.get(NotificationIntake), (method, err) => service.logger.error({ err, method }, 'TurnAlertService 처리 실패')),
  },
  {
    // 수사기관 자료 원천(F-03-8, ADR-0430 결정 4·5): ops-svc만 부르는 관련 게시물(관람 후기) 셈·뽑기, core_app 연결로 review를 읽기만 한다.
    // 부르는 쪽은 처리기가 늘 보고 PERMISSION_DENIED로 답하므로 토큰 가로채기 목록(CORE_INTERNAL_TOKEN_GRPC_SERVICES)에 넣지 않는다(F-03-8-src-b 감독 결정 T-3)
    definition: coreAuthorityPackage().AuthorityDataService.service,
    handlers: authorityDataHandlers({ reads: new AuthorityDataReads(new DrizzleAuthorityPosts(database)) }, { log: service.logger, ...(process.env.PEAKET_INTERNAL_TOKEN ? { internalToken: process.env.PEAKET_INTERNAL_TOKEN } : {}) }),
  },
  {
    // 분쟁·수사가 끝날 때까지 굿즈 수령인·소명 본문을 지우지 않는 표시(ADR-0586). ops-svc만 부른다
    definition: retentionHoldServiceDefinition(),
    handlers: retentionHoldHandlers(RETENTION_TARGET_KINDS, new DrizzleRecordHolds(database, systemClock), (method, err) => service.logger.error({ err, method }, 'RetentionHoldService 처리 실패')),
  },
  // 팬에게 보이는 예매 제한·부정 예매 소명 사본. ops-svc는 업무 포트 하나(PEAKET_CORE_GRPC_URL)로만 부른다
  ...supportViewServices(supportViewOptions),
  reclaimAppealService({
    reclaims: supportReclaims,
    ...(process.env.PEAKET_INTERNAL_TOKEN ? { token: process.env.PEAKET_INTERNAL_TOKEN } : {}),
    onError: (method, err) => service.logger.error({ method, err }, 'ReclaimAppealService 처리 실패'),
  }),
  appealRecordService({
    records: appealRecords,
    ...(process.env.PEAKET_INTERNAL_TOKEN ? { token: process.env.PEAKET_INTERNAL_TOKEN } : {}),
    onError: (method, err) => service.logger.error({ method, err }, 'AppealRecordService 처리 실패'),
  }),
  merchReturnService({
    returns: merchReturns,
    ...(process.env.PEAKET_INTERNAL_TOKEN ? { token: process.env.PEAKET_INTERNAL_TOKEN } : {}),
    onError: (method, err) => service.logger.error({ method, err }, 'MerchReturnService 처리 실패'),
  }),
];
// 실제로 싣는 정의의 이름이 목록(src/grpc-services.ts)과 다르면 포트를 열기 전에 시작을 멈춘다
assertCoreGrpcServices(businessGrpcServices.map((s) => grpcServiceNameOf(s.definition)));
// 업무 gRPC 포트도 준비 표시에 건다(IR-04). 포트를 열기 전에는 /ready가 200이 아니다
service.readiness.register('grpc');
await service.listen();
// HTTP가 뜬 뒤에 열고, 닫을 때는 이 포트를 먼저 닫는다
grpc = await startGrpcServer({
  host: process.env.PEAKET_GRPC_HOST ?? '0.0.0.0',
  // 포트는 공용 설정(PEAKET_GRPC_PORT, 기본 50051)이다. 부하 분산 프로필·호출 지표는 공용 설정·지표 묶음을 쓴다(BAS-080)
  port: service.config.grpcPort,
  profile: service.config.grpcLbProfile,
  metrics: service.metrics,
  // 목록의 서비스(CS 처리함·알림 템플릿·병합 통지)만 내부 토큰을 서버 가로채기에서 먼저 검사한다(다른 서비스는 지금처럼 처리기가 본다)
  ...(process.env.PEAKET_INTERNAL_TOKEN ? { internal: { token: process.env.PEAKET_INTERNAL_TOKEN, services: CORE_INTERNAL_TOKEN_GRPC_SERVICES } } : {}),
  services: businessGrpcServices,
});
service.readiness.complete('grpc');
service.logger.info({ port: grpc.port }, '업무 gRPC 포트를 열었다');

// 병합 통지는 위 업무 포트에 있다. 옛 동결 로컬 설정(전용 포트 PEAKET_NOTIFY_GRPC_PORT)이 있으면 그 포트에도 같은 서비스를 연다(ADR-0421 결정 4)
let notifyGrpc: StartedGrpcServer | undefined;
const notifyGrpcPort = process.env.PEAKET_NOTIFY_GRPC_PORT;
if (notifyGrpcPort !== undefined && notifyGrpcPort !== '') {
  const port = Number(notifyGrpcPort);
  if (!Number.isInteger(port) || port < 0 || port > 65_535) throw new Error(`PEAKET_NOTIFY_GRPC_PORT가 올바르지 않다: ${notifyGrpcPort}`);
  notifyGrpc = await startGrpcServer({
    host: process.env.PEAKET_GRPC_HOST ?? '0.0.0.0',
    port,
    profile: service.config.grpcLbProfile,
    metrics: service.metrics,
    ...(process.env.PEAKET_INTERNAL_TOKEN ? { internal: { token: process.env.PEAKET_INTERNAL_TOKEN, services: ['peaket.core.v1.MergeNoticeService'] } } : {}),
    services: [
      {
        definition: mergeNoticeServiceDefinition(),
        handlers: mergeNoticeHandlers(service.app.get(NotificationIntake), (method, err) => service.logger.error({ err, method }, 'MergeNoticeService 처리 실패')),
      },
    ],
  });
  service.logger.info({ port: notifyGrpc.port }, '알림 병합 통지 전용 gRPC 포트도 열었다');
}
// 시작 따라잡기(ADR-0271 결정 12) → 사전 첫 읽기 → 주기 일. 둘 다 준비 확인에 넣지 않는다: 그동안 /ready는 200이고 검색은 표에 있는 줄로, 자동완성은 빈 후보·no-store로 답한다(결정 14)
await searchTimers.start();
zeroQueries.start();

// 웹훅 발송기(BUILD_ORDER BAT-610 잔여). PEAKET_WEBHOOK_WORKER=off면 켜지 않는다. 저장소는 core_notify 연결이다(ADR-0351)
const webhookWorker =
  process.env.PEAKET_WEBHOOK_WORKER === 'off'
    ? undefined
    : new WebhookWorker(new WebhookDispatcher({ store: new DrizzleWebhookStore(notifyDatabase, partnerInboxSignals), transport: new HttpsWebhookTransport(localWebhookReceiverFromEnv(process.env)), clock: systemClock, isRetryPaused: () => isBackgroundWorkPaused(controlSync?.sync.settings, 'webhook-retry'), onDead: () => notifySignals.webhookDead() }), systemClock);
webhookWorker?.start();

// BAT-455 팬 알림 발송기(GAT-250). PEAKET_NOTIFY_WORKER=off면 켜지 않는다. 원장 저장소는 core_notify 연결이다
const fanNotifyWorker = process.env.PEAKET_NOTIFY_WORKER === 'off' ? undefined : service.app.get(FanNotificationWorker);
// F-06-3-notice 파트너 알림 발송기. 팬 워커와 같은 스위치를 쓴다
const partnerNotificationWorker = process.env.PEAKET_NOTIFY_WORKER === 'off' ? undefined : service.app.get(PartnerNotificationWorker);
// F-06-9 GAT-252 T1: 원장 기준 예산을 시작 때 한 번 읽고(실패는 fail-closed) 30초마다 갱신한다.
// 제공자 지표 폴러도 30초마다 원장을 읽고, 시작 때 바로 한 번 읽는다
await notifyBudgetGuard.refresh();
notifyBudgetGuard.start();
notifyUsagePoller.start();
fanNotifyWorker?.start();
// 오픈 알림·취소표 알림의 대량 발송(ADR-0557). 낱건 발송기와 함께 켜고, PEAKET_NOTIFY_BROADCAST=off면 이것만 끈다
const broadcastLoop = !fanNotifyWorker || process.env.PEAKET_NOTIFY_BROADCAST === 'off' ? undefined : service.app.get(BroadcastLoop);
broadcastLoop?.pauseWhile(() => isBackgroundWorkPaused(controlSync?.sync.settings, 'bulk-notifications'));
broadcastLoop?.start();
partnerNotificationWorker?.start();

// F-06-1-wallet 월렛 열기 안내 예약 생산자(ADR-0438). 끄기 값이나 ticket gRPC 주소가 없으면 켜지 않고 한 줄만 남긴다.
// 주기는 PEAKET_WALLET_REMINDER_EVERY_MS(기본 5분 [가정])다
const walletReminderEveryRaw = process.env.PEAKET_WALLET_REMINDER_EVERY_MS;
const walletReminderEveryMs = walletReminderEveryRaw === undefined ? WALLET_REMINDER_EVERY_MS : Number(walletReminderEveryRaw);
if (!Number.isFinite(walletReminderEveryMs) || walletReminderEveryMs <= 0) throw new Error('PEAKET_WALLET_REMINDER_EVERY_MS는 0보다 큰 숫자여야 합니다');
const walletReminderProducer = process.env.PEAKET_WALLET_REMINDER === 'off' || !ticketGrpc ? undefined : service.app.get(WalletOpenReminderProducer);
if (walletReminderProducer) walletReminderProducer.start(walletReminderEveryMs);
else service.logger.info({ kind: 'wallet-reminder-wiring', reason: process.env.PEAKET_WALLET_REMINDER === 'off' ? 'off' : 'no-ticket-grpc' }, '월렛 안내 예약 생산자를 켜지 않는다');

// 답변 뒤 14일 [가정] 자동 닫기(docs/data.md inquiry.closed_at). PEAKET_INQUIRY_AUTO_CLOSE=off면 켜지 않는다.
// 조건부 UPDATE가 행마다 한 번만 닫아 여러 파드가 겹쳐 돌아도 같다
const inquiryAutoClose = process.env.PEAKET_INQUIRY_AUTO_CLOSE === 'off' ? undefined : service.app.get(InquiryAutoClose);
inquiryAutoClose?.start();

// 탈퇴 사건 소비자(그룹 peaket.core-svc.<환경>)와 다시 정리 반복. DB는 소비자 전용 core_app 풀이다(후기 파기·다시 정리 예약과 보류 표 held_event, 리뷰 K2)
let consumers: CoreConsumers | undefined;
let closing: Promise<void> | undefined;
if (!kafka.enabled) service.logger.warn({ dep: 'kafka' }, kafka.warning);
else {
  // 탈퇴 사건 소비자는 브로커 주소가 있을 때만 싣는다(local·ci에서 브로커 없이 뜰 때는 싣지 않는다)
  const { startCoreConsumers } = await import('./consumers/start.js');
  const pod = (process.env.PEAKET_POD ?? process.env.HOSTNAME ?? 'local').slice(0, 64);
  // 파기 UPDATE·다시 정리 예약도 소비자 풀로 쓴다(처리기와 반복이 같은 Reviews). 후기 유스케이스의 나머지 의존은 서비스 조립의 것을 그대로 쓴다
  const consumerReviews = new Reviews({
    store: new DrizzleReviewStore(consumerDatabase),
    events: service.app.get(REVIEW_EVENT_DIRECTORY),
    eligibility: service.app.get(REVIEW_ELIGIBILITY),
    fanProfile: service.app.get(FAN_PROFILE),
    notifier: service.app.get(REVIEW_NOTIFIER),
    cases: service.app.get(REVIEW_CASE_SINK),
    clock: systemClock,
  });
  // F-06-8 trade.orders 소비자 전용 알림 intake(IR068-10): 확정 사건이 몰려도 API 요청 풀을 쓰지 않는다(docs/streaming.md §2.6).
  // 저장소·보류 표·catalog 읽기는 소비자 풀(core_app, 최대 2), 작업·중복·알림함 쓰기는 발송기 풀(core_notify)이다.
  const bookingConsumerIntake = new NotificationIntake({
    store: new DrizzleFanNotifyStore(consumerDatabase),
    jobWriter: new DrizzleNotificationIntakeWriter(notifyDatabase),
    clock: systemClock,
    optOutKey: service.app.get(FAN_NOTIFY_OPTOUT_KEY),
    ...(bookingNotice ? { noticeReader: bookingNotice } : {}),
    catalog: new CatalogBookingNoticeView(new DrizzleCatalogRepository(consumerDatabase, partnerDatabase, systemClock)),
    ...(ticketGrpc ? { orderTransfers: new GrpcOrderTransfers(ticketGrpc, lbProfile) } : {}),
    heldEvents: new DrizzleNotifyHeldEvents(consumerDatabase),
    signals: notifySignals,
  });
  if (!ticketGrpc) service.logger.warn({ kind: 'notify-order-transfers-wiring' }, 'PEAKET_TICKET_GRPC_URL이 없어 회차 취소·연기를 양도받은 사람에게 알리지 않는다');
  // 파트너 웹훅에 넣을 사건(ADR-0564). 회차의 판매자는 소비자 풀로 읽고 발송 행은 발송기 풀(core_notify)로 넣는다. 보내는 일은 webhookWorker가 한다
  const purchaseHttp = process.env.PEAKET_PURCHASE_HTTP_URL;
  const webhookSources = new WebhookSources({
    dispatcher: new WebhookDispatcher({ store: new DrizzleWebhookStore(notifyDatabase, partnerInboxSignals), transport: { send: () => Promise.reject(new Error('소비자는 웹훅을 보내지 않는다')) }, clock: systemClock }),
    owners: new DrizzlePartnerInboxSubjects(consumerDatabase),
    clock: systemClock,
    logger: service.logger,
    ...(purchaseHttp ? { cancellations: new HttpOrderCancellations(createExternalHttpClient({ provider: 'purchase-svc', baseUrl: purchaseHttp, timeoutCapMs: 300 }), process.env.PEAKET_INTERNAL_TOKEN) } : {}),
  });
  if (!purchaseHttp) service.logger.warn({ kind: 'webhook-sources-wiring' }, 'PEAKET_PURCHASE_HTTP_URL이 없어 주문 취소 웹훅(order.cancelled)을 만들지 않는다');
  const consumerOrders = new DrizzleShopOrderStore(consumerDatabase, systemClock);
  consumers = startCoreConsumers({
    env: kafka.env,
    brokers: kafka.brokers,
    clientId: `${SERVICE}-${kafka.env}-${pod}`,
    auth: kafka.auth,
    database: consumerDatabase,
    handler: new CoreEventsHandler({
      accountsWithdrawn: new CoreAccountEventHandler(
        new ReviewAccountWithdrawnHandler(consumerReviews, undefined, { logger: service.logger }),
        new CatalogAccountWithdrawnHandler(new WishLifecycle(new DrizzleCatalogRepository(consumerDatabase, consumerDatabase, systemClock)), { logger: service.logger }),
        new CatalogAccountMergedHandler(new WishLifecycle(new DrizzleCatalogRepository(consumerDatabase, consumerDatabase, systemClock)), { logger: service.logger }),
        new WithdrawalRetention(consumerDatabase, systemClock),
      ),
      saleChanged: new CoreEventSaleChangedHandler(new DrizzleEventSaleStateStore(consumerDatabase), seatsReader!, {
        logger: service.logger,
        // 매진이 풀리면 취소표 알림 차례를 잡는다(notify §6). 같은 판은 한 번만 잡힌다
        onReopened: (e) => service.app.get(BroadcastPlanner).saleReopened(e),
        onSoldOut: (e) => webhookSources.soldOut(e),
      }),
      // 회차·판매자는 소비자 풀(core_app)로 읽고, 알림함에는 발송기 풀(core_notify)로 넣는다(ADR-0517)
      settlements: new SettlementNoticeHandler(
        new PartnerInboxSources({ subjects: new DrizzlePartnerInboxSubjects(consumerDatabase), writer: new DrizzlePartnerInboxWriter(notifyDatabase, partnerInboxSignals), mails: new DrizzlePartnerNoticeStore(notifyDatabase, partnerInboxSignals), clock: systemClock }),
        webhookSources,
      ),
      tickets: new TicketEventsHandler(
        new TicketEndedHandler(new MerchLinkedCancel({ store: consumerOrders, refunds: new SystemRefunds({ store: consumerOrders, payments: grpcPayments ?? unavailableMerchPayments, clock: systemClock, signals: shopSignals, logger: service.logger }) }), ticketsReader!),
        new PaperExchangeNoticeHandler(bookingConsumerIntake, ticketsReader!),
      ),
    }),
    notify: new NotifyEventHandler({ intake: bookingConsumerIntake, logger: service.logger, orderReader, webhooks: webhookSources }),
    booking: { intake: bookingConsumerIntake, reader: orderReader, alerts: new DrizzleBroadcastEvents(consumerDatabase) },
    recheck: consumerReviews,
    registry: service.metrics.registry,
    logger: service.logger,
  });
  consumers.started.catch((err: unknown) => {
    service.logger.error({ dep: 'kafka', err: errorSummary(err) }, 'Kafka 소비자를 켜지 못해 core-svc를 끝낸다');
    process.exitCode = 1;
    void shutdown();
  });
}

process.once('SIGTERM', () => {
  void shutdown();
});

/** 종료 차례(SIGTERM, 소비자 시작 실패). 두 번 불러도 한 번만 한다 */
function shutdown(): Promise<void> {
  closing ??= (async () => {
    webhookWorker?.stop();
    fanNotifyWorker?.stop();
    broadcastLoop?.stop();
    clearInterval(merchReturnNotices);
    clearInterval(merchOrderNoticeTimer);
    partnerNotificationWorker?.stop();
    walletReminderProducer?.stop();
    notifyBudgetGuard.stop();
    notifyUsagePoller.stop();
    inquiryAutoClose?.stop();
    await notifyGrpc?.close();
    searchTimers.stop();
    searchPoolWarming.stop();
    // 남은 0건 검색어 수를 한 번 더한다(그 뒤 들어온 검색의 몫은 잃는다. 목록 횟수는 대략이다)
    await zeroQueries.stop();
    // Kafka 소비자를 먼저 멈춘다(받기를 멈추고 처리 중인 키를 마친 뒤 커밋). 실패해도 나머지는 그대로 끝낸다
    await consumers?.stop().catch((err: unknown) => service.logger.error({ dep: 'kafka', err: errorSummary(err) }, 'Kafka 소비자 멈추기 실패(나머지는 그대로 끝낸다)'));
    // gRPC 포트를 HTTP보다 먼저 닫는다: 새 호출을 받지 않고 처리 중인 호출이 끝난 뒤에 DB 연결을 닫는다
    await grpc?.close().catch((err: unknown) => service.logger.error({ err }, 'core-svc gRPC 종료 실패(나머지는 그대로 끝낸다)'));
    // 받는 요청을 마치고 identity 채널과 DB 연결을 닫는다
    supportGrpc?.forceShutdown();
    await service
      .close()
      .catch((err: unknown) => service.logger.error({ err }, 'core-svc 종료 실패'))
      .finally(() => {
        adminAuthz.close();
        memberCodes.close();
        imageJobWorker.stop();
        imageWorkerProc?.close();
        if ('close' in seatmapParser) seatmapParser.close();
        if (reviewEligibility instanceof GrpcReviewEligibility) reviewEligibility.close();
        fanProfile.close();
        grpcPayments?.close();
        heldTickets?.close();
        partnerTodo.sources?.close();
        accountPhones.close();
        void queueRedis?.close();
        void shopRedis?.close();
        void supportRedis?.close();
        // 종료 세션 목록 소비는 서비스를 닫은 뒤(처리 중인 요청이 끝난 뒤) 끈다(ADR-0333 결정 2)
        return Promise.all([controlSync?.close(), database.close(), partnerDatabase.close(), opsDatabase.close(), consumerDatabase.close(), searchDatabase.close(), notifyDatabase.close()]);
      });
  })();
  return closing;
}
