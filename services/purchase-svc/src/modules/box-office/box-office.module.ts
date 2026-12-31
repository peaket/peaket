// 매표소 모듈 조립(ADR-0648). 저장소·클라이언트는 조립하는 쪽(src/box-office-wiring.ts, 시험)이 골라 넘긴다.
import { type DynamicModule, Module } from '@nestjs/common';
import type { Clock } from '@peaket/platform';
import type { WalkupSeats } from '../inventory/index.js';
import { BoxOffice } from './application/box-office.js';
import { SettleWalkupSale } from './application/settle-walkup-sale.js';
import { WalkupSaleRunner } from './application/walkup-sale-runner.js';
import { type CustomerRefund, WalkupSales } from './application/walkup-sales.js';
import { PaperExchanges } from './application/paper-exchanges.js';
import { PaperTicketClaims } from './application/paper-ticket-claims.js';
import { WalkupRefundOps } from './application/walkup-refund-ops.js';
import { WalkupWatch } from './application/walkup-watch.js';
import type { BoxOfficeCatalog, BoxOfficeLogger, CompensationSender, EventOwners, OnsitePayments, PaperCompensations, PaperTickets, WalkupCaseNotices, WalkupPartnerNotices, WalkupRefunds, WalkupSaleStore, WalkupSignals } from './domain/ports.js';
import type { BookedOrders, BookerAttempts, ExchangeTickets } from './domain/paper-exchange.js';
import { InternalPaperTicketsController, InternalWalkupRefundOpsController } from './inbound/internal-box-office.controller.js';
import { PartnerBoxOfficeController } from './inbound/partner-box-office.controller.js';
import { ScannerPaperExchangeController } from './inbound/scanner-paper-exchange.controller.js';
import { ScannerBoxOfficeController, ScannerWalkupSalesController } from './inbound/scanner-box-office.controller.js';

export interface BoxOfficeModuleDeps {
  readonly store: WalkupSaleStore;
  readonly catalog: BoxOfficeCatalog;
  readonly seats: WalkupSeats;
  readonly payments: OnsitePayments;
  readonly tickets: PaperTickets;
  readonly refunds: WalkupRefunds;
  /** 온라인 표를 종이로 바꾸기(ADR-0708) */
  readonly orders: BookedOrders;
  readonly exchangeTickets: ExchangeTickets;
  readonly attempts: BookerAttempts;
  readonly owners: EventOwners;
  readonly customerRefund: CustomerRefund;
  readonly compensations: PaperCompensations;
  readonly compensationSender: CompensationSender;
  /** CS 처리함. 주소가 없는 로컬에서는 알리지 않는다 */
  readonly cases?: WalkupCaseNotices;
  readonly partners: WalkupPartnerNotices;
  readonly signals: WalkupSignals;
  readonly saleStopped: (eventId: string) => boolean;
  readonly clock: Clock;
  readonly logger: BoxOfficeLogger;
}

export interface BoxOfficeParts {
  readonly office: BoxOffice;
  readonly sales: WalkupSales;
  readonly claims: PaperTicketClaims;
  readonly exchanges: PaperExchanges;
  readonly refundOps: WalkupRefundOps;
  readonly runner: WalkupSaleRunner;
  readonly watch: WalkupWatch;
}

/** 쓰임새를 만든다. 실행기와 살피기는 조립하는 쪽이 듣기 시작한 뒤 켜고 종료 때 끈다 */
export function createBoxOffice(d: BoxOfficeModuleDeps): BoxOfficeParts {
  const office = new BoxOffice(d);
  const settle = new SettleWalkupSale(d);
  const sales = new WalkupSales({ ...d, boxOffice: office, settle, seatsOf: (eventId, seatIds) => d.catalog.seats(eventId, seatIds) });
  return {
    office,
    sales,
    claims: new PaperTicketClaims({ ...d, sales, sender: d.compensationSender }),
    exchanges: new PaperExchanges(d),
    refundOps: new WalkupRefundOps(d),
    runner: new WalkupSaleRunner({ ...d, settle }),
    watch: new WalkupWatch(d),
  };
}

@Module({})
export class BoxOfficeModule {
  static register(parts: Pick<BoxOfficeParts, 'office' | 'sales' | 'claims' | 'exchanges' | 'refundOps'>): DynamicModule {
    return {
      module: BoxOfficeModule,
      controllers: [ScannerBoxOfficeController, ScannerWalkupSalesController, ScannerPaperExchangeController, PartnerBoxOfficeController, InternalWalkupRefundOpsController, InternalPaperTicketsController],
      providers: [
        { provide: BoxOffice, useValue: parts.office },
        { provide: WalkupSales, useValue: parts.sales },
        { provide: PaperExchanges, useValue: parts.exchanges },
        { provide: PaperTicketClaims, useValue: parts.claims },
        { provide: WalkupRefundOps, useValue: parts.refundOps },
      ],
    };
  }
}
