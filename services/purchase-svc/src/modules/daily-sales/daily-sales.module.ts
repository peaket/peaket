// 날짜별 판매표 모듈 조립(ADR-0720). 장부 읽기와 회차의 주인은 조립하는 쪽(src/start.ts, 시험)이 넘긴다.
import { type DynamicModule, Module } from '@nestjs/common';
import { DailySales } from './application/daily-sales.js';
import { PartnerDailySalesController } from './inbound/partner-daily-sales.controller.js';

@Module({})
export class DailySalesModule {
  static register(sales: DailySales): DynamicModule {
    return { module: DailySalesModule, controllers: [PartnerDailySalesController], providers: [{ provide: DailySales, useValue: sales }] };
  }
}
