// 실시간 판매 현황(SCR-026)과 공연 결과·부정 예매 조치(SCR-027).
import type { PartnerDailySales, PartnerRecommendation, PartnerSalesPace, PartnerSalesStage, PartnerTierPace } from '@peaket/api-client/model';
import { load } from './files.ts';

export type { PartnerDailySales, PartnerRecommendation, PartnerSalesPace, PartnerSalesStage, PartnerTierPace };

/** GET /v1/partner/events/{eventId}/live-snapshot 200(openapi LiveSnapshot). 응답마다 전체 상태다 */
export interface PartnerLiveSnapshot {
  /** 이 값의 집계 시각 */
  asOf: string;
  /** 다음 집계 시각 */
  nextUpdateAt: string;
  /** 판매 좌석(지금 SOLD인 좌석 수) */
  sold: number;
  /** 잔여석(유보석을 뺀 판매 대상 − 판매 좌석). 홀드·결제 중 좌석도 남은 좌석에 센다 */
  remaining: number;
  /** 잔여석에서 뺀 유보석. 서버가 아직 모르면 null이고 옛 서버의 답에는 없다 */
  reserved?: number | null;
  /** 예상 매진 시각(잔여 ÷ 최근 5분 [가정] 판매 속도). 없으면 null */
  projectedSoldOutAt?: string | null;
  /** 지금 대기 인원 */
  waiting?: number;
  /** 대기열 진입 누적 */
  queueEntries?: number;
  /** 구역별 잔여석(remaining과 같은 정의). name·total은 옛 서버의 답에 없다 */
  sections?: { sectionId?: string; name?: string; total?: number; remaining?: number }[];
  /** 분당 판매(최근 180분 [가정]) */
  soldPerMinute?: { minute?: string; sold?: number }[];
}

/** 파트너 실시간 판매 현황. 화면은 이 함수 하나로만 부르고 fetch를 따로 만들지 않는다. */
export async function getPartnerLiveSnapshot(eventId: string, signal?: AbortSignal): Promise<PartnerLiveSnapshot> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<PartnerLiveSnapshot>(OPERATIONS.getPartnerEventLiveSnapshot, { params: { eventId }, signal });
}

/** 날짜별 판매표의 기간. 첫날과 마지막 날을 넣는다(YYYY-MM-DD, 한국 시각). 비우면 그쪽 끝이 없다 */
export interface SalesPeriod {
  from?: string;
  to?: string;
}

export async function getPartnerEventDailySales(eventId: string, period: SalesPeriod, signal?: AbortSignal): Promise<PartnerDailySales> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<PartnerDailySales>(OPERATIONS.getPartnerEventDailySales, { params: { eventId }, query: { ...period }, signal });
}

/** openapi PartnerSalesReport.byTier[] */
export interface PartnerSalesReportTier {
  tier: string;
  tierName?: string;
  /** 판매 매수(환불 전) */
  soldSeats: number;
  /** 환불 매수. 순 판매 = soldSeats − refundedSeats */
  refundedSeats: number;
  /** 등급의 판매 금액 합계(원) */
  salesAmount: number;
  soldOutAt?: string;
}

/** openapi PartnerSalesReport.salesCurve[] */
export interface PartnerSalesReportCurveCell {
  section: string;
  minuteFrom: number;
  minuteTo: number;
  soldSeats: number;
  /** 판매 5건 미만 칸을 구역 안에서 합쳤는지 */
  merged: boolean;
}

/** GET /v1/partner/events/{eventId}/report 200(openapi PartnerSalesReport). 판매 시작 다음 영업일부터 오픈 결과, 회차가 끝난 다음 영업일부터 최종 결과다 */
export interface PartnerSalesReport {
  eventId: string;
  /** 환불을 뺀 판매 좌석 */
  soldSeats: number;
  soldOutAt?: string;
  byTier: PartnerSalesReportTier[];
  salesCurve: PartnerSalesReportCurveCell[];
  refunds: { count: number; amount: number };
  /** OPEN 오픈 결과, FINAL 최종 결과 */
  edition?: string;
  closedAt?: string;
  seatCount?: number;
  /** 원한 사람 수. 셀 수 없으면 없다 */
  wantedPeople?: number;
  stages?: PartnerSalesStage[];
  tierPace?: PartnerTierPace[];
  partnerRecommendations?: PartnerRecommendation[];
}

/** openapi FraudCountCell. 1~4건과 빼기로 알아낼 수 있는 칸은 value null·suppressed true, 0건은 0 */
export interface FraudCountCell {
  value: number | null;
  suppressed: boolean;
}

/** openapi PromoterFraudReport.byReasonCategory[].category */
export type FraudReportCategory = 'MACRO_BOT' | 'QUEUE_BYPASS' | 'CAPTCHA_BYPASS' | 'ACCOUNT_LENDING' | 'LIMIT_EVASION' | 'OTHER';

/** GET /v1/partner/events/{eventId}/fraud-report 200(openapi PromoterFraudReport). 온세일 윈도우 전은 404다 */
export interface PromoterFraudReport {
  eventId: string;
  /** 집계 시각(하루 한 번 06:00 KST [가정]) */
  asOf: string;
  closedCaseCount: FraudCountCell;
  cancelActionCount: FraudCountCell;
  restrictActionCount: FraudCountCell;
  cancelledTicketCount: FraudCountCell;
  resoldAtFaceValueCount: FraudCountCell;
  byReasonCategory: { category: FraudReportCategory; count: FraudCountCell }[];
  /** 소명 인정 비율. 분모가 5건 [가정] 미만이면 null */
  appealAcceptedRatio: number | null;
}

/** 공연 결과(SCR-027). 숫자를 확정하기 전이면 404 sales-report-not-ready다 */
export async function getPartnerEventReport(eventId: string, signal?: AbortSignal): Promise<PartnerSalesReport> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<PartnerSalesReport>(OPERATIONS.getPartnerEventReport, { params: { eventId }, signal });
}

/** 겹쳐 볼 지난 회차의 판매 속도. 자기 회차만 읽을 수 있다 */
export async function getPartnerEventSalesPace(eventId: string, signal?: AbortSignal): Promise<PartnerSalesPace> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<PartnerSalesPace>(OPERATIONS.getPartnerEventSalesPace, { params: { eventId }, signal });
}

export type RecommendationAnswer = 'ACCEPTED' | 'DECLINED';

/** PEAKET의 권고에 답하기(파트너 관리자만). 같은 답을 다시 보내도 된다 */
export async function putRecommendationAnswer(eventId: string, recommendationId: string, response: RecommendationAnswer): Promise<PartnerRecommendation> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<PartnerRecommendation>(OPERATIONS.putPartnerRecommendationResponse, { params: { eventId, recommendationId }, body: { response } });
}

/** 부정 예매 조치 집계(SCR-027, 기획사 보고). 온세일 윈도우 전이면 404 fraud-report-not-ready다 */
export async function getPartnerEventFraudReport(eventId: string, signal?: AbortSignal): Promise<PromoterFraudReport> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<PromoterFraudReport>(OPERATIONS.getPartnerEventFraudReport, { params: { eventId }, signal });
}
