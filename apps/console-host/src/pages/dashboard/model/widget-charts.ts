// 위젯마다 그리는 그래프. 선 이름은 위젯 값의 칸 이름이다(model/widget-lines.ts). 기준선은 아래 숫자 줄과 같은 기준을 쓴다.
import type { ChartTone } from '@peaket/ds/TimeSeriesChart';
import type { DashboardWidgetKey } from './live-widgets';
import { CONFIRM_P99_LIMIT_SECONDS, ENTRY_LIMIT, HOLD_LIMIT, secondsText } from './metric-values';
import { fmt } from './number-text';

export interface WidgetChart {
  title: string;
  lines: readonly { name: string; label: string; tone?: ChartTone }[];
  format: (value: number) => string;
  threshold?: { value: number; label: string };
  isFilled?: boolean;
}

const count = (suffix: string) => (v: number) => `${fmt(v, 1)}${suffix}`;
const limitLine = (seconds: number) => ({ value: seconds, label: `기준 ${secondsText(seconds)}` });

export const WIDGET_CHARTS: Partial<Record<DashboardWidgetKey, readonly WidgetChart[]>> = {
  'queue-entry-throughput.summary': [
    { title: '초당 진입 요청', lines: [{ name: 'perSecond', label: '진입 요청' }], format: count('건'), isFilled: true },
    { title: '진입 응답 p99', lines: [{ name: 'p99Seconds', label: '응답 p99' }], format: secondsText, threshold: limitLine(ENTRY_LIMIT.p99Seconds) },
  ],
  'purchase-seat-hold.summary': [
    { title: '초당 홀드 요청', lines: [{ name: 'perSecond', label: '홀드 요청' }], format: count('건'), isFilled: true },
    { title: '홀드 응답 p99', lines: [{ name: 'p99Seconds', label: '응답 p99' }], format: secondsText, threshold: limitLine(HOLD_LIMIT.p99Seconds) },
  ],
  'purchase-payment-budget.summary': [
    { title: '최근 5분에 결과가 정해진 결제', lines: [{ name: 'confirmedCount', label: '결제' }], format: count('건'), isFilled: true },
    { title: '결제 확정 소요 p99', lines: [{ name: 'confirmP99Seconds', label: '확정 p99' }], format: secondsText, threshold: limitLine(CONFIRM_P99_LIMIT_SECONDS) },
  ],
  'queue-admission-rate.summary': [
    {
      title: '동시 입장 인원',
      lines: [
        { name: 'slotsUsed', label: '예매 중' },
        { name: 'soonWaiting', label: '곧 입장 대기', tone: 'success' },
        { name: 'target', label: '입장 목표', tone: 'baseline' },
      ],
      format: count('명'),
      isFilled: true,
    },
  ],
  'bot-block.summary': [
    {
      title: '최근 5분 봇 판정',
      lines: [
        { name: 'verdictCount', label: '판정' },
        { name: 'challengeCount', label: '추가 검증으로 보냄', tone: 'warning' },
      ],
      format: count('건'),
    },
  ],
  'queue-cdn-edge.summary': [{ title: '서버까지 온 초당 상태 조회', lines: [{ name: 'originPerSecond', label: '상태 조회' }], format: count('건'), isFilled: true }],
};
