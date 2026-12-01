// 파트너 리포트 모듈 조립(SCR-027 판매 요약·부정 예매 조치, FR-068·FR-074).
// gold 원천은 앱 시작 조립이 고르고, 소속 확인은 회차 취소와 같은 core 판매 설정 클라이언트를 넘겨받는다.
// 사건 저장소가 없거나 gold 주소가 없어도 경로는 열어 두고 그때만 503 dependency-unavailable로 닫는다.
import { type DynamicModule, Module } from '@nestjs/common';
import type { InvestigationStore } from '../investigations/index.js';
import { GetPartnerFraudReport } from './application/get-partner-fraud-report.js';
import { GetPartnerSalesReport } from './application/get-partner-sales-report.js';
import { InvestigationClosedCases } from './adapters/investigation-closed-cases.js';
import { PartnerFraudReportController } from './inbound/partner-fraud-report.controller.js';
import { PartnerSalesReportController } from './inbound/partner-sales-report.controller.js';
import type { ClosedFraudCases, PartnerEventOwners, PartnerSalesGoldSource } from './domain/ports.js';

export interface PartnerReportsModuleDeps {
  readonly source: PartnerSalesGoldSource;
  /** 회차 판매자(core 판매 설정). 없으면 두 경로가 503 authz-unavailable이다 */
  readonly owners?: PartnerEventOwners;
  /** 끝난 사건 읽기. 없으면 부정 예매 경로가 503 dependency-unavailable이다 */
  readonly cases?: ClosedFraudCases;
  /** 시험에서 집계 시각을 고정한다. 없으면 Date.now */
  readonly now?: () => number;
}

/** 조사 저장소 원본을 끝난 사건 포트로 감싼다 */
export function closedCasesOf(store: Pick<InvestigationStore, 'listCases'>): ClosedFraudCases {
  return new InvestigationClosedCases(store);
}

@Module({})
export class PartnerReportsModule {
  static register(deps: PartnerReportsModuleDeps): DynamicModule {
    return {
      module: PartnerReportsModule,
      controllers: [PartnerSalesReportController, PartnerFraudReportController],
      providers: [
        { provide: GetPartnerSalesReport, useFactory: () => new GetPartnerSalesReport(deps.source, deps.owners) },
        { provide: GetPartnerFraudReport, useFactory: () => new GetPartnerFraudReport(deps.source, deps.owners, deps.cases, deps.now ?? (() => Date.now())) },
      ],
    };
  }
}
