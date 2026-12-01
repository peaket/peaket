// 선택 동의 받는 층의 업무 오류(openapi PUT·DELETE /v1/identity/consents/{kind}, SCR-017 ④, FR-017, POL-023).
// 받는 층이 400으로 바꾼다. 경로 스키마가 먼저 거르지만, 유스케이스를 직접 부른 길도 같은 규칙을 지킨다.
export type ConsentErrorCode = 'KIND_NOT_ALLOWED';

/** 선택 동의(마케팅 알림·휴대폰 번호 수집)가 아닌 종류 */
export class ConsentError extends Error {
  constructor(readonly code: ConsentErrorCode) {
    super(`선택 동의가 아닌 종류: ${code}`);
    this.name = 'ConsentError';
  }
}
