// 팬 조회(SCR-066, F-06-5) purchase 내부 HTTP 모듈. purchase DB가 있을 때만 연다.
// 목록·계정 찾기·원문 보기가 같은 읽기(FAN_ORDER_READS)를 쓰게 한 곳에서 묶는다.
import { type DynamicModule, Module } from '@nestjs/common';
import type { Database } from '@peaket/platform';
import { DrizzleFanOrders } from './adapters/db/drizzle-fan-orders.js';
import { FAN_ORDER_READS, InternalFanOrdersController } from './inbound/internal-fan-orders.controller.js';

@Module({})
export class FanReadModule {
  /** purchase DB 읽기를 묶어 모듈을 연다 */
  static register(o: { readonly database: Database }): DynamicModule {
    return {
      module: FanReadModule,
      controllers: [InternalFanOrdersController],
      providers: [{ provide: FAN_ORDER_READS, useValue: new DrizzleFanOrders(o.database) }],
    };
  }
}
