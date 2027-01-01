// 서비스별 Outbox 릴레이 프로세스 시작(ADR-0116 결정 1·2, BUILD_ORDER FND-110).
// 서비스와 같은 이미지를 다른 시작 명령으로 띄운다: node --import @peaket/platform/telemetry/register dist/relay.js
// 배포는 `<서비스>-outbox-relay` Deployment(복제 2, deploy/charts/peaket-service의 outboxRelay)다. Lease 리더만 보내고 정비를 돈다.
import {
  createDatabase,
  createExternalHttpClient,
  createHotRedis,
  createPlatformLogger,
  inClusterLeaseApi,
  kafkaAuthFromEnv,
  loadOutboxRelayProcessConfig,
  loadPlatformConfig,
  memoryLeaseApi,
  platformMaintenanceTasks,
  startOutboxRelayProcess,
  startRelayControlSync, systemClock,
} from '@peaket/platform';
import { createKafkaProducer, kafkaOutboxPublisher } from '@peaket/platform/stream-worker';
import {
  assertDatabaseRole,
  assembleSaleReopen,
  CompositeSaleConfigStore,
  DrizzleEventReferenceSource,
  DrizzlePromoterStore,
  DrizzleSaleConfigStore,
  ELIGIBILITY_COPY_EVERY_MS,
  EVENT_REFERENCE_EXPORT_EVERY_MS,
  ExportEventReferences,
  HttpReservedSeatChanges,
  HttpPurchaseSaleOpen,
  QueueSaleConfigStore,
  QueueSaleEligibilityCopy,
  SaleConfigMetrics,
  SELLER_CHANGE_AUDIT_RETRY_EVERY_MS,
  SellerChangeAudits,
  ScaleChangeAudits,
  DrizzleExtraOpenAuditStore,
  DrizzleOpenDelayAuditStore,
  DrizzleScaleChangeAuditStore,
  ExtraOpenAudits,
  OpenDelayAudits,
  sellerChangeAuditSinkFromEnv,
  UnwiredSaleEligibilityCopy,
  UnwiredSaleOpen,
  analyticsIntakeFromEnv,
} from './modules/catalog/index.js';
import { coreMaintenanceTasks } from './maintenance-tasks.js';
import { assembleKopisWiring, SettingsKopisPause } from './modules/kopis/index.js';
import {
  DrizzleShopOrderStore,
  GrpcMerchPayments,
  intervalLoop,
  MERCH_LOOP_INTERVAL_MS,
  MERCH_REFUND_LOOP_INTERVAL_MS,
  MerchPaymentResults,
  MerchRefundRetry,
  MerchReturns,
  DrizzleMerchEscrowStore,
  DrizzleMerchReturnStore,
  GrpcMerchEscrow,
  MerchEscrow,
  MerchStockExpiry,
  MerchLinkedCancel,
  SystemRefunds,
  RedisMerchStock,
  ShopSignals,
  unavailableMerchPayments,
  unavailableMerchStock,
} from './modules/shop/index.js';

const SERVICE = 'core-svc';
const config = loadOutboxRelayProcessConfig(SERVICE, process.env);
const env = process.env.PEAKET_ENV ?? 'local';

// 릴레이 역할(Outbox 읽기·sent_at 고치기만)과 정비 역할(PgBouncer를 거치지 않는 주소)을 따로 받는다(docs/data.md §4의 7번)
const database = createDatabase({ url: config.outboxDatabaseUrl, applicationName: `${SERVICE}-outbox-relay`, max: 2 });
const maintenanceDatabase = createDatabase({ url: config.maintenanceDatabaseUrl, applicationName: `${SERVICE}-maintenance`, max: 2 });
// 운영은 MSK IAM: 작업자 전용 역할을 세션 이름 `<서비스>-outbox-relay-<환경>`으로 맡는다(PEAKET_KAFKA_AUTH=msk-iam, docs/streaming.md §2.6)
const producer = createKafkaProducer({ kind: 'outbox-relay', brokers: config.kafkaBrokers, clientId: `${SERVICE}-${env}-${config.pod}`, auth: kafkaAuthFromEnv(`${SERVICE}-outbox-relay`) });
await producer.connect();

// 관제 판매 승인·설정 사본 쓰기의 DB 역할(core_ops). 주소가 없으면 회차 판매 설정 다시 쓰기만 띄우지 않는다
const opsUrl = process.env.PEAKET_OPS_DATABASE_URL;
const opsDatabase = opsUrl ? createDatabase({ url: opsUrl, applicationName: `${SERVICE}-ops`, max: 2 }) : undefined;
// 소유자·슈퍼유저로 붙으면 행 보안이 조용히 꺼지므로 시작하지 않는다(ADR-0241)
if (opsDatabase) await assertDatabaseRole(opsDatabase, 'core_ops');
// 대기열 Redis의 회차 판매 설정 사본(판매 승인 LCH-080). 주소가 없으면 core DB 사본만 쓴다
const queueRedisUrl = process.env.PEAKET_QUEUE_REDIS_URL;
const queueRedis = queueRedisUrl ? await createHotRedis({ url: queueRedisUrl }) : undefined;
// 판매 자격 명단 사본도 같은 연결로 쓴다(ADR-0261 결정 9). 주소가 없으면 넘기지 못한 수만 센다
const eligibilityCopy = queueRedis ? new QueueSaleEligibilityCopy(queueRedis) : new UnwiredSaleEligibilityCopy();
const saleConfigStore = opsDatabase
  ? queueRedis
    ? new CompositeSaleConfigStore(new DrizzleSaleConfigStore(opsDatabase), new QueueSaleConfigStore(queueRedis))
    : new DrizzleSaleConfigStore(opsDatabase)
  : undefined;
// 정비 일도 판매 열기를 먼저 부른다(BAT-616, ADR-0327). purchase-svc 주소가 없으면 열기·사본은 'unwired'로 남는다
const saleOpenUrl = process.env.PEAKET_PURCHASE_HTTP_URL;
const saleOpen = saleOpenUrl
  ? new HttpPurchaseSaleOpen(createExternalHttpClient({ provider: 'purchase-svc', baseUrl: saleOpenUrl, timeoutCapMs: 3_000 }), process.env.PEAKET_INTERNAL_TOKEN)
  : new UnwiredSaleOpen();
const saleConfigMetrics = new SaleConfigMetrics();
// 정비 일도 재승인 때 남은 판매 중지 표시를 다시 푼다(F-07-4). 주소가 없으면 경고만 남긴다
const saleReopen = assembleSaleReopen(process.env, { warn: (m) => console.warn(JSON.stringify({ level: 'warn', kind: 'sale-reopen-wiring', msg: m })) });
// 굿즈 주문의 리더 반복 셋(재고 예약 만료·결과 당기기와 승인 명령 다시 보내기·미수령 환급 다시 부르기)과 shop 정비 일 둘(BAT-600, ADR-0300 결정 2·6·7, ADR-0301 결정 5).
// 서비스 역할 연결(core_app, PEAKET_DATABASE_URL)이 있을 때만 돈다. 재고 Redis(PEAKET_SHOP_REDIS_URL)나 payment-svc(PEAKET_PAYMENT_GRPC_ADDR)가 없으면 그 호출이 실패로 끝나고
// 반복은 다음 바퀴에 다시 한다(경고 로그)
const platformConfig = loadPlatformConfig(process.env);
const shopLogger = createPlatformLogger({ service: SERVICE, env: platformConfig.env, version: platformConfig.version, clock: systemClock, level: platformConfig.logLevel });
const shopUrl = process.env.PEAKET_DATABASE_URL;
const shopDatabase = shopUrl ? createDatabase({ url: shopUrl, applicationName: `${SERVICE}-relay-shop`, max: 2 }) : undefined;
if (shopDatabase) await assertDatabaseRole(shopDatabase, 'core_app');
else shopLogger.warn({ kind: 'shop-relay' }, 'PEAKET_DATABASE_URL이 없어 굿즈 주문의 만료·결과 당기기·환급 반복과 shop 정비 일을 돌리지 않는다');
const shopRedis = process.env.PEAKET_SHOP_REDIS_URL ? await createHotRedis({ url: process.env.PEAKET_SHOP_REDIS_URL }) : undefined;
const merchStock = shopRedis ? new RedisMerchStock(shopRedis) : unavailableMerchStock;
const paymentAddr = process.env.PEAKET_PAYMENT_GRPC_ADDR;
const grpcPayments = paymentAddr ? new GrpcMerchPayments(paymentAddr, platformConfig.grpcLbProfile) : undefined;
const grpcEscrow = paymentAddr ? new GrpcMerchEscrow(paymentAddr, platformConfig.grpcLbProfile) : undefined;
const merchPayments = grpcPayments ?? unavailableMerchPayments;
const shopSignals = new ShopSignals();
// 공연예술통합전산망 1일 전송의 실제 원장 읽기(F-07-16 G-1, ADR-0434 결정 8).
// PEAKET_KOPIS_URL·PEAKET_PAYMENT_GRPC_ADDR·PEAKET_PURCHASE_GRPC_ADDR가 모두 있을 때만 조립한다.
// 없으면 coreMaintenanceTasks가 kopis-report 일을 등록하지 않고 경고 한 줄을 남긴다.
const kopis = assembleKopisWiring(process.env, { log: shopLogger, profile: platformConfig.grpcLbProfile });
// 명령 9로 kopis-report 일을 멈추는 포트(F-07-16 G-3, ADR-0445 결정 4·5). 정비 일 공장보다 먼저 만들고, 설정 읽기는 relay 등록부가 생긴 뒤 붙인다.
// 그사이 깨어난 kopis-report는 첫 읽기를 한도까지 기다린다
const kopisPause = kopis ? new SettingsKopisPause({ log: shopLogger }) : undefined;
// 판매자 정보 결정의 ops 감사 재전송(F-07-9-audit, guidelines §8.1 'ops-svc 감사 기록 받기(core-svc …)' 행): core_ops 연결로 미전송 결정을 읽어
// 30분 [가정]마다 다시 보낸다. core_ops 주소가 없으면 고리를 걸지 않고, ops 주소·내부 토큰이 없으면 늘 일시 실패라 행이 미전송으로 남는다(경보로 보인다)
const sellerChangeAudits = opsDatabase ? new SellerChangeAudits(new DrizzlePromoterStore(opsDatabase, systemClock), sellerChangeAuditSinkFromEnv(process.env), systemClock, shopLogger) : undefined;
// 회차 규모 올리기의 사유도 같은 길과 같은 간격으로 다시 보낸다(POL-030)
const scaleChangeAudits = opsDatabase ? new ScaleChangeAudits(new DrizzleScaleChangeAuditStore(opsDatabase), sellerChangeAuditSinkFromEnv(process.env), systemClock, shopLogger) : undefined;
const openDelayAudits = opsDatabase ? new OpenDelayAudits(new DrizzleOpenDelayAuditStore(opsDatabase), sellerChangeAuditSinkFromEnv(process.env), systemClock, shopLogger) : undefined;
const extraOpenAudits = opsDatabase ? new ExtraOpenAudits(new DrizzleExtraOpenAuditStore(opsDatabase), sellerChangeAuditSinkFromEnv(process.env), systemClock, shopLogger) : undefined;
if (!sellerChangeAudits) shopLogger.warn({ kind: 'seller-change-audit-relay' }, 'PEAKET_OPS_DATABASE_URL이 없어 판매자 정보 결정 감사 재전송 고리를 돌리지 않는다');
else if (!process.env.PEAKET_OPS_HTTP_URL || !process.env.PEAKET_INTERNAL_TOKEN) shopLogger.warn({ kind: 'seller-change-audit-relay' }, 'PEAKET_OPS_HTTP_URL·PEAKET_INTERNAL_TOKEN이 없어 판매자 정보 결정 감사 기록이 미전송으로 남는다');
// 회차 기준 자료를 분석 수집 자리에 넘긴다(ADR-0664). 수집 자리나 core_ops 주소가 없으면 돌리지 않는다. 그러면 확정 집계가 만들어지지 않으므로 경고를 남긴다
const analyticsIntake = analyticsIntakeFromEnv(process.env);
// 유보석 기록은 등급별 매진 시각에만 쓴다(ADR-0720). 주소가 없으면 그 값만 '셀 수 없음'이다
const reservedSeatChanges = saleOpenUrl ? new HttpReservedSeatChanges(createExternalHttpClient({ provider: 'purchase-svc', baseUrl: saleOpenUrl, timeoutCapMs: 5_000 }), process.env.PEAKET_INTERNAL_TOKEN) : undefined;
const eventReferences = analyticsIntake && opsDatabase ? new ExportEventReferences(new DrizzleEventReferenceSource(opsDatabase), analyticsIntake, systemClock, reservedSeatChanges) : undefined;
if (!eventReferences) shopLogger.warn({ kind: 'event-reference-export' }, 'PEAKET_ANALYTICS_INTAKE_BUCKET·_DIR이나 PEAKET_OPS_DATABASE_URL이 없어 회차 기준 자료를 분석 저장소에 넘기지 않는다');
// 공용 정비 일과 core-svc의 일(판매 자격 명단 파기·사본 다시 넘기기·회차 판매 설정 다시 쓰기, ADR-0261 결정 7·9, LCH-080).
// F-01-11-s2 OPS-140: notification-delivery-partitions가 partitions_ahead를 적으려면 릴레이가 만든 MaintenanceMetrics가 필요해
// 목록 대신 공장으로 넘긴다. 공장은 startOutboxRelayProcess가 leaderLoops보다 먼저 한 번 부르므로 core는 반드시 채워진다
let core: ReturnType<typeof coreMaintenanceTasks> | undefined;
const relay = await startOutboxRelayProcess({
  service: SERVICE,
  database,
  maintenanceDatabase,
  publisher: kafkaOutboxPublisher(producer),
  // 클러스터 밖(호스트 개발 스택)에서는 프로세스가 하나라 메모리 리더를 쓴다(payment-svc relay.ts와 같다)
  leaseApi: (env === 'local' || env === 'ci') && !process.env.KUBERNETES_SERVICE_HOST ? memoryLeaseApi() : inClusterLeaseApi(config.leaseName),
  maintenanceTasks: (metrics) => {
    core = coreMaintenanceTasks(maintenanceDatabase, systemClock, process.env, {
      eligibilityCopy,
      ...(saleConfigStore ? { saleConfigStore } : {}),
      ...(opsDatabase ? { opsDatabase } : {}),
      saleOpen,
      saleConfigMetrics,
      ...(saleReopen ? { saleReopen } : {}),
      ...(shopDatabase ? { shop: { database: shopDatabase, payments: merchPayments, signals: shopSignals } } : {}),
      ...(kopis ? { kopis: { ...kopis.wiring, ...(kopisPause ? { pause: kopisPause } : {}) } } : {}),
      maintenanceMetrics: metrics,
    });
    return [...platformMaintenanceTasks(maintenanceDatabase, systemClock), ...core.tasks];
  },
  leaderLoops: ({ leader, logger }) => {
    const auditLoops = sellerChangeAudits
      ? [intervalLoop({ name: 'seller-change-audit-send', everyMs: SELLER_CHANGE_AUDIT_RETRY_EVERY_MS, leader, logger, tick: async () => void (await sellerChangeAudits.tick()) }),
          ...(scaleChangeAudits ? [intervalLoop({ name: 'scale-change-audit-send', everyMs: SELLER_CHANGE_AUDIT_RETRY_EVERY_MS, leader, logger, tick: async () => void (await scaleChangeAudits.tick()) })] : []),
          ...(openDelayAudits ? [intervalLoop({ name: 'open-delay-audit-send', everyMs: SELLER_CHANGE_AUDIT_RETRY_EVERY_MS, leader, logger, tick: async () => void (await openDelayAudits.tick()) })] : []),
          ...(extraOpenAudits ? [intervalLoop({ name: 'extra-open-audit-send', everyMs: SELLER_CHANGE_AUDIT_RETRY_EVERY_MS, leader, logger, tick: async () => void (await extraOpenAudits.tick()) })] : []),
        ]
      : [];
    // 하루 한 번 도는 정비 일만으로는 잃은 사본이 하루까지 남아 명단에 든 팬도 막힌다. 같은 일을 10분마다 부른다(ADR-0265 결정 4)
    const copyTask = core?.tasks.find((t) => t.name === 'sale-eligibility-copy');
    const eligibilityLoops = copyTask && eligibilityCopy.connected ? [intervalLoop({ name: 'sale-eligibility-copy', everyMs: ELIGIBILITY_COPY_EVERY_MS, leader, logger, tick: () => copyTask.run() })] : [];
    const referenceLoops = eventReferences ? [intervalLoop({ name: 'event-reference-export', everyMs: EVENT_REFERENCE_EXPORT_EVERY_MS, leader, logger, tick: async () => void (await eventReferences.run()) })] : [];
    if (!shopDatabase) return [...auditLoops, ...eligibilityLoops, ...referenceLoops];
    const store = new DrizzleShopOrderStore(shopDatabase, systemClock);
    const deps = { store, stock: merchStock, payments: merchPayments, clock: systemClock, signals: shopSignals, logger };
    const expiry = new MerchStockExpiry(deps);
    const results = new MerchPaymentResults(deps);
    const systemRefunds = new SystemRefunds(deps);
    const linkedCancel = new MerchLinkedCancel({ store, refunds: systemRefunds });
    const refundRetry = new MerchRefundRetry(deps);
    const returns = new MerchReturns({ store: new DrizzleMerchReturnStore(shopDatabase, systemClock), clock: systemClock, logger });
    const escrow = grpcEscrow ? new MerchEscrow({ store: new DrizzleMerchEscrowStore(shopDatabase), escrow: grpcEscrow, clock: systemClock, logger }) : undefined;
    return [
      ...referenceLoops,
      ...(escrow ? [intervalLoop({ name: 'merch-escrow', everyMs: MERCH_REFUND_LOOP_INTERVAL_MS, leader, logger, tick: () => escrow.tick() })] : []),
      intervalLoop({ name: 'merch-stock-expiry', everyMs: MERCH_LOOP_INTERVAL_MS, leader, logger, tick: () => expiry.tick() }),
      intervalLoop({ name: 'merch-payment-results', everyMs: MERCH_LOOP_INTERVAL_MS, leader, logger, tick: () => results.tick() }),
      intervalLoop({ name: 'merch-refund-retry', everyMs: MERCH_REFUND_LOOP_INTERVAL_MS, leader, logger, tick: () => systemRefunds.retry() }),
      intervalLoop({ name: 'merch-cancelled-events', everyMs: MERCH_REFUND_LOOP_INTERVAL_MS, leader, logger, tick: () => linkedCancel.cancelledEvents() }),
      intervalLoop({ name: 'merch-ended-tickets', everyMs: MERCH_REFUND_LOOP_INTERVAL_MS, leader, logger, tick: () => linkedCancel.endedTickets() }),
      intervalLoop({ name: 'merch-user-refund-retry', everyMs: MERCH_REFUND_LOOP_INTERVAL_MS, leader, logger, tick: () => refundRetry.tick() }),
      intervalLoop({ name: 'merch-returns', everyMs: MERCH_REFUND_LOOP_INTERVAL_MS, leader, logger, tick: () => returns.tick() }),
      ...auditLoops,
      ...eligibilityLoops,
    ];
  },
});
if (!core) throw new Error('core-svc 정비 일 공장이 불리지 않았다(설정 실수)');
if (eligibilityCopy instanceof UnwiredSaleEligibilityCopy) eligibilityCopy.register(relay.registry);
core.metrics.register(relay.registry);
saleConfigMetrics.register(relay.registry);
shopSignals.register(relay.registry);
// relay는 control.settings만 읽는다(종료 세션 토픽 없음). 지표는 service=core-svc, /ready에 걸지 않는다(ADR-0445 결정 5).
// 원장 연결이 없어 kopis-report 일이 없으면 읽지 않는다. 브로커 주소가 없는 local·ci는 undefined라 멈추지 않고 늘 실행한다
const control = kopisPause ? await startRelayControlSync(process.env, { service: SERVICE, registry: relay.registry, logger: shopLogger, clock: systemClock }) : undefined;
kopisPause?.attach(control ?? null);
sellerChangeAudits?.register(relay.registry);
scaleChangeAudits?.register(relay.registry);
openDelayAudits?.register(relay.registry);
extraOpenAudits?.register(relay.registry);

// 종료: 보내던 묶음을 마치고 Lease를 놓은 뒤 연결을 닫는다(종료 대기 30초 안, docs/devops.md §6.4).
// 처리기는 시작 바로 뒤에 붙인다(관리 포트를 여는 중에 SIGTERM이 와도 Lease를 놓고 끝나게, 코드 리뷰 2026-11-01)
let closing = false;
const shutdown = async (why: string, code: number) => {
  if (closing) return;
  closing = true;
  try {
    await relay.stop();
    await control?.close();
    await producer.disconnect();
    // 풀 닫기는 쓰이는 연결이 돌아오기를 기다린다. 정비 한도를 넘겨 아직 도는 문장이 있어도 3초 [가정] 뒤에는 끝낸다(코드 리뷰 2026-11-01)
    grpcPayments?.close();
    grpcEscrow?.close();
    kopis?.close();
    await Promise.race([
      Promise.all([database.close(), maintenanceDatabase.close(), opsDatabase?.close(), queueRedis?.close(), shopDatabase?.close(), shopRedis?.close()]),
      new Promise((r) => setTimeout(r, 3_000).unref()),
    ]);
  } catch (err) {
    console.error(JSON.stringify({ kind: 'outbox-relay', msg: `${why} 뒤 끝내기 실패`, err: String(err) }));
    code = 1;
  }
  process.exit(code);
};
process.once('SIGTERM', () => void shutdown('SIGTERM', 0));
process.once('SIGINT', () => void shutdown('SIGINT', 0));

try {
  await relay.listen();
} catch (err) {
  // 관리 포트를 열지 못하면(포트 충돌 등) 반복을 멈추고 Lease를 놓은 뒤 실패로 끝낸다(Lease 기간을 기다리게 하지 않는다)
  console.error(JSON.stringify({ kind: 'outbox-relay', msg: '관리 포트를 열지 못했다', err: String(err) }));
  await shutdown('listen 실패', 1);
}
