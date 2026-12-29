// 판매 중 탭 퍼널 위젯의 값(openapi OpsWidgetPurchaseFunnelSummary)을 화면 줄로 바꾼다. 처리량 급감 경보와 같은 원천의 최근 5분 값이다(ADR-0071 결정 4).
import { fmt } from './number-text';

export interface FunnelStageValue {
  stage: string;
  count: number | null;
  /** 앞 단계 대비 비율. 첫 단계이거나 앞 단계가 0건이면 null */
  ratio: number | null;
  baseline: number | null;
}
export interface FunnelValue {
  stages: FunnelStageValue[];
}

export interface FunnelRow {
  stage: string;
  label: string;
  /** 받지 못했으면 null */
  count: string | null;
  /** 앞 단계 대비 비율(0~1). 셀 수 없으면 null */
  ratio: number | null;
  /** 이 단계의 건수를 모르면 비율도 말하지 않는다(null) */
  ratioText: string | null;
  /** 같은 규모 지난 회차의 비율(0~1). 없으면 null */
  baseline: number | null;
  baselineText: string | null;
  isDropped: boolean;
}

const LABEL: Record<string, string> = { admitted: '입장', first_hold: '첫 홀드 성공', payment_accepted: '결제 접수', approved: '승인', issued: '발권' };
/** 비율이 기준선의 이 배수 아래로 떨어지면 처리량 급감 경보가 뜬다(d5 §7.2 '퍼널·전환', RB-33) */
const DROP_FACTOR = 0.5;

const percent = (v: number): string => `${fmt(v * 100)}%`;

function ratioTextOf(ratio: number | null, before: FunnelStageValue | undefined): string {
  if (ratio !== null) return `앞 단계의 ${percent(ratio)}`;
  if (before === undefined) return '첫 단계';
  return before.count === 0 ? '앞 단계 0건' : '앞 단계를 받지 못해 비율을 모름';
}

export function funnelRowsOf(stages: readonly FunnelStageValue[]): FunnelRow[] {
  return stages.map(({ stage, count, ratio, baseline }, i) => {
    const before = i === 0 ? undefined : stages[i - 1];
    return {
      stage,
      label: LABEL[stage] ?? '기타 단계',
      count: count === null ? null : `${fmt(count)}건`,
      ratio,
      ratioText: count === null ? null : ratioTextOf(ratio, before),
      baseline,
      baselineText: baseline === null ? null : `기준선 ${percent(baseline)}`,
      isDropped: ratio !== null && baseline !== null && ratio < baseline * DROP_FACTOR,
    };
  });
}
