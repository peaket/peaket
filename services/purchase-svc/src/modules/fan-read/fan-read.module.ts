// 팬 조회(SCR-066, F-06-5) purchase 내부 HTTP 모듈. purchase DB가 있을 때만 연다.
import { type DynamicModule, Module } from '@nestjs/common';
import type { Database } from '@peaket/platform';
import { DrizzleFanOrders } from './adapters/db/drizzle-fan-orders.js';
import { FAN_ORDER_READS, InternalFanOrdersController } from './inbound/internal-fan-orders.controller.js';

@Module({})
export class FanReadModule {
  static register(o: { readonly database: Database }): DynamicModule {
    return {
      module: FanReadModule,
      controllers: [InternalFanOrdersController],
      providers: [{ provide: FAN_ORDER_READS, useValue: new DrizzleFanOrders(o.database) }],
    };
  }
}
