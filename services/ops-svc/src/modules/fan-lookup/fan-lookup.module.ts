// 팬 조회 모듈(F-06-5, SCR-066). AppModule이 원천 다섯과 열람 기록 저장소를 넘긴다.
// 원천 어댑터가 없는 환경은 AppModule이 UnavailableFanLookupSource를 넘겨 503으로 답한다(0건으로 속이지 않는다).
import { type DynamicModule, Module } from '@nestjs/common';
import { CLOCK, type Clock, PLATFORM_LOGGER, type PlatformLogger } from '@peaket/platform';
import { FanLookup } from './application/fan-lookup.js';
import type { FanAccessLog, FanAccountSource, FanCaseSource, FanLookupSignals, FanOrderSource, FanQueueSource, FanRefundSource, FanTicketSource, FanTransferSource, UnmaskDailyCounter } from './domain/ports.js';
import { OpsFansController } from './inbound/ops-fans.controller.js';

export interface FanLookupModuleDeps {
  readonly accounts: FanAccountSource;
  readonly orders: FanOrderSource;
  readonly refunds: FanRefundSource;
  readonly tickets: FanTicketSource;
  readonly transfers: FanTransferSource;
  readonly queue: FanQueueSource;
  readonly cases: FanCaseSource;
  readonly accessLog: FanAccessLog;
  readonly signals?: FanLookupSignals;
  readonly unmaskDaily?: UnmaskDailyCounter;
}

@Module({})
export class FanLookupModule {
  static register(deps: FanLookupModuleDeps): DynamicModule {
    return {
      module: FanLookupModule,
      controllers: [OpsFansController],
      providers: [
        {
          provide: FanLookup,
          inject: [CLOCK, { token: PLATFORM_LOGGER, optional: true }],
          useFactory: (clock: Clock, logger?: PlatformLogger) =>
            new FanLookup({
              accounts: deps.accounts,
              orders: deps.orders,
              refunds: deps.refunds,
              tickets: deps.tickets,
              transfers: deps.transfers,
              queue: deps.queue,
              cases: deps.cases,
              accessLog: deps.accessLog,
              clock,
              ...(logger ? { log: logger } : {}),
              ...(deps.signals ? { signals: deps.signals } : {}),
              ...(deps.unmaskDaily ? { unmaskDaily: deps.unmaskDaily } : {}),
            }),
        },
      ],
    };
  }
}
