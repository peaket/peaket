// 실패한 명령의 마지막 까닭(서버 코드) → 사람이 읽는 글. 'ack-timeout:purchase-svc'처럼 콜론 뒤에 받는 서비스가 오기도 한다.
const RECEIVERS: Record<string, string> = {
  'admission-ctrl': '입장 제어',
  'purchase-svc': '좌석·주문',
  'queue-svc': '대기열',
  'payment-svc': '결제',
  'core-svc': '공연',
};
const FAILURES: Record<string, string> = {
  'waf-unavailable': '방화벽 설정을 바꾸지 못했습니다',
  'edge-mode-unavailable': '접속 관문(엣지) 설정을 바꾸지 못했습니다',
  'cdn-settings-unavailable': '화면 배포망 설정을 바꾸지 못했습니다',
  'pg-check-unavailable': '결제 서버에 결제사를 확인하지 못했습니다',
  'settings-outbox-not-wired': '설정을 퍼뜨리는 통로가 연결돼 있지 않습니다',
  'control-ledger-not-wired': '명령을 보내는 통로가 연결돼 있지 않습니다',
  'target-not-wired': '이 명령을 받는 서버가 연결돼 있지 않습니다',
  'invalid-command': '받는 서버가 값을 받아들이지 않았습니다',
  'state-changed': '보내는 사이 명령 상태가 바뀌었습니다',
};

export function failureText(code: string): string {
  const [name = '', detail = ''] = code.split(':');
  if (name === 'ack-timeout') return `${RECEIVERS[detail] ? `${RECEIVERS[detail]} 서버` : '받는 서버'}가 10초 안에 적용을 알리지 않았습니다`;
  return FAILURES[name] ?? '받는 서버가 처리하지 못했습니다';
}
