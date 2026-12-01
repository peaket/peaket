// F-04-15 support 모듈 조립. local·ci는 메모리, 운영은 core DB와 Redis 사본(주입)을 쓴다.
import { type DynamicModule, Module, type Provider } from '@nestjs/common';
import { type Clock, CLOCK, type Database, DATABASE } from '@peaket/platform';
import { DrizzleInquiryStore } from './adapters/db/drizzle-inquiry-store.js';
import { DrizzleSupportAppealStore } from './adapters/db/drizzle-support-appeal-store.js';
import { MemoryBookingRestrictionViews } from './adapters/memory-booking-restriction-views.js';
import { MemoryFraudAppealViews } from './adapters/memory-fraud-appeal-views.js';
import { MemoryInquiryStore } from './adapters/memory-inquiry-store.js';
import { MemorySupportAppealStore } from './adapters/memory-support-appeal-store.js';
import { UnavailableAppealTargets, UnavailableFraudCaseAppeals, UnavailableInquiryOrders } from './adapters/unavailable-ports.js';
import { SupportBookingRestrictions } from './application/booking-restrictions.js';
import { SupportAppeals } from './application/support-appeals.js';
import { SupportCases } from './application/support-cases.js';
import { SupportInquiries } from './application/support-inquiries.js';
import type { AppealTargets, BookingRestrictionViews, FraudAppealViews, FraudCaseAppeals, InquiryOrders, InquiryStore, SupportAppealStore } from './domain/ports.js';
import { BookingRestrictionsController } from './inbound/booking-restrictions.controller.js';
import { SupportAppealsController } from './inbound/appeals.controller.js';
import { SupportInquiriesController } from './inbound/inquiries.controller.js';

export const SUPPORT_APPEAL_STORE = Symbol('support.appeal-store');
export const FRAUD_APPEAL_VIEWS = Symbol('support.fraud-appeal-views');
export const BOOKING_RESTRICTION_VIEWS = Symbol('support.booking-restriction-views');
export const FRAUD_CASE_APPEALS = Symbol('support.fraud-case-appeals');
export const APPEAL_TARGETS = Symbol('support.appeal-targets');
export const INQUIRY_STORE = Symbol('support.inquiry-store');
export const INQUIRY_ORDERS = Symbol('support.inquiry-orders');

export interface SupportWiring {
  readonly appeals: SupportAppealStore;
  readonly views: FraudAppealViews;
  readonly restrictions: BookingRestrictionViews;
  readonly fraudCases?: FraudCaseAppeals;
  readonly targets?: AppealTargets;
  /** 문의 저장소(시험·local). 없으면 메모리 저장소를 만든다. 운영은 database 조립이 Drizzle 저장소를 만든다 */
  readonly inquiries?: InquiryStore;
  /** 관련 주문 확인. 없으면 닫힌 대역(주문을 붙인 접수는 503) */
  readonly orders?: InquiryOrders;
  readonly now: () => number;
}

@Module({})
export class SupportModule {
  static register(o: { storage: 'memory'; wiring?: SupportWiring } | ({ storage: 'database'; database: Database } & Partial<SupportWiring>)): DynamicModule {
    const store: Provider =
      o.storage === 'database'
        ? { provide: SUPPORT_APPEAL_STORE, useFactory: (db: Database) => new DrizzleSupportAppealStore(db), inject: [DATABASE] }
        : { provide: SUPPORT_APPEAL_STORE, useValue: o.wiring?.appeals ?? new MemorySupportAppealStore() };
    const inquiryStore: Provider =
      o.storage === 'database'
        ? { provide: INQUIRY_STORE, useFactory: (db: Database, clock: Clock) => new DrizzleInquiryStore(db, clock), inject: [DATABASE, CLOCK] }
        : { provide: INQUIRY_STORE, useValue: o.wiring?.inquiries ?? new MemoryInquiryStore() };
    const inquiryOrders: Provider = { provide: INQUIRY_ORDERS, useValue: (o.storage === 'memory' ? o.wiring?.orders : o.orders) ?? new UnavailableInquiryOrders() };
    const views: Provider = { provide: FRAUD_APPEAL_VIEWS, useValue: (o.storage === 'memory' ? o.wiring?.views : o.views) ?? new MemoryFraudAppealViews() };
    const restrictions: Provider = {
      provide: BOOKING_RESTRICTION_VIEWS,
      useValue: (o.storage === 'memory' ? o.wiring?.restrictions : o.restrictions) ?? new MemoryBookingRestrictionViews(),
    };
    const fraudCases: Provider = { provide: FRAUD_CASE_APPEALS, useValue: (o.storage === 'memory' ? o.wiring?.fraudCases : o.fraudCases) ?? new UnavailableFraudCaseAppeals() };
    const targets: Provider = { provide: APPEAL_TARGETS, useValue: (o.storage === 'memory' ? o.wiring?.targets : o.targets) ?? new UnavailableAppealTargets() };
    const nowOf = (clock: Clock): (() => number) => (o.storage === 'memory' && o.wiring ? o.wiring.now : () => clock.now());
    const service: Provider = {
      provide: SupportAppeals,
      inject: [SUPPORT_APPEAL_STORE, FRAUD_APPEAL_VIEWS, FRAUD_CASE_APPEALS, APPEAL_TARGETS, CLOCK],
      useFactory: (s: SupportAppealStore, v: FraudAppealViews, f: FraudCaseAppeals, t: AppealTargets, clock: Clock) =>
        new SupportAppeals({ store: s, views: v, fraudCases: f, targets: t, now: nowOf(clock) }),
    };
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
      inject: [INQUIRY_STORE, CLOCK],
      useFactory: (s: InquiryStore, clock: Clock) => new SupportCases({ store: s, now: nowOf(clock) }),
    };
    return {
      module: SupportModule,
      controllers: [SupportAppealsController, BookingRestrictionsController, SupportInquiriesController],
      providers: [store, inquiryStore, inquiryOrders, views, restrictions, fraudCases, targets, service, restrictionService, inquiryService, supportCases],
    };
  }
}
