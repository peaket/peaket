// 메모리 조립의 승인된 좌석맵 읽기: 구매 서버와 잇지 않으므로 늘 없다고 답한다.
import type { SeatLayoutReader } from '../domain/purchase-seat-layout.js';

export class NoopSeatLayoutReader implements SeatLayoutReader {
  async version(): Promise<undefined> {
    return undefined;
  }
  async document(): Promise<undefined> {
    return undefined;
  }
}
