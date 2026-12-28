/** 규칙이 요청을 거절할 때 던진다. 이름은 계약의 오류 이름이고, 상태 코드와 제목은 처리기가 정한다 */
export class Rejection extends Error {
  readonly reason: string;
  /** 문제 본문에 더 싣는 칸 */
  readonly detail: Record<string, unknown>;

  constructor(reason: string, detail: Record<string, unknown> = {}) {
    super(reason);
    this.reason = reason;
    this.detail = detail;
  }
}

export function reject(reason: string, detail?: Record<string, unknown>): never {
  throw new Rejection(reason, detail);
}
