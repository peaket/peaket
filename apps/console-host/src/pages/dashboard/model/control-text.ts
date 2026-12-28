// 자동 제어가 읽는 입력 이름(admission-ctrl inputStaleKinds)의 글. 배너와 자동 제어 위젯이 함께 쓴다.
const INPUT_LABEL: Record<string, string> = {
  downstream_latency: '뒤쪽 서비스 지연',
  downstream_errors: '뒤쪽 서비스 오류',
  seat_store: '좌석 저장소',
  budget_burn: '허용 실패 소진',
};

export const controlInputLabel = (kind: string): string => INPUT_LABEL[kind] ?? '기타 입력';
