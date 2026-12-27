// F-04-15 support 모듈 조립. local·ci는 메모리, 운영은 core DB와 Redis 사본(주입)을 쓴다.
// 한 모듈이 소명(appeal)·CS 건·문의·예매 제한 사본을 함께 조립한다. 바깥 서비스와의 연결(티켓 주문 확인, 굿즈 주문 확인,
// 답변 알림, CS 처리함 건 요청)은 모두 포트이고, wiring에 없으면 메모리 기본값이나 Unavailable 대역으로 채운다.
// 그래서 memory 조립은 DB 없이 뜨고, 기능별로 필요한 대역만 꽂아 시험한다. 운영 DB 배선은 register({ storage: 'database' })가 만든다.
import { type DynamicModule, Module, type Provider } from '@nestjs/common';
import { type Clock, CLOCK, type Database, DATABASE, PLATFORM_LOGGER, type PlatformLogger } from '@peaket/platform';
import { DrizzleInquiryStore } from './adapters/db/drizzle-inquiry-store.js';
import { DrizzleMerchInquiryOrders } from './adapters/db/drizzle-merch-inquiry-orders.js';
import { DrizzleSupportAppealStore } from './adapters/db/drizzle-support-appeal-store.js';
import { MemoryBookingRestrictionViews } from './adapters/memory-booking-restriction-views.js';
import { MemoryFraudAppealViews } from './adapters/memory-fraud-appeal-views.js';
import { MemoryInquiryStore } from './adapters/memory-inquiry-store.js';
import { MemoryReclaimAppealViews } from './adapters/memory-reclaim-appeal-views.js';
import { MemorySupportAppealStore } from './adapters/memory-support-appeal-store.js';
import { UnavailableAppealTargets, UnavailableCaseRequests, UnavailableFraudCaseAppeals, UnavailableInquiryOrders, UnavailableInquiryReplyNotifier, UnavailableMerchInquiryOrders } from './adapters/unavailable-ports.js';
import { SupportBookingRestrictions } from './application/booking-restrictions.js';
import { CompositeInquiryOrders } from './application/composite-inquiry-orders.js';
import { InquiryAutoClose, NoopInquiryAutoCloseSignals, type InquiryAutoCloseSignals } from './application/inquiry-auto-close.js';
import { AppealRecords } from './application/appeal-records.js';
import { SupportReclaims } from './application/reclaim-appeals.js';
import { SupportAppeals } from './application/support-appeals.js';
import { SupportCases } from './application/support-cases.js';
import { SupportInquiries } from './application/support-inquiries.js';
import type { AppealTargets, BookingRestrictionViews, CaseRequests, FraudAppealViews, FraudCaseAppeals, InquiryOrders, InquiryReplyNotifier, InquiryStore, MerchInquiryOrders, ReclaimAppealViews, SupportAppealStore } from './domain/ports.js';
import { BookingRestrictionsController } from './inbound/booking-restrictions.controller.js';
import { SupportAppealsController } from './inbound/appeals.controller.js';
import { SupportInquiriesController } from './inbound/inquiries.controller.js';
import { InternalFanInquiriesController } from './inbound/internal-fan-inquiries.controller.js';
import { INQUIRY_AUTO_CLOSE_SIGNALS, INQUIRY_ORDERS, INQUIRY_REPLY_NOTIFIER, INQUIRY_STORE, MERCH_INQUIRY_ORDERS, PURCHASE_INQUIRY_ORDERS } from './support.tokens.js';

export const SUPPORT_APPEAL_STORE = Symbol('support.appeal-store');
export const FRAUD_APPEAL_VIEWS = Symbol('support.fraud-appeal-views');
export const BOOKING_RESTRICTION_VIEWS = Symbol('support.booking-restriction-views');
export const RECLAIM_APPEAL_VIEWS = Symbol('support.reclaim-appeal-views');
export const FRAUD_CASE_APPEALS = Symbol('support.fraud-case-appeals');
export const APPEAL_TARGETS = Symbol('support.appeal-targets');
export const CASE_REQUESTS = Symbol('support.case-requests');
export { INQUIRY_AUTO_CLOSE_SIGNALS, INQUIRY_ORDERS, INQUIRY_REPLY_NOTIFIER, INQUIRY_STORE } from './support.tokens.js';

export interface SupportWiring {
  readonly appeals: SupportAppealStore;
  readonly views: FraudAppealViews;
  readonly restrictions: BookingRestrictionViews;
  /** 양도 회수 예고의 화면용 사본(ADR-0623). 없으면 메모리다 */
  readonly reclaims?: ReclaimAppealViews;
  readonly fraudCases?: FraudCaseAppeals;
  readonly targets?: AppealTargets;
  /** CS 처리함 APPEAL 건 생산자(ops 내부 HTTP). 없으면 소명만 저장하고 건은 만들지 않는다 */
  readonly caseRequests?: CaseRequests;
  /** 문의 저장소(시험·local). 없으면 메모리 저장소를 만든다. 운영은 database 조립이 Drizzle 저장소를 만든다 */
  readonly inquiries?: InquiryStore;
  /** 관련 주문 확인(티켓 주문, purchase 내부 HTTP). 없으면 닫힌 대역(주문을 붙인 접수는 503) */
  readonly orders?: InquiryOrders;
  /** 굿즈 주문 확인(core shop DB). 메모리 조립에서 없으면 '없음' 대역이고, database 조립은 늘 Drizzle을 쓴다 */
  readonly merchOrders?: MerchInquiryOrders;
  /** 답변·진행 경과 알림. main이 notify NotificationIntake를 붙이기 전에는 닫힌 대역이다 */
  readonly replyNotifier?: InquiryReplyNotifier;
  /** 답변 뒤 14일 자동 닫기 지표. 없으면 지표를 세지 않는다 */
  readonly inquirySignals?: InquiryAutoCloseSignals;
  readonly now: () => number;
}

@Module({})
export class SupportModule {
  /**
   * 저장 방식(memory·database)과 바깥 연결(wiring)을 받아 모듈을 만든다.
   * database면 Drizzle 저장소를 만들고, memory면 wiring에 준 저장소나 메모리 기본값을 쓴다.
   * 굿즈 주문 확인도 database면 늘 Drizzle이다. 나머지 포트는 둘 다에서 wiring으로 받고, 빠지면 화면용 사본은 메모리,
   * 지표는 세지 않는 대역, 바깥 연결은 Unavailable 대역으로 채운다.
   */
  static register(o: { storage: 'memory'; wiring?: SupportWiring } | ({ storage: 'database'; database: Database } & Partial<SupportWiring>)): DynamicModule {
    const store: Provider =
      o.storage === 'database'
        ? { provide: SUPPORT_APPEAL_STORE, useFactory: (db: Database) => new DrizzleSupportAppealStore(db), inject: [DATABASE] }
        : { provide: SUPPORT_APPEAL_STORE, useValue: o.wiring?.appeals ?? new MemorySupportAppealStore() };
    const inquiryStore: Provider =
      o.storage === 'database'
        ? { provide: INQUIRY_STORE, useFactory: (db: Database, clock: Clock) => new DrizzleInquiryStore(db, clock), inject: [DATABASE, CLOCK] }
        : { provide: INQUIRY_STORE, useValue: o.wiring?.inquiries ?? new MemoryInquiryStore() };
    const purchaseInquiryOrders: Provider = { provide: PURCHASE_INQUIRY_ORDERS, useValue: (o.storage === 'memory' ? o.wiring?.orders : o.orders) ?? new UnavailableInquiryOrders() };
    const merchInquiryOrders: Provider =
      o.storage === 'database'
        ? { provide: MERCH_INQUIRY_ORDERS, useFactory: (db: Database) => new DrizzleMerchInquiryOrders(db), inject: [DATABASE] }
        : { provide: MERCH_INQUIRY_ORDERS, useValue: o.wiring?.merchOrders ?? new UnavailableMerchInquiryOrders() };
    const inquiryOrders: Provider = {
      provide: INQUIRY_ORDERS,
      useFactory: (purchase: InquiryOrders, merch: MerchInquiryOrders) => new CompositeInquiryOrders(purchase, merch),
      inject: [PURCHASE_INQUIRY_ORDERS, MERCH_INQUIRY_ORDERS],
    };
    const replyNotifier: Provider = { provide: INQUIRY_REPLY_NOTIFIER, useValue: (o.storage === 'memory' ? o.wiring?.replyNotifier : o.replyNotifier) ?? new UnavailableInquiryReplyNotifier() };
    const inquirySignals: Provider = { provide: INQUIRY_AUTO_CLOSE_SIGNALS, useValue: (o.storage === 'memory' ? o.wiring?.inquirySignals : o.inquirySignals) ?? new NoopInquiryAutoCloseSignals() };
    const views: Provider = { provide: FRAUD_APPEAL_VIEWS, useValue: (o.storage === 'memory' ? o.wiring?.views : o.views) ?? new MemoryFraudAppealViews() };
    const restrictions: Provider = {
      provide: BOOKING_RESTRICTION_VIEWS,
      useValue: (o.storage === 'memory' ? o.wiring?.restrictions : o.restrictions) ?? new MemoryBookingRestrictionViews(),
    };
    const reclaimViews: Provider = { provide: RECLAIM_APPEAL_VIEWS, useValue: (o.storage === 'memory' ? o.wiring?.reclaims : o.reclaims) ?? new MemoryReclaimAppealViews() };
    const fraudCases: Provider = { provide: FRAUD_CASE_APPEALS, useValue: (o.storage === 'memory' ? o.wiring?.fraudCases : o.fraudCases) ?? new UnavailableFraudCaseAppeals() };
    const targets: Provider = { provide: APPEAL_TARGETS, useValue: (o.storage === 'memory' ? o.wiring?.targets : o.targets) ?? new UnavailableAppealTargets() };
    const caseRequests: Provider = { provide: CASE_REQUESTS, useValue: (o.storage === 'memory' ? o.wiring?.caseRequests : o.caseRequests) ?? new UnavailableCaseRequests() };
    const nowOf = (clock: Clock): (() => number) => (o.storage === 'memory' && o.wiring ? o.wiring.now : () => clock.now());
    const service: Provider = {
      provide: SupportAppeals,
      inject: [SUPPORT_APPEAL_STORE, FRAUD_APPEAL_VIEWS, FRAUD_CASE_APPEALS, APPEAL_TARGETS, CASE_REQUESTS, CLOCK, { token: PLATFORM_LOGGER, optional: true }],
      useFactory: (s: SupportAppealStore, v: FraudAppealViews, f: FraudCaseAppeals, t: AppealTargets, c: CaseRequests, clock: Clock, logger?: PlatformLogger) =>
        new SupportAppeals({
          store: s,
          views: v,
          fraudCases: f,
          targets: t,
          caseRequests: c,
          ...(logger ? { log: (line: Record<string, unknown>, msg?: string) => logger.warn(line, msg ?? 'support CS 처리함 건') } : {}),
          now: nowOf(clock),
        }),
    };
    const reclaimService: Provider = {
      provide: SupportReclaims,
      inject: [RECLAIM_APPEAL_VIEWS, SUPPORT_APPEAL_STORE, CLOCK],
      useFactory: (v: ReclaimAppealViews, s: SupportAppealStore, clock: Clock) => new SupportReclaims({ views: v, store: s, now: nowOf(clock) }),
    };
    const appealRecords: Provider = { provide: AppealRecords, inject: [SUPPORT_APPEAL_STORE], useFactory: (s: SupportAppealStore) => new AppealRecords({ store: s }) };
    const restrictionService: Provider = {
      provide: SupportBookingRestrictions,
      inject: [BOOKING_RESTRICTION_VIEWS, CLOCK],
      useFactory: (r: BookingRestrictionViews, clock: Clock) => new SupportBookingRestrictions({ restrictions: r, now: nowOf(clock) }),
    };
    const inquiryService: Provider = {
      provide: SupportInquiries,
      inject: [INQUIRY_STORE, INQUIRY_ORDERS, CLOCK],
      useFactory: (s: InquiryStore, orders: InquiryOrders, clock: Clock) => new SupportInquiries({ store: s, orders, now: nowOf(clock) }),
    };
    const supportCases: Provider = {
      provide: SupportCases,
      inject: [INQUIRY_STORE, INQUIRY_REPLY_NOTIFIER, CLOCK],
      useFactory: (s: InquiryStore, notifier: InquiryReplyNotifier, clock: Clock) => new SupportCases({ store: s, notifier, now: nowOf(clock) }),
    };
    const inquiryAutoClose: Provider = {
      provide: InquiryAutoClose,
      inject: [INQUIRY_STORE, INQUIRY_AUTO_CLOSE_SIGNALS, CLOCK, { token: PLATFORM_LOGGER, optional: true }],
      useFactory: (s: InquiryStore, signals: InquiryAutoCloseSignals, clock: Clock, logger?: PlatformLogger) =>
        new InquiryAutoClose({
          store: s,
          signals,
          now: nowOf(clock),
          ...(logger ? { log: (line: Record<string, unknown>, msg?: string) => logger.info(line, msg ?? '문의 자동 닫기') } : {}),
        }),
    };
    return {
      module: SupportModule,
      controllers: [SupportAppealsController, BookingRestrictionsController, SupportInquiriesController, InternalFanInquiriesController],
      providers: [
        store,
        inquiryStore,
        purchaseInquiryOrders,
        merchInquiryOrders,
        inquiryOrders,
        replyNotifier,
        inquirySignals,
        views,
        restrictions,
        reclaimViews,
        reclaimService,
        appealRecords,
        fraudCases,
        targets,
        caseRequests,
        service,
        restrictionService,
        inquiryService,
        supportCases,
        inquiryAutoClose,
      ],
    };
  }
}
