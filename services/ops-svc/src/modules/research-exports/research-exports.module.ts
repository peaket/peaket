// F-04-19 연구 내보내기 모듈. 조사 모듈과 다른 배포(ops-research)에서 조립한다.
// 이유: 연구자는 연구용 가명 데이터만 다루므로, 관제 프로세스와 권한·환경 값을 섞지 않는다.
import { type DynamicModule, Module } from '@nestjs/common';
import { ResearchExports } from './application/research-exports.js';
import { ResearchExportsController } from './inbound/research-exports.controller.js';
import type {
  PseudonymizationLog,
  ResearchAlerts,
  ResearchAuditSink,
  ResearchDesignations,
  ResearchExportBuffer,
  ResearchExportConfig,
  ResearchExportStore,
  ResearchSchedule,
  ResearchSilverSource,
} from './domain/ports.js';

export interface ResearchExportsModuleDeps {
  readonly store: ResearchExportStore;
  readonly buffer: ResearchExportBuffer;
  readonly silver: ResearchSilverSource;
  readonly audit: ResearchAuditSink;
  readonly log: PseudonymizationLog;
  readonly config: ResearchExportConfig;
  readonly alerts: ResearchAlerts;
  readonly identity: ResearchDesignations;
  readonly schedule: ResearchSchedule;
  readonly now: () => number;
  /** 관제 콘솔 화면의 출처(PEAKET_OPS_CONSOLE_ORIGIN, ADR-0544). 없으면 파일 받기는 같은 출처의 fetch만 받는다 */
  readonly consoleOrigin?: string;
  /** 만료 내보내기 정리 실패를 받는다. 없으면 로그로 남긴다. 정리 실패 때문에 요청 처리를 멈추지 않으려는 것이다 */
  readonly onCleanupError?: (e: unknown) => void;
}

@Module({})
export class ResearchExportsModule {
  static register(deps: ResearchExportsModuleDeps): DynamicModule {
    const service = new ResearchExports({
      store: deps.store,
      buffer: deps.buffer,
      silver: deps.silver,
      audit: deps.audit,
      log: deps.log,
      config: deps.config,
      alerts: deps.alerts,
      identity: deps.identity,
      schedule: deps.schedule,
      now: deps.now,
      ...(deps.consoleOrigin ? { consoleOrigin: deps.consoleOrigin } : {}),
      ...(deps.onCleanupError ? { onCleanupError: deps.onCleanupError } : {}),
    });
    return {
      module: ResearchExportsModule,
      controllers: [ResearchExportsController],
      providers: [{ provide: ResearchExports, useValue: service }],
      exports: [ResearchExports],
    };
  }
}
