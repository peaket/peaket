// 통계작성 가명정보 처리 기록 모듈(OPS-210). DB 조립은 Drizzle 저장소, 메모리 조립·시험은 메모리 저장소를 쓴다.
import { type DynamicModule, Module, type Provider } from '@nestjs/common';
import { INTERNAL_TOKEN, InternalTokenGuard } from '@peaket/platform';
import { RecordStatisticsLog } from './application/record-statistics-log.js';
import type { StatisticsLogStore } from './domain/ports.js';
import { InternalStatisticsLogController } from './inbound/internal-statistics-log.controller.js';

export const STATISTICS_LOG_STORE = Symbol.for('peaket.ops.statistics-log-store');

@Module({})
export class StatisticsLogModule {
  static register(store: StatisticsLogStore, keyVersion: string): DynamicModule {
    const providers: Provider[] = [
      { provide: STATISTICS_LOG_STORE, useValue: store },
      {
        provide: RecordStatisticsLog,
        useFactory: (s: StatisticsLogStore) => new RecordStatisticsLog(s, keyVersion),
        inject: [STATISTICS_LOG_STORE],
      },
      { provide: INTERNAL_TOKEN, useValue: process.env.PEAKET_INTERNAL_TOKEN },
      InternalTokenGuard,
    ];
    return { module: StatisticsLogModule, controllers: [InternalStatisticsLogController], providers };
  }
}
