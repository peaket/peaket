// 보전 표시 모듈 조립(ADR-0586). 저장소·보낼 서비스·접속기록·경보는 AppModule이 넘긴다.
import { type DynamicModule, Module } from '@nestjs/common';
import { CLOCK, type Clock } from '@peaket/platform';
import { RetentionHolds, type RetentionHoldsDeps } from './application/retention-holds.js';
import { RetentionHoldsController } from './inbound/retention-holds.controller.js';

@Module({})
export class RetentionHoldsModule {
  static register(deps: Omit<RetentionHoldsDeps, 'clock'>): DynamicModule {
    return {
      module: RetentionHoldsModule,
      controllers: [RetentionHoldsController],
      providers: [{ provide: RetentionHolds, inject: [CLOCK], useFactory: (clock: Clock) => new RetentionHolds({ ...deps, clock }) }],
    };
  }
}
