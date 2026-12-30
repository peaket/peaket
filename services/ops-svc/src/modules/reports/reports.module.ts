// F-04-21 관제 공연 리포트 모듈 조립(docs/review/plans/F-04-21.md §4.5, F-04-21-close §3.3·§3.4).
// 원천·저장소는 시작 조립이 넘긴다(reportsFromEnv: ClickHouse·S3, local·ci 메모리, 설정 없으면 503).
// 결정 기록 읽기(DecisionLookup)는 AppModule이 decisions 모듈의 어댑터로 잇는다. 없으면 확인 줄·결정 ID 없이 만든다.
// 생성 작업 타이머는 main.ts가 켠다(EventReportGenerateJob). 이 모듈은 한 바퀴(GenerateEventReports)만 제공한다.
import { type DynamicModule, Module } from '@nestjs/common';
import { PLATFORM_LOGGER, type PlatformLogger } from '@peaket/platform';
import { GenerateEventReports, NO_DECISIONS, generatingSourceOf } from './application/generate-event-reports.js';
import { GetEventReport } from './application/get-event-report.js';
import { ListEventReports } from './application/list-event-reports.js';
import type { DecisionLookup, MissedBotLookup, ReportLog, TimelineLookup, ReportSource, ReportStore } from './domain/ports.js';
import { OpsReportsController } from './inbound/ops-reports.controller.js';
import type { SaleScheduleSource } from '../readiness/index.js';

export interface ReportsModuleDeps {
  readonly source: ReportSource;
  readonly store: ReportStore;
  /** core-svc 판매 설정. 리포트가 없을 때 회차가 있는지 본다(ADR-0617) */
  readonly events?: SaleScheduleSource;
  readonly decisions?: DecisionLookup;
  readonly missedBots?: MissedBotLookup;
  readonly timeline?: TimelineLookup;
}

const SILENT: ReportLog = { warn: () => undefined };

@Module({})
export class ReportsModule {
  static register(deps: ReportsModuleDeps): DynamicModule {
    return {
      module: ReportsModule,
      controllers: [OpsReportsController],
      providers: [
        { provide: ListEventReports, useFactory: () => new ListEventReports(deps.source, deps.store) },
        { provide: GetEventReport, useFactory: () => new GetEventReport(deps.source, deps.store, deps.events) },
        {
          provide: GenerateEventReports,
          useFactory: (logger?: PlatformLogger) =>
            new GenerateEventReports({ source: generatingSourceOf(deps.source), store: deps.store, decisions: deps.decisions ?? NO_DECISIONS, log: logger ?? SILENT, ...(deps.events ? { events: deps.events } : {}), ...(deps.missedBots ? { missedBots: deps.missedBots } : {}), ...(deps.timeline ? { timeline: deps.timeline } : {}) }),
          inject: [{ token: PLATFORM_LOGGER, optional: true }],
        },
      ],
    };
  }
}
