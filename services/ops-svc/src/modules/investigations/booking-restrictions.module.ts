// 예매 제한 목록과 풀기의 경로 조립(ADR-0679). 제한 행 저장소와 유스케이스는 AppModule이 조사 모듈과 함께 쓰는 것을 넘긴다.
import { type DynamicModule, Module } from '@nestjs/common';
import { AbuseRestrictions } from './application/abuse-restrictions.js';
import type { ActiveRestrictionReader } from './domain/abuse-restriction.js';
import { ACTIVE_RESTRICTIONS, BookingRestrictionsController } from './inbound/booking-restrictions.controller.js';

@Module({})
export class BookingRestrictionsModule {
  static register(d: { readonly restrictions: ActiveRestrictionReader; readonly abuse: AbuseRestrictions }): DynamicModule {
    return {
      module: BookingRestrictionsModule,
      controllers: [BookingRestrictionsController],
      providers: [
        { provide: ACTIVE_RESTRICTIONS, useValue: d.restrictions },
        { provide: AbuseRestrictions, useValue: d.abuse },
      ],
    };
  }
}
