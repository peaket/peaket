// shop 모듈 조립. 메모리(단위 시험)와 Drizzle(운영) 저장소를 고른다.
// 굿즈 주문(BAT-600)은 재고 Redis(MERCH_STOCK)·payment-svc(MERCH_PAYMENTS)·ticket-svc(HELD_TICKETS)를 포트로 받는다. 운영에서 주소가 없으면 main.ts가 '늘 실패' 어댑터를 넣어
// 그 경로만 503이고 나머지는 뜬다(후기 자격과 같은 꼴).
import { type DynamicModule, Module, type Provider } from '@nestjs/common';
import { type Clock, type Database, CLOCK, DATABASE, INTERNAL_TOKEN } from '@peaket/platform';
import { ProductPicture } from './application/product-picture.js';
import { Products } from './application/products.js';
import { ShopProducts } from './application/shop-products.js';
import { MerchSettlements } from './application/merch-settlements.js';
import { CreateMerchOrder } from './application/create-merch-order.js';
import { MerchCancel } from './application/merch-cancel.js';
import { MerchFansRead } from './application/merch-fans-read.js';
import { MerchOrdersRead } from './application/merch-orders-read.js';
import { MerchPartner } from './application/merch-partner.js';
import { MerchPayment } from './application/merch-payment.js';
import { MerchRefundAccount } from './application/merch-refund-account.js';
import { MerchRefundRetry } from './application/merch-refund-retry.js';
import { ShopRefundOps } from './application/shop-refund-ops.js';
import { DeliveryDetails } from './application/delivery-details.js';
import { MerchSellerCancel } from './application/merch-seller-cancel.js';
import { SystemRefunds } from './application/system-refunds.js';
import { MerchReturn } from './application/merch-return.js';
import { MerchReturns } from './application/merch-returns.js';
import { DrizzleMerchReturnStore } from './adapters/db/drizzle-merch-returns.js';
import { MemoryMerchReturnStore } from './adapters/memory-merch-returns.js';
import { MERCH_RETURN_STORE, type MerchReturnStore } from './domain/merch-return.js';
import { MERCH_ORDER_NEWS_STORE, type MerchOrderNewsStore } from './domain/merch-order-news.js';
import { DrizzleMerchOrderNews } from './adapters/db/drizzle-merch-order-news.js';
import { MemoryMerchOrderNews } from './adapters/memory-merch-order-news.js';
import { MerchOrderNotices } from './application/merch-order-notices.js';
import { TicketAddons } from './application/ticket-addons.js';
import { type ShopLogger, ShopSignals, silentShopLogger } from './application/shop-signals.js';
import { type PayoutRegistrationPort, ProductionImages } from '../catalog/index.js';
import { SELLER_READINESS, type SellerReadiness, COMMISSION_RATE_SOURCE, PRODUCT_EVENT_DIRECTORY, PRODUCT_STORE, PUBLIC_PRODUCT_STORE, type CommissionRateSource, type ProductEventDirectory, type ProductStore, type PublicProductStore } from './domain/ports.js';
import {
  HELD_TICKETS,
  type AccountPhonesPort,
  MERCH_CONSENT_VERSION,
  MERCH_ORDER_STORE,
  MERCH_PAYMENTS,
  MERCH_STOCK,
  PRODUCT_TYPE_DIRECTORY,
  SHOP_ORDER_STORE,
  SHOP_REAUTH_GATE,
  type HeldTicketsPort,
  type MerchOrderStore,
  type MerchPayments,
  type MerchStock,
  type ProductTypeDirectory,
  type ShopOrderStore,
  type ShopReauthGate,
  closedShopReauthGate,
} from './domain/merch-ports.js';
import {
  MERCH_PARTNER_EXPORT_REAUTH,
  MERCH_PARTNER_STORE,
  MERCH_VOUCHER_KEY,
  closedMerchPartnerExportReauth,
  type MerchPartnerExportReauth,
  type MerchPartnerStore,
} from './domain/merch-partner-ports.js';
import { DrizzleProductEventDirectory, DrizzleProductStore } from './adapters/db/drizzle-product-store.js';
import { DrizzlePublicProductStore } from './adapters/db/drizzle-public-product-store.js';
import { DrizzleMerchOrderStore } from './adapters/db/drizzle-merch-store.js';
import { DrizzleMerchPartnerStore } from './adapters/db/drizzle-merch-partner.js';
import { DrizzleProductTypeDirectory, DrizzleShopOrderStore } from './adapters/db/drizzle-merch-orders.js';
import { DrizzleSellerReadiness } from './adapters/db/drizzle-seller-readiness.js';
import { MemorySellerReadiness } from './adapters/memory-seller-readiness.js';
import { FixedCommissionRate, MemoryProductEventDirectory, MemoryProductStore } from './adapters/memory-product-store.js';
import { MemoryPublicProductStore } from './adapters/memory-public-product-store.js';
import { MemoryMerchOrderStore } from './adapters/memory-merch-store.js';
import { MemoryMerchPartnerStore } from './adapters/memory-merch-partner.js';
import { MemoryProductTypeDirectory, MemoryShopOrderStore } from './adapters/memory-merch-orders.js';
import { MemoryMerchStock } from './adapters/memory-merch-stock.js';
import { MemoryMerchPayments } from './adapters/grpc-payment.js';
import { MemoryHeldTickets } from './adapters/grpc-held-tickets.js';
import { MEMORY_MERCH_VOUCHER_KEY, merchVoucherToken } from './domain/merch-partner.js';
import { PartnerProductImageController } from './inbound/partner-product-image.controller.js';
import { PartnerProductController } from './inbound/partner-product.controller.js';
import { ShopProductController } from './inbound/shop-product.controller.js';
import { PartnerMerchController } from './inbound/partner-merch.controller.js';
import { InternalMerchFansController } from './inbound/internal-merch-fans.controller.js';
import { InternalMerchSettlementController } from './inbound/internal-merch-settlement.controller.js';
import { InternalMerchRefundOpsController } from './inbound/internal-merch-refund-ops.controller.js';
import { ShopOrderController } from './inbound/shop-order.controller.js';
import { TicketAddonController } from './inbound/ticket-addon.controller.js';

export const SHOP_PARTNER_DATABASE = Symbol.for('peaket.shop.partner-database');
const SHOP_LOGGER = Symbol.for('peaket.shop.logger');
/** 결제 상태 long polling의 기다리기(시험은 바꿔 끼운다) */
export const SHOP_SLEEP = Symbol.for('peaket.shop.sleep');

type Sleep = (ms: number, signal?: AbortSignal) => Promise<void>;

export interface MemoryShopWiring {
  store?: ProductStore;
  /** 팬 공개 목록·상세 저장소(기본: store가 MemoryProductStore면 그것을 읽는 MemoryPublicProductStore) */
  publicStore?: PublicProductStore;
  directory?: ProductEventDirectory;
  commission?: CommissionRateSource;
  /** 처음 게시할 때의 판매자 준비(기본: 모두 갖춤) */
  sellers?: SellerReadiness;
  merch?: MerchOrderStore;
  /** 굿즈 주문 저장소(기본: store가 MemoryProductStore면 그것을 쓰는 MemoryShopOrderStore) */
  orders?: ShopOrderStore;
  /** 파트너 배송·반품 저장소(기본: orders가 MemoryShopOrderStore면 그것을 읽는 메모리 어댑터) */
  merchPartner?: MerchPartnerStore;
  stock?: MerchStock;
  payments?: MerchPayments;
  held?: HeldTicketsPort;
  /** 계정 등록 번호(ADR-0503). 없으면 택배 받는 분 연락처는 본문 번호 */
  accountPhones?: AccountPhonesPort;
  /** 굿즈 취소 재인증 확인기(기본: 닫힌 대역, 늘 403) */
  reauth?: ShopReauthGate;
  types?: ProductTypeDirectory;
  /** 택배 주문 동의 문안 판(기본 MEMORY_MERCH_CONSENT_VERSION) */
  consentVersion?: string;
  /** 교환권 HMAC 열쇠(기본 MEMORY_MERCH_VOUCHER_KEY) */
  voucherKey?: string;
  /** 배송 명단 내려받기 재인증(기본 닫힌 대역, 늘 403) */
  exportReauth?: MerchPartnerExportReauth;
  sleep?: Sleep;
  signals?: ShopSignals;
}

export interface DatabaseShopWiring {
  database: Database;
  partnerDatabase: Database;
  commission?: CommissionRateSource;
  /** 정산 계좌·판매자 확인(payment-svc). 처음 게시할 때 본다 */
  payoutRegistration: Pick<PayoutRegistrationPort, 'read' | 'verifySeller'>;
  /** 재고 Redis(PEAKET_SHOP_REDIS_URL). main.ts가 없으면 unavailableMerchStock을 넣는다 */
  stock: MerchStock;
  /** payment-svc(PEAKET_PAYMENT_GRPC_ADDR). 없으면 unavailableMerchPayments */
  payments: MerchPayments;
  /** ticket-svc ListHeldTickets(PEAKET_TICKET_GRPC_URL). 없으면 unavailableHeldTickets */
  held: HeldTicketsPort;
  /** 계정 등록 번호(identity-svc PEAKET_IDENTITY_GRPC_URL, ADR-0503). 택배 받는 분 연락처를 이 값으로 채운다 */
  accountPhones?: AccountPhonesPort;
  /** 굿즈 취소 재인증 확인기(PEAKET_IDENTITY_FAN_JWKS_URL). 없으면 닫힌 대역 */
  reauth?: ShopReauthGate;
  /** PEAKET_MERCH_CONSENT_VERSION. 없으면 택배 주문만 503 */
  consentVersion?: string;
  /** 교환권 HMAC 열쇠. 없으면 PEAKET_MERCH_VOUCHER_KEY, 그것도 없으면 현장 수령 확인이 503 */
  voucherKey?: string;
  /** 배송 명단 내려받기 재인증. 없으면 닫힌 대역(늘 403) */
  exportReauth?: MerchPartnerExportReauth;
  logger?: ShopLogger;
  signals?: ShopSignals;
}

/** 메모리 조립의 기본 동의 문안 판 [시험값] */
export const MEMORY_MERCH_CONSENT_VERSION = '2026-10-30';

type ShopModuleOptions = { storage: 'memory'; wiring?: MemoryShopWiring } | ({ storage: 'database' } & DatabaseShopWiring);

/** 저장소 종류와 상관없는 유스케이스·지표·기록 */
function useCaseProviders(o: ShopModuleOptions): Provider[] {
  const signals = (o.storage === 'memory' ? o.wiring?.signals : o.signals) ?? new ShopSignals();
  const accountPhones = o.storage === 'memory' ? o.wiring?.accountPhones : o.accountPhones;
  return [
    {
      provide: Products,
      useFactory: (store: ProductStore, directory: ProductEventDirectory, commission: CommissionRateSource, clock: Clock, types: ProductTypeDirectory, stock: MerchStock, logger: ShopLogger, sellers: SellerReadiness) =>
        new Products({ store, directory, commission, clock, types, stock, logger, sellers }),
      inject: [PRODUCT_STORE, PRODUCT_EVENT_DIRECTORY, COMMISSION_RATE_SOURCE, CLOCK, PRODUCT_TYPE_DIRECTORY, MERCH_STOCK, SHOP_LOGGER, SELLER_READINESS],
    },
    {
      provide: ProductPicture,
      useFactory: (store: ProductStore, products: Products, files: ProductionImages, clock: Clock) => new ProductPicture({ store, products, files, clock }),
      inject: [PRODUCT_STORE, Products, ProductionImages, CLOCK],
    },
    {
      provide: ShopProducts,
      useFactory: (store: PublicProductStore, pickup: ShopOrderStore, clock: Clock) => new ShopProducts({ store, pickup, clock }),
      inject: [PUBLIC_PRODUCT_STORE, SHOP_ORDER_STORE, CLOCK],
    },
    { provide: COMMISSION_RATE_SOURCE, useValue: (o.storage === 'memory' ? o.wiring?.commission : o.commission) ?? new FixedCommissionRate() },
    { provide: INTERNAL_TOKEN, useValue: process.env.PEAKET_INTERNAL_TOKEN },
    { provide: ShopSignals, useValue: signals },
    { provide: SHOP_LOGGER, useValue: (o.storage === 'database' ? o.logger : undefined) ?? silentShopLogger },
    {
      provide: MerchSettlements,
      useFactory: (store: MerchOrderStore) => new MerchSettlements(store),
      inject: [MERCH_ORDER_STORE],
    },
    {
      provide: CreateMerchOrder,
      useFactory: (store: ShopOrderStore, stock: MerchStock, held: HeldTicketsPort, clock: Clock, consentVersion: string | undefined, logger: ShopLogger) =>
        new CreateMerchOrder({ store, stock, held, clock, consentVersion, signals, logger, ...(accountPhones ? { accountPhones } : {}) }),
      inject: [SHOP_ORDER_STORE, MERCH_STOCK, HELD_TICKETS, CLOCK, MERCH_CONSENT_VERSION, SHOP_LOGGER],
    },
    {
      provide: MerchPayment,
      useFactory: (store: ShopOrderStore, stock: MerchStock, payments: MerchPayments, clock: Clock, logger: ShopLogger) => new MerchPayment({ store, stock, payments, clock, signals, logger }),
      inject: [SHOP_ORDER_STORE, MERCH_STOCK, MERCH_PAYMENTS, CLOCK, SHOP_LOGGER],
    },
    {
      provide: MerchOrdersRead,
      useFactory: (store: ShopOrderStore, payments: MerchPayments, clock: Clock, sleep: Sleep | undefined, voucherKey: string | undefined, refunds: MerchReturnStore | undefined) =>
        new MerchOrdersRead({
          store,
          ...(refunds ? { refunds } : {}),
          payments,
          clock,
          ...(sleep ? { sleep } : {}),
          ...(voucherKey === undefined || voucherKey === '' ? {} : { voucher: { codeOf: (orderId: string) => merchVoucherToken(orderId, voucherKey) } }),
        }),
      inject: [SHOP_ORDER_STORE, MERCH_PAYMENTS, CLOCK, SHOP_SLEEP, MERCH_VOUCHER_KEY, MERCH_RETURN_STORE],
    },
    {
      provide: MerchFansRead,
      useFactory: (store: ShopOrderStore) => new MerchFansRead(store),
      inject: [SHOP_ORDER_STORE],
    },
    {
      provide: MerchPartner,
      useFactory: (store: MerchPartnerStore, clock: Clock, logger: ShopLogger, voucherKey: string | undefined, reauth: MerchPartnerExportReauth) =>
        new MerchPartner({
          store,
          clock,
          logger,
          ...(voucherKey === undefined || voucherKey === '' ? {} : { voucherKey }),
          reauth,
        }),
      inject: [MERCH_PARTNER_STORE, CLOCK, SHOP_LOGGER, MERCH_VOUCHER_KEY, MERCH_PARTNER_EXPORT_REAUTH],
    },
    {
      provide: MerchCancel,
      useFactory: (store: ShopOrderStore, payments: MerchPayments, reauth: ShopReauthGate, clock: Clock, logger: ShopLogger) => new MerchCancel({ store, payments, reauth, clock, signals, logger }),
      inject: [SHOP_ORDER_STORE, MERCH_PAYMENTS, SHOP_REAUTH_GATE, CLOCK, SHOP_LOGGER],
    },
    {
      provide: MerchRefundAccount,
      useFactory: (store: ShopOrderStore, payments: MerchPayments, reauth: ShopReauthGate, clock: Clock, logger: ShopLogger) =>
        new MerchRefundAccount({ store, payments, reauth, clock, signals, logger }),
      inject: [SHOP_ORDER_STORE, MERCH_PAYMENTS, SHOP_REAUTH_GATE, CLOCK, SHOP_LOGGER],
    },
    {
      provide: MerchReturn,
      useFactory: (store: ShopOrderStore, read: MerchOrdersRead, clock: Clock, consentVersion: string | undefined, logger: ShopLogger) =>
        new MerchReturn({ store, read, delivery: new DeliveryDetails({ consentVersion, logger, ...(accountPhones ? { accountPhones } : {}) }), clock, signals, logger }),
      inject: [SHOP_ORDER_STORE, MerchOrdersRead, CLOCK, MERCH_CONSENT_VERSION, SHOP_LOGGER],
    },
    {
      provide: MerchSellerCancel,
      useFactory: (store: ShopOrderStore, payments: MerchPayments, clock: Clock, logger: ShopLogger) => new MerchSellerCancel({ store, refunds: new SystemRefunds({ store, payments, clock, signals, logger }), logger }),
      inject: [SHOP_ORDER_STORE, MERCH_PAYMENTS, CLOCK, SHOP_LOGGER],
    },
    {
      provide: MerchReturns,
      useFactory: (store: MerchReturnStore, clock: Clock, logger: ShopLogger) => new MerchReturns({ store, clock, logger }),
      inject: [MERCH_RETURN_STORE, CLOCK, SHOP_LOGGER],
    },
    {
      provide: MerchOrderNotices,
      useFactory: (store: MerchOrderNewsStore, clock: Clock, logger: ShopLogger) => new MerchOrderNotices({ store, clock, logger }),
      inject: [MERCH_ORDER_NEWS_STORE, CLOCK, SHOP_LOGGER],
    },
    {
      provide: MerchRefundRetry,
      useFactory: (store: ShopOrderStore, payments: MerchPayments, clock: Clock, logger: ShopLogger) => new MerchRefundRetry({ store, payments, clock, signals, logger }),
      inject: [SHOP_ORDER_STORE, MERCH_PAYMENTS, CLOCK, SHOP_LOGGER],
    },
    {
      provide: ShopRefundOps,
      useFactory: (store: ShopOrderStore, clock: Clock) => new ShopRefundOps({ store, clock }),
      inject: [SHOP_ORDER_STORE, CLOCK],
    },
    {
      provide: TicketAddons,
      useFactory: (store: ShopOrderStore, held: HeldTicketsPort, orders: CreateMerchOrder) => new TicketAddons({ store, held, orders }),
      inject: [SHOP_ORDER_STORE, HELD_TICKETS, CreateMerchOrder],
    },
  ];
}

/** 운영 저장소와 main.ts가 넣는 포트 */
function databaseProviders(o: DatabaseShopWiring): Provider[] {
  return [
    { provide: SHOP_PARTNER_DATABASE, useValue: o.partnerDatabase },
    { provide: PRODUCT_STORE, useFactory: (db: Database, clock: Clock) => new DrizzleProductStore(db, clock), inject: [SHOP_PARTNER_DATABASE, CLOCK] },
    { provide: PUBLIC_PRODUCT_STORE, useFactory: (db: Database) => new DrizzlePublicProductStore(db), inject: [DATABASE] },
    { provide: PRODUCT_EVENT_DIRECTORY, useFactory: (db: Database) => new DrizzleProductEventDirectory(db), inject: [DATABASE] },
    { provide: MERCH_ORDER_STORE, useFactory: (app: Database) => new DrizzleMerchOrderStore(app), inject: [DATABASE] },
    { provide: SHOP_ORDER_STORE, useFactory: (app: Database, clock: Clock) => new DrizzleShopOrderStore(app, clock), inject: [DATABASE, CLOCK] },
    { provide: MERCH_RETURN_STORE, useFactory: (app: Database, clock: Clock) => new DrizzleMerchReturnStore(app, clock), inject: [DATABASE, CLOCK] },
    { provide: MERCH_ORDER_NEWS_STORE, useFactory: (app: Database) => new DrizzleMerchOrderNews(app), inject: [DATABASE] },
    { provide: PRODUCT_TYPE_DIRECTORY, useFactory: (app: Database) => new DrizzleProductTypeDirectory(app), inject: [DATABASE] },
    { provide: SELLER_READINESS, useFactory: (db: Database) => new DrizzleSellerReadiness(db, o.payoutRegistration), inject: [DATABASE] },
    { provide: MERCH_STOCK, useValue: o.stock },
    { provide: MERCH_PAYMENTS, useValue: o.payments },
    { provide: HELD_TICKETS, useValue: o.held },
    { provide: SHOP_REAUTH_GATE, useValue: o.reauth ?? closedShopReauthGate },
    { provide: MERCH_CONSENT_VERSION, useFactory: () => o.consentVersion },
    { provide: MERCH_PARTNER_STORE, useFactory: (app: Database, clock: Clock) => new DrizzleMerchPartnerStore(app, clock), inject: [DATABASE, CLOCK] },
    { provide: MERCH_VOUCHER_KEY, useFactory: () => o.voucherKey ?? process.env.PEAKET_MERCH_VOUCHER_KEY },
    { provide: MERCH_PARTNER_EXPORT_REAUTH, useValue: o.exportReauth ?? closedMerchPartnerExportReauth },
    { provide: SHOP_SLEEP, useFactory: () => undefined },
  ];
}

/** 메모리 대역(단위 시험·개발). 넘기지 않은 것은 기본 대역을 만든다 */
function memoryProviders(w: MemoryShopWiring): Provider[] {
  const store = w.store ?? new MemoryProductStore();
  const orders = w.orders ?? new MemoryShopOrderStore(store instanceof MemoryProductStore ? store : new MemoryProductStore());
  const partnerStore = w.merchPartner ?? (orders instanceof MemoryShopOrderStore ? new MemoryMerchPartnerStore(orders) : undefined);
  if (partnerStore === undefined) throw new Error('메모리 조립의 파트너 저장소는 orders가 MemoryShopOrderStore일 때만 자동으로 만든다(merchPartner를 넘겨라)');
  const publicStore = w.publicStore ?? (store instanceof MemoryProductStore ? new MemoryPublicProductStore(store) : undefined);
  if (publicStore === undefined) throw new Error('메모리 조립의 공개 상품 저장소는 store가 MemoryProductStore일 때만 자동으로 만든다(publicStore를 넘겨라)');
  return [
    { provide: PRODUCT_STORE, useValue: store },
    { provide: PUBLIC_PRODUCT_STORE, useValue: publicStore },
    { provide: PRODUCT_EVENT_DIRECTORY, useValue: w.directory ?? new MemoryProductEventDirectory() },
    { provide: MERCH_ORDER_STORE, useValue: w.merch ?? new MemoryMerchOrderStore() },
    { provide: SHOP_ORDER_STORE, useValue: orders },
    { provide: MERCH_RETURN_STORE, useValue: orders instanceof MemoryShopOrderStore ? new MemoryMerchReturnStore(orders) : undefined },
    { provide: MERCH_ORDER_NEWS_STORE, useValue: orders instanceof MemoryShopOrderStore ? new MemoryMerchOrderNews(orders) : undefined },
    { provide: PRODUCT_TYPE_DIRECTORY, useValue: w.types ?? new MemoryProductTypeDirectory() },
    { provide: SELLER_READINESS, useValue: w.sellers ?? new MemorySellerReadiness() },
    { provide: MERCH_STOCK, useValue: w.stock ?? new MemoryMerchStock() },
    { provide: MERCH_PAYMENTS, useValue: w.payments ?? new MemoryMerchPayments() },
    { provide: HELD_TICKETS, useValue: w.held ?? new MemoryHeldTickets() },
    { provide: SHOP_REAUTH_GATE, useValue: w.reauth ?? closedShopReauthGate },
    { provide: MERCH_CONSENT_VERSION, useValue: w.consentVersion ?? MEMORY_MERCH_CONSENT_VERSION },
    { provide: MERCH_PARTNER_STORE, useValue: partnerStore },
    { provide: MERCH_VOUCHER_KEY, useValue: w.voucherKey ?? MEMORY_MERCH_VOUCHER_KEY },
    { provide: MERCH_PARTNER_EXPORT_REAUTH, useValue: w.exportReauth ?? closedMerchPartnerExportReauth },
    { provide: SHOP_SLEEP, useFactory: () => w.sleep },
  ];
}

@Module({})
export class ShopModule {
  static register(o: ShopModuleOptions): DynamicModule {
    const providers = useCaseProviders(o);
    const controllers = [PartnerProductController, PartnerProductImageController, ShopProductController, PartnerMerchController, InternalMerchSettlementController, InternalMerchFansController, InternalMerchRefundOpsController, ShopOrderController, TicketAddonController];
    return {
      module: ShopModule,
      controllers,
      providers: [...providers, ...(o.storage === 'database' ? databaseProviders(o) : memoryProviders(o.wiring ?? {}))],
    };
  }
}
