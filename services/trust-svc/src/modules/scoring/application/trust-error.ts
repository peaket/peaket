// 위험 판정·라벨 반영 업무 오류. 받는 층이 gRPC 상태 코드로 바꾼다. 문구에는 받은 값을 싣지 않는다.
// 아래 세 코드만 그대로 gRPC 상태가 되고, 그 밖의 오류는 받는 층이 고정 문구 INTERNAL로 답한다.
export type TrustErrorCode = 'INVALID_ARGUMENT' | 'UNAVAILABLE' | 'ALREADY_EXISTS';

export class TrustError extends Error {
  constructor(
    readonly code: TrustErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'TrustError';
  }
}
