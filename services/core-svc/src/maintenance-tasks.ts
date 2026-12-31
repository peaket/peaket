// core-svc relay 프로세스의 정비 일(identity-svc relay의 maintenanceTasks와 같은 꼴, ADR-0086·ADR-0261 결정 7·9, BUILD_ORDER HOT-250).
// 판매 자격 명단 파기(sale-eligibility-purge)와 사본 다시 넘기기(sale-eligibility-copy)다. 정비 역할 연결(PEAKET_MAINTENANCE_DATABASE_URL, 모든 테넌트)을 쓴다.
// 그 로그인 사용자는 core_maintenance 역할(마이그레이션 0008)에 들어 있어야 한다(리뷰 S7).
// 사본을 쓰는 쪽은 소유자 결정 대기라 사본 어댑터는 늘 실패하는 어댑터다(지표 sale_eligibility_copy_unwired_total, 일은 실패로 끝나 정비 실패 지표에도 남는다).
import { purgeDisplayRevisions } from './display-revision-retention.js';
import { IMAGE_RECORD_PURGE_BATCH, purgeImageTakedowns, purgeImageViews } from './production-image-record-retention.js';
import { type Clock, type Database, type MaintenanceMetrics, type MaintenanceTask, type PlatformLogger, createPlatformLogger, describeDropFailures, deleteInBatches, dropMonthlyPartitions, ensureMonthlyPartitions, loadPlatformConfig, monthlyPartitionsAhead, recordErasure } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import { purgeFraudAppealNotices, RETENTION_BATCH, withdrawalRetentionTasks } from './withdrawal-retention.js';
import {
  DRAFT_RETENTION_MS,
  DrizzleDisplayImageHolds,
  DrizzlePartnerDraftImageLeftovers,
  sweepDraftImages,
  LogCdnInvalidation,
  retainDisplayImages,
  PlaceProductionImages,
  DrizzleProductionImagePlacement,
  DrizzleSaleConfigFacts,
  DrizzleSaleConfigMaintenanceStore,
  DrizzleSaleConfigReader,
  DrizzleSaleConfigStore,
  DrizzleSaleMaintenanceStore,
  DrizzleSaleStore,
  LocalFolderImageStore,
  PublishSaleConfigs,
  S3ImageObjectStore,
  SaleConfigMetrics,
  type SaleEligibilityCopy,
  SaleEligibilityMetrics,
  assemblePgAssignmentPublisher,
  saleConfigMaintenanceTasks,
  saleEligibilityMaintenanceTasks,
  UnwiredSaleEligibilityCopy,
  type SaleConfigStore,
  type SaleOpen,
} from './modules/catalog/index.js';
import { DrizzleKopisCatalogFacts, DrizzleKopisReportStore, type KopisGateway, type KopisOverdueCases, type KopisPause, KopisSignals, kopisReportTasks, OutboxKopisOverdueCases, type ReconciledLedger } from './modules/kopis/index.js';
import { PARTNER_INBOX_RETENTION_DAYS } from './modules/notify/index.js';
import { DrizzleReviewStore, reviewMaintenanceTasks } from './modules/review/index.js';
import { DrizzleInquiryRetentionStore, INQUIRY_RETENTION_TASK, inquiryRetentionTask } from './modules/support/index.js';
import { DrizzleShopOrderStore, type MerchPayments, MerchUnclaimed, MERCH_UNCLAIMED_TASK, PRODUCT_ATTRIBUTES_TASK, ProductAttributesCheck, type ShopSignals } from './modules/shop/index.js';

/**
 * 후기 정비 일은 임시조치 끝내기(review-temp-block-expire, 매일)와 이전 판이 남긴 후기 행 고치기(review-purge-legacy, 정비 시간, ADR-0278·W8-audit2a 리뷰 A2)다.
 * shop 정비 일은 상품 속성 검증(product-attributes-check, 정비 시간 안 04:40 KST [가정], ADR-0300 결정 2)과 미수령 자동 취소(merch-unclaimed-cancel, 매일 10:00 KST [가정] 뒤 영업일,
 * ADR-0301 결정 5)다. 둘은 서비스 역할 연결(core_app, PEAKET_DATABASE_URL)이 있을 때만 돈다(BAT-600)
 */
/**
 * 공연예술통합전산망 1일 전송 연결(ADR-0433 결정 2). 원장 읽기(실제 어댑터는 남긴 몫 G-1)와 전산망 보내기(HttpKopisGateway, PEAKET_KOPIS_URL)를 준다.
 * CS 처리함 건(남긴 몫 G-2)이 없으면 로그 어댑터, 지표 면이 없으면 등록부에 달지 않은 새 면을 쓴다.
 * 명령 9 멈춤 포트(ADR-0445 결정 4·5)가 없으면 늘 실행한다
 */
export interface KopisWiring {
  ledger: ReconciledLedger;
  gateway: KopisGateway;
  cases?: KopisOverdueCases;
  signals?: KopisSignals;
  pause?: KopisPause;
}

export const CORE_MAINTENANCE_TASK_NAMES = ['sale-eligibility-purge', 'sale-eligibility-copy', 'partner-draft-purge', 'partner-draft-image-sweep', 'sale-config-publish', 'review-temp-block-expire', 'review-report-retention', 'review-takedown-retention', 'review-purge-legacy', 'review-image-place', 'review-image-cleanup', PRODUCT_ATTRIBUTES_TASK, MERCH_UNCLAIMED_TASK, 'notification-delivery-partitions', 'notification-delivery-purge', 'notification-subscription-expired', 'notification-dedup-purge', 'notification-direct-address-purge', 'notification-broadcast-purge', 'notification-cs-case-purge', 'partner-notification-purge', 'partner-inbox-purge', INQUIRY_RETENTION_TASK, 'display-revision-purge', 'production-image-record-retention', 'production-image-place', 'display-image-retention', 'fraud-appeal-notice-purge', 'webhook-delivery-purge', 'withdrawal-separate', 'notification-inbox-retention', 'merch-recipient-retention', 'appeal-body-retention'] as const;

/** 한 문장(한 트랜잭션)에 지우는 줄 수 [가정](docs/devops.md §7.2 '파티션 표'의 나눠 지우기) */
const PARTNER_INBOX_PURGE_BATCH = 10_000;

/** 보관 기간이 지난 알림을 묶음으로 나눠 끝까지 지우고 지운 수를 준다. 멈춤 신호를 받으면 다음 묶음을 시작하지 않고 남은 것은 다음 정비가 지운다 */
async function purgePartnerInbox(database: Database, clock: Clock, signal?: AbortSignal): Promise<number> {
  const before = new Date(clock.now() - PARTNER_INBOX_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();
  let total = 0;
  while (!signal?.aborted) {
    // 바깥에도 기한 조건을 둔다. 없으면 묶음이 클 때 표 전체를 훑는다
    const r = await database.db.execute(sql`
      delete from partner_inbox where created_at < ${before}::timestamptz and id in (
        select id from partner_inbox where created_at < ${before}::timestamptz order by created_at limit ${PARTNER_INBOX_PURGE_BATCH})`);
    const deleted = r.rowCount ?? 0;
    total += deleted;
    if (deleted < PARTNER_INBOX_PURGE_BATCH) break;
  }
  return total;
}

const WEBHOOK_DELIVERY_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
async function purgeWebhookDeliveries(database: Database, clock: Clock, limit: number): Promise<number> {
  const before = new Date(clock.now() - WEBHOOK_DELIVERY_RETENTION_MS).toISOString();
  const r = await database.db.execute(sql`
    delete from webhook_delivery where finished_at < ${before}::timestamptz and id in (
      select id from webhook_delivery where finished_at < ${before}::timestamptz order by finished_at limit ${limit})`);
  return r.rowCount ?? 0;
}

/** 초안은 한 줄이 최대 12MiB라 알림보다 작게 나눈다 [가정] */
const PARTNER_DRAFT_PURGE_BATCH = 200;
async function purgePartnerDrafts(database: Database, clock: Clock, limit: number): Promise<number> {
  const before = new Date(clock.now() - DRAFT_RETENTION_MS).toISOString();
  const r = await database.db.execute(sql`
    delete from partner_draft where updated_at < ${before}::timestamptz and (promoter_id, account_id, id) in (
      select promoter_id, account_id, id from partner_draft where updated_at < ${before}::timestamptz order by updated_at limit ${limit})`);
  return r.rowCount ?? 0;
}

type ImageObjects = S3ImageObjectStore | LocalFolderImageStore;

/** 웹 요청과 같은 그림 저장소. 버킷이 앞서고, 둘 다 없으면 undefined */
function imageObjectStoreOf(env: NodeJS.ProcessEnv): ImageObjects | undefined {
  const imageBucket = env.PEAKET_IMAGE_BUCKET;
  if (imageBucket) {
    return new S3ImageObjectStore({
      bucket: imageBucket,
      region: env.PEAKET_IMAGE_S3_REGION ?? 'ap-northeast-2',
      ...(env.PEAKET_IMAGE_S3_ENDPOINT ? { endpoint: env.PEAKET_IMAGE_S3_ENDPOINT } : {}),
      ...(env.PEAKET_IMAGE_S3_KMS_KEY_ID ? { kmsKeyId: env.PEAKET_IMAGE_S3_KMS_KEY_ID } : {}),
      ...(env.PEAKET_ENV ? { env: env.PEAKET_ENV } : {}),
    });
  }
  const imageStoreDir = env.PEAKET_IMAGE_STORE_DIR;
  return imageStoreDir ? new LocalFolderImageStore(imageStoreDir) : undefined;
}

/** 알림 발송 원장의 월 파티션 만들기와 지우기 */
function notificationDeliveryTasks(database: Database, clock: Clock, maintenanceMetrics: MaintenanceMetrics | undefined): MaintenanceTask[] {
  // BAT-455: notification_delivery 월 파티션(90일 보존, docs/data.md §2 '파티션 표 규칙'). 날짜를 박은 첫 파티션을 두지 않는다
  // F-01-11-s2 OPS-140: ensure 뒤에 미리 만든 달 수를 재서 partitions_ahead{service,table}을 낸다. DDL 권한 없이 pg_class만 읽는다
  const deliverySpec = { table: 'notification_delivery', key: 'timestamptz' } as const;
  return [
    {
      name: 'notification-delivery-partitions',
      when: 'daily',
      run: async () => {
        const labels = { service: maintenanceMetrics?.service ?? '', table: deliverySpec.table };
        try {
          const r = await ensureMonthlyPartitions(database, clock, deliverySpec);
          maintenanceMetrics?.partitionsAhead.set(labels, await monthlyPartitionsAhead(database, clock, deliverySpec));
          return r;
        } catch (err) {
          // 파티션이 모자란 채로 다음 날까지 조용히 지나가지 않게 0을 먼저 적고 원래 오류를 다시 던진다
          maintenanceMetrics?.partitionsAhead.set(labels, 0);
          throw err;
        }
      },
    },
    {
      name: 'notification-delivery-purge',
      when: 'window',
      run: async () => {
        const r = await dropMonthlyPartitions(database, clock, deliverySpec, async (p) => {
          if (Date.parse(p.to) > clock.now() - 90 * 24 * 60 * 60 * 1000) return false;
          // 파티션 떼기는 트랜잭션 밖이라 지우기 전에 적는다. 지우기가 실패해 내일 다시 적어도 기록은 하나다(ADR-0555)
          await database.transaction((tx) => recordErasure(tx, clock, { service: 'core-svc', target: 'notification-delivery', basis: 'RETENTION_EXPIRED', refs: [p.name], erasedAt: clock.now() }, 'function'));
          return true;
        });
        // 실패를 버리면 일이 성공으로 끝나 다시 하지도 경보가 울리지도 않는다(F-09-2). 아직 지울 때가 아닌 달(blocked)은 실패가 아니다
        if (r.failed.length > 0) throw new Error(`notification_delivery 파티션을 지우지 못했다: ${describeDropFailures(r)}`);
      },
    },
  ];
}

const PROVIDER_EVENT_KEEP_MS = 90 * 24 * 60 * 60_000;

async function purgeProviderEvents(database: Database, clock: Clock, limit: number): Promise<number> {
  const before = new Date(clock.now() - PROVIDER_EVENT_KEEP_MS).toISOString();
  const r = await database.db.execute(sql`
    delete from notification_provider_event where (provider, provider_event_id) in (
      select provider, provider_event_id from notification_provider_event where received_at < ${before}::timestamptz order by received_at limit ${limit})`);
  return r.rowCount ?? 0;
}

/** 알림 표에서 보관 기간이 지난 행 지우기 */
function notificationPurgeTasks(database: Database, clock: Clock, logger: PlatformLogger): MaintenanceTask[] {
  return [
    {
      name: 'notification-subscription-expired',
      when: 'daily',
      run: async () => void (await database.db.execute(sql`delete from notification_subscription ns using event e where e.id = ns.event_id and ((ns.kind = 'OPEN' and e.open_at <= now()) or e.ends_at <= now())`)),
    },
    { name: 'notification-dedup-purge', when: 'daily', run: async () => void (await database.db.execute(sql`delete from notification_dedup where created_at < now() - interval '7 days'`)) },
    // 메일·문자 제공자의 발송 결과 사건. 받은 지 90일 [가정] 뒤 지운다(docs/data.md §6)
    {
      name: 'notification-provider-event-purge',
      when: 'daily',
      run: (signal) => deleteInBatches(clock, (limit) => purgeProviderEvents(database, clock, limit), { batchSize: RETENTION_BATCH, ignoreWindow: true, ...(signal ? { signal } : {}) }),
    },
    // 보낸 뒤 바로 지우는 주소다. 발송기가 멈춰 남은 것만 여기서 지운다(ADR-0681)
    { name: 'notification-direct-address-purge', when: 'daily', run: async () => void (await database.db.execute(sql`delete from notification_direct_address where expires_at < now()`)) },
    // ADR-0557: 끝난 대량 발송은 30일 [가정] 뒤 지운다. 조각은 외래 키가 함께 지운다
    {
      name: 'notification-broadcast-purge',
      when: 'daily',
      run: async () => void (await database.db.execute(sql`delete from notification_broadcast where status in ('DONE', 'CANCELLED') and finished_at < now() - interval '30 days'`)),
    },
    // F-06-9 GAT-252-cs: 끝난(DONE·DEAD) CS 건 열기 행만 완료 30일 [가정] 뒤 지운다. 처리 중(PENDING·RETRYING) 행은 남긴다
    {
      name: 'notification-cs-case-purge',
      when: 'daily',
      run: async () => void (await database.db.execute(sql`delete from "notification_cs_case_job" where status in ('DONE', 'DEAD') and completed_at < now() - interval '30 days'`)),
    },
    // F-06-3-notice: 파트너 알림 원장에서 끝난(SENT·DEAD·EXPIRED) 행만 끝난 지 90일 [가정] 뒤 지운다. 처리 중인 행은 남긴다
    {
      name: 'partner-notification-purge',
      when: 'daily',
      run: async () => void (await database.db.execute(sql`delete from partner_notification where status in ('SENT', 'DEAD', 'EXPIRED') and finished_at < now() - interval '90 days'`)),
    },
    // ADR-0509 결정 8: 파트너 콘솔 알림은 만든 지 90일 [가정] 뒤 지운다. 읽음은 외래 키가 함께 지운다
    {
      name: 'partner-inbox-purge',
      when: 'daily',
      run: async (signal) => logger.info({ kind: 'partner-inbox-purge', deleted: await purgePartnerInbox(database, clock, signal) }, '보관 기간이 지난 파트너 알림을 지웠다'),
    },
  ];
}

/** 공연·초안 그림을 제자리로 옮기거나 지우는 일 */
function displayImageTasks(database: Database, clock: Clock, logger: PlatformLogger, imageObjects: ImageObjects): MaintenanceTask[] {
  const cdn = new LogCdnInvalidation(logger);
  // 관제가 내렸거나 법적 요청으로 중지한 공연의 그림(ADR-0582 결정 5·6). 요청이 바로 옮기고, 그때 실패한 것을 여기서 맞춘다
  const placer = new PlaceProductionImages(new DrizzleProductionImagePlacement(database), imageObjects, cdn, logger);
  const draftImages = new DrizzlePartnerDraftImageLeftovers(database);
  return [
    {
      name: 'production-image-place',
      when: 'daily',
      run: async (signal) => {
        const r = await placer.run({ signal });
        if (r.moved > 0 || r.failed > 0) logger.info({ kind: 'production-image-place', ...r }, '자리가 어긋난 공연 그림을 옮겼다');
        if (r.failed > 0) throw new Error(`공연 그림 ${r.failed}개를 있어야 할 자리로 옮기지 못했다`);
      },
    },
    // 임시저장에서 빠졌거나 초안과 함께 지워진 이미지(ADR-0607 결정 6). 요청이 바로 지우고, 남은 것을 여기서 지운다
    {
      name: 'partner-draft-image-sweep',
      when: 'daily',
      run: async (signal) => {
        const erased = await sweepDraftImages(draftImages, imageObjects, clock.now(), signal);
        if (erased > 0) logger.info({ kind: 'partner-draft-image-sweep', erased }, '임시저장에서 빠진 이미지를 지웠다');
      },
    },
    {
      name: 'display-image-retention',
      when: 'daily',
      run: async (signal) => {
        const r = await retainDisplayImages({ store: new DrizzleDisplayImageHolds(database), objects: imageObjects, invalidatePaths: (paths) => cdn.invalidatePaths(paths), clock, logger, signal });
        logger.info({ kind: 'display-image-retention', ...r }, '팬에게 보인 뒤 지운 그림을 옮기거나 기한이 지난 것을 지웠다');
        if (r.failed > 0) throw new Error(`지운 그림 ${r.failed}개를 옮기거나 지우지 못했다`);
      },
    },
  ];
}

function shopTasks(shop: { database: Database; payments: MerchPayments; signals: ShopSignals }, clock: Clock, logger: PlatformLogger): MaintenanceTask[] {
  const store = new DrizzleShopOrderStore(shop.database, clock);
  const attributes = new ProductAttributesCheck({ store, clock, signals: shop.signals, logger });
  const unclaimed = new MerchUnclaimed({ store, payments: shop.payments, clock, signals: shop.signals, logger });
  return [
    // 굿즈 수령인·소명 본문·탈퇴 계정의 알림 정보(docs/data.md §6). 정비 역할에는 그 칸을 열지 않아 서비스 역할로 돈다
    ...withdrawalRetentionTasks(shop.database, clock),
    { name: PRODUCT_ATTRIBUTES_TASK, when: 'window', run: (signal) => attributes.run(signal) },
    { name: MERCH_UNCLAIMED_TASK, when: 'daily', run: (signal) => unclaimed.run(signal) },
  ];
}

function kopisTasks(database: Database, clock: Clock, logger: PlatformLogger, kopis: KopisWiring): MaintenanceTask[] {
  return kopisReportTasks({
    ledger: kopis.ledger,
    gateway: kopis.gateway,
    catalog: new DrizzleKopisCatalogFacts(database),
    store: new DrizzleKopisReportStore(database),
    cases: kopis.cases ?? new OutboxKopisOverdueCases(database, clock),
    onsale: new DrizzleSaleConfigReader(database),
    clock,
    signals: kopis.signals ?? new KopisSignals(),
    log: logger,
    ...(kopis.pause ? { pause: kopis.pause } : {}),
  });
}

/**
 * relay 프로세스가 돌릴 정비 일 목록을 만든다. 정비 역할 연결(core_maintenance)로 명단을 파기·복사하고,
 * 후기·알림 정비는 늘 넣는다. 선택 연결(o)이 있으면 판매 설정 다시 쓰기·굿즈·공연예술통합전산망 일을 더한다.
 * 선택 연결이 없으면 그 일은 목록에 넣지 않는다. 공연예술통합전산망(o.kopis)이 없을 때는 경고 한 줄도 남긴다.
 * 명단 사본 어댑터(o.eligibilityCopy)가 없으면 넘길 수만 센다. metrics는 relay가 등록부에 단다.
 */
export function coreMaintenanceTasks(
  database: Database,
  clock: Clock,
  env: NodeJS.ProcessEnv = process.env,
  o: { eligibilityCopy?: SaleEligibilityCopy; saleConfigStore?: SaleConfigStore; opsDatabase?: Database; saleOpen?: SaleOpen; saleConfigMetrics?: SaleConfigMetrics; pgAssignmentPublisher?: import('./modules/catalog/index.js').PgAssignmentPublisher; saleReopen?: import('./modules/catalog/index.js').SaleReopenPort; shop?: { database: Database; payments: MerchPayments; signals: ShopSignals }; kopis?: KopisWiring; maintenanceMetrics?: MaintenanceMetrics } = {},
): { tasks: MaintenanceTask[]; metrics: SaleEligibilityMetrics } {
  const config = loadPlatformConfig(env);
  const logger = createPlatformLogger({ service: 'core-svc', env: config.env, version: config.version, clock, level: config.logLevel });
  // 넘기지 못한 명단 수 sale_eligibility_copy_pending과 사본 넘기기 결과(리뷰 C2). 등록부에 다는 것은 relay.ts
  const metrics = new SaleEligibilityMetrics();
  const tasks = saleEligibilityMaintenanceTasks(new DrizzleSaleMaintenanceStore(database), o.eligibilityCopy ?? new UnwiredSaleEligibilityCopy(), clock, logger, metrics);
  if (o.opsDatabase) {
    const store = o.saleConfigStore ?? new DrizzleSaleConfigStore(o.opsDatabase);
    // 정비 일도 승인과 같은 경로로 회차 결제사 지정을 payment에 다시 보낸다(F-07-4). 주소가 없으면 경고만 남는다
    const pgPublisher = o.pgAssignmentPublisher ?? assemblePgAssignmentPublisher(env, { warn: (m) => logger.warn({ kind: 'pg-assignment-publisher-wiring' }, m) });
    const publish = new PublishSaleConfigs(new DrizzleSaleStore(o.opsDatabase), store, new DrizzleSaleConfigFacts(o.opsDatabase), clock, o.saleOpen, o.saleConfigMetrics, logger, pgPublisher, o.saleReopen);
    tasks.push(...saleConfigMaintenanceTasks(new DrizzleSaleConfigMaintenanceStore(o.opsDatabase), publish, logger));
  }
  // 후기 사진 정리는 웹 요청과 같은 저장소를 써야 공개 파생본을 실제로 지운다(HOT-200 S3, 개발은 폴더).
  // 둘 다 없으면 사진 행만 남고 객체를 지우는 일은 등록하지 않는다.
  const imageObjects = imageObjectStoreOf(env);
  tasks.push(...reviewMaintenanceTasks(new DrizzleReviewStore(database), clock, imageObjects ? { images: { objects: imageObjects } } : {}));
  tasks.push(...notificationDeliveryTasks(database, clock, o.maintenanceMetrics));
  tasks.push(...notificationPurgeTasks(database, clock, logger));
  // ADR-0551: 보관 기간이 지난 문의를 지운다. 분쟁·수사 보전 표시가 있으면 남기고, 지운 문의는 파기 기록(ADR-0555)에 남긴다
  tasks.push(inquiryRetentionTask(new DrizzleInquiryRetentionStore(database), clock));
  // 팬에게 보인 공연·상품 표시의 기록(보인 기간이 끝난 뒤 6개월, ADR-0581)
  tasks.push({
    name: 'display-revision-purge',
    when: 'daily',
    run: async (signal) => logger.info({ kind: 'display-revision-purge', ...(await purgeDisplayRevisions(database, clock, undefined, signal)) }, '보존 기간이 지난 표시 기록을 지웠다'),
  });
  // 공연 그림을 내린 기록과 열어 본 기록(3년, ADR-0582 결정 7)
  tasks.push({
    name: 'production-image-record-retention',
    when: 'daily',
    run: async (signal) => {
      for (const purge of [purgeImageTakedowns, purgeImageViews]) {
        await deleteInBatches(clock, (limit) => purge(database, clock.now(), limit), { batchSize: IMAGE_RECORD_PURGE_BATCH, ignoreWindow: true, ...(signal ? { signal } : {}) });
      }
    },
  });
  // 팬에게 보인 뒤 지운 그림(ADR-0581 결정 5). 판본 지우기 다음에 두어 같은 날 함께 지운다
  if (imageObjects) tasks.push(...displayImageTasks(database, clock, logger, imageObjects));
  // ADR-0558: 부정 예매 소명 알림 상태는 이의 창과 이용 제한이 끝난 뒤 30일 [가정]에 지운다(docs/data.md fraud_appeal_notice)
  tasks.push({
    name: 'fraud-appeal-notice-purge',
    when: 'daily',
    run: (signal) => deleteInBatches(clock, (limit) => purgeFraudAppealNotices(database, clock, limit), { batchSize: RETENTION_BATCH, ignoreWindow: true, ...(signal ? { signal } : {}) }),
  });
  // 파트너 웹훅 발송 원장은 끝난 뒤 30일 [가정]에 지운다(docs/data.md §6, ADR-0564). 개인정보가 없어 파기 기록은 남기지 않는다
  tasks.push({
    name: 'webhook-delivery-purge',
    when: 'daily',
    run: (signal) => deleteInBatches(clock, (limit) => purgeWebhookDeliveries(database, clock, limit), { batchSize: PARTNER_INBOX_PURGE_BATCH, ignoreWindow: true, ...(signal ? { signal } : {}) }),
  });
  // 임시저장은 마지막 저장 뒤 90일 [가정]에 지운다(ADR-0607 결정 3). 정비 역할은 내용을 읽지 못한다
  tasks.push({
    name: 'partner-draft-purge',
    when: 'daily',
    run: (signal) => deleteInBatches(clock, (limit) => purgePartnerDrafts(database, clock, limit), { batchSize: PARTNER_DRAFT_PURGE_BATCH, ignoreWindow: true, ...(signal ? { signal } : {}) }),
  });
  if (o.shop) tasks.push(...shopTasks(o.shop, clock, logger));
  // 공연예술통합전산망 1일 전송(F-07-16, ADR-0433 결정 2). 원장 읽기 연결이 없으면 일을 넣지 않는다(판매·환급 경로와 상관없는 3등급 일)
  if (o.kopis) {
    tasks.push(...kopisTasks(database, clock, logger, o.kopis));
  } else {
    const missing = ['PEAKET_KOPIS_URL', 'PEAKET_PAYMENT_GRPC_ADDR', 'PEAKET_PURCHASE_GRPC_ADDR'].filter((k) => !env[k]);
    logger.warn({ kind: 'kopis-report-unwired', missing }, '대사가 끝난 원장 읽기 연결이 없어 공연예술통합전산망 1일 전송 일(kopis-report)을 등록하지 않는다');
  }
  return { tasks, metrics };
}
