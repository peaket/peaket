// 수요 예측 모듈 조립(ADR-0078 결정 1, ADR-0416). 저장소는 메모리(단위·local)나 Drizzle(운영)을 고르고,
// core 입력·골드 비율·오픈 일정·수집 폴더는 AppModule이 넘긴다(없으면 조회 503·빈 이력·작업 없음·수집 안 함).
import { type DynamicModule, Module } from '@nestjs/common';
import { type Clock, CLOCK, type Database, PLATFORM_LOGGER, type PlatformLogger } from '@peaket/platform';
import { EmptyDemandRatio } from './adapters/clickhouse-demand-ratio.js';
import { DrizzleDemandForecastStore } from './adapters/db/drizzle-demand-forecast-store.js';
import { UnavailableDemandInputs } from './adapters/http-core-demand-inputs.js';
import { MemoryDemandForecastStore } from './adapters/memory-demand-forecast-store.js';
import { DemandForecasts } from './application/demand-forecasts.js';
import type { DemandForecastStore, DemandInputsSource, DemandRatioHistory, ForecastIntake, OnsaleOpensSource } from './domain/ports.js';
import { DemandForecastController } from './inbound/demand-forecast.controller.js';

export interface DemandForecastWiring {
  readonly inputs?: DemandInputsSource;
  readonly history?: DemandRatioHistory;
  readonly intake?: ForecastIntake;
  readonly onsale?: OnsaleOpensSource;
  /** 메모리 저장소일 때 시험이 넘긴다 */
  readonly store?: DemandForecastStore;
}

@Module({})
export class DemandForecastModule {
  static register(o: ({ storage: 'memory' } | { storage: 'database'; database: Database }) & DemandForecastWiring): DynamicModule {
    const store = o.storage === 'database' ? new DrizzleDemandForecastStore(o.database) : (o.store ?? new MemoryDemandForecastStore());
    return {
      module: DemandForecastModule,
      controllers: [DemandForecastController],
      providers: [
        {
          provide: DemandForecasts,
          useFactory: (clock: Clock, logger?: PlatformLogger) =>
            new DemandForecasts({
              inputs: o.inputs ?? new UnavailableDemandInputs(),
              history: o.history ?? new EmptyDemandRatio(),
              store,
              now: () => clock.now(),
              ...(o.intake ? { intake: o.intake } : {}),
              ...(o.onsale ? { onsale: o.onsale } : {}),
              ...(logger ? { warn: (fields: Record<string, unknown>, msg: string) => logger.warn(fields, msg) } : {}),
            }),
          inject: [CLOCK, { token: PLATFORM_LOGGER, optional: true }],
        },
      ],
      exports: [DemandForecasts],
    };
  }
}
