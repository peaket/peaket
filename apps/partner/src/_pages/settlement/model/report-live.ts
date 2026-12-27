// SCR-027 '판매 요약'·'부정 예매 조치' 실제 API 판의 화면 모델(FR-068·FR-074, d5 §6.10).
// 계약 GET /v1/partner/events/{eventId}/report·/fraud-report의 값을 화면 말로 바꾼다. 사람 단위 값은 원천에 없다.
// 404는 판매 요약이면 R3 전(sales-report-not-ready), 부정 예매면 온세일 윈도우 전(fraud-report-not-ready)이고, 403은 다른 파트너 회차다.
import { isProblem, problemType } from '../../../shared/api/problem.ts';
import type { PartnerSalesReport } from '../../../shared/api/partner-live.ts';

export type ReportErrorKind = 'not-ready' | 'forbidden' | 'not-found' | 'error';

/** 판매 요약 404는 sales-report-not-ready만 '확정 전'이고, 다른 404는 회차 없음이다(ADR-0617) */
export function summaryReportErrorKind(error: unknown): ReportErrorKind {
  if (!isProblem(error)) return 'error';
  if (error.status === 403) return 'forbidden';
  if (error.status === 404) return problemType(error) === 'sales-report-not-ready' ? 'not-ready' : 'not-found';
  return 'error';
}

/** 부정 예매 404는 계약이 정한 fraud-report-not-ready만 '집계 전'이고, 다른 404는 회차 없음이다 */
export function fraudReportErrorKind(error: unknown): ReportErrorKind {
  if (!isProblem(error)) return 'error';
  if (error.status === 403) return 'forbidden';
  if (error.status === 404) return problemType(error) === 'fraud-report-not-ready' ? 'not-ready' : 'not-found';
  return 'error';
}

const WEEKDAY = ['일', '월', '화', '수', '목', '금', '토'] as const;
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** ISO 시각 → KST 'M/D(요일) HH:MM KST'. 읽을 수 없으면 null */
export function kstDateTimeText(iso: string | undefined): string | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  const d = new Date(t + KST_OFFSET_MS);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}(${WEEKDAY[d.getUTCDay()]}) ${hh}:${mm} KST`;
}

export function reportCountText(n: number): string {
  return `${(Number.isFinite(n) ? Math.trunc(n) : 0).toLocaleString('ko-KR')}매`;
}

export function reportWonText(n: number): string {
  return `₩${(Number.isFinite(n) ? Math.trunc(n) : 0).toLocaleString('ko-KR')}`;
}

export interface SummaryStat {
  label: string;
  value: string;
  meta: string;
}

export interface SummaryTierRow {
  tier: string;
  sold: string;
  refunded: string;
  net: string;
  amount: string;
}

export interface SummaryCurveRow {
  key: string;
  section: string;
  time: string;
  sold: string;
  merged: boolean;
}

export interface SummaryView {
  stats: SummaryStat[];
  tiers: SummaryTierRow[];
  curve: SummaryCurveRow[];
  recommendations: string[];
  totalAmount: number;
}

/** 판매 요약 계약 값을 화면 숫자·글자로. 없는 목록·금액은 0으로 읽는다 */
export function summaryView(report: PartnerSalesReport): SummaryView {
  const tiers = report.byTier ?? [];
  const curve = report.salesCurve ?? [];
  const refunds = report.refunds ?? { count: 0, amount: 0 };
  const soldSeats = report.soldSeats ?? 0;
  const totalAmount = tiers.reduce((sum, t) => sum + (Number.isFinite(t.salesAmount) ? t.salesAmount : 0), 0);
  const soldOutAt = kstDateTimeText(report.soldOutAt);
  const soldOutParts = soldOutAt ? soldOutAt.split(' ') : null;
  const soldOutDay = soldOutParts?.[0] ?? null;
  const soldOutClock = soldOutParts ? `${soldOutParts[1]} ${soldOutParts[2]}` : null;
  const net = soldSeats - refunds.count;
  return {
    stats: [
      { label: '순 판매', value: reportCountText(net), meta: `판매 ${reportCountText(soldSeats)} − 환불 ${reportCountText(refunds.count)}` },
      { label: '판매 금액', value: reportWonText(totalAmount), meta: '등급별 매출의 합' },
      { label: '환불', value: reportCountText(refunds.count), meta: `환불 금액 ${reportWonText(refunds.amount)}` },
      { label: '매진', value: soldOutClock ?? '매진 전', meta: soldOutDay ? `${soldOutDay} · 확정 집계` : '확정 집계' },
    ],
    tiers: tiers.map((t) => {
      const sold = Number.isFinite(t.soldSeats) ? t.soldSeats : 0;
      const refunded = Number.isFinite(t.refundedSeats) ? t.refundedSeats : 0;
      return {
        tier: t.tier,
        sold: sold.toLocaleString('ko-KR'),
        refunded: refunded.toLocaleString('ko-KR'),
        net: (sold - refunded).toLocaleString('ko-KR'),
        amount: reportWonText(t.salesAmount),
      };
    }),
    curve: curve.map((c, i) => ({
      key: `${c.section}-${c.minuteFrom}-${i}`,
      section: c.section || '전체',
      time: `${c.minuteFrom}~${c.minuteTo}분`,
      sold: reportCountText(c.soldSeats),
      merged: c.merged,
    })),
    recommendations: report.recommendations ?? [],
    totalAmount,
  };
}
