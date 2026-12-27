// 이벤트 루프를 오래 막는 계산의 포트(ADR-0622). 운영은 작업 스레드에서, 스레드가 필요 없는 시험은 그 자리에서 돈다.
// 주고받는 값은 바이트와 짧은 목록뿐이다. 큰 객체를 넘기면 그 복사가 다시 이벤트 루프를 막는다.
import type { SeatMapWarning } from '@peaket/validation/seatmap-checks';
import type { MemberLines, UploadRejection } from './sale-eligibility.js';
import type { SeatmapIssue, TooMany } from './seatmap-import.js';

/** 해석 작업이 준 배치를 다시 본 결과 */
export type LayoutReview =
  /** 계약 모양이 아니다 */
  | { kind: 'invalid' }
  | { kind: 'too-many'; code: TooMany }
  /** layoutJson은 응답에 그대로 싣는 배치 JSON이다 */
  | { kind: 'reviewed'; layoutJson: Uint8Array; errors: SeatmapIssue[]; warnings: SeatMapWarning[]; seats: number; sections: number };

export interface CpuTasks {
  /** @throws CpuTaskBusy, CpuTaskFailed */
  memberLines(file: Uint8Array): Promise<MemberLines | UploadRejection>;
  /** @throws CpuTaskBusy, CpuTaskFailed */
  reviewLayout(layoutJson: Uint8Array): Promise<LayoutReview>;
}
export const CPU_TASKS = Symbol('CPU_TASKS');

/** 기다리는 일이 이미 가득 찼다 */
export class CpuTaskBusy extends Error {
  constructor() {
    super('계산 줄이 가득 찼다');
    this.name = 'CpuTaskBusy';
  }
}

export type CpuTaskFailure = 'timeout' | 'out-of-memory' | 'crashed';

/** 계산을 끝내지 못했다. 받은 자료의 글은 싣지 않는다 */
export class CpuTaskFailed extends Error {
  constructor(readonly reason: CpuTaskFailure) {
    super(`계산을 끝내지 못했다: ${reason}`);
    this.name = 'CpuTaskFailed';
  }
}
