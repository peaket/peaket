// 파트너 판매 요약(SCR-027)과 부정 예매 조치 집계의 도메인 값·계산(FR-068·FR-074, POL-040·POL-046 ⑧, ADR-0171).
// 정본: docs/api/openapi.yaml PartnerSalesReport·PromoterFraudReport, docs/features/forensic-replay.md §6.7.7,
// data/models/metrics/partner_sales_gold.sql. 사람 단위 행·계정·주문·표 ID·점수는 만들지 않는다.
import { promoterCsv, type FraudCaseRecord } from '../../investigations/index.js';

export interface PartnerSalesTier {
  tier: string;
  soldSeats: number;
  refundedSeats: number;
  salesAmount: number;
  soldOutAtMs: number | null;
}

export interface PartnerSalesCurveCell {
  section: string;
  minuteFrom: number;
  minuteTo: number;
  soldSeats: number;
  merged: boolean;
}

/** ClickHouse gold.partner_sales_gold 한 줄을 우리 값으로 읽은 것. 시각은 밀리초로 맞춘다 */
export interface PartnerSalesGoldRow {
  eventId: string;
  soldSeats: number;
  soldOutAtMs: number | null;
  byTier: readonly PartnerSalesTier[];
  salesCurve: readonly PartnerSalesCurveCell[];
  refunds: { count: number; amount: number };
  recommendations: readonly string[];
}

export interface PartnerSalesReportTier {
  tier: string;
  soldSeats: number;
  refundedSeats: number;
  salesAmount: number;
  soldOutAt?: string;
}

export interface PartnerSalesReportCurveCell {
  section: string;
  minuteFrom: number;
  minuteTo: number;
  soldSeats: number;
  merged: boolean;
}

/** openapi PartnerSalesReport(계약 칸 그대로) */
export interface PartnerSalesReport {
  eventId: string;
  soldSeats: number;
  soldOutAt?: string;
  byTier: PartnerSalesReportTier[];
  salesCurve: PartnerSalesReportCurveCell[];
  refunds: { count: number; amount: number };
  recommendations: string[];
}

export interface FraudCountCell {
  value: number | null;
  suppressed: boolean;
}

export type FraudReportCategory = 'MACRO_BOT' | 'QUEUE_BYPASS' | 'CAPTCHA_BYPASS' | 'ACCOUNT_LENDING' | 'LIMIT_EVASION' | 'OTHER';

/** openapi PromoterFraudReport(계약 칸 그대로). 사람 단위 칸은 없다 */
export interface PromoterFraudReport {
  eventId: string;
  asOf: string;
  closedCaseCount: FraudCountCell;
  cancelActionCount: FraudCountCell;
  restrictActionCount: FraudCountCell;
  cancelledTicketCount: FraudCountCell;
  resoldAtFaceValueCount: FraudCountCell;
  byReasonCategory: { category: FraudReportCategory; count: FraudCountCell }[];
  appealAcceptedRatio: number | null;
}

/** 판매 5건 [가정] 미만 칸을 합치는 기준(forensic-replay.md §6.7.7) */
export const PARTNER_REPORT_MIN_CELL = 5;
/** 온세일 윈도우: 판매가 시작되고 1시간 [가정] 뒤부터 부정 예매 집계가 준비된다(SCR-027 '부정 예매 집계 전') */
export const ONSALE_WINDOW_MS = 3_600_000;
/** 하루 한 번 06:00 KST [가정]에 집계를 다시 센다(계약 asOf 설명) */
export const FRAUD_REPORT_DAY_BOUNDARY_KST_MS = 6 * 3_600_000;

const DAY_MS = 86_400_000;
const KST_OFFSET_MS = 9 * 3_600_000;

const iso = (ms: number): string => new Date(ms).toISOString();

/** 가장 최근의 06:00 KST(그 시각 전이면 어제)를 밀리초로 */
export function lastFraudReportAsOfMs(nowMs: number): number {
  const shifted = nowMs + KST_OFFSET_MS;
  const dayStart = Math.floor(shifted / DAY_MS) * DAY_MS;
  const boundary = dayStart + FRAUD_REPORT_DAY_BOUNDARY_KST_MS - KST_OFFSET_MS;
  return boundary <= nowMs ? boundary : boundary - DAY_MS;
}

/** gold.partner_sales_gold 한 줄을 계약 모양으로. 값이 없는 시각 칸은 넣지 않는다(계약 칸은 선택) */
export function salesReportOf(row: PartnerSalesGoldRow): PartnerSalesReport {
  return {
    eventId: row.eventId,
    soldSeats: row.soldSeats,
    ...(row.soldOutAtMs !== null ? { soldOutAt: iso(row.soldOutAtMs) } : {}),
    byTier: row.byTier.map((t) => ({
      tier: t.tier,
      soldSeats: t.soldSeats,
      refundedSeats: t.refundedSeats,
      salesAmount: t.salesAmount,
      ...(t.soldOutAtMs !== null ? { soldOutAt: iso(t.soldOutAtMs) } : {}),
    })),
    salesCurve: row.salesCurve.map((c) => ({ section: c.section, minuteFrom: c.minuteFrom, minuteTo: c.minuteTo, soldSeats: c.soldSeats, merged: c.merged })),
    refunds: { count: row.refunds.count, amount: row.refunds.amount },
    recommendations: [...row.recommendations],
  };
}

const CATEGORY_ORDER: readonly FraudReportCategory[] = ['MACRO_BOT', 'QUEUE_BYPASS', 'CAPTCHA_BYPASS', 'ACCOUNT_LENDING', 'LIMIT_EVASION', 'OTHER'];
const BASE_CATEGORIES = CATEGORY_ORDER.filter((c): c is Exclude<FraudReportCategory, 'OTHER'> => c !== 'OTHER');

/** 기획사 CSV의 '5건 미만' 글을 계약의 가림 칸으로 되돌린다. 0은 0이다 */
const cellOfCsv = (text: string): FraudCountCell => (text === '5건 미만' ? { value: null, suppressed: true } : { value: Number(text), suppressed: false });
const zeroCell = (): FraudCountCell => ({ value: 0, suppressed: false });

/**
 * 부정 예매 조치 집계(기획사 보고). 증거 묶음 PROMOTER CSV와 같은 계산을 그대로 쓰기 위해
 * `promoterCsv`가 만든 지표 줄을 읽는다(모듈을 고치지 않고 같은 계산·같은 칸 합치기를 지키는 길).
 * 응답에는 집계 수만 있고 사건·계정·표 ID·사유 원문은 없다.
 */
export function promoterFraudReportOf(o: { eventId: string; asOfMs: number; cases: readonly FraudCaseRecord[] }): PromoterFraudReport {
  const csv = promoterCsv({ eventName: '', cases: o.cases });
  const cells = new Map<string, FraudCountCell>();
  let appealAcceptedRatio: number | null = null;
  // 첫 줄은 머리(metric,value), 둘째 줄은 회차 이름이다
  for (const line of csv.split('\n').slice(2)) {
    if (line === '') continue;
    const comma = line.indexOf(',');
    if (comma < 0) continue;
    const metric = line.slice(0, comma);
    const value = line.slice(comma + 1).trim();
    if (metric === 'appeal_accepted_ratio') appealAcceptedRatio = value === '' ? null : Number(value);
    else cells.set(metric, cellOfCsv(value));
  }

  const byReasonCategory: { category: FraudReportCategory; count: FraudCountCell }[] = [];
  for (const category of CATEGORY_ORDER) {
    const count = cells.get(`reason_${category}`);
    if (count) byReasonCategory.push({ category, count });
  }
  // 0건 범주는 가리지 않고 0으로 보인다(1~4건만 '그 밖'으로 합친다). 응답 칸을 늘 여섯으로 둔다
  const rawCounts = new Map<string, number>();
  for (const c of o.cases) rawCounts.set(c.reasonCategory, (rawCounts.get(c.reasonCategory) ?? 0) + 1);
  for (const category of BASE_CATEGORIES) {
    if (byReasonCategory.some((r) => r.category === category)) continue;
    if ((rawCounts.get(category) ?? 0) === 0) byReasonCategory.push({ category, count: zeroCell() });
  }
  if (!byReasonCategory.some((r) => r.category === 'OTHER')) byReasonCategory.push({ category: 'OTHER', count: zeroCell() });
  byReasonCategory.sort((a, b) => CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category));

  return {
    eventId: o.eventId,
    asOf: iso(o.asOfMs),
    closedCaseCount: cells.get('closed_case_count') ?? zeroCell(),
    cancelActionCount: cells.get('cancel_action_count') ?? zeroCell(),
    restrictActionCount: cells.get('restrict_action_count') ?? zeroCell(),
    cancelledTicketCount: cells.get('cancelled_ticket_count') ?? zeroCell(),
    resoldAtFaceValueCount: cells.get('resold_at_face_value_count') ?? zeroCell(),
    byReasonCategory,
    appealAcceptedRatio,
  };
}
