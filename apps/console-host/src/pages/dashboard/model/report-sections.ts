// 공연 리포트의 절(docs/features/analytics.md §8.2, F-04-25)을 화면의 말로 옮긴다. 서버가 센 수만 쓰고 모르는 이름은 '그 밖'으로 보인다.
import type { EventReport, EventReportMinute, EventReportStageLine, EventReportTierCurve } from '@peaket/api-client/model';

const LINE_LABELS: Record<string, string> = {
  ENTERED: '대기열에 들어온 사람',
  ADMITTED: '입장',
  FIRST_HOLD: '첫 좌석 잡기',
  PAYMENT_ACCEPTED: '결제 접수',
  APPROVED: '결제 승인',
  ISSUED: '발권',
  CHALLENGE_FAILED: '추가 검증을 통과하지 못함',
  TURN_MISSED: '차례가 왔는데 들어오지 않음',
  SEAT_CONFLICT: '다른 사람이 먼저 잡은 좌석',
  LIMIT_REJECTED: '1인 한도를 넘음',
  PAYMENT_FAILED: '결제 실패',
  BOT_ORDER: '봇으로 판정된 주문',
};
/** 셀 수 없는 까닭. 원천이 끊긴 자리를 알아야 고칠 수 있다 */
const MISSING_REASONS: Record<string, string> = {
  ENTERED: '대기 기록이 없습니다',
  ADMITTED: '대기 기록이 없습니다',
  TURN_MISSED: '대기 기록이 없습니다',
  FIRST_HOLD: '좌석 잡기 기록이 없습니다',
  SEAT_CONFLICT: '좌석 잡기 기록이 없습니다',
  LIMIT_REJECTED: '좌석 잡기 기록이 없습니다',
  CHALLENGE_FAILED: '봇 판정 기록이 없습니다',
  BOT_ORDER: '봇 판정과 구매가 이어지지 않았습니다',
  PAYMENT_FAILED: '결제 기록이 없습니다',
};
const NAMES: Record<string, string> = {
  CARD_DECLINED: '카드사 거절', USER_ABORTED: '결제창을 닫음', VALIDATION: '금액 확인 실패', EXPIRED: '승인 시간 지남', PG_ERROR: '결제사 오류', THROTTLED: '결제사 한도 초과', DEPOSIT_CANCELED: '입금 취소',
  FIRST: '원한 등급, 붙은 자리', FIRST_SPLIT: '원한 등급, 떨어진 자리', SECOND: '다음 등급, 붙은 자리', SECOND_SPLIT: '다음 등급, 떨어진 자리', MANUAL_REQUIRED: '직접 고르기로 넘어감',
  SELF: '본인 취소', EVENT_CANCELLATION: '회차 취소', EXCEPTION: '예외 환불', COMPENSATED: '발권하지 못해 돌려줌', BOX_OFFICE: '매표소 취소',
  TOSS: '토스페이먼츠', PORTONE: '포트원',
};
const EVENT_LABELS: Record<string, string> = { CREATED: '요청', APPROVED: '승인', REJECTED: '반려', ACKED: '적용 확인', SUCCEEDED: '성공', FAILED: '실패', EXTENDED: '연장', REVERT_REQUESTED: '되돌리기 요청', REVERTED: '되돌림', AUTO_EXPIRED: '시간이 다 되어 풀림', RELEASE_HELD: '정상이 아니라 멈춘 채 둠' };

export const nameLabel = (name: string): string => NAMES[name] ?? '그 밖';
export const commandStageLabel = (stage: string | undefined): string => EVENT_LABELS[stage ?? ''] ?? '상태 바뀜';

export const countText = (n: number): string => n.toLocaleString('ko-KR');
export const wonText = (n: number): string => `${n.toLocaleString('ko-KR')}원`;
export const percentText = (ratio: number): string => `${(ratio * 100).toLocaleString('ko-KR', { maximumFractionDigits: 1 })}%`;

/** 목표 성공률. 99.95%처럼 소수 셋째 자리까지 뜻이 있다 */
export const targetText = (ratio: number): string => `${(ratio * 100).toLocaleString('ko-KR', { maximumFractionDigits: 3 })}%`;

export interface StageRow {
  label: string;
  count: number | null;
  /** 앞 단계에 대한 비율(0~1). 앞 단계를 모르거나 0이면 null */
  kept: number | null;
  left: number | null;
  averageSeconds: number | null;
  missingReason: string;
}

const rowOf = (line: EventReportStageLine, before: number | null): StageRow => {
  const count = line.isCounted ? (line.count ?? 0) : null;
  const isComparable = count !== null && before !== null && before > 0;
  return {
    label: LINE_LABELS[line.line] ?? '그 밖',
    count,
    kept: isComparable ? count / before : null,
    // 한 사람이 두 번 입장하면 앞 단계보다 많을 수 있다
    left: isComparable ? Math.max(before - count, 0) : null,
    averageSeconds: line.averageSeconds ?? null,
    missingReason: MISSING_REASONS[line.line] ?? '기록이 없습니다',
  };
};

export function stageRowsOf(flow: readonly EventReportStageLine[]): { stages: StageRow[]; filtered: StageRow[] } {
  const stages: StageRow[] = [];
  for (const line of flow.filter((l) => l.kind === 'STAGE')) stages.push(rowOf(line, stages.at(-1)?.count ?? null));
  return { stages, filtered: flow.filter((l) => l.kind === 'FILTERED').map((l) => rowOf(l, null)) };
}

const EDGE_MINUTE = 60;
/** 판매 시작 기준 분의 이름. 60분 밖은 서버가 한 줄로 모아 준다 */
export const minuteLabel = (minute: number): string => (minute < -EDGE_MINUTE ? '60분보다 앞' : minute > EDGE_MINUTE ? '60분 뒤 전부' : `${minute}분`);

/** 등급과 처음 매진된 때. 유보석 기록이 없는 회차는 매진되지 않았다고 말할 수 없다(ADR-0720) */
export function tierSoldOutText({ tier, tierName = tier, soldOutMinute, isSoldOutUnknown }: EventReportTierCurve): string {
  if (soldOutMinute !== undefined) return `${tierName} ${minuteLabel(soldOutMinute)}에 매진`;
  return `${tierName} ${isSoldOutUnknown === false ? '매진되지 않음' : '셀 수 없음'}`;
}

type LineTone = 'primary' | 'success' | 'warning' | 'danger' | 'baseline';
/** 등급의 선 색. 다섯을 넘으면 처음부터 다시 쓴다. 그때는 표로 본다 */
const TIER_TONES: readonly LineTone[] = ['primary', 'success', 'warning', 'danger', 'baseline'];

export interface MinuteChart {
  labels: string[];
  series: { id: string; label: string; tone: LineTone; data: (number | null)[] }[];
  summary: string;
  /** 추가 검증이 1~4건이라 수를 가린 분이 있는가 */
  hasHidden: boolean;
}

/** 그래프에는 앞뒤 60분만 그린다. 60분 밖의 합계는 따로 적는다 */
export function minuteChartOf(minutes: readonly EventReportMinute[]): MinuteChart {
  const inside = minutes.filter((m) => Math.abs(m.minute) <= EDGE_MINUTE);
  const series: MinuteChart['series'] = [
    { id: 'entries', label: '진입', tone: 'primary', data: inside.map((m) => m.entries) },
    { id: 'admissions', label: '입장', tone: 'warning', data: inside.map((m) => m.admissions) },
    { id: 'approvals', label: '결제 승인', tone: 'success', data: inside.map((m) => m.approvals) },
    { id: 'challenges', label: '추가 검증', tone: 'danger', data: inside.map((m) => (m.isChallengeHidden ? null : (m.challenges ?? 0))) },
  ];
  const busiest = inside.reduce<EventReportMinute | undefined>((max, m) => (max && max.entries >= m.entries ? max : m), undefined);
  return {
    labels: inside.map((m) => minuteLabel(m.minute)),
    series,
    summary: busiest ? `분마다 진입·입장·결제 승인·추가 검증. 가장 몰린 때는 ${minuteLabel(busiest.minute)}, 진입 ${countText(busiest.entries)}` : '분마다의 기록이 없습니다',
    hasHidden: minutes.some((m) => m.isChallengeHidden),
  };
}

/** 60분 밖에 모인 줄의 글 */
export const edgeMinutesOf = (minutes: readonly EventReportMinute[]): string[] =>
  minutes.filter((m) => Math.abs(m.minute) > EDGE_MINUTE).map((m) => `${minuteLabel(m.minute)}: 진입 ${countText(m.entries)} · 입장 ${countText(m.admissions)} · 결제 승인 ${countText(m.approvals)}`);

export interface CurveChart {
  labels: string[];
  series: { id: string; label: string; tone: LineTone; data: number[] }[];
}

/** 등급마다의 누적 판매율(%). 판 것이 없는 분은 앞의 값을 잇는다 */
export function curveChartOf(tiers: readonly EventReportTierCurve[]): CurveChart {
  const last = Math.max(0, ...tiers.flatMap((t) => t.points.map((p) => p.minute)));
  const minutes = Array.from({ length: last + 1 }, (_, i) => i);
  const soldAt = (t: EventReportTierCurve, minute: number): number => t.points.filter((p) => p.minute <= minute).at(-1)?.soldSeats ?? 0;
  return {
    labels: minutes.map(minuteLabel),
    series: tiers.filter((t) => t.seats > 0).map((t, i) => ({ id: t.tier, label: t.tierName ?? t.tier, tone: TIER_TONES[i % TIER_TONES.length] ?? 'primary', data: minutes.map((m) => Math.round((soldAt(t, m) / t.seats) * 1000) / 10) })),
  };
}

/** 실시간 숫자·정산서와의 차이 한 줄씩. 견주지 못한 것은 그렇게 적는다 */
export function differencesOf(quality: EventReport['quality']): { label: string; text: string; isSame: boolean }[] {
  const signed = (n: number, unit: string) => (n === 0 ? '차이 없음' : `${n > 0 ? '+' : ''}${n.toLocaleString('ko-KR')}${unit}`);
  const line = (label: string, value: number | undefined, text: (n: number) => string) => ({ label, text: value === undefined ? '견주지 않음' : text(value), isSame: value === undefined || value === 0 });
  return [
    line('실시간 판매 좌석', quality?.realtimeDiffSeats, (n) => signed(n, '석')),
    line('실시간 판매 금액', quality?.realtimeDiffSalesWon, (n) => signed(n, '원')),
    line('실시간 구매 단계', quality?.realtimeDiffFunnelRatio, (n) => (n === 0 ? '차이 없음' : percentText(n))),
    line('정산서', quality?.settlementDiffWon, (n) => (n === 0 ? '차이 없음' : wonText(n))),
  ];
}
