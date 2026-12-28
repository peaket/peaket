// SCR-071 증거 묶음의 이름표(openapi EvidenceBundle). 모르는 값은 코드를 보이지 않는다.
const STATUS: Readonly<Record<string, string>> = { BUILDING: '만드는 중', SEALED: '봉인', DISPOSED: '파기됨' };
const HOLD: Readonly<Record<string, string>> = { OBJECTION: '이의 기간', DISPUTE: '분쟁', INVESTIGATION: '수사' };
const CUSTODY: Readonly<Record<string, string>> = {
  CREATED: '만듦',
  SEALED: '봉인함',
  VIEWED: '열람함',
  EXPORTED: '내보냄',
  HOLD_CHANGED: '보존 이유를 바꿈',
  HOLD_END_REQUESTED: '보존 끝을 요청함',
  HOLD_ENDED: '보존 끝을 확인함',
  DISPOSED: '파기함',
};

export const bundleStatusText = (status: string | undefined): string => STATUS[status ?? ''] ?? '확인 필요';
export const holdReasonText = (reason: string | undefined): string => HOLD[reason ?? ''] ?? '확인 필요';
/** 관리 연속성 기록(누구 손을 거쳤는지)의 일 이름 */
export const custodyText = (action: string | undefined): string => CUSTODY[action ?? ''] ?? '그 밖의 일';
