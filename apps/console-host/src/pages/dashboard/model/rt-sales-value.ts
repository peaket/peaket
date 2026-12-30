// 관제 실시간 표 위젯 값(openapi OpsWidgetRtSalesSummary, 키 rt-sales.summary)을 판매 중 탭 '구역별 잔여석' 칸의 화면 글자로 바꾼다
// (F-04-1 KPI 패널, docs/streaming.md §4.1·§4.5, control-tower §2 '판매 진행 중'). 실시간 잠정값이다.
// 색 칸(h1·h2·h3)은 보드의 범례(50% 이상·10% 이상 50% 미만·10% 미만)와 같은 기준으로 '남은 비율 = 잔여 ÷ (판매 + 잔여)'를 나눈다.
import { ageText } from './entry-live';

/** NFR-009 판정 기준(신선도 5초 미만) */
export const FRESH_LIMIT_SECONDS = 5;
/** 서버가 신선도를 모를 때 보내는 값(openapi OpsWidgetRtSalesSummary.freshnessSeconds '모르면 3600'). 지난 시간이 아니다 */
const UNKNOWN_SECONDS = 3_600;

interface SeatCounts {
  name?: string;
  sold: number;
  remaining: number | null;
}

export interface RtSalesValue {
  widgetKey: string;
  source: string;
  at: string;
  eventId: string | null;
  sold?: number;
  remaining?: number | null;
  salesAmount?: number;
  ordersConfirmed?: number;
  ticketsIssued?: number;
  waiting?: number;
  queueEntries?: number;
  sections?: ({ sectionId: string } & SeatCounts)[];
  tiers?: ({ tierId: string } & SeatCounts)[];
  /** 판매 시작부터 센 퍼널 단계 */
  funnel?: { admitted: number; approved: number };
  freshnessSeconds?: number;
  degraded?: boolean;
  tradeGap?: boolean;
  error?: 'source-unavailable';
}

export type HeatClass = 'h1' | 'h2' | 'h3' | null;

/** 구역 하나나 등급 하나의 판매와 잔여 */
export interface SeatRow {
  id: string;
  name: string;
  sold: string;
  remaining: string;
  leftRatio: string;
  heat: HeatClass;
}

export interface RtSalesView {
  tiles: { label: string; value: string }[];
  /** 전체 잔여석(모르면 '—') */
  remaining: string;
  sections: SeatRow[];
  tiers: SeatRow[];
  freshness: { text: string; late: boolean };
  degraded: boolean;
  tradeGap: boolean;
  /** 잔여석을 모름(회차 기준 자료 없음) */
  remainingUnknown: boolean;
}

const DASH = '—';
const int = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v);
const count = (v: number) => Math.round(v).toLocaleString('ko-KR');

/** 남은 비율로 범례 칸을 고른다. 판매·잔여가 모두 0이거나 잔여를 모르면 null */
export function heatOf(sold: number, remaining: number | null): HeatClass {
  if (remaining === null) return null;
  const total = sold + remaining;
  if (total <= 0) return null;
  const left = remaining / total;
  if (left >= 0.5) return 'h1';
  if (left >= 0.1) return 'h2';
  return 'h3';
}

function freshnessView(secs: number | null): RtSalesView['freshness'] {
  if (secs === null || secs >= UNKNOWN_SECONDS) return { text: '갱신 시각 모름', late: true };
  return { text: secs < 10 ? `${secs.toFixed(1)}초 전` : ageText(secs * 1_000), late: secs >= FRESH_LIMIT_SECONDS };
}

function seatRowOf(id: string, { name, sold, remaining }: SeatCounts): SeatRow {
  const left = int(remaining) ? remaining : null;
  return {
    id,
    // 회차 기준 자료가 없으면 이름을 모른다. 코드라도 보여 자리를 가리킨다
    name: name ?? id,
    sold: `${count(sold)}석`,
    remaining: left === null ? DASH : `${count(left)}석`,
    leftRatio: left !== null && sold + left > 0 ? `${Math.round((left / (sold + left)) * 100)}%` : DASH,
    heat: heatOf(sold, left),
  };
}

export function rtSalesViewOf(v: RtSalesValue): RtSalesView {
  const sold = int(v.sold) ? v.sold : null;
  const remaining = int(v.remaining) ? v.remaining : null;
  // 입장 → 구매 전환율(지표 사전 3번) = 승인된 주문 ÷ 입장 인원. 입장이 없으면 셀 수 없다
  const conversion = v.funnel && v.funnel.admitted > 0 ? `${((v.funnel.approved / v.funnel.admitted) * 100).toFixed(1)}%` : DASH;
  const remainingText = remaining === null ? DASH : `${count(remaining)}석`;
  return {
    tiles: [
      { label: '판매', value: sold === null ? DASH : `${count(sold)}석` },
      { label: '잔여', value: remainingText },
      { label: '판매 금액', value: int(v.salesAmount) ? `${count(v.salesAmount)}원` : DASH },
      { label: '입장 → 구매 전환율', value: conversion },
      { label: '지금 대기', value: int(v.waiting) ? `${count(v.waiting)}명` : DASH },
    ],
    remaining: remainingText,
    sections: (v.sections ?? []).map((s) => seatRowOf(s.sectionId, s)),
    tiers: (v.tiers ?? []).map((t) => seatRowOf(t.tierId, t)),
    freshness: freshnessView(int(v.freshnessSeconds) ? v.freshnessSeconds : null),
    degraded: v.degraded === true,
    tradeGap: v.tradeGap === true,
    remainingUnknown: remaining === null,
  };
}
