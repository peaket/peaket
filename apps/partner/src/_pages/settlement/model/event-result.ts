// SCR-027 [공연 결과]의 수요·떠난 단계·판매 속도(FR-068, d5 §6.10, analytics §8.4, ADR-0667·0705). 서버가 센 수만 쓴다.
import type { PartnerSalesReport, PartnerSalesStage, PartnerTierPace } from '../../../shared/api/partner-live.ts';

const STAGE_LABELS: Record<string, string> = { WANTED: '원한 사람', ADMITTED: '입장', FIRST_HOLD: '좌석 잡기', PAYMENT_ACCEPTED: '결제', ISSUED: '구매' };

const count = (n: number): string => n.toLocaleString('ko-KR');
const oneDecimal = (n: number): string => n.toLocaleString('ko-KR', { maximumFractionDigits: 1 });

export const isFinalEdition = (report: Pick<PartnerSalesReport, 'edition'>): boolean => report.edition === 'FINAL';

/** 원한 사람과 좌석. 셀 수 없었으면 null이다 */
export function demandOf({ wantedPeople, seatCount }: Pick<PartnerSalesReport, 'wantedPeople' | 'seatCount'>): { people: string; seats: string; perSeat: string } | null {
  if (wantedPeople === undefined || !seatCount) return null;
  return { people: `${count(wantedPeople)}명`, seats: `${count(seatCount)}석`, perSeat: `${oneDecimal(wantedPeople / seatCount)}명` };
}

export interface StageRow {
  label: string;
  count: string;
  /** 바로 앞 단계에서 이어 온 비율. 앞이나 지금을 셀 수 없으면 '—'다 */
  kept: string;
  left: string;
}

export function stageRowsOf(stages: readonly PartnerSalesStage[]): StageRow[] {
  return stages.map((s, i) => {
    const before = stages[i - 1]?.count;
    const row = { label: STAGE_LABELS[s.stage] ?? '그 밖', count: s.count === undefined ? '셀 수 없습니다' : count(s.count) };
    if (s.count === undefined || !before) return { ...row, kept: '—', left: '—' };
    // 한 사람이 두 번 들어오면 앞 단계보다 많을 수 있다
    return { ...row, kept: `${Math.round((s.count / before) * 100)}%`, left: count(Math.max(before - s.count, 0)) };
  });
}

/** 오픈 뒤 분을 읽기 쉬운 말로 */
export function elapsedText(minutes: number): string {
  if (minutes < 60) return `${minutes}분`;
  const [days, hours, rest] = [Math.floor(minutes / 1440), Math.floor((minutes % 1440) / 60), minutes % 60];
  return [days > 0 ? `${days}일` : '', hours > 0 ? `${hours}시간` : '', rest > 0 ? `${rest}분` : ''].filter(Boolean).join(' ');
}

/** 등급과 처음 매진된 때. 유보석 기록이 없는 회차는 매진되지 않았다고 말할 수 없다(ADR-0720) */
export function tierSoldOutText({ tier, tierName = tier, soldOutMinute, isSoldOutUnknown }: PartnerTierPace): string {
  if (soldOutMinute !== undefined) return `${tierName} 오픈 ${elapsedText(soldOutMinute)} 뒤 매진`;
  return `${tierName} ${isSoldOutUnknown === false ? '매진되지 않음' : '셀 수 없음'}`;
}

/** 회차가 모두 매진된 때(KST 글). 셀 수 없는 등급이 있으면 매진되지 않았다고 말하지 않는다 */
export function soldOutText(soldOutAt: string | null, tierPace: readonly PartnerTierPace[]): string {
  if (soldOutAt) return `${soldOutAt}에 매진되었습니다.`;
  const isUnknown = tierPace.some((t) => t.soldOutMinute === undefined && t.isSoldOutUnknown !== false);
  return isUnknown ? '모두 매진되었는지 셀 수 없습니다.' : '매진되지 않았습니다.';
}

type LineTone = 'primary' | 'success' | 'warning' | 'danger' | 'baseline';
/** 등급의 선 색. 다섯을 넘으면 처음부터 다시 쓴다. 그때는 표로 본다 */
const TIER_TONES: readonly LineTone[] = ['primary', 'success', 'warning', 'danger', 'baseline'];

export interface PaceChart {
  labels: string[];
  series: { id: string; label: string; tone: LineTone; data: number[] }[];
}

const soldUntil = (tier: PartnerTierPace, minute: number): number => tier.points.filter((p) => p.minuteTo <= minute).at(-1)?.soldSeats ?? 0;
const percentOf = (sold: number, seats: number): number => Math.round((sold / seats) * 1000) / 10;
const minutesOf = (tiers: readonly PartnerTierPace[]): number[] => [...new Set([0, ...tiers.flatMap((t) => t.points.map((p) => p.minuteTo))])].sort((a, b) => a - b);

/** 등급마다의 누적 판매율(%). 새로 판 것이 없는 칸은 앞의 값을 잇는다 */
export function tierPaceChartOf(tiers: readonly PartnerTierPace[]): PaceChart {
  const minutes = minutesOf(tiers);
  const drawn = tiers.flatMap((t) => (t.seatCount ? [{ tier: t, seats: t.seatCount }] : []));
  return {
    labels: minutes.map(elapsedText),
    series: drawn.map(({ tier, seats }, i) => ({
      id: tier.tier,
      label: tier.tierName ?? tier.tier,
      tone: TIER_TONES[i % TIER_TONES.length] ?? 'primary',
      data: minutes.map((m) => percentOf(soldUntil(tier, m), seats)),
    })),
  };
}

/** 두 회차의 전체 누적 판매율(%). 등급 구성이 달라 등급끼리는 겹치지 않는다 */
export function comparedPaceChartOf(current: readonly PartnerTierPace[], past: readonly PartnerTierPace[]): PaceChart {
  const minutes = minutesOf([...current, ...past]);
  const lineOf = (tiers: readonly PartnerTierPace[]) => {
    const seats = tiers.reduce((n, t) => n + (t.seatCount ?? 0), 0);
    return minutes.map((m) => (seats === 0 ? 0 : percentOf(tiers.reduce((n, t) => n + soldUntil(t, m), 0), seats)));
  };
  return {
    labels: minutes.map(elapsedText),
    series: [
      { id: 'current', label: '이 회차', tone: 'primary', data: lineOf(current) },
      { id: 'past', label: '지난 회차', tone: 'baseline', data: lineOf(past) },
    ],
  };
}
