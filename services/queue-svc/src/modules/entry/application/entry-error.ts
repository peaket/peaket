// 진입 컨텍스트 업무 오류. 받는 층이 문제 상세(RFC 9457)로 바꾼다.
export type EntryErrorCode =
  | 'NOT_FOUND'
  | 'NOT_OPEN'
  | 'SALE_ENDED'
  | 'SOLD_OUT'
  /** 오픈 직후 묶음 구간이라 구간이 닫힐 때까지 기다리게 한다. 서버는 정상이다 */
  | 'BATCHING'
  /** 잃은 묶음 결과를 다시 쓰는 중이다(장애 전환 뒤). 화면의 답은 BATCHING과 같지만 실패로 센다 */
  | 'BATCH_REPAIRING'
  | 'QUEUE_RECOVERING'
  | 'PREVERIFY_INVALID'
  | 'ALREADY_ADMITTED'
  | 'ALREADY_WAITING'
  | 'LOBBY_CLOSED'
  | 'LOBBY_PARTICIPANT_NOT_FOUND'
  | 'ENTRY_CANCELLED'
  /** 창 안인데 판매 자격 명단 밖이거나 사본·설정이 없다(ADR-0265 결정 5·8) */
  | 'SALE_ELIGIBILITY_REQUIRED'
  /** 위험 판정을 받지 못할 때 파드 메모리 한도를 넘었다(docs/features/bot-defense.md §11.2) */
  | 'DEGRADED_LIMITED'
  /** 본인확인의 유효기간(1년)이 끝났다. 대기열에 들어가기 전에만 본다(ADR-0631) */
  | 'IDENTITY_VERIFICATION_EXPIRED'
  | 'IDENTITY_VERIFICATION_REQUIRED';

export class EntryError extends Error {
  constructor(
    readonly code: EntryErrorCode,
    message: string,
    /** 503의 Retry-After(초) */
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'EntryError';
  }
}
