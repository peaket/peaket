// 핵심 여정 일곱의 이름. 대시보드의 허용 실패와 사후 검토 보고서가 함께 쓴다.
/** 여정 일곱의 글(asyncapi OpsAlert.journey) */
const JOURNEY_LABEL: Record<string, string> = {
  detail: '공연 상세',
  queue_entry: '대기열 진입',
  queue_state: '대기 상태 전파',
  hold: '좌석 홀드',
  seat_status: '좌석 상태 전파',
  payment_accept: '결제 접수',
  payment_confirm: '결제 확정',
};

export const journeyLabel = (journey: string): string => JOURNEY_LABEL[journey] ?? '기타 여정';
