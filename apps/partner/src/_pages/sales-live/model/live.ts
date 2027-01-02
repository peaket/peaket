// SCR-026 실시간 판매 현황의 화면 값(d5 §6.9, docs/frontend.md §4.4.3).
// GET /v1/partner/events/{eventId}/live-snapshot(openapi LiveSnapshot)을 타일·그래프·구역 값으로 바꾼다.
// 계약에 없는 값은 지어내지 않는다: 매출(원)은 LiveSnapshot에 없어 늘 null이고, 구역별 '열 묶음'·판매 대상 좌석 수처럼
// 응답에 없는 칸도 만들지 않는다. 오픈 전·판매 중·종료는 회차의 saleStatus(계약 PartnerEventDetail)로 가른다.
import type { PartnerHomeSaleStatus, PartnerLiveSnapshot, PartnerProductionOverview } from '@/shared/api/partner-live';
import { kstStamp, kstTime, kstTimeBeside } from '@/shared/lib/kst';
import { saleReviewOf } from '@/shared/lib/sale-review';
import { saleNotStartedOf, type SaleNotStarted } from '@/shared/lib/sale-start';

/** 목업 ID(evt-…)와 ?state= 미리보기는 preview, 소문자 UUID 공연은 live다(event-overview와 같은 규칙). */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export type SalesLiveMode = 'live' | 'preview';

export function salesLiveModeOf(id: string, sp: { state?: string } | undefined): SalesLiveMode {
  return UUID.test(id) && sp?.state === undefined ? 'live' : 'preview';
}

/* ---------- 회차·판매 상태 ---------- */

/** 오픈 전 · 판매 중 · 판매 종료 · 확인 불가(판매 승인 전이거나 판매 중지) */
export type SalePhase = 'before' | 'onSale' | 'ended' | 'unknown';

export function phaseOfSaleStatus(status: PartnerHomeSaleStatus | undefined): SalePhase {
  switch (status) {
    case 'UPCOMING':
      return 'before';
    case 'ON_SALE':
    case 'ALL_HELD':
    case 'SOLD_OUT':
      return 'onSale';
    case 'ENDED':
      return 'ended';
    default:
      return 'unknown';
  }
}

export interface SaleRound {
  eventId: string;
  startsAt: string | null;
  /** '10/25(일) 18:00 KST' */
  startsAtText: string;
  /** '10/14(수) 20:00 KST' */
  openAtText: string;
  phase: SalePhase;
  /** 판매를 시작하지 않았으면 그 까닭과 오픈 시각. 이때는 집계를 묻지 않는다 */
  notStarted: SaleNotStarted | null;
}

/** 공연 상세의 회차를 화면 회차 칩·그래프 머리로 바꾼다. API에 없는 값은 빈 글자('—')로 남는다 */
export function roundsOf(detail: Pick<PartnerProductionOverview, 'events' | 'saleReview' | 'hasApprovalHistory'>, nowMs: number): SaleRound[] {
  return detail.events.map((e) => ({
    eventId: e.eventId,
    startsAt: e.startsAt ?? null,
    startsAtText: kstStamp(e.startsAt),
    openAtText: kstStamp(e.openAt),
    phase: phaseOfSaleStatus(e.saleStatus),
    notStarted: saleNotStartedOf(e, detail, nowMs),
  }));
}

/** 승인 이력으로 재승인 대기·변경 반려를 가른다(event-overview와 같은 규칙, d5 §6.3). */
export const reviewOfDetail = saleReviewOf;

/* ---------- 숫자 타일·그래프 값 ---------- */

export interface Tile {
  label: string;
  /** 'HH:MM KST'로 끝나면 휴대폰에서 ' KST'를 작게 그린다(보드 SCR-026-m) */
  value: string;
  meta: string;
}

/** 분당 판매 한 점. at은 'HH:MM'(KST) */
export interface MinutePoint {
  at: string;
  sold: number;
}

export type HeatLevel = 'h1' | 'h2' | 'h3';

/** 구역별 남은 좌석. 응답에 등급·열 묶음은 없다 */
export interface SectionRemaining {
  id: string;
  name: string;
  remaining: number;
  /** 판매 대상 좌석. 응답에 없으면 null이고 색을 칠하지 않는다 */
  total: number | null;
  level: HeatLevel | null;
}

/** 남은 비율의 색 단계: 50% 이상 h1, 10% 이상 h2, 그 아래(매진 포함) h3(d5 §6.9) */
function heatLevelOf(remaining: number, total: number | null): HeatLevel | null {
  if (total === null || total <= 0) return null;
  const left = remaining / total;
  if (left >= 0.5) return 'h1';
  return left >= 0.1 ? 'h2' : 'h3';
}

export interface LiveValues {
  phase: SalePhase;
  /** 집계 시각(ISO). 첫 집계 전이면 null */
  asOf: string | null;
  /** '20:22 KST'. 첫 집계 전이면 '—' */
  asOfText: string;
  nextUpdateAt: string | null;
  sold: number | null;
  remaining: number | null;
  /** 판매 대상 좌석(판매 + 잔여). 응답의 두 값으로만 센다 */
  saleTarget: number | null;
  percent: number | null;
  percentText: string;
  projectedSoldOutText: string;
  projectedReason: string;
  waiting: number | null;
  queueEntries: number | null;
  minutes: MinutePoint[];
  average: number | null;
  peak: MinutePoint | null;
  last: MinutePoint | null;
  chartSummary: string;
  sections: SectionRemaining[];
  sectionsTotal: number | null;
  /**
   * 매출(원). LiveSnapshot 계약에 금액 칸이 없어 늘 null이다(공연 결과·정산이 정본).
   * 화면은 이 값으로 타일을 만들지 않는다 — 없는 숫자를 지어내지 않는다.
   */
  revenue: null;
  tiles: readonly Tile[];
  tilesXl: readonly Tile[];
}

export function fmt(n: number): string {
  return n.toLocaleString('ko-KR');
}

/** 'HH:MM KST' → 'HH:MM'. 값이 없으면 '—' */
function hhmm(value: string): string {
  const t = kstTime(value);
  return t.endsWith(' KST') ? t.slice(0, -4) : t;
}

function numberOrNull(value: number | undefined | null): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function minutesOf(snapshot: PartnerLiveSnapshot | null): MinutePoint[] {
  const rows = Array.isArray(snapshot?.soldPerMinute) ? snapshot.soldPerMinute : [];
  const points: { at: string; sold: number; ms: number }[] = [];
  for (const r of rows) {
    if (typeof r.minute !== 'string' || typeof r.sold !== 'number' || !Number.isFinite(r.sold)) continue;
    const ms = Date.parse(r.minute);
    if (!Number.isFinite(ms)) continue;
    points.push({ at: hhmm(r.minute), sold: r.sold, ms });
  }
  points.sort((a, b) => a.ms - b.ms);
  // 계약은 180개까지만 싣는다. 방어적으로 한 번 더 자른다
  return points.slice(-180).map(({ at, sold }) => ({ at, sold }));
}

function statsOf(points: readonly MinutePoint[]): { average: number | null; peak: MinutePoint | null; last: MinutePoint | null } {
  if (points.length === 0) return { average: null, peak: null, last: null };
  let peak = points[0]!;
  let sum = 0;
  for (const p of points) {
    sum += p.sold;
    if (p.sold > peak.sold) peak = p;
  }
  return { average: sum / points.length, peak, last: points[points.length - 1]! };
}

function chartSummaryOf(points: readonly MinutePoint[], average: number | null, peak: MinutePoint | null, last: MinutePoint | null): string {
  if (points.length === 0 || peak === null || last === null) return '아직 분당 판매 기록이 없습니다.';
  const avg = average === null ? '—' : `${Math.round(average)}석`;
  return `분당 판매 추이 그래프. ${peak.at}에 분당 ${fmt(peak.sold)}석으로 가장 많았고, ${last.at}에는 분당 ${fmt(last.sold)}석입니다. 평균은 분당 ${avg}입니다.`;
}

function projectedOf(snapshot: PartnerLiveSnapshot | null, phase: SalePhase, hasMinutes: boolean, startsAt: string | null): { text: string; reason: string } {
  const projected = snapshot?.projectedSoldOutAt ?? null;
  if (snapshot !== null && projected !== null && Number.isFinite(Date.parse(projected))) {
    if (startsAt !== null && Date.parse(projected) > Date.parse(startsAt)) return { text: '—', reason: '지금 속도로는 공연 전에 매진되지 않습니다' };
    return { text: kstTimeBeside(projected, snapshot.asOf), reason: '최근 5분 판매 속도로 계산 [가정]' };
  }
  if (snapshot === null) return { text: '—', reason: phase === 'before' ? '오픈 전입니다' : '첫 집계를 기다리는 중' };
  if (phase === 'before') return { text: '—', reason: '오픈 전입니다' };
  if (phase === 'ended') return { text: '—', reason: '판매가 끝났습니다' };
  if (snapshot.remaining === 0) return { text: '—', reason: '매진되었습니다' };
  // 첫 판매가 있던 분이 끝나지 않았거나 서버가 지난 기록을 읽지 못했다. 판매가 없다고 하지 않는다
  if (!hasMinutes && snapshot.sold > 0) return { text: '—', reason: '판매 속도를 세는 중입니다' };
  return { text: '—', reason: '최근 5분 판매가 없습니다' };
}

function sectionsOf(snapshot: PartnerLiveSnapshot | null): SectionRemaining[] {
  const rows = Array.isArray(snapshot?.sections) ? snapshot.sections : [];
  const out: SectionRemaining[] = [];
  for (const s of rows) {
    if (typeof s.sectionId !== 'string' || s.sectionId.length === 0) continue;
    if (typeof s.remaining !== 'number' || !Number.isFinite(s.remaining)) continue;
    const total = numberOrNull(s.total);
    out.push({ id: s.sectionId, name: s.name || s.sectionId, remaining: s.remaining, total, level: heatLevelOf(s.remaining, total) });
  }
  return out;
}

/** 잔여석에서 유보석을 뺐는지. 유보석 수를 아직 모르면 섞여 있을 수 있다 */
function reservedText(reserved: number | null): string {
  if (reserved === null) return '유보석이 섞여 있을 수 있음';
  return reserved === 0 ? '유보석 없음' : `유보석 ${fmt(reserved)}석 제외`;
}

/**
 * 응답 → 화면 값. snapshot이 null이면 첫 집계 전이고, 값 자리에 '—'와 이유를 둔다.
 * phase는 회차의 saleStatus에서 온다(오픈 전·판매 중·종료).
 */
export function liveValuesOf(snapshot: PartnerLiveSnapshot | null, phase: SalePhase, round: SaleRound | null): LiveValues {
  const sold = snapshot === null ? null : numberOrNull(snapshot.sold);
  const remaining = snapshot === null ? null : numberOrNull(snapshot.remaining);
  const saleTarget = sold !== null && remaining !== null ? sold + remaining : null;
  const percent = sold !== null && saleTarget !== null && saleTarget > 0 ? (sold / saleTarget) * 100 : null;
  const percentText = percent === null ? '—' : `${Math.round(percent * 10) / 10}%`;
  const asOfText = snapshot === null ? '—' : kstTime(snapshot.asOf);
  const waiting = numberOrNull(snapshot?.waiting);
  const queueEntries = numberOrNull(snapshot?.queueEntries);
  const minutes = minutesOf(snapshot);
  const projected = projectedOf(snapshot, phase, minutes.length > 0, round?.startsAt ?? null);
  const { average, peak, last } = statsOf(minutes);
  const sections = sectionsOf(snapshot);
  const sectionsTotal = sections.length === 0 ? null : sections.reduce((sum, s) => sum + s.remaining, 0);
  const before = phase === 'before';
  const noSnapshot = snapshot === null;

  const soldMeta =
    saleTarget !== null
      ? `판매 대상 ${fmt(saleTarget)}석 중 ${percentText}`
      : before
        ? '오픈 전입니다'
        : noSnapshot
          ? '첫 집계를 기다리는 중'
          : '판매 대상 좌석 수가 응답에 없습니다';
  const remainingMeta = noSnapshot
    ? before
      ? '오픈 전입니다'
      : '첫 집계를 기다리는 중'
    : before
      ? '오픈 전입니다'
      : `다른 분이 홀드·결제 중인 좌석 포함 · ${reservedText(numberOrNull(snapshot?.reserved))}`;
  const waitingValue = waiting === null ? '—' : `${fmt(waiting)}명`;
  const waitingMeta = waiting === null ? (before ? '오픈 전입니다' : '대기열 집계가 없습니다') : `${asOfText} 집계`;
  const queueValue = queueEntries === null ? '—' : `${fmt(queueEntries)}명`;
  const queueMeta = queueEntries === null ? (before ? `오픈 ${round?.openAtText ?? '—'}부터` : '대기열 집계가 없습니다') : '오픈부터 누적';

  const tiles: Tile[] = [
    { label: '판매', value: sold === null ? '—' : `${fmt(sold)}석`, meta: soldMeta },
    { label: '잔여', value: remaining === null ? '—' : `${fmt(remaining)}석`, meta: remainingMeta },
    { label: '예상 매진', value: projected.text, meta: projected.reason },
    { label: '지금 대기', value: waitingValue, meta: waitingMeta },
  ];
  const tilesXl: Tile[] = [
    { label: '판매', value: sold === null ? '—' : `${fmt(sold)}석`, meta: saleTarget === null ? soldMeta : `판매 대상 ${fmt(saleTarget)}석` },
    { label: '판매율', value: percentText, meta: '판매 ÷ 판매 대상 좌석' },
    { label: '잔여', value: remaining === null ? '—' : `${fmt(remaining)}석`, meta: remainingMeta },
    { label: '예상 매진', value: projected.text, meta: projected.reason },
    { label: '대기열 진입(누적)', value: queueValue, meta: queueMeta },
    { label: '지금 대기', value: waitingValue, meta: waitingMeta },
  ];

  return {
    phase,
    asOf: snapshot?.asOf ?? null,
    asOfText,
    nextUpdateAt: snapshot?.nextUpdateAt ?? null,
    sold,
    remaining,
    saleTarget,
    percent,
    percentText,
    projectedSoldOutText: projected.text,
    projectedReason: projected.reason,
    waiting,
    queueEntries,
    minutes,
    average,
    peak,
    last,
    chartSummary: chartSummaryOf(minutes, average, peak, last),
    sections,
    sectionsTotal,
    revenue: null,
    tiles,
    tilesXl,
  };
}

/** '마지막 갱신 n초 전' 꼴. 1분이 넘으면 분으로 적는다 */
export function ageTextOf(ageSeconds: number | null): string {
  if (ageSeconds === null) return '—';
  if (ageSeconds < 60) return `${ageSeconds}초 전`;
  return `${Math.floor(ageSeconds / 60)}분 전`;
}
