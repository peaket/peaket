// 공연 리포트의 지표·규칙 이름과 값 글. 이름은 지표 사전(data/models/metrics/metrics.yml의 label)과 결정 규칙(rules.yml)이 정본이고,
// report-text.test.mjs가 두 파일을 읽어 빠진 이름이 없는지 본다. 목표와 기준 값은 자주 바뀌므로 여기 두지 않고 서버 응답의 글을 읽는다.
type Unit = 'ratio' | 'times' | 'minutes' | 'ms' | 'won' | 'count';

const METRICS: Record<string, { label: string; unit: Unit }> = {
  entries: { label: '진입 인원', unit: 'count' },
  admissions: { label: '입장 인원', unit: 'count' },
  admission_to_purchase_rate: { label: '입장 → 구매 전환율', unit: 'ratio' },
  stage_conversion: { label: '단계별 전환', unit: 'ratio' },
  sold_out_minutes: { label: '매진 소요 시간', unit: 'minutes' },
  sold_out_releases: { label: '매진 풀림 횟수', unit: 'count' },
  tier_sold_out_gap: { label: '등급별 매진 시각 차이', unit: 'ratio' },
  sale_rate_60m: { label: '비매진 회차 판매율(오픈 60분 뒤)', unit: 'ratio' },
  sale_rate_eve: { label: '비매진 회차 판매율(공연 전날)', unit: 'ratio' },
  hold_conflict_rate: { label: '홀드 경합 패배율', unit: 'ratio' },
  auto_assignment_share: { label: '자동 배정 결과 분포', unit: 'ratio' },
  hold_expiry_rate: { label: '홀드 만료율', unit: 'ratio' },
  payment_failure_share: { label: '결제 실패 사유 분포', unit: 'ratio' },
  pg_approval_rate: { label: '결제사별 승인율', unit: 'ratio' },
  pg_latency_p99_ms: { label: '결제사별 응답 p99', unit: 'ms' },
  bot_order_share_low: { label: '봇 점유율 하한(주문·좌석)', unit: 'ratio' },
  bot_traffic_rate: { label: '봇 트래픽 비율', unit: 'ratio' },
  speed_bot_success_rate: { label: '정렬 방식별 속도형 봇 성공률', unit: 'ratio' },
  appeal_upheld_rate: { label: '이의 제기 인용률', unit: 'ratio' },
  limit_exhaust_rate: { label: '1인 한도 소진 비율', unit: 'ratio' },
  wait_error_p90: { label: '예상 대기 오차 p90', unit: 'times' },
  turn_no_confirm_rate: { label: '차례 뒤 미입장 비율', unit: 'ratio' },
  cs_count: { label: 'CS 건수', unit: 'count' },
  web_vitals_p75: { label: '체감 성능', unit: 'ms' },
  slo_good_rate: { label: '여정 SLO', unit: 'ratio' },
  error_budget_used: { label: '에러 버짓 사용', unit: 'ratio' },
  invariant_violations: { label: '불변식 위반', unit: 'count' },
  ops_commands: { label: '운영 명령·경보', unit: 'count' },
  pg_limit_responses: { label: '결제사 한도 초과 응답', unit: 'count' },
  sales_amount: { label: '판매 금액', unit: 'won' },
  refunds: { label: '환불·취소', unit: 'won' },
  cost_per_1000: { label: '1회·1,000장당 비용', unit: 'won' },
  fee_to_cost: { label: '1,000장당 비용 대비 수수료', unit: 'times' },
  onsite_entry_rate: { label: '현장 입장률', unit: 'ratio' },
  demand_forecast_error: { label: '수요 예측 오차', unit: 'times' },
  fraud_appeal_acceptance_rate: { label: '부정 예매 소명 인정 비율(오탐률)', unit: 'ratio' },
  sold_seats: { label: '판매 좌석', unit: 'count' },
  tickets_issued: { label: '발권 티켓', unit: 'count' },
  funnel: { label: '퍼널 단계 누적', unit: 'count' },
  queue: { label: '대기열 누적', unit: 'count' },
  orders: { label: '주문 수(승인 결제)', unit: 'count' },
  payment_failures: { label: '결제 실패 수', unit: 'count' },
};

/** 규칙 이름이 재는 지표 이름과 다른 것만 */
const RULES: Record<string, string> = {
  hold_conflict_rate: '홀드 경합 패배율(직접 고르기)',
  payment_card_declined: '결제 실패 가운데 카드사 거절',
  'fraud-rule-trial': '규칙 돌려 보기(부정 거래 조사)',
};

export const metricLabel = (name: string | undefined): string => METRICS[name ?? '']?.label ?? '이름을 모르는 지표';
export const ruleLabel = (rule: string | undefined): string => RULES[rule ?? ''] ?? METRICS[rule ?? '']?.label ?? '이름을 모르는 규칙';

const round = (value: number, digits: number): string => value.toLocaleString('ko-KR', { maximumFractionDigits: digits });

export function metricValueText(name: string | undefined, value: number | undefined): string {
  if (value === undefined) return '—';
  switch (METRICS[name ?? '']?.unit) {
    case 'ratio':
      return `${round(value * 100, 1)}%`;
    case 'times':
      return `${round(value, 2)}배`;
    case 'minutes':
      return `${round(value, 1)}분`;
    case 'ms':
      return `${round(value, 0)}ms`;
    case 'won':
      return `${round(value, 0)}원`;
    default:
      return round(value, 1);
  }
}

const OPERATOR_TEXT: Record<string, string> = { '>=': '이상', '<=': '이하', '>': '초과', '<': '미만', '=': '' };
const CONDITION = /^\s*(>=|<=|>|<|=)\s*(-?\d+(?:\.\d+)?)\s*(.*)$/;

/** 서버의 조건 글('>= 0.83', '> 1.3 × 같은 규모 중앙값')을 사람이 읽는 글로. 읽지 못하면 null */
export function conditionText(name: string | undefined, condition: string | undefined): string | null {
  const [, operator, number, rest] = CONDITION.exec(condition ?? '') ?? [];
  if (!operator || number === undefined) return null;
  const side = OPERATOR_TEXT[operator] ?? '';
  if (rest?.includes('중앙값')) return `같은 규모 중앙값의 ${round(Number(number), 2)}배 ${side}`;
  if (rest?.includes('사분위')) return `같은 규모 3사분위 ${side}`;
  return `${metricValueText(name, Number(number))} ${side}`.trim();
}

/** 결정 양식에서 목표 값을 사람이 쓰는 단위로 적게 한다(비율은 %) */
export const isPercentMetric = (name: string): boolean => METRICS[name]?.unit === 'ratio';
export const inputUnitOf = (name: string): string => ({ ratio: '%', times: '배', minutes: '분', ms: 'ms', won: '원', count: '' })[METRICS[name]?.unit ?? 'count'];
