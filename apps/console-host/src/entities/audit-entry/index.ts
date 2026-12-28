// 감사 체크포인트(감사 기록을 묶어 서명한 요약). 감사 화면(SCR-031)과 명령 화면의 감사 탭(SCR-030)이 같은 글을 쓴다.

/** 서버가 만든 체크포인트의 사유는 'COMMAND_EXECUTION_BEFORE:<명령 ID>'처럼 코드다. 사람이 적은 사유는 그대로 보인다 */
export function checkpointReasonText(reason: string): string {
  const [code, detail = ''] = reason.split(':');
  switch (code) {
    case 'COMMAND_EXECUTION_BEFORE':
      return '명령 실행 직전';
    case 'COMMAND_EXECUTION_AFTER':
      return '명령 실행 직후';
    case 'DAILY':
      return `하루 마감(${detail})`;
    case 'EVENT_CLOSE':
      return `회차 마감(${detail}개)`;
    default:
      return reason;
  }
}
