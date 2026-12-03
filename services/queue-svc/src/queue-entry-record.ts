// OPS-190 사람별 대기 기록의 공용 값. 모듈 밖(진입 Lua 어댑터·텔레메트리 조립)이 같은 값을 쓰도록 한 곳에서 다시 내보낸다.
// 정본 값과 식은 modules/entry-record/domain/queue-entry-record.ts에 있다(ADR-0398).
export * from './modules/entry-record/domain/queue-entry-record.js';

/** 진입 기록 뒤 별도 원장 쓰기가 실패했을 때 부르는 신호(지표는 시작 조립이 단다). 진입 응답은 막지 않는다 */
export const entryLedgerFailureSignal: { onFailure?: (eventId: string) => void } = {};
export function noteEntryLedgerFailure(eventId: string): void {
  entryLedgerFailureSignal.onFailure?.(eventId);
}
