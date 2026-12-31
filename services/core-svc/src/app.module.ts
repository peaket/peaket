// 뿌리 모듈: 컨텍스트 모듈과 공용 설정(DB)을 모은다. catalog·review·shop·notify·export를 싣는다.
// register는 'database'(운영)와 'memory'(시험) 가운데 하나만 받는다. 어느 쪽인지 반드시 적게 해
// 저장소를 빠뜨린 채 조용히 메모리로 뜨는 일을 막는다. 선택 연결이 없으면 대역(메모리 또는 '쓸 수 없음')을 쓰거나 그 일을 건너뛴다(칸마다 적었다).
// 정본: docs/architecture.md §3.1(서비스 경계), docs/data.md(표), ADR-0241(DB 역할·행 보안).
import { type DynamicModule, Module } from '@nestjs/common';
import { type Database, databaseModule } from '@peaket/platform';
import { CatalogModule, UnavailablePayoutRegistration, type EventPgAssignmentStore, type HomeMemoryWiring, JwksScaleChangeReauth, type MediaWiring, type ScaleChangeReauth, type MemoryCatalogRepository, type OpsApprovalClient, type PartnerTodoSources, type PayoutRegistrationPort, type PgAssignmentPublisher, type PgDefaults, type SaleConfigMetrics, type SaleConfigStore, type SaleOpen, type SaleReopenPort, type SaleSuspensionPendingLookup, type SellerChangeAuditSink, type SoldPercents } from './modules/catalog/index.js';
import { ReviewModule, type DatabaseReviewWiring, type MemoryReviewWiring } from './modules/review/index.js';
import { JwksMerchExportReauth, ShopModule, unavailableHeldTickets, unavailableMerchPayments, unavailableMerchStock, type DatabaseShopWiring, type MemoryShopWiring } from './modules/shop/index.js';
import { MemoryPartnerInboxStore, NotifyModule } from './modules/notify/index.js';
import type { NotificationTransport, PartnerInboxSignals } from './modules/notify/index.js';
import type { WebhookStore } from './modules/notify/domain/ports.js';
import { ExportModule, type MemoryExportWiring } from './modules/export/index.js';
import { KopisModule, type KopisReportRecords } from './modules/kopis/index.js';
import { SupportModule, type SupportWiring } from './modules/support/index.js';

/** 운영 조립: 저장소는 모두 DB다 */
interface DatabaseAppOptions {
  database: Database;
  /** 웹훅 발송기 전용 core_notify 연결(ADR-0351 결정 2). 빠뜨린 조립은 컴파일되지 않는다 */
  notifyDatabase: Database;
  partnerDatabase: Database;
  opsDatabase?: Database;
  /** 파트너 알림함에 새로 생긴 알림 수(ADR-0509). main.ts가 등록부에 단 것을 넘긴다. 없으면 세지 않는다 */
  partnerInboxSignals?: PartnerInboxSignals;
  /** 검색 전용 연결 묶음(ADR-0271 결정 5, 운영은 읽기 전용 복제본). 없으면 database */
  searchDatabase?: Database;
  media: MediaWiring;
  review?: Omit<DatabaseReviewWiring, 'database'>;
  /** 굿즈 주문의 재고 Redis·payment-svc·ticket-svc. 빠진 것은 '늘 실패' 어댑터(그 경로만 503)다 */
  shop?: Partial<Omit<DatabaseShopWiring, 'database' | 'partnerDatabase'>>;
  notify?: { notificationTransport?: NotificationTransport; env?: Record<string, string | undefined>; fanNotify?: import('./modules/notify/notify.module.js').FanNotifyWiring };
  exportJwks?: { url: string; issuer: string };
  identityGrpc?: string;
  /** purchase-svc 예매자 명단 내부 HTTP(A2-03). 없으면 굿즈 주문 대역을 쓴다 */
  purchaseHttp?: { url: string; token?: string };
  /** 재인증 jti 1회용 저장소(Redis). 없으면 local·ci는 메모리 */
  reauthJti?: import('@peaket/platform').ReauthJtiStore;
  /** 계약 변경 요청이 부르는 ops-svc 내부 승인 생성 클라이언트(BAT-615). 없으면 그 경로만 503 */
  opsApprovals?: OpsApprovalClient;
  /** 판매 승인 사본을 DB와 대기열에 함께 쓰는 합성 저장소(BAT-616) */
  saleConfigStore?: SaleConfigStore;
  /** 판매 열기 클라이언트(BAT-616). 없으면 열기가 끝난 것으로 보는 메모리 어댑터 */
  saleOpen?: SaleOpen;
  /** 판매 승인 부수 효과 지표(BAT-616) */
  saleConfigMetrics?: SaleConfigMetrics;
  /** payment-svc 지급대행 등록(F-07-7, ADR-0370). main.ts가 assemblePayoutRegistration으로 넘긴다 */
  payoutRegistration?: PayoutRegistrationPort;
  /** 판매 승인 때 회차에 고정할 플랫폼 기본 결제사(R-T19). main.ts가 환경 값으로 넘긴다 */
  pgDefaults?: PgDefaults;
  /** 회차 결제사 지정을 payment에 보내는 포트(F-07-4). 없으면 건너뛴다 */
  pgAssignmentPublisher?: PgAssignmentPublisher;
  /** 재승인 뒤 오픈 전 회차의 판매 중지 표시를 푸는 포트(F-07-4). 없으면 건너뛴다 */
  saleReopen?: SaleReopenPort;
  /** 판매 중지·재개 승인 대기 조회(ops-svc 내부, F-07-4). 없으면 늘 false다 */
  saleSuspensions?: SaleSuspensionPendingLookup;
  /** F-04-15 support. 운영은 DB 저장소와 Redis 사본을 main이 넘긴다 */
  support?: Partial<SupportWiring>;
  /** 판매자 정보 결정의 ops 감사 받기(F-07-9-audit). main.ts가 sellerChangeAuditSinkFromEnv로 넘긴다. 없으면 늘 일시 실패 */
  sellerChangeAuditSink?: SellerChangeAuditSink;
  /** 파트너 홈 할 일 카드의 원천 셋(F-07-12-todo, ADR-0506). main.ts가 원천 주소가 모두 있을 때 GrpcPartnerTodoSources를 넘긴다. 없으면 세 칸이 null */
  partnerTodoSources?: PartnerTodoSources;
  /** 공연 개요의 판매율(ADR-0713). 없으면 늘 null */
  soldPercents?: SoldPercents;
}

/** 시험·로컬 조립: 저장소는 모두 메모리다 */
interface MemoryAppOptions {
  memory: true;
  /** 공연정보 1일 전송 기록(SCR-065). 없으면 빈 목록이다 */
  kopisReports?: KopisReportRecords;
  catalog?: MemoryCatalogRepository;
  media?: Partial<MediaWiring>;
  saleConfigs?: SaleConfigStore;
  review?: MemoryReviewWiring;
  shop?: MemoryShopWiring;
  notify?: { store?: WebhookStore; notificationTransport?: NotificationTransport; env?: Record<string, string | undefined>; fanNotify?: import('./modules/notify/notify.module.js').FanNotifyWiring };
  export?: MemoryExportWiring;
  /** 시험이 넘기는 ops 승인 대역. 없으면 메모리 대역(기록만) */
  opsApprovals?: OpsApprovalClient;
  /** 시험이 넘기는 판매 열기 대역(BAT-616). 없으면 부른 값을 모으는 메모리 대역 */
  saleOpen?: SaleOpen;
  saleConfigMetrics?: SaleConfigMetrics;
  /** 시험이 넘기는 지급대행 등록 대역(F-07-7). 없으면 둘 다 꺼짐 */
  payoutRegistration?: PayoutRegistrationPort;
  /** 시험이 넘기는 플랫폼 기본 결제사(R-T19). 없으면 결제사 칸·채널 확인을 쓰지 않는다 */
  pgDefaults?: PgDefaults;
  /** 시험이 넘기는 회차 결제사 지정 발행 포트(F-07-4). 없으면 건너뛴다 */
  pgAssignmentPublisher?: PgAssignmentPublisher;
  /** 시험이 넘기는 재승인 재개 표시 풀기 포트(F-07-4). 없으면 건너뛴다 */
  saleReopen?: SaleReopenPort;
  /** 시험이 넘기는 판매 중지·재개 승인 대기 조회(F-07-4). 없으면 늘 false */
  saleSuspensions?: SaleSuspensionPendingLookup;
  /** 시험이 넘기는 회차 결제사 지정 쓰기 대역(F-07-4 명령 12). 없으면 메모리 저장소를 쓴다 */
  eventPgAssignments?: EventPgAssignmentStore;
  /** F-04-15 support. 시험은 메모리 저장소·사본·fake 포트를 넘긴다 */
  support?: SupportWiring;
  /** 홈 피드 배너·테마 씨앗 또는 원천 대역(HOT-305, 시험·로컬) */
  home?: HomeMemoryWiring;
  /** 시험이 넘기는 판매자 정보 결정 ops 감사 받기 대역(F-07-9-audit). 없으면 늘 일시 실패 */
  sellerChangeAuditSink?: SellerChangeAuditSink;
  /** 시험이 넘기는 규모 올리기 간격 예외의 재인증 확인기. 없으면 간격 예외는 늘 403이다 */
  scaleChangeReauth?: ScaleChangeReauth;
  /** 시험이 넘기는 할 일 카드 원천 대역(F-07-12-todo). 없으면 세 칸이 null(PH-08) */
  partnerTodoSources?: PartnerTodoSources;
  /** 공연 개요의 판매율(ADR-0713). 없으면 늘 null */
  soldPercents?: SoldPercents;
}

type AppImports = NonNullable<DynamicModule['imports']>;

/** 후기 사진은 공연 이미지와 같은 출처·객체 저장소·처리 작업·CDN을 쓴다 */
function reviewImagesOf({ imageOrigin, store, processing, cdn }: Pick<MediaWiring, 'imageOrigin' | 'store' | 'processing' | 'cdn'>): NonNullable<DatabaseReviewWiring['images']> {
  return { origin: imageOrigin, objects: store, processing, ...(cdn ? { invalidatePaths: (paths: string[]) => cdn.invalidatePaths(paths) } : {}) };
}

function databaseImports(o: DatabaseAppOptions): AppImports {
  return [
    databaseModule(o.database),
    CatalogModule.register({
      storage: 'database',
      partnerDatabase: o.partnerDatabase,
      ...(o.partnerInboxSignals ? { partnerInboxSignals: o.partnerInboxSignals } : {}),
      ...(o.opsDatabase ? { opsDatabase: o.opsDatabase } : {}),
      ...(o.searchDatabase ? { searchDatabase: o.searchDatabase } : {}),
      media: o.media,
      ...(o.opsApprovals ? { opsApprovals: o.opsApprovals } : {}),
      ...(o.saleConfigStore ? { saleConfigStore: o.saleConfigStore } : {}),
      ...(o.saleOpen ? { saleOpen: o.saleOpen } : {}),
      ...(o.saleConfigMetrics ? { saleConfigMetrics: o.saleConfigMetrics } : {}),
      ...(o.payoutRegistration ? { payoutRegistration: o.payoutRegistration } : {}),
      ...(o.pgDefaults ? { pgDefaults: o.pgDefaults } : {}),
      ...(o.pgAssignmentPublisher ? { pgAssignmentPublisher: o.pgAssignmentPublisher } : {}),
      ...(o.saleSuspensions ? { saleSuspensions: o.saleSuspensions } : {}),
      ...(o.saleReopen ? { saleReopen: o.saleReopen } : {}),
      ...(o.sellerChangeAuditSink ? { sellerChangeAuditSink: o.sellerChangeAuditSink } : {}),
      ...(o.partnerTodoSources ? { partnerTodoSources: o.partnerTodoSources } : {}),
      ...(o.soldPercents ? { soldPercents: o.soldPercents } : {}),
      ...(o.exportJwks && o.reauthJti ? { scaleChangeReauth: new JwksScaleChangeReauth({ jwksUrl: o.exportJwks.url, issuer: o.exportJwks.issuer, jti: o.reauthJti }) } : {}),
    }),
    ReviewModule.register({ storage: 'database', database: o.database, ...(o.review ? o.review : {}), ...(o.media ? { images: reviewImagesOf(o.media) } : {}) }),
    ShopModule.register({
      storage: 'database',
      database: o.database,
      partnerDatabase: o.partnerDatabase,
      ...(o.shop ?? {}),
      // 배송 명단 재인증은 예매자 명단과 같은 identity 관리 키(PEAKET_IDENTITY_JWKS_URL)로 본다.
      // 시험이 확인기를 넘겼으면 그것을 쓴다(닫힌 대역이면 배송 명단 내려받기만 403)
      ...(o.shop?.exportReauth === undefined && o.exportJwks
        ? { exportReauth: new JwksMerchExportReauth({ jwksUrl: o.exportJwks.url, issuer: o.exportJwks.issuer, ...(o.reauthJti ? { jti: o.reauthJti } : {}) }) }
        : {}),
      stock: o.shop?.stock ?? unavailableMerchStock,
      payments: o.shop?.payments ?? unavailableMerchPayments,
      payoutRegistration: o.shop?.payoutRegistration ?? o.payoutRegistration ?? new UnavailablePayoutRegistration(),
      held: o.shop?.held ?? unavailableHeldTickets,
    }),
    NotifyModule.register({
      storage: 'database',
      database: o.database,
      notifyDatabase: o.notifyDatabase,
      partnerDatabase: o.partnerDatabase,
      ...(o.partnerInboxSignals ? { partnerInboxSignals: o.partnerInboxSignals } : {}),
      ...(o.notify?.notificationTransport ? { notificationTransport: o.notify.notificationTransport } : {}),
      ...(o.notify?.env ? { env: o.notify.env } : {}),
      ...(o.notify?.fanNotify ? { fanNotify: o.notify.fanNotify } : {}),
    }),
    ExportModule.register({
      storage: 'database',
      database: o.database,
      partnerDatabase: o.partnerDatabase,
      ...(o.exportJwks ? { jwks: o.exportJwks } : {}),
      ...(o.identityGrpc ? { identityGrpc: o.identityGrpc } : {}),
      ...(o.purchaseHttp ? { purchaseHttp: o.purchaseHttp } : {}),
      ...(o.reauthJti ? { reauthJti: o.reauthJti } : {}),
    }),
    SupportModule.register({ storage: 'database', database: o.database, ...(o.support ?? {}) }),
    KopisModule.register({ storage: 'database', opsDatabase: o.opsDatabase ?? o.database }),
  ];
}

function memoryImports(o: MemoryAppOptions): AppImports {
  // 판매 승인·판매자 정보(catalog)와 웹훅·지급 연기(notify)가 한 알림함에 모인다
  const partnerInbox = new MemoryPartnerInboxStore();
  return [
    CatalogModule.register({
      storage: 'memory',
      partnerInbox,
      ...(o.catalog ? { repository: o.catalog } : {}),
      ...(o.media ? { media: o.media } : {}),
      ...(o.saleConfigs ? { saleConfigs: o.saleConfigs } : {}),
      ...(o.opsApprovals ? { opsApprovals: o.opsApprovals } : {}),
      ...(o.saleOpen ? { saleOpen: o.saleOpen } : {}),
      ...(o.saleConfigMetrics ? { saleConfigMetrics: o.saleConfigMetrics } : {}),
      ...(o.payoutRegistration ? { payoutRegistration: o.payoutRegistration } : {}),
      ...(o.pgDefaults ? { pgDefaults: o.pgDefaults } : {}),
      ...(o.pgAssignmentPublisher ? { pgAssignmentPublisher: o.pgAssignmentPublisher } : {}),
      ...(o.saleSuspensions ? { saleSuspensions: o.saleSuspensions } : {}),
      ...(o.eventPgAssignments ? { eventPgAssignments: o.eventPgAssignments } : {}),
      ...(o.saleReopen ? { saleReopen: o.saleReopen } : {}),
      ...(o.home ? { home: o.home } : {}),
      ...(o.sellerChangeAuditSink ? { sellerChangeAuditSink: o.sellerChangeAuditSink } : {}),
      ...(o.scaleChangeReauth ? { scaleChangeReauth: o.scaleChangeReauth } : {}),
      ...(o.partnerTodoSources ? { partnerTodoSources: o.partnerTodoSources } : {}),
      ...(o.soldPercents ? { soldPercents: o.soldPercents } : {}),
    }),
    ReviewModule.register({
      storage: 'memory',
      wiring: {
        ...(o.catalog ? { catalogRepository: o.catalog } : {}),
        ...(o.review ?? {}),
        ...(o.media?.store && o.media.processing && o.media.imageOrigin
          ? { images: reviewImagesOf({ imageOrigin: o.media.imageOrigin, store: o.media.store, processing: o.media.processing, ...(o.media.cdn ? { cdn: o.media.cdn } : {}) }) }
          : {}),
      },
    }),
    ShopModule.register({ storage: 'memory', ...(o.shop ? { wiring: o.shop } : {}) }),
    NotifyModule.register({
      storage: 'memory',
      partnerInbox,
      ...(o.notify?.store ? { store: o.notify.store } : {}),
      ...(o.notify?.notificationTransport ? { notificationTransport: o.notify.notificationTransport } : {}),
      ...(o.notify?.env ? { env: o.notify.env } : {}),
      ...(o.notify?.fanNotify ? { fanNotify: o.notify.fanNotify } : {}),
      ...(o.catalog ? { catalog: o.catalog } : {}),
    }),
    ExportModule.register({ storage: 'memory', ...(o.export ? { wiring: o.export } : {}) }),
    SupportModule.register({ storage: 'memory', ...(o.support ? { wiring: o.support } : {}) }),
    KopisModule.register({ storage: 'memory', ...(o.kopisReports ? { records: o.kopisReports } : {}) }),
  ];
}

@Module({})
export class AppModule {
  /** 운영은 database, 시험은 memory를 고른다(저장소가 없을 때 조용히 메모리로 가지 않게 둘 중 하나를 꼭 적는다) */
  static register(o: DatabaseAppOptions | MemoryAppOptions): DynamicModule {
    return { module: AppModule, imports: 'database' in o ? databaseImports(o) : memoryImports(o) };
  }
}
