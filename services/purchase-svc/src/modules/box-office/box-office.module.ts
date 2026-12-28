// 매표소 모듈 조립(ADR-0648). 저장소·클라이언트는 조립하는 쪽(src/box-office-wiring.ts, 시험)이 골라 넘긴다.
import { type DynamicModule, Module } from '@nestjs/common';
import type { Clock } from '@peaket/platform';
import type { WalkupSeats } from '../inventory/index.js';
import { BoxOffice } from './application/box-office.js';
import { SettleWalkupSale } from './application/settle-walkup-sale.js';
import { WalkupSaleRunner } from './application/walkup-sale-runner.js';
import { type CustomerRefund, WalkupSales } from './application/walkup-sales.js';
import type { BoxOfficeCatalog, BoxOfficeLogger, EventOwners, OnsitePayments, PaperTickets, WalkupRefunds, WalkupSaleStore } from './domain/ports.js';
import { PartnerBoxOfficeController } from './inbound/partner-box-office.controller.js';
import { ScannerBoxOfficeController, ScannerWalkupSalesController } from './inbound/scanner-box-office.controller.js';

export interface BoxOfficeModuleDeps {
  readonly store: WalkupSaleStore;
  readonly catalog: BoxOfficeCatalog;
  readonly seats: WalkupSeats;
  readonly payments: OnsitePayments;
  readonly tickets: PaperTickets;
  readonly refunds: WalkupRefunds;
  readonly owners: EventOwners;
  readonly customerRefund: CustomerRefund;
  readonly saleStopped: (eventId: string) => boolean;
  readonly clock: Clock;
  readonly logger: BoxOfficeLogger;
}

export interface BoxOfficeParts {
  readonly office: BoxOffice;
  readonly sales: WalkupSales;
  readonly runner: WalkupSaleRunner;
}

/** 쓰임새를 만든다. 실행기는 조립하는 쪽이 듣기 시작한 뒤 켜고 종료 때 끈다 */
export function createBoxOffice(d: BoxOfficeModuleDeps): BoxOfficeParts {
  const office = new BoxOffice(d);
  const settle = new SettleWalkupSale(d);
  const sales = new WalkupSales({ ...d, boxOffice: office, settle, seatsOf: (eventId, seatIds) => d.catalog.seats(eventId, seatIds) });
  return { office, sales, runner: new WalkupSaleRunner({ ...d, settle }) };
}

@Module({})
export class BoxOfficeModule {
  static register(parts: Pick<BoxOfficeParts, 'office' | 'sales'>): DynamicModule {
    return {
      module: BoxOfficeModule,
      controllers: [ScannerBoxOfficeController, ScannerWalkupSalesController, PartnerBoxOfficeController],
      providers: [
        { provide: BoxOffice, useValue: parts.office },
        { provide: WalkupSales, useValue: parts.sales },
      ],
    };
  }
}
