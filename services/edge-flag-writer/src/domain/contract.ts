// 함수 호출의 모양(ADR-0456 결정 2). 요청은 {"schema":1,"key":"sale:{회차 ID}","value":"<저장할 JSON 글>"}이고, 판 번호는 값 안에만 있다.
// 예상한 실패는 던지지 않고 답으로 돌려준다. 던진 것(FunctionError)은 버그다.

/** 함수 하나가 쓰는 키의 범위. sale은 `sale:{회차 ID}`만, mode는 `mode:entry`만이다(ADR-0456 결정 1) */
export type Scope = 'sale' | 'mode';

/** 입력이 규칙에 어긋난 까닭. 기다려도 풀리지 않는다 */
export type RejectReason = 'request' | 'key' | 'value' | 'expiry' | 'version_jump';
/** 저장소에 쓰지 못한 까닭 */
export type UnavailableReason = 'conflict' | 'timeout' | 'denied' | 'not_found' | 'quota' | 'error';

/** WRITTEN은 썼거나 이미 같은 값, NEWER_STORED는 저장된 판이 더 커서 그대로 둔 것이다 */
export type EdgeWriteResponse =
  | { schema: 1; result: 'WRITTEN' | 'NEWER_STORED' }
  | { schema: 1; result: 'REJECTED'; reason: RejectReason }
  | { schema: 1; result: 'UNAVAILABLE'; reason: UnavailableReason };
