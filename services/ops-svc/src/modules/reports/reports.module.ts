// F-04-21 관제 공연 리포트 모듈 조립(docs/review/plans/F-04-21.md §4.5).
// 원천·저장소는 시작 조립이 넘기고, 없으면 local·CI용 메모리 어댑터를 쓴다.
// 실제 ClickHouse dbt gold·S3 어댑터와 리포트 생성 주기 작업은 후속 슬라이스다.
import { type DynamicModule, Module } from '@nestjs/common';
import { GetEventReport } from './application/get-event-report.js';
import { ListEventReports } from './application/list-event-reports.js';
import type { ReportSource, ReportStore } from './domain/ports.js';
import { OpsReportsController } from './inbound/ops-reports.controller.js';

export interface ReportsModuleDeps {
  readonly source: ReportSource;
  readonly store: ReportStore;
}

@Module({})
export class ReportsModule {
  static register(deps: ReportsModuleDeps): DynamicModule {
    return {
      module: ReportsModule,
      controllers: [OpsReportsController],
      providers: [
        { provide: ListEventReports, useFactory: () => new ListEventReports(deps.source, deps.store) },
        { provide: GetEventReport, useFactory: () => new GetEventReport(deps.source, deps.store) },
      ],
    };
  }
}
