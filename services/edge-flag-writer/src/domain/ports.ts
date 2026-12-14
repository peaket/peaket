// 엣지 저장소 포트. 어댑터는 adapters/cloudfront-kvs.ts다.
import type { UnavailableReason } from './contract.js';

export interface EdgeStore {
  /** 저장소 전체의 판 표시(ETag). 어느 키든 바뀌면 바뀐다 */
  revision(signal: AbortSignal): Promise<string>;
  /** 없는 키는 null */
  read(key: string, signal: AbortSignal): Promise<string | null>;
  /** 판 표시가 revision 그대로일 때만 쓴다. @throws StoreConflict 그 사이 저장소가 바뀌었다 */
  put(key: string, value: string, revision: string, signal: AbortSignal): Promise<void>;
  /** 판 표시가 revision 그대로일 때만 지운다. @throws StoreConflict 그 사이 저장소가 바뀌었다 */
  delete(key: string, revision: string, signal: AbortSignal): Promise<void>;
}

/** 읽은 뒤 다른 쓰기가 끼었다. 처음부터 다시 읽으면 된다 */
export class StoreConflict extends Error {
  constructor() {
    super('저장소의 판 표시가 바뀌었다');
    this.name = 'StoreConflict';
  }
}

/** 저장소가 답하지 않거나 거절했다. 저장소의 오류 글은 싣지 않는다(서명 키 이름·ARN이 있을 수 있다) */
export class StoreFailure extends Error {
  constructor(readonly reason: Exclude<UnavailableReason, 'conflict' | 'timeout'>) {
    super(`엣지 저장소 호출이 실패했다(${reason})`);
    this.name = 'StoreFailure';
  }
}
