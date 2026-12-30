// 파트너 리포트 모듈의 포트와 오류. 도메인은 ClickHouse·core·조사 저장소를 모르고 이 계약만 안다.
import type { FraudCaseRecord } from '../../investigations/index.js';
import type { PartnerRecommendation, PartnerSalesGoldRow } from './partner-reports.js';

/** gold.partner_sales_gold 읽기(파트너 공연 결과) */
export interface PartnerSalesGoldSource {
  /** R1 뒤 현재 판의 회차 한 줄. 없으면 null(R1 전·모르는 회차) */
  salesReport(eventId: string): Promise<PartnerSalesGoldRow | null>;
}

/** 파트너에게 보이는 권고와 그 답(decisions 모듈). 회차의 소속은 부르기 전에 확인한다 */
export interface PartnerRecommendationBook {
  list(eventId: string): Promise<PartnerRecommendation[]>;
  answer(i: { readonly eventId: string; readonly recommendationId: string; readonly response: 'ACCEPTED' | 'DECLINED' }, actor: { readonly accountId: string; readonly role: string }): Promise<PartnerRecommendation>;
}

/** core 판매 설정에서 읽는 회차 판매자와 판매 시작 시각 */
export interface PartnerEventOwner {
  readonly promoterId: string;
  readonly opensAtMs?: number;
}

/** 없는 회차는 undefined, 확인 실패는 던진다 */
export interface PartnerEventOwners {
  find(eventId: string): Promise<PartnerEventOwner | undefined>;
}

/** 끝난 부정 예매 사건(ACTIONED·CLEARED·REVERSED) 전체. 사건 저장소의 공개 포트만 쓴다 */
export interface ClosedFraudCases {
  listClosed(eventId: string): Promise<readonly FraudCaseRecord[]>;
}

/** ClickHouse를 읽지 못했거나 설정이 없다. 503 dependency-unavailable로 답한다 */
export class PartnerGoldFailure extends Error {
  readonly code = 'PARTNER_GOLD_UNAVAILABLE';
  constructor(message = 'partner gold source unavailable') {
    super(message);
    this.name = 'PartnerGoldFailure';
  }
}

/** 계약의 오류 목록에 있는 이름(type)·상태·제목. 받는 층이 Problem으로 옮긴다 */
export class PartnerReportProblem extends Error {
  constructor(
    readonly type: string,
    readonly status: number,
    title: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(title);
    this.name = 'PartnerReportProblem';
  }
}
